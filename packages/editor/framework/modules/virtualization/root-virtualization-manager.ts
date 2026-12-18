import {Subject, Subscription} from 'rxjs'
import {acquireOverflowAnchorNone} from '../../utils/scroll-anchoring'
import type {SelectionProjectionMountAdapter} from '../selection/projection-mount-adapter'
import type {ISelectionJSON, ISelectionPointJSON} from '../selection/types'
import {HeightMap} from './height-map'
import {HeightMeasurement, HeightObserver} from './height-observer'
import {
  ContinuousLayoutProjection,
  VerticalLayoutProjection,
} from './layout-projection'
import {PinRegistry} from './pin-registry'
import {mergeToSegments} from './segment-merger'
import {
  captureProjectedScrollAnchor,
  restoreProjectedScrollAnchor,
  ScrollAnchorSnapshot,
} from './scroll-anchor'
import {ProjectionSpacerLayer} from './spacer-layer'
import {
  BlockViewRetentionContext,
  resolveVirtualizationConfig,
  RenderedSegment,
  VirtualizationConfig,
} from './types'
import {calculateProjectedViewportRange} from './viewport-range'
import {modelHeightEstimateAffectedByContentChange} from './model-height-estimator'
import {RootContinuousHeightModel} from './root-continuous-height-model'
import {RootBlockNavigationController} from './root-block-navigation-controller'
import {AbsolutePlacementVisibilityIndex} from './absolute-placement-visibility-index'
import type {IBlockModelStructureChange} from '../../doc/model-graph'
import {
  RootIdlePrefetchController,
  pushBoundedSample,
  type IdlePrefetchMeasurementTraceDetails,
} from './root-idle-prefetch-controller'
import {RootVirtualizationDiagnostics} from './root-virtualization-diagnostics'
import {arraysEqual, RootVirtualizationWindow} from './root-virtualization-window'
import {subscribeRevisionPresentationChange} from '../../revision/presentation-change'
const BLOCK_VIEW_LEASE_PIN = 'block-view-leases'
const MAX_RECONCILE_FAILURES = 3
const MAX_CUSTOM_PROJECTION_FAILURES = 3
const FULL_MOUNT_FALLBACK_MESSAGE = '虚拟渲染异常，已切换为完整渲染'
const ABSOLUTE_PLACEMENT_OVERSCAN_VIEWPORTS = 1
const SEGMENT_MERGE_MAX_VIEWPORT_RATIO = 0.25

type SelectionPinSnapshot = Pick<ISelectionJSON, 'anchor' | 'head'>

interface RootSelectionEndpoint {
  readonly order: number
  readonly startIndex: number
  readonly endIndex: number
  readonly fallbackIndex: number | null
}

/** @internal Bounded telemetry snapshot for Playground and focused tests. */
export interface IdlePrefetchDiagnostics {
  readonly enabled: boolean
  readonly disabled: boolean
  readonly candidates: number
  readonly nearMounts: number
  readonly sweepMounts: number
  readonly hits: number
  readonly cancellations: number
  readonly failures: number
  readonly deniedFlavours: readonly string[]
  readonly mountDurations: readonly number[]
  readonly estimateErrors: readonly number[]
  readonly anchorCorrections: readonly number[]
  readonly failureReasons: Readonly<Record<string, number>>
}

export interface VirtualizationViewChange {
  mountedRootIds: readonly string[]
  changedRootIds?: readonly string[]
}

/** @internal Lifecycle hooks for one exclusive custom layout projection. */
export interface LayoutProjectionRegistrationHooks {
  /**
   * Runs after the continuous-coordinate anchor is captured and before the
   * custom projection becomes active.
   */
  readonly beforeActivate?: () => void
  /**
   * Runs after the old-coordinate anchor is captured and before continuous
   * layout becomes active again. Pagination uses this to remove reversible
   * DOM geometry while the transition is paused.
   */
  readonly beforeDeactivate?: () => void
  /**
   * Returns true while the owner intentionally keeps the previous projection
   * stable across an asynchronous model/layout transition.
   */
  readonly isValidationDeferred?: () => boolean
  /** Called after a broken custom projection has fallen back to continuous layout. */
  readonly onInvalid?: (error: unknown) => void
}

type LayoutProjectionRegistrar = (
  projection: VerticalLayoutProjection,
  hooks?: LayoutProjectionRegistrationHooks,
) => () => void
type IdlePrefetchHandoffListener = (rootIds: readonly string[]) => void

const layoutProjectionRegistrars = new WeakMap<object, LayoutProjectionRegistrar>()
const layoutProjectionUpdatePreparers = new WeakMap<object, () => () => void>()
const idlePrefetchHandoffListeners = new WeakMap<
  object,
  Set<IdlePrefetchHandoffListener>
>()
const idlePrefetchMeasurementReporters = new WeakMap<
  object,
  (rootIds: readonly string[]) => boolean
>()
const idlePrefetchInvalidators = new WeakMap<
  object,
  (reason: string) => void
>()
const idlePrefetchPendingMeasurementQueries = new WeakMap<
  object,
  (rootIds: readonly string[]) => boolean
>()
const idlePrefetchPendingMeasurementReaders = new WeakMap<
  object,
  (rootIds: readonly string[]) => readonly string[]
>()

export class RootVirtualizationManager implements SelectionProjectionMountAdapter {
  private readonly navigation: RootBlockNavigationController
  private readonly idlePrefetch: RootIdlePrefetchController
  private readonly diagnostics: RootVirtualizationDiagnostics
  private readonly reconciledWindow = new RootVirtualizationWindow({
    getMountedRootChildIds: () => this.doc.vm.getMountedRootChildIds(),
    getRetainedRootChildIds: () => this.doc.vm.getRetainedRootChildIds(),
  })
  private readonly continuousHeights: RootContinuousHeightModel
  private readonly config
  private readonly heights = new HeightMap()
  private readonly continuousLayoutProjection = new ContinuousLayoutProjection(this.heights)
  private layoutProjection: VerticalLayoutProjection = this.continuousLayoutProjection
  private customProjectionHandoffInProgress = false
  private absolutePlacementRootIds = new Set<string>()
  private readonly pins = new PinRegistry()
  private readonly heightObserver = new HeightObserver(
    (values) => this.applyObservedMeasurements(values),
    undefined,
    () => this.doc.viewScale?.geometryScale ?? 1,
  )
  private readonly absolutePlacementVisibility: AbsolutePlacementVisibilityIndex
  private readonly subscriptions = new Subscription()
  private blockIds: string[] = []
  private indexById = new Map<string, number>()
  private spacerLayer: ProjectionSpacerLayer | null = null
  private scrollContainer: HTMLElement | null = null
  private restoreNativeScrollAnchoring: (() => void) | null = null
  private ownerWindow: Window | null = null
  private viewportResizeObserver: ResizeObserver | null = null
  private usesWindowResizeFallback = false
  private frame: number | null = null
  private disposed = false
  private selectionSnapshot: SelectionPinSnapshot | null = null
  private idlePrefetchSelectionInitialized = false
  private projectionBlockIds: string[] = []
  private retainedRootIds = new Map<string, true>()
  private pendingStructureAnchor: ScrollAnchorSnapshot | null = null
  private pendingStructureAnchorSuppressed = false
  private structureAnchorScrollTop = 0
  private fullDocumentViewLeaseCount = 0
  private blockViewLeaseSequence = 0
  private blockViewLeases = new Map<number, readonly string[]>()
  private unregisterSelectionAdapter: (() => void) | null = null
  private unregisterPins: (() => void) | null = null
  private lastPublishedMountedIds: string[] = []
  private readonly pendingMountedSlotReplacementIds = new Set<string>()
  private readonly onAfterAllTransactions = () => {
    this.flushPendingMountedSlotReplacements()
  }
  private synchronizedStructureRevision = 0
  private sparseRootReconcilePending = false
  private reconcileFailureCount = 0
  private fullMountFallback = false
  private fallbackMountFailureLogged = false
  private customLayoutProjection: VerticalLayoutProjection | null = null
  private customLayoutProjectionSubscription: Subscription | null = null
  private customLayoutProjectionHooks: LayoutProjectionRegistrationHooks | null = null
  private customProjectionValidationPending = false
  private customProjectionFailureCount = 0
  // Scroll-only frames may reuse the last DOM window. Every other scheduling
  // source increments this revision, including pins, structure, measurements,
  // projection changes, resize, navigation and fallback retries.
  private reconcileInvalidationRevision = 0
  private reconciledInvalidationRevision = -1

  readonly viewChange$ = new Subject<VirtualizationViewChange>()

  private readonly onScroll = () => {
    this.idlePrefetch.handleScroll()
    this.refreshStructureAnchorAfterScroll()
    if (!this.fullMountFallback) this.schedule(false)
  }
  private readonly onResize = () => {
    this.idlePrefetch.invalidateIdlePrefetch('resize', true)
    if (!this.fullMountFallback) this.schedule()
  }

  constructor(
    private readonly doc: BlockCraft.Doc,
    config?: VirtualizationConfig,
  ) {
    this.config = resolveVirtualizationConfig(config)
    const manager = this
    this.continuousHeights = new RootContinuousHeightModel({
      doc,
      heights: this.heights,
      get blockIds() { return manager.blockIds },
      get indexById() { return manager.indexById },
      get estimatedHeights() { return manager.config.estimatedHeights },
      notifyContinuousProjectionChange: () => this.continuousLayoutProjection.notifyChange(),
      onRootPlacementKindChange: (blockId, isPlacement) => {
        if (isPlacement) this.absolutePlacementRootIds.add(blockId)
        else this.absolutePlacementRootIds.delete(blockId)
        this.absolutePlacementVisibility.rebuild([
          ...this.absolutePlacementRootIds,
        ])
        this.schedule()
      },
    })
    this.absolutePlacementVisibility =
      new AbsolutePlacementVisibilityIndex(this.doc, this.config.estimatedHeights)
    this.navigation = new RootBlockNavigationController({
      doc,
      get enabled() { return manager.enabled },
      get disposed() { return manager.disposed },
      get scrollContainer() { return manager.scrollContainer },
      get layoutProjection() { return manager.layoutProjection },
      get hasRootBlocks() { return manager.blockIds.length > 0 },
      pins: this.pins,
      pauseIdlePrefetch: (reason, releaseNear) => this.idlePrefetch.pauseIdlePrefetch(reason, releaseNear),
      clearPendingStructureAnchor: () => {
        this.pendingStructureAnchor = null
        this.pendingStructureAnchorSuppressed = false
      },
      isLayoutProjectionGeometryReady: () => this.isLayoutProjectionGeometryReady(),
      rebuildModel: () => this.rebuildModel(),
      resolveRootIndex: blockId => this.resolveRootIndex(blockId),
      mountRootIndices: indices => this.mountRootIndices(indices),
      mountRequestedPlacementObjects: blockIds => this.mountRequestedPlacementObjects(blockIds),
      getViewportTop: () => this.getViewportTop(),
      _visualToLayout: value => this._visualToLayout(value),
      _layoutToVisual: value => this._layoutToVisual(value),
      requestFrame: callback => this.requestFrame(callback),
      cancelFrame: frame => this.cancelFrame(frame),
      schedule: () => this.schedule(),
    })
    this.idlePrefetch = new RootIdlePrefetchController({
      doc,
      config: this.config,
      get enabled() { return manager.enabled },
      get blockIds() { return manager.blockIds },
      get indexById() { return manager.indexById },
      get layoutProjection() { return manager.layoutProjection },
      get continuousLayoutProjection() { return manager.continuousLayoutProjection },
      get scrollContainer() { return manager.scrollContainer },
      get ownerWindow() { return manager.ownerWindow },
      get disposed() { return manager.disposed },
      get fullMountFallback() { return manager.fullMountFallback },
      get fullDocumentViewLeaseCount() { return manager.fullDocumentViewLeaseCount },
      get customProjectionHandoffInProgress() { return manager.customProjectionHandoffInProgress },
      get customProjectionValidationPending() { return manager.customProjectionValidationPending },
      get hasBlockNavigation() { return manager.navigation.activeTask !== null },
      pins: this.pins,
      heightObserver: this.heightObserver,
      schedule: () => this.schedule(),
      mountRootIndices: (indices) => this.mountRootIndices(indices),
      acquireBlockViewLease: (blockIds) => this.acquireBlockViewLease(blockIds),
      resolveBlockViewRetention: (context) => this.resolveBlockViewRetention(context),
      requestFrame: (callback) => this.requestFrame(callback),
      cancelFrame: (frame) => this.cancelFrame(frame),
      _visualToLayout: (value) => this._visualToLayout(value),
      getViewportTop: () => this.getViewportTop(),
      evictIdlePrefetchSweepViewIfUnowned: (blockId) => this.evictIdlePrefetchSweepViewIfUnowned(blockId),
      notifyIdlePrefetchHandoff: rootIds => {
        idlePrefetchHandoffListeners.get(this)?.forEach(listener => {
          try {
            listener(rootIds)
          } catch (error) {
            this.doc.logger.warn('virtualizationIdlePrefetchHandoffError: ', error)
          }
        })
      },
    })
    this.diagnostics = new RootVirtualizationDiagnostics({
      doc,
      get layoutProjection() { return manager.layoutProjection },
      get continuousLayoutProjection() { return manager.continuousLayoutProjection },
      get blockIds() { return manager.blockIds },
      get continuousHeightProvenance() { return manager.continuousHeights.continuousHeightProvenance },
      get idlePrefetchInvalidatedRootIds() { return manager.idlePrefetch.idlePrefetchInvalidatedRootIds },
      get idlePrefetchMeasuredEpochByRoot() { return manager.idlePrefetch.idlePrefetchMeasuredEpochByRoot },
      get idlePrefetchMeasurementEpoch() { return manager.idlePrefetch.idlePrefetchMeasurementEpoch },
      get idlePrefetchEvictRootIds() { return manager.idlePrefetch.idlePrefetchEvictRootIds },
      get idlePrefetchNearRootIds() { return manager.idlePrefetch.idlePrefetchNearRootIds },
      get idlePrefetchActiveSweepRootId() {
        return manager.idlePrefetch.idlePrefetchActiveSweep?.blockId ?? null
      },
    })
    layoutProjectionRegistrars.set(
      this,
      (projection, hooks) => this.registerLayoutProjection(projection, hooks),
    )
    layoutProjectionUpdatePreparers.set(this, () => this.prepareLayoutProjectionUpdate())
    idlePrefetchHandoffListeners.set(this, new Set())
    idlePrefetchMeasurementReporters.set(
      this,
      rootIds => this.idlePrefetch.reportIdlePrefetchMeasurements(rootIds),
    )
    idlePrefetchInvalidators.set(
      this,
      reason => this.idlePrefetch.invalidateIdlePrefetch(reason, true),
    )
    idlePrefetchPendingMeasurementQueries.set(
      this,
      rootIds => rootIds.some(id =>
        this.idlePrefetch.idlePrefetchPendingMeasurementRootIds.has(id),
      ),
    )
    idlePrefetchPendingMeasurementReaders.set(
      this,
      rootIds => rootIds.filter(id =>
        this.idlePrefetch.idlePrefetchPendingMeasurementRootIds.has(id),
      ),
    )
  }

