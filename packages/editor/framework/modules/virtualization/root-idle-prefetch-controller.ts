import {BlockNodeType} from '../../block-std/types'
import type {HeightObserver} from './height-observer'
import {IdlePrefetchScheduler} from './idle-prefetch-scheduler'
import type {VerticalLayoutProjection} from './layout-projection'
import type {PinRegistry} from './pin-registry'
import type {IdlePrefetchDiagnostics} from './root-virtualization-manager'
import type {
  BlockViewRetentionContext,
  RenderedSegment,
  ResolvedVirtualizationConfig,
} from './types'
import {calculateProjectedViewportRange} from './viewport-range'

const IDLE_PREFETCH_NEAR_PIN = 'idle-prefetch-near'
const IDLE_PREFETCH_MAX_ROOTS_PER_EPISODE = 32
const IDLE_PREFETCH_MAX_MOUNT_TIME_PER_EPISODE = 100
const IDLE_PREFETCH_LONG_MOUNT_MS = 8
const IDLE_PREFETCH_MAX_CONSECUTIVE_FAILURES = 3
const IDLE_PREFETCH_MAX_MEASUREMENT_FRAMES = 4
const IDLE_PREFETCH_DIAGNOSTIC_SAMPLE_LIMIT = 128
const IDLE_PREFETCH_TRACE_LIMIT = 256
const HEIGHT_MEASUREMENT_EPSILON = 0.5

interface IdlePrefetchSweepTask {
  readonly blockId: string
  readonly flavour: string
  readonly ticket: number
  releaseLease: () => void
  leaseAcquired: boolean
  frame: number | null
  waitedFrames: number
}

interface IdlePrefetchSweepCursor {
  readonly ticket: number
  readonly projection: VerticalLayoutProjection
  readonly viewportStart: number
  readonly viewportEnd: number
  forwardIndex: number
  backwardIndex: number
}

type IdlePrefetchTraceLane = 'near' | 'sweep'
type IdlePrefetchTraceKind =
  | 'episode-start'
  | 'slice-start'
  | 'near-window-calculated'
  | 'candidate-selected'
  | 'prefetch-mount-start'
  | 'component-created'
  | 'component-reused'
  | 'mount-complete'
  | 'measurement-accepted'
  | 'measurement-stale'
  | 'lease-released'
  | 'component-destroyed'
  | 'release-deferred'
  | 'viewport-handoff'
  | 'cancelled'
  | 'invalidated'
  | 'failure'
  | 'disabled'
type IdlePrefetchTracePhase =
  | 'episode'
  | 'slice'
  | 'calculation'
  | 'candidate'
  | 'mount'
  | 'measurement'
  | 'lease'
  | 'component'
  | 'handoff'
  | 'lifecycle'
  | 'failure'

export interface IdlePrefetchTraceEvent {
  readonly sequence: number
  readonly timestamp: number
  readonly phase: IdlePrefetchTracePhase
  readonly kind: IdlePrefetchTraceKind
  readonly lane?: IdlePrefetchTraceLane
  readonly rootId?: string
  readonly flavour?: string
  readonly durationMs?: number
  readonly projectedHeight?: number
  readonly viewportHeight?: number
  readonly estimatedHeight?: number
  readonly measuredHeight?: number
  readonly reason?: string
  readonly epoch?: number
  readonly count?: number
  readonly budgetMs?: number
  readonly didTimeout?: boolean
  readonly direction?: -1 | 1
}

export interface IdlePrefetchMeasurementTraceDetails {
  readonly estimatedHeight?: number
  readonly measuredHeight?: number
}

type IdlePrefetchTraceInput = Omit<
  IdlePrefetchTraceEvent,
  'sequence' | 'timestamp'
>

/** 管理器保留根模型与视图所有权；控制器只管理后台预取任务。 */
export interface RootIdlePrefetchHost {
  readonly doc: BlockCraft.Doc
  readonly config: ResolvedVirtualizationConfig
  readonly enabled: boolean
  readonly blockIds: readonly string[]
  readonly indexById: ReadonlyMap<string, number>
  readonly layoutProjection: VerticalLayoutProjection
  readonly continuousLayoutProjection: VerticalLayoutProjection
  readonly scrollContainer: HTMLElement | null
  readonly ownerWindow: Window | null
  readonly disposed: boolean
  readonly fullMountFallback: boolean
  readonly fullDocumentViewLeaseCount: number
  readonly hasBlockNavigation: boolean
  readonly customProjectionHandoffInProgress: boolean
  readonly customProjectionValidationPending: boolean
  readonly pins: Pick<PinRegistry, 'pin' | 'unpin'>
  readonly heightObserver: Pick<HeightObserver, 'measureNow'>
  schedule(): void
  mountRootIndices(indices: readonly number[]): void
  acquireBlockViewLease(blockIds: readonly string[]): () => void
  resolveBlockViewRetention(context: BlockViewRetentionContext): 'virtual' | 'keep-alive'
  requestFrame(callback: FrameRequestCallback): number
  cancelFrame(frame: number): void
  _visualToLayout(value: number): number
  getViewportTop(): number
  evictIdlePrefetchSweepViewIfUnowned(blockId: string): void
  notifyIdlePrefetchHandoff(rootIds: readonly string[]): void
}

/** @internal 后台预热与测量状态，不持有根模型的独立副本。 */
export class RootIdlePrefetchController {
  private idlePrefetchScheduler: IdlePrefetchScheduler | null = null
  private idlePrefetchTicket = 0
  private idlePrefetchDisabled = false
  private idlePrefetchEpisodeActive = false
  private idlePrefetchEpisodeRoots = 0
  private idlePrefetchEpisodeMountTime = 0
  private idlePrefetchDirection: -1 | 1 = 1
  private idlePrefetchLastScrollTop = 0
  private pendingInternalAnchorScrollTop: number | null = null
  private idlePrefetchPointerActive = false
  private idlePrefetchConsecutiveFailures = 0
  idlePrefetchActiveSweep: IdlePrefetchSweepTask | null = null
  private idlePrefetchSweepCursor: IdlePrefetchSweepCursor | null = null
  idlePrefetchMeasurementEpoch = 0
  private idlePrefetchRevalidationFrame: number | null = null
  readonly idlePrefetchNearRootIds = new Set<string>()
  private readonly idlePrefetchAttemptedRootIds = new Set<string>()
  readonly idlePrefetchPendingMeasurementRootIds = new Set<string>()
  readonly idlePrefetchMeasuredEpochByRoot = new Map<string, number>()
  private readonly idlePrefetchDeniedFlavours = new Set<string>()
  readonly idlePrefetchEvictRootIds = new Set<string>()
  readonly idlePrefetchInvalidatedRootIds = new Set<string>()
  readonly idlePrefetchRevalidationRootIds = new Set<string>()
  private readonly idlePrefetchMountDurations: number[] = []
  readonly idlePrefetchEstimateErrors: number[] = []
  readonly idlePrefetchAnchorCorrections: number[] = []
  private readonly idlePrefetchFailureReasons = new Map<string, number>()
  private idlePrefetchCandidateCount = 0
  private idlePrefetchNearMountCount = 0
  private idlePrefetchSweepMountCount = 0
  private idlePrefetchHitCount = 0
  private idlePrefetchCancellationCount = 0
  private idlePrefetchFailureCount = 0
  private idlePrefetchTraceSequence = 0
  private idlePrefetchTraceStart = 0
  private idlePrefetchTraceSize = 0
  private readonly idlePrefetchTraceRing =
    new Array<IdlePrefetchTraceEvent | undefined>(IDLE_PREFETCH_TRACE_LIMIT)

