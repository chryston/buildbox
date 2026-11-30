/**
 * The Item Origin's `Pick on canvas` resolves its snap in millimetres per pixel (#128).
 *
 * The pick runs the same resolver as every other tool (#59 §5), and the resolver's third
 * argument is millimetres per pixel while `viewport.zoom` is pixels per millimetre. Handing it
 * the zoom made the acquisition reach 12 mm at 12× and 1 mm at 0.5× — the very inversion
 * criterion 5 names, which is exactly the defect #128 found a second time in the annotation
 * endpoint. So the two zooms are tested as the pair that pins the units down: at 0.1 px/mm a
 * candidate 10 mm from the pointer is well inside the 120 mm the twelve pixels are worth, and
 * the pick answers with the candidate's exact point; at 12 px/mm the same 10 mm is far outside
 * the 1 mm the twelve pixels are worth, and the pick answers with the raw local point.
 *
 * Coordinates: the placement's `worldTransform` is the identity (see `PLACEMENT` below), so the
 * item-local point the pick resolves equals the Floor point the pointer aims at; with no pan and
 * jsdom's zeroed bounding rect, a Floor point is at client `point × zoom`.
 */
import { readFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { fireEvent, render } from '@testing-library/react'
import { useRef } from 'react'
import { beforeEach, describe, expect, it } from 'vitest'
import { effectiveFloor, effectiveModel } from '../../derive'
import type { RenovationState, SnapCandidate, SnapKind } from '../../derive'
import type { Point2, Project } from '../../domain'
import { PlanViewCanvas } from './PlanViewCanvas'

// jsdom ships no PointerEvent in every build, and the canvas answers pointer events only.
if (typeof globalThis.PointerEvent === 'undefined') {
  globalThis.PointerEvent = class extends Event {
    clientX: number
    clientY: number
    button: number
    pointerId: number
    isPrimary: boolean

    constructor(type: string, init: PointerEventInit = {}) {
      super(type, { ...init, bubbles: true })
      this.clientX = init.clientX ?? 0
      this.clientY = init.clientY ?? 0
      this.button = init.button ?? 0
      this.pointerId = init.pointerId ?? 1
      this.isPrimary = init.isPrimary ?? true
    }
  } as unknown as typeof PointerEvent
}

const fixturesRoot = resolve(dirname(fileURLToPath(import.meta.url)), '../../../fixtures')
const seededFile = JSON.parse(
  readFileSync(join(fixturesRoot, 'domain', 'v12', 'beams.json'), 'utf8'),
) as { project: Project }
const seeded = structuredClone(seededFile.project)

const floorId = 'seed-001'
/**
 * The kitchen base, taken as the fixture places it: its translation equals its design's Item
 * Origin, so its `worldTransform` is the identity and the item-local point the pick resolves
 * equals the Floor point the pointer aims at.
 */
const PLACEMENT = 'seed-002'

const project = seeded

const model = effectiveModel(project, floorId, null)
const derivedFloor = effectiveFloor(project, 0, floorId, null)

/** Every entity is Existing, so the Display draws it and the footprint answers the pointer. */
const states = new Map<string, RenovationState>([
  ...model.walls.map((row) => [row.entity.id, row.renovationState] as [string, RenovationState]),
  ...model.placedItems.map((row) => [row.entity.id, row.renovationState] as [string, RenovationState]),
])

/** One `Corner` candidate, in the item's local millimetres — the identity transform is the Floor's. */
const CORNER: readonly SnapCandidate[] = [
  { point: { x: 1000, y: 1000 }, kind: 'endpoint', label: 'Corner' },
]
/** The pointer 10 mm along x from the candidate: inside 120 mm, outside 1 mm, outside the old 1.2 mm. */
const AIM: Point2 = { x: 1010, y: 1000 }

let picks: Point2[]

function Harness({ zoom }: { zoom: number }): React.ReactNode {
  const hostRef = useRef<HTMLDivElement | null>(null)
  const svgRef = useRef<SVGSVGElement | null>(null)
  return (
    <div ref={hostRef} data-testid="host" style={{ width: 400, height: 300 }}>
      <PlanViewCanvas
        hostRef={hostRef}
        svgRef={svgRef}
        floor={derivedFloor}
        showPlanImage={false}
        imageSrc={null}
        viewport={{ zoom, panX: 0, panY: 0 }}
        onViewport={() => {}}
        tool="select"
        selection={PLACEMENT}
        onSelect={() => {}}
        dragPreview={null}
        onDragPreview={() => {}}
        onMoveItem={() => {}}
        onRotateItem={() => {}}
        designPreview={null}
        pickingOrigin
        originCandidates={CORNER}
        snapKinds={new Set<SnapKind>(['endpoint'])}
        onPickOrigin={(origin) => picks.push(origin)}
        unit="mm"
        precision={0}
        angleSnap={{ enabled: false, incrementDeg: 15 }}
        renovation={{ states, pickStates: [] }}
      />
    </div>
  )
}

/** One press on the placement's own footprint, twelve-pixel acquisition decided by `zoom`. */
const pressOrigin = (zoom: number): void => {
  const node = document.querySelector(`[data-ref="${PLACEMENT}"][data-ref-role="placed-item"]`)
  expect(node, `${PLACEMENT} is drawn as a placed item on the Plan View`).not.toBeNull()
  fireEvent.pointerDown(node as Element, {
    clientX: AIM.x * zoom,
    clientY: AIM.y * zoom,
    button: 0,
    pointerId: 1,
    isPrimary: true,
  })
}

beforeEach(() => {
  picks = []
})

describe('the Item Origin pick acquires at twelve pixels (#128)', () => {
  it('takes the Corner 10 mm away at 0.1 px/mm, where twelve pixels are 120 mm', () => {
    render(<Harness zoom={0.1} />)
    pressOrigin(0.1)
    // The old inverted code had a 1.2 mm reach here and would answer with the raw local point.
    expect(picks).toEqual([{ x: 1000, y: 1000 }])
  })

  it('leaves the free point at 12 px/mm, where twelve pixels are 1 mm', () => {
    render(<Harness zoom={12} />)
    pressOrigin(12)
    // The old inverted code had a 144 mm reach here and would answer with the Corner instead.
    expect(picks).toEqual([AIM])
  })
})