  get enabled(): boolean {
    return this.config.enabled
  }

  /** @internal Bounded read-only diagnostics for performance tooling and tests. */
  captureIdlePrefetchDiagnostics(): IdlePrefetchDiagnostics {
    const diagnostics = {
      ...this.idlePrefetch.captureIdlePrefetchDiagnostics(),
      virtualDocument: this.diagnostics.captureVirtualDocument(),
    }
    return diagnostics
  }

  init(scrollContainer: HTMLElement): void {
    if (!this.enabled || this.disposed || this.scrollContainer) return
    this.scrollContainer = scrollContainer
    this.syncNativeScrollAnchoring()
    this.ownerWindow = scrollContainer.ownerDocument.defaultView ?? window
    this.idlePrefetch.init(scrollContainer, this.ownerWindow)
    const ResizeObserverCtor = (this.ownerWindow as Window & typeof globalThis).ResizeObserver
    if (ResizeObserverCtor) {
      const observer = new ResizeObserverCtor(this.onResize)
      this.viewportResizeObserver = observer
      observer.observe(scrollContainer)
    }
    this.spacerLayer = new ProjectionSpacerLayer(this.doc.root.childrenRenderRef!.containerElement)
    this.rebuildModel(undefined, this.continuousHeights.continuousEstimateJournalSuspended)
    if (this.customLayoutProjection) {
      this.customProjectionValidationPending = true
    }
    this.markStructureRevisionSynchronized()
    this.unregisterSelectionAdapter = this.doc.selection.registerProjectionMountAdapter(this)
    this.unregisterPins = this.pins.subscribe(() => this.schedule())
    this.syncBlockViewLeases()
    this.syncFullDocumentViewLease()
    this.subscriptions.add(this.doc.model.structureChange$.subscribe(change => this.handleStructureChange(change)))
    if (this.doc.viewScale?.scale$) {
      this.subscriptions.add(this.doc.viewScale.scale$.subscribe(() => {
        this.idlePrefetch.invalidateIdlePrefetch('view-scale', true)
        this.schedule()
      }))
    }
    const objectSizing = this.doc.objectSizing
    if (objectSizing?.widthChange$) {
      this.subscriptions.add(
        objectSizing.widthChange$.subscribe(() => {
          this.idlePrefetch.invalidateIdlePrefetch('width', true)
          this.refreshModelEstimates()
        }),
      )
    }
    const layoutMetricsChange$ = this.doc.layoutMetrics?.change$
    if (layoutMetricsChange$) {
      this.subscriptions.add(
        layoutMetricsChange$.subscribe(() => {
          this.idlePrefetch.invalidateIdlePrefetch('layout-metrics', true)
          this.refreshModelEstimates()
        }),
      )
    }
    const contentChange$ = this.doc.model.contentChange$
    if (contentChange$) {
      this.subscriptions.add(
        contentChange$.subscribe(change => {
          this.idlePrefetch.invalidateIdlePrefetch('content', true)
          const stronglyInvalidRootIds = change.kinds?.includes('props')
            ? change.blockIds.filter(blockId => {
                const path = this.doc.model.getPath(blockId)
                if (!(path?.length === 2 &&
                  path[0] === this.doc.rootId &&
                  path[1] === blockId)) {
                  return false
                }
                return this.continuousHeights.refreshContinuousEstimateSemantics(blockId)
              })
            : []
          this.refreshModelEstimates(
            change.blockIds,
            change.kinds?.includes('props') ?? true,
            blockId => modelHeightEstimateAffectedByContentChange(
              this.doc,
              blockId,
              change,
            ),
            stronglyInvalidRootIds,
          )
        }),
      )
    }
    const revisionManager = this.doc.revisions
    if (revisionManager) {
      this.subscriptions.add(
        subscribeRevisionPresentationChange(revisionManager, change => {
          const affectedRootIds = change.blockIds.flatMap(blockId => {
            const path = this.doc.model.getPath(blockId)
            const rootId = path?.[0] === this.doc.rootId ? path[1] : undefined
            return rootId ? [rootId] : []
          })
          if (!affectedRootIds.length) return
          const uniqueRootIds = [...new Set(affectedRootIds)]
          this.idlePrefetch.invalidateIdlePrefetch('revision-presentation', true)
          this.refreshModelEstimates(
            uniqueRootIds,
            true,
            () => true,
            uniqueRootIds,
          )
        }),
      )
    }
    if (this.doc.themeChange$) {
      this.subscriptions.add(this.doc.themeChange$.subscribe(() => {
        this.idlePrefetch.invalidateIdlePrefetch('theme', true)
        if (!this.fullMountFallback) this.schedule()
      }))
    }
    this.subscriptions.add(
      this.doc.selection.changeObserve().subscribe((selection) => {
        const nextSelectionSnapshot = selection?.toJSON() ?? null
        const unchanged = this.idlePrefetchSelectionInitialized &&
          selectionPinSnapshotsEqual(this.selectionSnapshot, nextSelectionSnapshot)
        this.idlePrefetchSelectionInitialized = true
        if (unchanged && !this.idlePrefetch.idlePrefetchInvalidatedRootIds.size) {
          return
        }
        this.idlePrefetch.pauseIdlePrefetch('selection', true)
        this.projectionBlockIds = []
        this.pins.unpin('projection')
        this.selectionSnapshot = nextSelectionSnapshot
        this.syncSelectionPins()
        // Different objects in one placement layer share the same root pin.
        if (this.absolutePlacementRootIds.size) this.schedule()
        // A programmatic caret move within the same root leaves the flattened
        // pin set unchanged. It must still resume any mounted-root geometry
        // revalidation that pauseIdlePrefetch just cancelled.
        if (this.idlePrefetch.idlePrefetchInvalidatedRootIds.size && !this.fullMountFallback) {
          this.schedule()
        }
        this.idlePrefetch.armIdlePrefetch()
      }),
    )
    scrollContainer.addEventListener('scroll', this.onScroll, {passive: true})
    if (!this.viewportResizeObserver) {
      this.usesWindowResizeFallback = true
      this.ownerWindow?.addEventListener('resize', this.onResize, {passive: true})
    }
    if (this.config.idlePrefetch) {
      this.idlePrefetch.attachEventListeners(scrollContainer)
    }
    this.doc.yDoc?.on?.('afterAllTransactions', this.onAfterAllTransactions)
    this.navigation.resumePending()
    this.schedule()
  }

  dispose(): void {
    if (this.disposed) return
    this.disposed = true
    this.doc.yDoc?.off?.('afterAllTransactions', this.onAfterAllTransactions)
    this.pendingMountedSlotReplacementIds.clear()
    this.syncNativeScrollAnchoring()
    layoutProjectionRegistrars.delete(this)
    layoutProjectionUpdatePreparers.delete(this)
    idlePrefetchHandoffListeners.delete(this)
    idlePrefetchMeasurementReporters.delete(this)
    idlePrefetchInvalidators.delete(this)
    idlePrefetchPendingMeasurementQueries.delete(this)
    idlePrefetchPendingMeasurementReaders.delete(this)
    if (this.frame !== null) this.cancelFrame(this.frame)
    this.frame = null
    this.navigation.cancelBlockNavigation()
    this.idlePrefetch.disposeIdlePrefetch()
    this.scrollContainer?.removeEventListener('scroll', this.onScroll)
    if (this.usesWindowResizeFallback) {
      this.ownerWindow?.removeEventListener('resize', this.onResize)
      this.usesWindowResizeFallback = false
    }
    if (this.scrollContainer && this.config.idlePrefetch) {
      this.idlePrefetch.detachEventListeners(this.scrollContainer)
    }
    this.unregisterSelectionAdapter?.()
    this.unregisterPins?.()
    this.subscriptions.unsubscribe()
    this.viewportResizeObserver?.disconnect()
    this.viewportResizeObserver = null
    this.heightObserver.disconnect()
    try {
      this.customLayoutProjectionHooks?.beforeDeactivate?.()
    } catch (error) {
      this.doc.logger.warn('layoutProjectionCleanupError: ', error)
    }
    this.customLayoutProjectionSubscription?.unsubscribe()
    this.customLayoutProjectionSubscription = null
    this.customLayoutProjection = null
    this.customLayoutProjectionHooks = null
    this.customProjectionValidationPending = false
    this.customProjectionFailureCount = 0
    this.continuousHeights.reset()
    this.customProjectionHandoffInProgress = false
    this.continuousLayoutProjection.dispose()
    this.pins.clear()
    this.selectionSnapshot = null
    this.projectionBlockIds = []
    this.retainedRootIds.clear()
    this.pendingStructureAnchor = null
    this.pendingStructureAnchorSuppressed = false
    this.fullDocumentViewLeaseCount = 0
    this.blockViewLeases.clear()
    this.spacerLayer?.clear()
    this.scrollContainer = null
    this.ownerWindow = null
    this.lastPublishedMountedIds = []
    this.sparseRootReconcilePending = false
    this.reconciledWindow.clear()
    this.reconciledInvalidationRevision = -1
    this.viewChange$.complete()
  }

  ensureMounted(blockIds: readonly string[], signal: AbortSignal): void {
    if (signal.aborted || this.disposed) return
    this.projectionBlockIds = [...blockIds]
    const indices = this.resolveRootIndices(blockIds)
    this.pins.pin('projection', indices)
    this.mountRootIndices(indices, signal)
    if (!signal.aborted) this.mountRequestedPlacementObjects(blockIds)
  }

