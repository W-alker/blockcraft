import type {VerticalLayoutProjection} from './layout-projection'
import type {ModelHeightEstimateApplicationState} from './model-height-estimator'
import type {RenderedSegment} from './types'

const VIRTUAL_DOCUMENT_VIEWPORT_EPSILON = 0.001
const VIRTUAL_DOCUMENT_HASH_OFFSET = 2166136261
const VIRTUAL_DOCUMENT_HASH_PRIME = 16777619

type VirtualDocumentHeightState = 'estimated' | 'measured' | 'stale'
type VirtualDocumentViewState =
  | 'unmounted'
  | 'retained'
  | 'mounted'
  | 'near'
  | 'sweep'
  | 'viewport'

const VIRTUAL_DOCUMENT_HEIGHT_STATE_CODE: Readonly<
  Record<VirtualDocumentHeightState, number>
> = {estimated: 1, measured: 2, stale: 3}
const VIRTUAL_DOCUMENT_VIEW_STATE_CODE: Readonly<
  Record<VirtualDocumentViewState, number>
> = {
  unmounted: 1,
  retained: 2,
  mounted: 3,
  near: 4,
  sweep: 5,
  viewport: 6,
}

interface VirtualDocumentRootSnapshot {
  readonly id: string
  readonly index: number
  readonly flavour: string
  readonly offset: number
  readonly height: number
  readonly heightState: VirtualDocumentHeightState
  readonly viewState: VirtualDocumentViewState
}

export interface VirtualDocumentSnapshot {
  readonly revision: number
  readonly projectionKind: 'continuous' | 'custom'
  readonly projectionRevision: number
  readonly totalHeight: number
  readonly viewportTop: number
  readonly viewportHeight: number
  readonly roots: readonly VirtualDocumentRootSnapshot[]
}

/** @internal 实时只读输入；模型与预取状态由各自控制器持有。 */
export interface RootVirtualizationDiagnosticsContext {
  readonly doc: BlockCraft.Doc
  readonly layoutProjection: VerticalLayoutProjection
  readonly continuousLayoutProjection: VerticalLayoutProjection
  readonly blockIds: readonly string[]
  readonly continuousHeightProvenance: ReadonlyMap<
    string,
    ModelHeightEstimateApplicationState
  >
  readonly idlePrefetchInvalidatedRootIds: ReadonlySet<string>
  readonly idlePrefetchMeasuredEpochByRoot: ReadonlyMap<string, number>
  readonly idlePrefetchMeasurementEpoch: number
  readonly idlePrefetchActiveSweepRootId: string | null
  readonly idlePrefetchEvictRootIds: ReadonlySet<string>
  readonly idlePrefetchNearRootIds: ReadonlySet<string>
}

/** @internal 虚拟文档只读诊断，不参与 DOM 同步。 */
export class RootVirtualizationDiagnostics {
  private virtualDocumentViewportTop = 0
  private virtualDocumentViewportHeight = 0
  private virtualDocumentViewportProjection: VerticalLayoutProjection | null = null
  private virtualDocumentViewportProjectionRevision = -1
  private virtualDocumentRevision = 0
  private virtualDocumentSignatureHash: number | null = null

  constructor(private readonly context: RootVirtualizationDiagnosticsContext) {}

  captureVirtualDocument(): VirtualDocumentSnapshot {
    const projection = this.context.layoutProjection
    const projectionRevision = projection.revision
    const projectionKind: VirtualDocumentSnapshot['projectionKind'] =
      projection === this.context.continuousLayoutProjection
        ? 'continuous'
        : 'custom'
    const viewportRange =
      this.virtualDocumentViewportProjection === projection &&
      this.virtualDocumentViewportProjectionRevision === projectionRevision
        ? this.captureVirtualDocumentViewportRange(projection)
        : null
    const mountedRootIds = new Set(this.context.doc.vm.getMountedRootChildIds())
    const retainedRootIds = new Set(this.context.doc.vm.getRetainedRootChildIds())
    const projectionBlockIds = projection.blockIds
    const roots: VirtualDocumentRootSnapshot[] = []
    let signatureHash = VIRTUAL_DOCUMENT_HASH_OFFSET
    signatureHash = mixVirtualDocumentInteger(
      signatureHash,
      projectionKind === 'continuous' ? 1 : 2,
    )
    signatureHash = mixVirtualDocumentInteger(signatureHash, projectionRevision)
    signatureHash = mixVirtualDocumentGeometry(signatureHash, projection.totalHeight)
    signatureHash = mixVirtualDocumentGeometry(
      signatureHash,
      this.virtualDocumentViewportTop,
    )
    signatureHash = mixVirtualDocumentGeometry(
      signatureHash,
      this.virtualDocumentViewportHeight,
    )
    const length = Math.min(this.context.blockIds.length, projection.length)
    for (let index = 0; index < length; index++) {
      const id = this.context.blockIds[index]
      if (projectionBlockIds && projectionBlockIds[index] !== id) continue
      let offset: number
      let height: number
      try {
        offset = projection.offsetAt(index)
        height = projection.extentAt(index)
      } catch {
        continue
      }
      if (!Number.isFinite(offset) || !Number.isFinite(height)) continue
      const flavour = this.context.doc.model.getFlavour(id)
      const heightState = this.resolveVirtualDocumentHeightState(
        id,
        projectionKind,
      )
      const viewState = this.resolveVirtualDocumentViewState(
        id,
        index,
        viewportRange,
        mountedRootIds,
        retainedRootIds,
      )
      const root = {
        id,
        index,
        flavour: typeof flavour === 'string' ? flavour : '',
        offset,
        height,
        heightState,
        viewState,
      } satisfies VirtualDocumentRootSnapshot
      roots.push(root)
      signatureHash = mixVirtualDocumentString(signatureHash, root.id)
      signatureHash = mixVirtualDocumentInteger(signatureHash, root.index)
      signatureHash = mixVirtualDocumentString(signatureHash, root.flavour)
      signatureHash = mixVirtualDocumentGeometry(signatureHash, root.offset)
      signatureHash = mixVirtualDocumentGeometry(signatureHash, root.height)
      signatureHash = mixVirtualDocumentInteger(
        signatureHash,
        VIRTUAL_DOCUMENT_HEIGHT_STATE_CODE[root.heightState],
      )
      signatureHash = mixVirtualDocumentInteger(
        signatureHash,
        VIRTUAL_DOCUMENT_VIEW_STATE_CODE[root.viewState],
      )
    }
    signatureHash = mixVirtualDocumentInteger(signatureHash, roots.length)
    const snapshot: Omit<VirtualDocumentSnapshot, 'revision'> = {
      projectionKind,
      projectionRevision,
      totalHeight: projection.totalHeight,
      viewportTop: this.virtualDocumentViewportTop,
      viewportHeight: this.virtualDocumentViewportHeight,
      roots,
    }
    if (signatureHash !== this.virtualDocumentSignatureHash) {
      this.virtualDocumentSignatureHash = signatureHash
      this.virtualDocumentRevision++
    }
    return {
      revision: this.virtualDocumentRevision,
      ...snapshot,
    }
  }