  private readonly onIdlePrefetchInteractionStart = (event: Event) => {
    if (
      event.type === 'pointerdown' &&
      !this.isIdlePrefetchOwnedPointerEvent(event)
    ) {
      return
    }
    if (event.type === 'pointerdown' || event.type === 'dragstart') {
      this.idlePrefetchPointerActive = true
    }
    this.pauseIdlePrefetch(
      event.type,
      true,
      event.type === 'beforeinput' ||
        event.type === 'compositionstart' ||
        event.type === 'dragstart',
    )
    if (
      this.idlePrefetchInvalidatedRootIds.size &&
      event.type !== 'pointerdown' &&
      event.type !== 'compositionstart' &&
      event.type !== 'dragstart' &&
      !this.host.fullMountFallback
    ) {
      this.host.schedule()
    }
    if (
      event.type !== 'pointerdown' &&
      event.type !== 'dragstart' &&
      event.type !== 'compositionstart'
    ) {
      this.armIdlePrefetch()
    }
  }
  private readonly onIdlePrefetchInteractionEnd = (event: Event) => {
    const isPointerEnd = event.type === 'pointerup' || event.type === 'pointercancel'
    // pointerup/pointercancel stay on Window so an editor-owned gesture can end
    // outside the root. Ignore unrelated window gestures that never began here.
    if (isPointerEnd && !this.idlePrefetchPointerActive) return
    if (isPointerEnd || event.type === 'dragend') {
      this.idlePrefetchPointerActive = false
    }
    this.pauseIdlePrefetch(
      event.type,
      false,
      event.type === 'compositionend' || event.type === 'dragend',
    )
    if (this.idlePrefetchInvalidatedRootIds.size && !this.host.fullMountFallback) {
      this.host.schedule()
    }
    this.armIdlePrefetch()
  }
  private isIdlePrefetchOwnedPointerEvent(event: Event): boolean {
    const rootElement = this.host.doc.root.hostElement
    if (event.composedPath().includes(rootElement)) return true
    const target = event.target as (EventTarget & {nodeType?: number}) | null
    return target?.nodeType !== undefined && rootElement.contains(target as Node)
  }
  private readonly onIdlePrefetchVisibilityChange = () => {
    if (this.host.scrollContainer?.ownerDocument.hidden) {
      this.idlePrefetchPointerActive = false
      this.pauseIdlePrefetch('hidden', true)
      return
    }
    if (this.idlePrefetchInvalidatedRootIds.size && !this.host.fullMountFallback) {
      this.host.schedule()
    }
    this.armIdlePrefetch()
  }
  private readonly onIdlePrefetchWindowBlur = () => {
    this.idlePrefetchPointerActive = false
    this.pauseIdlePrefetch('blur', true)
  }
  private readonly onIdlePrefetchWindowFocus = () => {
    if (this.idlePrefetchInvalidatedRootIds.size && !this.host.fullMountFallback) {
      this.host.schedule()
    }
    this.armIdlePrefetch()
  }
  private readonly onIdlePrefetchFontLoading = () => {
    this.invalidateIdlePrefetch('font-loading', true)
  }
  private readonly onIdlePrefetchFontChange = () => {
    this.invalidateIdlePrefetch('font', true)
    if (!this.host.fullMountFallback) this.host.schedule()
  }

  constructor(private readonly host: RootIdlePrefetchHost) {}

  init(scrollContainer: HTMLElement, ownerWindow: Window): void {
    this.idlePrefetchLastScrollTop = scrollContainer.scrollTop
    if (this.host.config.idlePrefetch) {
      this.idlePrefetchScheduler = new IdlePrefetchScheduler(ownerWindow)
    }
  }

  noteInternalAnchorScroll(scrollTop: number): void {
    if (!this.host.config.idlePrefetch || !Number.isFinite(scrollTop)) return
    this.pendingInternalAnchorScrollTop = scrollTop
  }

  handleScroll(): void {
    const container = this.host.scrollContainer
    const scrollTop = container?.scrollTop ?? 0
    if (this.pendingInternalAnchorScrollTop !== null) {
      const expectedScrollTop = this.pendingInternalAnchorScrollTop
      this.pendingInternalAnchorScrollTop = null
      if (Math.abs(scrollTop - expectedScrollTop) <= 0.5) {
        this.idlePrefetchLastScrollTop = scrollTop
        return
      }
    }
    if (Math.abs(scrollTop - this.idlePrefetchLastScrollTop) > 0.5) {
      this.idlePrefetchDirection = scrollTop >= this.idlePrefetchLastScrollTop ? 1 : -1
      this.idlePrefetchLastScrollTop = scrollTop
    }
    if (
      this.idlePrefetchNearRootIds.size &&
      container &&
      !this.host.fullMountFallback &&
      this.host.layoutProjection.length
    ) {
      const viewportHeight = this.host._visualToLayout(
        container.clientHeight || container.getBoundingClientRect().height,
      )
      if (viewportHeight > 0) {
        const viewport = calculateProjectedViewportRange(
          this.host.layoutProjection,
          this.host.getViewportTop(),
          viewportHeight,
          this.host.config.overscanViewports,
        )
        this.handoffIdlePrefetchToViewport(viewport)
      }
    }
    this.pauseIdlePrefetch('scroll', true)
  }

  captureIdlePrefetchDiagnostics(): IdlePrefetchDiagnostics & {
    readonly trace: readonly IdlePrefetchTraceEvent[]
  } {
    return {
      enabled: this.host.enabled && this.host.config.idlePrefetch,
      disabled: this.idlePrefetchDisabled,
      candidates: this.idlePrefetchCandidateCount,
      nearMounts: this.idlePrefetchNearMountCount,
      sweepMounts: this.idlePrefetchSweepMountCount,
      hits: this.idlePrefetchHitCount,
      cancellations: this.idlePrefetchCancellationCount,
      failures: this.idlePrefetchFailureCount,
      deniedFlavours: [...this.idlePrefetchDeniedFlavours],
      mountDurations: [...this.idlePrefetchMountDurations],
      estimateErrors: [...this.idlePrefetchEstimateErrors],
      anchorCorrections: [...this.idlePrefetchAnchorCorrections],
      failureReasons: Object.fromEntries(this.idlePrefetchFailureReasons),
      trace: this.captureIdlePrefetchTrace(),
    }
  }