  /**
   * Synchronously materialize view capabilities for the current interaction.
   * The target is not pinned; a resulting selection or the viewport must take
   * ownership before the next reconciliation frame.
   */
  ensureViewMounted(blockIds: readonly string[]): void {
    if (!this.enabled || this.disposed) return
    const indices = this.expandVisibleSelectionSpanIndices(
      this.resolveRootIndices(blockIds),
    )
    this.mountRootIndices(indices)
    this.mountRequestedPlacementObjects(blockIds)
  }

  /**
   * Center a stable block ID in the virtual scroll viewport. The target's root
   * render unit is mounted transiently, then its real host geometry corrects
   * the estimated projected-layout jump.
   */
  scrollToBlock(blockId: string): Promise<boolean> {
    return this.navigation.scrollToBlock(blockId)
  }

  /**
   * Keep the root render units containing these stable block IDs mounted until
   * the returned idempotent release function is called.
   */
  acquireBlockViewLease(blockIds: readonly string[]): () => void {
    if (!this.enabled || this.disposed) return () => undefined
    const stableIds = [...new Set(blockIds)]
    if (!stableIds.length) return () => undefined
    if (!this.blockIds.length) this.rebuildModel()

    const leaseId = ++this.blockViewLeaseSequence
    this.blockViewLeases.set(leaseId, stableIds)
    try {
      this.syncBlockViewLeases()
    } catch (error) {
      this.blockViewLeases.delete(leaseId)
      try {
        this.syncBlockViewLeases()
        this.retainUnpinnedViewsBeforeInit()
      } catch (rollbackError) {
        this.doc.logger.warn('blockViewLeaseRollbackError: ', rollbackError)
      }
      throw error
    }

    let active = true
    return () => {
      if (!active) return
      active = false
      if (this.disposed) return
      this.blockViewLeases.delete(leaseId)
      this.syncBlockViewLeases()
      if (this.absolutePlacementRootIds.size) this.schedule()
      this.retainUnpinnedViewsBeforeInit()
    }
  }

  /**
   * Bind Schema/host-configured retention after a block view initializes.
   * Keep-alive activation waits for the current sparse-root mount transaction
   * to finish, preventing recursive mounting from Angular view hooks.
   */
  bindBlockViewRetention(context: BlockViewRetentionContext): () => void {
    if (!this.enabled || this.disposed) return () => undefined
    if (this.resolveBlockViewRetention(context) !== 'keep-alive') {
      return () => undefined
    }

    let active = true
    let releaseLease: (() => void) | null = null
    queueMicrotask(() => {
      if (!active || this.disposed) return
      try {
        if (!this.doc.model.exists(context.blockId) || !this.doc.vm.isMounted(context.blockId)) return
      } catch {
        return
      }
      try {
        releaseLease = this.acquireBlockViewLease([context.blockId])
      } catch (error) {
        this.doc.logger.warn('blockViewRetentionLeaseError: ', error)
      }
    })

    return () => {
      if (!active) return
      active = false
      try {
        releaseLease?.()
      } catch (error) {
        this.doc.logger.warn('blockViewRetentionLeaseReleaseError: ', error)
      }
      releaseLease = null
    }
  }

  /**
   * Keep every root render unit mounted for a view capability that requires
   * exact full-document geometry. The returned release function is idempotent.
   */
  acquireFullDocumentViewLease(): () => void {
    if (!this.enabled || this.disposed) return () => undefined
    const previousLeaseCount = this.fullDocumentViewLeaseCount
    this.fullDocumentViewLeaseCount++
    this.idlePrefetch.pauseIdlePrefetch('full-document-lease', true)
    try {
      if (!this.blockIds.length) this.rebuildModel()
      this.syncFullDocumentViewLease()
    } catch (error) {
      this.fullDocumentViewLeaseCount = previousLeaseCount
      if (!previousLeaseCount) {
        // The zero-lease branch only removes the full-document pin and
        // schedules sparse reconciliation; it performs no new mounts.
        try {
          this.syncFullDocumentViewLease()
        } catch (rollbackError) {
          this.doc.logger.warn('fullDocumentViewLeaseRollbackError: ', rollbackError)
        }
      } else {
        this.schedule()
      }
      throw error
    }

    let active = true
    return () => {
      if (!active) return
      active = false
      this.fullDocumentViewLeaseCount = Math.max(0, this.fullDocumentViewLeaseCount - 1)
      this.syncFullDocumentViewLease()
      this.idlePrefetch.armIdlePrefetch()
    }
  }

  /**
   * Install one exclusive custom vertical layout projection.
   *
   * @internal Pagination is currently the only package-internal owner. The
   * projection must expose stable blockIds matching the canonical root order.
   */
  private registerLayoutProjection(
    projection: VerticalLayoutProjection,
    hooks: LayoutProjectionRegistrationHooks = {},
  ): () => void {
    if (!this.enabled || this.disposed) return () => undefined
    this.idlePrefetch.invalidateIdlePrefetch('projection-activate', true)
    if (projection === this.continuousLayoutProjection) {
      throw new Error('Continuous layout projection is managed internally')
    }
    if (this.customLayoutProjection) {
      throw new Error('A custom layout projection is already registered')
    }

    // Pagination can be enabled from a host's initial-view input in the short
    // interval after the model/root exist but before virtualization.init()
    // installs the scroll container. Its projection is already canonical at
    // that point, while this manager's lazy model index is still empty.
    // Synchronize model-only state before strict validation; this does not
    // mount views or weaken genuinely stale projection detection.
    if (!this.blockIds.length) this.rebuildModel()
    this.validateProjection(projection)
    const anchor = this.pendingStructureAnchor ?? this.captureCurrentStructureAnchor()
    this.pendingStructureAnchor = anchor
    this.cancelScheduledReconcile()
    this.heightObserver.disconnect()
    // Suspend before owner hooks: pagination can synchronously mutate Yjs while
    // installing or rolling back its reversible DOM projection.
    this.continuousHeights.continuousEstimateJournalSuspended = true
    this.syncNativeScrollAnchoring()
    this.customProjectionHandoffInProgress = true
    if (!this.scrollContainer) this.continuousHeights.journalContinuousEstimateRefresh()
    try {
      hooks.beforeActivate?.()
      const nextBlockIds = [...this.doc.model.getChildrenIds(this.doc.rootId)]
      if (!arraysEqual(this.blockIds, nextBlockIds)) {
        if (this.scrollContainer) this.synchronizeRootModel(false)
        else this.rebuildModel(nextBlockIds)
      }
      this.validateProjection(projection)
      this.finishCustomProjectionHandoff()
    } catch (error) {
      try {
        hooks.beforeDeactivate?.()
      } catch (cleanupError) {
        this.doc.logger.warn('layoutProjectionCleanupError: ', cleanupError)
      }
      try {
        this.continuousHeights.flushContinuousEstimateJournal()
      } catch (replayError) {
        this.doc.logger.warn('continuousEstimateReplayError: ', replayError)
      } finally {
        this.continuousHeights.continuousEstimateJournalSuspended = false
        this.syncNativeScrollAnchoring()
        this.finishCustomProjectionHandoff()
        if (this.scrollContainer && !this.fullMountFallback) {
          this.syncHeightObserver()
        }
        this.schedule()
      }
      throw error
    }
    this.customLayoutProjection = projection
    this.customLayoutProjectionHooks = hooks
    this.layoutProjection = projection
    this.customProjectionValidationPending = false
    this.customProjectionFailureCount = 0
    const projectionSubscription = new Subscription()
    if (projection.willChange$) {
      projectionSubscription.add(projection.willChange$.subscribe(() => {
        if (this.customLayoutProjection !== projection || this.disposed) return
        this.pendingStructureAnchor ??= this.captureCurrentStructureAnchor()
        this.cancelScheduledReconcile()
      }))
    }
    projectionSubscription.add(projection.change$.subscribe(() => {
      if (this.customLayoutProjection !== projection || this.disposed) return
      this.customProjectionValidationPending = true
      this.schedule()
    }))
    this.customLayoutProjectionSubscription = projectionSubscription
    this.schedule()

    let active = true
    return () => {
      if (!active) return
      active = false
      if (this.customLayoutProjection !== projection || this.disposed) return
      this.deactivateCustomLayoutProjection()
    }
  }

  /** Capture against the published DOM before synchronous natural measurement removes page gaps. */
  private prepareLayoutProjectionUpdate(): () => void {
    const projection = this.customLayoutProjection
    if (!projection || this.disposed || !this.scrollContainer || this.customProjectionHandoffInProgress) {
      return () => undefined
    }
    const previousAnchor = this.pendingStructureAnchor
    const revision = projection.revision
    const hadScheduledReconcile = this.frame !== null
    const anchor = this.pendingStructureAnchor ??= this.captureCurrentStructureAnchor()
    this.cancelScheduledReconcile()
    this.customProjectionHandoffInProgress = true
    let released = false
    return () => {
      if (released) return
      released = true
      if (this.disposed || this.customLayoutProjection !== projection) return
      // An equal-geometry measurement rolls back its temporary DOM changes and
      // publishes no projection revision. Do not leave an unnecessary anchor
      // transaction behind on that frequent mounted-window path.
      if (projection.revision === revision && !previousAnchor && this.pendingStructureAnchor === anchor) {
        this.pendingStructureAnchor = null
      }
      this.finishCustomProjectionHandoff()
      if (hadScheduledReconcile || this.pendingStructureAnchor) this.schedule()
    }
  }

  /** @internal Resume sparse-root reconciliation after native IME releases the DOM. */
  settleCompositionView(): void {
    try {
      this.doc.vm._flushDeferredSparseRootOrder()
      // A structure-changing composition (gap/boundary/table materialization)
      // can leave a custom layout projection intentionally behind the model
      // until pagination recomputes after compositionend. Always schedule once
      // so a pending validation is resumed even when no DOM reorder was queued.
      this.schedule()
    } catch (error) {
      this.sparseRootReconcilePending = true
      this.handleReconcileFailure(error)
    }
  }

  private schedule(invalidateReconciliation = true): void {
    if (invalidateReconciliation) this.reconcileInvalidationRevision++
    if (this.disposed || this.frame !== null || !this.scrollContainer) return
    this.frame = this.requestFrame(() => {
      this.frame = null
      this.reconcile()
    })
  }

  private requestFrame(callback: FrameRequestCallback): number {
    return this.ownerWindow?.requestAnimationFrame(callback) ?? requestAnimationFrame(callback)
  }

  private cancelFrame(frame: number): void {
    if (this.ownerWindow) this.ownerWindow.cancelAnimationFrame(frame)
    else cancelAnimationFrame(frame)
  }

  private evictIdlePrefetchSweepViewIfUnowned(blockId: string): void {
    const flavour = this.doc.model.getFlavour(blockId)
    const defer = (reason: string) => this.idlePrefetch.recordIdlePrefetchTrace({
      phase: 'lease',
      kind: 'release-deferred',
      lane: 'sweep',
      rootId: blockId,
      flavour: typeof flavour === 'string' ? flavour : undefined,
      reason,
      epoch: this.idlePrefetch.idlePrefetchMeasurementEpoch,
    })
    if (!this.scrollContainer) {
      defer('missing-scroll-container')
      return
    }
    if (this.fullMountFallback) {
      defer('full-mount-fallback')
      return
    }
    if (this.fullDocumentViewLeaseCount > 0) {
      defer('full-document-lease')
      return
    }
    if (!this.doc.vm.isMounted(blockId)) {
      if (this.doc.vm.get(blockId)) defer('already-retained')
      return
    }
    if (!this.isLayoutProjectionGeometryReady()) {
      defer('geometry-not-ready')
      return
    }
    const index = this.indexById.get(blockId)
    if (index === undefined) {
      defer('missing-root')
      return
    }
    if (this.pins.snapshot().has(index)) {
      defer('owned-pin')
      return
    }
    const viewportHeight = this._visualToLayout(
      this.scrollContainer.clientHeight ||
        this.scrollContainer.getBoundingClientRect().height,
    )
    const viewport = calculateProjectedViewportRange(
      this.layoutProjection,
      this.getViewportTop(),
      viewportHeight,
      this.config.overscanViewports,
    )
    if (index >= viewport[0] && index <= viewport[1]) {
      defer('viewport')
      return
    }

    this.retainRootView(blockId)
    if (this.layoutProjection === this.continuousLayoutProjection) {
      this.syncHeightObserver()
    }
    this.syncSpacersFromMounted()
    this.publishViewChange()
  }

