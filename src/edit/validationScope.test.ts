/**
 * That scoping a validation pass loses nothing (#69 §8).
 *
 * `applyIntent` no longer reads the whole Project after every Transaction, which is only allowed if
 * a scoped pass and a whole-document pass *agree*. Not merely the same verdict: the same problems,
 * in the same order, at the same paths — a rejection the UI cannot point at is a worse bug than a
 * slow Transaction. So these tests run the generated Projects and the generated corruptions of
 * `src/domain/testing` through single-record edits and compare the two passes record for record,
 * and then check the three ways a scope could plausibly hide something: a duplicate ID in a
 * collection the pass skipped, a reference left dangling by a record that went away, and a Room
 * overlap whose other side was never touched.
 *
 * Two contracts, because two situations deserve them. On a **valid** Project — the only kind
 * `applyIntent` is ever handed — the two passes must return byte-identical problems. On a Project
 * that was already broken, a scoped pass must still report every problem about a record it was
 * asked to check, and is allowed to ignore a fault its Transaction had nothing to do with.
 */
import fc from 'fast-check'
import { produceWithPatches } from 'immer'
import type { Patch } from 'immer'
import { describe, expect, it } from 'vitest'
import type { Project, ValidationScope } from '../domain'
import { validateProject } from '../domain'
import { arbCorruption, arbProject } from '../domain/testing'
import { pt } from '../geometry'
import { applyIntent } from './apply'
import { idSource, intent, newProject } from './testing'
import { validationScopeFor } from './validationScope'

const PROPERTY_OPTIONS = { numRuns: 40 } as const

/**
 * One property test, with the room a loaded CI runner needs: each of these runs dozens of generated
 * Projects through a validation pass, and the default 5 s is a coin flip on a busy box.
 */
function long(title: string, fn: () => void): void {
  it(title, fn, 30_000)
}

/** The collections a single-record edit can reach, and what it writes into one. */
type ExistingKey = 'placedItems' | 'walls' | 'wallJunctions' | 'openings' | 'rooms'
type CollectionKey = ExistingKey | 'itemDesigns' | 'meta' | 'floors' | 'views' | 'elevationViews' | 'drawingLayers'

const COLLECTIONS: readonly CollectionKey[] = [
  'itemDesigns',
  'placedItems',
  'walls',
  'wallJunctions',
  'openings',
  'rooms',
  'meta',
  'floors',
  'views',
  'elevationViews',
  'drawingLayers',
]

/**
 * One record, one field, written through Immer so the patches are the ones `applyIntent` would
 * have handed the scope. `null` means the collection holds nothing to write to.
 */
function editRecord(source: Project, key: CollectionKey, index: number): [Project, readonly Patch[]] | null {
  const length =
    key === 'meta'
      ? 1
      : key === 'floors'
        ? source.floors.length
        : key === 'views'
          ? source.views.length
          : key === 'elevationViews'
            ? (source.elevationViews ?? []).length
            : key === 'drawingLayers'
              ? (source.drawingLayers ?? []).length
              : key === 'itemDesigns'
                ? source.itemDesigns.length
                : source.existingModel[key].length
  if (index >= length) return null
  return produce(source, key, index)
}

function produce(source: Project, key: CollectionKey, index: number): [Project, readonly Patch[]] {
  return produceWithPatches(source, (draft) => {
    const model = draft.existingModel
    switch (key) {
      case 'meta':
        draft.meta.name = `${draft.meta.name} x`
        return
      case 'floors':
        draft.floors[index].name = `${draft.floors[index].name} x`
        return
      case 'views':
        draft.views[index].name = `${draft.views[index].name} x`
        return
      case 'elevationViews':
        draft.elevationViews![index].name = `${draft.elevationViews![index].name} x`
        return
      case 'drawingLayers':
        draft.drawingLayers![index].name = `${draft.drawingLayers![index].name} x`
        return
      case 'itemDesigns':
        draft.itemDesigns[index].name = `${draft.itemDesigns[index].name} x`
        return
      case 'placedItems':
        model.placedItems[index].rotationDeg = 12.5
        return
      case 'walls':
        model.walls[index].thickness = 240
        return
      case 'wallJunctions':
        model.wallJunctions[index].ends[0] = { ...model.wallJunctions[index].ends[0]!, end: 'end' }
        return
      case 'openings':
        model.openings[index].label = 'Opening 99'
        return
      case 'rooms':
        draft.existingModel.rooms[index].name = 'Room 99'
        return
    }
  }) as unknown as [Project, readonly Patch[]]
}