  private resolveVirtualDocumentHeightState(
    rootId: string,
    projectionKind: VirtualDocumentSnapshot['projectionKind'],
  ): VirtualDocumentHeightState {
    if (this.context.idlePrefetchInvalidatedRootIds.has(rootId)) return 'stale'
    const measuredEpoch = this.context.idlePrefetchMeasuredEpochByRoot.get(rootId)
    if (measuredEpoch !== undefined) {
      return measuredEpoch === this.context.idlePrefetchMeasurementEpoch
        ? 'measured'
        : 'stale'
    }
    if (projectionKind === 'custom') return 'estimated'
    const provenance = this.context.continuousHeightProvenance.get(rootId)
    if (provenance?.measurementFresh) return 'measured'
    return provenance?.hasMeasuredHeight ? 'stale' : 'estimated'
  }

  private resolveVirtualDocumentViewState(
    rootId: string,
    index: number,
    viewportRange: RenderedSegment | null,
    mountedRootIds: ReadonlySet<string>,
    retainedRootIds: ReadonlySet<string>,
  ): VirtualDocumentViewState {
    if (
      viewportRange &&
      index >= viewportRange[0] &&
      index <= viewportRange[1]
    ) {
      return 'viewport'
    }
    if (
      this.context.idlePrefetchActiveSweepRootId === rootId ||
      this.context.idlePrefetchEvictRootIds.has(rootId)
    ) {
      return 'sweep'
    }
    if (this.context.idlePrefetchNearRootIds.has(rootId)) return 'near'
    if (mountedRootIds.has(rootId)) return 'mounted'
    if (retainedRootIds.has(rootId)) return 'retained'
    return 'unmounted'
  }

  cacheVirtualDocumentViewport(
    viewportTop: number,
    viewportHeight: number,
  ): void {
    const projection = this.context.layoutProjection
    this.virtualDocumentViewportTop = viewportTop
    this.virtualDocumentViewportHeight = viewportHeight
    this.virtualDocumentViewportProjection = projection
    this.virtualDocumentViewportProjectionRevision =
      projection.revision
  }

  private captureVirtualDocumentViewportRange(
    projection: VerticalLayoutProjection,
  ): RenderedSegment | null {
    const top = Math.max(0, this.virtualDocumentViewportTop)
    const height = Math.max(0, this.virtualDocumentViewportHeight)
    const bottom = Math.min(projection.totalHeight, top + height)
    if (
      projection.length === 0 ||
      !Number.isFinite(top) ||
      !Number.isFinite(height) ||
      bottom <= top
    ) {
      return null
    }
    return [
      projection.indexAtOffset(top),
      projection.indexAtOffset(Math.max(
        top,
        bottom - VIRTUAL_DOCUMENT_VIEWPORT_EPSILON,
      )),
    ]
  }
}

function mixVirtualDocumentInteger(hash: number, value: number): number {
  const integer = Number.isFinite(value) ? Math.trunc(value) : 0
  let next = hash
  for (let shift = 0; shift < 32; shift += 8) {
    next = Math.imul(
      next ^ ((integer >>> shift) & 0xff),
      VIRTUAL_DOCUMENT_HASH_PRIME,
    ) >>> 0
  }
  return next
}

function mixVirtualDocumentGeometry(hash: number, value: number): number {
  return mixVirtualDocumentInteger(hash, Math.round(value * 10))
}

function mixVirtualDocumentString(hash: number, value: string): number {
  let next = mixVirtualDocumentInteger(hash, value.length)
  for (let index = 0; index < value.length; index++) {
    next = mixVirtualDocumentInteger(next, value.charCodeAt(index))
  }
  return next
}