  private reconcile(): void {
    try {
      this.repairModelStateIfNeeded()
      if (
        !this.fullMountFallback &&
        !this.continuousHeights.continuousEstimateJournalSuspended &&
        this.layoutProjection === this.continuousLayoutProjection
      ) {
        this.continuousHeights.flushContinuousEstimateJournal()
      }
      this.reconcileFrame()
      this.reconcileFailureCount = 0
      this.fallbackMountFailureLogged = false
    } catch (error) {
      this.handleReconcileFailure(error)
    }
  }

  private reconcileFrame(): void {
    const invalidationRevision = this.reconcileInvalidationRevision
    if (this.doc.vm.hasDeferredSparseRootOrder) {
      // Safari may cancel native composition without dispatching compositionend.
      // Once the event layer releases DOM ownership, a stale input session must
      // not keep sparse order and viewport spacers frozen.
      if (this.doc.event.status.isComposing) return
      if (this.doc.vm._flushDeferredSparseRootOrder()) {
        this.sparseRootReconcilePending = true
      }
    }
    if (!this.scrollContainer) return
    if (this.customProjectionValidationPending) {
      // Pagination deliberately freezes its last stable projection for the
      // complete model-owned IME session. Gap/boundary/table composition may
      // synchronously change root order before that projection is allowed to
      // update, so the mismatch is expected and must not consume the bounded
      // corruption-fallback budget. Do not poll each frame; compositionend and
      // the eventual projection change both schedule reconciliation.
      if (this.isCustomProjectionValidationDeferred()) return
      try {
        this.validateProjection(this.layoutProjection)
        this.customProjectionValidationPending = false
        this.customProjectionFailureCount = 0
      } catch (error) {
        this.customProjectionFailureCount++
        if (this.customProjectionFailureCount < MAX_CUSTOM_PROJECTION_FAILURES) {
          this.schedule()
        } else {
          this.invalidateCustomLayoutProjection(error)
        }
        return
      }
    }
    // Caret reveal can write scrollTop in this same frame, before the browser
    // delivers its scroll event. Rebase before choosing the mounted window.
    this.pendingMountedSlotReplacementIds.clear()
    this.refreshStructureAnchorAfterScroll()
    const settledSparseRoot = this.sparseRootReconcilePending
    if (settledSparseRoot) {
      this.doc.vm._reconcileSparseRootChildren(this.blockIds)
      this.sparseRootReconcilePending = false
    }
    if (!this.blockIds.length) {
      this.pendingStructureAnchor = null
      this.pendingStructureAnchorSuppressed = false
      this.spacerLayer?.clear()
      this.publishViewChange()
      return
    }
    if (this.fullMountFallback) {
      // Full fallback is a canonical sparse-root repair followed by complete
      // mounting, not a wider virtual window. Clear stale geometry before any
      // mount can fail so an old spacer cannot leave the editor mostly blank.
      if (!settledSparseRoot) this.doc.vm._reconcileSparseRootChildren(this.blockIds)
      this.spacerLayer?.clear()
      this.heightObserver.disconnect()
    }
    const rootContainer = this.doc.root.childrenRenderRef!.containerElement
    const rootRect = rootContainer.getBoundingClientRect()
    const viewportRect = this.scrollContainer.getBoundingClientRect()
    const currentScrollTop = this._visualToLayout(
      Math.max(0, viewportRect.top - rootRect.top),
    )
    const layoutViewportHeight = this._visualToLayout(
      this.scrollContainer.clientHeight || viewportRect.height,
    )
    const structureRestore = this.pendingStructureAnchor
      ? restoreProjectedScrollAnchor(
          this.pendingStructureAnchor,
          (id) => this.indexById.get(id) ?? -1,
          this.layoutProjection,
          currentScrollTop,
          layoutViewportHeight,
        )
      : null
    const scrollTop = structureRestore?.scrollTop ?? currentScrollTop
    const viewportHeight = layoutViewportHeight
    const viewport = calculateProjectedViewportRange(
      this.layoutProjection,
      scrollTop,
      viewportHeight,
      this.config.overscanViewports,
    )
    this.diagnostics.cacheVirtualDocumentViewport(scrollTop, viewportHeight)
    this.idlePrefetch.handoffIdlePrefetchToViewport(viewport)
    const configuredPlacementOriginY = Number.parseFloat(
      rootContainer.style.getPropertyValue(
        '--bc-placement-content-origin-y',
      ),
    )
    const absoluteViewportTop = scrollTop - (
      Number.isFinite(configuredPlacementOriginY)
        ? configuredPlacementOriginY
        : 0
    )
    const absoluteTargets = this.absolutePlacementVisibility.visibleObjectIds(
      absoluteViewportTop, viewportHeight,
      viewportHeight * ABSOLUTE_PLACEMENT_OVERSCAN_VIEWPORTS,
    )
    this.appendPlacementTargets(absoluteTargets, this.projectionBlockIds)
    this.appendSelectionPlacementTargets(absoluteTargets)
    const navigationTask = this.navigation.activeTask
    if (navigationTask) this.appendPlacementTargets(absoluteTargets, [navigationTask.blockId])
    for (const ids of this.blockViewLeases.values()) this.appendPlacementTargets(absoluteTargets, ids)
    if (this.fullMountFallback || this.fullDocumentViewLeaseCount) {
      this.appendPlacementTargets(absoluteTargets, [...this.absolutePlacementRootIds])
    }
    const visibleAbsoluteLayouts = [...absoluteTargets.keys()]
    const mountIndices = new Set(this.pins.snapshot())
    visibleAbsoluteLayouts.forEach(id => {
      const index = this.indexById.get(id)
      if (index !== undefined) mountIndices.add(index)
    })
    let pinnedStructureAnchorForMeasurement = false
    if (
      this.pendingStructureAnchor &&
      this.getMountedAnchorHost(this.pendingStructureAnchor.blockId)
    ) {
      const anchorIndex = this.indexById.get(this.pendingStructureAnchor.blockId)
      if (
        anchorIndex !== undefined &&
        !mountIndices.has(anchorIndex) &&
        (anchorIndex < viewport[0] || anchorIndex > viewport[1])
      ) {
        mountIndices.add(anchorIndex)
        pinnedStructureAnchorForMeasurement = true
      }
    }
    const segments: RenderedSegment[] = this.fullMountFallback
      ? [[0, this.blockIds.length - 1]]
      : mergeToSegments(
          viewport,
          mountIndices,
          this.config.segmentMergeGap,
          this.blockIds.length,
          (start, end) => !this.idlePrefetch.hasIdlePrefetchPins() &&
            this.layoutProjection.rangeHeight(start, end) <=
              viewportHeight * SEGMENT_MERGE_MAX_VIEWPORT_RATIO,
        )
    const target = this.expandSegments(segments)
    const mountedRootIds = this.doc.vm.getMountedRootChildIds()
    // A layer can stay in the same root window while its individual objects change.
    let placementChanged = false
    for (const id of mountedRootIds) {
      if (!this.absolutePlacementRootIds.has(id)) continue
      placementChanged = this.doc.vm._mountPlacementChildren(id, absoluteTargets.get(id) ?? new Set()) || placementChanged
    }
    // Range lookup remains on every scroll frame. Once it resolves to the same
    // projection window and no non-scroll owner invalidated reconciliation,
    // avoid repeating component, observer and spacer DOM synchronization.
    if (!placementChanged && this.canSkipStableDomReconciliation(
      invalidationRevision,
      segments,
      visibleAbsoluteLayouts,
      mountedRootIds,
      settledSparseRoot,
    )) {
      this.doc.vm._releaseUnrenderedPlacementChildren()
      this.idlePrefetch.armIdlePrefetch()
      return
    }
    const mounted = new Set(mountedRootIds)

    mounted.forEach((id) => {
      if (!target.has(id)) this.retainRootView(id)
    })
    target.forEach((id) => {
      if (!mounted.has(id)) {
        this.mountRootView(id)
        if (this.absolutePlacementRootIds.has(id)) {
          placementChanged = this.doc.vm._mountPlacementChildren(id, absoluteTargets.get(id) ?? new Set()) || placementChanged
        }
      }
    })
    this.doc.vm._releaseUnrenderedPlacementChildren()
    this.syncRetainedRootViews()
    if (!this.fullMountFallback) {
      if (this.layoutProjection === this.continuousLayoutProjection) {
        this.syncHeightObserver()
      } else {
        this.heightObserver.disconnect()
      }
      this.spacerLayer?.sync(
        this.blockIds,
        segments,
        this.layoutProjection,
        (id) => this.doc.vm.get(id)?.instance.hostElement,
      )
    }
    this.idlePrefetch.scheduleIdlePrefetchRevalidation(
      [...this.idlePrefetch.idlePrefetchInvalidatedRootIds].filter(id =>
        target.has(id) && mounted.has(id),
      ),
    )
    this.restorePendingStructureAnchor(structureRestore)
    if (pinnedStructureAnchorForMeasurement) {
      this.schedule()
    }
    this.publishViewChange(placementChanged)
    this.rememberReconciledWindow(
      invalidationRevision,
      segments,
      visibleAbsoluteLayouts,
    )
    this.idlePrefetch.armIdlePrefetch()
  }

  private canSkipStableDomReconciliation(
    invalidationRevision: number,
    segments: readonly RenderedSegment[],
    visibleAbsoluteLayoutIds: readonly string[],
    mountedRootIds: readonly string[],
    settledSparseRoot: boolean,
  ): boolean {
    return !this.fullMountFallback &&
      !settledSparseRoot &&
      !this.pendingStructureAnchor &&
      !this.customProjectionValidationPending &&
      !this.navigation.activeTask &&
      this.reconcileFailureCount === 0 &&
      this.idlePrefetch.idlePrefetchInvalidatedRootIds.size === 0 &&
      this.reconciledInvalidationRevision === invalidationRevision &&
      this.reconciledWindow.matches(
        this.layoutProjection,
        segments,
        visibleAbsoluteLayoutIds,
        mountedRootIds,
      )
  }

  private rememberReconciledWindow(
    invalidationRevision: number,
    segments: readonly RenderedSegment[],
    visibleAbsoluteLayoutIds: readonly string[],
  ): void {
    this.reconciledInvalidationRevision = invalidationRevision
    this.reconciledWindow.remember(
      this.layoutProjection,
      segments,
      visibleAbsoluteLayoutIds,
    )
  }

  private rebuildModel(
    nextBlockIds?: readonly string[],
    journalRetainedEstimates = false,
  ): void {
    const previous = this.continuousHeights.captureRootHeights()
    this.blockIds = [...(nextBlockIds ?? this.doc.model.getChildrenIds(this.doc.rootId))]
    this.indexById = new Map(this.blockIds.map((id, index) => [id, index]))
    for (const id of [...this.idlePrefetch.idlePrefetchMeasuredEpochByRoot.keys()]) {
      if (!this.indexById.has(id)) this.idlePrefetch.idlePrefetchMeasuredEpochByRoot.delete(id)
    }
    for (const id of [...this.idlePrefetch.idlePrefetchPendingMeasurementRootIds]) {
      if (!this.indexById.has(id)) this.idlePrefetch.idlePrefetchPendingMeasurementRootIds.delete(id)
    }
    const nextSemantics = this.continuousHeights.rebuildRootHeights(previous)
    this.absolutePlacementRootIds = new Set(this.blockIds.filter(
      id => nextSemantics.get(id)?.flavour === 'placement-layout',
    ))
    this.continuousHeights.pruneContinuousEstimateJournal()
    // Registration may happen before init installs model subscriptions. A
    // second rebuild while the custom handoff is already suspended therefore
    // treats retained roots as dirty instead of trusting pre-hook provenance.
    if (journalRetainedEstimates && this.blockIds.length) {
      this.continuousHeights.journalContinuousEstimateRefresh()
    }
    this.absolutePlacementVisibility.rebuild(this.blockIds)
    this.continuousHeights.notifyModelRebuild()
  }

