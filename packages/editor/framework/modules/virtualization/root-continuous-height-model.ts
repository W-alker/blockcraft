import {BlockNodeType} from '../../block-std/types'
import type {HeightMap} from './height-map'
import {
  estimateModelBlockHeightDetails,
  type ModelHeightEstimate,
  type ModelHeightEstimateApplicationState,
  shouldApplyModelHeightEstimate,
} from './model-height-estimator'
import type {ResolvedVirtualizationConfig} from './types'

const DEFAULT_ESTIMATED_HEIGHT = 48
const HEIGHT_MEASUREMENT_EPSILON = 0.5

interface ContinuousEstimateSemantics {
  readonly flavour: unknown
  readonly nodeType: unknown
  readonly heading: unknown
}

interface ContinuousModelEstimateApplication {
  readonly id: string
  readonly index: number
  readonly estimate: ModelHeightEstimate
  readonly semantics: ContinuousEstimateSemantics
  readonly provenance: ModelHeightEstimateApplicationState
  readonly geometryChanged: boolean
}

/** @internal 连续高度模型的实时只读输入与同步通知端口。 */
export interface RootContinuousHeightModelHost {
  readonly doc: BlockCraft.Doc
  readonly heights: HeightMap
  readonly blockIds: readonly string[]
  readonly indexById: ReadonlyMap<string, number>
  readonly estimatedHeights: ResolvedVirtualizationConfig['estimatedHeights']
  notifyContinuousProjectionChange(): void
  onRootPlacementKindChange(blockId: string, isPlacement: boolean): void
}

/** @internal 连续高度、测量来源与估算回放状态；不持有 DOM 或调度器。 */
export class RootContinuousHeightModel {
  continuousHeightProvenance =
    new Map<string, ModelHeightEstimateApplicationState>()
  continuousEstimateSemantics =
    new Map<string, ContinuousEstimateSemantics>()
  readonly dirtyContinuousEstimateRootIds = new Set<string>()
  readonly stronglyInvalidContinuousEstimateRootIds = new Set<string>()
  dirtyAllContinuousEstimates = false
  continuousEstimateJournalSuspended = false
  continuousProjectionChangePending = false

  constructor(private readonly host: RootContinuousHeightModelHost) {}

  captureRootHeights(): Map<string, number> {
    const previous = new Map<string, number>()
    this.host.blockIds.forEach((id, index) => {
      if (index < this.host.heights.length) previous.set(id, this.host.heights.get(index))
    })
    return previous
  }

  rebuildRootHeights(
    previous: ReadonlyMap<string, number>,
  ): ReadonlyMap<string, ContinuousEstimateSemantics> {
    const nextProvenance = new Map<string, ModelHeightEstimateApplicationState>()
    const nextSemantics = new Map<string, ContinuousEstimateSemantics>()
    this.host.heights.bulkInit(
      this.host.blockIds.map((id) => {
        nextSemantics.set(
          id,
          this.continuousEstimateSemantics.get(id) ??
            this.readContinuousEstimateSemantics(id),
        )
        const retained = previous.get(id)
        const retainedProvenance = this.continuousHeightProvenance.get(id)
        if (retained != null && retainedProvenance) {
          nextProvenance.set(id, retainedProvenance)
          return retained
        }
        const estimate = this.resolveModelHeightEstimate(id)
        nextProvenance.set(id, {
          previousModelDriven: estimate.modelDriven,
          hasMeasuredHeight: false,
          measurementFresh: false,
        })
        return retained ?? estimate.height
      }),
    )
    this.continuousHeightProvenance = nextProvenance
    this.continuousEstimateSemantics = nextSemantics
    return nextSemantics
  }

  pruneContinuousEstimateJournal(): void {
    for (const id of [...this.dirtyContinuousEstimateRootIds]) {
      if (!this.host.indexById.has(id)) this.dirtyContinuousEstimateRootIds.delete(id)
    }
    for (const id of [...this.stronglyInvalidContinuousEstimateRootIds]) {
      if (!this.host.indexById.has(id)) {
        this.stronglyInvalidContinuousEstimateRootIds.delete(id)
      }
    }
  }

  notifyModelRebuild(): void {
    if (this.continuousEstimateJournalSuspended) {
      this.continuousProjectionChangePending = true
    } else {
      this.host.notifyContinuousProjectionChange()
    }
  }

  resolveModelHeightEstimate(blockId: string): ModelHeightEstimate {
    return estimateModelBlockHeightDetails(this.host.doc, blockId, {
      estimatedHeights: this.host.estimatedHeights,
      defaultHeight: DEFAULT_ESTIMATED_HEIGHT,
      layoutMode: 'flow',
    })
  }

  readContinuousEstimateSemantics(
    blockId: string,
  ): ContinuousEstimateSemantics {
    const props = this.host.doc.model.getProps?.(blockId)
    const flavour = this.host.doc.model.getFlavour(blockId)
    const nodeType = this.host.doc.model.getNodeType?.(blockId)
    const plainTextOnly = typeof flavour === 'string' &&
      this.host.doc.schemas?.get(flavour, false)?.metadata.plainTextOnly === true
    return {
      flavour,
      nodeType,
      heading: nodeType === BlockNodeType.editable && !plainTextOnly
        ? props?.['heading'] ?? null
        : null,
    }
  }

  refreshContinuousEstimateSemantics(blockId: string): boolean {
    const previous = this.continuousEstimateSemantics.get(blockId)
    const next = this.readContinuousEstimateSemantics(blockId)
    this.continuousEstimateSemantics.set(blockId, next)
    const wasPlacement = previous?.flavour === 'placement-layout'
    const isPlacement = next.flavour === 'placement-layout'
    if (previous !== undefined && wasPlacement !== isPlacement) {
      this.host.onRootPlacementKindChange(blockId, isPlacement)
    }
    return previous !== undefined && (
      previous.flavour !== next.flavour ||
      previous.nodeType !== next.nodeType ||
      previous.heading !== next.heading
    )
  }