/** Both passes, compared. Returns the scope so a caller can say something about its size. */
function expectAgreement(before: Project, after: Project, patches: readonly Patch[]): ValidationScope | null {
  const scope = validationScopeFor(patches, before, after)
  const full = validateProject(after)
  const scoped = validateProject(after, scope)
  expect(scoped.ok).toBe(full.ok)
  if (full.ok === false && scoped.ok === false) expect(scoped.problems).toEqual(full.problems)
  return scope
}

/**
 * The record a problem path points into, or `null` when it points at the document as a whole.
 * Written against the paths `src/domain/validate.ts` emits: `<collection>[i].<field>`, with
 * `existingModel.` and `designOptions[i].` as the two prefixes.
 */
function recordIdAt(path: string, project: Project): string | null {
  const match = /^(?:existingModel\.)?([a-zA-Z]+)\[(\d+)\]/.exec(path)
  if (match === null) return null
  const [, collection, digits] = match as unknown as [string, string, string]
  const index = Number(digits)
  const list: unknown =
    collection === 'itemDesigns'
      ? project.itemDesigns
      : collection === 'designOptions'
        ? (project.designOptions ?? [])
        : collection === 'floors'
          ? project.floors
          : (project.existingModel as unknown as Record<string, unknown>)[collection]
  const record = Array.isArray(list) ? list[index] : undefined
  if (typeof record !== 'object' || record === null) return null
  const id = (record as { id?: unknown }).id
  return typeof id === 'string' ? id : null
}

/**
 * The weaker contract, for a Project that was already broken before the Transaction: a scoped pass
 * may not hide a problem **about a record it was asked to check**. Problems about records nobody
 * touched and nobody named are exactly the ones it is allowed to skip — `applyIntent` is only ever
 * called on a Project that was validated on the way in, so those cannot exist in production, and
 * pretending otherwise would ask the scope to re-find a fault its Transaction had nothing to do
 * with.
 */
function expectNoHiddenProblems(before: Project, after: Project, patches: readonly Patch[]): ValidationScope | null {
  const scope = validationScopeFor(patches, before, after)
  const full = validateProject(after)
  const scoped = validateProject(after, scope)
  if (full.ok === true) {
    expect(scoped.ok).toBe(true)
    return scope
  }
  const reported = new Set((scoped.ok === false ? scoped.problems : []).map((entry) => `${entry.path} ${entry.code}`))
  for (const problem of full.problems) {
    const id = recordIdAt(problem.path, after)
    if (scope !== null && id !== null && !scope.entities.has(id)) continue
    expect(reported.has(`${problem.path} ${problem.code}`), `a scoped pass dropped the problem at ${problem.path}`).toBe(true)
  }
  return scope
}

/** How many of the property runs actually got a scope rather than the whole-document fallback. */
let scopedRuns = 0