  private refreshModelEstimates(
    changedBlockIds?: readonly string[],
    refreshAbsoluteVisibility = changedBlockIds === undefined,
    shouldRefreshHeight: (blockId: string) => boolean = () => true,
    stronglyInvalidRootIds: readonly string[] = [],
  ): void {
    if (!this.scrollContainer || !this.blockIds.length) return
    if (
      changedBlockIds === undefined &&
      this.continuousHeights.continuousEstimateJournalSuspended
    ) {
      this.continuousHeights.journalContinuousEstimateRefresh()
      if (refreshAbsoluteVisibility && this.absolutePlacementRootIds.size) {
        this.absolutePlacementVisibility.rebuild([
          ...this.absolutePlacementRootIds,
        ])
        this.schedule()
      }
      return
    }
    const rootIds = changedBlockIds
      ? new Set(changedBlockIds.flatMap(blockId => {
          const path = this.doc.model.getPath(blockId)
          const rootId = path?.[0] === this.doc.rootId ? path[1] : undefined
          return rootId ? [rootId] : []
        }))
      : new Set(this.blockIds)
    const absoluteVisibilityChanged =
      refreshAbsoluteVisibility &&
      [...rootIds].some(
        blockId =>
          this.doc.model.getFlavour(blockId) === 'placement-layout',
      )
    if (absoluteVisibilityChanged) {
      this.absolutePlacementVisibility.rebuild([
        ...this.absolutePlacementRootIds,
      ])
    }
    const heightRootIds = [...rootIds].filter(shouldRefreshHeight)
    const heightRootIdSet = new Set(heightRootIds)
    const strongRootIds = stronglyInvalidRootIds.filter(
      id => heightRootIdSet.has(id),
    )
    if (this.continuousHeights.continuousEstimateJournalSuspended) {
      this.continuousHeights.journalContinuousEstimateRefresh(
        changedBlockIds === undefined ? undefined : heightRootIds,
        strongRootIds,
      )
    } else {
      this.applyCurrentModelEstimates(heightRootIds, strongRootIds)
    }
    if (absoluteVisibilityChanged) this.schedule()
  }

  private applyCurrentModelEstimates(
    rootIds: readonly string[],
    stronglyInvalidRootIds: readonly string[] = [],
  ): void {
    if (
      this.disposed ||
      !this.scrollContainer ||
      !rootIds.length ||
      this.layoutProjection !== this.continuousLayoutProjection
    ) {
      return
    }
    const applications = this.continuousHeights.prepareModelEstimateBatch(
      rootIds,
      stronglyInvalidRootIds,
    )
    if (!applications.some(application => application.geometryChanged)) {
      this.continuousHeights.commitModelEstimateBatch(applications)
      return
    }
    const viewportTop = this.getViewportTop()
    const anchor = captureProjectedScrollAnchor(
      this.blockIds,
      this.continuousLayoutProjection,
      viewportTop,
    )
    const changed = this.continuousHeights.commitModelEstimateBatch(applications)
    if (!changed) return
    this.continuousLayoutProjection.notifyChange()
    this.restoreContinuousMeasurementAnchor(anchor, viewportTop)
    this.schedule()
  }

  private resolveRootIndices(blockIds: readonly string[]): number[] {
    const indices = new Set<number>()
    for (const blockId of blockIds) {
      try {
        const index = this.resolveRootIndex(blockId)
        if (index !== undefined) indices.add(index)
      } catch {
        // Structure observation can lead selection/projection cleanup by one
        // turn. A stable ID deleted in that interval owns no render unit.
      }
    }
    return [...indices].sort((left, right) => left - right)
  }

  private resolveRootIndex(blockId: string): number | undefined {
    const path = this.doc.model.getPath(blockId)
    const rootChildId = path?.[0] === this.doc.rootId ? path[1] : undefined
    return rootChildId === undefined ? undefined : this.indexById.get(rootChildId)
  }

  private mountRootIndices(indices: readonly number[], signal?: AbortSignal): void {
    const shouldGuardNativeAnchor =
      !!this.scrollContainer &&
      !this.restoreNativeScrollAnchoring &&
      this.pendingStructureAnchor !== null &&
      !this.customProjectionHandoffInProgress &&
      !this.navigation.activeTask
    let mountedAny = false
    for (const index of indices) {
      if (signal?.aborted) break
      const id = this.blockIds[index]
      if (id !== undefined && !this.doc.vm.isMounted(id)) {
        this.mountRootView(id)
        mountedAny = true
      }
    }
    if (!mountedAny) return
    if (this.fullMountFallback) {
      this.spacerLayer?.clear()
      this.heightObserver.disconnect()
    } else {
      if (this.layoutProjection === this.continuousLayoutProjection) {
        this.syncHeightObserver()
      } else {
        this.heightObserver.disconnect()
      }
      // A structure transaction updates blockIds before a custom projection
      // owner can commit matching geometry. Selection may still synchronously
      // mount the inserted block, but stale range reads must wait for change$.
      if (this.isLayoutProjectionGeometryReady()) {
        this.syncSpacersFromMounted()
      }
    }
    this.publishViewChange()
    if (shouldGuardNativeAnchor && this.scrollContainer) {
      // Do not read scrollTop before mounting finishes: forcing layout while
      // the replaced host/page-gap hole is still open makes Blink's native CSS
      // scroll anchoring clamp or shift scrollTop. Flush only after the
      // replacement and its remapped page gap are both in the DOM.
      const expectedScrollTop = this.structureAnchorScrollTop
      void this.scrollContainer.getBoundingClientRect()
      if (Math.abs(this.scrollContainer.scrollTop - expectedScrollTop) > 0.5) {
        this.scrollContainer.scrollTop = expectedScrollTop
      }
    }
  }

  private expandVisibleSelectionSpanIndices(indices: number[]): number[] {
    if (
      indices.length < 2 ||
      this.fullMountFallback ||
      !this.scrollContainer ||
      !this.isLayoutProjectionGeometryReady()
    ) {
      return indices
    }
    const viewportHeight = this._visualToLayout(
      this.scrollContainer.clientHeight ||
        this.scrollContainer.getBoundingClientRect().height,
    )
    if (viewportHeight <= 0) return indices
    const viewport = calculateProjectedViewportRange(
      this.layoutProjection,
      this.getViewportTop(),
      viewportHeight,
      this.config.overscanViewports,
    )
    const visibleStart = Math.max(indices[0], viewport[0])
    const visibleEnd = Math.min(indices[indices.length - 1], viewport[1])
    if (visibleStart > visibleEnd) return indices
    const expanded = new Set(indices)
    for (let index = visibleStart; index <= visibleEnd; index++) {
      expanded.add(index)
    }
    return [...expanded].sort((left, right) => left - right)
  }

  private publishViewChange(force = false): void {
    const mountedRootIds = this.doc.vm.getMountedRootChildIds()
    if (!force && arraysEqual(this.lastPublishedMountedIds, mountedRootIds)) return
    const previousIds = this.lastPublishedMountedIds
    this.lastPublishedMountedIds = mountedRootIds
    if (force) {
      this.viewChange$.next({mountedRootIds: [...mountedRootIds]})
      return
    }
    const previousSet = new Set(previousIds)
    const nextSet = new Set(mountedRootIds)
    const changedRootIds: string[] = []
    for (const id of previousIds) {
      if (!nextSet.has(id)) changedRootIds.push(id)
    }
    for (const id of mountedRootIds) {
      if (!previousSet.has(id)) changedRootIds.push(id)
    }
    // Same IDs in a different order still require conservative reprojection.
    this.viewChange$.next(
      changedRootIds.length
        ? {mountedRootIds: [...mountedRootIds], changedRootIds}
        : {mountedRootIds: [...mountedRootIds]},
    )
  }

  private resolveSelectionIndices(selection: SelectionPinSnapshot): number[] {
    const endpoints = [
      this.resolveSelectionEndpoint(selection.anchor),
      this.resolveSelectionEndpoint(selection.head),
    ].filter((endpoint): endpoint is RootSelectionEndpoint => endpoint !== null)
    if (!endpoints.length) return []
    if (endpoints.length === 1) {
      return endpoints[0].fallbackIndex === null ? [] : [endpoints[0].fallbackIndex]
    }

    const [anchor, head] = endpoints
    if (anchor.order === head.order) {
      return uniqueValidIndices([anchor.fallbackIndex, head.fallbackIndex], this.blockIds.length)
    }

    const [start, end] = anchor.order < head.order ? [anchor, head] : [head, anchor]
    if (start.startIndex > end.endIndex) return []
    return uniqueValidIndices(
      [start.startIndex, end.endIndex],
      this.blockIds.length,
    )
  }

  private resolveSelectionEndpoint(point: ISelectionPointJSON): RootSelectionEndpoint | null {
    if (point.type === 'boundary' && point.blockId === this.doc.rootId) {
      const index = clampBoundaryIndex(point.index, this.blockIds.length)
      return {
        order: index * 2,
        startIndex: index,
        endIndex: index - 1,
        fallbackIndex: nearestRootIndex(index, this.blockIds.length),
      }
    }

    const [index] = this.resolveRootIndices([point.blockId])
    if (index === undefined) return null
    return {
      order: index * 2 + 1,
      startIndex: index,
      endIndex: index,
      fallbackIndex: index,
    }
  }

  private syncSelectionPins(): void {
    if (!this.selectionSnapshot) {
      this.pins.unpin('selection')
      return
    }
    this.pins.pin('selection', this.resolveSelectionIndices(this.selectionSnapshot))
  }

  private handleStructureChange(
    change?: Pick<
      IBlockModelStructureChange,
      'affectedRootIds' | 'affectedParentIds'
    >,
  ): void {
    try {
      this.idlePrefetch.invalidateIdlePrefetch('structure', true)
      this.synchronizeRootModel(false)
      if (change?.affectedRootIds?.length) {
        const estimateRootIds = this.structureEstimateRootIds(
          change,
          change.affectedRootIds,
        )
        // Nested structure invalidates the owning render unit's old DOM
        // measurement. A pure root-level insert/delete/reorder changes only
        // order and must not downgrade surviving measured paragraphs.
        this.refreshModelEstimates(
          estimateRootIds,
          true,
          () => true,
          estimateRootIds,
        )
      }
      this.schedule()
    } catch (error) {
      this.handleReconcileFailure(error)
    }
  }

  private structureEstimateRootIds(
    change: Pick<IBlockModelStructureChange, 'affectedParentIds'>,
    affectedRootIds: readonly string[],
  ): readonly string[] {
    const parentIds = change.affectedParentIds ?? []
    if (!parentIds.length) return affectedRootIds

    const rootIds = new Set<string>()
    for (const parentId of parentIds) {
      if (parentId === this.doc.rootId) continue
      const path = this.doc.model.getPath(parentId)
      const rootId = path?.[0] === this.doc.rootId ? path[1] : undefined
      if (!rootId) return affectedRootIds
      rootIds.add(rootId)
    }
    return [...rootIds]
  }

  private synchronizeRootModel(force: boolean): boolean {
    const nextBlockIds = [...this.doc.model.getChildrenIds(this.doc.rootId)]
    // Keep the canonical sparse-root repair pending across any later failure
    // in this synchronization pass. A retry may otherwise repair only the
    // model index while leaving the Angular root order stale.
    this.sparseRootReconcilePending = true
    if (!force && arraysEqual(this.blockIds, nextBlockIds)) {
      // Nested blocks can move between existing root render units without
      // changing the direct-root list. Every stable-ID owner must follow them.
      this.absolutePlacementVisibility.rebuild(nextBlockIds)
      this.syncStableViewPins()
      this.markStructureRevisionSynchronized()
      return false
    }

    const previousBlockIds = this.blockIds
    const nextIndexById = new Map(nextBlockIds.map((id, index) => [id, index]))
    if (this.pendingStructureAnchorSuppressed) {
      const previousLeadingId = previousBlockIds[0]
      if (previousLeadingId !== undefined && (nextIndexById.get(previousLeadingId) ?? 0) > 0) {
        this.pendingStructureAnchorSuppressed = false
      }
    }
    const hadPendingAnchor = this.pendingStructureAnchor !== null
    if (!this.pendingStructureAnchor && !this.pendingStructureAnchorSuppressed) {
      this.pendingStructureAnchor = this.captureCurrentStructureAnchor()
    }
    const previousAnchor = this.pendingStructureAnchor
    const previousAnchorIndex = previousAnchor
      ? previousBlockIds.indexOf(previousAnchor.blockId)
      : -1
    const fallbackAnchor =
      previousAnchor && !nextIndexById.has(previousAnchor.blockId)
        ? this.resolveSurvivingStructureAnchor(
            previousBlockIds,
            previousAnchorIndex,
            nextBlockIds,
            nextIndexById,
            previousAnchor,
            hadPendingAnchor,
          )
        : undefined
    this.queueMountedSlotReplacements(previousBlockIds, nextBlockIds, nextIndexById)

    this.rebuildModel(nextBlockIds)
    if (this.customLayoutProjection) {
      this.customProjectionValidationPending = true
    }
    this.pruneRetainedRootViews()
    if (fallbackAnchor !== undefined) {
      this.pendingStructureAnchor = fallbackAnchor
      if (fallbackAnchor === null) {
        this.pendingStructureAnchorSuppressed = true
      }
    }

    this.syncStableViewPins()
    this.syncFullDocumentViewLease()
    this.markStructureRevisionSynchronized()
    if (typeof this.doc.yDoc?.on !== 'function') {
      this.flushPendingMountedSlotReplacements()
    }
    return true
  }