  attachEventListeners(scrollContainer: HTMLElement): void {
    const rootElement = this.host.doc.root.hostElement
    rootElement.addEventListener('beforeinput', this.onIdlePrefetchInteractionStart)
    rootElement.addEventListener('keydown', this.onIdlePrefetchInteractionStart)
    rootElement.addEventListener('compositionstart', this.onIdlePrefetchInteractionStart)
    rootElement.addEventListener('compositionend', this.onIdlePrefetchInteractionEnd)
    rootElement.addEventListener('dragstart', this.onIdlePrefetchInteractionStart)
    rootElement.addEventListener('dragend', this.onIdlePrefetchInteractionEnd)
    scrollContainer.addEventListener('pointerdown', this.onIdlePrefetchInteractionStart, {passive: true})
    this.host.ownerWindow?.addEventListener('pointerup', this.onIdlePrefetchInteractionEnd, {passive: true})
    this.host.ownerWindow?.addEventListener('pointercancel', this.onIdlePrefetchInteractionEnd, {passive: true})
    this.host.ownerWindow?.addEventListener('blur', this.onIdlePrefetchWindowBlur)
    this.host.ownerWindow?.addEventListener('focus', this.onIdlePrefetchWindowFocus)
    scrollContainer.ownerDocument.addEventListener(
      'visibilitychange',
      this.onIdlePrefetchVisibilityChange,
    )
    scrollContainer.ownerDocument.fonts?.addEventListener(
      'loading',
      this.onIdlePrefetchFontLoading,
    )
    scrollContainer.ownerDocument.fonts?.addEventListener(
      'loadingdone',
      this.onIdlePrefetchFontChange,
    )
    scrollContainer.ownerDocument.fonts?.addEventListener(
      'loadingerror',
      this.onIdlePrefetchFontChange,
    )
  }

  detachEventListeners(scrollContainer: HTMLElement): void {
    const rootElement = this.host.doc.root.hostElement
    rootElement.removeEventListener('beforeinput', this.onIdlePrefetchInteractionStart)
    rootElement.removeEventListener('keydown', this.onIdlePrefetchInteractionStart)
    rootElement.removeEventListener('compositionstart', this.onIdlePrefetchInteractionStart)
    rootElement.removeEventListener('compositionend', this.onIdlePrefetchInteractionEnd)
    rootElement.removeEventListener('dragstart', this.onIdlePrefetchInteractionStart)
    rootElement.removeEventListener('dragend', this.onIdlePrefetchInteractionEnd)
    scrollContainer.removeEventListener('pointerdown', this.onIdlePrefetchInteractionStart)
    this.host.ownerWindow?.removeEventListener('pointerup', this.onIdlePrefetchInteractionEnd)
    this.host.ownerWindow?.removeEventListener('pointercancel', this.onIdlePrefetchInteractionEnd)
    this.host.ownerWindow?.removeEventListener('blur', this.onIdlePrefetchWindowBlur)
    this.host.ownerWindow?.removeEventListener('focus', this.onIdlePrefetchWindowFocus)
    scrollContainer.ownerDocument.removeEventListener(
      'visibilitychange',
      this.onIdlePrefetchVisibilityChange,
    )
    scrollContainer.ownerDocument.fonts?.removeEventListener(
      'loading',
      this.onIdlePrefetchFontLoading,
    )
    scrollContainer.ownerDocument.fonts?.removeEventListener(
      'loadingdone',
      this.onIdlePrefetchFontChange,
    )
    scrollContainer.ownerDocument.fonts?.removeEventListener(
      'loadingerror',
      this.onIdlePrefetchFontChange,
    )
  }

  armIdlePrefetch(): void {
    if (
      this.idlePrefetchEpisodeActive ||
      !this.canRunIdlePrefetch()
    ) {
      return
    }
    this.idlePrefetchEpisodeActive = true
    this.idlePrefetchEpisodeRoots = 0
    this.idlePrefetchEpisodeMountTime = 0
    this.recordIdlePrefetchTrace({
      phase: 'episode',
      kind: 'episode-start',
      epoch: this.idlePrefetchMeasurementEpoch,
      direction: this.idlePrefetchDirection,
    })
    this.scheduleIdlePrefetchSlice(false)
  }

  private continueIdlePrefetch(): void {
    if (!this.idlePrefetchEpisodeActive || !this.canRunIdlePrefetch()) {
      this.idlePrefetchEpisodeActive = false
      return
    }
    if (
      this.idlePrefetchEpisodeRoots >= IDLE_PREFETCH_MAX_ROOTS_PER_EPISODE ||
      this.idlePrefetchEpisodeMountTime >= IDLE_PREFETCH_MAX_MOUNT_TIME_PER_EPISODE
    ) {
      // Start a new quiet episode instead of monopolizing one browser idle
      // period. The attempted-ID journal lets the later episode resume rather
      // than rescan/recreate completed roots.
      this.idlePrefetchEpisodeRoots = 0
      this.idlePrefetchEpisodeMountTime = 0
      this.recordIdlePrefetchTrace({
        phase: 'episode',
        kind: 'episode-start',
        reason: 'episode-budget',
        epoch: this.idlePrefetchMeasurementEpoch,
        direction: this.idlePrefetchDirection,
      })
      this.scheduleIdlePrefetchSlice(false)
      return
    }
    this.scheduleIdlePrefetchSlice(true)
  }

  private scheduleIdlePrefetchSlice(continuation: boolean): void {
    const scheduler = this.idlePrefetchScheduler
    if (!scheduler) return
    this.host.doc.ngZone.runOutsideAngular(() => {
      const callback: IdleRequestCallback = deadline => {
        this.runIdlePrefetchSlice(deadline)
      }
      if (continuation) scheduler.scheduleContinuation(callback)
      else scheduler.schedule(callback)
    })
  }

  private runIdlePrefetchSlice(deadline: IdleDeadline): void {
    if (!this.canRunIdlePrefetch()) {
      this.idlePrefetchEpisodeActive = false
      return
    }
    const budgetMs = deadline.timeRemaining()
    this.recordIdlePrefetchTrace({
      phase: 'slice',
      kind: 'slice-start',
      budgetMs,
      didTimeout: deadline.didTimeout,
      epoch: this.idlePrefetchMeasurementEpoch,
      direction: this.idlePrefetchDirection,
    })
    if (budgetMs <= 0) {
      this.continueIdlePrefetch()
      return
    }

    try {
      if (this.mountNextIdlePrefetchNearRoot()) {
        this.continueIdlePrefetch()
        return
      }
      const sweep = this.startNextIdlePrefetchSweep(deadline)
      if (sweep === 'started') return
      if (sweep === 'yielded') {
        this.continueIdlePrefetch()
        return
      }
      // This measurement epoch is exhausted. Leave the episode active so
      // ordinary reconciliation does not restart an empty scan every frame;
      // the next interaction/context invalidation opens a fresh episode.
    } catch (error) {
      this.handleIdlePrefetchFailure('slice', error)
      if (!this.idlePrefetchDisabled) this.continueIdlePrefetch()
    }
  }

