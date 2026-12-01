/**
 * The Floor workspace (#55, #56): the production Plan View and the chrome the issues
 * prescribe — header (`← Projects`, name, save status, Undo/Redo, Project settings), one
 * fixed-height toolbar, a left rail of view card above selection inspector, the canvas, and
 * slots for the draft bar and warning strip.
 *
 * Every write is one Intent through the session, exactly as the flagged floor plan wrote
 * since #49: a drag is one `plan.updateObject` at the end of the gesture, an upload is one
 * `plan.setImage` with its Asset, a calibration is one `plan.calibrate`, a Floor rename is
 * one `floor.rename`. The viewport and which Floor and view are open are the one thing that
 * bypasses the session — device-local view state, never history (#20 §4) — and they go
 * through the `ViewportCache` port instead.
 *
 * The Floor and Plan View the workspace is looking at are pointers into the Project, never
 * owners of it (#25): every selector below takes the Floor id, so nothing drawn, snapped or
 * selected can cross a Floor boundary.
 */
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import type { PointerEvent as ReactPointerEvent, ReactNode } from 'react'
import { originSnapCandidates, usableIntervals, deriveWarnings, roomDeleteBlockFor, roomFaceCandidates, SNAP_ACQUISITION_PX, displayModel, displayProject, displayStates, effectiveFloor, effectiveModel, deriveBeams, deriveSkirting, deriveServices, skirtingFaceTargets, skirtingSnapSources, deriveRooms, deriveWalls, layerAccessOf, effectiveLayerOrder, effectiveLayerSetting, entityLayerKeys, elevationScene, elevationFrameOf, enabledVerticalSnapKinds, rangeClasses, resolveSnap, snapCandidateAllowed, snapCandidates, verticalSnapCandidates, commentAnchorPoint, commentsForView, annotationsForView, effectiveAnnotationStyle, commentFeatureLabel } from '../../derive'
import type { LayerAccess, Pt, RenovationState, RoomFaceCandidate, Warning } from '../../derive'
import { wallOpenings, drawElevationView } from '../../drawing'
import type { BadgeSubject, LayerGates, MarkSubject, NoteBadgeSubject, NotePinSubject, OpeningPreview, RangeGates, RoomProposal } from '../../drawing'
import type { Annotation, AnnotationEndpoint, AnnotationPosition, AnnotationType, CommentAnchor, EntityId, ElevationView, Point2, Project, RenovationDisplay, WallClassification } from '../../domain'
import { anchorChoosesScope, COMMENT_SCOPE_ALL, commentIsOpen, DEFAULT_COMMENT_PRIORITY, cabinetFeatureIds, DEFAULT_FEATURE_T, designOptionsOf, duplicateCommentIds, duplicateAnnotationIds, elevationViewsOf, isLinearFeature, ownerKindOfDesign, registeredFeatureIds, allServices, nextBeamLabel, nextSkirtingLabel, skirtingOf, skirtingLabel, nextOpeningLabel, summarizeFloorDependencies, viewDesignOptionId, viewRenovationDisplay, drawingLayerById, drawingLayersOf, NEW_LAYER_COLOR, UNLAYERED_LAYER_KEY, viewLayerSettingOverride, designHeight, beamsOf, annotationPositionIsRect, endpointIsAnchored, savedViewById, annotationDefaultLayerName, annotationDefaultLayerColor, ANNOTATION_SCOPE_ALL, DEFAULT_REVISION_CLOUD_WIDTH_MM, DEFAULT_REVISION_CLOUD_HEIGHT_MM, savedViewsOf, viewActiveLayerId } from '../../domain'
import type { SessionAsset } from '../../session'
import type { DeleteWallReview, EditTarget, Intent, IntentType, NotesDependencyReport, NotesResolution, PayloadOf, RoomOutlineShape } from '../../edit'
import {
  usePlanImageSrc,
  useSaveStatus,
  useWorkspaceDispatch,
  useWorkspaceProject,
  useWorkspaceRoot,
} from './WorkspaceRoot'
import type { PreparedPlanImage } from './WorkspaceRoot'
import {
  decodeActiveViews,
  encodeActiveViews,
  itemLibrary,
  planImageForView,
  planItemsForFloor,
  planViewKey,
  planViewsForFloor,
  placedOrigin,
  resolvePlanView,
} from './planModel'
import { CALIBRATION_REQUIRED_HINT, DRAW_TOOLS, WORKSPACE_TOOLS, floorNeedsCalibration, toolIsGated, toolTitle } from './toolbarRegistry'
import { WallDraftOverlay, emptyWallDraft } from './wall/WallDraftOverlay'
import { OpeningDraftOverlay } from './opening/OpeningDraftOverlay'
import { OpeningInspector } from './opening/OpeningInspector'
import { DeleteWallReviewDialog } from './wall/DeleteWallReviewDialog'
import { NotesReviewDialog } from './notes/NotesReviewDialog'
import { emptyOpeningDraft, openingAim } from './opening/openingDraft'
import type { OpeningAim, OpeningDraft } from './opening/openingDraft'
import { DEFAULT_OPENING_PRESET_ID, openingPresetRow, resolveOpeningPreset } from './opening/openingPresets'
import { formatMm, readoutMm } from './displayUnits'
import { VerticalExtentRows } from './VerticalExtentFields'
import type { ExtentNumberFormat } from './verticalExtentFields'
import { openingExtentView, placementExtentView, wallExtentView } from './verticalExtentFields'
import { WallInspector } from './wall/WallInspector'
import { RoomInspector } from './rooms/RoomInspector'
import { RoomDraftOverlay } from './rooms/RoomDraftOverlay'
import { ShelterLayer } from './rooms/ShelterLayer'
import { roomDraftOutline, roomOutlineShapePath, roomOverlapPreview, shelterName, shelterOutline, shelterPackName } from './rooms/roomDraft'
import { roomMembershipSentence } from './rooms/membership'
import { RoomFacePicker, roomEdgeRows } from './rooms/RoomFacePicker'
import { FacePickLayer } from './rooms/FacePickLayer'
import type { PathDraft } from './shape/draftPath'
import { mergeableNeighbour } from './wall/wallDraft'
import type { WallChainDraft, WallDraft } from './wall/wallDraft'
import { fitRect, planFitViewport } from './viewport'
import type { Viewport } from './viewport'
import { WarningStrip } from './warnings/WarningStrip'
import { subjectBoxes, warningBox } from './warnings/locateWarning'
import type { Box } from './warnings/locateWarning'
import { enabledKindsOf, useWorkspace, workspaceStore } from './workspaceStore'
import { WorkspaceShell } from './WorkspaceShell'
import { NotesPanel, NotesPanelToggle } from './notes/NotesPanel'
import { notesSessionStore, useNotesSession } from './notes/notesSession'
import { ToolbarMenu, ToolbarMenuItem, WorkspaceToolbar } from './WorkspaceToolbar'
import type { ToolbarGroup } from './WorkspaceToolbar'
import { PlanViewCanvas } from './PlanViewCanvas'
import { SavedViewCard } from './SavedViewCard'
// #75: the split workspace's second pane, the card that names the view it draws, the tool that draws
// a view line, and the confirm that removes one.
import { ElevationPane, elevationPaneTitle } from './ElevationPane'
import { ElevationSnapsMenu } from './elevation/ElevationSnapsMenu'
import { ElevationViewCard } from './ElevationViewCard'
import { elevationLineProblem } from './ElevationDefinitionSection'
import { DeleteElevationViewDialog } from './DeleteElevationViewDialog'
import { ElevationDraftOverlay } from './elevation/ElevationDraftOverlay'
import { BeamDraftOverlay } from './beam/BeamDraftOverlay'
import type { BeamDraft } from './beam/BeamDraftOverlay'
import { emptyBeamDraft } from './beam/BeamDraftOverlay'
import { BeamInspector } from './beam/BeamInspector'
import { DEFAULT_BEAM_DEPTH_MM, DEFAULT_BEAM_WIDTH_MM } from './beam/beamDefaults'
import { SkirtingInspector } from './skirting/SkirtingInspector'
import { ServiceInspector } from './service/ServiceInspector'
import { ServiceToolLayer, emptyServiceDraft } from './service/ServiceToolLayer'
import type { ServiceDraft } from './service/ServiceToolLayer'
import { SkirtingToolLayer, emptySkirtingDraft } from './skirting/SkirtingToolLayer'
import type { SkirtingDraft } from './skirting/SkirtingToolLayer'
import type { ElevationDraftResult } from './elevation/ElevationDraftOverlay'
import type { ElevationDraft } from './elevation/elevationDraft'
import { clampPointToCanvas, depthDrag, elevationArrowPath, elevationLabelAt, elevationPrismPoints, emptyElevationDraft, farEdgeHandle } from './elevation/elevationDraft'
import { PlanViewRangeSection, rangeGaugeScale } from './PlanViewRangeSection'
import type { RangeGaugeScale } from './PlanViewRangeSection'
import { SelectionInspector } from './SelectionInspector'
import type { DesignEdit } from './SelectionInspector'
import { quarterTurn } from './rotateHandle'
import { ProjectSettingsDialog } from './ProjectSettingsDialog'
// #69's renovation surface, with #70's saved-view block and the words its undo labels are built
// from. `FloorWorkspace` is the one consumer, which is why the folder is imported directly.
import {
  DesignOptionsSection,
  MoveToOptionAction,
  RenovationErrorBanner,
  RenovationLegend,
  RenovationModeBar,
  RenovationOverlays,
  RenovationToolStrip,
  RenovationViewSection,
  RenovationLayers,
  layerSettingWord,
  DISPLAY_LABELS,
  DISPLAY_STATES,
  RenovationInspector,
  displayLabel,
  entityFields,
  openDemolishDialog,
  openForcedChoiceDialog,
  openCorrectExistingDialog,
  openRestoreDialog,
  openDeleteLayerDialog,
  openPasteDialog,
  baselineEditLocked,
  subjectOfIntent,
  successorOf,
} from './renovation'
import type { RenovationInspectorAction, RenovationInspectorLayer, RenovationInspectorLink, RenovationInspectorTarget, RenovationToolId, LayerSettingPatch } from './renovation'
import { canPasteHere, pasteClipboardStore, usePasteClipboard } from './pasteClipboard'
import { RENOVATION_STRINGS } from '../strings/renovation'
import { COMMENT_STRINGS } from '../strings/comments'
import { ANNOTATION_STRINGS, ANNOTATION_TYPE_LABELS } from '../strings/annotations'
import { AnnotationLayerPrompt } from './AnnotationLayerPrompt'
import { FIELDS_UNLOCKED, FieldsLockedContext } from './fieldsLock'
import type { FieldsLock } from './fieldsLock'
import { ForkDesignDialog, NewItemDialog } from './ItemDialogs'
import { SharedDesignPanel } from './SharedDesignPanel'
import { PlanPreviewOutlines } from './VerticalPreviewOverlay'
import { elevationEnvelopeBands, elevationHeightBands, envelopePlanOutlines, heightPreviewOutlines } from './verticalPreview'
import { ManageFloorsDialog } from './ManageFloorsDialog'
import { DeleteFloorDialog } from './DeleteFloorDialog'
import { DuplicateFloorDialog } from './DuplicateFloorDialog'
import type { DuplicateFloorInput } from './DuplicateFloorDialog'
import { TransferToFloorDialog } from './TransferToFloorDialog'
import type { TransferTarget } from './TransferToFloorDialog'
import { CalibrationOverlay } from './CalibrationOverlay'
import { ScaleCalibrationModal } from './ScaleCalibrationModal'
import { STRINGS, warningSentence } from '../strings'
import { ExportDialog } from './export/ExportDialog'

/** The package's per-file limit (#6): the largest Plan Image a file may be. */
const MAX_PLAN_IMAGE_BYTES = 50 * 1024 * 1024

/**
 * The id the proposal the Plan View paints is drawn under. It is never a Room's id: a proposal is
 * not in the model, and nothing may select it (#67 §7).
 */
const ROOM_PROPOSAL = '@room-proposal'

/**
 * The commands that take a record out of the model. Outside the Existing display these mean a
 * demolition record rather than a deletion (#70 criterion 26), which is why they are listed once here
 * instead of being recognised where each delete happens to be sent.
 */
const DELETES_ARE_DEMOLITIONS: readonly IntentType[] = [
  'wall.delete',
  'opening.delete',
  'plan.removeObject',
  'beam.delete',
  'skirting.delete',
  'service.delete',
]

/**
 * The commands that draw a new record. Their refusal is always said out loud: unlike an edit to a
 * record already on the screen, there is nothing left behind to show that the press was refused.
 */
const CREATES_ARE_ANNOUNCED: readonly IntentType[] = [
  'wall.createChain',
  'opening.create',
  'room.create',
  'beam.create',
  'skirting.create',
  'service.create',
]

/** The last placement on this Floor: the one a just-committed add has made. */
function lastPlacedId(project: Project, floorId: string): string | null {
  const { placedItems } = project.existingModel
  for (let index = placedItems.length - 1; index >= 0; index -= 1) {
    if (placedItems[index].floorId === floorId) return placedItems[index].id
  }
  return null
}

/** Below 1024 px the rail is a drawer and the toolbar gains `View & selection`. */
function useNarrow(): boolean {
  const [narrow, setNarrow] = useState(
    () => window.matchMedia('(max-width: 1023.98px)').matches,
  )
  useEffect(() => {
    const query = window.matchMedia('(max-width: 1023.98px)')
    const onChange = (): void => setNarrow(query.matches)
    query.addEventListener('change', onChange)
    return () => query.removeEventListener('change', onChange)
  }, [])
  return narrow
}