  private queueMountedSlotReplacements(
    previousBlockIds: readonly string[],
    nextBlockIds: readonly string[],
    nextIndexById: ReadonlyMap<string, number>,
  ): void {
    if (!this.enabled || this.disposed || !this.lastPublishedMountedIds.length) return
    if (!this.lastPublishedMountedIds.some(id => !nextIndexById.has(id))) return

    const prevMounted = new Set(this.lastPublishedMountedIds)
    const prevSet = new Set(previousBlockIds)
    let p = 0
    let n = 0
    while (p < previousBlockIds.length && n < nextBlockIds.length) {
      if (previousBlockIds[p] === nextBlockIds[n]) {
        p++
        n++
        continue
      }
      let pEnd = p
      while (pEnd < previousBlockIds.length && !nextIndexById.has(previousBlockIds[pEnd]!)) pEnd++
      const anchorId = previousBlockIds[pEnd]
      const nEnd = anchorId !== undefined ? (nextIndexById.get(anchorId) ?? nextBlockIds.length) : nextBlockIds.length
      if (nEnd < n) break

      let mountedRemoved = 0
      let firstOffset = -1
      for (let i = p; i < pEnd; i++) {
        if (prevMounted.has(previousBlockIds[i]!)) {
          mountedRemoved++
          if (firstOffset < 0) firstOffset = i - p
        }
      }
      if (mountedRemoved > 0 && nEnd > n) {
        const inserted = nEnd - n
        const oneToOne = inserted === pEnd - p
        const limit = oneToOne ? inserted : Math.min(inserted, Math.max(mountedRemoved, 2))
        const start = oneToOne ? 0 : Math.min(firstOffset, Math.max(0, inserted - limit))
        for (let offset = 0; offset < limit; offset++) {
          const candidate = nextBlockIds[n + start + offset]
          if (candidate && !prevSet.has(candidate) && (!oneToOne || prevMounted.has(previousBlockIds[p + offset]!))) {
            this.pendingMountedSlotReplacementIds.add(candidate)
          }
        }
      }
      p = pEnd
      n = nEnd
    }
  }

  private flushPendingMountedSlotReplacements(): void {
    if (!this.pendingMountedSlotReplacementIds.size || !this.enabled || this.disposed) return
    const liveIds = [...this.pendingMountedSlotReplacementIds].filter(id => this.indexById.has(id))
    if (!liveIds.length) {
      this.pendingMountedSlotReplacementIds.clear()
      return
    }
    const rootChildren = this.doc.root?.childrenIds
    if (Array.isArray(rootChildren) && !liveIds.every(id => rootChildren.includes(id))) {
      return
    }
    this.pendingMountedSlotReplacementIds.clear()
    this.mountRootIndices(this.resolveRootIndices(liveIds))
  }

  private syncStableViewPins(): void {
    this.syncSelectionPins()
    this.pins.pin('projection', this.resolveRootIndices(this.projectionBlockIds))
    this.navigation.syncBlockNavigationPin()
    this.syncBlockViewLeases()
  }

  private repairModelStateIfNeeded(): void {
    if (!this.hasModelStateMismatch()) return
    this.synchronizeRootModel(true)
    if (this.hasModelStateMismatch()) {
      throw new Error('virtualization model state remained inconsistent after rebuild')
    }
  }

  private hasModelStateMismatch(): boolean {
    return this.heights.length !== this.blockIds.length ||
      this.indexById.size !== this.blockIds.length ||
      this.synchronizedStructureRevision !== this.readStructureRevision()
  }

  private readStructureRevision(): number {
    const revision = this.doc.model.structureRevision
    return Number.isInteger(revision) && revision >= 0
      ? revision
      : this.synchronizedStructureRevision
  }

  private markStructureRevisionSynchronized(): void {
    this.synchronizedStructureRevision = this.readStructureRevision()
  }

  private handleReconcileFailure(error: unknown): void {
    if (this.disposed) return
    this.reconcileFailureCount++

    if (this.fullMountFallback) {
      if (!this.fallbackMountFailureLogged) {
        this.fallbackMountFailureLogged = true
        this.doc.logger.warn('virtualizationFullMountError: ', error)
      }
      if (this.reconcileFailureCount < MAX_RECONCILE_FAILURES) this.schedule()
      return
    }

    if (this.reconcileFailureCount === 1) {
      this.doc.logger.warn('virtualizationReconcileError: ', error)
    }

    if (this.reconcileFailureCount < MAX_RECONCILE_FAILURES) {
      this.schedule()
      return
    }

    this.fullMountFallback = true
    this.syncNativeScrollAnchoring()
    this.idlePrefetch.pauseIdlePrefetch('full-mount-fallback', true)
    this.reconcileFailureCount = 0
    this.fallbackMountFailureLogged = false
    this.continuousHeights.clearContinuousEstimateJournal()
    this.pendingStructureAnchor = null
    this.spacerLayer?.clear()
    this.heightObserver.disconnect()
    this.doc.logger.warn('virtualizationFallbackToFullMount: ', error)
    this.doc.messageService?.warn?.(FULL_MOUNT_FALLBACK_MESSAGE)
    this.schedule()
  }

  private appendSelectionPlacementTargets(targets: Map<string, Set<string>>): void {
    const selection = this.selectionSnapshot
    if (!selection) return
    const {anchor, head} = selection
    if (anchor.type === 'boundary' && head.type === 'boundary' && anchor.blockId === head.blockId &&
      this.absolutePlacementRootIds.has(anchor.blockId)) {
      const children = this.doc.model.getChildrenIds(anchor.blockId)
      const a = clampBoundaryIndex(anchor.index, children.length)
      const h = clampBoundaryIndex(head.index, children.length)
      const start = Math.min(a, h)
      const end = Math.max(a, h)
      // Boundary DOM projection also needs the adjacent hosts at both endpoints.
      this.appendPlacementTargets(targets, children.slice(Math.max(0, start - 1), Math.min(children.length, end + 1)))
      return
    }
    this.appendPlacementTargets(targets, [anchor.blockId, head.blockId].filter(id => id !== this.doc.rootId))
  }

  private appendPlacementTargets(targets: Map<string, Set<string>>, blockIds: readonly string[]): void {
    for (const id of blockIds) {
      let path: readonly string[] | null
      try {
        path = this.doc.model.getPath(id)
      } catch {
        // Selection/navigation/leases may outlive deletion until transaction cleanup.
        continue
      }
      if (!path || path[0] !== this.doc.rootId || !this.absolutePlacementRootIds.has(path[1])) continue
      const layoutId = path[1]
      let ids = targets.get(layoutId)
      if (!ids) targets.set(layoutId, ids = new Set())
      if (path.length === 2) {
        for (const childId of this.doc.model.getChildrenIds(layoutId)) ids.add(childId)
      } else if (path[2]) ids.add(path[2])
    }
  }

  private mountRequestedPlacementObjects(blockIds: readonly string[]): void {
    const targets = new Map<string, Set<string>>()
    this.appendPlacementTargets(targets, blockIds)
    let changed = false
    for (const [layoutId, ids] of targets) {
      changed = this.doc.vm._mountPlacementChildren(layoutId, ids, true) || changed
    }
    if (changed) {
      this.publishViewChange(true)
      this.schedule()
    }
  }

  private syncBlockViewLeases(): void {
    const indices = new Set<number>()
    for (const blockIds of this.blockViewLeases.values()) {
      for (const blockId of blockIds) {
        try {
          const index = this.resolveRootIndex(blockId)
          if (index !== undefined) indices.add(index)
        } catch {
          // A structure event can precede the component destroy hook that
          // releases a deleted block's lease. Missing stable IDs are inert.
        }
      }
    }
    const ordered = [...indices].sort((left, right) => left - right)
    if (!ordered.length) {
      this.pins.unpin(BLOCK_VIEW_LEASE_PIN)
      return
    }
    this.pins.pin(BLOCK_VIEW_LEASE_PIN, ordered)
    this.mountRootIndices(ordered)
    for (const ids of this.blockViewLeases.values()) this.mountRequestedPlacementObjects(ids)
  }

  private resolveBlockViewRetention(
    context: BlockViewRetentionContext,
  ): 'virtual' | 'keep-alive' {
    const resolver = this.config.resolveViewRetention
    if (!resolver) return context.schemaRetention

    let resolved: ReturnType<typeof resolver>
    try {
      resolved = resolver(context)
    } catch (error) {
      this.doc.logger.warn('viewRetentionResolverError: ', error)
      return context.schemaRetention
    }
    if (resolved === undefined) return context.schemaRetention
    if (resolved === 'virtual' || resolved === 'keep-alive') return resolved
    this.doc.logger.warn('viewRetentionResolverError: invalid policy', resolved)
    return context.schemaRetention
  }

  private retainUnpinnedViewsBeforeInit(): void {
    if (this.scrollContainer) return
    const pinnedIds = new Set(
      [...this.pins.snapshot()]
        .map(index => this.blockIds[index])
        .filter((id): id is string => id !== undefined),
    )
    this.doc.vm.getMountedRootChildIds().forEach(id => {
      if (!pinnedIds.has(id)) this.retainRootView(id)
    })
    this.publishViewChange()
  }

  private syncFullDocumentViewLease(): void {
    if (this.disposed) return
    if (!this.fullDocumentViewLeaseCount || !this.blockIds.length) {
      this.pins.unpin('full-document-view')
      if (!this.scrollContainer) {
        this.doc.vm.getMountedRootChildIds().forEach(id => this.retainRootView(id))
        this.publishViewChange()
        return
      }
      this.schedule()
      return
    }

    const indices = this.blockIds.map((_, index) => index)
    this.pins.pin('full-document-view', indices)
    this.mountRootIndices(indices)
    this.mountRequestedPlacementObjects([...this.absolutePlacementRootIds])
  }

  private mountRootView(id: string): void {
    this.retainedRootIds.delete(id)
    this.idlePrefetch.idlePrefetchInvalidatedRootIds.delete(id)
    this.idlePrefetch.idlePrefetchRevalidationRootIds.delete(id)
    this.doc.vm.mountRootChild(id)
  }

  private retainRootView(id: string): void {
    const component = this.doc.vm.retainRootChild(id)
    if (!component) {
      if (this.idlePrefetch.idlePrefetchEvictRootIds.has(id)) {
        this.idlePrefetch.recordIdlePrefetchTrace({
          phase: 'lease',
          kind: 'release-deferred',
          lane: 'sweep',
          rootId: id,
          reason: 'retain-failed',
          epoch: this.idlePrefetch.idlePrefetchMeasurementEpoch,
        })
      }
      return
    }

    if (this.idlePrefetch.idlePrefetchEvictRootIds.delete(id)) {
      this.retainedRootIds.delete(id)
      if (this.doc.vm.destroyRetainedRootChild(id)) {
        const flavour = this.doc.model.getFlavour(id)
        this.idlePrefetch.recordIdlePrefetchTrace({
          phase: 'component',
          kind: 'component-destroyed',
          lane: 'sweep',
          rootId: id,
          flavour: typeof flavour === 'string' ? flavour : undefined,
          epoch: this.idlePrefetch.idlePrefetchMeasurementEpoch,
        })
        return
      }
      const flavour = this.doc.model.getFlavour(id)
      this.idlePrefetch.recordIdlePrefetchTrace({
        phase: 'lease',
        kind: 'release-deferred',
        lane: 'sweep',
        rootId: id,
        flavour: typeof flavour === 'string' ? flavour : undefined,
        reason: 'destroy-rejected',
        epoch: this.idlePrefetch.idlePrefetchMeasurementEpoch,
      })
    }

    this.retainedRootIds.delete(id)
    this.retainedRootIds.set(id, true)
    this.trimRetainedRootViews()
  }