  /**
   * Returns true when one near root was started. A false result means the
   * directional one-viewport window is already warm (or blocked by an unsafe
   * root), so the caller may advance to the geometry sweep lane.
   */
  private mountNextIdlePrefetchNearRoot(): boolean {
    const desiredIndices = this.resolveIdlePrefetchNearIndices()
    const viewportHeight = this.host.scrollContainer
      ? this.host._visualToLayout(
          this.host.scrollContainer.clientHeight ||
            this.host.scrollContainer.getBoundingClientRect().height,
        )
      : 0
    const projectedHeight = desiredIndices.reduce(
      (height, index) => height + this.host.layoutProjection.extentAt(index),
      0,
    )
    this.recordIdlePrefetchTrace({
      phase: 'calculation',
      kind: 'near-window-calculated',
      lane: 'near',
      count: desiredIndices.length,
      projectedHeight,
      viewportHeight,
      epoch: this.idlePrefetchMeasurementEpoch,
      direction: this.idlePrefetchDirection,
    })
    const desiredIds = new Set(desiredIndices.map(index => this.host.blockIds[index]))
    const retainedNearIds = [...this.idlePrefetchNearRootIds].filter(id =>
      desiredIds.has(id) && this.host.indexById.has(id),
    )
    const retainedNearIdSet = new Set(retainedNearIds)
    const nextIndex = desiredIndices.find(index => {
      const id = this.host.blockIds[index]
      return id !== undefined &&
        !retainedNearIdSet.has(id) &&
        !this.host.doc.vm.isMounted(id)
    })

    if (nextIndex === undefined) {
      this.replaceIdlePrefetchNearPin(retainedNearIds)
      return false
    }

    const blockId = this.host.blockIds[nextIndex]
    if (!blockId) return false
    const nextNearIds = [...retainedNearIds, blockId]
    this.replaceIdlePrefetchNearPin(nextNearIds)
    this.idlePrefetchCandidateCount++
    this.idlePrefetchPendingMeasurementRootIds.add(blockId)
    const mounted = this.mountIdlePrefetchRoot(nextIndex, 'near')
    if (!mounted) {
      this.idlePrefetchPendingMeasurementRootIds.delete(blockId)
      if (!this.idlePrefetchDisabled) {
        this.replaceIdlePrefetchNearPin(retainedNearIds)
      }
      return true
    }
    return true
  }

  private resolveIdlePrefetchNearIndices(): number[] {
    if (!this.host.scrollContainer || !this.host.blockIds.length) return []
    const viewportHeight = this.host._visualToLayout(
      this.host.scrollContainer.clientHeight ||
        this.host.scrollContainer.getBoundingClientRect().height,
    )
    if (!Number.isFinite(viewportHeight) || viewportHeight <= 0) return []
    const viewport = calculateProjectedViewportRange(
      this.host.layoutProjection,
      this.host.getViewportTop(),
      viewportHeight,
      this.host.config.overscanViewports,
    )
    const indices: number[] = []
    let projectedHeight = 0
    let index = this.idlePrefetchDirection > 0
      ? viewport[1] + 1
      : viewport[0] - 1
    while (index >= 0 && index < this.host.blockIds.length) {
      const extent = this.host.layoutProjection.extentAt(index)
      if (!Number.isFinite(extent) || extent < 0) break
      if (projectedHeight + extent > viewportHeight) break
      // Do not skip an unsafe root: doing so would turn the near window into a
      // sparse jump whose segment merge could materialize an unapproved view.
      if (!this.isIdlePrefetchCandidate(index)) break
      indices.push(index)
      projectedHeight += extent
      index += this.idlePrefetchDirection
    }
    return indices
  }

  private replaceIdlePrefetchNearPin(rootIds: readonly string[]): void {
    const nextRootIds = new Set(rootIds)
    this.idlePrefetchNearRootIds.forEach(id => {
      if (!nextRootIds.has(id)) {
        this.idlePrefetchPendingMeasurementRootIds.delete(id)
      }
    })
    this.idlePrefetchNearRootIds.clear()
    rootIds.forEach(id => this.idlePrefetchNearRootIds.add(id))
    const indices = rootIds
      .map(id => this.host.indexById.get(id))
      .filter((index): index is number => index !== undefined)
      .sort((left, right) => left - right)
    if (indices.length) this.host.pins.pin(IDLE_PREFETCH_NEAR_PIN, indices)
    else this.host.pins.unpin(IDLE_PREFETCH_NEAR_PIN)
  }

  private startNextIdlePrefetchSweep(
    deadline: IdleDeadline = {
      didTimeout: false,
      timeRemaining: () => Number.POSITIVE_INFINITY,
    },
  ): 'started' | 'yielded' | 'exhausted' {
    const index = this.resolveNextIdlePrefetchSweepIndex(deadline)
    if (index === null) return 'yielded'
    if (index === undefined) return 'exhausted'
    const blockId = this.host.blockIds[index]
    const flavour = this.host.doc.model.getFlavour(blockId)
    if (!blockId || typeof flavour !== 'string') return 'exhausted'

    this.idlePrefetchCandidateCount++
    this.idlePrefetchAttemptedRootIds.add(blockId)
    const task: IdlePrefetchSweepTask = {
      blockId,
      flavour,
      ticket: this.idlePrefetchTicket,
      releaseLease: () => undefined,
      leaseAcquired: false,
      frame: null,
      waitedFrames: 0,
    }
    this.recordIdlePrefetchTrace({
      phase: 'candidate',
      kind: 'candidate-selected',
      lane: 'sweep',
      rootId: blockId,
      flavour,
      estimatedHeight: this.readIdlePrefetchProjectedHeight(index),
      epoch: this.idlePrefetchMeasurementEpoch,
    })
    this.idlePrefetchActiveSweep = task
    this.idlePrefetchPendingMeasurementRootIds.add(blockId)
    this.idlePrefetchInvalidatedRootIds.delete(blockId)
    if (!this.acquireIdlePrefetchSweepLease(index, task)) {
      this.finishIdlePrefetchSweep(task, false)
      return 'started'
    }
    this.waitForIdlePrefetchSweepMeasurement(task)
    return 'started'
  }