  journalContinuousEstimateRefresh(
    rootIds?: readonly string[],
    stronglyInvalidRootIds: readonly string[] = [],
  ): void {
    stronglyInvalidRootIds.forEach(id => {
      if (this.host.indexById.has(id)) {
        this.stronglyInvalidContinuousEstimateRootIds.add(id)
      }
    })
    if (rootIds === undefined) {
      this.dirtyAllContinuousEstimates = true
      this.dirtyContinuousEstimateRootIds.clear()
      return
    }
    if (this.dirtyAllContinuousEstimates) return
    rootIds.forEach(id => {
      if (this.host.indexById.has(id)) this.dirtyContinuousEstimateRootIds.add(id)
    })
  }

  clearContinuousEstimateJournal(): void {
    this.dirtyAllContinuousEstimates = false
    this.dirtyContinuousEstimateRootIds.clear()
    this.stronglyInvalidContinuousEstimateRootIds.clear()
    this.continuousProjectionChangePending = false
  }

  flushContinuousEstimateJournal(): boolean {
    if (
      !this.dirtyAllContinuousEstimates &&
      !this.dirtyContinuousEstimateRootIds.size &&
      !this.continuousProjectionChangePending
    ) {
      return false
    }

    const projectionChangePending = this.continuousProjectionChangePending
    const replayAll = this.dirtyAllContinuousEstimates
    const rootIds = replayAll
      ? [...this.host.blockIds]
      : [...this.dirtyContinuousEstimateRootIds]
    const stronglyInvalidRootIds = [
      ...this.stronglyInvalidContinuousEstimateRootIds,
    ]
    this.clearContinuousEstimateJournal()
    try {
      const changed = this.applyModelEstimateBatch(
        rootIds,
        stronglyInvalidRootIds,
      )
      if (changed || projectionChangePending) {
        this.host.notifyContinuousProjectionChange()
      }
      return changed || projectionChangePending
    } catch (error) {
      this.continuousProjectionChangePending ||= projectionChangePending
      if (replayAll) {
        this.journalContinuousEstimateRefresh(
          undefined,
          stronglyInvalidRootIds,
        )
      } else {
        this.journalContinuousEstimateRefresh(rootIds, stronglyInvalidRootIds)
      }
      throw error
    }
  }

  applyModelEstimateBatch(
    rootIds: readonly string[],
    stronglyInvalidRootIds: readonly string[] = [],
  ): boolean {
    return this.commitModelEstimateBatch(
      this.prepareModelEstimateBatch(rootIds, stronglyInvalidRootIds),
    )
  }

  prepareModelEstimateBatch(
    rootIds: readonly string[],
    stronglyInvalidRootIds: readonly string[] = [],
  ): readonly ContinuousModelEstimateApplication[] {
    const stronglyInvalid = new Set(stronglyInvalidRootIds)
    const applications: ContinuousModelEstimateApplication[] = []
    rootIds.forEach(id => {
      const index = this.host.indexById.get(id)
      if (index === undefined) return
      const estimate = this.resolveModelHeightEstimate(id)
      const previous = this.continuousHeightProvenance.get(id) ?? {
        previousModelDriven: false,
        hasMeasuredHeight: false,
        measurementFresh: false,
      }
      const applicationState: ModelHeightEstimateApplicationState = {
        ...previous,
        hasMeasuredHeight: stronglyInvalid.has(id)
          ? false
          : previous.hasMeasuredHeight,
        measurementFresh: false,
      }
      const apply = shouldApplyModelHeightEstimate(estimate, applicationState)
      const geometryChanged = apply && Math.abs(
        this.host.heights.get(index) - estimate.height,
      ) > HEIGHT_MEASUREMENT_EPSILON
      applications.push({
        id,
        index,
        estimate,
        semantics: this.readContinuousEstimateSemantics(id),
        provenance: {
          previousModelDriven: estimate.modelDriven,
          hasMeasuredHeight: apply
            ? false
            : applicationState.hasMeasuredHeight,
          measurementFresh: false,
        },
        geometryChanged,
      })
    })
    return applications
  }

  commitModelEstimateBatch(
    applications: readonly ContinuousModelEstimateApplication[],
  ): boolean {
    let changed = false
    applications.forEach(application => {
      this.continuousHeightProvenance.set(
        application.id,
        application.provenance,
      )
      this.continuousEstimateSemantics.set(
        application.id,
        application.semantics,
      )
      if (!application.geometryChanged) return
      this.host.heights.update(application.index, application.estimate.height)
      changed = true
    })
    return changed
  }

  applyMeasuredHeight(
    id: string,
    index: number,
    height: number,
    previous: ModelHeightEstimateApplicationState,
  ): boolean {
    // Provenance changes even when the observer reports the same geometry;
    // the next model fallback must know that a fresh DOM measurement exists.
    this.continuousHeightProvenance.set(id, {
      ...previous,
      hasMeasuredHeight: true,
      measurementFresh: true,
    })
    if (Math.abs(this.host.heights.get(index) - height) <= HEIGHT_MEASUREMENT_EPSILON) return false
    this.host.heights.update(index, height)
    return true
  }

  reset(): void {
    this.continuousHeightProvenance.clear()
    this.continuousEstimateSemantics.clear()
    this.clearContinuousEstimateJournal()
    this.continuousEstimateJournalSuspended = false
  }
}