describe('the scope a Transaction gets', () => {
  long('names the edited record, its referrers, and the Walls a Junction it wrote touches', () => {
    fc.assert(
      fc.property(arbProject(), fc.integer({ min: 0, max: 99 }), (project, roll) => {
        const junction = project.existingModel.wallJunctions[Math.floor(roll / 4) % Math.max(1, project.existingModel.wallJunctions.length)]
        if (junction === undefined) return
        const patches: readonly Patch[] = [{ op: 'replace', path: ['existingModel', 'wallJunctions', 0, 'floorId'], value: junction.floorId }]
        const scope = validationScopeFor(patches, project, project)
        if (scope === null) return
        // The Junction itself, every Junction sharing its Walls, and everything measured against
        // those Walls: an Opening's usable interval and a Room's face reference both read the band
        // a Junction tidies, so a Junction edit reaches further than the record it wrote.
        expect(scope.entities.has(junction.id)).toBe(true)
        const walls = new Set(junction.ends.map((end) => end.wallId))
        if (junction.host !== undefined) walls.add(junction.host.wallId)
        for (const opening of project.existingModel.openings) {
          if (walls.has(opening.hostWallId)) expect(scope.entities.has(opening.id)).toBe(true)
        }
        for (const room of project.existingModel.rooms) {
          if (room.wallFaceRefs.some((reference) => walls.has(reference.wallId))) expect(scope.entities.has(room.id)).toBe(true)
        }
      }),
      PROPERTY_OPTIONS,
    )
  })

  long('falls back to the whole Project for a patch it cannot read', () => {
    // Two ways a patch is unreadable. One is a path with no record in it at all. The other is the
    // one that matters: a Floor or Drawing Layer that goes away or changes its ID dangles a
    // reference held by a record this file would otherwise skip, and no referrer sweep here models
    // `floorId` or `drawingLayerId` — so losing one reads the whole Project.
    fc.assert(
      fc.property(arbProject(), (project) => {
        const unidentifiable: readonly Patch[] = [
          { op: 'replace', path: ['existingModel'], value: {} },
          { op: 'remove', path: ['floors', 0] },
          { op: 'replace', path: ['floors', 0], value: {} },
          { op: 'replace', path: ['floors', 0, 'id'], value: 'floor-renamed' },
          { op: 'remove', path: ['drawingLayers', 0] },
          { op: 'replace', path: ['drawingLayers', 0, 'id'], value: 'layer-renamed' },
        ]
        for (const patch of unidentifiable) {
          expect(validationScopeFor([patch], project, project)).toBeNull()
        }
      }),
      { numRuns: 5 },
    )
  })

  long('narrows the records whose own validators never take a scope', () => {
    // Meta, preferences, Floors, Views, Drawing Layers, Comments, Annotations and the
    // acknowledgement lists are read whole on every pass, whatever the scope, and no Item Design,
    // Existing Model record or Design Option names any of them. So a patch that leaves such a
    // record standing with the same ID cannot invalidate anything the scope skips — which is the
    // whole point, because these are the Intents that used to cost a whole-document read.
    //
    // One exception, and it is the reason the second column is a list rather than a proof of
    // emptiness: an `add` brings a record with an ID nobody had before, and `claimId` reports a
    // collision on the *later* claimer, so the record whose ID was taken is untouched and only the
    // new ID can put it back in scope.
    fc.assert(
      fc.property(arbProject(), (project) => {
        const harmless: readonly (readonly [Patch, readonly string[]])[] = [
          [{ op: 'replace', path: ['meta', 'name'], value: 'x' }, []],
          [{ op: 'replace', path: ['preferences', 'displayUnit'], value: 'm' }, []],
          [{ op: 'replace', path: ['floors', 0, 'name'], value: 'x' }, []],
          [{ op: 'add', path: ['floors', 1], value: { id: 'floor-new', name: 'New', planViews: [] } }, ['floor-new']],
          [{ op: 'replace', path: ['views', 0, 'name'], value: 'x' }, []],
          [{ op: 'remove', path: ['views', 0] }, []],
          [{ op: 'replace', path: ['elevationViews', 0, 'name'], value: 'x' }, []],
          [{ op: 'replace', path: ['drawingLayers', 0, 'name'], value: 'x' }, []],
          [{ op: 'add', path: ['drawingLayers', 1], value: { id: 'layer-new', name: 'New', color: '#000' } }, ['layer-new']],
          [{ op: 'replace', path: ['warningAcknowledgements', 0], value: {} }, []],
          // A Comment with no `id` in the patch is a record this file cannot name, and Comments are
          // read whole anyway, so nothing is asked of the scope.
          [{ op: 'add', path: ['comments', 0], value: {} }, []],
          [{ op: 'remove', path: ['annotations', 0] }, []],
          [{ op: 'replace', path: ['commentReferenceCounter'], value: 4 }, []],
          [{ op: 'replace', path: ['annotationReferenceCounter'], value: 4 }, []],
        ]
        for (const [patch, expected] of harmless) {
          const scope = validationScopeFor([patch], project, project)
          if (scope === null) throw new Error(`${patch.path.join('.')} fell back to the whole Project`)
          expect([...scope.entities].sort(), patch.path.join('.')).toEqual([...expected].sort())
        }
      }),
      { numRuns: 5 },
    )
  })

  long('pulls in the Skirting standing on the Wall it moved', () => {
    // A Skirting is measured in millimetres along one face of one Wall, so it is an Opening's
    // neighbour in every way that matters to a scope: move the host and the strip may no longer fit.
    const project = newProject()
    const floorId = project.floors[0]!.id
    const next = idSource('scope')
    const wallIds = next(1)
    const walled = applyIntent(
      project,
      intent(
        'wall.createChain',
        {
          floorId,
          walls: [{ line: { kind: 'line', start: pt(0, 0), end: pt(4000, 0) }, thickness: 100, justification: 'centre', baseElevation: 0, height: 2600 }],
          starts: [{ kind: 'free' }],
          ends: [{ kind: 'free' }],
        },
        wallIds,
      ),
    )
    if (!walled.ok) throw new Error(`the Wall this test stands a Skirting on was refused: ${walled.code} ${JSON.stringify(walled.problems)}`)
    const skirtingId = next(1)[0]!
    const skirted = applyIntent(
      walled.project,
      intent('skirting.create', { floorId, hostWallId: wallIds[0]!, side: 'left', start: 100, end: 3000, bottom: 0, height: 100, thickness: 15, label: 'Skirting SK-1' }, [skirtingId]),
    )
    if (!skirted.ok) throw new Error(`the Skirting this test stands was refused: ${skirted.code} ${JSON.stringify(skirted.problems)}`)
    const after = skirted.project
    const scope = validationScopeFor([{ op: 'replace', path: ['existingModel', 'walls', 0, 'thickness'], value: 200 }], after, after)
    if (scope === null) throw new Error('a Wall thickness edit fell back to the whole Project')
    expect(scope.entities.has(skirtingId)).toBe(true)
  })

  long('reads a collection written whole by comparing it to itself', () => {
    // Option handlers reassign `proposed.openings` rather than pushing into it, so Immer reports one
    // patch for the array and no index at all. Reference identity is what makes that readable: a
    // record the edit did not touch is the same object on both sides of the patch.
    fc.assert(
      fc.property(arbProject(), (project) => {
        if (project.existingModel.walls.length === 0) return
        const untouched: readonly Patch[] = [{ op: 'replace', path: ['existingModel', 'walls'], value: project.existingModel.walls }]
        expect(validationScopeFor(untouched, project, project)).toEqual({ entities: new Set<string>() })

        const [rewritten] = produceWithPatches(project, (draft) => {
          draft.existingModel.walls[0]!.thickness += 10
        })
        const patches: readonly Patch[] = [{ op: 'replace', path: ['existingModel', 'walls'], value: rewritten.existingModel.walls }]
        const scope = validationScopeFor(patches, project, rewritten)
        if (scope === null) throw new Error('a rewritten collection fell back to the whole Project')
        expect(scope.entities.has(project.existingModel.walls[0]!.id)).toBe(true)
        // Widened by referrers — the Openings, Joins and Rooms naming that Wall — and nothing else:
        // no Item Design, no other Floor, is reachable from one Wall's thickness.
        for (const design of project.itemDesigns) expect(scope.entities.has(design.id)).toBe(false)
        const changed = project.existingModel.walls[0]!.id
        for (const wall of project.existingModel.walls.slice(1)) {
          const named =
            project.existingModel.openings.some((opening) => opening.hostWallId === wall.id) ||
            project.existingModel.rooms.some((room) => room.wallFaceRefs.some((face) => face.wallId === wall.id)) ||
            // A Join on the changed Wall shortens the Wall it joins, which is the second hop the
            // scope has to take: an Opening on that other Wall can stop fitting.
            project.existingModel.wallJunctions.some((junction) => {
              const ids = junction.ends.map((end) => end.wallId).concat(junction.host === undefined ? [] : [junction.host.wallId])
              return ids.includes(wall.id) && ids.includes(changed)
            })
          if (!named) expect(scope.entities.has(wall.id), `an unrelated Wall ${wall.id} was pulled in`).toBe(false)
        }
      }),
      { numRuns: 20 },
    )
  })

  long('is a scope, not a whole-document pass in disguise', () => {
    // The optimisation has to actually narrow: a scope that always came back `null` would keep
    // every test above green and buy nothing.
    let narrowed = 0
    fc.assert(
      fc.property(arbProject(), fc.integer({ min: 0, max: COLLECTIONS.length - 1 }), (project, which) => {
        const edited = editRecord(project, COLLECTIONS[which]!, 0)
        if (edited === null) return
        const scope = validationScopeFor(edited[1], project, edited[0])
        if (scope !== null && scope.entities.size > 0) narrowed += 1
      }),
      PROPERTY_OPTIONS,
    )
    expect(narrowed).toBeGreaterThan(0)
  })
})