  private syncRetainedRootViews(): void {
    const retained = new Set(this.doc.vm.getRetainedRootChildIds())
    for (const id of [...this.retainedRootIds.keys()]) {
      if (!retained.has(id)) this.retainedRootIds.delete(id)
    }
    for (const id of retained) {
      if (!this.retainedRootIds.has(id)) this.retainedRootIds.set(id, true)
    }
    this.trimRetainedRootViews()
  }

  private trimRetainedRootViews(): void {
    while (this.retainedRootIds.size > this.config.retainedViewLimit) {
      const oldestId = this.retainedRootIds.keys().next().value as string | undefined
      if (oldestId === undefined) break
      this.retainedRootIds.delete(oldestId)
      this.doc.vm.destroyRetainedRootChild(oldestId)
    }
  }

  private pruneRetainedRootViews(): void {
    for (const id of [...this.idlePrefetch.idlePrefetchInvalidatedRootIds]) {
      if (!this.indexById.has(id)) this.idlePrefetch.idlePrefetchInvalidatedRootIds.delete(id)
    }
    for (const id of [...this.idlePrefetch.idlePrefetchRevalidationRootIds]) {
      if (!this.indexById.has(id)) this.idlePrefetch.idlePrefetchRevalidationRootIds.delete(id)
    }
    for (const id of [...this.idlePrefetch.idlePrefetchEvictRootIds]) {
      if (!this.indexById.has(id)) this.idlePrefetch.idlePrefetchEvictRootIds.delete(id)
    }
    for (const id of [...this.retainedRootIds.keys()]) {
      if (this.indexById.has(id)) continue
      this.retainedRootIds.delete(id)
      this.doc.vm.destroyRetainedRootChild(id)
    }
  }

  private getMountedAnchorHost(blockId: string): HTMLElement | null {
    if (!this.doc.vm.isMounted(blockId)) return null
    const host = this.doc.vm.get(blockId)?.instance.hostElement ?? null
    if (!host?.parentElement) return null
    const rootContainer = this.doc.root.childrenRenderRef?.containerElement
    if (rootContainer && host.parentElement !== rootContainer) return null
    return host
  }

  private captureStructureAnchorForPreviousIndex(
    previousBlockIds: readonly string[],
    index: number,
    referenceAnchor: ScrollAnchorSnapshot,
    previousAnchorIndex: number,
    preserveReferenceCoordinate: boolean,
  ): ScrollAnchorSnapshot | null {
    const blockId = previousBlockIds[index]
    if (blockId === undefined || !this.scrollContainer) return null
    if (
      preserveReferenceCoordinate &&
      previousAnchorIndex >= 0 &&
      previousAnchorIndex < this.layoutProjection.length &&
      index >= 0 &&
      index < this.layoutProjection.length
    ) {
      const delta = this._layoutToVisual(
        this.layoutProjection.contentOffsetAt(index) -
          this.layoutProjection.contentOffsetAt(previousAnchorIndex),
      )
      return {
        blockId,
        relativeOffset: referenceAnchor.relativeOffset + delta,
      }
    }

    const host = this.getMountedAnchorHost(blockId)
    if (host) {
      const relativeOffset =
        host.getBoundingClientRect().top -
        this.scrollContainer.getBoundingClientRect().top
      if (Number.isFinite(relativeOffset)) {
        return {blockId, relativeOffset}
      }
    }
    if (index < 0 || index >= this.layoutProjection.length) return null
    return {
      blockId,
      relativeOffset: this.getProjectedAnchorVisualOffset(index),
    }
  }

  private resolveSurvivingStructureAnchor(
    previousBlockIds: readonly string[],
    previousAnchorIndex: number,
    nextBlockIds: readonly string[],
    nextIndexById: ReadonlyMap<string, number>,
    previousAnchor: ScrollAnchorSnapshot,
    preserveReferenceCoordinate: boolean,
  ): ScrollAnchorSnapshot | null {
    if (previousAnchorIndex < 0) return null

    // Prefer an ancestor sibling strictly above the replaced/deleted anchor so
    // in-place block conversions and height growth at/below the anchor never
    // pull the scroll position downward onto the following block.
    for (let index = previousAnchorIndex - 1; index >= 0; index--) {
      const candidateId = previousBlockIds[index]
      if (candidateId !== undefined && nextIndexById.has(candidateId)) {
        return this.captureStructureAnchorForPreviousIndex(
          previousBlockIds,
          index,
          previousAnchor,
          previousAnchorIndex,
          preserveReferenceCoordinate,
        )
      }
    }

    // Nothing above index 0 existed before; replacing or deleting the leading
    // root block must leave the current scroll offset untouched.
    if (previousAnchorIndex === 0) return null

    for (
      let index = previousAnchorIndex + 1;
      index < previousBlockIds.length;
      index++
    ) {
      const candidateId = previousBlockIds[index]
      if (candidateId === undefined) continue
      const nextIndex = nextIndexById.get(candidateId)
      if (nextIndex === undefined) continue
      if (nextIndex > 0) {
        const replacementId =
          nextBlockIds[Math.min(previousAnchorIndex, nextIndex - 1)]
        return replacementId
          ? {blockId: replacementId, relativeOffset: previousAnchor.relativeOffset}
          : null
      }
      return this.captureStructureAnchorForPreviousIndex(
        previousBlockIds,
        index,
        previousAnchor,
        previousAnchorIndex,
        preserveReferenceCoordinate,
      )
    }

    return null
  }

  private captureCurrentStructureAnchor(): ScrollAnchorSnapshot | null {
    if (!this.scrollContainer) return null
    this.structureAnchorScrollTop = this.scrollContainer.scrollTop
    const snapshot = captureProjectedScrollAnchor(
      this.blockIds,
      this.layoutProjection,
      this.getViewportTop(),
    )
    if (!snapshot) return null

    const host = this.getMountedAnchorHost(snapshot.blockId)
    if (!host) {
      const index = this.indexById.get(snapshot.blockId)
      if (index === undefined || index < 0 || index >= this.layoutProjection.length) {
        return snapshot
      }
      return {
        blockId: snapshot.blockId,
        relativeOffset: this.getProjectedAnchorVisualOffset(index),
      }
    }
    const relativeOffset = host.getBoundingClientRect().top - this.scrollContainer.getBoundingClientRect().top
    return Number.isFinite(relativeOffset) ? {...snapshot, relativeOffset} : snapshot
  }

  private getProjectedAnchorVisualOffset(index: number): number {
    const contentOffset = this.layoutProjection.contentOffsetAt(index)
    if (!this.scrollContainer) return this._layoutToVisual(contentOffset)
    const rootContainer = this.doc.root.childrenRenderRef?.containerElement
    if (!rootContainer) {
      return this._layoutToVisual(contentOffset - this.getViewportTop())
    }
    const leadingInset = this.getRootContentLeadingInset(rootContainer)
    const visualOffset =
      rootContainer.getBoundingClientRect().top -
      this.scrollContainer.getBoundingClientRect().top +
      this._layoutToVisual(leadingInset + contentOffset)
    return Number.isFinite(visualOffset)
      ? visualOffset
      : this._layoutToVisual(contentOffset - this.getViewportTop())
  }

  private getRootContentLeadingInset(rootContainer: HTMLElement): number {
    const view = rootContainer.ownerDocument?.defaultView
    const style =
      view && rootContainer.isConnected
        ? view.getComputedStyle(rootContainer)
        : null
    const borderTop =
      Number.parseFloat(style?.borderTopWidth || rootContainer.style.borderTopWidth) || 0
    const paddingTop =
      Number.parseFloat(style?.paddingTop || rootContainer.style.paddingTop) || 0
    return borderTop + paddingTop
  }

  private refreshStructureAnchorAfterScroll(): void {
    if (
      this.pendingStructureAnchor &&
      this.scrollContainer &&
      !this.navigation.activeTask &&
      !this.customProjectionHandoffInProgress &&
      Math.abs(this.scrollContainer.scrollTop - this.structureAnchorScrollTop) > 0.5
    ) {
      this.pendingStructureAnchor = this.captureCurrentStructureAnchor()
    }
  }

  private finishCustomProjectionHandoff(): void {
    // Projection hooks can shrink the DOM and clamp scrollTop themselves.
    // Preserve their old-coordinate anchor; only later viewport movement wins.
    this.structureAnchorScrollTop = this.scrollContainer?.scrollTop ?? 0
    this.customProjectionHandoffInProgress = false
  }

  private restorePendingStructureAnchor(
    estimated: ReturnType<typeof restoreProjectedScrollAnchor>,
  ): void {
    const snapshot = this.pendingStructureAnchor
    this.pendingStructureAnchor = null
    this.pendingStructureAnchorSuppressed = false
    if (!snapshot || !this.scrollContainer || !estimated) return

    const host = this.getMountedAnchorHost(snapshot.blockId)
    const measuredCorrection = host
      ? host.getBoundingClientRect().top - this.scrollContainer.getBoundingClientRect().top - snapshot.relativeOffset
      : Number.NaN
    const correction = Number.isFinite(measuredCorrection)
      ? measuredCorrection
      : this._layoutToVisual(estimated.correctionPx)
    if (Math.abs(correction) < 0.5) return

    if (this.config.idlePrefetch) {
      pushBoundedSample(
        this.idlePrefetch.idlePrefetchAnchorCorrections,
        Math.abs(this._visualToLayout(correction)),
      )
    }
    this.scrollContainer.scrollTop += correction
    this.schedule()
  }

  private expandSegments(segments: readonly RenderedSegment[]): Set<string> {
    const ids = new Set<string>()
    segments.forEach(([start, end]) => {
      for (let index = start; index <= end; index++) ids.add(this.blockIds[index])
    })
    return ids
  }

  private syncSpacersFromMounted(): void {
    const indices = this.doc.vm
      .getMountedRootChildIds()
      .map((id) => this.indexById.get(id))
      .filter((index): index is number => index !== undefined)
      .sort((left, right) => left - right)
    const segments: RenderedSegment[] = []
    for (const index of indices) {
      const last = segments[segments.length - 1]
      if (last && index === last[1] + 1) segments[segments.length - 1] = [last[0], index]
      else segments.push([index, index])
    }
    this.spacerLayer?.sync(
      this.blockIds,
      segments,
      this.layoutProjection,
      (id) => this.doc.vm.get(id)?.instance.hostElement,
    )
  }

  private isLayoutProjectionGeometryReady(): boolean {
    return this.layoutProjection === this.continuousLayoutProjection ||
      !this.customProjectionValidationPending
  }

  private syncHeightObserver(): void {
    this.heightObserver.sync(this.doc.vm.getMountedRootChildIds(), (id) => this.doc.vm.get(id)?.instance.hostElement)
  }

  private applyObservedMeasurements(measurements: HeightMeasurement[]): void {
    if (
      this.disposed ||
      !this.scrollContainer ||
      !measurements.length ||
      this.continuousHeights.continuousEstimateJournalSuspended ||
      this.layoutProjection !== this.continuousLayoutProjection
    ) {
      return
    }
    const acceptedMeasurements = measurements.filter(
      ([id]) => !this.idlePrefetch.idlePrefetchInvalidatedRootIds.has(id),
    )
    if (!acceptedMeasurements.length) return
    const viewportTop = this.getViewportTop()
    const anchor = captureProjectedScrollAnchor(
      this.blockIds,
      this.layoutProjection,
      viewportTop,
    )
    const shouldCaptureIdlePrefetchTrace =
      this.config.idlePrefetch &&
      this.idlePrefetch.idlePrefetchPendingMeasurementRootIds.size > 0
    let idlePrefetchTraceDetails:
      Map<string, IdlePrefetchMeasurementTraceDetails> | undefined
    let changed = false
    acceptedMeasurements.forEach(([id, height]) => {
      const index = this.indexById.get(id)
      if (index === undefined) return
      if (
        shouldCaptureIdlePrefetchTrace &&
        this.idlePrefetch.idlePrefetchPendingMeasurementRootIds.has(id)
      ) {
        idlePrefetchTraceDetails ??=
          new Map<string, IdlePrefetchMeasurementTraceDetails>()
        idlePrefetchTraceDetails.set(id, {
          estimatedHeight: this.heights.get(index),
          measuredHeight: height,
        })
      }
      const previous = this.continuousHeights.continuousHeightProvenance.get(id) ?? {
        previousModelDriven: false,
        hasMeasuredHeight: false,
        measurementFresh: false,
      }
      if (
        !previous.measurementFresh &&
        (this.idlePrefetch.idlePrefetchNearRootIds.has(id) ||
          this.idlePrefetch.idlePrefetchActiveSweep?.blockId === id)
      ) {
        pushBoundedSample(
          this.idlePrefetch.idlePrefetchEstimateErrors,
          Math.abs(this.heights.get(index) - height),
        )
      }
      if (this.continuousHeights.applyMeasuredHeight(id, index, height, previous)) {
        changed = true
      }
    })
    this.idlePrefetch.reportIdlePrefetchMeasurements(
      acceptedMeasurements.map(([id]) => id),
      idlePrefetchTraceDetails,
    )
    if (!changed) return
    this.continuousLayoutProjection.notifyChange()
    this.restoreContinuousMeasurementAnchor(anchor, viewportTop)
    this.schedule()
  }

