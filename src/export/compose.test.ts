/**
 * A composed Plan sheet carries the Floor's Walls and Rooms (#128).
 *
 * The exported sheet once drew the Plan Image and the footprints but not the Walls standing
 * among them, and the goldens caught that only as a whole-file diff nobody reads line by line.
 * This is the explicit check: compose a Plan View of the Notes review scene — the shipped seed,
 * migrated and validated through the same chain `notesExport.test.ts` holds every sheet to —
 * and name the layers the Floor's own geometry owes the paper: `walls`, `rooms` and
 * `room-labels`, each with at least one item in it. If `compose.ts` ever stops drawing Walls or
 * Rooms, this fails by the layer's name rather than by a golden nobody reads.
 */
import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { migrateProject, validateProject } from '../domain'
import type { Project } from '../domain'
import { composeSheet } from './index'
import type { ExportClock, Recipe, RecipeViewRef } from './types'

const CLOCK: ExportClock = { now: () => '2026-11-25T09:00:00.000Z', localDate: () => '2026-11-25' }

const PLAN_VIEW_ID = 'seed-view-001'
const PLAN: RecipeViewRef = { kind: 'plan', viewId: PLAN_VIEW_ID }

type Envelope = { projects: { schemaVersion: number; data: unknown }[] }

/** The scene as the app holds it today: through the migration chain the app runs, then validated. */
function scene(): Project {
  const envelope = JSON.parse(
    readFileSync(new URL('../../fixtures/e2e/preview-seed/notes-review-scene.json', import.meta.url), 'utf8'),
  ) as Envelope
  const record = envelope.projects[0]!
  const migrated = migrateProject(record.data, record.schemaVersion, () => [])
  if (!migrated.ok) expect.fail(`the Notes scene did not migrate: ${migrated.error.message}`)
  const checked = validateProject(migrated.project as Project)
  if (!checked.ok) {
    expect.fail(`the Notes scene does not validate: ${checked.problems.map((one) => `${one.path}: ${one.message}`).join('; ')}`)
  }
  return migrated.project as Project
}

/** The plainest recipe that exists: the sheet furniture is not what this file is about. */
function recipe(view: RecipeViewRef): Recipe {
  return {
    views: [view],
    format: 'svg',
    pageSize: 'A4',
    orientation: 'auto',
    scale: 'fit',
    pngLongEdge: 2048,
    titleBlock: true,
    grid: false,
    unit: 'mm',
    precision: 0,
  }
}

/** The composed sheet, or the reason the sheet does not exist. */
function compose(project: Project) {
  const composed = composeSheet({ project, revision: 1 }, PLAN, recipe(PLAN), CLOCK, '0.0.0-test')
  if (!composed.ok) throw new Error(`composing the sheet failed: ${composed.reason}`)
  return composed
}

describe('a composed Plan sheet carries the Walls and Rooms of the Floor (#128)', () => {
  const drawing = compose(scene()).drawing
  for (const key of ['walls', 'rooms', 'room-labels'] as const) {
    it(`draws the ${key} layer with something in it`, () => {
      const layer = drawing.layers.find((row) => row.key === key)
      expect(layer, `the sheet's drawing has a ${key} layer`).toBeDefined()
      expect(layer!.items.length, `the ${key} layer carries at least one item`).toBeGreaterThan(0)
    })
  }
})
