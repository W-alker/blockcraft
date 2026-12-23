import {ScrollBlot, TextBlot, EmbedBlot, BlotType, IBlot} from "../blot";
import {EmbedConverterMap} from "../blot/scroll-blot";
import {InlinePositionMapper, PointAffinity, IDomPoint} from "../position/inline-position-mapper";
import {DeltaInsert, DeltaOperation, InlineModel} from "../../types";
import type {EmbedConverter} from "../index";
import {InlineFloatLayoutController} from './inline-float-layout'
import {
  InlinePaginationGap,
  InlinePaginationProjection,
} from './inline-pagination-projection'
import {
  graphemeBoundaries,
  isStandaloneBmpGraphemeUnit,
} from './grapheme-boundaries'
import {
  InlinePaginationLineStart,
  registerInlinePaginationAccess,
} from './inline-pagination-access'
import {prepareInlinePaginationLayout} from './inline-pagination-layout'

const canonicalMutationByRuntime = new WeakMap<
  InlineRuntime,
  (mutation: () => void) => void
>()

/** @internal Shared only by bundled InlineRuntime subclasses. */
export function runInlineRuntimeCanonicalMutation(
  runtime: InlineRuntime,
  mutation: () => void,
): void {
  canonicalMutationByRuntime.get(runtime)?.(mutation)
}

const PAGINATION_LINE_TOLERANCE = 0.75
const PAGINATION_EXACT_LINE_LIMIT = 64

/** Resolve layout-px line metrics into the same visual coordinate space as BCR. */
function visualScaleForLayout(
  element: HTMLElement,
  rect: DOMRect,
): number {
  const layoutHeight = element.offsetHeight
  if (
    layoutHeight > 0
    && Number.isFinite(rect.height)
    && rect.height > 0
  ) {
    return rect.height / layoutHeight
  }
  const layoutWidth = element.offsetWidth
  if (
    layoutWidth > 0
    && Number.isFinite(rect.width)
    && rect.width > 0
  ) {
    return rect.width / layoutWidth
  }
  return 1
}

/**
 * Collapse the client rects of rich inline runs into visual lines.
 *
 * A single line can contain text, emoji and differently formatted c-elements.
 * Their ink tops routinely differ by several pixels, so de-duplicating only by
 * `rect.top` turns one visual line into multiple pagination candidates. A cut
 * resolved from such a false candidate lands in the middle of the line and
 * leaves its leading text painted across the page gap.
 */
function visualLineTops(rects: readonly DOMRect[]): number[] {
  const visible = rects
    .filter(rect =>
      (rect.width > 0.01 || rect.height > 0.01)
      && Number.isFinite(rect.top)
      && Number.isFinite(rect.bottom),
    )
    .sort((left, right) => left.top - right.top || left.left - right.left)
  const lines: Array<{top: number; bottom: number}> = []

  for (const rect of visible) {
    const rectBottom = Math.max(rect.top, rect.bottom)
    let line = lines[lines.length - 1]
    const overlapsLastLine = line
      && (
        Math.min(line.bottom, rectBottom)
          - Math.max(line.top, rect.top)
          > PAGINATION_LINE_TOLERANCE
      )
    if (!overlapsLastLine) {
      line = {top: rect.top, bottom: rectBottom}
      lines.push(line)
      continue
    }
    line.top = Math.min(line.top, rect.top)
    line.bottom = Math.max(line.bottom, rectBottom)
  }

  return lines
    .sort((left, right) => left.top - right.top)
    .map(line => line.top)
}

/** Keep line candidates distributed across the full natural block height. */
function sampleLineTops(tops: readonly number[], limit: number): number[] {
  if (tops.length <= limit) return [...tops]
  const sampled: number[] = []
  for (let index = 1; index <= limit; index++) {
    const sourceIndex = Math.min(
      tops.length - 1,
      Math.floor(index * tops.length / (limit + 1)),
    )
    const top = tops[sourceIndex]
    if (sampled[sampled.length - 1] !== top) sampled.push(top)
  }
  return sampled
}