  private syncNativeScrollAnchoring(): void {
    const ownsAnchor = this.scrollContainer && !this.disposed && !this.fullMountFallback &&
      !this.continuousHeights.continuousEstimateJournalSuspended && this.layoutProjection === this.continuousLayoutProjection
    if (!ownsAnchor) {
      this.restoreNativeScrollAnchoring?.()
      this.restoreNativeScrollAnchoring = null
      return
    }
    if (this.restoreNativeScrollAnchoring) return
    // We compensate model/measurement changes before the next spacer render.
    // Native anchoring would compensate the same movement a second time.
    // Pagination and full-mount fallback retain the host's original policy.
    this.restoreNativeScrollAnchoring = acquireOverflowAnchorNone(this.scrollContainer!)
  }

  private restoreContinuousMeasurementAnchor(
    anchor: ScrollAnchorSnapshot | null,
    viewportTop: number,
  ): void {
    // Projection/structure handoff owns one old-coordinate anchor until the
    // first continuous frame. ResizeObserver may run before that frame; let it
    // update geometry, but do not apply a competing continuous correction.
    if (
      !anchor ||
      !this.scrollContainer ||
      this.fullMountFallback ||
      this.navigation.activeTask ||
      this.pendingStructureAnchor
    ) {
      return
    }
    const index = this.indexById.get(anchor.blockId)
    if (index === undefined) return
    // Compensate only the anchor's movement. The HeightMap excludes root and
    // host padding, so its total height is not the DOM's scroll limit. Let the
    // scroll container clamp the final write to its actual bounds instead.
    const correction = this.continuousLayoutProjection.contentOffsetAt(index) -
      anchor.relativeOffset - viewportTop
    if (!Number.isFinite(correction) || Math.abs(correction) < 0.5) return
    if (this.config.idlePrefetch) {
      pushBoundedSample(
        this.idlePrefetch.idlePrefetchAnchorCorrections,
        Math.abs(correction),
      )
    }
    const beforeScrollTop = this.scrollContainer.scrollTop
    this.scrollContainer.scrollTop += this._layoutToVisual(correction)
    const afterScrollTop = this.scrollContainer.scrollTop
    if (Math.abs(afterScrollTop - beforeScrollTop) > 0) {
      this.idlePrefetch.noteInternalAnchorScroll(afterScrollTop)
    }
  }

  private getViewportTop(): number {
    if (!this.scrollContainer) return 0
    const rootContainer = this.doc.root.childrenRenderRef!.containerElement
    return this._visualToLayout(
      Math.max(
        0,
        this.scrollContainer.getBoundingClientRect().top - rootContainer.getBoundingClientRect().top,
      ),
    )
  }

  private _visualToLayout(value: number): number {
    return this.doc.viewScale?.visualToLayout(value) ?? value
  }

  private _layoutToVisual(value: number): number {
    return this.doc.viewScale?.layoutToVisual(value) ?? value
  }

  private validateProjection(projection: VerticalLayoutProjection): void {
    if (projection.length !== this.blockIds.length) {
      throw new Error(
        `Layout projection length mismatch: expected ${this.blockIds.length}, received ${projection.length}`,
      )
    }
    const projectedIds = projection.blockIds
    if (!projectedIds || !arraysEqual(projectedIds, this.blockIds)) {
      throw new Error('Layout projection block order does not match the document root')
    }
  }

  private isCustomProjectionValidationDeferred(): boolean {
    if (
      this.doc.event?.status?.isComposing ||
      !(this.doc.inputManger?.compositionSession?.isIdle ?? true)
    ) {
      return true
    }
    return this.customLayoutProjectionHooks?.isValidationDeferred?.() === true
  }

  private cancelScheduledReconcile(): void {
    if (this.frame === null) return
    this.cancelFrame(this.frame)
    this.frame = null
  }

  private deactivateCustomLayoutProjection(): void {
    const projection = this.customLayoutProjection
    if (!projection) return
    this.idlePrefetch.invalidateIdlePrefetch('projection-deactivate', true)
    let anchor = this.pendingStructureAnchor
    if (!anchor) {
      try {
        anchor = this.captureCurrentStructureAnchor()
      } catch (error) {
        this.doc.logger.warn('layoutProjectionAnchorCaptureError: ', error)
      }
    }
    this.pendingStructureAnchor = anchor
    this.cancelScheduledReconcile()
    this.customLayoutProjectionSubscription?.unsubscribe()
    this.customLayoutProjectionSubscription = null
    const hooks = this.customLayoutProjectionHooks
    let cleanupError: unknown
    let cleanupFailed = false
    this.customProjectionHandoffInProgress = true
    try {
      hooks?.beforeDeactivate?.()
    } catch (error) {
      cleanupFailed = true
      cleanupError = error
    } finally {
      try {
        this.continuousHeights.flushContinuousEstimateJournal()
      } catch (replayError) {
        // Keep the journal intact for the first continuous reconciliation.
        this.doc.logger.warn('continuousEstimateReplayError: ', replayError)
      } finally {
        this.customLayoutProjection = null
        this.customLayoutProjectionHooks = null
        this.customProjectionValidationPending = false
        this.customProjectionFailureCount = 0
        this.layoutProjection = this.continuousLayoutProjection
        this.continuousHeights.continuousEstimateJournalSuspended = false
        this.syncNativeScrollAnchoring()
        this.finishCustomProjectionHandoff()
        if (this.scrollContainer && !this.fullMountFallback) {
          this.syncHeightObserver()
        }
        this.schedule()
      }
    }
    if (cleanupFailed) throw cleanupError
  }

  private invalidateCustomLayoutProjection(error: unknown): void {
    const hooks = this.customLayoutProjectionHooks
    try {
      this.deactivateCustomLayoutProjection()
    } catch (cleanupError) {
      this.doc.logger.warn('layoutProjectionCleanupError: ', cleanupError)
    }
    this.doc.logger.warn('layoutProjectionInvalid: ', error)
    try {
      hooks?.onInvalid?.(error)
    } catch (callbackError) {
      this.doc.logger.warn('layoutProjectionInvalidCallbackError: ', callbackError)
    }
  }
}

/**
 * @internal Package-private bridge used by Pagination without extending the
 * public RootVirtualizationManager contract.
 */
export function registerRootLayoutProjection(
  manager: RootVirtualizationManager,
  projection: VerticalLayoutProjection,
  hooks: LayoutProjectionRegistrationHooks = {},
): () => void {
  const registrar = layoutProjectionRegistrars.get(manager)
  if (registrar) return registrar(projection, hooks)

  // Narrow compatibility seam for controller tests and older internal mocks.
  const compatible = manager as unknown as {
    registerLayoutProjection?: LayoutProjectionRegistrar
  }
  if (typeof compatible.registerLayoutProjection === 'function') {
    return compatible.registerLayoutProjection(projection, hooks)
  }
  throw new Error('Root layout projection registration is unavailable')
}

/** @internal Synchronous Pagination measurement/publication lease; not part of the public manager API. */
export function prepareRootLayoutProjectionUpdate(
  manager: RootVirtualizationManager | null | undefined,
): () => void {
  return (manager && layoutProjectionUpdatePreparers.get(manager)?.()) || (() => undefined)
}

/**
 * @internal Package-private acknowledgement from sparse Pagination after its
 * geometry index accepted live measurements for the currently mounted roots.
 */
export function reportRootIdlePrefetchMeasurements(
  manager: RootVirtualizationManager | null | undefined,
  rootIds: readonly string[],
): boolean {
  if (!manager) return false
  const reporter = idlePrefetchMeasurementReporters.get(manager)
  if (reporter) return reporter(rootIds)

  // Narrow compatibility seam for controller tests and older internal mocks.
  const compatible = manager as unknown as {
    reportIdlePrefetchMeasurements?: (ids: readonly string[]) => boolean
  }
  return compatible.reportIdlePrefetchMeasurements?.(rootIds) === true
}

/** @internal True while one of these mounted roots awaits idle measurement ACK. */
export function hasPendingRootIdlePrefetchMeasurements(
  manager: RootVirtualizationManager | null | undefined,
  rootIds: readonly string[],
): boolean {
  if (!manager) return false
  const query = idlePrefetchPendingMeasurementQueries.get(manager)
  if (query) return query(rootIds)

  const compatible = manager as unknown as {
    hasPendingIdlePrefetchMeasurements?: (ids: readonly string[]) => boolean
  }
  return compatible.hasPendingIdlePrefetchMeasurements?.(rootIds) === true
}

/** @internal Snapshot the mounted roots that currently await idle measurement ACK. */
export function pendingRootIdlePrefetchMeasurementIds(
  manager: RootVirtualizationManager | null | undefined,
  rootIds: readonly string[],
): readonly string[] {
  if (!manager) return []
  const read = idlePrefetchPendingMeasurementReaders.get(manager)
  if (read) return read(rootIds)

  const compatible = manager as unknown as {
    pendingIdlePrefetchMeasurementIds?: (
      ids: readonly string[],
    ) => readonly string[]
  }
  return compatible.pendingIdlePrefetchMeasurementIds?.(rootIds) ?? []
}

/**
 * @internal Subscribe to near-prefetch ownership handoff without widening the
 * public VirtualizationViewChange event contract.
 */
export function subscribeRootIdlePrefetchHandoffs(
  manager: RootVirtualizationManager | null | undefined,
  listener: IdlePrefetchHandoffListener,
): () => void {
  if (!manager) return () => undefined
  const listeners = idlePrefetchHandoffListeners.get(manager)
  if (listeners) {
    listeners.add(listener)
    return () => listeners.delete(listener)
  }

  const compatible = manager as unknown as {
    subscribeIdlePrefetchHandoffs?: (
      callback: IdlePrefetchHandoffListener,
    ) => () => void
  }
  return compatible.subscribeIdlePrefetchHandoffs?.(listener) ?? (() => undefined)
}

/** @internal Invalidate idle geometry tickets from a custom projection owner. */
export function invalidateRootIdlePrefetch(
  manager: RootVirtualizationManager | null | undefined,
  reason: string,
): void {
  if (!manager) return
  const invalidate = idlePrefetchInvalidators.get(manager)
  if (invalidate) {
    invalidate(reason)
    return
  }
  const compatible = manager as unknown as {
    invalidateIdlePrefetchMeasurements?: (value: string) => void
  }
  compatible.invalidateIdlePrefetchMeasurements?.(reason)
}

function selectionPinSnapshotsEqual(
  left: SelectionPinSnapshot | null,
  right: SelectionPinSnapshot | null,
): boolean {
  if (left === right) return true
  if (!left || !right) return false
  return selectionPinPointsEqual(left.anchor, right.anchor) &&
    selectionPinPointsEqual(left.head, right.head)
}

function selectionPinPointsEqual(
  left: SelectionPinSnapshot['anchor'],
  right: SelectionPinSnapshot['anchor'],
): boolean {
  return left.blockId === right.blockId &&
    left.type === right.type &&
    left.offset === right.offset &&
    left.side === right.side &&
    left.index === right.index &&
    left.tableId === right.tableId
}

function clampBoundaryIndex(index: number | undefined, length: number): number {
  if (!Number.isFinite(index)) return 0
  return Math.max(0, Math.min(Math.floor(index!), length))
}

function nearestRootIndex(boundaryIndex: number, length: number): number | null {
  if (!length) return null
  return boundaryIndex < length ? boundaryIndex : length - 1
}

function uniqueValidIndices(indices: readonly (number | null)[], length: number): number[] {
  return [...new Set(indices.filter((index): index is number => index !== null && index >= 0 && index < length))]
    .sort((left, right) => left - right)
}
