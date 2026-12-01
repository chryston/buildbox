/**
 * New work with no predecessor (#133).
 *
 * Every other renovation Intent invents a record out of one that already stands — a replacement
 * succeeds a Wall, a proposed Opening is carried off a Wall being cut — so each of them has a
 * `predecessorIds` list to write. The tools a person actually uses in the Proposed Display have no
 * predecessor at all: draw a Room where there was none, cut a door into a Wall that stays, place a
 * sofa that was never there. Those are the ordinary S7 creation Intents, and #133 is that they
 * honour `target.designOptionId` the way `wall.createChain`, `beam.create`, `skirting.create` and
 * `service.create` already do: the record lands in that Option's proposal with an empty
 * `predecessorIds`, and the Existing Model comes back byte-identical.
 *
 * The scene is the committed one — `fixtures/e2e/preview-seed/renovation-36.json` — so "Option B is
 * unchanged" and "the survey is untouched" are read from bytes rather than asserted against a model
 * the test assembled itself.
 */
import { readFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { designOptionsOf } from '../../domain'
import type { DesignOption, Project } from '../../domain'
import { currentSchemaOf } from '../../domain/testing'
import { pt } from '../../geometry'
import { canonicalJson } from '../../lib'
import type { RoomOutlineShape } from '../intents'
import { applyIntent } from '../index'
import { intent } from '../testing'

const fixturesRoot = resolve(dirname(fileURLToPath(import.meta.url)), '../../../fixtures')
const seed = JSON.parse(
  readFileSync(join(fixturesRoot, 'e2e', 'preview-seed', 'renovation-36.json'), 'utf8'),
) as { projects: { data: Project }[] }

const FLOOR = 'seed-001'
const W2 = 'seed-wall-003'
const A = 'option-a'
const B = 'option-b'
/** The `Sofa (3-seat)` design the scene's library already holds. */
const SOFA = 'seed-006'

/** A fresh copy of the scene: no test may see another's writes. */
const project = (): Project => currentSchemaOf(seed.projects[0]!.data, 8)

function optionOf(source: Project, id: string): DesignOption {
  const found = designOptionsOf(source).find((entry) => entry.id === id)
  if (found === undefined) throw new Error(`the fixture holds no Design Option ${id}`)
  return found
}

/** A Rectangle of Floor clear of the Kitchen (x 700…3925) and the Bedroom (x 5000…8000, y 800…3200). */
const PAD: RoomOutlineShape = {
  kind: 'preset',
  preset: { kind: 'rectangle', width: 2000, depth: 1500 },
  centre: pt(6500, 5000),
  orientationDeg: 0,
}

/** The same Rectangle moved far enough away to overlap nothing, not even a proposed Room. */
const FAR_PAD: RoomOutlineShape = {
  kind: 'preset',
  preset: { kind: 'rectangle', width: 1200, depth: 1200 },
  centre: pt(10000, 5000),
  orientationDeg: 0,
}

/** A renovation edit is a delta: the survey it is drawn over cannot have moved by one byte. */
function expectSurveyUntouched(before: Project, after: Project): void {
  expect(canonicalJson(after.existingModel)).toBe(canonicalJson(before.existingModel))
}

/** The one refusal code a bad `target` earns, whatever the Intent. */
function expectUnknownTarget(result: { ok: true } | { ok: false; code: string }): void {
  if (result.ok === true) throw new Error('an Intent aimed at a Design Option that does not exist was accepted')
  expect(result.code).toBe('unknown-target')
}

describe('creating proposed work', () => {
  it('cuts a new Opening into an Existing Wall as proposed work', () => {
    const before = project()
    const result = applyIntent(
      before,
      intent(
        'opening.create',
        {
          floorId: FLOOR,
          hostWallId: W2,
          kind: 'door',
          label: 'Door 9',
          start: 1000,
          width: 900,
          sill: 0,
          head: 2100,
          swing: 'left',
          hingeSide: 'start',
          target: { designOptionId: A },
        },
        ['new-door'],
      ),
    )
    if (!result.ok) throw new Error(`the proposed door was refused: ${result.code}`)
    const proposed = optionOf(result.project, A).proposed.openings
    expect(proposed.map((opening) => opening.id)).toEqual(['new-door'])
    // Invented from nothing, which is an empty list and not an absent field: absent means Existing
    // work (#69 §3).
    expect(proposed[0]!.predecessorIds).toEqual([])
    expectSurveyUntouched(before, result.project)
    expect(optionOf(result.project, B).proposed.openings).toEqual([])
  })

  it('draws a new Room inside the Option', () => {
    const before = project()
    const result = applyIntent(
      before,
      intent('room.create', { floorId: FLOOR, outline: PAD, target: { designOptionId: A } }, ['new-room', 'e1', 'e2', 'e3', 'e4']),
    )
    if (!result.ok) throw new Error(`the proposed Room was refused: ${result.code}`)
    const proposed = optionOf(result.project, A).proposed.rooms
    expect(proposed.map((room) => room.id)).toEqual(['new-room'])
    expect(proposed[0]!.predecessorIds).toEqual([])
    expect(proposed[0]!.name).toBe('Room 1')
    expectSurveyUntouched(before, result.project)
  })

  it('stands the whole household shelter pack inside the Option', () => {
    const before = project()
    // Room, door, 4 Walls, 4 Junctions, 4 Edges (#67 §17).
    const ids = ['shelter-room', 'shelter-door', 'w1', 'w2', 'w3', 'w4', 'j1', 'j2', 'j3', 'j4', 'e1', 'e2', 'e3', 'e4']
    const result = applyIntent(
      before,
      intent(
        'room.placeShelter',
        { floorId: FLOOR, centre: pt(10000, 5000), orientationDeg: 0, target: { designOptionId: A } },
        ids,
      ),
    )
    if (!result.ok) throw new Error(`the proposed shelter was refused: ${result.code}`)
    const proposed = optionOf(result.project, A).proposed
    expect(proposed.rooms.map((room) => room.id)).toEqual(['shelter-room'])
    expect(proposed.openings.map((opening) => opening.id)).toEqual(['shelter-door'])
    expect(proposed.walls.map((wall) => wall.id)).toEqual(['w1', 'w2', 'w3', 'w4'])
    expect(proposed.wallJunctions.map((junction) => junction.id)).toEqual(['j1', 'j2', 'j3', 'j4'])
    const pack = [...proposed.rooms, ...proposed.openings, ...proposed.walls, ...proposed.wallJunctions]
    for (const record of pack) expect(record.predecessorIds).toEqual([])
    // A Wall reference is unique in the Project, so the four Walls of one pack take four different
    // numbers even though none of them stands in the survey the counter used to read (#64 §1).
    expect(new Set(proposed.walls.map((wall) => wall.ref)).size).toBe(4)
    expectSurveyUntouched(before, result.project)
    expect(optionOf(result.project, B).proposed.walls).toEqual([])
  })

  it('places an Item Design from the library into the Option, reusing the design', () => {
    const before = project()
    const result = applyIntent(
      before,
      intent('plan.placeDesign', { floorId: FLOOR, itemDesignId: SOFA, target: { designOptionId: A } }, ['new-sofa']),
    )
    if (!result.ok) throw new Error(`the proposed placement was refused: ${result.code}`)
    const proposed = optionOf(result.project, A).proposed.placedItems
    expect(proposed.map((item) => item.id)).toEqual(['new-sofa'])
    expect(proposed[0]!.itemDesignId).toBe(SOFA)
    expect(proposed[0]!.predecessorIds).toEqual([])
    // Reuse, never a copy: the library holds the same one design it held before.
    expect(result.project.itemDesigns.map((design) => design.id)).toEqual(before.itemDesigns.map((design) => design.id))
    expectSurveyUntouched(before, result.project)
  })

  it('authors a catalog item once and proposes only its placement', () => {
    const before = project()
    const result = applyIntent(
      before,
      intent('plan.addObject', { floorId: FLOOR, catalogKey: 'armchair', target: { designOptionId: A } }, ['new-design', 'new-item']),
    )
    if (!result.ok) throw new Error(`the proposed catalog item was refused: ${result.code}`)
    // An Item Design belongs to the Project's library, not to one Option: the same design can be
    // placed in the survey and in three proposals, and #72 copies it between Projects whole.
    expect(result.project.itemDesigns.map((design) => design.id)).toContain('new-design')
    const proposed = optionOf(result.project, A).proposed.placedItems
    expect(proposed.map((item) => item.id)).toEqual(['new-item'])
    expect(proposed[0]!.itemDesignId).toBe('new-design')
    expectSurveyUntouched(before, result.project)
  })

  it('numbers a proposed Room past the Rooms the Option already proposes', () => {
    const before = project()
    const first = applyIntent(
      before,
      intent('room.create', { floorId: FLOOR, outline: PAD, target: { designOptionId: A } }, ['r1', 'e1', 'e2', 'e3', 'e4']),
    )
    if (!first.ok) throw new Error(`the first proposed Room was refused: ${first.code}`)
    const second = applyIntent(
      first.project,
      intent('room.create', { floorId: FLOOR, outline: FAR_PAD, target: { designOptionId: A } }, ['r2', 'e5', 'e6', 'e7', 'e8']),
    )
    if (!second.ok) throw new Error(`the second proposed Room was refused: ${second.code}`)
    expect(optionOf(second.project, A).proposed.rooms.map((room) => room.name)).toEqual(['Room 1', 'Room 2'])
  })

  it('refuses a proposed Room that overlaps one the same Option proposes', () => {
    const before = project()
    const first = applyIntent(
      before,
      intent('room.create', { floorId: FLOOR, outline: PAD, target: { designOptionId: A } }, ['r1', 'e1', 'e2', 'e3', 'e4']),
    )
    if (!first.ok) throw new Error(`the first proposed Room was refused: ${first.code}`)
    const second = applyIntent(
      first.project,
      intent('room.create', { floorId: FLOOR, outline: PAD, target: { designOptionId: A } }, ['r2', 'e5', 'e6', 'e7', 'e8']),
    )
    if (second.ok === true) throw new Error('two Rooms drawn on the same patch of Floor were accepted')
    expect(second.code).toBe('room-blocked')
  })

  it('refuses a proposed Room that overlaps the survey', () => {
    const before = project()
    // The Kitchen's own patch of Floor — x 700…3925, y 700…5400 — proposed into an Option: the
    // survey is what it would overlap.
    const kitchen: RoomOutlineShape = {
      kind: 'preset',
      preset: { kind: 'rectangle', width: 3225, depth: 4700 },
      centre: pt(2312.5, 3050),
      orientationDeg: 0,
    }
    const result = applyIntent(
      before,
      intent('room.create', { floorId: FLOOR, outline: kitchen, target: { designOptionId: A } }, ['r1', 'e1', 'e2', 'e3', 'e4']),
    )
    if (result.ok === true) throw new Error('a proposed Room drawn on top of the Kitchen was accepted')
    expect(result.code).toBe('room-blocked')
  })
})

describe('creating with no Design Option in hand', () => {
  /** The same scene before anyone drew an alternative over it. */
  const bare = (): Project => {
    const source = project()
    return { ...source, designOptions: [] }
  }

  it('writes the Existing Model of a Project that carries no Design Option', () => {
    const before = bare()
    const opened = applyIntent(
      before,
      intent('opening.create', { floorId: FLOOR, hostWallId: W2, kind: 'door', label: 'Door 9', start: 1000, width: 900, sill: 0, head: 2100, swing: 'left', hingeSide: 'start' }, ['door']),
    )
    if (!opened.ok) throw new Error(`the door was refused: ${opened.code}`)
    expect(opened.project.existingModel.openings.map((opening) => opening.id)).toContain('door')
    // Absent, not empty: an empty list is a proposed record invented from nothing (#69 §3).
    expect(opened.project.existingModel.openings.find((opening) => opening.id === 'door')!.predecessorIds).toBeUndefined()
    const room = applyIntent(before, intent('room.create', { floorId: FLOOR, outline: PAD }, ['new-room', 'e1', 'e2', 'e3', 'e4']))
    if (!room.ok) throw new Error(`the Room was refused: ${room.code}`)
    expect(room.project.existingModel.rooms.map((entry) => entry.id)).toContain('new-room')
    const placed = applyIntent(before, intent('plan.placeDesign', { floorId: FLOOR, itemDesignId: SOFA }, ['item']))
    if (!placed.ok) throw new Error(`the placement was refused: ${placed.code}`)
    expect(placed.project.existingModel.placedItems.map((item) => item.id)).toContain('item')
  })

  it('refuses the Existing Model of a Project that carries one, until the correction is reviewed', () => {
    // Not a #133 rule but the reason #133 exists: once the Project holds an alternative, the survey
    // is the baseline every Option is drawn against and only `renovation.correctExistingModel` may
    // move it (#69 §12). Without a `target` these tools therefore have nowhere to write.
    const before = project()
    for (const edit of [
      intent('opening.create', { floorId: FLOOR, hostWallId: W2, kind: 'door', label: 'Door 9', start: 1000, width: 900, sill: 0, head: 2100, swing: 'left', hingeSide: 'start' }, ['door']),
      intent('room.create', { floorId: FLOOR, outline: PAD }, ['r1', 'e1', 'e2', 'e3', 'e4']),
      intent('plan.placeDesign', { floorId: FLOOR, itemDesignId: SOFA }, ['item']),
      intent('plan.addObject', { floorId: FLOOR, catalogKey: 'armchair' }, ['d1', 'i1']),
    ]) {
      const result = applyIntent(before, edit)
      if (result.ok === true) throw new Error(`${edit.type} rewrote the baseline with no Design Option in hand`)
      expect(result.code).toBe('baseline-correction-required')
    }
  })

  it('refuses a Design Option that does not exist', () => {
    const before = project()
    expectUnknownTarget(
      applyIntent(before, intent('opening.create', { floorId: FLOOR, hostWallId: W2, kind: 'door', label: 'Door 9', start: 1000, width: 900, sill: 0, head: 2100, swing: 'left', hingeSide: 'start', target: { designOptionId: 'no-such-option' } }, ['door'])),
    )
    expectUnknownTarget(
      applyIntent(before, intent('room.create', { floorId: FLOOR, outline: PAD, target: { designOptionId: 'no-such-option' } }, ['r1', 'e1', 'e2', 'e3', 'e4'])),
    )
    expectUnknownTarget(
      applyIntent(before, intent('plan.placeDesign', { floorId: FLOOR, itemDesignId: SOFA, target: { designOptionId: 'no-such-option' } }, ['item'])),
    )
    expectUnknownTarget(
      applyIntent(before, intent('plan.addObject', { floorId: FLOOR, catalogKey: 'armchair', target: { designOptionId: 'no-such-option' } }, ['d1', 'i1'])),
    )
  })
})