  private resolveNextIdlePrefetchSweepIndex(
    deadline: IdleDeadline,
  ): number | null | undefined {
    if (!this.host.scrollContainer || !this.host.blockIds.length) return undefined
    const viewportHeight = this.host._visualToLayout(
      this.host.scrollContainer.clientHeight ||
        this.host.scrollContainer.getBoundingClientRect().height,
    )
    const viewport = calculateProjectedViewportRange(
      this.host.layoutProjection,
      this.host.getViewportTop(),
      viewportHeight,
      this.host.config.overscanViewports,
    )
    let cursor = this.idlePrefetchSweepCursor
    if (
      !cursor ||
      cursor.ticket !== this.idlePrefetchTicket ||
      cursor.projection !== this.host.layoutProjection ||
      cursor.viewportStart !== viewport[0] ||
      cursor.viewportEnd !== viewport[1]
    ) {
      cursor = {
        ticket: this.idlePrefetchTicket,
        projection: this.host.layoutProjection,
        viewportStart: viewport[0],
        viewportEnd: viewport[1],
        forwardIndex: viewport[1] + 1,
        backwardIndex: viewport[0] - 1,
      }
      this.idlePrefetchSweepCursor = cursor
    }

    while (
      cursor.forwardIndex < this.host.blockIds.length ||
      cursor.backwardIndex >= 0
    ) {
      if (deadline.timeRemaining() <= 0) return null
      const viewportTop = this.host.layoutProjection.offsetAt(viewport[0])
      const viewportBottom = this.host.layoutProjection.offsetAt(viewport[1]) +
        this.host.layoutProjection.extentAt(viewport[1])
      const forwardDistance = cursor.forwardIndex < this.host.blockIds.length
        ? Math.max(
            0,
            this.host.layoutProjection.offsetAt(cursor.forwardIndex) - viewportBottom,
          )
        : Number.POSITIVE_INFINITY
      const backwardDistance = cursor.backwardIndex >= 0
        ? Math.max(
            0,
            viewportTop - (
              this.host.layoutProjection.offsetAt(cursor.backwardIndex) +
              this.host.layoutProjection.extentAt(cursor.backwardIndex)
            ),
          )
        : Number.POSITIVE_INFINITY
      const scanForward = forwardDistance < backwardDistance || (
        Math.abs(forwardDistance - backwardDistance) <= HEIGHT_MEASUREMENT_EPSILON &&
        this.idlePrefetchDirection > 0
      )
      const index = scanForward
        ? cursor.forwardIndex++
        : cursor.backwardIndex--
      const blockId = this.host.blockIds[index]
      if (
        this.idlePrefetchNearRootIds.has(blockId) ||
        this.idlePrefetchAttemptedRootIds.has(blockId) ||
        !this.isIdlePrefetchCandidate(index)
      ) {
        continue
      }
      if (this.host.doc.vm.isMounted(blockId)) {
        this.idlePrefetchAttemptedRootIds.add(blockId)
        continue
      }
      if (
        this.idlePrefetchMeasuredEpochByRoot.get(blockId) ===
          this.idlePrefetchMeasurementEpoch
      ) {
        this.idlePrefetchAttemptedRootIds.add(blockId)
        continue
      }
      return index
    }
    return undefined
  }

  private isIdlePrefetchCandidate(index: number): boolean {
    const blockId = this.host.blockIds[index]
    if (!blockId || this.host.doc.model.getNodeType(blockId) !== BlockNodeType.editable) {
      return false
    }
    if (this.host.doc.model.getChildrenIds(blockId).length) return false
    const flavour = this.host.doc.model.getFlavour(blockId)
    if (typeof flavour !== 'string' || this.idlePrefetchDeniedFlavours.has(flavour)) {
      return false
    }
    const schema = this.host.doc.schemas?.get(flavour, false)
    const virtualization = schema?.metadata.virtualization
    if (virtualization?.speculativeMount !== 'safe') return false
    const deltas = this.host.doc.model.getTextDeltas(blockId)
    if (!deltas || deltas.some(delta => typeof delta.insert !== 'string')) return false
    return this.host.resolveBlockViewRetention({
      blockId,
      flavour,
      nodeType: BlockNodeType.editable,
      schemaRetention: virtualization.viewRetention ?? 'virtual',
    }) !== 'keep-alive'
  }

  private mountIdlePrefetchRoot(
    index: number,
    lane: 'near',
  ): boolean {
    const blockId = this.host.blockIds[index]
    if (!blockId) return false
    const flavour = this.host.doc.model.getFlavour(blockId)
    if (typeof flavour !== 'string') return false
    const estimatedHeight = this.readIdlePrefetchProjectedHeight(index)
    this.recordIdlePrefetchTrace({
      phase: 'candidate',
      kind: 'candidate-selected',
      lane,
      rootId: blockId,
      flavour,
      estimatedHeight,
      epoch: this.idlePrefetchMeasurementEpoch,
    })
    if (this.host.doc.vm.isMounted(blockId)) return false
    const hadComponent = !!this.host.doc.vm.get(blockId)
    this.idlePrefetchInvalidatedRootIds.delete(blockId)
    const startedAt = this.performanceNow()
    this.recordIdlePrefetchTrace({
      phase: 'mount',
      kind: 'prefetch-mount-start',
      lane,
      rootId: blockId,
      flavour,
      estimatedHeight,
      epoch: this.idlePrefetchMeasurementEpoch,
    })
    try {
      this.host.mountRootIndices([index])
    } catch (error) {
      const duration = Math.max(0, this.performanceNow() - startedAt)
      this.recordIdlePrefetchMountDuration(duration)
      this.handleIdlePrefetchFailure(
        'mount',
        error,
        flavour,
        blockId,
        duration,
      )
      return false
    }
    const duration = Math.max(0, this.performanceNow() - startedAt)
    this.recordIdlePrefetchMountDuration(duration)
    this.idlePrefetchEpisodeRoots++
    this.idlePrefetchEpisodeMountTime += duration
    if (lane === 'near') this.idlePrefetchNearMountCount++
    if (duration > IDLE_PREFETCH_LONG_MOUNT_MS) {
      this.idlePrefetchDeniedFlavours.add(flavour)
      this.recordIdlePrefetchFailureReason('long-mount')
    }
    const mounted = this.host.doc.vm.isMounted(blockId)
    if (!mounted) {
      this.recordIdlePrefetchTrace({
        phase: 'failure',
        kind: 'failure',
        lane,
        rootId: blockId,
        flavour,
        durationMs: duration,
        reason: 'component-not-mounted',
        epoch: this.idlePrefetchMeasurementEpoch,
      })
      return false
    }
    this.recordIdlePrefetchTrace({
      phase: 'component',
      kind: hadComponent ? 'component-reused' : 'component-created',
      lane,
      rootId: blockId,
      flavour,
      epoch: this.idlePrefetchMeasurementEpoch,
    })
    this.recordIdlePrefetchTrace({
      phase: 'mount',
      kind: 'mount-complete',
      lane,
      rootId: blockId,
      flavour,
      durationMs: duration,
      estimatedHeight,
      epoch: this.idlePrefetchMeasurementEpoch,
    })
    if (duration > IDLE_PREFETCH_LONG_MOUNT_MS) {
      this.recordIdlePrefetchTrace({
        phase: 'failure',
        kind: 'failure',
        lane,
        rootId: blockId,
        flavour,
        durationMs: duration,
        reason: 'long-mount',
        epoch: this.idlePrefetchMeasurementEpoch,
      })
    }
    return true
  }