describe('a scoped pass agrees with the whole document', () => {
  long('reports the same problems for a single-record edit of any generated Project', () => {
    fc.assert(
      fc.property(
        arbProject(),
        fc.integer({ min: 0, max: COLLECTIONS.length - 1 }),
        fc.integer({ min: 0, max: 9 }),
        (project, which, slot) => {
          const edited = editRecord(project, COLLECTIONS[which]!, slot)
          if (edited === null) return
          const scope = expectAgreement(project, edited[0], edited[1])
          if (scope !== null) scopedRuns += 1
        },
      ),
      PROPERTY_OPTIONS,
    )
    expect(scopedRuns).toBeGreaterThan(0)
  })

  long('reports the same problems for a generated Project with one invariant already broken', () => {
    // The corruptions are the interesting cases: each puts exactly one real problem somewhere in the
    // document, so a scope that skipped the wrong record would drop a problem the whole-document
    // pass still reports — and this is the one place the two passes are compared on Projects that
    // actually fail.
    fc.assert(
      fc.property(
        arbCorruption(),
        fc.integer({ min: 0, max: COLLECTIONS.length - 1 }),
        fc.integer({ min: 0, max: 9 }),
        (corruption, which, slot) => {
          const edited = editRecord(corruption.project, COLLECTIONS[which]!, slot)
          if (edited === null) return
          expectNoHiddenProblems(corruption.project, edited[0], edited[1])
        },
      ),
      PROPERTY_OPTIONS,
    )
  })

  long('leaves a rejection path-addressed', () => {
    // A rejection the UI cannot point at is worse than a slow Transaction: whatever the scope, the
    // problems that come back name the field that is wrong.
    fc.assert(
      fc.property(arbProject(), fc.integer({ min: 0, max: COLLECTIONS.length - 1 }), (project, which) => {
        const key = COLLECTIONS[which]!
        const edited = editRecord(project, key, 0)
        if (edited === null) return
        const full = validateProject(edited[0])
        if (full.ok === true) return
        const scoped = validateProject(edited[0], validationScopeFor(edited[1], project, edited[0]))
        if (scoped.ok === true) throw new Error('the whole document rejected what a scoped pass accepted')
        for (const problem of scoped.problems) {
          expect(problem.path.startsWith('existingModel.') || problem.path.startsWith('itemDesigns[') || problem.path === '$').toBe(true)
        }
      }),
      PROPERTY_OPTIONS,
    )
  })
})