function estimatedLineTops(
  containerTop: number,
  containerHeight: number,
  lineHeight: number,
  estimatedLineCount: number,
  limit: number,
): number[] {
  const sampleCount = Math.min(limit, Math.max(0, estimatedLineCount - 1))
  const tops: number[] = []
  for (let index = 1; index <= sampleCount; index++) {
    const lineIndex = Math.max(
      1,
      Math.min(
        estimatedLineCount - 1,
        Math.floor(index * estimatedLineCount / (sampleCount + 1)),
      ),
    )
    const top = containerTop
      + lineIndex * containerHeight / estimatedLineCount
    if (tops[tops.length - 1] !== top) tops.push(top)
  }
  return tops
}

/**
 * InlineRuntime is the per-block coordinator that owns a ScrollBlot tree
 * and an InlinePositionMapper.
 *
 * It serves as the single entry point for:
 * - Full render from delta snapshot
 * - Incremental delta patch
 * - Model offset <-> DOM point conversion (delegated to mapper)
 * - Embed lifecycle tracking
 *
 * Usage:
 * ```ts
 *   const rt = new InlineRuntime(container, embedConverters)
 *   rt.render(deltas)                    // full rebuild
 *   rt.applyDelta(ops)                   // incremental patch
 *   rt.mapper.modelPointToDomPoint(...)   // model->DOM
 *   rt.mapper.domPointToModelPoint(...)   // DOM->model
 * ```
 *
 * The runtime does NOT own the Y.Text or trigger Yjs transactions;
 * that remains the responsibility of EditableBlockComponent / DocCRUD.
 */
export class InlineRuntime {
  private _scrollBlot: ScrollBlot
  private readonly _mapper: InlinePositionMapper
  private readonly _inlineFloatLayout: InlineFloatLayoutController
  private readonly _paginationProjection: InlinePaginationProjection
  private _releaseFloatForPagination?: () => void
  private _releasePaginationAccess: () => void = () => undefined
  private readonly _paginationProjectionInvalidatedListeners = new Set<() => void>()
  private readonly _paginationOptions?: {
    beginSelectionProjection?: () => (() => void)
    lineContainerTag?: 'c-line'
  }

  constructor(
    readonly container: HTMLElement,
    embedConverters: EmbedConverterMap,
    options?: {
      /** @internal SelectionManager-backed DOM projection guard. */
      beginSelectionProjection?: () => (() => void)
      /** @internal Opt-in canonical logical lines for code editing surfaces. */
      lineContainerTag?: 'c-line'
    },
  ) {
    canonicalMutationByRuntime.set(
      this,
      mutation => this._runCanonicalMutation(mutation),
    )
    this._paginationOptions = options
    this._scrollBlot = new ScrollBlot(container, embedConverters, {lineContainerTag: options?.lineContainerTag})
    this._mapper = new InlinePositionMapper()
    this._mapper.setScrollBlot(this._scrollBlot)
    this._paginationProjection = new InlinePaginationProjection(this._scrollBlot)
    this._inlineFloatLayout = new InlineFloatLayoutController(
      container,
      this._scrollBlot,
    )
    this._releasePaginationAccess = registerInlinePaginationAccess(this, {
      apply: gaps => this._applyPaginationGaps(gaps),
      clear: () => this._clearPaginationGaps(),
      measureLineStarts: limit => this._measurePaginationLineStarts(limit),
      prepareLayout: () => this._preparePaginationLayout(),
      projectionWritable: () =>
        this._inlineFloatLayout.paginationProjectionWritable,
      whenProjectionWritable: listener =>
        this._inlineFloatLayout.whenPaginationProjectionWritable(listener),
      subscribeProjectionInvalidated: listener => {
        this._paginationProjectionInvalidatedListeners.add(listener)
        return () => this._paginationProjectionInvalidatedListeners.delete(listener)
      },
    })
  }

  get scrollBlot(): ScrollBlot {
    return this._scrollBlot
  }

  get mapper(): InlinePositionMapper {
    return this._mapper
  }

  get textLength(): number {
    return this._scrollBlot.textLength
  }