export function FloorWorkspace(): ReactNode {
  const { session, services, host } = useWorkspaceRoot()
  const project = useWorkspaceProject(session)
  const dispatch = useWorkspaceDispatch()
  const save = useSaveStatus(session)
  const history = session.getSnapshot().history

  // Which Floor and Plan View are open: device-local view state, resolved against the live
  // Project so a Floor deleted underneath the pointer falls back instead of blanking.
  const storedFloorId = useWorkspace((state) => state.activeFloorId)
  const viewsByFloor = useWorkspace((state) => state.activeViewByFloor)
  const activeHydrated = useWorkspace((state) => state.activeHydrated)
  const floorId = project.floors.some((each) => each.id === storedFloorId)
    ? storedFloorId
    : project.floors[0]?.id ?? null
  const floor = project.floors.find((entry) => entry.id === floorId) ?? null
  const views = planViewsForFloor(project, floorId)
  const view = resolvePlanView(project, floorId, floorId === null ? null : viewsByFloor[floorId] ?? null)
  /**
   * The Elevation View this Floor has open (#75 §1), the same kind of pointer as the Plan View above:
   * a stale id — a view deleted, a Floor switched, another window's name — falls back to the Floor's
   * first view rather than blanking the pane. An empty list is the honest empty state.
   */
  const activeElevationByFloor = useWorkspace((state) => state.activeElevationByFloor)
  const setActiveElevation = useWorkspace((state) => state.setActiveElevation)
  const splitRatio = useWorkspace((state) => state.splitRatio)
  /** The Elevation View's three `Snaps ▾` rows (#75 §7): UI-session, never saved, never undone. */
  const verticalSnapSettings = useWorkspace((state) => state.verticalSnapSettings)
  const setSplitRatio = useWorkspace((state) => state.setSplitRatio)
  const paneAlone = useWorkspace((state) => state.paneAlone)
  const setPaneAlone = useWorkspace((state) => state.setPaneAlone)
  const paneHydrated = useWorkspace((state) => state.paneHydrated)
  const elevationViews = useMemo(
    () => elevationViewsOf(project).filter((entry) => entry.floorId === floorId),
    [project, floorId],
  )
  const elevationView: ElevationView | null =
    elevationViews.find((entry) => entry.id === (floorId === null ? '' : activeElevationByFloor[floorId])) ??
    elevationViews[0] ??
    null
  const planImage = floor?.planImage ?? null
  const imageSrc = usePlanImageSrc(services.assetUrls, planImage?.assetHash ?? null)
  const image = planImageForView(project, view, imageSrc)
  const items = planItemsForFloor(project, floorId)
  const library = itemLibrary(project)
  /**
   * The Design Option this view draws (#70 §F). Flag-off, or a view with no Option, is `null`, and
   * every derivation below is the Existing Model exactly as it has always been.
   */
  const renovationOptionId = view !== null ? viewDesignOptionId(view) : null
  /** The Renovation Display this view draws (#70 §3). */
  const renovationDisplayNow: RenovationDisplay = view === null ? 'existing' : viewRenovationDisplay(view)
  /**
   * Where a new Wall, Opening, Room or Placed Item goes (#133). The Renovation Display is the mode
   * switch, and the question it answers is whether this Display shows proposed work at all. On
   * `Proposed` or `Combined` a new record is work that does not exist yet, so it lands in the Option
   * this view draws with an empty `predecessorIds` — invented from nothing (#69 §3). On `Existing` a
   * new record is a change to the baseline every Option is drawn against, and on `Demolition` the
   * Display shows none of the Option's work, so neither sends a Design Option: the write goes to the
   * Existing Model and the correction review decides it (#69 §12).
   */
  const creationTarget = useMemo(
    (): EditTarget => ({
      designOptionId: renovationDisplayNow === 'proposed' || renovationDisplayNow === 'combined' ? renovationOptionId : null,
      viewId: view?.id ?? null,
    }),
    [renovationDisplayNow, renovationOptionId, view?.id],
  )
  /**
   * The State of every entity this view's Renovation Display draws, and the only list of what the
   * Display draws at all: an entity absent from it is not on the canvas (#70 criterion 7). The
   * overlays themselves are `drawing`'s rules, laid on the outlines the canvas already has.
   *
   * A Floor aimed at no Design Option still has States — every entity Existing — because the click
   * to cycle and its candidate list read this map, and the Plan View Range divides a plain Floor's
   * content just as it divides an Option's (#74 criterion 9). `renovationStates` stays `null`
   * without an Option, so every renovation surface keeps refusing what no Option could answer.
   */
  const entityStates: ReadonlyMap<string, RenovationState> | null =
    floorId === null || view === null
      ? null
      : displayStates(displayModel(effectiveModel(project, floorId, renovationOptionId), viewRenovationDisplay(view)))
  const renovationStates: ReadonlyMap<string, RenovationState> | null =
    renovationOptionId === null ? null : entityStates
  /**
   * The Project the canvas's geometry is derived from. `deriveWalls` and `deriveRooms` derive the
   * standing set, but a Wall marked for demolition is still drawn — with the demolition overlay on it
   * (#70 §The four Renovation Displays) — so with an Option open the geometry comes from the same
   * Project with that Option's `demolishedIds` set aside. This decides only what *can* be drawn, and
   * junctions and faces are then computed over the Walls that are actually on screen; the Display's
   * own list above still decides what reaches the canvas.
   */
  const drawingProject = useMemo<Project>(
    () => displayProject(project, renovationOptionId),
    [project, renovationOptionId],
  )
  /** The Floor the canvas draws, from the session's one derive cache (#60 criterion 3). */
  const derivedFloor =
    floorId === null
      ? null
      : renovationOptionId === null
        ? session.deriveFloor(floorId, null)
        : effectiveFloor(drawingProject, session.getSnapshot().revision, floorId, renovationOptionId)
  /** The tidied Walls, faces and corners the Wall tool snaps to, from the same cache (#64 §6). */
  const floorWalls =
    floorId === null
      ? null
      : renovationOptionId === null
        ? session.deriveWalls(floorId, null)
        : deriveWalls(drawingProject, floorId, renovationOptionId)
  /**
   * The Floor's Beams (#77 §4): the bodies, faces and snap ends the Plan View draws, from the same
   * effective model the Walls come from, so a Beam and the Wall standing on it are drawn from one
   * answer about what is currently standing.
   */
  const floorBeams =
    floorId === null
      ? null
      : deriveBeams(drawingProject, floorId, renovationOptionId)
  /**
   * The Floor's Skirting (#78 §2): each strip's body, gaps and two lengths, as the Renovation Display
   * in use shows them — which is also what decides whether a proposed door cuts a gap in it.
   */
  const floorSkirting =
    floorId === null
      ? null
      : deriveSkirting(drawingProject, floorId, renovationOptionId, view === null ? 'existing' : viewRenovationDisplay(view))
  /**
   * The Floor's Services (#79 §6): each Run's body and each Riser's circle, as the Renovation Display
   * in use shows them.
   */
  const floorServices =
    floorId === null
      ? null
      : deriveServices(drawingProject, floorId, renovationOptionId)
  /**
   * The Floor's Rooms: their areas, label anchors and Placed Item membership, from the same cache
   * (#67 §3). A view drawing a Design Option sees that Option's Rooms standing where its own walls
   * put them, which is what `optionId` is for (#69).
   */
  const floorRooms =
    floorId === null
      ? null
      : renovationOptionId === null
        ? session.deriveRooms(floorId, null)
        : deriveRooms(drawingProject, floorId, renovationOptionId)
  /**
   * What an entity is called, in the words the drawing already uses for it: a Wall's display
   * reference (`W-2′`), a Placed Item's Design name, a Room's name. The overlap list prints these
   * in full — `W-2` and `W-2′` are one character apart, so a shortened name is a list that cannot be
   * read (#70 criterion 16).
   */
  const nameOfEntity = useCallback(
    (id: string): string => {
      const wall = floorWalls?.byId.get(id)
      if (wall !== undefined) return wall.ref
      const placement = derivedFloor?.placements.find((item) => item.id === id)
      if (placement !== undefined) return placement.label
      const room = floorRooms?.rooms.find((each) => each.id === id)
      if (room !== undefined) return room.name
      return id
    },
    [floorWalls, derivedFloor, floorRooms],
  )
  /**
   * The chain being drawn, or `null` (#64 §12). Local like the shape draft: a half-drawn chain is
   * not a proposal and must not survive a reload, a Floor change or the tool being put down.
   */
  const [wallDraft, setWallDraft] = useState<WallDraft | null>(null)
  /** The tool options (#64 §13): what the next Wall inherits. UI state, never Project data. */
  const [wallOptions, setWallOptions] = useState<{
    thickness: number
    justification: 'left' | 'centre' | 'right'
    classification: WallClassification | null
    constructionLabel: string
  }>({ thickness: 100, justification: 'centre', classification: null, constructionLabel: '' })

  const tool = useWorkspace((state) => state.activeTool)
  const setTool = useWorkspace((state) => state.setTool)
  // #70 §3: the strip's temporary filter and its notice — UI session state, reset with the saved view.
  const pickStates = useWorkspace((state) => state.pickStates)
  const hiddenToolNotice = useWorkspace((state) => state.hiddenToolNotice)
  const togglePickState = useWorkspace((state) => state.togglePickState)
  const showHiddenToolNotice = useWorkspace((state) => state.showHiddenToolNotice)
  const clearHiddenToolNotice = useWorkspace((state) => state.clearHiddenToolNotice)
  // #72 §12: the tab's clipboard answers whether `Paste from other Project…` can be offered here at
  // all — something has to have been copied, and it has to have come from a different Project.
  const clipboard = usePasteClipboard((state) => state)
  const pasteHere = canPasteHere(clipboard, project.id)
  // §7c: the one Existing entity `Correct Existing Model…` has handed its handles and fields back.
  const correctionUnlocked = useWorkspace((state) => state.correctionUnlocked)
  const unlockCorrection = useWorkspace((state) => state.unlockCorrection)
  const lockCorrection = useWorkspace((state) => state.lockCorrection)
  // #70 §8: what the last click reached, and the candidates it left behind for the list.
  const cycle = useWorkspace((state) => state.cycle)
  const cycleCandidates = useWorkspace((state) => state.cycleCandidates)
  const setCycle = useWorkspace((state) => state.setCycle)
  const clearCycle = useWorkspace((state) => state.clearCycle)
  /**
   * The Room Outline being drawn, or `null` (#67 §4). Local like the Wall draft: a half-drawn
   * outline is not a proposal, and it must not survive a Floor change or the tool being put down.
   */
  const [roomDraft, setRoomDraft] = useState<PathDraft | null>(null)
  /** The Room whose Outline the open draft restates; `null` while drawing a new one (#67 §7). */
  const [roomDraftTarget, setRoomDraftTarget] = useState<string | null>(null)
  /** Which of the three shape tools is in hand: the one thing that says a Room is being drawn. */
  const drawTool = tool === 'line' || tool === 'arc' || tool === 'ellipticalArc' ? tool : null
  /** The fixed shelter entry, armed from `Shapes ▾` and placed by one click (#67 §17). */
  const [shelterArmed, setShelterArmed] = useState(false)
  const [shelterCentre, setShelterCentre] = useState<Pt | null>(null)
  /** A Room that has just been created gets its name field focused, with the text selected. */
  const [roomNameFocus, setRoomNameFocus] = useState(false)
  /**
   * The Edge whose list of Wall faces is open, and the face being previewed (#67 §10–§11). Local
   * like the draft: a preview is not a proposal the Project holds, and it belongs to the Room it
   * was opened for.
   */
  const [faceEdge, setFaceEdge] = useState<string | null>(null)
  /** The face being previewed, and the Room the preview was opened for. */
  const [facePick, setFacePick] = useState<{ roomId: string; candidate: RoomFaceCandidate } | null>(null)
  /** `Pick on canvas` is armed: the canvas offers every parallel face, however far away. */
  const [facePicking, setFacePicking] = useState(false)
  /**
   * The Rooms the live overlap check is asked about: this Floor's, in the shape the domain check
   * takes. A derived Room carries its own outline, but overlapping is a domain question (#67 §2).
   */
  const floorDomainRooms = useMemo(
    () => project.existingModel.rooms.filter((room) => room.floorId === floorId),
    [project.existingModel.rooms, floorId],
  )
  const draftOutline = roomDraft === null ? null : roomDraftOutline(roomDraft)
  const draftOverlap = roomOverlapPreview(roomDraftTarget, draftOutline, floorDomainRooms)
  const shelterProposal = shelterArmed && shelterCentre !== null ? shelterOutline(shelterCentre, 0) : null
  const shelterOverlap = roomOverlapPreview(null, shelterProposal, floorDomainRooms)
  /**
   * The attach preview: the Outline the Edge would take on the face it is pointing at, checked
   * like every other proposal so the picker and the canvas cannot disagree (#67 §11).
   */
  const facePreview = facePick?.candidate.outline ?? null
  const faceOverlap = roomOverlapPreview(facePick?.roomId ?? null, facePreview, floorDomainRooms)
  /** The one proposal the Plan View paints: the outline being drawn, or the shelter being aimed. */
  const roomProposal: RoomProposal | null = draftOutline !== null
    ? {
      id: ROOM_PROPOSAL,
      path: roomOutlineShapePath(draftOutline),
      blocked: draftOverlap.blocked,
      overlaps: draftOverlap.regions,
    }
    : facePreview !== null
      ? {
        id: ROOM_PROPOSAL,
        path: roomOutlineShapePath(facePreview),
        blocked: faceOverlap.blocked,
        overlaps: faceOverlap.regions,
      }
      : shelterProposal === null
      ? null
      : {
        id: ROOM_PROPOSAL,
        path: roomOutlineShapePath(shelterProposal),
        blocked: shelterOverlap.blocked,
        overlaps: shelterOverlap.regions,
      }
  /** The Outlines a draft snaps to, so a Room can be drawn corner-to-corner with its neighbour. */
  const roomSnapGeometry = useMemo(
    () => (floorRooms === null ? [] : floorRooms.rooms.map((room) => ({ path: room.path, name: room.name, ownerId: room.id }))),
    [floorRooms],
  )
  /**
   * The Opening being placed, or `null` (#65 §9). Local like the Wall draft: a ghost is not a
   * proposal, and it belongs to the tool and the Floor it was started on.
   */
  const [openingDraft, setOpeningDraft] = useState<OpeningDraft | null>(null)
  /** Where the tool's pointer stands; the ghost follows it, so it is state and not a ref. */
  const [openingCursor, setOpeningCursor] = useState<Pt | null>(null)
  const selection = useWorkspace((state) => state.selection)
  const select = useWorkspace((state) => state.select)
  /** The Wall the inspector edits, or `null` (#64 §14). A Wall and an Item are never both. */
  const wallSelection = useWorkspace((state) => state.wallSelection)
  const selectWall = useWorkspace((state) => state.selectWall)
  /** The Wall the inspector edits: its own numbers, its tidied length, its merge candidate. */
  const selectedWallData = wallSelection === null
    ? null
    : project.existingModel.walls.find((wall) => wall.id === wallSelection) ?? null
  const selectedWallDerived = selectedWallData === null || floorWalls === null
    ? null
    : floorWalls.byId.get(selectedWallData.id) ?? null
  const selectedWall = selectedWallData === null || selectedWallDerived === null || floorWalls === null
    ? null
    : {
        wall: selectedWallData,
        derived: selectedWallDerived,
        mergeableWith: mergeableNeighbour(project.existingModel.walls, floorWalls, selectedWallData.id),
      }
  const dragPreview = useWorkspace((state) => state.dragPreview)
  const setDragPreview = useWorkspace((state) => state.setDragPreview)
  /** The Opening the inspector edits, or `null` (#65 §11). One thing is inspected at a time. */
  const openingSelection = useWorkspace((state) => state.openingSelection)
  const selectOpening = useWorkspace((state) => state.selectOpening)
  const beamSelection = useWorkspace((state) => state.beamSelection)
  const selectBeam = useWorkspace((state) => state.selectBeam)
  const skirtingSelection = useWorkspace((state) => state.skirtingSelection)
  const selectSkirting = useWorkspace((state) => state.selectSkirting)
  const serviceSelection = useWorkspace((state) => state.serviceSelection)
  const selectService = useWorkspace((state) => state.selectService)
  /** This Floor's Openings, in the order the Project lists them. */
  const floorOpenings = useMemo(
    () => project.existingModel.openings.filter((opening) => opening.floorId === floorId),
    [project.existingModel.openings, floorId],
  )
  /**
   * The Openings resolved against their hosts for the Plan View (#65 §12), and the stretches
   * each Wall can still hold for the tool's aim (#65 §5). Both are recomputed when the Walls or
   * the Openings move, never on a pointer move.
   */
  const openingLayer = useMemo(
    () => wallOpenings(project.existingModel.walls, project.existingModel.wallJunctions, floorOpenings),
    [project.existingModel.walls, project.existingModel.wallJunctions, floorOpenings],
  )
  const usableByWall = useMemo(
    () => usableIntervals(project.existingModel.walls, project.existingModel.wallJunctions),
    [project.existingModel.walls, project.existingModel.wallJunctions],
  )
  /**
   * The Opening the inspector edits, with the two numbers its distance toggle needs and cannot
   * derive from the stored record alone: the far jamb the Plan View actually drew (an arc length
   * on an arc Wall, where the stored `width` stays the chord) and the host's own reference-line
   * length, which is what `Distance from end` counts back from (#65 §11).
   */
  const selectedOpening = useMemo(() => {
    if (openingSelection === null) return null
    const opening = floorOpenings.find((each) => each.id === openingSelection) ?? null
    if (opening === null) return null
    const host = project.existingModel.walls.find((wall) => wall.id === opening.hostWallId) ?? null
    if (host === null) return null
    const symbol = openingLayer.flatMap((wall) => wall.symbols).find((each) => each.id === opening.id) ?? null
    return {
      opening,
      host,
      end: symbol?.end ?? opening.start + opening.width,
      hostLength: usableByWall.get(host.id)?.length ?? 0,
    }
  }, [openingSelection, floorOpenings, project.existingModel.walls, openingLayer, usableByWall])
  /** The Room the inspector edits, or `null` (#67 behaviour 3). One thing is inspected at a time. */
  const roomSelection = useWorkspace((state) => state.roomSelection)
  const selectRoom = useWorkspace((state) => state.selectRoom)
  /** The Room and its measurements together: the record names it, the derive measures it. */
  /**
   * The selected Beam and the length the Plan View shows for it (#77 §3). The length is measured on
   * the reference line, which is the one line a Beam has: no join and no clean-up can change it.
   */
  const selectedBeam = useMemo(() => {
    if (beamSelection === null) return null
    const beam = beamsOf(project.existingModel).find((each) => each.id === beamSelection && each.floorId === floorId)
    if (beam === undefined) return null
    return { beam, length: Math.hypot(beam.line.end.x - beam.line.start.x, beam.line.end.y - beam.line.start.y) }
  }, [beamSelection, project.existingModel, floorId])

  /**
   * The face names the Skirting tool and inspector both read (#78 §3 step 1), keyed `wallId|side`.
   * One call to the same derivation the tool aims with, so the label beside the cursor and the one in
   * the inspector can never disagree.
   */
  const skirtingFaceNames = useMemo(() => {
    if (floorId === null) return new Map<string, string>()
    return new Map(
      skirtingFaceTargets(drawingProject, floorId, renovationOptionId).map((target) => [
        `${target.wallId}|${target.side}`,
        target.roomName === null ? STRINGS.skirtingSideNumber(target.sideNumber) : `${target.roomName} side`,
      ]),
    )
  }, [drawingProject, floorId, renovationOptionId])

  /**
   * The exposed faces the plan's `Wall faces` snap row offers (#78 §7), joined to the Walls' own
   * sources at each call site. A strip broken by a door gives two faces, because the doorway is
   * precisely where there is no Skirting to snap a cabinet face against.
   */
  const skirtingSnapSourcesValue = useMemo(() => {
    if (floorId === null || floorSkirting === null) return []
    const lines = new Map(
      effectiveModel(project, floorId, renovationOptionId).standingWalls.map((wall) => [wall.id, wall.line]),
    )
    return skirtingSnapSources(floorSkirting.skirting, lines)
  }, [floorId, project, renovationOptionId, floorSkirting])

  /**
   * The selected Skirting, its derived body and the two names the inspector prints (#78 §4). The body
   * is `null` when the host Wall does not stand in what is being shown, in which case the two lengths
   * have no answer and say so rather than inventing one.
   */
  const selectedSkirting = useMemo(() => {
    if (skirtingSelection === null || floorId === null) return null
    const model = effectiveModel(project, floorId, renovationOptionId)
    const entry = model.skirting.find((each) => each.entity.id === skirtingSelection)
    if (entry === undefined) return null
    const host = model.standingWalls.find((wall) => wall.id === entry.entity.hostWallId)
    return {
      skirting: entry.entity,
      derived: floorSkirting?.byId.get(entry.entity.id) ?? null,
      hostRef: host?.ref ?? STRINGS.skirtingSectionTitle,
      sideName: skirtingFaceNames.get(`${entry.entity.hostWallId}|${entry.entity.side}`) ?? STRINGS.skirtingSideNumber(entry.entity.side === 'left' ? 1 : 2),
    }
  }, [skirtingSelection, floorId, project, renovationOptionId, floorSkirting, skirtingFaceNames])

  /**
   * The Service the inspector edits (#79 §5): the entity as the Display shows it, with the derived
   * body that gives the plan label and the pick outline.
   */
  const selectedService = useMemo(() => {
    if (serviceSelection === null || floorId === null) return null
    const model = effectiveModel(project, floorId, renovationOptionId)
    const entry = model.services.find((each) => each.entity.id === serviceSelection)
    if (entry === undefined) return null
    return { service: entry.entity, derived: floorServices?.byId.get(entry.entity.id) ?? null }
  }, [serviceSelection, floorId, project, renovationOptionId, floorServices])

  const selectedRoom = useMemo(() => {
    if (roomSelection === null || floorRooms === null) return null
    const room = project.existingModel.rooms.find((each) => each.id === roomSelection) ?? null
    const derived = floorRooms.rooms.find((each) => each.id === roomSelection) ?? null
    return room === null || derived === null ? null : { room, derived }
  }, [roomSelection, floorRooms, project.existingModel.rooms])
  const angleSnap = useWorkspace((state) => state.snapSettings.angle)
  const snapSettings = useWorkspace((state) => state.snapSettings)
  /** The kinds the nine `Snaps ▾` rows switch on, recomputed only when a row changes. */
  const snapKinds = useMemo(() => enabledKindsOf(snapSettings), [snapSettings])
  // A half-drawn chain belongs to the tool and to the Floor it was started on (#64 §12). The same
  // holds for a Room Outline and for an armed shelter: putting the tool down puts the draft down.
  useEffect(() => {
    if (tool !== 'wall') setWallDraft(null)
    if (tool !== 'elevation') setElevationDraft(null)
    if (tool !== 'line' && tool !== 'arc' && tool !== 'ellipticalArc') {
      setRoomDraft(null)
      setRoomDraftTarget(null)
    }
    if (tool !== 'select') {
      setShelterArmed(false)
      setShelterCentre(null)
      setFaceEdge(null)
      setFacePick(null)
    }
  }, [tool])
  useEffect(() => {
    setWallDraft(null)
    setElevationDraft(null)
    setRoomDraft(null)
    setRoomDraftTarget(null)
    setShelterArmed(false)
    setShelterCentre(null)
    setFaceEdge(null)
    setFacePick(null)
  }, [floorId])
  // A preview belongs to the Room it was opened for: selecting another Room, or nothing, changing
  // Floor, or putting the Select tool down puts it down — the canvas must not go on painting an
  // attach nobody is looking at, nor offer faces for an Edge whose list is shut.
  useEffect(() => {
    setFaceEdge(null)
    setFacePick(null)
    setFacePicking(false)
  }, [roomSelection, floorId, tool])
  useEffect(() => {
    // Entering the tool hands it its draft. The aim needs the row being placed, so a tool that
    // waited for the picker to be touched before it knew what it was placing would draw no ghost
    // and place nothing at all. Leaving it, or the Floor under it, takes the draft back.
    setOpeningDraft(tool === 'opening' ? emptyOpeningDraft(DEFAULT_OPENING_PRESET_ID) : null)
    setOpeningCursor(null)
  }, [tool, floorId])
  /** What the next Wall gets: the tool options plus the Floor's or Project's default height (#64 §16). */
  const wallDefaults = {
    ...wallOptions,
    baseElevation: 0,
    height: floor?.defaultWallHeight ?? project.preferences.defaultWallHeight,
  }
  const designPreview = useWorkspace((state) => state.designPreview)
  const setDesignPreview = useWorkspace((state) => state.setDesignPreview)
  const heightPreview = useWorkspace((state) => state.heightPreview)
  const setHeightPreview = useWorkspace((state) => state.setHeightPreview)
  const pickingOrigin = useWorkspace((state) => state.pickingOrigin)
  const setPickingOrigin = useWorkspace((state) => state.setPickingOrigin)
  const openItemDetail = useWorkspace((state) => state.openItemDetail)
  const viewKey = view === null ? null : planViewKey(view)
  const viewport = useWorkspace((state) => (viewKey === null ? undefined : state.viewports[viewKey]))
  const hydrated = useWorkspace((state) => (viewKey === null ? true : state.hydrated[viewKey] === true))
  const railOpen = useWorkspace((state) => state.railOpen)
  const setRailOpen = useWorkspace((state) => state.setRailOpen)
  /** The faces the open Edge may claim, nearest first, within twelve CSS pixels of reach (#67 §10). */
  const faceCandidates = useMemo(() => {
    if (faceEdge === null || roomSelection === null || floorWalls === null) return []
    const room = project.existingModel.rooms.find((each) => each.id === roomSelection)
    if (room === undefined) return []
    // The canvas reports its own millimetres per pixel, so zooming in reaches further across the
    // Floor and zooming out less — the reach is a screen distance, never a fixed number of mm.
    return roomFaceCandidates(room, faceEdge, floorWalls, floorDomainRooms, SNAP_ACQUISITION_PX / (viewport?.zoom ?? 1))
  }, [faceEdge, roomSelection, floorWalls, floorDomainRooms, viewport?.zoom])
  /**
   * What `Pick on canvas` offers: every face parallel to the Edge, however far away. The reach is
   * the list's, not the canvas's — a band twelve pixels wide is aimed at by eye, and the Flat may
   * hold the right face on the far side of the house (#67 §10).
   */
  const facePickCandidates = useMemo(() => {
    if (!facePicking || faceEdge === null || roomSelection === null || floorWalls === null) return []
    const room = project.existingModel.rooms.find((each) => each.id === roomSelection)
    if (room === undefined) return []
    return roomFaceCandidates(room, faceEdge, floorWalls, floorDomainRooms, Number.POSITIVE_INFINITY)
  }, [facePicking, faceEdge, roomSelection, floorWalls, floorDomainRooms])

  const hostRef = useRef<HTMLDivElement>(null)
  const svgRef = useRef<SVGSVGElement>(null)
  const fileInputRef = useRef<HTMLInputElement>(null)

  const [isCalibrating, setIsCalibrating] = useState(false)
  const [isExporting, setIsExporting] = useState(false)
  const [pendingDistancePx, setPendingDistancePx] = useState<number | null>(null)
  const [uploadError, setUploadError] = useState<string | null>(null)
  const [settingsOpen, setSettingsOpen] = useState(false)
  const [manageFloorsOpen, setManageFloorsOpen] = useState(false)
  const [deleteFloorId, setDeleteFloorId] = useState<string | null>(null)
  const [duplicateFloorId, setDuplicateFloorId] = useState<string | null>(null)
  const [transferOpen, setTransferOpen] = useState(false)
  const [newItemOpen, setNewItemOpen] = useState(false)
  /** Whether the Library menu is open — held here so the renovation strip's `Place item` row can open it (#133). */
  const [libraryOpen, setLibraryOpen] = useState(false)
  const [forkOpen, setForkOpen] = useState(false)
  /** The shared-height preview panel of the selected design (#76 §1). */
  const [sharedDesignOpen, setSharedDesignOpen] = useState(false)
  /** The view line being drawn by the `elevation` tool, or null between presses (#75 §2). */
  const [elevationDraft, setElevationDraft] = useState<ElevationDraft | null>(null)
  /** The Beam tool's draft (#77 §3), held here so Esc and a re-render cannot lose it. */
  const [beamDraft, setBeamDraft] = useState<BeamDraft | null>(null)
  /** The `Skirting` tool's three numbers (#78 §3 step 3), held here so Esc cannot lose them mid-gesture. */
  const [skirtingDraft, setSkirtingDraft] = useState<SkirtingDraft | null>(null)
  /** The `Service` tool's remembered numbers, and the Run end already clicked (#79 §6). */
  const [serviceDraft, setServiceDraft] = useState<ServiceDraft | null>(null)
  const [serviceAnchor, setServiceAnchor] = useState<{ x: number; y: number } | null>(null)
  /** The view whose delete is being confirmed, or null when no dialog is open (#75 §3). */
  const [deleteElevationId, setDeleteElevationId] = useState<string | null>(null)
  /** The elevation pane's own host: its `Fit` and its wheel are measured against this box. */
  const elevationHostRef = useRef<HTMLDivElement>(null)

  const narrow = useNarrow()
  const uncalibrated = floorNeedsCalibration(planImage)

  // Another Project opened: its placements, Floors and open view are not this one's. The store
  // was already emptied when its Project was opened (`WorkspaceProvider` owns that), so arriving
  // here from Item Detail — which unmounts this view and mounts it again — keeps the Placed Item
  // the back link navigated to (#57 §6).
  useEffect(() => {
    let live = true
    void services.viewportCache.readActive().then((active) => {
      if (!live) return
      workspaceStore.getState().hydrateActive(
        active?.floorId ?? null,
        decodeActiveViews(session.getSnapshot().project, active?.viewsByFloor ?? {}),
      )
    })
    return () => {
      live = false
    }
  }, [session.id, services])

  // …and the open pair goes back the way it came: one record per Project, device-local.
  useEffect(() => {
    if (!activeHydrated) return
    services.viewportCache.writeActive({ floorId, viewsByFloor: encodeActiveViews(project, viewsByFloor) })
  }, [activeHydrated, floorId, viewsByFloor, project, services])

  /**
   * The split's own three answers (#75 §1, §5): how the canvas is divided, which view each Floor has
   * open, and whether one pane was put alone. The same device-local rule as the open pair — never the
   * document, never a Backup, never Undo — and the same one-record-per-Project shape.
   */
  useEffect(() => {
    let live = true
    void services.viewportCache.readPane().then((pane) => {
      if (!live) return
      workspaceStore.getState().hydratePane(pane ?? { ratio: 0.5, elevationByFloor: {}, alone: null })
    })
    return () => {
      live = false
    }
  }, [session.id, services])

  useEffect(() => {
    if (!paneHydrated) return
    services.viewportCache.writePane({
      ratio: splitRatio,
      elevationByFloor: activeElevationByFloor,
      alone: paneAlone,
    })
  }, [paneHydrated, splitRatio, activeElevationByFloor, paneAlone, services])

  /**
   * The elevation pane's viewport, cached under its own key (#75 §4): zooming a Section is not
   * zooming the Plan, and two views of the same Floor are two pictures. The key is the view's
   * identity — Floor and name, the two things a view line is named by — so a deleted view leaves no
   * entry behind and a renamed one starts at `Fit`.
   */
  const elevationViewKey = elevationView === null ? null : `elevation:${elevationView.floorId}:${elevationView.name}`
  const elevationViewport = useWorkspace((state) =>
    elevationViewKey === null ? null : state.viewports[elevationViewKey] ?? null,
  )
  const elevationHydrated = useWorkspace((state) =>
    elevationViewKey === null ? true : state.hydrated[elevationViewKey] === true,
  )
  const setElevationViewport = useCallback(
    (next: Viewport) => {
      if (elevationViewKey === null) return
      workspaceStore.getState().setViewport(elevationViewKey, next)
      services.viewportCache.write(elevationViewKey, next)
    },
    [elevationViewKey, services],
  )
  useEffect(() => {
    if (elevationViewKey === null || elevationHydrated) return
    let live = true
    void services.viewportCache.read(elevationViewKey).then((cached) => {
      if (!live) return
      if (cached !== undefined) workspaceStore.getState().setViewport(elevationViewKey, cached)
      workspaceStore.getState().markHydrated(elevationViewKey)
    })
    return () => {
      live = false
    }
  }, [elevationViewKey, elevationHydrated, services])

  // Undo and redo navigate to what they touched (#26): the Floor and view the edit was about.
  // An Edit Transaction that touched no Floor — a Project preference — leaves the pointer
  // where it was rather than blanking the Plan View, and arriving back at the pair already on
  // screen is the common case, so it changes nothing at all: the Placed Item the transaction
  // was about stays selected, which is what lets it be edited back.
  useEffect(() => {
    const openFloorId = floorId
    const openViewId = view?.id ?? null
    return session.onNavigate((locator) => {
      if (locator.floorId === null) return
      if (locator.floorId === openFloorId && (locator.viewId === null || locator.viewId === openViewId)) return
      workspaceStore.getState().setActiveFloor(locator.floorId, locator.viewId)
    })
  }, [session, floorId, view?.id])

  const setViewport = useCallback((next: Viewport) => {
    if (viewKey === null) return
    workspaceStore.getState().setViewport(viewKey, next)
    services.viewportCache.write(viewKey, next)
  }, [viewKey, services])

  // The cache answers once per view key; no entry leaves `Fit` to the canvas.
  useEffect(() => {
    if (viewKey === null || hydrated) return
    let live = true
    void services.viewportCache.read(viewKey).then((cached) => {
      if (!live) return
      if (cached !== undefined) workspaceStore.getState().setViewport(viewKey, cached)
      workspaceStore.getState().markHydrated(viewKey)
    })
    return () => {
      live = false
    }
  }, [viewKey, hydrated, services])

  const fit = (): void => {
    const el = hostRef.current
    if (el === null) return
    const { width, height } = el.getBoundingClientRect()
    if (width <= 0 || height <= 0) return
    setViewport(planFitViewport(
      width,
      height,
      image === null ? null : { w: image.widthMm, h: image.heightMm },
      derivedFloor?.bounds ?? null,
    ))
  }

  /**
   * The active Floor's warnings, under the Existing-only option (#66 §11).
   *
   * The engine memoises on `(revision, floorId, optionId)` itself, so this is a pointer at the
   * cached answer rather than a recompute; and because a warning is a function of the model
   * alone, nothing the reader does to the view — pan, zoom, another saved view, the strip
   * itself — can move a status (#66 criterion 2).
   */
  const floorWarnings = useMemo<readonly Warning[]>(
    () => (floorId === null ? [] : deriveWarnings(project, floorId, null).warnings),
    [project, floorId],
  )

  /**
   * Select what a warning is about and put all of it on screen (#66 §13).
   *
   * Navigation, never an Edit Transaction: no Intent, so no history entry and no revision
   * change, which is what lets a person walk the whole list with an Undo stack that never
   * grows. A warning standing on another Floor opens that Floor first, because a selection
   * the reader cannot see is not a locate.
   */
  const locateWarning = (warning: Warning): void => {
    if (warning.floorId !== floorId) workspaceStore.getState().setActiveFloor(warning.floorId, null)
    const primary = warning.subjects[0]
    if (primary !== undefined) {
      if (primary.type === 'wall') selectWall(primary.id)
      else if (primary.type === 'opening') selectOpening(primary.id)
      else select(primary.id)
    }
    const el = hostRef.current
    if (el === null) return
    const { width, height } = el.getBoundingClientRect()
    if (width <= 0 || height <= 0) return
    const box = warningBox(warning, project, derivedFloor?.placements ?? [])
    if (box === null) return
    setViewport(fitRect(width, height, box))
  }

  /**
   * One badge per entity the open warnings name (#66 §14). Acknowledged warnings contribute
   * nothing — criterion 7's "acknowledged warnings show none" is this one filter — and an entity
   * named by three warnings still gets exactly one, because the map is keyed by the entity.
   */
  const warningSubjects = useMemo<readonly BadgeSubject[]>(() => {
    const boxes = new Map<string, Box>()
    for (const warning of floorWarnings) {
      if (warning.status === 'acknowledged') continue
      const boxesOf = subjectBoxes(warning, project, derivedFloor?.placements ?? [])
      for (let index = 0; index < warning.subjects.length; index += 1) {
        const id = warning.subjects[index]!.id
        const box = boxesOf[index]
        if (box !== undefined && !boxes.has(id)) boxes.set(id, box)
      }
    }
    return [...boxes].map(([id, bounds]) => ({ id, bounds }))
  }, [floorWarnings, project, derivedFloor])

  /**
   * Which row the strip must show, and how many times it has been asked (#66 §14).
   *
   * The counter is not decoration: clicking the same badge twice has to scroll there twice, and
   * a prop that compared equal would do nothing the second time.
   */
  const [warningFocus, setWarningFocus] = useState<{ key: string; nonce: number } | null>(null)

  /**
   * A badge was clicked: open the strip and put that entity's first row in view.
   *
   * The key is the warning's, not the entity's, so the strip scrolls to the *first* row of the
   * entity it was asked about rather than to whichever row the engine happened to list first.
   */
  const selectWarningBadge = useCallback((id: string): void => {
    const first = floorWarnings.find((warning) => warning.status !== 'acknowledged'
      && warning.subjects.some((subject) => subject.id === id))
    if (first === undefined) return
    setWarningFocus((previous) => ({ key: first.key, nonce: (previous?.nonce ?? 0) + 1 }))
  }, [floorWarnings])

  /**
   * One transaction, and the two renovation answers a refusal can lead to (#70 §7a, criterion 26).
   *
   * Both are dark unless the flag is on, and both rest on the same fact: the Existing Model is the
   * baseline every Design Option is drawn against, so outside the Existing display an edit of it is
   * refused instead of run. A refusal is exactly the moment to ask — nothing has been committed, the
   * revision is where it was, and Cancel changes nothing. In the Existing display the same edit is
   * today's bare rejection: there the baseline is what a person is working on (#70 §7c).
   */
  /**
   * The Notes review waiting on an answer (#82 §1): the Intent that was refused, the rows it would
   * strand, and whether this is its first asking. Apply re-sends this same Intent with the answers in
   * it, so the transaction the user approved is the transaction that runs.
   */
  const [notesReview, setNotesReview] = useState<{ intent: Intent; report: NotesDependencyReport; stale: boolean } | null>(null)
  const sendIntent = (intent: Intent): void => {
    const demolition = deleteAsDemolition(intent)
    if (demolition !== null) {
      dispatch(demolition)
      return
    }
    const result = dispatch(intent)
    if (result.ok) return
    if (result.code === 'has-dependants' && intent.notesResolutions === undefined) {
      // A delete that would strand Notes (#82 §1). The refusal is already in hand, so the question is
      // asked only when it is actually owed: the same Intent previewed gives the rows, and Apply sends
      // this very Intent back with the answers in it.
      const { notes } = services.intent.preview(project, intent)
      if (notes !== null) {
        setNotesReview({ intent, report: notes, stale: false })
        return
      }
    }
    if (result.code === 'stale-dependency-resolution') {
      // The Project moved while the review was open (#82 §5.2). Nothing was written; the review reopens
      // with the notice rather than quietly re-asking a different question.
      const { notes } = services.intent.preview(project, intent)
      if (notes !== null) {
        setNotesReview({ intent, report: notes, stale: true })
        return
      }
    }
    if (result.code === 'layer-blocked') {
      // New content had nowhere it was allowed to go (#71 §2): the tool's own press is undone, the
      // revision never moved, and the notice says which layer stood in the way and what would move it.
      const problem = result.problems[0]
      if (problem !== undefined) showHiddenToolNotice(problem.message)
      return
    }
    if (CREATES_ARE_ANNOUNCED.includes(intent.type)) {
      // A drawing tool whose press wrote nothing must say so, whatever the edit layer's reason
      // (#77): a crosshair still in hand and a Project that did not move is not an answer. The
      // baseline-correction case below has a better reply of its own, so it is left to that.
      const problem = result.problems[0]
      if (problem !== undefined && result.code !== 'baseline-correction-required') {
        showHiddenToolNotice(problem.message)
        return
      }
    }
    if (result.code !== 'baseline-correction-required') return
    const entityId = subjectOfIntent(intent)
    if (renovationOptionId === null) {
      // Nothing can be offered, so the refusal itself is said out loud: the Project carries Design
      // Options, this view belongs to none of them, and the record the tool just drew would have
      // been written where every Option shares it. Silence here loses the press entirely.
      const problem = result.problems[0]
      if (problem !== undefined) showHiddenToolNotice(problem.message)
      return
    }
    if (renovationDisplayNow === 'existing') {
      // The Existing display is where a survey edit is meant, so a refusal there is never noise about
      // a stray drag: it is the one edit this build cannot answer alone, whether the person unlocked
      // the record's fields (§7c), pressed `Delete` on it, or drew a new record with a survey tool.
      // The answer owed is what the change does to every Design Option (#70 §7b, §7e) — and a tool
      // that has not drawn the record yet gives the refusal no subject to name.
      openCorrectExistingDialog(intent, entityId)
      return
    }
    // A refusal in a Design Option's own display is the forced choice: replace the record with a
    // Design Option entity, or correct the Existing Model. Both answers need the entity that was
    // refused, so a refusal naming none has no choice to offer.
    if (entityId === null) return
    openForcedChoiceDialog(intent, entityId, renovationDisplayNow, renovationOptionId)
  }
  const send = <T extends IntentType>(type: T, payload: PayloadOf<T>): void => {
    sendIntent(services.intent.build(type, payload))
  }
  /**
   * The same transaction with a label that names what was chosen (#70 §2). Only the caller knows
   * which Design Option or Renovation Display was clicked, and the undo tooltip has to say so.
   */
  const sendLabelled = <T extends IntentType>(type: T, payload: PayloadOf<T>, label: string): void => {
    sendIntent(services.intent.build(type, payload, label))
  }

  /**
   * `Delete` of an Existing entity outside the Existing display, turned into the demolition record it
   * means (criterion 26): the survey keeps what it said and this Option records that it takes the
   * entity down. `null` says send the Intent as asked — inside the Existing display, where deleting
   * from the baseline is the job, or for an entity that is not baseline work, or for a command that
   * is not a delete.
   */
  const deleteAsDemolition = (intent: Intent): Intent | null => {
    if (renovationDisplayNow === 'existing' || renovationOptionId === null) return null
    if (!DELETES_ARE_DEMOLITIONS.includes(intent.type)) return null
    const entityId = subjectOfIntent(intent)
    if (entityId === null || renovationStates?.get(entityId) !== 'existing') return null
    const ref = entityFields(project, entityId)?.ref ?? entityId
    return services.intent.build(
      'renovation.demolish',
      { entityId, target: { designOptionId: renovationOptionId } },
      RENOVATION_STRINGS.markDemolitionLabel(ref),
    )
  }

  /**
   * A Replace that landed: the successor it wrote takes the inspector as soon as the Project does,
   * because the work a person is about to do belongs to the successor, not to the baseline record
   * that has just become a memory of it (#70 §7a, §7e).
   */
  const pendingReplace = useRef<{ predecessorId: string; optionId: string } | null>(null)
  useEffect(() => {
    const pending = pendingReplace.current
    if (pending === null) return
    pendingReplace.current = null
    const proposed = designOptionsOf(project).find((each) => each.id === pending.optionId)?.proposed
    const hit = proposed === undefined ? null : successorOf(proposed, pending.predecessorId)
    if (hit === null) return
    if (hit.kind === 'wall') selectWall(hit.id)
    else if (hit.kind === 'opening') selectOpening(hit.id)
    else if (hit.kind === 'room') selectRoom(hit.id)
    else select(hit.id)
  }, [project])

  // The Notes session is per tab, not per Project or per view (#80 §4.2, criterion 24): a note selected
  // in one Project is not a note in the next, and a row selected because it was on screen stops being
  // on screen the moment the person looks through a different view. So both clear it. The overlay is
  // already off at every open because the store is never persisted.
  //
  // The Project's *identity*, not its reference: every edit makes a new object, and clearing the
  // selection there would wipe the one the edit itself just made — including the note the Comment tool
  // has just placed and is about to open.
  const notesProjectId = project.id
  useEffect(() => {
    notesSessionStore.getState().reset()
  }, [notesProjectId, view?.id])
  // The shell's notes slot is a fixed-width column, so it must be absent, not empty: an `<aside>` that
  // holds a collapsed rail still takes `--bb-workspace-notes-width` away from the canvas host, and the
  // split host stacks the Plan and Section below 960 px of host. Closed means the slot is not rendered.
  const notesPanelOpen = useNotesSession((state) => state.panelOpen)

  /**
   * The `Move to a Design Option…` action for the Existing entity being inspected (#69 §13).
   *
   * A flagged build only: with the flag off there is no such command, and the branch is gone before
   * the bundle is written. Whether the action shows at all is the component's question — it stays
   * hidden while the Project holds no Option, because a move with nowhere to go can only be refused.
   */
  const renovationAction = (entityId: string): ReactNode =>
    <MoveToOptionAction entityId={entityId} />

  /**
   * A Room the workspace has just created takes the inspector, and its name field takes the
   * keyboard with its text selected (#67 §4). The id is not handed back by the Intent, so the new
   * Room is the one the Project did not have a moment ago.
   */
  const knownRooms = useRef<ReadonlySet<string>>(new Set())
  const pendingRoomFocus = useRef(false)
  useEffect(() => {
    const ids = new Set(project.existingModel.rooms.map((room) => room.id))
    const fresh = [...ids].filter((id) => !knownRooms.current.has(id))
    knownRooms.current = ids
    if (!pendingRoomFocus.current) return
    pendingRoomFocus.current = false
    const created = fresh[fresh.length - 1]
    if (created === undefined) return
    selectRoom(created)
    setRoomNameFocus(true)
  }, [project.existingModel.rooms, selectRoom])

  /**
   * `Close` on a Room draft: one Room, one Intent, one undo step (#67 §4).
   *
   * A draft opened on empty Floor creates; one opened with a Room selected restates that Room,
   * which is the same overlap-checked path a Shape-tab edit follows. The overlay has already
   * refused to close a proposal that overlaps, and the Intent checks again — the model cannot be
   * reached with an overlap by any route.
   */
  const commitRoomDraft = (outline: RoomOutlineShape): void => {
    if (floorId === null) return
    if (roomDraftTarget === null) {
      pendingRoomFocus.current = true
      send('room.create', { floorId, outline, target: creationTarget })
    } else {
      send('room.setOutline', { roomId: roomDraftTarget, outline })
    }
    setRoomDraft(null)
    setRoomDraftTarget(null)
    setTool('select')
  }

  /**
   * The click that places the household shelter: Room, four Walls, four references and one door,
   * in one transaction (#67 §17). The orientation is the pack's own — the Shape tab's Orientation
   * field is where a turned shelter comes from, and it is editable afterwards like everything else
   * the entry creates.
   */
  const placeShelter = (centre: Pt): void => {
    if (floorId === null) return
    send('room.placeShelter', { floorId, centre, orientationDeg: 0, target: creationTarget })
    setShelterArmed(false)
    setShelterCentre(null)
  }

  /**
   * One Edit Transaction per decision (#66 §6).
   *
   * The subjects go in sorted, not in the engine's primary-first order: the key sorts them, and
   * a record stored in display order would be a second key for the same warning the moment two
   * Walls changed refs.
   */
  const acknowledgeWarning = (warning: Warning, note: string): void => {
    send('warning.acknowledge', {
      warningType: warning.type,
      subjectIds: warning.subjects.map((subject) => subject.id).sort(),
      designOptionId: warning.optionId,
      signature: warning.signature,
      note,
    })
  }

  const editWarningNote = (warning: Warning, note: string): void => {
    send('warning.editNote', {
      warningType: warning.type,
      subjectIds: warning.subjects.map((subject) => subject.id).sort(),
      designOptionId: warning.optionId,
      note,
    })
  }

  /**
   * Where the Opening would go if the pointer were here (#65 §10). The reach is a fixed number
   * of pixels rather than millimetres, so the tool is as forgiving zoomed out as zoomed in, and
   * the answer comes from the same kernel the Intent consults — a ghost the click would refuse
   * is the one bug this file exists to prevent.
   */
  const aimAtOpening = (cursor: Pt | null): OpeningAim | null => {
    if (cursor === null || openingDraft === null) return null
    const { walls, wallJunctions } = project.existingModel
    return openingAim(cursor, openingDraft, {
      walls,
      junctions: wallJunctions,
      usable: usableByWall,
      preset: openingPresetRow(openingDraft.presetId),
      hostHeightOf: (wallId) => walls.find((wall) => wall.id === wallId)?.height ?? 0,
      reach: 12 / (viewport?.zoom ?? 1),
      refOf: (wallId) => walls.find((wall) => wall.id === wallId)?.ref ?? wallId,
      format: (mm) => readoutMm(mm, project.preferences.displayUnit, project.preferences.displayPrecision),
    })
  }

  /**
   * The click that lands on a valid preview: one Opening, one Intent, one undo step (#26). The
   * label is the next free one of its kind, because a person placing six doors is not going to
   * name six doors.
   */
  const placeOpening = (aim: OpeningAim): void => {
    if (floorId === null) return
    const row = openingPresetRow(openingDraft?.presetId ?? DEFAULT_OPENING_PRESET_ID)
    const host = project.existingModel.walls.find((wall) => wall.id === aim.hostWallId)
    const preset = resolveOpeningPreset(row, host?.height ?? 0)
    send('opening.create', {
      floorId,
      hostWallId: aim.hostWallId,
      kind: preset.kind,
      label: nextOpeningLabel(project.existingModel.openings, preset.kind),
      start: aim.start,
      width: preset.width,
      sill: preset.sill,
      head: preset.head,
      ...(preset.swing === undefined ? {} : { swing: preset.swing, hingeSide: 'start' }),
      target: creationTarget,
    })
  }

  /**
   * A click on the Floor while the Door / window tool is in hand: place where the ghost stands,
   * and where it does not fit do nothing at all — the bar has already said why in the sentence
   * that names the Opening and the Wall (#65 criterion 1). The aim is recomputed for the point
   * clicked rather than trusted from the last pointer move, because a click can be handled before
   * the move that preceded it has been rendered.
   */
  const clickOnCanvas = (at: Pt): void => {
    if (annotationToolType !== null) {
      // An Annotation tool in hand: the click places (#81 §3.5–3.9). The Revision Cloud never
      // reaches here — its drag owns the canvas — and a Leader or Arrow spends its first click on
      // the endpoint and its second on the text's position. An entity under the cursor never
      // reaches here either: the canvas routes it to `onCommentEntity` with the entity the cycle
      // resolved, which is the anchor a Leader or Arrow wants.
      const type = annotationToolType
      if (type === 'revision_cloud') return
      if (type === 'leader' || type === 'arrow') {
        if (annotationEndpoint === null) setAnnotationEndpoint({ free: endpointAt(at) })
        else placeAnnotation(type, at, annotationEndpoint)
        return
      }
      placeAnnotation(type, at)
      return
    }
    if (tool === 'comment') {
      // Empty Floor with the tool in hand: the note is anchored to the point aimed at, in Floor
      // millimetres (#80 §9). An entity under the cursor never reaches here — the canvas routes it
      // to `onCommentEntity` with the entity the cycle resolved.
      placeComment({ kind: 'floor_point', floorId: floorId ?? '', point: at })
      return
    }
    if (tool !== 'opening') return
    const aimed = aimAtOpening(at)
    if (aimed !== null && aimed.fits) placeOpening(aimed)
  }

  /**
   * One new Comment, one Intent, one undo step (#80 §9). It starts Open and Normal with the neutral
   * title, is selected in the panel, and its title is focused with the text selected so the first
   * keystroke replaces `New comment` rather than appending to it.
   */
  const placeComment = (anchor: CommentAnchor): void => {
    if (floorId === null) return
    const intent = services.intent.build(
      'comment.create',
      {
        anchor,
        title: COMMENT_STRINGS.newCommentTitle,
        body: '',
        priority: DEFAULT_COMMENT_PRIORITY,
        // An Anchor that names no Design Option has to say which Option the note applies to (#80 §1).
        // The honest answer is the one the person is standing in; the Existing Model has none, and the
        // note then applies to all of them.
        ...(anchorChoosesScope(anchor.kind) ? { scope: renovationOptionId ?? COMMENT_SCOPE_ALL } : {}),
        at: services.now(),
      },
      COMMENT_STRINGS.commentTool,
    )
    sendIntent(intent)
    const commentId = intent.ids[0] ?? null
    if (commentId !== null) notesSessionStore.getState().selectNew(commentId)
    setTool('select')
  }

  // ── Annotation placement (#81 §3, §4) ────────────────────────────────────────────────

  /** The type the tool in hand draws, or `null` when the tool is not an Annotation tool. */
  const annotationToolType: AnnotationType | null =
    tool === 'annotationText' ? 'text'
      : tool === 'annotationLeader' ? 'leader'
        : tool === 'annotationArrow' ? 'arrow'
          : tool === 'annotationCloud' ? 'revision_cloud'
            : tool === 'annotationMarker' ? 'reference_marker'
              : null

  /** The half-placed Leader or Arrow: the endpoint its first click settled (#81 §3.7). */
  const [annotationEndpoint, setAnnotationEndpoint] = useState<AnnotationEndpoint | null>(null)
  /** Whether linear features are snap targets — `t` flips it mid-placement (#81 §3.7). */
  const [annotationLinearSnap, setAnnotationLinearSnap] = useState(false)
  /** The first-Annotation layer question, waiting for its answer (#81 §4.2). */
  const [annotationPrompt, setAnnotationPrompt] = useState<{
    type: AnnotationType
    position: AnnotationPosition
    endpoint?: AnnotationEndpoint
  } | null>(null)

  // The view just left, which is what a Reference Marker points at by default (#81 §3.9): the
  // person places the marker in one view having just come from the view it should open.
  const previousViewRef = useRef<EntityId | null>(null)
  const lastOtherViewRef = useRef<EntityId | null>(null)
  useEffect(() => {
    const id = view?.id ?? null
    if (id !== null && previousViewRef.current !== null && previousViewRef.current !== id) {
      lastOtherViewRef.current = previousViewRef.current
    }
    previousViewRef.current = id
  }, [view?.id])

  /** The next marker number in this view: one past the highest marker already standing there. */
  const nextMarkerNumber = (): number => {
    if (view === null) return 1
    let highest = 0
    for (const each of project.annotations) {
      if (each.viewId !== view.id || each.type !== 'reference_marker') continue
      const n = Number(each.text)
      if (Number.isFinite(n)) highest = Math.max(highest, Math.floor(n))
    }
    return highest + 1
  }

  /** The default target: the view just left, else the first other saved view (#81 §3.9). */
  const markerTarget = (): EntityId | null => {
    if (view === null) return null
    const others = savedViewsOf(project).filter((each) => each.id !== view.id)
    const last = lastOtherViewRef.current
    if (last !== null && others.some((each) => each.id === last)) return last
    return others[0]?.id ?? null
  }

  /** One `annotation.create`, one undo step, and the new glyph stands selected (#81 §3.10). */
  const sendAnnotationCreate = (
    type: AnnotationType,
    position: AnnotationPosition,
    layerId: EntityId | null,
    endpoint?: AnnotationEndpoint,
    createLayer?: { name: string; color: string },
  ): void => {
    if (view === null) return
    const target = type === 'reference_marker' ? markerTarget() : null
    const intent = services.intent.build(
      'annotation.create',
      {
        viewId: view.id,
        type,
        position,
        text: type === 'reference_marker' ? String(nextMarkerNumber()) : ANNOTATION_STRINGS.defaultText,
        layerId,
        scope: renovationOptionId ?? ANNOTATION_SCOPE_ALL,
        ...(endpoint !== undefined ? { endpoint } : {}),
        ...(target !== null ? { targetViewId: target } : {}),
        ...(createLayer !== undefined ? { createLayer } : {}),
      },
      ANNOTATION_TYPE_LABELS[type],
    )
    sendIntent(intent)
    setAnnotationEndpoint(null)
    setTool('select')
    setSelectedMarkId(intent.ids[0] ?? null)
    // The editor opens with the new Annotation selected and its text handed to the keyboard (#81 §3.10).
    if (intent.ids[0] !== undefined) notesSessionStore.getState().selectNewAnnotation(intent.ids[0])
  }

  /**
   * Placement's layer answer (#81 §4): the type's default layer by name; failing that, the prompt
   * for the Project's first Annotation, the view's active layer for every later one, and Unlayered
   * when the view has no active layer. A layer that is read-only in this view refuses with its
   * sentence and changes nothing (§3.4).
   */
  const placeAnnotation = (type: AnnotationType, position: AnnotationPosition, endpoint?: AnnotationEndpoint): void => {
    if (view === null) return
    const defaultName = annotationDefaultLayerName(type)
    const existing = drawingLayersOf(project).find((layer) => layer.name === defaultName)
    if (existing !== undefined) {
      if (!effectiveLayerSetting(project, view, existing.id).editable) {
        showRenovationNotice(ANNOTATION_STRINGS.readOnlyRefusal(existing.name))
        return
      }
      sendAnnotationCreate(type, position, existing.id, endpoint)
      return
    }
    if (project.annotations.length === 0) {
      setAnnotationPrompt({ type, position, ...(endpoint !== undefined ? { endpoint } : {}) })
      return
    }
    const active = viewActiveLayerId(view)
    if (active !== null && !effectiveLayerSetting(project, view, active).editable) {
      showRenovationNotice(ANNOTATION_STRINGS.readOnlyRefusal(drawingLayerById(project, active)?.name ?? defaultName))
      return
    }
    if (active === null && !effectiveLayerSetting(project, view, UNLAYERED_LAYER_KEY).editable) {
      showRenovationNotice(ANNOTATION_STRINGS.readOnlyRefusal(ANNOTATION_STRINGS.unlayered))
      return
    }
    sendAnnotationCreate(type, position, active, endpoint)
  }

  /**
   * The Leader or Arrow's first click on empty canvas (#81 §3.7): a snap candidate inside the
   * acquisition radius takes the endpoint's place — linear kinds only while `t` has armed them —
   * and everything else leaves a free endpoint where the pointer was. The candidate list carries
   * geometry, not entity identity, so an acquired point stays an honest free endpoint at the
   * snapped place; anchoring to the entity itself is what a click on the entity is for.
   */
  const endpointAt = (at: Pt): Pt => {
    if (floorWalls === null || viewport === null || viewport === undefined) return at
    const candidates = snapCandidates({
      geometry: roomSnapGeometry,
      walls: [...floorWalls.snapSources, ...skirtingSnapSourcesValue],
      cursor: at,
      from: at,
      gridSpacingMm: snapSettings.gridSpacingMm,
      angleIncrementDeg: snapSettings.angle.incrementDeg,
      enabled: snapKinds,
      allowed: snapLayerAllowed,
    }).filter((candidate) => annotationLinearSnap || (candidate.kind !== 'wallFace' && candidate.kind !== 'midpoint'))
    const snap = resolveSnap(candidates, at, 1 / viewport.zoom, snapKinds)
    return snap === null ? at : snap.point
  }

  /** The Revision Cloud's release (#81 §3.8): a drag keeps its rectangle, a click the default. */
  const placeCloud = (a: Pt, b: Pt, dragged: boolean): void => {
    if (!dragged) {
      placeAnnotation('revision_cloud', {
        a: { x: a.x - DEFAULT_REVISION_CLOUD_WIDTH_MM / 2, y: a.y - DEFAULT_REVISION_CLOUD_HEIGHT_MM / 2 },
        b: { x: a.x + DEFAULT_REVISION_CLOUD_WIDTH_MM / 2, y: a.y + DEFAULT_REVISION_CLOUD_HEIGHT_MM / 2 },
      })
      return
    }
    placeAnnotation('revision_cloud', { a, b })
  }

  /**
   * `Create linked Comment` (#80 §11): an Open, High-priority note about the warning's primary
   * subject, titled after the warning's own sentence and linked back to it.
   *
   * The link is one-way on purpose. Resolving or deleting the note never acknowledges the Warning and
   * acknowledging the Warning never resolves the note — a Warning is a fact the engine measured and
   * will measure again, a Comment is a person's remark, and neither is allowed to silently settle the
   * other.
   */
  const commentFromWarning = (warning: Warning): void => {
    const subject = warning.subjects[0]
    if (subject === undefined || floorId === null) return
    const message = warningSentence(warning.messageKey, warning.params)
    const intent = services.intent.build(
      'comment.create',
      {
        anchor: { kind: 'entity', entityId: subject.id },
        title: COMMENT_STRINGS.followUpTitle(message),
        body: '',
        priority: 'high',
        linkedWarning: { key: warning.key, message },
        at: services.now(),
      },
      COMMENT_STRINGS.commentTool,
    )
    sendIntent(intent)
    const commentId = intent.ids[0] ?? null
    if (commentId !== null) notesSessionStore.getState().selectNew(commentId)
  }

  /**
   * The inspector's Comments section (#80 §8). One heading per thing the notes are anchored to, and
   * one button per subject a note could still be started on — including every registered feature of
   * the subject, because a note about a Wall's Kitchen side face is a different note from one about
   * the Wall. A linear feature is anchored at its midpoint, the one place on it that is on the
   * feature; a note about a whole face is a feature Anchor at `t = 0.5`, not an entity Anchor.
   */
  const notesInspectorSection: ReactNode = (() => {
    if (selection === null && wallSelection === null && openingSelection === null && roomSelection === null
      && beamSelection === null && skirtingSelection === null && serviceSelection === null) return null
    // The subject the section speaks about: an entity Anchor's id, the Item Design whose features are
    // offered alongside it, and the words the headings and buttons take.
    const subject =
      wallSelection !== null ? { entityId: wallSelection, designId: null as EntityId | null, heading: COMMENT_STRINGS.onThisWall, add: COMMENT_STRINGS.commentOnThisWall, kind: null as string | null }
        : openingSelection !== null ? { entityId: openingSelection, designId: null, heading: null, add: null, kind: COMMENT_STRINGS.kindOpening }
          : roomSelection !== null ? { entityId: roomSelection, designId: null, heading: COMMENT_STRINGS.onThisRoom, add: COMMENT_STRINGS.commentOnThisRoom, kind: null }
            : beamSelection !== null ? { entityId: beamSelection, designId: null, heading: null, add: null, kind: COMMENT_STRINGS.kindBeam }
              : skirtingSelection !== null ? { entityId: skirtingSelection, designId: null, heading: null, add: null, kind: COMMENT_STRINGS.kindSkirting }
                : serviceSelection !== null ? { entityId: serviceSelection, designId: null, heading: null, add: null, kind: COMMENT_STRINGS.kindService }
                  : (() => {
                      const placed = project.existingModel.placedItems.find((row) => row.id === selection)
                      return { entityId: selection ?? '', designId: placed?.itemDesignId ?? null, heading: COMMENT_STRINGS.onThisPlacement, add: COMMENT_STRINGS.commentOnThisPlacement, kind: null }
                    })()
    const onEntity = project.comments.filter((comment) => comment.anchor.kind === 'entity' && comment.anchor.entityId === subject.entityId)
    const design = subject.designId === null ? undefined : project.itemDesigns.find((row) => row.id === subject.designId)
    const onDesign = design === undefined ? [] : project.comments.filter(
      (comment) => (comment.anchor.kind === 'item_design' && comment.anchor.itemDesignId === design.id)
        || (comment.anchor.kind === 'feature' && comment.anchor.ownerId === design.id),
    )
    // The features a note can be pinned to: the registered list for the owner's kind, or the Cabinet
    // Item Design's own node ids, which are data rather than a fixed list.
    const featureIds: readonly string[] = design === undefined
      ? (wallSelection !== null ? registeredFeatureIds('wall') ?? [] : [])
      : design.kind === 'cabinet' ? cabinetFeatureIds(design.construction.root) : registeredFeatureIds(ownerKindOfDesign(design)) ?? []
    const selectNote = (commentId: EntityId): void => notesSessionStore.getState().select(commentId)
    return (
      <div className="bb-inspector-notes" data-testid="inspector-notes">
        <div className="bb-inspector-notes-heading" data-testid="inspector-notes-heading">
          {subject.heading !== null
            ? subject.heading(onEntity.length)
            : subject.kind !== null
              ? COMMENT_STRINGS.onThisKind(subject.kind, onEntity.length)
              : null}
        </div>
        {onEntity.map((comment) => (
          <button
            key={comment.id}
            type="button"
            className="bb-inspector-note-row"
            data-testid={`inspector-note-${comment.reference}`}
            onClick={() => selectNote(comment.id)}
          >
            {comment.reference} · {comment.title}
          </button>
        ))}
        {subject.add !== null && (
          <button
            type="button"
            className="bb-workspace-tool-button"
            data-testid="inspector-comment-on-entity"
            onClick={() => placeComment({ kind: 'entity', entityId: subject.entityId })}
          >
            {subject.add}
          </button>
        )}
        {featureIds.map((featureId) => (
          <button
            key={featureId}
            type="button"
            className="bb-workspace-tool-button"
            data-testid={`inspector-comment-on-feature-${featureId}`}
            onClick={() => placeComment({ kind: 'feature', ownerId: subject.designId ?? subject.entityId, featureId, ...(isLinearFeature(featureId) ? { t: DEFAULT_FEATURE_T } : {}) })}
          >
            {COMMENT_STRINGS.commentOnFeature(commentFeatureLabel(project, subject.designId ?? subject.entityId, featureId))}
          </button>
        ))}
        {design !== undefined && (
          <>
            <div className="bb-inspector-notes-heading" data-testid="inspector-notes-design-heading">
              {COMMENT_STRINGS.onItemDesign(design.name, onDesign.length)}
            </div>
            {onDesign.map((comment) => (
              <button
                key={comment.id}
                type="button"
                className="bb-inspector-note-row"
                data-testid={`inspector-design-note-${comment.reference}`}
                onClick={() => selectNote(comment.id)}
              >
                {comment.reference} · {comment.title}
              </button>
            ))}
            <button
              type="button"
              className="bb-workspace-tool-button"
              data-testid="inspector-comment-on-design"
              onClick={() => placeComment({ kind: 'item_design', itemDesignId: design.id })}
            >
              {COMMENT_STRINGS.commentOnItemDesign}
            </button>
          </>
        )}
      </div>
    )
  })()

  /**
   * The Notes overlay (#80 §7). Off every time a Project or a view opens, never persisted, never an
   * undo step and never a revision change — it is a way of looking, not an edit.
   *
   * With a row selected the overlay shows that one note and nothing else (§7.5): the person asked
   * "where is this one", and answering it by adding every other pin beside it is a different answer.
   */
  const notesOverlayOn = useNotesSession((state) => state.overlayOn)

  // The overlay is the group's gate (#81 §3.2): switching it off mid-placement disarms the tool,
  // and the half-made Annotation is abandoned exactly as Esc would have abandoned it.
  useEffect(() => {
    if (!notesOverlayOn && annotationToolType !== null) {
      setAnnotationEndpoint(null)
      setTool('select')
    }
  }, [notesOverlayOn, tool])
  const notesSelectedId = useNotesSession((state) => state.selectedCommentId)
  const notePins: NotePinSubject[] = (() => {
    if (!notesOverlayOn || view === null || floorWalls === null) return []
    const listed = commentsForView(project, view)
    const shown = notesSelectedId === null ? listed : listed.filter((comment) => comment.id === notesSelectedId)
    const out: NotePinSubject[] = []
    for (const comment of shown) {
      const at = commentAnchorPoint(project, floorWalls, comment.anchor)
      if (at === null) continue
      out.push({ id: comment.id, at, tone: commentIsOpen(comment) ? comment.priority : 'resolved', reference: comment.reference })
    }
    return out
  })()
  /** One `✎n` badge per placement of a Design that has notes — never one pin per copy (§12). */
  const noteBadges: NoteBadgeSubject[] = (() => {
    if (!notesOverlayOn || view === null || derivedFloor === null || notesSelectedId !== null) return []
    const counts = new Map<EntityId, number>()
    for (const comment of commentsForView(project, view)) {
      const anchor = comment.anchor
      const designId =
        anchor.kind === 'item_design' ? anchor.itemDesignId
          : anchor.kind === 'feature' && project.itemDesigns.some((row) => row.id === anchor.ownerId) ? anchor.ownerId
            : null
      if (designId === null) continue
      counts.set(designId, (counts.get(designId) ?? 0) + 1)
    }
    const out: NoteBadgeSubject[] = []
    for (const placement of derivedFloor.placements) {
      const count = counts.get(placement.designId)
      if (count === undefined) continue
      out.push({ id: placement.id, bounds: placement.worldBounds, count })
    }
    return out
  })()

  /**
   * The Annotations this view draws (#81 §5): the derive answers which ones and with what style;
   * the anchored endpoint is resolved here, where the Walls are, so a mark follows the thing it
   * names (§5.2) while its label stays where it was composed. A Leader whose subject has gone is
   * not drawn at a guessed place — the Notes tab still lists it, and the canvas does not invent.
   */
  const [selectedMarkId, setSelectedMarkId] = useState<string | null>(null)
  const markSubjects: MarkSubject[] = (() => {
    if (!notesOverlayOn || view === null) return []
    const out: MarkSubject[] = []
    for (const annotation of annotationsForView(project, view)) {
      const position = annotation.position
      const at = annotationPositionIsRect(position)
        ? { x: Math.min(position.a.x, position.b.x), y: Math.min(position.a.y, position.b.y) }
        : position
      let endpointAt: Point2 | null = null
      if (annotation.endpoint !== undefined) {
        endpointAt = endpointIsAnchored(annotation.endpoint)
          ? (floorWalls === null ? null : commentAnchorPoint(project, floorWalls, annotation.endpoint.anchor))
          : annotation.endpoint.free
        if (endpointAt === null) continue
      }
      out.push({
        id: annotation.id,
        type: annotation.type,
        at,
        text: annotation.text,
        endpointAt,
        rect: annotationPositionIsRect(position)
          ? {
              x: Math.min(position.a.x, position.b.x),
              y: Math.min(position.a.y, position.b.y),
              w: Math.abs(position.b.x - position.a.x),
              h: Math.abs(position.b.y - position.a.y),
            }
          : null,
        targetLabel: annotation.targetViewId === undefined ? null : savedViewById(project, annotation.targetViewId)?.name ?? null,
        style: effectiveAnnotationStyle(project, view, annotation),
      })
    }
    return out
  })()

  /** The revealed note's pin, in the shape the canvas pans to (§7.5). */
  const notesRevealNonce = useNotesSession((state) => state.revealNonce)
  const notesFocusPoint = (() => {
    if (!notesOverlayOn || notesSelectedId === null) return null
    const pin = notePins.find((one) => one.id === notesSelectedId)
    return pin === undefined ? null : { point: pin.at, nonce: notesRevealNonce }
  })()

  /** The ghost for where the pointer stands now, in the shape the Wall list takes (#65 §10). */
  const openingAimNow = aimAtOpening(openingCursor)
  const openingPreview: OpeningPreview | null = openingAimNow === null
    ? null
    : { symbols: [openingAimNow.symbol], blocked: !openingAimNow.fits, gap: openingAimNow.violated }

  /**
   * The delete a Wall with Openings has to be answered before it runs (#65 §8). The button asks
   * the question by asking the same kernel the Intent consults what it would take with it, and
   * the ids the answer lists are what the confirmed Intent carries back — so an Opening added
   * after the question was asked makes the answer stale, and the Intent is refused rather than
   * deleting something nobody agreed to.
   */
  const [deleteReview, setDeleteReview] = useState<DeleteWallReview | null>(null)
  const [deleteReviewNotes, setDeleteReviewNotes] = useState<NotesDependencyReport | null>(null)
  const deleteWall = (wallId: string): void => {
    const { review, notes } = services.intent.preview(project, services.intent.build('wall.delete', { wallId }))
    // `wall.delete` answers with the Wall review, the Notes review, both, or nothing; the Option
    // review of #69 is another dialog's business and never arrives here.
    if (review?.kind !== 'delete-wall' && notes === null) {
      send('wall.delete', { wallId })
      selectWall(null)
      return
    }
    // A Wall with nothing to agree about except its Notes has no Wall review to sit inside. Asking in
    // the Wall dialog anyway would mean rendering a dialog whose rows are all empty; asking in the
    // standalone review is what every other operation does, and the Floor deletion already does here.
    if (review === null && notes !== null) {
      setNotesReview({ intent: services.intent.build('wall.delete', { wallId }), report: notes, stale: false })
      return
    }
    setDeleteReview(review?.kind === 'delete-wall' ? review : null)
    setDeleteReviewNotes(notes)
  }
  const confirmDeleteWall = (resolutions: readonly NotesResolution[]): void => {
    if (deleteReview === null) return
    send('wall.delete', {
      wallId: deleteReview.wallId,
      openings: deleteReview.openings.map((opening) => opening.id),
      skirting: deleteReview.skirting.map((entry) => entry.id),
      ...(resolutions.length > 0 ? { notesResolutions: resolutions } : {}),
    })
    setDeleteReview(null)
    setDeleteReviewNotes(null)
    selectWall(null)
  }

  const selected = items.find((item) => item.id === selection) ?? null
  const selectedDesign = selected === null
    ? null
    : project.itemDesigns.find((design) => design.id === selected.designId) ?? null

  /**
   * The selected placement's own record (#74 §5): `PlanItemView` carries what the plan draws, and the
   * Vertical Extent rows need the `baseMm` the record holds. The Effective Model is read, so a
   * Proposed placement gets the same rows as an Existing one.
   */
  const selectedPlacement = useMemo(() => {
    if (selection === null || floorId === null) return null
    const found = effectiveModel(project, floorId, renovationOptionId).placedItems
      .find(({ entity }) => entity.id === selection)
    return found?.entity ?? null
  }, [project, floorId, renovationOptionId, selection])

  /** The extent boxes are typed in the Project's display unit, like every other length field. */
  const extentFormat: ExtentNumberFormat = (mm) =>
    formatMm(mm, project.preferences.displayUnit, project.preferences.displayPrecision)

  /** Where the Item Origin stands: what a drag and `Position X` / `Position Y` both mean. */
  const setPosition = (x: number, y: number): void => {
    if (selection === null) return
    send('plan.movePlacement', { placedItemId: selection, translation: { x, y } })
  }

  /** One turn about the Item Origin; the handler normalises to `[0, 360)`. */
  const setRotation = (rotationDeg: number): void => {
    if (selection === null) return
    send('plan.rotatePlacement', { placedItemId: selection, rotationDeg })
  }

  /**
   * An Item Design edit is shared, so more than one placement opens the preview (D3) and
   * nothing is written until `Apply`. With one placement there is nothing to preview.
   */
  const editDesign = (edit: DesignEdit): void => {
    if (selected === null) return
    if (selected.placementCount <= 1) {
      send('design.update', { itemDesignId: selected.designId, patch: edit })
      return
    }
    setDesignPreview({
      itemDesignId: selected.designId,
      origin: designPreview?.origin ?? null,
      name: edit.name ?? designPreview?.name ?? null,
      footprint: designPreview?.footprint ?? null,
      color: edit.color ?? designPreview?.color ?? null,
    })
  }

  /** An Item Origin choice always previews: the footprints stay put, the markers move. */
  const previewOrigin = (origin: Point2): void => {
    if (selected === null) return
    setDesignPreview({
      itemDesignId: selected.designId,
      origin,
      name: null,
      footprint: null,
      color: null,
    })
    setPickingOrigin(false)
  }

  const applyPreview = (): void => {
    if (designPreview === null) return
    const { itemDesignId, origin, name, footprint, color } = designPreview
    setDesignPreview(null)
    setPickingOrigin(false)
    if (origin !== null) {
      send('design.setOrigin', { itemDesignId, origin })
      return
    }
    if (footprint !== null) {
      send('design.setFootprint', { itemDesignId, footprint })
      return
    }
    send('design.update', {
      itemDesignId,
      patch: {
        ...(name === null ? {} : { name }),
        ...(color === null ? {} : { color }),
      },
    })
  }

  const cancelPreview = (): void => {
    setDesignPreview(null)
    setPickingOrigin(false)
  }

  /** `Fork design…`: the placement gets its own deep copy and the selection follows it. */
  const forkDesign = (name: string): void => {
    if (selected === null) return
    const originalDesignId = selected.designId
    send('design.fork', { placedItemId: selected.id, name })
    setForkOpen(false)
    const next = session.getSnapshot().project
    const design = next.itemDesigns.find((candidate) => candidate.id !== originalDesignId && candidate.name === name)
    const placed = next.existingModel.placedItems.find((placement) => placement.itemDesignId === design?.id)
    select(placed?.id ?? null)
  }

  const openDetail = (): void => {
    if (selected === null || floorId === null || view === null) return
    openItemDetail(selected.designId, { floorId, viewId: view.id, placedItemId: selected.id })
  }

  const addObject = (catalogKey: string): void => {
    if (floorId === null) return
    send('plan.addObject', { floorId, catalogKey, target: creationTarget })
    select(lastPlacedId(session.getSnapshot().project, floorId))
  }

  /** Placing a design from the library is reuse: the same design, one more placement. */
  const placeDesign = (itemDesignId: string): void => {
    if (floorId === null) return
    send('plan.placeDesign', { floorId, itemDesignId, target: creationTarget })
    select(lastPlacedId(session.getSnapshot().project, floorId))
  }

  /** `New item…` authors a design nobody has placed, then places this one copy. */
  const addItemDesign = (label: string, w: number, h: number, color: string): void => {
    if (floorId === null) return
    send('plan.addTemplate', { label, w, h, color })
    setNewItemOpen(false)
    select(lastPlacedId(session.getSnapshot().project, floorId))
  }

  /**
   * `Copy` (#72 §3): the selected record, as this saved view draws it, onto this tab's clipboard.
   * No Intent runs and no revision moves — a copy reads, which is what lets the same command work in
   * a Project that has no Design Option at all. What the copy could not take is said out loud rather
   * than left to be discovered later as a gap in the other Project.
   */
  const copyToClipboard = (entityId: string): void => {
    if (view === null) return
    const copySet = services.intent.capture(project, view, [entityId])
    if (copySet === null) return
    pasteClipboardStore.getState().hold(copySet)
    if (copySet.demolishedCount > 0) showHiddenToolNotice(RENOVATION_STRINGS.copyDemolished(copySet.demolishedCount))
  }

  // `[` and `]` turn the selected Placed Item a quarter turn about its Item Origin, and
  // Escape backs out of a pending design preview or a disarmed `Pick on canvas` (#57 §4).
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') {
        // A note revealed on the overlay is hidden again (#80 §7.5): Esc answers "that's the one I
        // meant, now show me the drawing again", and it must not also clear the model selection or
        // disarm a tool, because the person may be about to act on the note.
        if (notesSessionStore.getState().selectedCommentId !== null) {
          event.preventDefault()
          notesSessionStore.getState().clearFocus()
          return
        }
        // An unlocked correction is abandoned first: the handles and fields shut again and nothing
        // was written, which is the whole point of the press being reversible (#70 criterion 20).
        if (correctionUnlocked !== null) {
          event.preventDefault()
          lockCorrection()
          return
        }
        // A running overlap cycle backs out first: Esc ends the cycle (#70 criterion 18) and the
        // selection it made stays, because the click that made it was a real selection.
        if (cycle !== null) {
          event.preventDefault()
          clearCycle()
          return
        }
        // The Door / window tool backs out first: its controls float over the canvas and hold no
        // focus of their own to take the key (#65 §9).
        if (tool === 'opening') {
          event.preventDefault()
          setOpeningDraft(null)
          setOpeningCursor(null)
          setTool('select')
          return
        }
        if (tool === 'elevation') {
          // The same backing out, for the key press that lands on the canvas rather than on the
          // overlay's own bar (#75 §3): the line drawn so far is discarded and nothing is sent.
          event.preventDefault()
          setElevationDraft(null)
          setTool('select')
          return
        }
        if (tool === 'beam') {
          // The same backing out, for the key press that lands on the canvas rather than on the
          // bar's own `Cancel` (#77 criterion 2): the line drawn so far is discarded and nothing is
          // sent, and the tool goes with it so no crosshair outlives the Beam it was drawing.
          event.preventDefault()
          setBeamDraft(null)
          setTool('select')
          return
        }
        if (tool === 'skirting') {
          // The same backing out (#78 §3 "Esc cancels a gesture"): the numbers are dropped and nothing
          // is sent, and the tool goes with them so no face band keeps following the cursor.
          event.preventDefault()
          setSkirtingDraft(null)
          setTool('select')
          return
        }
        if (annotationToolType !== null) {
          // The same backing out (#81 §3.11): Esc mid-placement returns to Select with nothing
          // created — the half-drawn Leader forgets its endpoint and a waiting prompt closes.
          event.preventDefault()
          setAnnotationEndpoint(null)
          setAnnotationPrompt(null)
          setTool('select')
          return
        }
        if (tool === 'comment') {
          // The same backing out (#80 §9): Esc leaves the tool with nothing sent and nothing selected,
          // because a note nobody meant to start is not a note.
          event.preventDefault()
          setTool('select')
          return
        }
        if (designPreview === null && !pickingOrigin) return
        event.preventDefault()
        setDesignPreview(null)
        setPickingOrigin(false)
        return
      }
      const target = event.target as HTMLElement | null
      if (target !== null && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.isContentEditable)) return
      if (event.key.toLowerCase() === 't' && (tool === 'annotationLeader' || tool === 'annotationArrow')) {
        // `t` toggles whether linear features are snap targets mid-placement (#81 §3.7); the tool
        // strip yields the key while one of these tools is in hand, so this is the whole wiring.
        event.preventDefault()
        setAnnotationLinearSnap((on) => !on)
        return
      }
      // Ctrl/Cmd+C copies the selected record into this tab's clipboard (#72 §3). Nothing is
      // dispatched, so the source Project keeps its revision; with nothing selected the key is left
      // alone, because then it is not the workspace's key to answer.
      if ((event.metaKey || event.ctrlKey) && !event.shiftKey && !event.altKey && event.key.toLowerCase() === 'c') {
        const copied = wallSelection ?? openingSelection ?? roomSelection ?? beamSelection ?? skirtingSelection ?? serviceSelection ?? selection
        if (copied === null) return
        event.preventDefault()
        copyToClipboard(copied)
        return
      }
      // Enter places the Opening the ghost is standing on, exactly as a click there would.
      if (tool === 'opening') {
        if (event.key !== 'Enter') return
        event.preventDefault()
        if (openingAimNow !== null && openingAimNow.fits) placeOpening(openingAimNow)
        return
      }
      if (selected === null) return
      if (event.key === '[') send('plan.rotatePlacement', { placedItemId: selected.id, rotationDeg: quarterTurn(selected.rotationDeg, -1) })
      if (event.key === ']') send('plan.rotatePlacement', { placedItemId: selected.id, rotationDeg: quarterTurn(selected.rotationDeg, 1) })
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [selected, designPreview, pickingOrigin, setDesignPreview, setPickingOrigin, send, tool, openingAimNow, placeOpening, setTool, cycle, clearCycle, correctionUnlocked, lockCorrection, copyToClipboard])

  const commitImage = (prepared: PreparedPlanImage): void => {
    const asset = prepared.asset
    if (asset === null || floorId === null) return
    services.assetUrls.put(asset.sha256, asset.bytes)
    const sessionAsset: SessionAsset = {
      sha256: asset.sha256,
      bytes: asset.bytes,
      mediaType: asset.mediaType,
      widthPx: asset.widthPx,
      heightPx: asset.heightPx,
    }
    dispatch(
      services.intent.build('plan.setImage', {
        floorId,
        image: {
          assetHash: asset.sha256,
          mediaType: asset.mediaType,
          widthPx: asset.widthPx,
          heightPx: asset.heightPx,
        },
      }),
      [sessionAsset],
    )
  }

  const onFile = async (event: React.ChangeEvent<HTMLInputElement>): Promise<void> => {
    const input = event.currentTarget
    const file = input.files?.[0]
    if (file === undefined) return
    setUploadError(null)
    if (!file.type.startsWith('image/')) {
      setUploadError(STRINGS.imageInvalidFile)
      input.value = ''
      return
    }
    if (file.size > MAX_PLAN_IMAGE_BYTES) {
      setUploadError(STRINGS.imageTooLarge)
      input.value = ''
      return
    }
    const read = await services.readPlanImage(file)
    input.value = ''
    if ('message' in read) {
      setUploadError(STRINGS.notAnImage)
      return
    }
    // A new picture never clears the objects drawn over it (#56): the upload is the upload.
    // Replacing one resets the scale, because the old one described different pixels.
    commitImage(read.image)
  }

  const openExport = (): void => {
    select(null)
    setIsExporting(true)
  }

  const openFloor = (nextFloorId: string): void => {
    const next = resolvePlanView(project, nextFloorId, viewsByFloor[nextFloorId] ?? null)
    workspaceStore.getState().setActiveFloor(nextFloorId, next?.id ?? null)
  }

  const openView = (viewId: string): void => {
    if (floorId === null) return
    workspaceStore.getState().setActiveView(floorId, viewId)
  }

  const addPlanView = (name: string): void => {
    if (floorId === null) return
    send('view.create', { floorId, name })
    const created = session.getSnapshot().project.views.find(
      (candidate) => candidate.floorId === floorId && candidate.name === name.trim(),
    )
    if (created !== undefined) workspaceStore.getState().setActiveView(floorId, created.id)
  }

  const addFloor = (): void => {
    send('floor.create', {})
    const floors = session.getSnapshot().project.floors
    const created = floors[floors.length - 1]
    if (created !== undefined) {
      const createdView = session.getSnapshot().project.views.find(
        (candidate) => candidate.floorId === created.id && candidate.isDefault,
      )
      workspaceStore.getState().setActiveFloor(created.id, createdView?.id ?? null)
    }
  }

  const duplicateFloor = (input: DuplicateFloorInput): void => {
    if (duplicateFloorId === null) return
    const { includeComments, includeAnnotations, ...rest } = input
    const defaultViewId = project.views.find((candidate) => candidate.floorId === duplicateFloorId && candidate.isDefault)?.id
    send('floor.duplicate', {
      floorId: duplicateFloorId,
      ...rest,
      commentIds: includeComments ? duplicateCommentIds(project, duplicateFloorId, input.placedItemIds) : [],
      annotationIds: includeAnnotations && defaultViewId !== undefined ? duplicateAnnotationIds(project, [defaultViewId]) : [],
    })
    setDuplicateFloorId(null)
    const after = session.getSnapshot().project
    const created = after.floors.find((candidate) => candidate.name === input.name)
    if (created !== undefined) {
      const createdView = after.views.find((candidate) => candidate.floorId === created.id && candidate.isDefault)
      workspaceStore.getState().setActiveFloor(created.id, createdView?.id ?? null)
    }
  }

  const deleteFloor = (targetId: string): void => {
    const index = project.floors.findIndex((candidate) => candidate.id === targetId)
    send('floor.delete', { floorId: targetId })
    setDeleteFloorId(null)
    setManageFloorsOpen(false)
    // The Floor is gone, so the pointer has to move somewhere that exists: the neighbour the
    // deleted Floor sat next to, which is the one the person was reading past.
    const remaining = session.getSnapshot().project.floors
    const next = remaining[Math.min(Math.max(index, 0), remaining.length - 1)] ?? null
    workspaceStore.getState().setActiveFloor(
      next?.id ?? null,
      next === null ? null : resolvePlanView(session.getSnapshot().project, next.id, null)?.id ?? null,
    )
  }

  /** The delete dialog's `Show`: open the thing that is leaning on this Floor. */
  const showDependant = (kindId: string): void => {
    if (deleteFloorId === null) return
    const target = session.getSnapshot().project
    if (kindId === 'planViews') {
      const named = target.views.find((candidate) => candidate.floorId === deleteFloorId && !candidate.isDefault)
      workspaceStore.getState().setActiveFloor(deleteFloorId, named?.id ?? null)
    } else {
      const fallback = resolvePlanView(target, deleteFloorId, null)
      workspaceStore.getState().setActiveFloor(deleteFloorId, fallback?.id ?? null)
      if (kindId === 'placedItems') {
        const first = target.existingModel.placedItems.find((item) => item.floorId === deleteFloorId)
        select(first?.id ?? null)
      }
    }
    setDeleteFloorId(null)
    setManageFloorsOpen(false)
  }

  const transfer = (mode: 'copy' | 'move', target: TransferTarget): void => {
    if (selection === null) return
    send(mode === 'copy' ? 'plan.copyToFloor' : 'plan.moveToFloor', {
      placedItemIds: [selection],
      toFloorId: target.floorId,
      translation: { x: target.x, y: target.y },
      baseElevation: target.baseElevation,
    })
    setTransferOpen(false)
    select(null)
    const after = session.getSnapshot().project
    workspaceStore.getState().setActiveFloor(
      target.floorId,
      resolvePlanView(after, target.floorId, null)?.id ?? null,
    )
  }

  const groups: ToolbarGroup[] = [
    {
      id: 'tools',
      width: 196,
      label: STRINGS.tools,
      content: (
        <>
          {WORKSPACE_TOOLS.map((definition) => {
            const gated = toolIsGated(definition, planImage)
            return (
              <button
                key={definition.id}
                type="button"
                data-testid={definition.testId}
                aria-pressed={tool === definition.id ? 'true' : 'false'}
                title={toolTitle(definition, planImage)}
                className="bb-workspace-tool-button"
                disabled={gated}
                onClick={() => setTool(definition.id)}
              >
                {definition.label}
              </button>
            )
          })}
        </>
      ),
    },
    {
      /**
       * `Shapes ▾` (#67 §4, §17): the three drawing tools that make a Room Outline, then the
       * shipped pack's own entry. The group is the pack's, not a list of hard-coded objects — a
       * second pack would fill the same menu from its own manifest.
       */
      id: 'shapes',
      width: 124,
      label: STRINGS.shapes,
      content: (
        <ToolbarMenu label={STRINGS.shapes} testId="shapes-menu">
          {DRAW_TOOLS.map((definition) => (
            <ToolbarMenuItem
              key={definition.id}
              label={definition.label}
              testId={definition.testId}
              title={toolTitle(definition, planImage)}
              disabled={toolIsGated(definition, planImage)}
              onSelect={() => {
                setShelterArmed(false)
                // A Room selected first is the Room this Outline restates (#67 §7); on empty
                // Floor the same clicks draw a new one.
                setRoomDraftTarget(roomSelection)
                setTool(definition.id)
              }}
            />
          ))}
          <div className="bb-workspace-menu-heading">{shelterPackName()}</div>
          <ToolbarMenuItem
            label={shelterName()}
            testId="place-household-shelter"
            title={floorNeedsCalibration(planImage) ? CALIBRATION_REQUIRED_HINT : undefined}
            disabled={floorNeedsCalibration(planImage)}
            onSelect={() => {
              setRoomDraft(null)
              setRoomDraftTarget(null)
              setShelterCentre(null)
              setShelterArmed(true)
              setTool('select')
            }}
          />
        </ToolbarMenu>
      ),
    },
    {
      id: 'add',
      width: 112,
      label: STRINGS.addItem,
      content: (
        <ToolbarMenu label={STRINGS.addItem} testId="add-item-menu" open={libraryOpen} onOpenChange={setLibraryOpen}>
          {/* Three sections (#57 §3): what this Project already has, the shipped catalogue,
              and the one way to author a shape of your own. */}
          <div className="bb-workspace-menu-heading">{STRINGS.inThisProject}</div>
          {library.length === 0 && (
            <div className="bb-workspace-library-item" data-testid="library-empty">{STRINGS.nothingHereYet}</div>
          )}
          {library.map((entry) => (
            <button
              key={entry.itemDesignId}
              type="button"
              className="bb-workspace-library-item"
              data-testid={`add-design-${entry.itemDesignId}`}
              onClick={() => placeDesign(entry.itemDesignId)}
            >
              <span className="bb-workspace-library-swatch" style={{ background: entry.color }} />
              <span className="bb-workspace-library-name">{entry.label}</span>
              <span className="bb-workspace-library-meta">
                {entry.isCabinet ? STRINGS.cabinet : `${Math.round(entry.width)} × ${Math.round(entry.depth)}`}
              </span>
              <span className="bb-workspace-library-meta" data-testid={`library-count-${entry.itemDesignId}`}>
                {entry.placementCount}
              </span>
            </button>
          ))}
          <div className="bb-workspace-menu-heading">{STRINGS.catalog}</div>
          {services.planCatalogue.map((option) => (
            <ToolbarMenuItem
              key={option.key}
              label={option.label}
              testId={`add-${option.key}`}
              onSelect={() => addObject(option.key)}
            />
          ))}
          <ToolbarMenuItem label={STRINGS.newItemEllipsis} testId="add-new-item" onSelect={() => setNewItemOpen(true)} />
        </ToolbarMenu>
      ),
    },
    {
      id: 'plan-image',
      width: 132,
      label: STRINGS.planImage,
      content: (
        <ToolbarMenu label={STRINGS.planImage} testId="plan-image-menu">
          <ToolbarMenuItem
            label={STRINGS.uploadEllipsis}
            testId="upload-image"
            disabled={planImage !== null}
            onSelect={() => fileInputRef.current?.click()}
          />
          <ToolbarMenuItem
            label={STRINGS.replaceEllipsis}
            testId="replace-image"
            disabled={planImage === null}
            onSelect={() => fileInputRef.current?.click()}
          />
          <ToolbarMenuItem
            label={STRINGS.remove}
            testId="remove-plan-image"
            disabled={planImage === null}
            onSelect={() => {
              if (floorId !== null) send('plan.removeImage', { floorId })
            }}
          />
          <ToolbarMenuItem
            label={STRINGS.calibrateEllipsis}
            testId="calibrate-scale"
            disabled={planImage === null}
            onSelect={() => setIsCalibrating(true)}
          />
        </ToolbarMenu>
      ),
    },
    {
      id: 'export',
      width: 104,
      label: STRINGS.exportGroup,
      content: (
        <button
          type="button"
          data-testid="export-open"
          className="bb-workspace-tool-button"
          disabled={view === null}
          onClick={openExport}
        >
          {STRINGS.exportAction}
        </button>
      ),
    },
  ]
  if (narrow) {
    groups.push({
      id: 'rail',
      width: 156,
      label: STRINGS.viewAndSelection,
      content: (
        <button
          type="button"
          data-testid="rail-toggle"
          aria-pressed={railOpen ? 'true' : 'false'}
          className="bb-workspace-tool-button"
          onClick={() => setRailOpen(!railOpen)}
        >
          View &amp; selection
        </button>
      ),
    })
  }

  const deleteFloorTarget = project.floors.find((candidate) => candidate.id === deleteFloorId) ?? null
  const origin = placedOrigin(project, selection)

  // #70 §3: the two things only this component knows, which the strip cannot derive from the table —
  // whether one thing is named well enough to mark, and which Design Option would own the record.
  const renovationSelectedIds = [wallSelection, openingSelection, roomSelection, beamSelection, skirtingSelection, serviceSelection, selection].filter((id) => id !== null)
  const renovationBlocked: Partial<Record<RenovationToolId, string>> = {
    ...(renovationSelectedIds.length === 1 ? {} : { markDemolition: RENOVATION_STRINGS.markDemolitionNeedsOne }),
    // The Notes overlay is the Annotation group's gate (#81 §3.2): the five rows stay visible,
    // disabled, and say their reason on hover and on a refused keypress.
    ...(notesOverlayOn
      ? {}
      : {
          annotationText: ANNOTATION_STRINGS.overlayOffTooltip,
          annotationLeader: ANNOTATION_STRINGS.overlayOffTooltip,
          annotationArrow: ANNOTATION_STRINGS.overlayOffTooltip,
          annotationCloud: ANNOTATION_STRINGS.overlayOffTooltip,
          annotationMarker: ANNOTATION_STRINGS.overlayOffTooltip,
        }),
  }
  const markRenovationDemolition = (): void => {
    const entityId = renovationSelectedIds[0]
    if (renovationOptionId === null || entityId === undefined) return
    // §7e: a demolition record is only ever about baseline work. The Option's own work is deleted, and
    // something already marked down has no second demolition to record — the tool says so instead of
    // opening a dialog whose answer would be refused.
    const state = renovationStates?.get(entityId)
    if (state !== undefined && state !== 'existing') {
      const ref = entityFields(project, entityId)?.ref ?? entityId
      showRenovationNotice(RENOVATION_STRINGS.notExisting(ref, DISPLAY_LABELS[state]))
      return
    }
    openDemolishDialog(entityId, renovationOptionId)
  }
  const showRenovationNotice = (next: string | null): void => {
    if (next === null) clearHiddenToolNotice()
    else showHiddenToolNotice(next)
  }

  /**
   * Which Drawing Layer each entity of the model this view draws stands on (#71 §4). One lookup
   * serves the canvas gates and the snap gate, which must agree: an entity the canvas will not let be
   * picked is the same entity a tool must not snap to.
   */
  const entityLayerKey = useMemo(() => {
    if (floorId === null) return null
    return entityLayerKeys(project, floorId, renovationOptionId)
  }, [project, floorId, renovationOptionId])

  /**
   * The Drawing Layer gates of this view (#71 §4), one answer per entity, composed from `derive`'s
   * pure rules over the model the canvas is drawing. The canvas may not read the domain, so the
   * entity → layer lookup happens here and the canvas is handed four booleans, a colour, an order and
   * a name.
   *
   * `displayIncluded` is `true` because the Display's own subset is already applied by `states`: the
   * layer gate is the second of the two, and `layerAccessOf` intersects them.
   */
  const layerGates: LayerGates | null = useMemo(() => {
    if (view === null || entityLayerKey === null) return null
    const keyOf = (id: string): string => entityLayerKey.get(id) ?? UNLAYERED_LAYER_KEY
    const access = (id: string): LayerAccess => layerAccessOf(project, view, keyOf(id), { displayIncluded: true })
    const order = effectiveLayerOrder(project, view)
    return {
      drawn: (id) => access(id).drawn,
      pickable: (id) => access(id).pickable,
      modifiable: (id) => access(id).modifiable,
      // The colour that paints content is the one this view was given — `Colour in this view` — and
      // not the Project default, because the default is a swatch that names the row while the
      // Renovation Display's own palette (#70) is what paints the drawing. A view that says "draw
      // Structure in this colour" is a deliberate act, and it is the one that repaints.
      colorOf: (id) => viewLayerSettingOverride(view, keyOf(id))?.color ?? null,
      orderOf: (id) => order.indexOf(keyOf(id)),
      readOnlyLayerOf: (id) =>
        access(id).modifiable ? null : drawingLayerById(project, keyOf(id))?.name ?? RENOVATION_STRINGS.layerUnlayered,
      onRefusal: (name) => showHiddenToolNotice(RENOVATION_STRINGS.layerReadOnlyNotice(name)),
    }
  }, [project, view, entityLayerKey, showHiddenToolNotice])

  /**
   * This view's Plan View Range, answered per entity (#74 §3): the same classification the cycle
   * orders by and the inspector reads, computed once here because the canvas may not read the domain.
   *
   * An entity absent from the map is In range — the kinds with no Vertical Extent, a Room and an
   * Annotation, are absent by construction — so the drawing's own default and this answer agree.
   */
  const rangeGates: RangeGates | null = useMemo(() => {
    if (view === null || floorId === null) return null
    const classes = rangeClasses(
      effectiveModel(project, floorId, renovationOptionId),
      project.itemDesigns,
      view.planViewRange,
    )
    return { classOf: (id) => classes.get(id) ?? 'in' }
  }, [project, view, floorId, renovationOptionId])

  /**
   * What the elevation pane draws (#75 §4): the Section the view's line cuts, over the same effective
   * model the Plan is drawn from, so the two pictures of one Wall agree about where it is and how
   * tall it stands.
   */
  const elevationSceneValue = useMemo(
    () => (elevationView === null ? null : elevationScene(project, elevationView)),
    [project, elevationView],
  )

  /**
   * The heights a vertical drag in this pane may stop at (#75 §7), or null when there is no pane to
   * drag in. The three `Snaps ▾` rows filter the families; the candidate source itself already applies
   * the view's Design Option, Renovation Display, layer rules and `Snap to hidden content`, and leaves
   * each entity's own id on its candidate so the dragged entity cannot be its own target.
   */
  const elevationSnapCandidates = useMemo(
    () => (elevationView === null
      ? null
      : verticalSnapCandidates({
        project,
        view: elevationView,
        enabled: enabledVerticalSnapKinds(verticalSnapSettings),
      })),
    [project, elevationView, verticalSnapSettings],
  )

  /**
   * One finished vertical drag, as the one Intent that writes it (#75 §6, behaviour 11).
   *
   * The row's kind decides which of the three Intents the field belongs to; the field decides the
   * value's meaning. Nothing else is written alongside it — no second Intent for the plan, no patch
   * for the pane — because the plan, the elevation, the warnings and the inspector all read the same
   * canonical entity, so one transaction and one render moves all four together.
   */
  const commitVerticalExtent = useCallback((field: 'base' | 'height' | 'top' | 'bottom', value: number): void => {
    // The same three selections the pane is shown: a Wall and an Opening are selected in their own
    // slices, so reading only the Placed Item's would drop the commit for the two entities a vertical
    // drag most often moves.
    const id = selection ?? wallSelection ?? openingSelection ?? beamSelection ?? skirtingSelection
    const row = elevationSceneValue?.rows.find((entry) => entry.id === id) ?? null
    if (row === null) return
    if (row.kind === 'wall') send('wall.setVerticalExtent', { wallId: row.id, field, value })
    else if (row.kind === 'opening') send('opening.setVerticalExtent', { openingId: row.id, field, value })
    // A Beam owns its height like a Wall does, and its two ends are an Underside and a Top: the same
    // three handles, the same fields, the Intent that writes them (#77 §3, criterion 17).
    else if (row.kind === 'beam') send('beam.setVerticalExtent', { beamId: row.id, field, value })
    // A Skirting owns its height the same way, and `Bottom` is its base: dragging the lower handle
    // moves the strip and keeps its height, which is the rule the inspector's `Bottom` box follows too
    // (#78 §4).
    else if (row.kind === 'skirting') send('skirting.setVerticalExtent', { skirtingId: row.id, field, value })
    // A Run's `Bottom`/`Top` handles move it: the size never changes and `centrelineElevation` is what
    // is written, which is the rule the inspector follows too (#79 §5, behaviour 10). A Riser owns a
    // Bottom and a Height like a Skirting does.
    else if (row.kind === 'service')
      send('service.setVerticalExtent', {
        serviceId: row.id,
        // A body drag reports the edge it moved as `base`, which is a Placed Item's word for it. A
        // Service's own field is `bottom`: for a Riser that is the stored Bottom, and for a Run it is
        // a position field, which moves the pipe and keeps its section (#79 §5, behaviours 2 and 10).
        field: field === 'base' ? 'bottom' : field,
        value,
      })
    // A Placed Item has no height of its own and no bottom handle, so the only fields that can reach
    // this branch are `base` and `top` — `elevationHandleKinds` is what guarantees it — and the handler
    // reads a `top` back as the base the design's height lands under.
    else send('plan.setPlacementVerticalExtent', { placedItemId: row.id, field: field === 'base' ? 'base' : 'top', value })
  }, [selection, wallSelection, openingSelection, beamSelection, skirtingSelection, serviceSelection, elevationSceneValue, send])

  /**
   * The Elevation View's own layer answers (#71 §4): the view is a saved view like any Plan View, so
   * hiding Structure hides it in the Section too. Built the same way as `layerGates` above and for the
   * same reason — the Display's own subset is already applied by `elevationScene`, so the layer gate is
   * the second of the two — but never reused from it: the two views hold independent settings, and
   * sharing them would make one view's switches answer for the other's.
   */
  const elevationLayerGates: LayerGates | null = useMemo(() => {
    if (elevationView === null || entityLayerKey === null) return null
    const keyOf = (id: string): string => entityLayerKey.get(id) ?? UNLAYERED_LAYER_KEY
    const access = (id: string): LayerAccess => layerAccessOf(project, elevationView, keyOf(id), { displayIncluded: true })
    const order = effectiveLayerOrder(project, elevationView)
    return {
      drawn: (id) => access(id).drawn,
      pickable: (id) => access(id).pickable,
      modifiable: (id) => access(id).modifiable,
      colorOf: (id) => viewLayerSettingOverride(elevationView, keyOf(id))?.color ?? null,
      orderOf: (id) => order.indexOf(keyOf(id)),
      readOnlyLayerOf: (id) =>
        access(id).modifiable ? null : drawingLayerById(project, keyOf(id))?.name ?? RENOVATION_STRINGS.layerUnlayered,
      onRefusal: (name) => showHiddenToolNotice(RENOVATION_STRINGS.layerReadOnlyNotice(name)),
    }
  }, [project, elevationView, entityLayerKey, showHiddenToolNotice])

  /**
   * The drawing at unit scale: the pane's own viewport matrix is what turns millimetres into pixels,
   * so the display list is the same bytes however the pane is zoomed. `sizing` is the one thing that
   * has to follow the zoom, because a line that stays a hairline and a label that stays readable are
   * both measured in screen pixels.
   */
  const elevationDrawing = useMemo(() => {
    if (elevationSceneValue === null) return null
    const zoom = elevationViewport?.zoom ?? 1
    return {
      list: drawElevationView(elevationSceneValue, { sizing: { kind: 'screen', pxPerMm: zoom }, layers: elevationLayerGates }),
      sizing: { kind: 'screen', pxPerMm: zoom } as const,
    }
  }, [elevationSceneValue, elevationLayerGates, elevationViewport?.zoom])

  // ---- The shared-height preview panel and the dashed outlines of #76 §1 and §4 ----

  /** The one Intent the panel would commit; stable so the panel's table is not rebuilt per render. */
  const sharedDesignBuildIntent = useCallback((heightMm: number): Intent =>
    services.intent.build('design.setHeight', {
      itemDesignId: selectedDesign?.id ?? '',
      heightMm,
    }), [services, selectedDesign?.id])

  /** `Apply`: one labelled transaction, then the panel and every dashed outline are gone. */
  const applySharedDesign = (heightMm: number): void => {
    if (selectedDesign === null) return
    sendLabelled(
      'design.setHeight',
      { itemDesignId: selectedDesign.id, heightMm },
      STRINGS.designHeightTransaction(
        selectedDesign.name,
        extentFormat(designHeight(selectedDesign)),
        extentFormat(heightMm),
      ),
    )
    setSharedDesignOpen(false)
    setHeightPreview(null)
  }

  /** `Cancel — change nothing`, and Esc: nothing was ever written. */
  const cancelSharedDesign = (): void => {
    setSharedDesignOpen(false)
    setHeightPreview(null)
  }

  // The panel edits the design that was selected when it opened; a new selection or Floor ends it,
  // exactly as a proposal is discarded rather than kept out of sight (#58 criterion 9's rule).
  useEffect(() => {
    setSharedDesignOpen(false)
    setHeightPreview(null)
  }, [selection, floorId, setHeightPreview])

  /**
   * Which dashed Clearance Envelopes show (#76 §4): the selected Placed Item's own, and every
   * envelope an open warning names — the intrusion's owner is the warning's second subject.
   */
  const envelopeDisplayIds = useMemo(() => {
    const ids = new Set<string>()
    if (selectedPlacement !== null &&
      (project.itemDesigns.find((design) => design.id === selectedPlacement.itemDesignId)?.clearanceEnvelope ?? null) !== null) {
      ids.add(selectedPlacement.id)
    }
    for (const warning of floorWarnings) {
      if (warning.type !== 'clearance_envelope_intrusion' || warning.status === 'acknowledged') continue
      const owner = warning.subjects[1]
      if (owner !== undefined && owner.type === 'placedItem') ids.add(owner.id)
    }
    return ids
  }, [project, selectedPlacement, floorWarnings])

  const planPreviewOutlines = useMemo(
    () => heightPreviewOutlines(derivedFloor, heightPreview?.itemDesignId ?? null),
    [derivedFloor, heightPreview],
  )
  const planClearanceOutlines = useMemo(
    () => (floorId === null ? [] : envelopePlanOutlines(project, floorId, renovationOptionId, envelopeDisplayIds)),
    [project, floorId, renovationOptionId, envelopeDisplayIds],
  )
  const elevationPreviewBands = useMemo(() => (elevationView === null || elevationSceneValue === null || heightPreview === null
    ? []
    : elevationHeightBands(
      elevationSceneValue,
      new Set(effectiveModel(project, elevationView.floorId, viewDesignOptionId(elevationView)).standingPlacedItems
        .filter((placed) => placed.itemDesignId === heightPreview.itemDesignId)
        .map((placed) => placed.id)),
      heightPreview.heightMm,
    )), [elevationView, elevationSceneValue, heightPreview, project])
  const elevationClearanceBands = useMemo(() => (elevationView === null
    ? []
    : elevationEnvelopeBands(
      project,
      elevationFrameOf(elevationView),
      elevationView.floorId,
      viewDesignOptionId(elevationView),
      envelopeDisplayIds,
    )), [project, elevationView, envelopeDisplayIds])

  /**
   * What the Range gauge has room for (#74 §4): the Floor Datum, this Floor's own limits, every
   * entity's Vertical Extent and the Range itself, plus 5%. Measured over the same effective model the
   * classes are counted over, so the gauge and the drawing never disagree about how tall the Floor is.
   */
  const rangeScale: RangeGaugeScale | null = useMemo(() => {
    if (view === null || floor === null || floorId === null) return null
    return rangeGaugeScale(
      floor,
      effectiveModel(project, floorId, renovationOptionId),
      project.itemDesigns,
      view.planViewRange,
    )
  }, [project, view, floor, floorId, renovationOptionId])

  /**
   * Whether one entity's geometry may be snapped to in this view (#71 criterion 12): hidden or
   * non-selectable content is not a target, and `Snap to hidden content` is the one switch that puts
   * it back. Picking stays impossible either way — that answer is `layerAccessOf`'s, above.
   */
  const snapLayerAllowed = useMemo(() => {
    if (view === null || entityLayerKey === null) return undefined
    return (ownerId: string): boolean =>
      snapCandidateAllowed(project, view, entityLayerKey.get(ownerId) ?? UNLAYERED_LAYER_KEY)
  }, [project, view, entityLayerKey])

  /** The entity the inspector is showing, whichever picker named it (#70 §5, #71 §5). */
  const inspectedEntityId = wallSelection ?? openingSelection ?? roomSelection ?? beamSelection ?? skirtingSelection ?? serviceSelection ?? selection

  /**
   * The inspector's `Layer` row (#71 §5): every layer in Project order, then `Unlayered`, with this
   * entity's own layer current.
   *
   * The row is disabled when the entity's layer is read-only in this view — the same promise that
   * takes the handles off the canvas, read from the layer's own switch rather than from the Display's
   * edit rules, because `Editable` is a statement about this layer and not about the Display.
   */
  const inspectorLayer: RenovationInspectorLayer | null = useMemo(() => {
    if (view === null || inspectedEntityId === null) return null
    const key = entityLayerKey?.get(inspectedEntityId) ?? UNLAYERED_LAYER_KEY
    return {
      current: key === UNLAYERED_LAYER_KEY ? null : key,
      options: [
        ...drawingLayersOf(project).map((each) => ({ id: each.id as string | null, name: each.name })),
        { id: null, name: RENOVATION_STRINGS.layerUnlayered },
      ],
      readOnlyLayer: effectiveLayerSetting(project, view, key).editable
        ? null
        : drawingLayerById(project, key)?.name ?? RENOVATION_STRINGS.layerUnlayered,
    }
  }, [project, view, entityLayerKey, inspectedEntityId])

  /** Whether the inspected entity stands on a read-only layer: its fields are shown and disabled (#71 criterion 11). */
  const inspectedReadOnly = (inspectorLayer?.readOnlyLayer ?? null) !== null

  /**
   * One Edit Transaction: file the inspected entity under another layer (`null` is `Unlayered`).
   *
   * It changes presentation only. An Existing Model entity keeps its renovation ownership — the
   * record is still the survey's, whichever layer it is drawn on — so this is never a baseline
   * correction and never opens a protected-edit dialog (#71 §5).
   */
  const moveInspectedEntityToLayer = (layerId: string | null): void => {
    if (inspectedEntityId === null) return
    const name = layerId === null ? RENOVATION_STRINGS.layerUnlayered : drawingLayerById(project, layerId)?.name ?? layerId
    sendLabelled('entity.setLayer', { entityId: inspectedEntityId, layerId }, RENOVATION_STRINGS.entitySetLayerLabel(name))
  }

  /**
   * The strip's suffix for a warning whose subject this view does not draw (#71 §7, criterion 9).
   *
   * The row stays because the warning is a fact about the model, not about this view's drawing; the
   * words say why the thing it warns about is nowhere on screen. `Locate` is untouched — it still
   * selects the subject, and it never changes a layer's visibility to make a warning visible.
   */
  const warningLayerSuffix = useMemo(() => {
    if (view === null || entityLayerKey === null) return undefined
    return (warning: Warning): string => {
      const hidden = warning.subjects
        .map((subject) => entityLayerKey.get(subject.id) ?? UNLAYERED_LAYER_KEY)
        .find((key) => !effectiveLayerSetting(project, view, key).visible)
      if (hidden === undefined) return ''
      // The sentence above it ends in a full stop, and the suffix the issue writes begins with a
      // middot — without a space between them the strip reads `…is outside.· Furniture hidden…`.
      return ` ${RENOVATION_STRINGS.warningHiddenSuffix(
        drawingLayerById(project, hidden)?.name ?? RENOVATION_STRINGS.layerUnlayered,
      )}`
    }
  }, [project, view, entityLayerKey])

  // ---- the inspector's renovation block (#70 §5)
  /**
   * What the inspector prints about the selection. The lookup covers the open Option's own work as
   * well as the Existing Model, because a Proposed Wall answers a click exactly like a baseline one
   * and the per-kind inspectors only know the Existing Model. `Replaces` and `Successor` come from
   * the same predecessor references the Replace Intent wrote (#69 §5), so the links are the model's
   * own history rather than a guess from geometry.
   */
  const renovationTarget = useMemo((): RenovationInspectorTarget | null => {
    const id = wallSelection ?? openingSelection ?? roomSelection ?? beamSelection ?? skirtingSelection ?? serviceSelection ?? selection
    if (id === null || renovationStates === null) return null
    const state = renovationStates.get(id)
    if (state === undefined) return null
    const model = project.existingModel
    const option = designOptionsOf(project).find((each) => each.id === renovationOptionId) ?? null
    const proposed = option?.proposed ?? null
    const describe = (
      entityId: string,
    ): { ref: string; kind: string; predecessors: readonly string[] } | null => {
      const wall = [...model.walls, ...(proposed?.walls ?? [])].find((each) => each.id === entityId)
      if (wall !== undefined) return { ref: wall.ref, kind: RENOVATION_STRINGS.kindWall, predecessors: wall.predecessorIds ?? [] }
      const opening = [...model.openings, ...(proposed?.openings ?? [])].find((each) => each.id === entityId)
      if (opening !== undefined)
        return { ref: opening.label, kind: RENOVATION_STRINGS.kindOpening, predecessors: opening.predecessorIds ?? [] }
      const room = [...model.rooms, ...(proposed?.rooms ?? [])].find((each) => each.id === entityId)
      if (room !== undefined) return { ref: room.name, kind: RENOVATION_STRINGS.kindRoom, predecessors: room.predecessorIds ?? [] }
      const beam = beamsOf(model).find((each) => each.id === entityId)
      if (beam !== undefined)
        return { ref: beam.label ?? STRINGS.beamSectionTitle, kind: RENOVATION_STRINGS.kindBeam, predecessors: beam.predecessorIds ?? [] }
      // A Skirting is named by its own label and by nothing else; its host Wall is a separate row of
      // the dependency review, not a name this one borrows (#78 §5).
      const skirting = [...skirtingOf(model), ...(proposed === null ? [] : skirtingOf(proposed))].find((each) => each.id === entityId)
      if (skirting !== undefined)
        return { ref: skirtingLabel(skirting), kind: RENOVATION_STRINGS.kindSkirting, predecessors: skirting.predecessorIds ?? [] }
      const placed = [...model.placedItems, ...(proposed?.placedItems ?? [])].find((each) => each.id === entityId)
      if (placed !== undefined) {
        const design = project.itemDesigns.find((each) => each.id === placed.itemDesignId)
        return {
          ref: design?.name ?? entityId,
          kind: RENOVATION_STRINGS.kindPlacedItem,
          predecessors: placed.predecessorIds ?? [],
        }
      }
      return null
    }
    const self = describe(id)
    if (self === null) return null
    // The shortest Display that draws an entity: the one worth switching to when the current one
    // does not draw it at all.
    const displayOf = (entityId: string): RenovationDisplay => {
      const each = renovationStates.get(entityId)
      return each === 'demolition' ? 'demolition' : each === 'proposed' ? 'proposed' : 'existing'
    }
    const link = (entityId: string): RenovationInspectorLink | null => {
      const each = describe(entityId)
      if (each === null) return null
      const display = displayOf(entityId)
      return { id: entityId, ref: each.ref, display, drawn: DISPLAY_STATES[renovationDisplayNow].includes(renovationStates.get(entityId) ?? 'existing') }
    }
    const successors = [
      ...(proposed?.walls ?? []),
      ...(proposed?.openings ?? []),
      ...(proposed?.rooms ?? []),
      ...(proposed?.placedItems ?? []),
    ]
      .filter((each) => (each.predecessorIds ?? []).includes(id))
      .map((each) => link(each.id))
      .filter((each): each is RenovationInspectorLink => each !== null)
    return {
      id,
      ref: self.ref,
      kind: self.kind,
      state,
      owner:
        state === 'proposed'
          ? option?.name ?? RENOVATION_STRINGS.noDesignOptionShort
          : RENOVATION_STRINGS.ownerExistingModel,
      replaces: self.predecessors.map(link).filter((each): each is RenovationInspectorLink => each !== null),
      successors,
    }
  }, [wallSelection, openingSelection, roomSelection, beamSelection, skirtingSelection, serviceSelection, selection, renovationStates, renovationOptionId, project, view])

  const renovationSubject = wallSelection ?? openingSelection ?? roomSelection ?? beamSelection ?? skirtingSelection ?? serviceSelection ?? selection
  /**
   * §7c: whether the selection is a baseline record being looked at in the Existing display while the
   * Project carries a Design Option — the one case its handles, its grip and its fields stay shut. The
   * Project's own count is the test because it is the test the edit layer makes: with no Option there
   * is nothing sharing the record, and an Existing edit commits as it always did (criterion 24).
   */
  const baselineLocked = baselineEditLocked({
    display: renovationDisplayNow,
    hasOptions: designOptionsOf(project).length > 0,
    state: renovationStates?.get(renovationSubject ?? '') ?? 'existing',
    unlockedId: correctionUnlocked,
    entityId: renovationSubject ?? '',
  })
  /**
   * §7c: what the inspector's shut fields say. The sentence comes from the renovation copy table,
   * which only this branch reaches — the fields read the words off the context, so a flag-off build
   * never pulls that table in to explain a field it always lets people type in.
   */
  const fieldsLock: FieldsLock = baselineLocked
    ? { locked: true, notice: RENOVATION_STRINGS.correctLocked }
    : inspectedReadOnly
      ? { locked: true, notice: RENOVATION_STRINGS.layerReadOnlyNotice(inspectorLayer?.readOnlyLayer ?? '') }
      : FIELDS_UNLOCKED

  const runRenovationAction = (action: RenovationInspectorAction): void => {
    const id = wallSelection ?? openingSelection ?? roomSelection ?? beamSelection ?? skirtingSelection ?? serviceSelection ?? selection
    if (id === null) return
    if (action === 'copy') {
      copyToClipboard(id)
      return
    }
    if (action === 'move') {
      // The move itself is the canvas's own drag; the button hands the canvas the focus so the
      // selected entity is the thing the next drag takes hold of.
      setTool('select')
      hostRef.current?.focus()
      return
    }
    if (action === 'demolish') {
      markRenovationDemolition()
      return
    }
    if (action === 'correct') {
      // §7c: the press is the unlock. This entity gets its handles, its grip and its fields back, and
      // the edit made with them is the one that asks what it does to every Design Option. It needs no
      // Option of its own to be pressed against — the record it opens is the shared one.
      unlockCorrection(id)
      return
    }
    if (renovationOptionId === null) return
    if (action === 'restore') {
      // §7d: taking a demolition record out of one Option can bring the Option's own successors down
      // with it, so the press asks before anything is written. The transaction keeps the label the
      // handler gives it — nothing to do with a Display change, which is what this used to claim.
      openRestoreDialog(id, renovationOptionId)
      return
    }
    if (action === 'replace') {
      // §7e: the inspector's `Replace…` is §7a's Replace with the geometry left alone — one demolition
      // record and one successor standing exactly where the baseline record stood, which the person
      // then edits. `edit: {}` is that: every field copied (#69 §7).
      send('renovation.replace', { entityId: id, edit: {}, target: { designOptionId: renovationOptionId } })
      pendingReplace.current = { predecessorId: id, optionId: renovationOptionId }
      return
    }
    if (action === 'delete') {
      // A Design Option's own work has no demolition to keep: `renovation.demolish` deletes the
      // record and the things that hung off it in one transaction (#69 §7).
      send('renovation.demolish', { entityId: id, target: { designOptionId: renovationOptionId } })
    }
  }

  /**
   * A `Replaces` / `Successor` link: select the entity, and switch Display only when the current one
   * does not draw it — which makes the switch navigation plus one undoable Display change, not a
   * silent repaint.
   */
  const selectRenovationEntity = (id: string, display: RenovationDisplay): void => {
    const state = renovationStates?.get(id)
    if (view !== null && state !== undefined && !DISPLAY_STATES[renovationDisplayNow].includes(state)) {
      sendLabelled(
        'view.setRenovationDisplay',
        { viewId: view.id, renovationDisplay: display },
        RENOVATION_STRINGS.setRenovationDisplay(displayLabel(display)),
      )
    }
    const model = project.existingModel
    const proposed = designOptionsOf(project).find((each) => each.id === renovationOptionId)?.proposed ?? null
    if ([...model.walls, ...(proposed?.walls ?? [])].some((each) => each.id === id)) selectWall(id)
    else if ([...model.openings, ...(proposed?.openings ?? [])].some((each) => each.id === id)) selectOpening(id)
    else if ([...model.rooms, ...(proposed?.rooms ?? [])].some((each) => each.id === id)) selectRoom(id)
    else select(id)
  }

  /**
   * The view lines on the Plan (#75 §2, §3). The marker is drawn on the screen and never written to
   * the display list, which is what keeps it off an exported Plan drawing: the exporter builds its own
   * list and never asks this file for an overlay.
   *
   * Every width is divided by the zoom, because the group it sits in is scaled by the same factor —
   * a rule that is a hairline at `Fit` has to stay one at 400%.
   */
  const [depthDragId, setDepthDragId] = useState<string | null>(null)
  /** The depth a far-edge drag is showing mid-gesture; the document still holds the old one. */
  const [previewDepth, setPreviewDepth] = useState<{ viewId: string; depth: number } | null>(null)
  /** The line an endpoint drag is showing mid-gesture, for the same reason. */
  const [previewLine, setPreviewLine] = useState<{ viewId: string; line: ElevationView['line'] } | null>(null)

  /**
   * The canvas's own box, measured as the layout changes.
   *
   * Two things need it and nothing else does: a label that would otherwise slide off the edge of the
   * screen has to be pulled back inside it, and a drag whose pointer reaches the edge has to pan the
   * plan under the hand. Both read it in Floor millimetres through the viewport, so the answer is the
   * same at `Fit` and at 400%.
   */
  const [canvasSize, setCanvasSize] = useState<{ width: number; height: number }>({ width: 0, height: 0 })
  useLayoutEffect(() => {
    const el = hostRef.current
    if (el === null) return
    const measure = (): void => {
      const rect = el.getBoundingClientRect()
      setCanvasSize({ width: rect.width, height: rect.height })
    }
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(el)
    return () => observer.disconnect()
  }, [])

  /** A point pulled inside the visible canvas, so a name never disappears off the edge (#75 §3). */
  const clampToCanvas = (at: Pt): Pt =>
    viewport === undefined
      ? at
      : clampPointToCanvas(at, viewport, canvasSize.width, canvasSize.height, 48)

  /** How close to the edge a drag has to come before the plan starts moving under the pointer. */
  const AUTO_PAN_EDGE_PX = 28

  /**
   * Pan the plan when a marker drag's pointer reaches the canvas edge (#75 §3).
   *
   * The step is proportional to how far past the threshold the pointer is, so easing up to the edge
   * nudges and pushing hard across it runs. It writes the store directly, because the gesture reads
   * the viewport back on the next move and a render's copy would be a frame behind.
   */
  const autoPanToward = (clientX: number, clientY: number): void => {
    const el = hostRef.current
    const key = viewKey
    const current = key === null ? undefined : workspaceStore.getState().viewports[key]
    if (el === null || key === null || current === undefined) return
    const rect = el.getBoundingClientRect()
    const near = AUTO_PAN_EDGE_PX
    const step = (over: number): number => Math.max(-near, Math.min(near, over))
    const dx = clientX < rect.left + near
      ? step(near - (clientX - rect.left))
      : clientX > rect.right - near
        ? -step(near - (rect.right - clientX))
        : 0
    const dy = clientY < rect.top + near
      ? step(near - (clientY - rect.top))
      : clientY > rect.bottom - near
        ? -step(near - (rect.bottom - clientY))
        : 0
    if (dx === 0 && dy === 0) return
    const next = { ...current, panX: current.panX + dx, panY: current.panY + dy }
    setViewport(next)
  }

  /** A client point in Floor millimetres, through the canvas's own matrix — the one truth about zoom. */
  const floorPointAt = (clientX: number, clientY: number): Pt | null => {
    const svg = svgRef.current
    const ctm = svg?.getScreenCTM() ?? null
    // No matrix, or no platform that offers one, and there is no honest answer to give: a gesture
    // that cannot say where its pointer sits on the Floor writes nothing rather than guesses.
    if (svg === null || ctm === null || typeof DOMPoint === 'undefined') return null
    const point = new DOMPoint(clientX, clientY).matrixTransform(ctm.inverse())
    return { x: point.x, y: point.y }
  }

  /** The three window listeners one marker gesture needs, taken off again on release or cancel. */
  const onMarkerMove = (
    move: (event: PointerEvent) => void,
    finish: (event: PointerEvent) => void,
  ): (() => void) => {
    const cancel = (event: PointerEvent): void => finish(event)
    window.addEventListener('pointermove', move)
    window.addEventListener('pointerup', finish)
    window.addEventListener('pointercancel', cancel)
    return () => {
      window.removeEventListener('pointermove', move)
      window.removeEventListener('pointerup', finish)
      window.removeEventListener('pointercancel', cancel)
    }
  }

  /**
   * One gesture on the far edge, one Intent (#20 §7): the handle follows the pointer for the length of
   * the drag and the depth is written once, on release. The side never moves — pulling the far edge
   * through the line makes the depth small and then large again on the same side, which is what the
   * number box would say too.
   */
  const beginDepthDrag = (viewId: string, event: ReactPointerEvent<SVGElement>): void => {
    event.stopPropagation()
    const entry = elevationViews.find((each) => each.id === viewId)
    if (entry === undefined) return
    setDepthDragId(viewId)
    const at = (point: { clientX: number; clientY: number }): number | null => {
      const mm = floorPointAt(point.clientX, point.clientY)
      return mm === null ? null : depthDrag({ start: entry.line.start, end: entry.line.end, side: entry.side }, mm)
    }
    const move = (moveEvent: PointerEvent): void => {
      autoPanToward(moveEvent.clientX, moveEvent.clientY)
      const next = at(moveEvent)
      if (next !== null) setPreviewDepth({ viewId, depth: next })
    }
    const finish = (upEvent: PointerEvent): void => {
      off()
      setDepthDragId(null)
      setPreviewDepth(null)
      const next = at(upEvent)
      if (next === null || Math.abs(next - entry.depth) < 0.5) return
      send('elevationView.edit', { viewId, depth: Math.round(next) })
    }
    const off = onMarkerMove(move, finish)
  }

  /**
   * One gesture on an endpoint, one Intent (#75 §3): the line follows the pointer and the whole line is
   * written on release — never half of it, which is what a field-by-field write would do. A line whose
   * ends have met is refused here exactly as the number boxes refuse it, so a drag cannot put the
   * document into a state the card would then reject.
   */
  const beginEndpointDrag = (
    viewId: string,
    corner: 'start' | 'end',
    event: ReactPointerEvent<SVGElement>,
  ): void => {
    event.stopPropagation()
    const entry = elevationViews.find((each) => each.id === viewId)
    if (entry === undefined) return
    const original = entry.line
    setDepthDragId(`${viewId}:${corner}`)
    const at = (point: { clientX: number; clientY: number }): ElevationView['line'] | null => {
      const mm = floorPointAt(point.clientX, point.clientY)
      if (mm === null) return null
      const next: ElevationView['line'] = {
        start: corner === 'start' ? { x: mm.x, y: mm.y } : original.start,
        end: corner === 'end' ? { x: mm.x, y: mm.y } : original.end,
      }
      return elevationLineProblem(next) === null ? next : null
    }
    const move = (moveEvent: PointerEvent): void => {
      autoPanToward(moveEvent.clientX, moveEvent.clientY)
      const next = at(moveEvent)
      if (next !== null) setPreviewLine({ viewId, line: next })
    }
    const finish = (upEvent: PointerEvent): void => {
      off()
      setDepthDragId(null)
      setPreviewLine(null)
      const next = at(upEvent)
      if (next === null) return
      const same = next.start.x === original.start.x && next.start.y === original.start.y
        && next.end.x === original.end.x && next.end.y === original.end.y
      if (same) return
      send('elevationView.edit', { viewId, line: {
        start: { x: Math.round(next.start.x), y: Math.round(next.start.y) },
        end: { x: Math.round(next.end.x), y: Math.round(next.end.y) },
      } })
    }
    const off = onMarkerMove(move, finish)
  }

  const planElevationMarkers: ReactNode =
    elevationViews.length === 0 || viewport === undefined ? undefined : (
      <g data-testid="elevation-markers" style={{ pointerEvents: 'none' }}>
        {/* The marker is a note drawn over the Plan View, not a lid on it: the shaded prism, the view
            line, the arrow and the name take no pointer at all, so a click on the Wall or Skirting
            they happen to cover belongs to that Wall and Skirting. Only the handles a person grabs
            answer the pointer (#75 §3, #78). */}
        {elevationViews.map((entry) => {
          const open = entry.id === elevationView?.id
          const depth = previewDepth?.viewId === entry.id ? previewDepth.depth : entry.depth
          const line = previewLine?.viewId === entry.id ? previewLine.line : entry.line
          const prism = elevationPrismPoints(line.start, line.end, entry.side, depth)
          const label = clampToCanvas(elevationLabelAt(line.start, line.end, entry.side, depth))
          const handle = farEdgeHandle(line.start, line.end, entry.side, depth)
          const hairline = 1.5 / viewport.zoom
          const endpoint = 4 / viewport.zoom
          return (
            <g key={entry.id} data-testid={`elevation-marker-${entry.id}`} data-open={open ? 'true' : 'false'}>
              {open && prism.length === 4 && (
                <polygon
                  data-testid={`elevation-prism-${entry.id}`}
                  points={prism.map((point) => `${point.x},${point.y}`).join(' ')}
                  fill="var(--bb-accent)"
                  fillOpacity={0.1}
                  stroke="var(--bb-accent)"
                  strokeOpacity={0.45}
                  strokeWidth={hairline}
                  strokeDasharray={`${6 / viewport.zoom} ${4 / viewport.zoom}`}
                />
              )}
              <line
                data-testid={`elevation-line-${entry.id}`}
                x1={line.start.x}
                y1={line.start.y}
                x2={line.end.x}
                y2={line.end.y}
                stroke="var(--bb-accent)"
                strokeWidth={open ? hairline * 1.6 : hairline}
              />
              <path
                data-testid={`elevation-arrow-${entry.id}`}
                d={elevationArrowPath(line.start, line.end, entry.side, depth, depth * 0.45)}
                fill="none"
                stroke="var(--bb-accent)"
                strokeWidth={hairline}
              />
              <text
                data-testid={`elevation-marker-label-${entry.id}`}
                x={label.x}
                y={label.y}
                fontSize={12 / viewport.zoom}
                textAnchor="middle"
                dominantBaseline="middle"
                fill="var(--bb-accent)"
              >
                {entry.name}
              </text>
              {(['start', 'end'] as const).map((corner) => (
                <rect
                  key={corner}
                  data-testid={`elevation-endpoint-${corner}-${entry.id}`}
                  x={line[corner].x - endpoint}
                  y={line[corner].y - endpoint}
                  width={endpoint * 2}
                  height={endpoint * 2}
                  fill="var(--bb-accent)"
                  stroke="var(--bb-bg-app)"
                  strokeWidth={hairline}
                  style={{ cursor: depthDragId === `${entry.id}:${corner}` ? 'grabbing' : 'grab', pointerEvents: 'auto' }}
                  onPointerDown={(event) => beginEndpointDrag(entry.id, corner, event)}
                />
              ))}
              {open && handle !== null && (
                <circle
                  data-testid={`elevation-depth-handle-${entry.id}`}
                  cx={handle.x}
                  cy={handle.y}
                  r={4 / viewport.zoom}
                  fill="var(--bb-bg-app)"
                  stroke="var(--bb-accent)"
                  strokeWidth={hairline}
                  style={{ cursor: depthDragId === entry.id ? 'grabbing' : 'grab', pointerEvents: 'auto' }}
                  onPointerDown={(event) => beginDepthDrag(entry.id, event)}
                />
              )}
            </g>
          )
        })}
      </g>
    )

  /**
   * The `Elevation View` tool's own bar and ghost (#75 §3): three clicks — start, end, then a side and
   * a depth — and one Intent. It is the fourth member of the `htmlOverlay` chain because it owns the
   * pointer exactly as the Wall and Room drafts do, and for the same reason the canvas cannot see the
   * moves underneath it.
   */
  const elevationDraftOverlay: ReactNode =
    tool === 'elevation' && floorId !== null && floorWalls !== null && viewport !== null && viewport !== undefined ? (
      <ElevationDraftOverlay
        viewport={viewport}
        draft={elevationDraft ?? emptyElevationDraft()}
        onDraft={setElevationDraft}
        snapAt={(at, from) => {
          const snap = resolveSnap(
            snapCandidates({
              geometry: roomSnapGeometry,
              walls: [...floorWalls.snapSources, ...skirtingSnapSourcesValue],
              cursor: at,
              from,
              gridSpacingMm: snapSettings.gridSpacingMm,
              angleIncrementDeg: snapSettings.angle.incrementDeg,
              enabled: snapKinds,
              allowed: snapLayerAllowed,
            }),
            at,
            1 / viewport.zoom,
            snapKinds,
          )
          return snap === null ? at : snap.point
        }}
        onCancel={() => setElevationDraft(null)}
        onFinish={(result: ElevationDraftResult) => {
          if (floorId === null) return
          // One view, one Intent, one undo step (#20 §7): the line, the side and the depth arrive
          // together, and the handler names a blank one `Elevation N`.
          send('elevationView.create', {
            floorId,
            fromViewId: view?.id,
            line: { start: result.start, end: result.end },
            side: result.side,
            depth: Math.round(result.depth),
          })
          setElevationDraft(null)
          setTool('select')
        }}
        unit={project.preferences.displayUnit}
        precision={project.preferences.displayPrecision}
      />
    ) : undefined

  /**
   * The `Beam` tool (#77 §3): two clicks on the reference line and the three numbers a person can
   * answer for from below. The same plan snap set the Wall and Elevation tools aim with, so a Beam
   * clicked against a Wall face lands on it.
   */
  const beamDraftOverlay: ReactNode =
    tool === 'beam' && floorId !== null && floorWalls !== null && viewport !== null && viewport !== undefined ? (
      <BeamDraftOverlay
        viewport={viewport}
        draft={beamDraft ?? emptyBeamDraft(DEFAULT_BEAM_WIDTH_MM, DEFAULT_BEAM_DEPTH_MM)}
        onDraft={setBeamDraft}
        snapAt={(at, from) => {
          const snap = resolveSnap(
            snapCandidates({
              geometry: roomSnapGeometry,
              walls: [...floorWalls.snapSources, ...skirtingSnapSourcesValue],
              cursor: at,
              from,
              gridSpacingMm: snapSettings.gridSpacingMm,
              angleIncrementDeg: snapSettings.angle.incrementDeg,
              enabled: snapKinds,
              allowed: snapLayerAllowed,
            }),
            at,
            1 / viewport.zoom,
            snapKinds,
          )
          return snap === null ? at : snap.point
        }}
        onCancel={() => {
          setBeamDraft(null)
          setTool('select')
        }}
        onFinish={(result) => {
          if (floorId === null) return
          // One Beam, one Intent, one undo step (#22): the label is the next free `Beam B-n`, which
          // is the name the tables, the warnings and the inspector will all read back. The view the
          // tool was used in travels with it, so a Beam drawn in a Design Option's Plan View is
          // Proposed work in that Option and a Beam drawn with no Option open documents the survey
          // (criterion 18) — the same container rule every creation follows (#69 §7, #71 §2).
          send('beam.create', {
            floorId,
            line: { start: result.start, end: result.end },
            justification: result.justification,
            width: result.width,
            underside: result.underside,
            height: result.height,
            label: nextBeamLabel(project),
            target: { designOptionId: renovationOptionId, viewId: view?.id ?? null },
          })
          setBeamDraft(null)
          setTool('select')
        }}
        unit={project.preferences.displayUnit}
        precision={project.preferences.displayPrecision}
      />
    ) : undefined

  /**
   * The `Skirting` tool (#78 §3): hover a Wall face to name it, click to skirt the whole face. The
   * three numbers ride on the bar and default to 100 and 15, both captioned `measure yours` — the
   * tool never claims a height somebody else measured.
   */
  const skirtingToolLayer: ReactNode =
    tool === 'skirting' && floorId !== null && viewport !== null && viewport !== undefined ? (
      <SkirtingToolLayer
        viewport={viewport}
        targets={skirtingFaceTargets(drawingProject, floorId, renovationOptionId)}
        draft={skirtingDraft ?? emptySkirtingDraft()}
        onDraft={setSkirtingDraft}
        onCancel={() => {
          setSkirtingDraft(null)
          setTool('select')
        }}
        onCreate={(target, numbers) => {
          if (floorId === null) return
          // One Skirting, one Intent, one undo step (#22). The range is the whole tidied face, so a
          // corner stops the strip where the Wall does; the label is the next free `Skirting SK-n`;
          // and the view the tool was used in travels with it, so a strip drawn in a Design Option's
          // Plan View is Proposed work in that Option and one drawn with no Option open documents the
          // survey (#78 §5, #69 §7).
          send('skirting.create', {
            floorId,
            hostWallId: target.wallId,
            side: target.side,
            start: target.start,
            end: target.end,
            bottom: numbers.bottom,
            height: numbers.height,
            thickness: numbers.thickness,
            label: nextSkirtingLabel(project),
            target: { designOptionId: renovationOptionId, viewId: view?.id ?? null },
          })
          setSkirtingDraft(null)
          setTool('select')
        }}
        unit={project.preferences.displayUnit}
        precision={project.preferences.displayPrecision}
      />
    ) : undefined

  /**
   * The `Service` tool's layer (#79 §6). A Riser is one click and is written by that click; a Run
   * waits for its second end, and the anchor lives in the workspace's own state so Esc between the
   * two clicks puts the tool down without sending anything.
   */
  const serviceToolLayer = tool === 'service' && floorId !== null && viewport !== null && viewport !== undefined ? (
    <ServiceToolLayer
      viewport={viewport}
      draft={serviceDraft ?? emptyServiceDraft()}
      onDraft={setServiceDraft}
      onCancel={() => {
        setServiceDraft(null)
        setServiceAnchor(null)
        setTool('select')
      }}
      anchor={serviceAnchor}
      onAnchor={setServiceAnchor}
      unit={project.preferences.displayUnit}
      precision={project.preferences.displayPrecision}
      onClick={(at) => {
        const numbers = serviceDraft ?? emptyServiceDraft()
        const target = { designOptionId: renovationOptionId, viewId: view?.id ?? null }
        if (numbers.shape === 'riser') {
          send('service.create', {
            floorId,
            shape: 'riser',
            kind: numbers.kind,
            point: at,
            outsideDiameter: numbers.outsideDiameter,
            bottomElevation: numbers.bottomElevation,
            height: numbers.riserHeight,
            target,
          })
          setServiceAnchor(null)
          setTool('select')
          return
        }
        if (serviceAnchor === null) {
          setServiceAnchor(at)
          return
        }
        send('service.create', {
          floorId,
          shape: 'run',
          kind: numbers.kind,
          line: { start: serviceAnchor, end: at },
          section: numbers.section,
          ...(numbers.section === 'round'
            ? { outsideDiameter: numbers.outsideDiameter }
            : { width: numbers.width, depth: numbers.depth }),
          centrelineElevation: numbers.centrelineElevation,
          target,
        })
        setServiceAnchor(null)
        setTool('select')
      }}
    />
  ) : undefined

  return (
    <>
      <WorkspaceShell
        railOpen={railOpen}
        canvasHostRef={hostRef}
        header={
          <>
            <button
              type="button"
              data-testid="return-to-projects"
              className="bb-workspace-tool-button"
              onClick={host.returnToProjects}
            >
              ← Projects
            </button>
            <span className="bb-workspace-project-name">{project.meta.name}</span>
            <NotesPanelToggle />
            <button
              type="button"
              className="bb-workspace-tool-button bb-notes-overlay-button"
              aria-pressed={notesOverlayOn}
              data-testid="notes-overlay-button"
              title={COMMENT_STRINGS.overlayHint}
              onClick={() => notesSessionStore.getState().setOverlayOn(!notesOverlayOn)}
            >
              {notesOverlayOn ? COMMENT_STRINGS.overlayOn : COMMENT_STRINGS.overlayOff}
            </button>
            <span className="bb-workspace-spacer" />
            {save !== null && (
              // The legacy shape the S4 specs assert: a `role="status"` span whose failed
              // state is a button, because the dialog is the answer to the red words.
              <span
                role="status"
                data-testid="save-status"
                data-failed={save.failed ? 'true' : 'false'}
                className="bb-workspace-save-status"
              >
                {save.failed ? (
                  <button type="button" onClick={host.showSaveFailure}>
                    {save.text}
                  </button>
                ) : (
                  save.text
                )}
              </span>
            )}
            <button
              type="button"
              data-testid="undo-button"
              aria-label={STRINGS.undo}
              disabled={!history.canUndo}
              className="bb-workspace-tool-button"
              onClick={() => session.undo()}
            >
              {STRINGS.undo}
            </button>
            <button
              type="button"
              data-testid="redo-button"
              aria-label={STRINGS.redo}
              disabled={!history.canRedo}
              className="bb-workspace-tool-button"
              onClick={() => session.redo()}
            >
              {STRINGS.redo}
            </button>
            <button
              type="button"
              data-testid="project-settings"
              className="bb-workspace-tool-button"
              onClick={() => setSettingsOpen(true)}
            >
              Project settings
            </button>
          </>
        }
        toolbar={<WorkspaceToolbar groups={groups} />}
        renovationLegend={view !== null ? <RenovationLegend /> : undefined}
        renovationBar={
          view !== null ? (
            <>
              <RenovationModeBar
                display={viewRenovationDisplay(view)}
                optionName={designOptionsOf(project).find((option) => option.id === viewDesignOptionId(view))?.name ?? null}
              />
              <RenovationToolStrip
                display={viewRenovationDisplay(view)}
                hasDesignOption={renovationOptionId !== null}
                activeTool={tool}
                pickStates={pickStates}
                notice={hiddenToolNotice}
                blocked={renovationBlocked}
                onTool={setTool}
                onMarkDemolition={markRenovationDemolition}
                onPlaceItem={() => setLibraryOpen(true)}
                onTogglePick={togglePickState}
                onNotice={showRenovationNotice}
              />
              {viewRenovationDisplay(view) !== 'existing' && renovationOptionId === null ? (
                <RenovationErrorBanner
                  display={viewRenovationDisplay(view)}
                  options={designOptionsOf(project)}
                  onSetDesignOption={(designOptionId) => {
                    const name = designOptionsOf(project).find((option) => option.id === designOptionId)?.name ?? null
                    sendLabelled(
                      'view.setDesignOption',
                      { viewId: view.id, designOptionId },
                      RENOVATION_STRINGS.setDesignOption(name),
                    )
                  }}
                  onShowExisting={() =>
                    sendLabelled(
                      'view.setRenovationDisplay',
                      { viewId: view.id, renovationDisplay: 'existing' },
                      RENOVATION_STRINGS.setRenovationDisplay(displayLabel('existing')),
                    )
                  }
                />
              ) : undefined}
            </>
          ) : undefined
        }
        viewCard={
          <>
          <SavedViewCard
            project={project}
            floor={floor}
            views={views}
            view={view}
            planImage={planImage}
            unit={project.preferences.displayUnit}
            precision={project.preferences.displayPrecision}
            onFloor={openFloor}
            onView={openView}
            onAddPlanView={addPlanView}
            onManageFloors={() => setManageFloorsOpen(true)}
            onShowPlanImage={(showPlanImage) => {
              if (view !== null) send('view.setShowPlanImage', { viewId: view.id, showPlanImage })
            }}
            onCalibrate={() => setIsCalibrating(true)}
            renovation={
              (
                <>
                  <RenovationViewSection
                  view={view}
                  options={designOptionsOf(project)}
                  onSetDesignOption={(designOptionId) => {
                    if (view === null) return
                    const name = designOptionsOf(project).find((option) => option.id === designOptionId)?.name ?? null
                    sendLabelled(
                      'view.setDesignOption',
                      { viewId: view.id, designOptionId },
                      RENOVATION_STRINGS.setDesignOption(name),
                    )
                  }}
                  onSetRenovationDisplay={(renovationDisplay) => {
                    if (view === null) return
                    sendLabelled(
                      'view.setRenovationDisplay',
                      { viewId: view.id, renovationDisplay },
                      RENOVATION_STRINGS.setRenovationDisplay(displayLabel(renovationDisplay)),
                    )
                  }}
                  // #74 §4: the Range of the Plan View being looked through. Its undo label is the
                  // Intent's own — `Change Plan View Range` — because there is nothing else to name:
                  // the transaction changes the view and no entity.
                  range={
                    view !== null && rangeScale !== null ? (
                      <PlanViewRangeSection
                        range={view.planViewRange}
                        scale={rangeScale}
                        unit={project.preferences.displayUnit}
                        precision={project.preferences.displayPrecision}
                        onCommit={(lowerMm, upperMm) => {
                          if (view === null) return
                          send('view.setPlanViewRange', { viewId: view.id, lowerMm, upperMm })
                        }}
                      />
                    ) : undefined
                  }
                  layers={
                    <RenovationLayers
                      project={project}
                      view={view}
                      // `+` is one transaction whose undo reads `New layer: New layer`; the id comes
                      // back so the row opens with its name focused (#71 §3).
                      onAddLayer={() => {
                        const intent = services.intent.build(
                          'layer.add',
                          { name: RENOVATION_STRINGS.layerNewName, color: NEW_LAYER_COLOR },
                          RENOVATION_STRINGS.layerAddLabel(RENOVATION_STRINGS.layerNewName),
                        )
                        void sendIntent(intent)
                        return intent.ids[0] ?? null
                      }}
                      onRenameLayer={(layerId, name) =>
                        sendLabelled('layer.rename', { layerId, name }, RENOVATION_STRINGS.layerRenameLabel(name))
                      }
                      onSetProjectColor={(layerId, color) =>
                        sendLabelled(
                          'layer.setColor',
                          { layerId, color },
                          RENOVATION_STRINGS.layerSetColorLabel(drawingLayerById(project, layerId)?.name ?? ''),
                        )
                      }
                      onMoveProject={(layerId, direction) =>
                        sendLabelled(
                          'layer.move',
                          { layerId, direction },
                          RENOVATION_STRINGS.layerMoveLabel(
                            drawingLayerById(project, layerId)?.name ?? '',
                            direction === 'forward' ? RENOVATION_STRINGS.layerEdgeFront : RENOVATION_STRINGS.layerEdgeBack,
                          ),
                        )
                      }
                      onDeleteLayer={(layerId) => openDeleteLayerDialog(layerId, view?.id ?? null)}
                      onSetSetting={(layerKey, setting: LayerSettingPatch) => {
                        if (view === null) return
                        sendLabelled(
                          'view.setLayerSetting',
                          { viewId: view.id, layerKey, setting },
                          RENOVATION_STRINGS.layerSettingLabel(
                            drawingLayerById(project, layerKey)?.name ?? RENOVATION_STRINGS.layerUnlayered,
                            layerSettingWord(setting),
                          ),
                        )
                      }}
                      onSetViewOrder={(layerOrder, movedLayerId) => {
                        if (view === null) return
                        sendLabelled(
                          'view.setLayerOrder',
                          { viewId: view.id, layerOrder },
                          RENOVATION_STRINGS.layerOrderLabel(
                            drawingLayerById(project, movedLayerId)?.name ?? RENOVATION_STRINGS.layerUnlayered,
                          ),
                        )
                      }}
                      onUseProjectOrder={() => {
                        if (view === null) return
                        sendLabelled(
                          'view.setLayerOrder',
                          { viewId: view.id, layerOrder: null },
                          RENOVATION_STRINGS.layerOrderLabel(view.name),
                        )
                      }}
                      onSetActiveLayer={(layerId) => {
                        if (view === null) return
                        sendLabelled(
                          'view.setActiveLayer',
                          { viewId: view.id, layerId },
                          RENOVATION_STRINGS.layerActiveLabel(
                            drawingLayerById(project, layerId)?.name ?? RENOVATION_STRINGS.layerUnlayered,
                          ),
                        )
                      }}
                      onSetSnapToHidden={(snapToHidden) => {
                        if (view === null) return
                        sendLabelled(
                          'view.setSnapToHidden',
                          { viewId: view.id, snapToHidden },
                          RENOVATION_STRINGS.layerSnapLabel(snapToHidden ? RENOVATION_STRINGS.layerOn : RENOVATION_STRINGS.layerOff),
                        )
                      }}
                    />
                  }
                  paste={
                    // The command is offered wherever a copy from another Project is waiting; the
                    // tooltip says what to do instead when there is nothing to offer (#72 §12).
                    <button
                      type="button"
                      data-testid="renovation-paste-button"
                      className="bb-workspace-tool-button"
                      disabled={!pasteHere}
                      title={pasteHere ? undefined : RENOVATION_STRINGS.pasteNeedsCopy}
                      onClick={() => {
                        if (view !== null && floorId !== null) openPasteDialog(floorId, view.id)
                      }}
                    >
                      {RENOVATION_STRINGS.pasteFromOtherProject}
                    </button>
                  }
                  onExport={() => setIsExporting(true)}
                />
                  <RenovationInspector
                    target={renovationTarget}
                    display={renovationDisplayNow}
                    hasDesignOption={designOptionsOf(project).length > 0}
                    layer={inspectorLayer}
                    onLayerChange={moveInspectedEntityToLayer}
                    onAction={runRenovationAction}
                    onSelectEntity={selectRenovationEntity}
                  />
                </>
              )
            }
            onFit={fit}
          />
          {floor !== null && (
            <ElevationViewCard
              floor={floor}
              views={elevationViews}
              view={elevationView}
              unit={project.preferences.displayUnit}
              precision={project.preferences.displayPrecision}
              onOpen={(viewId) => {
                if (floorId === null) return
                setActiveElevation(floorId, viewId)
                if (paneAlone === 'plan') setPaneAlone(null)
              }}
              onEdit={(change) => {
                if (elevationView === null) return
                send('elevationView.edit', { viewId: elevationView.id, ...change })
              }}
              onDelete={() => {
                if (elevationView !== null) setDeleteElevationId(elevationView.id)
              }}
            />
          )}
          </>
        }
        inspector={
          // §7c: the inspector rail reads one flag for whether its fields are shut, instead of a prop
          // threaded through four inspectors that each have to remember to honour it.
          <FieldsLockedContext.Provider value={fieldsLock}>
          <>
          {selectedMarkId !== null && project.annotations.some((a) => a.id === selectedMarkId) && (
            <div className="bb-inspector-notes" data-testid="inspector-annotation">
              <div className="bb-inspector-notes-heading" data-testid="inspector-annotation-heading">
                {(() => {
                  const mark = project.annotations.find((a) => a.id === selectedMarkId) as Annotation
                  return `${mark.reference} · ${ANNOTATION_TYPE_LABELS[mark.type]}`
                })()}
              </div>
              <dl>
                <div><dt>{ANNOTATION_STRINGS.fieldView}</dt><dd data-testid="inspector-annotation-owner">{ANNOTATION_STRINGS.ownerDrawingContent}</dd></div>
                <div><dt>{ANNOTATION_STRINGS.fieldLayer}</dt><dd data-testid="inspector-annotation-layer">
                  {(() => {
                    const mark = project.annotations.find((a) => a.id === selectedMarkId) as Annotation
                    return mark.layerId === null ? ANNOTATION_STRINGS.unlayered : (drawingLayerById(project, mark.layerId)?.name ?? ANNOTATION_STRINGS.unlayered)
                  })()}
                </dd></div>
              </dl>
            </div>
          )}
          {selectedRoom !== null
            ? <RoomInspector
                room={selectedRoom.room}
                derived={selectedRoom.derived}
                unit={project.preferences.displayUnit}
                precision={project.preferences.displayPrecision}
                onRename={(name) => send('room.rename', { roomId: selectedRoom.room.id, name })}
                focusName={roomNameFocus}
                renovationAction={renovationAction(selectedRoom.room.id)}
              >
                <RoomFacePicker
                  edges={roomEdgeRows(selectedRoom.room, floorWalls, floorDomainRooms)}
                  openEdge={faceEdge}
                  candidates={faceCandidates}
                  previewKey={facePick === null ? null : `${facePick.candidate.wallId}|${facePick.candidate.side}`}
                  blocked={faceOverlap.blocked ? faceOverlap.message : null}
                  onOpen={(segmentId) => {
                    setFaceEdge(segmentId)
                    setFacePick(null)
                  }}
                  onPickOnCanvas={() => setFacePicking(true)}
                  onPreview={(candidate) => setFacePick(candidate === null
                    ? null
                    : { roomId: selectedRoom.room.id, candidate })}
                  onAttach={(candidate) => {
                    if (faceEdge === null) return
                    send('room.attachFace', {
                      roomId: selectedRoom.room.id,
                      segmentId: faceEdge,
                      wallId: candidate.wallId,
                      side: candidate.side,
                    })
                    setFacePick(null)
                    setFaceEdge(null)
                  }}
                  onDetach={(segmentId) => {
                    send('room.detachFace', { roomId: selectedRoom.room.id, segmentId })
                    setFacePick(null)
                  }}
                  unit={project.preferences.displayUnit}
                  precision={project.preferences.displayPrecision}
                />
              </RoomInspector>
            : selectedOpening !== null
            ? <OpeningInspector
                opening={selectedOpening.opening}
                host={selectedOpening.host}
                end={selectedOpening.end}
                hostLength={selectedOpening.hostLength}
                unit={project.preferences.displayUnit}
                precision={project.preferences.displayPrecision}
                onRename={(label) => send('opening.rename', { openingId: selectedOpening.opening.id, label })}
                onSetWidth={(width) => send('opening.setWidth', { openingId: selectedOpening.opening.id, width })}
                onSetStart={(start) => send('opening.setStart', { openingId: selectedOpening.opening.id, start })}
                onFlipHinge={() => send('opening.flipHinge', { openingId: selectedOpening.opening.id })}
                onFlipSwing={() => send('opening.flipSwing', { openingId: selectedOpening.opening.id })}
                onSelectHost={() => selectWall(selectedOpening.opening.hostWallId)}
                renovationAction={renovationAction(selectedOpening.opening.id)}
                extent={
                  view === null
                    ? undefined
                    : <VerticalExtentRows
                        view={openingExtentView(selectedOpening.opening, view.planViewRange, extentFormat)}
                        unit={project.preferences.displayUnit}
                        testId="opening"
                        onCommit={(field, valueMm) => {
                          send('opening.setVerticalExtent', {
                            openingId: selectedOpening.opening.id,
                            field,
                            value: valueMm,
                          })
                        }}
                      />
                }
                onDelete={() => {
                  send('opening.delete', { openingId: selectedOpening.opening.id })
                  selectOpening(null)
                }}
              />
            : selectedSkirting === null
            ? selectedService === null
            ? selectedBeam === null
            ? selectedWall === null
            ? <SelectionInspector
            item={selected}
            notes={notesInspectorSection}
            renovationAction={renovationAction(selection ?? '')}
            bounds={selection === null || derivedFloor === null
              ? null
              : derivedFloor.placements.find((p) => p.id === selection)?.worldBounds ?? null}
            design={selectedDesign}
            unit={project.preferences.displayUnit}
            precision={project.preferences.displayPrecision}
            canTransfer={selected !== null && project.floors.length > 1}
            preview={designPreview}
            pickingOrigin={pickingOrigin}
            membership={floorRooms === null || floorRooms.rooms.length === 0 || selection === null
              ? undefined
              : roomMembershipSentence(floorRooms.membership.get(selection))}
            onSetPosition={setPosition}
            onSetRotation={setRotation}
            onEditDesign={editDesign}
            onPreviewOrigin={previewOrigin}
            onApplyPreview={applyPreview}
            onCancelPreview={cancelPreview}
            onTogglePick={() => setPickingOrigin(!pickingOrigin)}
            extent={
              selected === null || selectedDesign === null || selectedPlacement === null || view === null
                ? undefined
                : <VerticalExtentRows
                    view={placementExtentView(
                      selectedDesign,
                      selectedPlacement,
                      selected.placementCount,
                      view.planViewRange,
                      extentFormat,
                    )}
                    unit={project.preferences.displayUnit}
                    testId="placed"
                    onCommit={(field, valueMm) => {
                      // A Placed Item has no Height box: the number is the Item Design's (#74 §7).
                      if (selection === null || field === 'height') return
                      send('plan.setPlacementVerticalExtent', { placedItemId: selection, field, value: valueMm })
                    }}
                    fork={
                      <>
                        <button
                          type="button"
                          data-testid="edit-shared-design"
                          className="bb-workspace-tool-button"
                          onClick={() => setSharedDesignOpen(true)}
                        >
                          {STRINGS.editSharedDesign}
                        </button>
                        <button
                          type="button"
                          data-testid="fork-design"
                          className="bb-workspace-tool-button"
                          onClick={() => setForkOpen(true)}
                        >
                          {STRINGS.forkDesign}
                        </button>
                      </>
                    }
                  />
            }
            onOpenDetail={openDetail}
            onTransfer={() => setTransferOpen(true)}
            onDelete={() => {
              if (selection === null) return
              send('plan.removeObject', { placedItemId: selection })
              select(null)
            }}
          />
            : <WallInspector
                wall={selectedWall.wall}
                derived={selectedWall.derived}
                mergeableWith={selectedWall.mergeableWith}
                unit={project.preferences.displayUnit}
                precision={project.preferences.displayPrecision}
                onSetLength={(length) => send('wall.setLength', {
                  wallId: selectedWall.wall.id,
                  length,
                  keepFixed: 'start',
                })}
                onSetRadius={(radius) => send('wall.setArc', { wallId: selectedWall.wall.id, radius })}
                onSetThickness={(thickness) => send('wall.setThickness', { wallId: selectedWall.wall.id, thickness })}
                onOffset={(distance, side) => send('wall.offset', { wallId: selectedWall.wall.id, distance, side })}
                onSplit={() => send('wall.split', { wallId: selectedWall.wall.id, at: selectedWall.derived.length / 2 })}
                onMerge={(otherId) => send('wall.merge', { wallIds: [selectedWall.wall.id, otherId] as const })}
                onDelete={() => deleteWall(selectedWall.wall.id)}
                deleteBlocked={roomDeleteBlockFor(project, selectedWall.wall)}
                renovationAction={renovationAction(selectedWall.wall.id)}
                extent={
                  view === null
                    ? undefined
                    : <VerticalExtentRows
                        view={wallExtentView(selectedWall.wall, view.planViewRange, extentFormat)}
                        unit={project.preferences.displayUnit}
                        testId="wall"
                        onCommit={(field, valueMm) => {
                          send('wall.setVerticalExtent', { wallId: selectedWall.wall.id, field, value: valueMm })
                        }}
                      />
                }
              />
            : <BeamInspector
                beam={selectedBeam.beam}
                length={selectedBeam.length}
                unit={project.preferences.displayUnit}
                precision={project.preferences.displayPrecision}
                onSetLabel={(label) => send('beam.rename', { beamId: selectedBeam.beam.id, label })}
                onSetLength={(length) => send('beam.setLength', { beamId: selectedBeam.beam.id, length, keepFixed: 'start' })}
                onSetWidth={(width) => send('beam.setWidth', { beamId: selectedBeam.beam.id, width })}
                onSetDepth={(height) => send('beam.setVerticalExtent', { beamId: selectedBeam.beam.id, field: 'height', value: height })}
                onSetUnderside={(underside) => send('beam.setVerticalExtent', { beamId: selectedBeam.beam.id, field: 'base', value: underside })}
                onSetJustification={(justification) => send('beam.setJustification', { beamId: selectedBeam.beam.id, justification })}
                onDelete={() => {
                  send('beam.delete', { beamId: selectedBeam.beam.id })
                  selectBeam(null)
                }}
                renovationAction={renovationAction(selectedBeam.beam.id)}
              />
            : <ServiceInspector
                service={selectedService.service}
                derived={selectedService.derived}
                unit={project.preferences.displayUnit}
                precision={project.preferences.displayPrecision}
                onSetLabel={(label) => send('service.rename', { serviceId: selectedService.service.id, label })}
                onSetKind={(kind) => send('service.setKind', { serviceId: selectedService.service.id, kind })}
                onSetSection={(section) => send('service.setSection', { serviceId: selectedService.service.id, section })}
                onSetOutsideDiameter={(outsideDiameter) => send('service.setOutsideDiameter', { serviceId: selectedService.service.id, outsideDiameter })}
                onSetWidth={(width) => send('service.setWidth', { serviceId: selectedService.service.id, width })}
                onSetDepth={(depth) => send('service.setDepth', { serviceId: selectedService.service.id, depth })}
                onSetVerticalExtent={(field, value) => send('service.setVerticalExtent', { serviceId: selectedService.service.id, field, value })}
                onDelete={() => {
                  send('service.delete', { serviceId: selectedService.service.id })
                  selectService(null)
                }}
                renovationAction={renovationAction(selectedService.service.id)}
              />
            : <SkirtingInspector
                skirting={selectedSkirting.skirting}
                derived={selectedSkirting.derived}
                hostRef={selectedSkirting.hostRef}
                sideName={selectedSkirting.sideName}
                unit={project.preferences.displayUnit}
                precision={project.preferences.displayPrecision}
                onSelectHost={() => selectWall(selectedSkirting.skirting.hostWallId)}
                onSetLabel={(label) => send('skirting.rename', { skirtingId: selectedSkirting.skirting.id, label })}
                onSetStart={(start) => send('skirting.setRange', { skirtingId: selectedSkirting.skirting.id, start, end: selectedSkirting.skirting.end })}
                onSetEnd={(end) => send('skirting.setRange', { skirtingId: selectedSkirting.skirting.id, start: selectedSkirting.skirting.start, end })}
                onSetBottom={(bottom) => send('skirting.setBottom', { skirtingId: selectedSkirting.skirting.id, bottom })}
                onSetHeight={(height) => send('skirting.setHeight', { skirtingId: selectedSkirting.skirting.id, height })}
                onSetThickness={(thickness) => send('skirting.setThickness', { skirtingId: selectedSkirting.skirting.id, thickness })}
                onFlipSide={() => send('skirting.flipSide', { skirtingId: selectedSkirting.skirting.id })}
                onDuplicateOtherSide={() => send('skirting.duplicateOtherSide', { skirtingId: selectedSkirting.skirting.id })}
                onDelete={() => {
                  send('skirting.delete', { skirtingId: selectedSkirting.skirting.id })
                  selectSkirting(null)
                }}
                renovationAction={renovationAction(selectedSkirting.skirting.id)}
              />
          }
          {/* The shared-height preview panel (#76 §1): inside the inspector, no backdrop, both
              canvases visible and interactive behind it, nothing committed until `Apply`. */}
          {sharedDesignOpen && selectedDesign !== null && (
            <SharedDesignPanel
              design={selectedDesign}
              project={project}
              revision={session.getSnapshot().revision}
              unit={project.preferences.displayUnit}
              precision={project.preferences.displayPrecision}
              buildIntent={sharedDesignBuildIntent}
              evaluate={services.intent.evaluate}
              onApply={applySharedDesign}
              onCancel={cancelSharedDesign}
              onValidHeight={(heightMm) => setHeightPreview(
                heightMm === null || selectedDesign === null
                  ? null
                  : { itemDesignId: selectedDesign.id, heightMm },
              )}
              onFork={() => setForkOpen(true)}
            />
          )}
          </>
          </FieldsLockedContext.Provider>
        }
        canvas={
          <>
            {derivedFloor !== null && (
            <PlanViewCanvas
              hostRef={hostRef}
              svgRef={svgRef}
              floor={derivedFloor}
              showPlanImage={view?.showPlanImage ?? false}
              imageSrc={imageSrc}
              viewport={viewport ?? null}
              onViewport={setViewport}
              tool={tool}
              selection={selection}
              editLocked={baselineLocked}
              onSelect={select}
              onCursorChange={setOpeningCursor}
              onCanvasClick={clickOnCanvas}
              onCommentEntity={(entityId) => {
                // A Leader or Arrow in hand names its entity: this click is the endpoint's anchor
                // (#81 §3.7). With any other tool the click stays the Comment tool's, unchanged.
                if (tool === 'annotationLeader' || tool === 'annotationArrow') {
                  setAnnotationEndpoint({ anchor: { kind: 'entity', entityId } })
                  return
                }
                placeComment({ kind: 'entity', entityId })
              }}
              notePins={notePins}
              noteBadges={noteBadges}
              markSubjects={markSubjects}
              selectedMarkId={selectedMarkId}
              onMarkPointerDown={(id) => {
                setSelectedMarkId(id)
                // A canvas selection opens the panel on the Annotations tab and focuses the row
                // (#81 §3.3a); the panel and the tab are Display state, never a history step.
                if (id !== null) notesSessionStore.getState().selectAnnotation(id)
              }}
              onCloudRect={annotationToolType === 'revision_cloud' ? placeCloud : undefined}
              onNotePointerDown={(id) => notesSessionStore.getState().select(id)}
              focusPoint={notesFocusPoint}
              warningSubjects={warningSubjects}
              screenOverlay={planPreviewOutlines.length === 0 && planClearanceOutlines.length === 0
                ? undefined
                : (
                  <>
                    <PlanPreviewOutlines
                      outlines={planPreviewOutlines}
                      kind="preview"
                      testId="plan-preview-outlines"
                    />
                    <PlanPreviewOutlines
                      outlines={planClearanceOutlines}
                      kind="clearance"
                      testId="plan-clearance-outlines"
                    />
                  </>
                )}
              onSelectWarningBadge={selectWarningBadge}
              dragPreview={dragPreview}
              onDragPreview={setDragPreview}
              onMoveItem={(id, x, y) => send('plan.movePlacement', { placedItemId: id, translation: { x, y } })}
              onRotateItem={(id, rotationDeg) => send('plan.rotatePlacement', { placedItemId: id, rotationDeg })}
              designPreview={designPreview}
              pickingOrigin={pickingOrigin}
              originCandidates={selectedDesign === null ? [] : originSnapCandidates(selectedDesign)}
              snapKinds={snapKinds}
              onPickOrigin={previewOrigin}
              unit={project.preferences.displayUnit}
              precision={project.preferences.displayPrecision}
              angleSnap={angleSnap}
              walls={floorWalls}
              beams={floorBeams}
              selectedBeamId={beamSelection}
              skirting={floorSkirting}
              selectedSkirtingId={skirtingSelection}
              services={floorServices}
              selectedServiceId={serviceSelection}
              renovation={
                entityStates === null
                  ? null
                  : {
                      states: entityStates,
                      pickStates,
                      cycle,
                      cycleCandidates,
                      onCycle: setCycle,
                      nameOf: nameOfEntity,
                    }
              }
              layerGates={layerGates}
              rangeGates={rangeGates}
              selectedWallId={wallSelection}
              rooms={floorRooms}
              selectedRoomId={roomSelection}
              roomProposal={roomProposal}
              onSelectRoom={(id) => {
                setRoomNameFocus(false)
                selectRoom(id)
                setTool('select')
              }}
              onSelectBeam={(id) => {
                selectBeam(id)
                setTool('select')
              }}
              onSelectService={(id) => {
                // A Service is its own record: clicking it selects it and puts the tool down, and it
                // never takes the Wall it passes through with it (#79 §6).
                selectService(id)
                setTool('select')
              }}
              onSelectSkirting={(id) => {
                // A strip is its own record: clicking it selects it and puts the tool down, and it
                // never takes the Wall it stands on with it (#78 §3).
                selectSkirting(id)
                setTool('select')
              }}
              openings={openingLayer}
              selectedOpeningId={openingSelection}
              onSelectOpening={(id) => {
                // While the Door / window tool is in hand a click on the plan is a click *on* the
                // Wall under it: the marks there are the host being aimed at, not a selection, and
                // selecting one would drop the tool the person is using (#65 criterion 1).
                if (tool === 'opening') return
                selectOpening(id)
                setTool('select')
              }}
              openingPreview={openingPreview}
              onSelectWall={(id) => {
                if (tool === 'opening') return
                selectWall(id)
                setTool('select')
              }}
              overlay={isCalibrating ? (
                <CalibrationOverlay
                  zoom={viewport?.zoom ?? 1}
                  pixelsPerMm={planImage?.pixelsPerMm ?? null}
                  onMeasured={(distancePx) => {
                    setIsCalibrating(false)
                    setPendingDistancePx(distancePx)
                  }}
                />
              ) : (planElevationMarkers)}
              htmlOverlay={tool === 'wall' && floorId !== null && floorWalls !== null && viewport !== null && viewport !== undefined ? (
                <WallDraftOverlay
                  viewport={viewport}
                  floorWalls={floorWalls}
                  snapAllowed={snapLayerAllowed}
                  draft={wallDraft ?? emptyWallDraft()}
                  onDraft={setWallDraft}
                  onCancel={() => {
                    setWallDraft(null)
                    setTool('select')
                  }}
                  onFinish={(chain: WallChainDraft) => {
                    // One chain, one Intent, one undo step (#26, #64 criterion 9).
                    send('wall.createChain', { ...chain, target: creationTarget })
                    setWallDraft(null)
                  }}
                  floorId={floorId}
                  defaults={wallDefaults}
                  onOptions={(next) => setWallOptions({
                    thickness: next.thickness,
                    justification: next.justification,
                    classification: next.classification,
                    constructionLabel: next.constructionLabel,
                  })}
                  snapKinds={snapKinds}
                  gridSpacingMm={snapSettings.gridSpacingMm}
                  angleIncrementDeg={snapSettings.angle.incrementDeg}
                  unit={project.preferences.displayUnit}
                  precision={project.preferences.displayPrecision}
                />
              ) : drawTool !== null && floorId !== null && floorWalls !== null && viewport !== null && viewport !== undefined ? (
                <RoomDraftOverlay
                  viewport={viewport}
                  floorWalls={floorWalls}
                  roomGeometry={roomSnapGeometry}
                  snapAllowed={snapLayerAllowed}
                  tool={drawTool}
                  toolLabel={DRAW_TOOLS.find((definition) => definition.id === drawTool)!.label}
                  draft={roomDraft}
                  onDraft={setRoomDraft}
                  onCancel={() => {
                    setRoomDraft(null)
                    setRoomDraftTarget(null)
                    setTool('select')
                  }}
                  onClose={commitRoomDraft}
                  overlap={draftOverlap}
                  snapKinds={snapKinds}
                  gridSpacingMm={snapSettings.gridSpacingMm}
                  angleIncrementDeg={snapSettings.angle.incrementDeg}
                  unit={project.preferences.displayUnit}
                  precision={project.preferences.displayPrecision}
                />
              ) : shelterArmed && viewport !== null && viewport !== undefined ? (
                <ShelterLayer
                  viewport={viewport}
                  onCentre={setShelterCentre}
                  onPlace={placeShelter}
                  onCancel={() => {
                    setShelterArmed(false)
                    setShelterCentre(null)
                  }}
                  overlap={shelterOverlap}
                  unit={project.preferences.displayUnit}
                  precision={project.preferences.displayPrecision}
                />
              ) : facePicking && viewport !== null && viewport !== undefined ? (
                <FacePickLayer
                  viewport={viewport}
                  candidates={facePickCandidates}
                  previewKey={facePick === null ? null : `${facePick.candidate.wallId}|${facePick.candidate.side}`}
                  onPick={(candidate) => {
                    if (roomSelection === null) return
                    setFacePick({ roomId: roomSelection, candidate })
                    setFacePicking(false)
                  }}
                  onCancel={() => setFacePicking(false)}
                  unit={project.preferences.displayUnit}
                  precision={project.preferences.displayPrecision}
                />
              ) : tool === 'opening' ? (
                <OpeningDraftOverlay
                  draft={openingDraft ?? emptyOpeningDraft(DEFAULT_OPENING_PRESET_ID)}
                  onDraft={setOpeningDraft}
                  aim={openingAimNow}
                  onCancel={() => {
                    setOpeningDraft(null)
                    setOpeningCursor(null)
                    setTool('select')
                  }}
                  unit={project.preferences.displayUnit}
                  precision={project.preferences.displayPrecision}
                />
              ) : tool === 'comment' ? (
                <div className="bb-workspace-tool-hint" data-testid="comment-tool-hint" role="status">
                  {COMMENT_STRINGS.toolHint}
                  <button
                    type="button"
                    className="bb-workspace-tool-button"
                    data-testid="comment-tool-cancel"
                    onClick={() => {
                      setTool('select')
                    }}
                  >
                    Cancel
                  </button>
                </div>
              ) : annotationToolType !== null ? (
                <div className="bb-workspace-tool-hint" data-testid="annotation-tool-hint" role="status">
                  {tool === 'annotationLeader' || tool === 'annotationArrow'
                    ? ANNOTATION_STRINGS.toolAnchorHint(annotationToolType)
                    : ANNOTATION_STRINGS.toolHint(annotationToolType)}
                  <button
                    type="button"
                    className="bb-workspace-tool-button"
                    data-testid="annotation-tool-cancel"
                    onClick={() => {
                      setAnnotationEndpoint(null)
                      setTool('select')
                    }}
                  >
                    {ANNOTATION_STRINGS.cancel}
                  </button>
                </div>
              ) : tool === 'beam' ? beamDraftOverlay : tool === 'skirting' ? skirtingToolLayer : tool === 'service' ? serviceToolLayer : elevationDraftOverlay}
            />
            )}
            <input
              ref={fileInputRef}
              data-testid="plan-image-input"
              type="file"
              accept={services.planImageAccept}
              style={{ display: 'none' }}
              onChange={(event) => void onFile(event)}
            />
          </>
        }
        /**
         * The two panes (#75 §1, §2). The Plan pane's body is the shell's own canvas, which the shell
         * hands to the split itself so the draft bar and the warning strip stay anchored to the
         * picture; the elevation pane's body is this file's. `Close` puts the Plan alone rather than
         * deleting anything: the view stays in the Project, and `Show alone` on the Plan pane is the
         * same answer from the other side.
         */
        split={
          elevationView === null || elevationSceneValue === null || elevationDrawing === null
            // With no Elevation View open there is nothing to split: the Plan View is the whole
            // centre, exactly as it was before the split existed, with no header row above it
            // taking height the picture is fitted to.
            ? null
            : {
          ratio: splitRatio,
          onRatio: setSplitRatio,
          alone: paneAlone,
          onAlone: setPaneAlone,
          plan: {
            id: 'plan',
            header: <span data-testid="split-title-plan">{view?.name ?? STRINGS.planViews}</span>,
            body: null,
            active: paneAlone !== 'elevation',
            onFocus: () => {
              if (workspaceStore.getState().paneAlone !== null) setPaneAlone(null)
            },
            // Read the store, not the render's `paneAlone`: the pane's frame is memoised, so a
            // closure here would keep answering for the state the gesture started from and the
            // second press would set the same pane alone again instead of putting it back.
            onShowAlone: () => setPaneAlone(workspaceStore.getState().paneAlone === 'plan' ? null : 'plan'),
          },
          elevation:
            elevationView === null || elevationSceneValue === null || elevationDrawing === null
              ? null
              : {
                  id: elevationView.id,
                  header: (
                    <>
                      <span data-testid="split-title-elevation">
                        {elevationPaneTitle(
                          elevationView,
                          designOptionsOf(project).find((option) => option.id === viewDesignOptionId(elevationView))
                            ?.name ?? null,
                          viewRenovationDisplay(elevationView),
                        )}
                      </span>
                      {/* The three vertical-snap rows, in this pane's own tool strip (#75 §7). */}
                      <ElevationSnapsMenu />
                    </>
                  ),
                  body: (
                    <div className="bb-elevation-pane" ref={elevationHostRef} data-testid="elevation-pane-host">
                      <ElevationPane
                        view={elevationView}
                        scene={elevationSceneValue}
                        list={elevationDrawing.list.list}
                        area={elevationDrawing.list.area}
                        topMm={elevationDrawing.list.topMm}
                        sizing={elevationDrawing.sizing}
                        optionName={
                          designOptionsOf(project).find((option) => option.id === viewDesignOptionId(elevationView))
                            ?.name ?? null
                        }
                        display={viewRenovationDisplay(elevationView)}
                        selectedIds={[selection, wallSelection, openingSelection, beamSelection, serviceSelection]
                          .filter((id): id is string => id !== null)}
                        // The same routing the Plan View gives a click: a Wall, an Opening and a Placed
                        // Item are three different selections, and the inspector edits the one it is
                        // told about. Picking a Wall here must select it there too, or criterion 11 is
                        // only half true — the pane would hold a selection nothing else can see.
                        // An empty click with the Comment tool armed anchors a Floor Point at the plan
                        // point on the view line under the pointer (#80 §12). The drawing's own x is the
                        // distance along the line, so the plan point is the frame's start walked by it —
                        // the note is about a place on the Floor, not about a place on this sheet.
                        onEmptyClick={(at) => {
                          if (tool !== 'comment' || elevationSceneValue === null) return
                          const frame = elevationSceneValue.frame
                          placeComment({
                            kind: 'floor_point',
                            floorId: elevationView.floorId,
                            point: {
                              x: frame.start.x + frame.u.x * at.x,
                              y: frame.start.y + frame.u.y * at.x,
                            },
                          })
                        }}
                        onPick={(id) => {
                          if (id === null) {
                            select(null)
                          } else if (project.existingModel.walls.some((wall) => wall.id === id)) {
                            selectWall(id)
                          } else if (project.existingModel.openings.some((opening) => opening.id === id)) {
                            selectOpening(id)
                          } else if (beamsOf(project.existingModel).some((beam) => beam.id === id)) {
                            selectBeam(id)
                          } else if (skirtingOf(project.existingModel).some((strip) => strip.id === id)) {
                            selectSkirting(id)
                          } else if (allServices(project).some((service) => service.id === id)) {
                            // A Service is its own record in the Section too: picking it there selects it
                            // everywhere, which is what makes a vertical drag answer to the inspector
                            // and the warnings at the same moment (#79 §6, criterion 17).
                            selectService(id)
                          } else {
                            select(id)
                          }
                        }}
                        viewport={elevationViewport}
                        onViewport={setElevationViewport}
                        previewBands={elevationPreviewBands}
                        clearanceBands={elevationClearanceBands}
                        dragCandidates={elevationSnapCandidates}
                        onVerticalExtent={commitVerticalExtent}
                        hostRef={elevationHostRef}
                        resolveAsset={(hash) =>
                          planImage !== null && planImage.assetHash === hash ? imageSrc : null
                        }
                      />
                    </div>
                  ),
                  active: paneAlone !== 'plan',
                  onFocus: () => {
                    if (workspaceStore.getState().paneAlone !== null) setPaneAlone(null)
                  },
                  onShowAlone: () =>
                    setPaneAlone(workspaceStore.getState().paneAlone === 'elevation' ? null : 'elevation'),
                  onClose: () => setPaneAlone('plan'),
                },
        }}
        warningStrip={
          floorWarnings.length === 0 && uploadError === null && !uncalibrated ? null : (
            <>
              {uploadError !== null && (
                <span data-testid="upload-error" data-tone="error">{uploadError}</span>
              )}
              {uploadError === null && uncalibrated && (
                <span data-testid="uncalibrated-hint">
                  {CALIBRATION_REQUIRED_HINT}
                  <button
                    type="button"
                    data-testid="calibrate-now"
                    className="bb-workspace-tool-button"
                    onClick={() => setIsCalibrating(true)}
                  >
                    Calibrate now
                  </button>
                </span>
              )}
              {floorWarnings.length > 0 && (
                <WarningStrip
                  warnings={floorWarnings}
                  onLocate={locateWarning}
                  onAcknowledge={acknowledgeWarning}
                  onEditNote={editWarningNote}
                  focus={warningFocus}
                  suffix={warningLayerSuffix}
                  onComment={commentFromWarning}
                />
              )}
            </>
          )
        }
        notes={
          notesPanelOpen ? (
            <NotesPanel
            project={project}
            view={view === null ? null : { ...view, floorId: view.floorId }}
            now={services.now()}
            onResolve={(commentId) => send('comment.resolve', { commentId, at: services.now() })}
            onReopen={(commentId) => send('comment.reopen', { commentId, at: services.now() })}
            onDelete={(commentId) => send('comment.delete', { commentId })}
            onEdit={(commentId, patch) => send('comment.edit', { commentId, ...patch, at: services.now() })}
            onEditAnnotation={(annotationId, patch) => send('annotation.edit', { annotationId, ...patch })}
            onDeleteAnnotation={(annotationId) => send('annotation.delete', { annotationId })}
            onGoToView={(viewId) => {
              const target = project.views.find((each) => each.id === viewId)
              if (target !== undefined) workspaceStore.getState().setActiveFloor(target.floorId, viewId)
            }}
            />
          ) : null
        }
      />
      {deleteElevationId !== null && (
        <DeleteElevationViewDialog
          name={elevationViews.find((entry) => entry.id === deleteElevationId)?.name ?? ''}
          onConfirm={() => {
            send('elevationView.delete', { viewId: deleteElevationId })
            setDeleteElevationId(null)
            if (floorId !== null) setActiveElevation(floorId, null)
          }}
          onCancel={() => setDeleteElevationId(null)}
        />
      )}
      {deleteReview !== null && (
        <DeleteWallReviewDialog
          review={deleteReview}
          notes={deleteReviewNotes === null ? null : { report: deleteReviewNotes, project }}
          onConfirm={confirmDeleteWall}
          onCancel={() => {
            setDeleteReview(null)
            setDeleteReviewNotes(null)
          }}
        />
      )}
      {notesReview !== null && (
        <NotesReviewDialog
          project={project}
          report={notesReview.report}
          stale={notesReview.stale}
          onConfirm={(resolutions) => {
            const pending = notesReview.intent
            setNotesReview(null)
            sendIntent({ ...pending, notesResolutions: resolutions })
          }}
          onCancel={() => setNotesReview(null)}
        />
      )}
      {annotationPrompt !== null && (
        <AnnotationLayerPrompt
          layerName={annotationDefaultLayerName(annotationPrompt.type)}
          color={annotationDefaultLayerColor(annotationPrompt.type)}
          layers={drawingLayersOf(project).map((layer) => ({ id: layer.id, name: layer.name }))}
          onCancel={() => {
            setAnnotationPrompt(null)
          }}
          onConfirm={(answer) => {
            const pending = annotationPrompt
            if ('create' in answer) {
              setAnnotationPrompt(null)
              sendAnnotationCreate(pending.type, pending.position, null, pending.endpoint, { name: answer.name, color: answer.color })
              return
            }
            // A chosen existing layer that is read-only here refuses like placement itself (#81 §3.4):
            // the prompt stays open, because the question has still not been answered.
            if (answer.layerId !== null && view !== null && !effectiveLayerSetting(project, view, answer.layerId).editable) {
              showRenovationNotice(ANNOTATION_STRINGS.readOnlyRefusal(drawingLayerById(project, answer.layerId)?.name ?? ''))
              return
            }
            setAnnotationPrompt(null)
            sendAnnotationCreate(pending.type, pending.position, answer.layerId, pending.endpoint)
          }}
        />
      )}
      {pendingDistancePx !== null && floorId !== null && (
        <ScaleCalibrationModal
          distancePx={pendingDistancePx}
          unit={project.preferences.displayUnit}
          precision={project.preferences.displayPrecision}
          onConfirm={(pixelsPerMm) => {
            send('plan.calibrate', { floorId, pixelsPerMm })
            setPendingDistancePx(null)
          }}
          onClose={() => setPendingDistancePx(null)}
        />
      )}
      {isExporting && view !== null && (
        <ExportDialog
          origin={{ kind: 'plan', viewId: view.id }}
          unit={project.preferences.displayUnit}
          precision={project.preferences.displayPrecision}
          unsavedChanges={session.getSnapshot().save.kind !== 'saved'}
          port={services.exportDrawings}
          onOpenView={openView}
          onOpenBackup={host.returnToProjects}
          onClose={() => {
            setIsExporting(false)
          }}
        />
      )}
      {settingsOpen && (
        <ProjectSettingsDialog
          unit={project.preferences.displayUnit}
          precision={project.preferences.displayPrecision}
          wallHeight={project.preferences.defaultWallHeight}
          onSave={(displayUnit, displayPrecision, defaultWallHeight) => {
            send('project.setPreferences', { displayUnit, displayPrecision, defaultWallHeight })
            setSettingsOpen(false)
          }}
          onClose={() => setSettingsOpen(false)}
        >
          <DesignOptionsSection />
        </ProjectSettingsDialog>
      )}
      {/* The `Demolish W-3?` and `Move to a Design Option?` reviews (#69 §9, §13), asked for by the
          inspector action or by #70's `Mark demolition` through the workspace store. */}
      <RenovationOverlays />
      {manageFloorsOpen && (
        <ManageFloorsDialog
          project={project}
          activeFloorId={floorId}
          unit={project.preferences.displayUnit}
          precision={project.preferences.displayPrecision}
          onRename={(targetId, name) => send('floor.rename', { floorId: targetId, name })}
          onReorder={(targetId, toIndex) => send('floor.reorder', { floorId: targetId, toIndex })}
          onSetLimits={(targetId, lowerMm, upperMm) => send('floor.setLimits', { floorId: targetId, lowerMm, upperMm })}
          onSetWallHeight={(targetId, defaultWallHeight) => {
            send('floor.setDefaultWallHeight', { floorId: targetId, defaultWallHeight })
          }}
          onAddFloor={addFloor}
          onDuplicate={(targetId) => setDuplicateFloorId(targetId)}
          onDelete={(targetId) => setDeleteFloorId(targetId)}
          onClose={() => setManageFloorsOpen(false)}
        />
      )}
      {deleteFloorTarget !== null && (
        <DeleteFloorDialog
          floor={deleteFloorTarget}
          rows={summarizeFloorDependencies(project, deleteFloorTarget.id)}
          onShow={showDependant}
          onDelete={() => deleteFloor(deleteFloorTarget.id)}
          onClose={() => setDeleteFloorId(null)}
        />
      )}
      {duplicateFloorId !== null && (
        <DuplicateFloorDialog
          project={project}
          sourceFloorId={duplicateFloorId}
          onConfirm={duplicateFloor}
          onClose={() => setDuplicateFloorId(null)}
        />
      )}
      {transferOpen && origin !== null && floor !== null && (
        <TransferToFloorDialog
          floors={project.floors}
          fromFloorName={floor.name}
          initial={origin}
          unit={project.preferences.displayUnit}
          precision={project.preferences.displayPrecision}
          onCopy={(target) => transfer('copy', target)}
          onMove={(target) => transfer('move', target)}
          onClose={() => setTransferOpen(false)}
        />
      )}
      {newItemOpen && (
        <NewItemDialog
          onConfirm={addItemDesign}
          onClose={() => setNewItemOpen(false)}
        />
      )}
      {forkOpen && selected !== null && (
        <ForkDesignDialog
          designName={selected.label}
          taken={project.itemDesigns.map((design) => design.name)}
          onConfirm={forkDesign}
          onClose={() => setForkOpen(false)}
        />
      )}
    </>
  )
}



