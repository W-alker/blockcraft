import type {VerticalLayoutProjection} from './layout-projection'
import type {PinRegistry} from './pin-registry'

const BLOCK_NAVIGATION_PIN = 'block-navigation'
const BLOCK_NAVIGATION_EPSILON = 1
const BLOCK_NAVIGATION_STABLE_FRAMES = 2
const BLOCK_NAVIGATION_MAX_FRAMES = 8

interface BlockNavigationTask {
  readonly blockId: string
  readonly resolve: (success: boolean) => void
  started: boolean
  frame: number | null
  frames: number
  projectionWaitFrames: number
  stableFrames: number
}

/** @internal 根模型、视图挂载与共享调度仍由管理器拥有；可变状态由实时 getter 提供。 */
export interface RootBlockNavigationHost {
  readonly doc: BlockCraft.Doc
  readonly enabled: boolean
  readonly disposed: boolean
  readonly scrollContainer: HTMLElement | null
  readonly layoutProjection: VerticalLayoutProjection
  readonly hasRootBlocks: boolean
  readonly pins: Pick<PinRegistry, 'pin' | 'unpin'>
  pauseIdlePrefetch(reason: string, releaseNear: boolean): void
  clearPendingStructureAnchor(): void
  isLayoutProjectionGeometryReady(): boolean
  rebuildModel(): void
  resolveRootIndex(blockId: string): number | undefined
  mountRootIndices(indices: readonly number[]): void
  mountRequestedPlacementObjects(blockIds: readonly string[]): void
  getViewportTop(): number
  _visualToLayout(value: number): number
  _layoutToVisual(value: number): number
  requestFrame(callback: FrameRequestCallback): number
  cancelFrame(frame: number): void
  schedule(): void
}

/** @internal 稳定块 ID 的导航任务、临时 pin 与有界几何校正。 */
export class RootBlockNavigationController {
  private blockNavigationTask: BlockNavigationTask | null = null

  constructor(private readonly host: RootBlockNavigationHost) {}

  get activeTask(): Readonly<Pick<BlockNavigationTask, 'blockId'>> | null {
    return this.blockNavigationTask
  }

  resumePending(): void {
    const pendingNavigation = this.blockNavigationTask
    if (pendingNavigation) this.startBlockNavigation(pendingNavigation)
  }

  scrollToBlock(blockId: string): Promise<boolean> {
    this.host.pauseIdlePrefetch('navigation', true)
    this.cancelBlockNavigation()
    if (!this.host.enabled || this.host.disposed) {
      return Promise.resolve(false)
    }

    let settle!: (success: boolean) => void
    const result = new Promise<boolean>(resolve => {
      settle = resolve
    })
    const task: BlockNavigationTask = {
      blockId,
      resolve: settle,
      started: false,
      frame: null,
      frames: 0,
      projectionWaitFrames: 0,
      stableFrames: 0,
    }
    this.blockNavigationTask = task
    if (this.host.scrollContainer) this.startBlockNavigation(task)
    return result
  }

  private startBlockNavigation(task: BlockNavigationTask): void {
    if (
      this.blockNavigationTask !== task ||
      task.started ||
      !this.host.scrollContainer
    ) {
      return
    }
    if (!this.host.isLayoutProjectionGeometryReady()) {
      this.scheduleBlockNavigationProjectionWait(task)
      return
    }
    task.started = true

    try {
      if (!this.host.hasRootBlocks) this.host.rebuildModel()
    } catch (error) {
      this.failBlockNavigation(task, error)
      return
    }
    let rootIndex: number | undefined
    try {
      rootIndex = this.host.resolveRootIndex(task.blockId)
    } catch {
      this.finishBlockNavigation(task, false)
      return
    }
    if (rootIndex === undefined) {
      this.finishBlockNavigation(task, false)
      return
    }

    try {
      // Explicit navigation owns viewport placement over a pending structural
      // anchor captured before the target was requested.
      this.host.clearPendingStructureAnchor()
      this.host.pins.pin(BLOCK_NAVIGATION_PIN, [rootIndex])
      this.centerEstimatedRootIndex(rootIndex)
      this.host.mountRootIndices([rootIndex])
      this.host.mountRequestedPlacementObjects([task.blockId])

      const correction = this.readBlockCenterCorrection(task.blockId)
      if (correction !== null) {
        this.host.scrollContainer.scrollTop += correction
      }
      this.host.schedule()
      this.scheduleBlockCenterCorrection(task)
    } catch (error) {
      this.failBlockNavigation(task, error)
    }
  }

  syncBlockNavigationPin(): void {
    const task = this.blockNavigationTask
    if (!task) return
    let index: number | undefined
    try {
      index = this.host.resolveRootIndex(task.blockId)
    } catch {
      this.finishBlockNavigation(task, false)
      return
    }
    if (index === undefined) {
      this.finishBlockNavigation(task, false)
      return
    }
    this.host.pins.pin(BLOCK_NAVIGATION_PIN, [index])
  }