  /**
   * Full rebuild from a delta snapshot.
   * Replaces all existing blots and DOM.
   */
  render(deltas: InlineModel) {
    this._runCanonicalMutation(() => this._scrollBlot.build(deltas))
  }

  /**
   * Apply incremental delta operations.
   * Updates the blot tree and patches the DOM in-place.
   */
  applyDelta(ops: DeltaOperation[]) {
    this._runCanonicalMutation(() => this._scrollBlot.applyDelta(ops))
  }

  /**
   * Shared boundary for subclasses that patch the canonical Blot tree.
   * Pagination projection is revoked before the mutation and its owner is
   * notified afterwards so cached page gaps can be replayed deterministically.
   */
  private _runCanonicalMutation(mutation: () => void): void {
    const paginationProjectionInvalidated = this._prepareForMutation()
    try {
      mutation()
      this._inlineFloatLayout.sync()
    } finally {
      if (paginationProjectionInvalidated) {
        for (const listener of [...this._paginationProjectionInvalidatedListeners]) {
          listener()
        }
      }
    }
  }

  /** @internal Used by IME and wrapped-image pointer interactions. */
  acquireFloatLayoutFreeze(): () => void {
    return this._inlineFloatLayout.acquireFreeze()
  }

  /** @internal Re-sync active float clamping and first-line hanging compensation after container indent changes. */
  refreshFloatLayout(): void {
    if (this._inlineFloatLayout.hasFloatOwner) {
      this._inlineFloatLayout.refresh()
    }
  }

  /** @internal Optional native preedit anchor, owned and released by CompositionSession. */
  acquireCompositionCaret(_modelOffset: number): (() => void) | null {
    return null
  }

  /** @internal One synchronous batch's canonical layout reads. */
  private _preparePaginationLayout(): (() => void) | undefined {
    // Existing gaps contribute padding and can freeze an obsolete width. Only
    // canonical containers can be prepared without first mutating their DOM.
    if (
      this._paginationProjection.active
      || !this._inlineFloatLayout.paginationProjectionWritable
    ) return undefined
    try {
      return prepareInlinePaginationLayout(this.container)
    } catch {
      // The normal apply path owns detached/stale-view failure handling.
      return undefined
    }
  }

  /** @internal Apply zero-model-length gaps at Y.Text offsets. */
  private _applyPaginationGaps(gaps: readonly InlinePaginationGap[]): boolean {
    if (!gaps.length) {
      this._clearPaginationGaps()
      return true
    }
    if (
      !this._inlineFloatLayout.canWritePaginationProjection(
        !!this._releaseFloatForPagination,
      )
    ) {
      return false
    }
    const releaseSelectionGuard = this._beginSelectionProjection?.()
    try {
      if (!this._releaseFloatForPagination) {
        this._releaseFloatForPagination = this._inlineFloatLayout.acquireFreeze()
      }
      const applied = this._paginationProjection.apply(gaps)
      if (!applied) this._clearPaginationGaps()
      return applied
    } finally {
      releaseSelectionGuard?.()
    }
  }

  /** @internal Pagination view only. */
  private _clearPaginationGaps(): void {
    const hadProjection = this._paginationProjection.active
      || !!this._releaseFloatForPagination
    if (!hadProjection) return

    const releaseSelectionGuard = this._beginSelectionProjection?.()
    try {
      this._paginationProjection.revoke()
      const releaseFloat = this._releaseFloatForPagination
      this._releaseFloatForPagination = undefined
      if (releaseFloat) {
        releaseFloat()
        this._inlineFloatLayout.sync()
      }
    } finally {
      releaseSelectionGuard?.()
    }
  }

  /** Restore one canonical DOM once before a model-owned Blot mutation. */
  private _prepareForMutation(): boolean {
    const hasPaginationProjection = this._paginationProjection.active
      || !!this._releaseFloatForPagination
    const releaseSelectionGuard = hasPaginationProjection
      ? this._beginSelectionProjection?.()
      : undefined
    try {
      this._paginationProjection.revoke()
      const releaseFloat = this._releaseFloatForPagination
      this._releaseFloatForPagination = undefined
      releaseFloat?.()
    } finally {
      releaseSelectionGuard?.()
    }
    return hasPaginationProjection
  }

