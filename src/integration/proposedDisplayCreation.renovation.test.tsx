/**
 * New work drawn into a Design Option (#133).
 *
 * The Existing-display half of this story is told in `existingDisplay.renovation.test.tsx`: with an
 * Option in the Project, a new item is a change to the baseline, so it stops at the correction
 * dialog. The other half is the point of the Proposed and Combined displays — a record that has no
 * predecessor at all, because it has never existed. Nothing is asked, nothing of the survey moves,
 * and the Option is the only thing that grows.
 *
 * The row is the whole feature from the person's side: `Place item` on the tool strip opens the
 * Library menu, which is a rail control rather than a tool the strip could arm itself.
 *
 * The fixture is the `renovation-views` scene with its default view bound to Option A, the same
 * scene the Existing-display file reads.
 */
import { readFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it } from 'vitest'
import { designOptionsOf } from '../domain'
import type { DesignOption, Project, RenovationDisplay } from '../domain'
import { currentSchemaOf } from '../domain/testing'
import App from '../App'
import { PLAN_IMAGE_ACCEPT, WorkspaceProvider, workspaceStore, type WorkspaceServices } from '../ui'
import type { Viewport, ViewportCache } from '../ui'
import { openTestView, renderWithBindings as render, TEST_EXPORT_PORT, type TestView } from '../ui/legacy/testing'

const fixturesRoot = resolve(dirname(fileURLToPath(import.meta.url)), '../../fixtures')
const FLOOR = 'seed-001'
const A = 'option-a'
const B = 'option-b'

function seedProject(display: RenovationDisplay): Project {
  const seed = JSON.parse(
    readFileSync(join(fixturesRoot, 'e2e', 'preview-seed', 'renovation-views.json'), 'utf8'),
  ) as { projects: { data: Project }[] }
  const project = currentSchemaOf(seed.projects[0]!.data, 8)
  for (const each of project.views) {
    each.designOptionId = A
    each.renovationDisplay = display
  }
  return project
}

function testWorkspaceServices(): WorkspaceServices {
  const cache = new Map<string, Viewport>()
  const viewportCache: ViewportCache = {
    read: async (viewKey) => cache.get(viewKey),
    write: (viewKey, viewport) => {
      cache.set(viewKey, viewport)
    },
    readActive: async () => null,
    writeActive: () => {},
    readPane: async () => null,
    writePane: () => {},
  }
  return {
    intent: view.services.intent,
    assetUrls: view.services.assetUrls,
    now: () => '2026-01-01T00:00:00.000Z',
    readPlanImage: () => Promise.reject(new Error('jsdom models no file reader')),
    planImageAccept: PLAN_IMAGE_ACCEPT,
    planCatalogue: [{ key: 'sofa-2', label: 'Sofa 2-seater' }],
    viewportCache,
    exportDrawings: TEST_EXPORT_PORT,
  }
}

let view: TestView

async function renderWorkspace(display: RenovationDisplay): Promise<void> {
  view = await openTestView(seedProject(display))
  workspaceStore.getState().reset()
  render(
    <WorkspaceProvider
      session={view.session}
      services={testWorkspaceServices()}
      onReturnToProjects={() => {}}
      onShowSaveFailure={() => {}}
    >
      <App />
    </WorkspaceProvider>,
    view,
    { onWorkspace: true },
  )
  await screen.findByTestId('floor-plan-canvas')
}

const revision = (): number => view.session.getSnapshot().revision

const optionOf = (project: Project, id: string): DesignOption => {
  const found = designOptionsOf(project).find((each) => each.id === id)
  if (found === undefined) throw new Error(`the fixture holds no Design Option ${id}`)
  return found
}

beforeEach(() => {
  workspaceStore.getState().reset()
})

describe('placing an item in a display that shows proposed work', () => {
  for (const display of ['proposed', 'combined'] as const) {
    it(`writes it into the Option from the \`Place item\` row on the ${display} display`, async () => {
      const user = userEvent.setup()
      await renderWorkspace(display)
      const before = revision()
      const started = view.project()
      const survey = started.existingModel.placedItems.length
      const inA = optionOf(started, A).proposed.placedItems.length
      const inB = optionOf(started, B).proposed.placedItems.length

      // The row is the affordance: it opens the Library menu, because choosing an item is a menu,
      // not a tool the strip could arm.
      await user.click(screen.getByTestId('renovation-tool-placeItem'))
      await user.click(screen.getByTestId('add-sofa-2'))

      // No correction dialog: the survey is not being touched, so no Option has to agree to anything.
      expect(screen.queryByTestId('correct-existing-dialog')).toBeNull()
      await waitFor(() => expect(revision()).toBe(before + 1))

      const project = view.project()
      const proposed = optionOf(project, A).proposed.placedItems
      expect(proposed).toHaveLength(inA + 1)
      const added = proposed[proposed.length - 1]!
      expect(added.floorId).toBe(FLOOR)
      // Invented from nothing: an empty predecessor list, which is how a proposed record says so (#69 §3).
      expect(added.predecessorIds).toEqual([])
      // The other Option and the survey are untouched: one Option's idea is nobody else's.
      expect(optionOf(project, B).proposed.placedItems).toHaveLength(inB)
      expect(project.existingModel.placedItems).toHaveLength(survey)
      expect(view.session.getSnapshot().history?.undoLabel).toBe('Add item')
    })
  }

  it('stops at the correction dialog on the Existing display instead', async () => {
    // The Display is the mode switch, so the same two presses on `Existing` are a baseline edit and
    // ask first (#69 §12) — the row is not quietly writing into the Option behind the person's back.
    const user = userEvent.setup()
    await renderWorkspace('existing')
    const before = revision()
    const inA = optionOf(view.project(), A).proposed.placedItems.length

    await user.click(screen.getByTestId('renovation-tool-placeItem'))
    await user.click(screen.getByTestId('add-sofa-2'))

    expect(await screen.findByTestId('correct-existing-dialog')).toBeInTheDocument()
    expect(revision()).toBe(before)
    expect(optionOf(view.project(), A).proposed.placedItems).toHaveLength(inA)
  })
})