  private centerEstimatedRootIndex(index: number): void {
    const container = this.host.scrollContainer
    if (!container) return
    const viewportRect = container.getBoundingClientRect()
    const viewportHeight = this.host._visualToLayout(
      container.clientHeight || viewportRect.height,
    )
    if (!Number.isFinite(viewportHeight) || viewportHeight <= 0) return

    const targetPosition = this.host.layoutProjection.contentOffsetAt(index)
    const maxViewportTop = Math.max(
      0,
      this.host.layoutProjection.totalHeight - viewportHeight,
    )
    const desiredViewportTop = Math.max(
      0,
      Math.min(targetPosition - viewportHeight / 2, maxViewportTop),
    )
    const correction = desiredViewportTop - this.host.getViewportTop()
    if (Number.isFinite(correction) && Math.abs(correction) >= BLOCK_NAVIGATION_EPSILON) {
      container.scrollTop += this.host._layoutToVisual(correction)
    }
  }

  private readBlockCenterCorrection(blockId: string): number | null {
    const container = this.host.scrollContainer
    if (!container) return null
    try {
      if (this.host.resolveRootIndex(blockId) === undefined) return null
    } catch {
      return null
    }

    const target = this.host.doc.vm.get(blockId)?.instance.hostElement
    const rootContainer = this.host.doc.root.childrenRenderRef?.containerElement
    if (!target || !rootContainer?.contains(target)) return null

    const targetRect = target.getBoundingClientRect()
    const viewportRect = container.getBoundingClientRect()
    const viewportHeight = container.clientHeight || viewportRect.height
    const targetCenter = targetRect.top + targetRect.height / 2
    const viewportCenter = viewportRect.top + viewportHeight / 2
    const correction = targetCenter - viewportCenter
    return Number.isFinite(correction) ? correction : null
  }

  private scheduleBlockCenterCorrection(task: BlockNavigationTask): void {
    if (task.frame !== null) return
    try {
      task.frame = this.host.requestFrame(() => {
        if (this.blockNavigationTask !== task) return
        task.frame = null
        try {
          const correction = this.readBlockCenterCorrection(task.blockId)
          if (correction === null) {
            this.finishBlockNavigation(task, false)
            return
          }
          task.frames++
          if (Math.abs(correction) >= BLOCK_NAVIGATION_EPSILON && this.host.scrollContainer) {
            this.host.scrollContainer.scrollTop += correction
            this.host.schedule()
            task.stableFrames = 0
          } else {
            task.stableFrames++
          }
          if (
            task.stableFrames >= BLOCK_NAVIGATION_STABLE_FRAMES ||
            task.frames >= BLOCK_NAVIGATION_MAX_FRAMES
          ) {
            this.finishBlockNavigation(task, true)
            return
          }
          this.scheduleBlockCenterCorrection(task)
        } catch (error) {
          this.failBlockNavigation(task, error)
        }
      })
    } catch (error) {
      this.failBlockNavigation(task, error)
    }
  }

  private scheduleBlockNavigationProjectionWait(task: BlockNavigationTask): void {
    if (task.frame !== null) return
    try {
      task.frame = this.host.requestFrame(() => {
        if (this.blockNavigationTask !== task) return
        task.frame = null
        task.projectionWaitFrames++
        if (task.projectionWaitFrames >= BLOCK_NAVIGATION_MAX_FRAMES) {
          this.finishBlockNavigation(task, false)
          return
        }
        this.startBlockNavigation(task)
      })
    } catch (error) {
      this.failBlockNavigation(task, error)
    }
  }

  cancelBlockNavigation(): void {
    const task = this.blockNavigationTask
    if (!task) return
    this.finishBlockNavigation(task, false)
  }

  private failBlockNavigation(task: BlockNavigationTask, error: unknown): void {
    if (this.blockNavigationTask !== task) return
    this.host.doc.logger.warn('blockNavigationError: ', error)
    this.finishBlockNavigation(task, false)
  }

  private finishBlockNavigation(task: BlockNavigationTask, success: boolean): void {
    if (this.blockNavigationTask !== task) return
    this.blockNavigationTask = null
    if (task.frame !== null) {
      try {
        this.host.cancelFrame(task.frame)
      } catch (error) {
        this.host.doc.logger.warn('blockNavigationFrameCancelError: ', error)
      }
    }
    task.frame = null
    try {
      this.host.pins.unpin(BLOCK_NAVIGATION_PIN)
    } catch (error) {
      this.host.doc.logger.warn('blockNavigationPinReleaseError: ', error)
    }
    task.resolve(success)
    try {
      this.host.schedule()
    } catch (error) {
      this.host.doc.logger.warn('blockNavigationReconcileScheduleError: ', error)
    }
  }
}