  /**
   * 测出自然行盒的续排锚点。每一项都指向“下一行行首”，因此投影页缝不会切开字素或视觉行。
   * 环绕对象及其占用的视觉行带保持原子；带外行首仍可作为分页锚点。
   *
   * @internal Pagination measurement only.
   */
  private _measurePaginationLineStarts(limit = 2048): InlinePaginationLineStart[] {
    const safeLimit = Math.max(0, Math.floor(limit))
    if (safeLimit === 0 || !this.container.isConnected) {
      return []
    }

    const leafTable = buildPaginationLeafTable(this._scrollBlot)
    const totalLength = leafTable[leafTable.length - 1]?.end ?? 0
    if (totalLength <= 0) {
      return []
    }

    const ownerDoc = this.container.ownerDocument
    const scratchRange = ownerDoc.createRange()
    const hasLineContainers = this._paginationOptions?.lineContainerTag === 'c-line'

    const setScratchRange = (start: number, end: number): Range => {
      if (start > 0 && !hasLineContainers) {
        const sIdx = findLeafEndingAtOrAfter(leafTable, start)
        const sEntry = leafTable[sIdx]
        const localStart = start - sEntry.start
        if (sEntry.textNode && localStart > 0 && localStart < sEntry.text.length) {
          scratchRange.setStart(sEntry.textNode, localStart)
        } else {
          const pt = this._mapper.modelPointToDomPoint(this.container, start, 'after')
          scratchRange.setStart(pt.node, pt.offset)
        }
      } else {
        const pt = this._mapper.modelPointToDomPoint(this.container, start, 'after')
        scratchRange.setStart(pt.node, pt.offset)
      }

      if (end <= start) {
        scratchRange.collapse(true)
        return scratchRange
      }

      if (!hasLineContainers) {
        const eIdx = findLeafEndingAtOrAfter(leafTable, end)
        const eEntry = leafTable[eIdx]
        const localEnd = end - eEntry.start
        if (eEntry.textNode && localEnd > 0 && localEnd <= eEntry.text.length) {
          scratchRange.setEnd(eEntry.textNode, localEnd)
          return scratchRange
        }
      }

      const endAffinity: PointAffinity = hasLineContainers ? 'after' : 'before'
      const endPt = this._mapper.modelPointToDomPoint(this.container, end, endAffinity)
      scratchRange.setEnd(endPt.node, endPt.offset)
      return scratchRange
    }

    try {
      const containerRect = this.container.getBoundingClientRect()
      const containerTop = containerRect.top
      const computedLineHeight = Number.parseFloat(
        getComputedStyle(this.container).lineHeight,
      )
      const lineHeight = Number.isFinite(computedLineHeight) && computedLineHeight > 0
        ? computedLineHeight
        : this._measureFallbackLineHeight(leafTable, scratchRange)
      if (!Number.isFinite(lineHeight) || lineHeight <= 0) return []
      const visualScale = visualScaleForLayout(this.container, containerRect)
      // A numeric computed line-height is layout px, while the glyph BCR
      // fallback is already visual px under CSS zoom. Keep this distinction
      // explicit to avoid applying zoom twice. Embed-only content has no glyph
      // BCR fallback, so its font-size fallback remains layout px and still needs scaling.
      const normalUsesGlyphBcr = !Number.isFinite(computedLineHeight)
        && leafTable.some(entry => entry.textNode !== null && entry.end > entry.start)
      const visualLineHeight = normalUsesGlyphBcr
        ? lineHeight
        : lineHeight * visualScale
      const {rewindOffset, isBoundarySafe} =
        this._inlineFloatLayout.paginationBoundarySession()
      const estimatedLineCount = Math.max(
        1,
        Math.round(containerRect.height / visualLineHeight),
      )
      // Exact native Range rect enumeration is cheap for ordinary paragraphs,
      // but becomes a main-thread trap when repeated across many rich cells.
      // Large blocks resolve a bounded set of vertical targets instead.
      const sampledTops = estimatedLineCount <= PAGINATION_EXACT_LINE_LIMIT
        ? sampleLineTops(
          visualLineTops(
            this._inlineFloatLayout.hasFloatOwner
              ? this._paginationTextClientRects(leafTable, scratchRange)
              : Array.from(setScratchRange(0, totalLength).getClientRects()),
          ).slice(1),
          safeLimit,
        )
        : estimatedLineTops(
          containerTop,
          containerRect.height,
          visualLineHeight,
          estimatedLineCount,
          safeLimit,
        )
      if (!sampledTops.length) return []

      const points: InlinePaginationLineStart[] = []
      let minimumOffset = 1

      try {
        for (const targetTop of sampledTops) {
          const rawOffset = this._findPaginationOffsetAtTop(
            targetTop,
            minimumOffset,
            totalLength,
            leafTable,
            setScratchRange,
          )
          if (rawOffset === null || rawOffset >= totalLength) continue
          const rect = paginationRectAt(rawOffset, totalLength, leafTable, setScratchRange)
          if (!rect) continue
          // Range rects describe glyph ink, not the CSS line box. Using the ink
          // top as consumed height lets the preceding fragment extend into the
          // page backdrop when line-height contains leading. Project against the
          // estimated line-box top so the entire next line moves as one unit.
          const top = rect.top
            - Math.max(0, (visualLineHeight - rect.height) / 2)
            - containerTop
          const offset = rewindOffset(rawOffset, top)
          const splitCandidate = this._scrollBlot.findByOffset(offset)
          // An atomic Embed can paint across several lines. Its final line
          // cannot be left behind while the rest of that same line moves pages.
          if (
            splitCandidate?.blot instanceof EmbedBlot
            && splitCandidate.localOffset === splitCandidate.blot.length
            && Array.from(splitCandidate.blot.cElement.getClientRects()).some(previous =>
              previous.width > 0.01
              && Math.min(previous.bottom, rect.bottom) - Math.max(previous.top, rect.top)
                > PAGINATION_LINE_TOLERANCE,
            )
          ) {
            continue
          }
          if (!isBoundarySafe(offset, top)) {
            continue
          }
          const previous = points[points.length - 1]
          if (
            offset <= (previous?.offset ?? 0)
            || top <= (previous?.top ?? Number.NEGATIVE_INFINITY) + PAGINATION_LINE_TOLERANCE
          ) {
            continue
          }
          const requiresSplitGuard = splitCandidate?.blot instanceof TextBlot
            && splitCandidate.localOffset > 0
            && splitCandidate.localOffset < splitCandidate.blot.length
          points.push({
            offset,
            top,
            // WebKit can keep the split TextBlot's last painted glyph in this
            // line even though the measured model boundary starts the line.
            // Existing Blot boundaries need no split and therefore no spare
            // line; reserving one there would only reduce page utilization.
            visualGuardHeight: requiresSplitGuard
              ? Math.max(visualLineHeight, rect.height)
                  + PAGINATION_LINE_TOLERANCE
              : 0,
          })
          minimumOffset = Math.max(offset, rawOffset) + 1
        }
      } catch {
        return []
      }
      return points
    } finally {
      // Detach the scratch Range from `this.container`'s subtree before
      // `_applyFlow` reparents Blot nodes into `[data-bc-inline-page-slice]`.
      // Leaving live Ranges inside the container forces Blink/WebKit
      // `Document::ranges_` maintenance on every `appendChild`.
      try {
        scratchRange.setStart(ownerDoc, 0)
        scratchRange.collapse(true)
      } catch {
        // Ignore disconnected document edge cases.
      }
    }
  }