describe('what a scope cannot hide', () => {
  long('still reports a duplicate ID in a collection it skipped', () => {
    fc.assert(
      fc.property(arbProject(), (project) => {
        const walls = project.existingModel.walls
        if (walls.length < 2) return
        const broken = structuredClone(project) as Project
        broken.existingModel.walls[1]!.id = broken.existingModel.walls[0]!.id
        const scope = { entities: new Set(['nothing-this-pass']) }
        const problems = validateProject(broken, scope)
        if (problems.ok === true) throw new Error('a duplicated Wall ID went unreported')
        expect(problems.problems.some((entry) => entry.code === 'duplicate-id')).toBe(true)
      }),
      { numRuns: 10 },
    )
  })

  it('names the ID a new record brings, so the record that already had it reports', () => {
    // Two heads, because two rules keep a record out of the scope and both must survive a new record
    // borrowing an ID: a View, whose validator never takes a scope, and a Floor, scoped by a rule of
    // its own. `claimId` reports on the *later* claimer only, and `indexIds` claims Floors and Views
    // before Item Designs, so the untouched Item Design is the record that has to be re-read — which
    // happens only if the scope names the ID the new record just took.
    fc.assert(
      fc.property(arbProject(), (project) => {
        const design = project.itemDesigns[0]
        fc.pre(design !== undefined && project.views.length > 0 && project.floors.length > 0)
        for (const head of ['views', 'floors'] as const) {
          const list: readonly { id: string }[] = project[head]
          const added = { ...list[0]!, id: design.id }
          const broken = { ...project, [head]: [...list, added] } as Project
          const patches: readonly Patch[] = [{ op: 'add', path: [head, list.length], value: added }]
          const scope = validationScopeFor(patches, project, broken)
          expect(scope?.entities.has(design.id)).toBe(true)
          const result = validateProject(broken, scope)
          if (result.ok === true) throw new Error(`a ${head} that borrowed an Item Design ID went unreported`)
          expect(result.problems.some((entry) => entry.code === 'duplicate-id')).toBe(true)
        }
      }),
      { numRuns: 10 },
    )
  })

  long('still reports a reference left dangling by a record that went away', () => {
    fc.assert(
      fc.property(arbProject(), (project) => {
        const hostId = project.existingModel.openings[0]?.hostWallId
        if (hostId === undefined) return
        const broken = structuredClone(project) as Project
        broken.existingModel.walls = broken.existingModel.walls.filter((wall) => wall.id !== hostId)
        // The Opening is untouched; only the Wall it is cut into is gone. The referrer sweep is what
        // puts it back in scope, and the path is what the UI highlights.
        const patches: readonly Patch[] = [{ op: 'remove', path: ['existingModel', 'walls', 0], value: undefined }]
        const scope = validationScopeFor(patches, project, broken)
        const opening = broken.existingModel.openings[0]!
        if (scope === null) return
        expect(scope.entities.has(opening.id)).toBe(true)
        const result = validateProject(broken, scope)
        if (result.ok === true) throw new Error('a dangling host Wall went unreported')
        expect(result.problems.some((entry) => entry.path === `existingModel.openings[0].hostWallId`)).toBe(true)
      }),
      { numRuns: 10 },
    )
  })

  long('still reports a Room overlapping one it never touched', () => {
    fc.assert(
      fc.property(arbProject(), (project) => {
        const rooms = project.existingModel.rooms
        if (rooms.length < 1) return
        const broken = structuredClone(project) as Project
        const first = broken.existingModel.rooms[0]!
        const copy = structuredClone(first)
        copy.id = 'injected-room'
        copy.wallFaceRefs = []
        broken.existingModel.rooms.push(copy)
        // Only the new Room is in scope. The overlap pass compares outlines over the whole document
        // whatever the scope, precisely so that this cannot slip through.
        const result = validateProject(broken, { entities: new Set(['injected-room']) })
        if (result.ok === true) throw new Error('a Room drawn on top of another went unreported')
        expect(result.problems.some((entry) => entry.path.startsWith('existingModel.rooms['))).toBe(true)
      }),
      { numRuns: 10 },
    )
  })
})

describe('a Transaction that breaks a record it never touched', () => {
  long('is rejected with the problems of the whole document, at their paths', () => {
    fc.assert(
      fc.property(arbProject(), fc.integer({ min: 0, max: 9 }), (project, roll) => {
        const wall = project.existingModel.walls[roll % Math.max(1, project.existingModel.walls.length)]
        if (wall === undefined) return
        const result = applyIntent(project, intent('wall.setThickness', { wallId: wall.id, thickness: 4000 }, ['tx-scope']))
        if (result.ok === true || result.code !== 'invalid-project') return
        expect(result.problems.length).toBeGreaterThan(0)
        for (const problem of result.problems) expect(problem.path).not.toBe('')
      }),
      PROPERTY_OPTIONS,
    )
  })
})