  private acquireIdlePrefetchSweepLease(
    index: number,
    task: IdlePrefetchSweepTask,
  ): boolean {
    const blockId = this.host.blockIds[index]
    if (!blockId || this.host.doc.vm.isMounted(blockId)) return false
    const estimatedHeight = this.readIdlePrefetchProjectedHeight(index)
    const hadComponent = !!this.host.doc.vm.get(blockId)
    const startedAt = this.performanceNow()
    this.recordIdlePrefetchTrace({
      phase: 'mount',
      kind: 'prefetch-mount-start',
      lane: 'sweep',
      rootId: blockId,
      flavour: task.flavour,
      estimatedHeight,
      epoch: this.idlePrefetchMeasurementEpoch,
    })
    try {
      task.releaseLease = this.host.acquireBlockViewLease([blockId])
      task.leaseAcquired = true
    } catch (error) {
      const duration = Math.max(0, this.performanceNow() - startedAt)
      this.recordIdlePrefetchMountDuration(duration)
      this.handleIdlePrefetchFailure(
        'mount',
        error,
        task.flavour,
        blockId,
        duration,
      )
      return false
    }
    const duration = Math.max(0, this.performanceNow() - startedAt)
    this.recordIdlePrefetchMountDuration(duration)
    this.idlePrefetchEpisodeRoots++
    this.idlePrefetchEpisodeMountTime += duration
    this.idlePrefetchSweepMountCount++
    if (duration > IDLE_PREFETCH_LONG_MOUNT_MS) {
      this.idlePrefetchDeniedFlavours.add(task.flavour)
      this.recordIdlePrefetchFailureReason('long-mount')
    }
    const mounted = this.host.doc.vm.isMounted(blockId)
    if (!mounted) {
      this.recordIdlePrefetchTrace({
        phase: 'failure',
        kind: 'failure',
        lane: 'sweep',
        rootId: blockId,
        flavour: task.flavour,
        durationMs: duration,
        reason: 'component-not-mounted',
        epoch: this.idlePrefetchMeasurementEpoch,
      })
      return false
    }
    this.recordIdlePrefetchTrace({
      phase: 'component',
      kind: hadComponent ? 'component-reused' : 'component-created',
      lane: 'sweep',
      rootId: blockId,
      flavour: task.flavour,
      epoch: this.idlePrefetchMeasurementEpoch,
    })
    this.recordIdlePrefetchTrace({
      phase: 'mount',
      kind: 'mount-complete',
      lane: 'sweep',
      rootId: blockId,
      flavour: task.flavour,
      durationMs: duration,
      estimatedHeight,
      epoch: this.idlePrefetchMeasurementEpoch,
    })
    if (duration > IDLE_PREFETCH_LONG_MOUNT_MS) {
      this.recordIdlePrefetchTrace({
        phase: 'failure',
        kind: 'failure',
        lane: 'sweep',
        rootId: blockId,
        flavour: task.flavour,
        durationMs: duration,
        reason: 'long-mount',
        epoch: this.idlePrefetchMeasurementEpoch,
      })
    }
    return true
  }

  private waitForIdlePrefetchSweepMeasurement(task: IdlePrefetchSweepTask): void {
    if (this.idlePrefetchActiveSweep !== task || task.frame !== null) return
    task.frame = this.host.requestFrame(() => {
      task.frame = null
      if (
        this.idlePrefetchActiveSweep !== task ||
        task.ticket !== this.idlePrefetchTicket
      ) {
        return
      }
      if (this.host.layoutProjection === this.host.continuousLayoutProjection) {
        const host = this.host.doc.vm.get(task.blockId)?.instance.hostElement
        if (host && this.host.heightObserver.measureNow(task.blockId, host)) {
          // measureNow reports synchronously through applyObservedMeasurements,
          // which acknowledges and releases the active sweep task.
          return
        }
      }
      task.waitedFrames++
      if (task.waitedFrames >= IDLE_PREFETCH_MAX_MEASUREMENT_FRAMES) {
        this.finishIdlePrefetchSweep(task, false, 'measurement-timeout')
        return
      }
      this.waitForIdlePrefetchSweepMeasurement(task)
    })
  }

  reportIdlePrefetchMeasurements(
    rootIds: readonly string[],
    detailsByRoot?: ReadonlyMap<string, IdlePrefetchMeasurementTraceDetails>,
  ): boolean {
    if (!this.host.config.idlePrefetch) return false
    const task = this.idlePrefetchActiveSweep
    const staleSweepRootId = task && task.ticket !== this.idlePrefetchTicket
      ? task.blockId
      : null
    let idlePrefetchMeasurement = false
    for (const rootId of rootIds) {
      const pending = this.idlePrefetchPendingMeasurementRootIds.has(rootId)
      if (rootId === staleSweepRootId) {
        this.recordIdlePrefetchTrace({
          phase: 'measurement',
          kind: 'measurement-stale',
          lane: 'sweep',
          rootId,
          flavour: task?.flavour,
          reason: 'expired-ticket',
          epoch: this.idlePrefetchMeasurementEpoch,
        })
        continue
      }
      const index = this.host.indexById.get(rootId)
      if (index === undefined) {
        if (pending) {
          const lane: IdlePrefetchTraceLane | undefined = task?.blockId === rootId
            ? 'sweep'
            : this.idlePrefetchNearRootIds.has(rootId)
              ? 'near'
              : undefined
          this.recordIdlePrefetchTrace({
            phase: 'measurement',
            kind: 'measurement-stale',
            lane,
            rootId,
            reason: 'missing-root',
            epoch: this.idlePrefetchMeasurementEpoch,
          })
        }
        continue
      }
      this.idlePrefetchInvalidatedRootIds.delete(rootId)
      this.idlePrefetchRevalidationRootIds.delete(rootId)
      this.idlePrefetchMeasuredEpochByRoot.set(
        rootId,
        this.idlePrefetchMeasurementEpoch,
      )
      if (this.idlePrefetchPendingMeasurementRootIds.delete(rootId)) {
        idlePrefetchMeasurement = true
        const details = detailsByRoot?.get(rootId)
        const flavour = this.host.doc.model.getFlavour(rootId)
        const lane: IdlePrefetchTraceLane | undefined = task?.blockId === rootId
          ? 'sweep'
          : this.idlePrefetchNearRootIds.has(rootId)
            ? 'near'
            : undefined
        this.recordIdlePrefetchTrace({
          phase: 'measurement',
          kind: 'measurement-accepted',
          lane,
          rootId,
          flavour: typeof flavour === 'string' ? flavour : undefined,
          estimatedHeight: details?.estimatedHeight,
          measuredHeight: details?.measuredHeight ??
            this.readIdlePrefetchProjectedHeight(index),
          epoch: this.idlePrefetchMeasurementEpoch,
        })
      }
    }
    if (
      !task ||
      task.ticket !== this.idlePrefetchTicket ||
      !rootIds.includes(task.blockId)
    ) {
      if (idlePrefetchMeasurement) this.idlePrefetchConsecutiveFailures = 0
      return idlePrefetchMeasurement
    }
    this.finishIdlePrefetchSweep(task, true)
    return true
  }