  private _measureFallbackLineHeight(
    leafTable: readonly PaginationLeafEntry[],
    scratchRange: Range,
  ): number {
    for (const entry of leafTable) {
      if (!entry.textNode || entry.end <= entry.start) continue
      scratchRange.setStart(entry.textNode, 0)
      scratchRange.setEnd(entry.textNode, Math.min(1, entry.text.length))
      const height = scratchRange.getBoundingClientRect().height
      if (Number.isFinite(height) && height > 0) return height
    }
    const fontSize = Number.parseFloat(getComputedStyle(this.container).fontSize)
    return Number.isFinite(fontSize) && fontSize > 0 ? fontSize * 1.4 : 20
  }

  private _paginationTextClientRects(
    leafTable: readonly PaginationLeafEntry[],
    scratchRange: Range,
  ): DOMRect[] {
    const rects: DOMRect[] = []
    for (const entry of leafTable) {
      if (!entry.textNode || entry.end <= entry.start) continue
      try {
        scratchRange.selectNodeContents(entry.textNode)
        rects.push(...Array.from(scratchRange.getClientRects()))
      } catch {
        return []
      }
    }
    return rects
  }

  private _findPaginationOffsetAtTop(
    targetTop: number,
    minimumOffset: number,
    totalLength: number,
    leafTable: readonly PaginationLeafEntry[],
    setScratchRange: (start: number, end: number) => Range,
  ): number | null {
    let low = Math.max(1, minimumOffset)
    let high = totalLength - 1
    let best = -1

    // Natural inline y is monotonic in model order. Resolve only the sampled
    // sheet-scale targets, rather than cloning and fitting once per visual line.
    while (low <= high) {
      const middle = (low + high) >>> 1
      const rect = paginationRectAt(middle, totalLength, leafTable, setScratchRange)
      if (!rect) {
        low = middle + 1
        continue
      }
      if (rect.top >= targetTop - PAGINATION_LINE_TOLERANCE) {
        best = middle
        high = middle - 1
      } else {
        low = middle + 1
      }
    }
    if (best < 0) return null

    return graphemeStartAtOrBefore(leafTable, best)
  }

