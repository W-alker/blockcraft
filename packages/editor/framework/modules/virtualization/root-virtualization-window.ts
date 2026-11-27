import type {VerticalLayoutProjection} from './layout-projection'
import type {RenderedSegment} from './types'

interface ReconciledWindowSnapshot {
  readonly projection: VerticalLayoutProjection
  readonly projectionRevision: number
  readonly segments: readonly RenderedSegment[]
  readonly visibleAbsoluteLayoutIds: readonly string[]
  readonly mountedRootIds: readonly string[]
  readonly retainedRootIds: readonly string[]
}

interface RootVirtualizationWindowViews {
  getMountedRootChildIds(): readonly string[]
  getRetainedRootChildIds(): readonly string[]
}

/** @internal Last reconciled DOM window; scheduling and invalidation stay with its owner. */
export class RootVirtualizationWindow {
  private lastReconciledWindow: ReconciledWindowSnapshot | null = null

  constructor(private readonly views: RootVirtualizationWindowViews) {}

  matches(
    projection: VerticalLayoutProjection,
    segments: readonly RenderedSegment[],
    visibleAbsoluteLayoutIds: readonly string[],
    mountedRootIds: readonly string[],
  ): boolean {
    const previous = this.lastReconciledWindow
    return previous !== null &&
      previous.projection === projection &&
      previous.projectionRevision === projection.revision &&
      segmentsEqual(previous.segments, segments) &&
      arraysEqual(previous.visibleAbsoluteLayoutIds, visibleAbsoluteLayoutIds) &&
      arraysEqual(previous.mountedRootIds, mountedRootIds) &&
      arraysEqual(previous.retainedRootIds, this.views.getRetainedRootChildIds())
  }

  remember(
    projection: VerticalLayoutProjection,
    segments: readonly RenderedSegment[],
    visibleAbsoluteLayoutIds: readonly string[],
  ): void {
    this.lastReconciledWindow = {
      projection,
      projectionRevision: projection.revision,
      segments: segments.map(([start, end]): RenderedSegment => [start, end]),
      visibleAbsoluteLayoutIds: [...visibleAbsoluteLayoutIds],
      mountedRootIds: this.views.getMountedRootChildIds(),
      retainedRootIds: this.views.getRetainedRootChildIds(),
    }
  }

  clear(): void {
    this.lastReconciledWindow = null
  }
}

/** @internal Ordered root-ID equality shared with the virtualization coordinator. */
export function arraysEqual(left: readonly string[], right: readonly string[]): boolean {
  return left.length === right.length && left.every((value, index) => value === right[index])
}

function segmentsEqual(
  left: readonly RenderedSegment[],
  right: readonly RenderedSegment[],
): boolean {
  return left.length === right.length && left.every((segment, index) =>
    segment[0] === right[index]?.[0] && segment[1] === right[index]?.[1])
}