  private finishIdlePrefetchSweep(
    task: IdlePrefetchSweepTask,
    measured: boolean,
    failureReason?: string,
  ): void {
    if (this.idlePrefetchActiveSweep !== task) return
    this.idlePrefetchActiveSweep = null
    this.idlePrefetchPendingMeasurementRootIds.delete(task.blockId)
    if (task.frame !== null) this.host.cancelFrame(task.frame)
    task.frame = null
    this.idlePrefetchEvictRootIds.add(task.blockId)
    this.releaseIdlePrefetchSweepLease(task)
    this.host.evictIdlePrefetchSweepViewIfUnowned(task.blockId)
    if (measured) {
      this.idlePrefetchConsecutiveFailures = 0
    } else if (failureReason) {
      this.handleIdlePrefetchFailure(
        failureReason,
        undefined,
        task.flavour,
        task.blockId,
      )
    }
    if (!this.idlePrefetchDisabled) this.continueIdlePrefetch()
  }

  private handleIdlePrefetchFailure(
    reason: string,
    error?: unknown,
    flavour?: string,
    rootId?: string,
    durationMs?: number,
  ): void {
    this.idlePrefetchFailureCount++
    this.idlePrefetchConsecutiveFailures++
    this.recordIdlePrefetchFailureReason(reason)
    if (flavour) this.idlePrefetchDeniedFlavours.add(flavour)
    this.recordIdlePrefetchTrace({
      phase: 'failure',
      kind: 'failure',
      lane: rootId && this.idlePrefetchActiveSweep?.blockId === rootId
        ? 'sweep'
        : rootId && this.idlePrefetchNearRootIds.has(rootId)
          ? 'near'
          : undefined,
      rootId,
      flavour,
      durationMs,
      reason,
      epoch: this.idlePrefetchMeasurementEpoch,
      count: this.idlePrefetchConsecutiveFailures,
    })
    if (error !== undefined) {
      this.host.doc.logger.warn('virtualizationIdlePrefetchError: ', {reason, error})
    }
    if (
      this.idlePrefetchConsecutiveFailures <
      IDLE_PREFETCH_MAX_CONSECUTIVE_FAILURES
    ) {
      return
    }
    this.idlePrefetchDisabled = true
    this.recordIdlePrefetchTrace({
      phase: 'lifecycle',
      kind: 'disabled',
      reason: 'circuit-breaker',
      epoch: this.idlePrefetchMeasurementEpoch,
      count: this.idlePrefetchConsecutiveFailures,
    })
    this.pauseIdlePrefetch('circuit-breaker', true)
    this.host.doc.logger.warn('virtualizationIdlePrefetchDisabled: ', {
      failures: this.idlePrefetchConsecutiveFailures,
    })
  }

  pauseIdlePrefetch(
    reason: string,
    releaseNear = false,
    invalidateMeasurements = false,
  ): void {
    if (!this.host.config.idlePrefetch) return
    this.pendingInternalAnchorScrollTop = null
    this.cancelIdlePrefetchRevalidation()
    const hadWork = this.idlePrefetchEpisodeActive ||
      this.idlePrefetchActiveSweep !== null
    this.idlePrefetchTicket++
    this.idlePrefetchSweepCursor = null
    this.idlePrefetchEpisodeActive = false
    this.idlePrefetchScheduler?.cancel()
    const task = this.idlePrefetchActiveSweep
    if (task) {
      this.idlePrefetchActiveSweep = null
      this.idlePrefetchPendingMeasurementRootIds.delete(task.blockId)
      if (task.frame !== null) this.host.cancelFrame(task.frame)
      this.idlePrefetchEvictRootIds.add(task.blockId)
      if (invalidateMeasurements) {
        this.idlePrefetchInvalidatedRootIds.add(task.blockId)
      }
      this.releaseIdlePrefetchSweepLease(task)
      this.host.evictIdlePrefetchSweepViewIfUnowned(task.blockId)
    }
    if (releaseNear) {
      if (invalidateMeasurements) {
        this.idlePrefetchNearRootIds.forEach(id => {
          this.idlePrefetchInvalidatedRootIds.add(id)
        })
      }
      this.replaceIdlePrefetchNearPin([])
    }
    if (hadWork) {
      this.idlePrefetchCancellationCount++
      this.recordIdlePrefetchFailureReason(`cancel:${reason}`)
      this.recordIdlePrefetchTrace({
        phase: 'lifecycle',
        kind: 'cancelled',
        lane: task ? 'sweep' : undefined,
        rootId: task?.blockId,
        flavour: task?.flavour,
        reason,
        epoch: this.idlePrefetchMeasurementEpoch,
        count: this.idlePrefetchEpisodeRoots,
      })
    }
  }

  invalidateIdlePrefetch(reason: string, resetMeasurements: boolean): void {
    this.pauseIdlePrefetch(reason, true, resetMeasurements)
    if (resetMeasurements) {
      this.idlePrefetchMeasurementEpoch++
      this.idlePrefetchAttemptedRootIds.clear()
    }
    this.recordIdlePrefetchTrace({
      phase: 'lifecycle',
      kind: 'invalidated',
      reason,
      epoch: this.idlePrefetchMeasurementEpoch,
    })
    if (!this.host.fullMountFallback) this.host.schedule()
  }

  scheduleIdlePrefetchRevalidation(rootIds: readonly string[]): void {
    if (this.host.layoutProjection !== this.host.continuousLayoutProjection) return
    rootIds.forEach(id => this.idlePrefetchRevalidationRootIds.add(id))
    if (
      !this.idlePrefetchRevalidationRootIds.size ||
      this.idlePrefetchRevalidationFrame !== null
    ) {
      return
    }
    this.idlePrefetchRevalidationFrame = this.host.requestFrame(() => {
      this.idlePrefetchRevalidationFrame = null
      if (
        this.host.disposed ||
        this.host.layoutProjection !== this.host.continuousLayoutProjection ||
        this.host.scrollContainer?.ownerDocument.hidden ||
        this.idlePrefetchPointerActive ||
        !!this.host.hasBlockNavigation ||
        this.host.doc.event?.status?.isComposing ||
        !(this.host.doc.inputManger?.compositionSession?.isIdle ?? true)
      ) {
        return
      }
      const rootId = this.idlePrefetchRevalidationRootIds.values().next()
        .value as string | undefined
      if (rootId === undefined) return
      this.idlePrefetchRevalidationRootIds.delete(rootId)
      if (
        this.idlePrefetchInvalidatedRootIds.has(rootId) &&
        this.host.doc.vm.isMounted(rootId)
      ) {
        const host = this.host.doc.vm.get(rootId)?.instance.hostElement
        if (host) {
          // Drop the stale-ticket guard immediately before taking a new live DOM
          // reading on this later frame; queued pre-invalidation RO entries were
          // filtered while the guard was set.
          this.idlePrefetchInvalidatedRootIds.delete(rootId)
          if (!this.host.heightObserver.measureNow(rootId, host)) {
            this.idlePrefetchInvalidatedRootIds.add(rootId)
          }
        }
      }
      this.scheduleIdlePrefetchRevalidation([])
    })
  }