  /**
   * Convert a model character index to a DOM point.
   */
  modelPointToDom(index: number, affinity?: PointAffinity): IDomPoint {
    return this._mapper.modelPointToDomPoint(this.container, index, affinity)
  }

  /**
   * Convert a DOM point to a model character index.
   */
  domPointToModel(node: Node, offset: number, options?: { isComposing?: boolean }): number {
    return this._mapper.domPointToModelPoint(this.container, node, offset, options)
  }

  /**
   * Create a DOM Range spanning [startIndex, endIndex).
   */
  modelRangeToDomRange(startIndex: number, endIndex?: number): Range {
    return this._mapper.modelRangeToDomRange(this.container, startIndex, endIndex)
  }

  /**
   * Get DOMRect list for a model range.
   */
  modelRangeToClientRects(startIndex: number, endIndex: number): DOMRect[] {
    return this._mapper.modelRangeToClientRects(this.container, startIndex, endIndex)
  }

  /**
   * Find the leaf blot at a given model offset.
   */
  findBlotByOffset(offset: number): { blot: TextBlot | EmbedBlot; localOffset: number } | null {
    return this._scrollBlot.findByOffset(offset)
  }

  /**
   * Get the model offset of a leaf blot.
   */
  offsetOf(blot: IBlot): number {
    return this._scrollBlot.offsetOf(blot)
  }

  /**
   * Tear down and clean up.
   */
  destroy() {
    canonicalMutationByRuntime.delete(this)
    this._clearPaginationGaps()
    this._releasePaginationAccess()
    this._releasePaginationAccess = () => undefined
    this._paginationProjectionInvalidatedListeners.clear()
    this._inlineFloatLayout.destroy()
    this._scrollBlot.detachAll()
  }

  private get _beginSelectionProjection(): (() => (() => void)) | undefined {
    return this._paginationOptions?.beginSelectionProjection
  }
}

interface PaginationLeafEntry {
  readonly blot: TextBlot | EmbedBlot
  readonly start: number
  readonly end: number
  readonly text: string
  readonly textNode: Text | null
}

function buildPaginationLeafTable(scrollBlot: ScrollBlot): PaginationLeafEntry[] {
  const entries: PaginationLeafEntry[] = []
  let cursor = 0
  for (const leaf of scrollBlot.leaves) {
    if (leaf instanceof TextBlot) {
      const text = leaf.text
      if (!text.length) continue
      const rawNode = (leaf.domNode as HTMLElement).firstElementChild?.firstChild
      entries.push({
        blot: leaf,
        start: cursor,
        end: cursor + text.length,
        text,
        textNode: rawNode instanceof Text ? rawNode : null,
      })
      cursor += text.length
    } else if (leaf instanceof EmbedBlot) {
      entries.push({
        blot: leaf,
        start: cursor,
        end: cursor + leaf.length,
        text: '',
        textNode: null,
      })
      cursor += leaf.length
    }
  }
  return entries
}

function findLeafContaining(
  entries: readonly PaginationLeafEntry[],
  offset: number,
): number {
  let low = 0
  let high = entries.length - 1
  while (low < high) {
    const mid = (low + high) >>> 1
    if (entries[mid].end <= offset) low = mid + 1
    else high = mid
  }
  return low
}

function findLeafEndingAtOrAfter(
  entries: readonly PaginationLeafEntry[],
  offset: number,
): number {
  let low = 0
  let high = entries.length - 1
  while (low < high) {
    const mid = (low + high) >>> 1
    if (entries[mid].end < offset) low = mid + 1
    else high = mid
  }
  return low
}

function nextGraphemeOffset(
  entries: readonly PaginationLeafEntry[],
  offset: number,
  totalLength: number,
): number {
  const entry = entries[findLeafContaining(entries, offset)]
  if (!entry.textNode) {
    return Math.min(totalLength, offset + 1)
  }
  const local = offset - entry.start
  const c1 = entry.text.charCodeAt(local)
  if (isStandaloneBmpGraphemeUnit(c1)) {
    if (local + 1 >= entry.text.length) {
      return Math.min(totalLength, offset + 1)
    }
    if (isStandaloneBmpGraphemeUnit(entry.text.charCodeAt(local + 1))) {
      return offset + 1
    }
  }
  const slice = entry.text.slice(local, Math.min(entry.text.length, local + 64))
  const nextBoundary = graphemeBoundaries(slice).find(boundary => boundary > 0)
  return Math.min(totalLength, offset + (nextBoundary ?? slice.length))
}

function graphemeStartAtOrBefore(
  entries: readonly PaginationLeafEntry[],
  offset: number,
): number {
  const entry = entries[findLeafEndingAtOrAfter(entries, offset)]
  if (!entry.textNode) return offset
  const local = offset - entry.start
  if (local <= 0 || local >= entry.text.length) return offset
  if (
    isStandaloneBmpGraphemeUnit(entry.text.charCodeAt(local - 1))
    && isStandaloneBmpGraphemeUnit(entry.text.charCodeAt(local))
  ) {
    return offset
  }
  const windowStart = Math.max(0, local - 128)
  const slice = entry.text.slice(windowStart, Math.min(entry.text.length, local + 128))
  const boundaries = graphemeBoundaries(slice)
  const target = local - windowStart
  let localBoundary = 0
  for (let i = boundaries.length - 1; i >= 0; i--) {
    if (boundaries[i] <= target) {
      localBoundary = boundaries[i]
      break
    }
  }
  return entry.start + windowStart + localBoundary
}

function paginationRectAt(
  offset: number,
  totalLength: number,
  entries: readonly PaginationLeafEntry[],
  setScratchRange: (start: number, end: number) => Range,
): DOMRect | undefined {
  if (offset < 0 || offset >= totalLength) return undefined
  const end = nextGraphemeOffset(entries, offset, totalLength)
  if (end <= offset) return undefined
  const rects = setScratchRange(offset, end).getClientRects()
  // At a Blot boundary Range can include a zero-width rect from the previous
  // line before the actual glyph. Prefer painted content so the line's first
  // character is not mistaken for part of the previous line. Hard breaks and
  // empty lines still need the height-only fallback.
  let heightFallback: DOMRect | undefined
  for (let index = 0; index < rects.length; index++) {
    const candidate = rects[index]
    if (candidate.width > 0.01) return candidate
    if (!heightFallback && candidate.height > 0.01) {
      heightFallback = candidate
    }
  }
  return heightFallback
}