  private cancelIdlePrefetchRevalidation(): void {
    if (this.idlePrefetchRevalidationFrame !== null) {
      this.host.cancelFrame(this.idlePrefetchRevalidationFrame)
      this.idlePrefetchRevalidationFrame = null
    }
    this.idlePrefetchRevalidationRootIds.clear()
  }

  private releaseIdlePrefetchSweepLease(task: IdlePrefetchSweepTask): void {
    if (!task.leaseAcquired) return
    const release = task.releaseLease
    task.releaseLease = () => undefined
    task.leaseAcquired = false
    try {
      release()
      this.recordIdlePrefetchTrace({
        phase: 'lease',
        kind: 'lease-released',
        lane: 'sweep',
        rootId: task.blockId,
        flavour: task.flavour,
        epoch: this.idlePrefetchMeasurementEpoch,
      })
    } catch (error) {
      this.handleIdlePrefetchFailure(
        'lease-release',
        error,
        task.flavour,
        task.blockId,
      )
    }
  }

  disposeIdlePrefetch(): void {
    this.cancelIdlePrefetchRevalidation()
    this.pauseIdlePrefetch('dispose', true)
    this.idlePrefetchScheduler?.dispose()
    this.idlePrefetchScheduler = null
    this.idlePrefetchEvictRootIds.clear()
    this.idlePrefetchInvalidatedRootIds.clear()
    this.idlePrefetchRevalidationRootIds.clear()
    this.idlePrefetchPendingMeasurementRootIds.clear()
    this.idlePrefetchMeasuredEpochByRoot.clear()
    this.idlePrefetchSweepCursor = null
  }

  private canRunIdlePrefetch(): boolean {
    const document = this.host.scrollContainer?.ownerDocument
    return !!this.idlePrefetchScheduler &&
      this.host.enabled &&
      this.host.config.idlePrefetch &&
      !this.host.disposed &&
      !this.idlePrefetchDisabled &&
      !this.host.fullMountFallback &&
      this.host.fullDocumentViewLeaseCount === 0 &&
      !!this.host.scrollContainer &&
      !!this.host.blockIds.length &&
      !document?.hidden &&
      document?.fonts?.status !== 'loading' &&
      !this.idlePrefetchPointerActive &&
      !this.host.hasBlockNavigation &&
      !this.host.customProjectionHandoffInProgress &&
      !this.host.customProjectionValidationPending &&
      !this.host.doc.vm.hasDeferredSparseRootOrder &&
      !this.host.doc.event?.status?.isComposing &&
      (this.host.doc.inputManger?.compositionSession?.isIdle ?? true)
  }

  handoffIdlePrefetchToViewport(viewport: RenderedSegment): void {
    if (!this.idlePrefetchNearRootIds.size) return
    const remaining: string[] = []
    const handedOff: string[] = []
    for (const blockId of this.idlePrefetchNearRootIds) {
      const index = this.host.indexById.get(blockId)
      if (index !== undefined && index >= viewport[0] && index <= viewport[1]) {
        this.idlePrefetchHitCount++
        this.idlePrefetchPendingMeasurementRootIds.delete(blockId)
        const flavour = this.host.doc.model.getFlavour(blockId)
        this.recordIdlePrefetchTrace({
          phase: 'handoff',
          kind: 'viewport-handoff',
          lane: 'near',
          rootId: blockId,
          flavour: typeof flavour === 'string' ? flavour : undefined,
          measuredHeight: this.readIdlePrefetchProjectedHeight(index),
          epoch: this.idlePrefetchMeasurementEpoch,
        })
        handedOff.push(blockId)
        continue
      }
      if (index !== undefined) remaining.push(blockId)
    }
    if (remaining.length !== this.idlePrefetchNearRootIds.size) {
      this.replaceIdlePrefetchNearPin(remaining)
      if (handedOff.length) {
        this.host.notifyIdlePrefetchHandoff(handedOff)
      }
    }
  }

  hasIdlePrefetchPins(): boolean {
    return this.idlePrefetchNearRootIds.size > 0 ||
      this.idlePrefetchActiveSweep !== null
  }

  private recordIdlePrefetchMountDuration(duration: number): void {
    pushBoundedSample(this.idlePrefetchMountDurations, duration)
  }

  private recordIdlePrefetchFailureReason(reason: string): void {
    this.idlePrefetchFailureReasons.set(
      reason,
      (this.idlePrefetchFailureReasons.get(reason) ?? 0) + 1,
    )
  }

  recordIdlePrefetchTrace(event: IdlePrefetchTraceInput): void {
    if (!this.host.config.idlePrefetch) return
    const entry: IdlePrefetchTraceEvent = {
      sequence: ++this.idlePrefetchTraceSequence,
      timestamp: this.performanceNow(),
      ...event,
    }
    const index = (
      this.idlePrefetchTraceStart + this.idlePrefetchTraceSize
    ) % IDLE_PREFETCH_TRACE_LIMIT
    this.idlePrefetchTraceRing[index] = entry
    if (this.idlePrefetchTraceSize < IDLE_PREFETCH_TRACE_LIMIT) {
      this.idlePrefetchTraceSize++
      return
    }
    this.idlePrefetchTraceStart = (
      this.idlePrefetchTraceStart + 1
    ) % IDLE_PREFETCH_TRACE_LIMIT
  }

  private captureIdlePrefetchTrace(): IdlePrefetchTraceEvent[] {
    const trace: IdlePrefetchTraceEvent[] = []
    for (let offset = 0; offset < this.idlePrefetchTraceSize; offset++) {
      const index = (
        this.idlePrefetchTraceStart + offset
      ) % IDLE_PREFETCH_TRACE_LIMIT
      const event = this.idlePrefetchTraceRing[index]
      if (event) trace.push({...event})
    }
    return trace
  }

  private readIdlePrefetchProjectedHeight(index: number): number | undefined {
    try {
      const height = this.host.layoutProjection.extentAt(index)
      return Number.isFinite(height) ? height : undefined
    } catch {
      return undefined
    }
  }

  private performanceNow(): number {
    return this.host.ownerWindow?.performance.now() ?? performance.now()
  }
}

export function pushBoundedSample(values: number[], value: number): void {
  if (!Number.isFinite(value)) return
  values.push(value)
  if (values.length > IDLE_PREFETCH_DIAGNOSTIC_SAMPLE_LIMIT) values.shift()
}
