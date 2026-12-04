import {BlotType, EmbedBlot, type IBlot, ScrollBlot, TextBlot} from '../blot'
import {
  type PaginationLayoutMetrics,
  readInlinePaginationLayout,
  scheduleInlinePaginationClipCommit,
} from './inline-pagination-layout'

export const INLINE_PAGINATION_GAP_ATTRIBUTE =
  'data-bc-inline-pagination-gap'

export const INLINE_PAGE_SLICE_ATTRIBUTE =
  'data-bc-inline-page-slice'

export interface InlinePaginationGap {
  /** Y.Text UTF-16 offset；页缝自身长度恒为 0。 */
  offset: number
  /** 从当前锚点到下一页内容区顶的总视图高度。 */
  height: number
  /** 纸间背景带相对页缝顶的起点。 */
  backdropOffset: number
  /** 屏幕纸间距高度。 */
  backdropHeight: number
}

export interface InlineStylePropertySnapshot {
  readonly value: string
  readonly priority: string
}

export interface ProjectedPaginationMarker {
  readonly marker: HTMLElement
  readonly height: number
}

/**
 * 可逆的行内分页 DOM 投影。它将每一页内的真实 Blot 节点归入显式块级页切片，
 * 用非浮动的零模型长度页缝分隔，并在编辑容器上扣除页缝绘制带；
 * revoke 后恢复规范 DOM 顺序、容器内联样式并合并所有临时文本段。
 *
 * @internal Pagination view only.
 */
export class InlinePaginationProjection {
  private _splits: Array<readonly [TextBlot, TextBlot]> = []
  private _slices: HTMLElement[] = []
  private _markers: HTMLElement[] = []
  private _signature = ''
  private _projectionToken = 0
  private _containerWidthSnapshot?: InlineStylePropertySnapshot
  private _containerPaddingSnapshot?: InlineStylePropertySnapshot
  private _containerDisplaySnapshot?: InlineStylePropertySnapshot
  private _containerFlexDirectionSnapshot?: InlineStylePropertySnapshot
  private _containerClipSnapshot?: InlineStylePropertySnapshot
  private _releaseCompositionGuard?: () => void
  private _autoTableSizing = false

  constructor(private readonly _scroll: ScrollBlot) {}

  get active(): boolean {
    return this._markers.length > 0 || this._slices.length > 0
  }

  apply(gaps: readonly InlinePaginationGap[]): boolean {
    const normalized = normalizeInlinePaginationGaps(
      gaps,
      this._scroll.textLength,
    )
    const signature = JSON.stringify(normalized)
    const autoTableSizing = this._scroll.domNode.closest('.table-block')
      ?.classList.contains('is-auto-column-width') ?? false
    if (signature === this._signature && autoTableSizing === this._autoTableSizing
      && this._isHealthy(normalized.length)) {
      return true
    }

    this.revoke()
    if (!normalized.length) return true

    try {
      this._autoTableSizing = autoTableSizing
      const token = ++this._projectionToken
      const layout = readInlinePaginationLayout(this._scroll.domNode)
      this._freezeContainerWidth(layout.width)
      for (const offset of [...new Set(normalized.map(gap => gap.offset))]) {
        const split = this._scroll.splitTextForLayout(offset)
        if (split) this._splits.push(split)
      }
      this._applyFlow(normalized, layout, token)
      this._signature = signature
      return true
    } catch {
      this.revoke()
      return false
    }
  }

  revoke(): void {
    this._projectionToken++
    if (
      !this._markers.length
      && !this._slices.length
      && !this._splits.length
      && !this._signature
      && !this._containerWidthSnapshot
      && !this._containerPaddingSnapshot
      && !this._containerDisplaySnapshot
      && !this._containerFlexDirectionSnapshot
      && !this._containerClipSnapshot
      && !this._releaseCompositionGuard
      && this._hasCanonicalDomOrder()
    ) {
      return
    }

    this._releaseCompositionGuard?.()
    this._releaseCompositionGuard = undefined
    this._scroll.restoreCanonicalDomOrder()
    for (const slice of this._slices) slice.remove()
    this._slices = []
    for (const marker of this._markers) marker.remove()
    this._markers = []
    for (let index = this._splits.length - 1; index >= 0; index--) {
      this._scroll.mergeLayoutTextSplit(this._splits[index])
    }
    this._splits = []
    this._signature = ''
    this._autoTableSizing = false
    restoreStyleProperty(this._scroll.domNode, 'clip-path', this._containerClipSnapshot)
    this._containerClipSnapshot = undefined
    restoreStyleProperty(this._scroll.domNode, 'flex-direction', this._containerFlexDirectionSnapshot)
    this._containerFlexDirectionSnapshot = undefined
    restoreStyleProperty(this._scroll.domNode, 'display', this._containerDisplaySnapshot)
    this._containerDisplaySnapshot = undefined
    restoreStyleProperty(this._scroll.domNode, 'padding-bottom', this._containerPaddingSnapshot)
    this._containerPaddingSnapshot = undefined
    this._restoreContainerWidth()
  }

  /**
   * `width: fit-content` 的列表正文会在文本被拆成左右两段后重新计算内在宽度；
   * 宽度一旦变窄，切点前的文字会二次换行，而分页遮罩仍停留在自然布局的旧行顶。
   * 投影存续期间固定自然 content-box 宽度，只稳定排版，不改变模型与分页 offset。
   */
  private _freezeContainerWidth(width: number): void {
    const container = this._scroll.domNode
    // 自动列宽由原生 table layout 持续计算。把当前正文宽度固化为 px 会
    // 反过来成为单元格的内在宽度约束，使表格在父容器缩窄后无法收缩。
    // 只看最近的表格，嵌套手动表格仍保留原有的分页换行保护。
    if (this._autoTableSizing) return
    if (!Number.isFinite(width) || width <= 0) return

    this._containerWidthSnapshot = captureStyleProperty(container, 'width')
    container.style.setProperty('width', `${width}px`)
  }

  private _restoreContainerWidth(): void {
    restoreStyleProperty(this._scroll.domNode, 'width', this._containerWidthSnapshot)
    this._containerWidthSnapshot = undefined
  }

  /**
   * Group each page's Blots into an explicit block slice (`display: flow-root`)
   * separated by non-floating zero-width gap blocks, and place the container in
   * column flex flow while projected. Separating inline formatting contexts
   * prevents WebKit/Blink from filling `inlineSelectionGaps` or painting
   * right-margin float selection bars across inter-page gaps, while explicit
   * `text-indent` / `text-align-last` rules preserve canonical line geometry.
   */
  private _applyFlow(
    gaps: readonly InlinePaginationGap[],
    layout: PaginationLayoutMetrics,
    token: number,
  ): void {
    const container = this._scroll.domNode
    const textLength = this._scroll.textLength
    const leadingGaps: InlinePaginationGap[] = []
    const trailingGaps: InlinePaginationGap[] = []
    const interiorMap = new Map<number, InlinePaginationGap[]>()

    for (const gap of gaps) {
      if (gap.offset === 0) {
        leadingGaps.push(gap)
      } else if (gap.offset === textLength) {
        trailingGaps.push(gap)
      } else {
        let bucket = interiorMap.get(gap.offset)
        if (!bucket) {
          bucket = []
          interiorMap.set(gap.offset, bucket)
        }
        bucket.push(gap)
      }
    }

    const interiorOffsets = [...interiorMap.keys()].sort((a, b) => a - b)
    this._verifyProjectableOffsets(interiorOffsets)

    // If a justified paragraph (with `text-align-last: auto`) contains an
    // internal hard break (`\n`) before a soft-wrapped page cut, split right
    // after the last `\n` of that slice so `text-align-last: justify` applies
    // only to the soft-wrapped tail without stretching earlier `\n` lines.
    const needsSoftWrapJustify = layout.textAlign === 'justify'
      && layout.textAlignLast !== 'justify'
    const justifySubSplitOffsets = new Set<number>()
    if (needsSoftWrapJustify && interiorOffsets.length > 0) {
      const fullText = this._plainSliceText()
      let sliceStart = 0
      for (const cutOffset of interiorOffsets) {
        const segment = fullText.slice(sliceStart, cutOffset)
        const endsWithHardBreak = segment.endsWith('\n') || segment.endsWith('\r')
        if (!endsWithHardBreak) {
          const lastLf = Math.max(segment.lastIndexOf('\n'), segment.lastIndexOf('\r'))
          if (lastLf >= 0 && sliceStart + lastLf + 1 < cutOffset) {
            const subOffset = sliceStart + lastLf + 1
            const split = this._scroll.splitTextForLayout(subOffset)
            if (split) this._splits.push(split)
            justifySubSplitOffsets.add(subOffset)
          }
        }
        sliceStart = cutOffset
      }
    }

    const sliceRanges: Array<{
      pageIndex: number
      start: number
      end: number
      justifyLastLine: boolean
      gapsBefore: readonly InlinePaginationGap[]
    }> = []
    const fullText = needsSoftWrapJustify ? this._plainSliceText() : ''
    let sliceStart = 0
    for (let pageIndex = 0; pageIndex <= interiorOffsets.length; pageIndex++) {
      const sliceEnd = pageIndex < interiorOffsets.length
        ? interiorOffsets[pageIndex]
        : textLength
      const gapsBefore = pageIndex === 0
        ? leadingGaps
        : interiorMap.get(sliceStart) ?? []
      const isFinalPage = pageIndex === interiorOffsets.length
      const segmentText = needsSoftWrapJustify ? fullText.slice(sliceStart, sliceEnd) : ''
      const endsWithHardBreak = segmentText.endsWith('\n') || segmentText.endsWith('\r')

      let subSplit = -1
      if (!isFinalPage && needsSoftWrapJustify && !endsWithHardBreak) {
        for (const candidate of justifySubSplitOffsets) {
          if (candidate > sliceStart && candidate < sliceEnd) {
            subSplit = candidate
            break
          }
        }
      }

      if (subSplit > 0) {
        sliceRanges.push({
          pageIndex,
          start: sliceStart,
          end: subSplit,
          justifyLastLine: false,
          gapsBefore,
        })
        sliceRanges.push({
          pageIndex,
          start: subSplit,
          end: sliceEnd,
          justifyLastLine: true,
          gapsBefore: [],
        })
      } else {
        sliceRanges.push({
          pageIndex,
          start: sliceStart,
          end: sliceEnd,
          justifyLastLine: !isFinalPage && needsSoftWrapJustify && !endsWithHardBreak,
          gapsBefore,
        })
      }
      sliceStart = sliceEnd
    }

    const sliceElements = sliceRanges.map(range =>
      buildInlinePageSlice(range.pageIndex, range.start > 0, range.justifyLastLine),
    )

    if (this._scroll.leadingGapNode) {
      sliceElements[0].appendChild(this._scroll.leadingGapNode)
    }

    let rangeIndex = 0
    let cursor = 0
    for (const child of this._scroll.children) {
      if (child.type === BlotType.Break) {
        sliceElements[sliceElements.length - 1].appendChild(child.domNode)
        continue
      }
      while (
        rangeIndex + 1 < sliceRanges.length
        && cursor >= sliceRanges[rangeIndex].end
      ) {
        rangeIndex++
      }
      sliceElements[rangeIndex].appendChild(child.domNode)
      cursor += child.length
    }

    const docFragment = container.ownerDocument.createDocumentFragment()
    const visibleMarkers: ProjectedPaginationMarker[] = []
    for (let index = 0; index < sliceRanges.length; index++) {
      for (const gap of sliceRanges[index].gapsBefore) {
        const marker = buildInlinePaginationGapMarker(gap)
        marker.style.width = '0'
        docFragment.appendChild(marker)
        this._markers.push(marker)
        visibleMarkers.push({marker, height: gap.height})
      }
      docFragment.appendChild(sliceElements[index])
      this._slices.push(sliceElements[index])
    }

    let trailingGap = 0
    for (const gap of trailingGaps) {
      const marker = buildInlinePaginationGapMarker(gap)
      marker.style.width = '0'
      marker.style.display = 'none'
      trailingGap += gap.height
      docFragment.appendChild(marker)
      this._markers.push(marker)
    }

    this._containerDisplaySnapshot = captureStyleProperty(container, 'display')
    this._containerFlexDirectionSnapshot = captureStyleProperty(container, 'flex-direction')
    container.style.setProperty('display', 'flex')
    container.style.setProperty('flex-direction', 'column')
    container.insertBefore(docFragment, container.firstChild)

    if (trailingGap > 0) {
      this._containerPaddingSnapshot = captureStyleProperty(container, 'padding-bottom')
      container.style.setProperty('padding-bottom', `${layout.paddingBottom + trailingGap}px`)
    }

    if (!this._autoTableSizing && visibleMarkers.length > 0) {
      this._containerClipSnapshot = captureStyleProperty(container, 'clip-path')
      const state = {composing: false, latestClipValue: ''}
      this._releaseCompositionGuard = bindInlinePaginationCompositionClipGuard(
        container,
        this._containerClipSnapshot,
        state,
      )
      scheduleInlinePaginationClipCommit({
        read: () => {
          if (token !== this._projectionToken || !container.isConnected) return undefined
          const clipValue = computeInlinePaginationClipPolygon(container, visibleMarkers)
          if (!clipValue) return undefined
          return () => {
            if (token !== this._projectionToken) return
            state.latestClipValue = clipValue
            if (!state.composing) {
              container.style.setProperty('clip-path', clipValue)
            }
          }
        },
      })
    }
  }

  private _verifyProjectableOffsets(offsets: readonly number[]): void {
    if (!offsets.length) return
    const leaves = this._scroll.leaves
    let leafIndex = 0
    let cursor = 0
    for (const target of offsets) {
      while (leafIndex < leaves.length && cursor < target) {
        cursor += leaves[leafIndex++].length
      }
      if (cursor !== target) {
        throw new Error(`Inline pagination offset ${target} is not projectable`)
      }
    }
  }

  private _plainSliceText(): string {
    let result = ''
    for (const leaf of this._scroll.leaves) {
      if (leaf instanceof TextBlot) result += leaf.text
      else if (leaf instanceof EmbedBlot) result += '\uFFFC'
    }
    return result
  }

  private _isHealthy(expectedMarkerCount: number): boolean {
    if (this._markers.length !== expectedMarkerCount || !this._slices.length) {
      return false
    }
    const container = this._scroll.domNode
    if (
      !this._markers.every(marker => marker.isConnected && marker.parentNode === container)
      || !this._slices.every(slice => slice.isConnected && slice.parentNode === container)
    ) {
      return false
    }
    return this._hasProjectedDomOrder()
  }

  private _hasProjectedDomOrder(): boolean {
    const expected: readonly IBlot[] = this._scroll.children
    const owned = new Set<Node>(expected.map(child => child.domNode))
    const actual: Node[] = []
    for (const slice of this._slices) {
      for (let child = slice.firstChild; child; child = child.nextSibling) {
        if (owned.has(child)) actual.push(child)
      }
    }
    return actual.length === expected.length
      && actual.every((node, index) => node === expected[index].domNode)
  }

  private _hasCanonicalDomOrder(): boolean {
    return this._scroll.hasCanonicalDomOrder()
  }

}

/** @internal Shared with the composed inline-float pagination projection. */
export function normalizeInlinePaginationGaps(
  gaps: readonly InlinePaginationGap[],
  textLength: number,
): InlinePaginationGap[] {
  return gaps
    .filter(gap =>
      Number.isInteger(gap.offset)
      && gap.offset >= 0
      && gap.offset <= textLength
      && Number.isFinite(gap.height)
      && gap.height > 0,
    )
    .map(gap => ({
      offset: gap.offset,
      height: gap.height,
      backdropOffset: Math.max(0, Math.min(gap.height, gap.backdropOffset)),
      backdropHeight: Math.max(
        0,
        Math.min(gap.height - Math.max(0, gap.backdropOffset), gap.backdropHeight),
      ),
    }))
    .sort((left, right) => left.offset - right.offset)
}

/** @internal Shared with the composed inline-float pagination projection. */
export function buildInlinePaginationGapMarker(
  gap: InlinePaginationGap,
): HTMLElement {
  const marker = document.createElement('span')
  marker.setAttribute(INLINE_PAGINATION_GAP_ATTRIBUTE, '')
  marker.setAttribute('contenteditable', 'false')
  marker.setAttribute('aria-hidden', 'true')
  marker.style.display = 'block'
  marker.style.flex = '0 0 auto'
  marker.style.width = '0'
  marker.style.height = `${gap.height}px`
  marker.style.margin = '0'
  marker.style.padding = '0'
  marker.style.lineHeight = '0'
  marker.style.pointerEvents = 'none'
  marker.style.userSelect = 'none'
  marker.style.webkitUserSelect = 'none'
  // 这里只负责把后续文字推到下一页。纸张/页间背景必须由表格级 mask
  // 在统一坐标系中绘制；若每个文字锚点各画一份渐变，多列切点不同时就会
  // 在页内暴露彼此错位的灰色条带。
  marker.style.background = 'transparent'
  return marker
}

/** @internal Shared with the composed inline-float pagination projection. */
export function buildInlinePageSlice(
  pageIndex: number,
  resetFirstLineIndent: boolean,
  justifyLastLine: boolean,
): HTMLElement {
  const slice = document.createElement('span')
  slice.setAttribute(INLINE_PAGE_SLICE_ATTRIBUTE, String(pageIndex))
  slice.style.display = 'flow-root'
  slice.style.flex = '0 0 auto'
  slice.style.minWidth = '0'
  slice.style.maxWidth = '100%'
  slice.style.margin = '0'
  slice.style.padding = '0'
  if (resetFirstLineIndent) {
    slice.style.textIndent = '0px'
  }
  if (justifyLastLine) {
    slice.style.textAlignLast = 'justify'
  }
  return slice
}

/** @internal Capture inline style property before view-only mutation. */
export function captureStyleProperty(
  element: HTMLElement,
  property: string,
): InlineStylePropertySnapshot {
  return {
    value: element.style.getPropertyValue(property),
    priority: element.style.getPropertyPriority(property),
  }
}

/** @internal Restore inline style property captured before view-only mutation. */
export function restoreStyleProperty(
  element: HTMLElement,
  property: string,
  snapshot: InlineStylePropertySnapshot | undefined,
): void {
  if (!snapshot) return
  if (snapshot.value) {
    element.style.setProperty(property, snapshot.value, snapshot.priority)
  } else {
    element.style.removeProperty(property)
  }
}

/**
 * @internal Build an `evenodd` polygon cutout over every visible pagination gap
 * in `container`'s local CSS coordinate system (exact under zoom and transform).
 */
export function computeInlinePaginationClipPolygon(
  container: HTMLElement,
  markers: readonly ProjectedPaginationMarker[],
): string | null {
  const containerRect = container.getBoundingClientRect()
  const start = '-100vmax'
  const end = 'calc(100% + 100vmax)'
  const origin = `${start} ${start}`
  const clipPoints = [
    origin,
    `${end} ${start}`,
    `${end} ${end}`,
    `${start} ${end}`,
    origin,
  ]
  let count = 0
  for (const {marker, height} of markers) {
    if (!marker.isConnected || !(height > 0)) continue
    const markerRect = marker.getBoundingClientRect()
    if (!(markerRect.height > 0)) continue
    const cssPerVisual = height / markerRect.height
    const bandStart = (markerRect.top - containerRect.top) * cssPerVisual
    const bandEnd = bandStart + height
    if (!Number.isFinite(bandStart) || !Number.isFinite(bandEnd) || bandEnd <= bandStart) {
      continue
    }
    clipPoints.push(
      `${start} ${bandStart}px`,
      `${start} ${bandEnd}px`,
      `${end} ${bandEnd}px`,
      `${end} ${bandStart}px`,
      `${start} ${bandStart}px`,
      origin,
    )
    count++
  }
  return count > 0 ? `polygon(evenodd,${clipPoints.join(',')})` : null
}

interface CompositionClipGuardEntry {
  readonly container: HTMLElement
  readonly fallbackSnapshot: InlineStylePropertySnapshot | undefined
  readonly state: {composing: boolean; latestClipValue: string}
  activeSlice: HTMLElement | null
  adjacentMarker: HTMLElement | null
  initialSliceCssHeight: number
  initialMarkerCssHeight: number
  cssPerVisual: number
  ancestorClipRestores: Array<() => void>
}

class DocumentCompositionClipHub {
  private readonly _entries = new Map<HTMLElement, CompositionClipGuardEntry>()
  private _active: CompositionClipGuardEntry | null = null
  private _listening = false
  private _stopScheduled = false

  constructor(private readonly _doc: Document) {}

  register(entry: CompositionClipGuardEntry): () => void {
    const previous = this._entries.get(entry.container)
    if (previous && previous !== entry) {
      this._exitEntry(previous, false)
    }
    this._entries.set(entry.container, entry)
    this._ensureListening()

    let released = false
    return () => {
      if (released) return
      released = true
      this._exitEntry(entry, false)
      if (this._entries.get(entry.container) === entry) {
        this._entries.delete(entry.container)
      }
      if (this._entries.size === 0 && !this._stopScheduled) {
        this._stopScheduled = true
        queueMicrotask(() => {
          this._stopScheduled = false
          if (this._entries.size === 0) {
            this._stopListening()
          }
        })
      }
    }
  }

  private _ensureListening(): void {
    if (this._listening) return
    this._listening = true
    this._doc.addEventListener('compositionstart', this._onCompositionStart, true)
    this._doc.addEventListener('compositionupdate', this._onCompositionUpdate, true)
    this._doc.addEventListener('input', this._onInput, true)
    this._doc.addEventListener('compositionend', this._onCompositionEnd, true)
    this._doc.addEventListener('focusout', this._onFocusOut, true)
  }

  private _stopListening(): void {
    if (!this._listening) return
    this._listening = false
    this._doc.removeEventListener('compositionstart', this._onCompositionStart, true)
    this._doc.removeEventListener('compositionupdate', this._onCompositionUpdate, true)
    this._doc.removeEventListener('input', this._onInput, true)
    this._doc.removeEventListener('compositionend', this._onCompositionEnd, true)
    this._doc.removeEventListener('focusout', this._onFocusOut, true)
  }

  private _resolveEntryAndNode(
    target: EventTarget | null,
  ): {entry: CompositionClipGuardEntry; node: Node} | null {
    const sel = this._doc.getSelection()
    const candidates: Array<Node | null> = [
      sel?.anchorNode ?? null,
      sel?.focusNode ?? null,
      target instanceof Node ? target : null,
    ]
    for (const candidate of candidates) {
      if (!candidate) continue
      let cursor: HTMLElement | null = candidate instanceof HTMLElement
        ? candidate
        : candidate.parentElement
      while (cursor) {
        const hit = this._entries.get(cursor)
        if (hit) return {entry: hit, node: candidate}
        cursor = cursor.parentElement
      }
    }
    return null
  }

  private _resolveComposingSlice(
    entry: CompositionClipGuardEntry,
    candidate: Node | null,
  ): HTMLElement | null {
    if (!candidate) return null
    const {container} = entry
    if (candidate === container) {
      const sel = this._doc.getSelection()
      const idx = Math.max(0, Math.min(container.childNodes.length - 1, sel?.anchorOffset ?? 0))
      const direct = container.childNodes[idx] ?? container.firstElementChild
      if (direct instanceof HTMLElement && direct.hasAttribute(INLINE_PAGE_SLICE_ATTRIBUTE)) {
        return direct
      }
    }
    const element = candidate instanceof Element ? candidate : candidate.parentElement
    return element?.closest<HTMLElement>(`[${INLINE_PAGE_SLICE_ATTRIBUTE}]`) ?? null
  }

  private _findNextVisibleMarker(slice: HTMLElement | null): HTMLElement | null {
    let cursor = slice?.nextElementSibling ?? null
    while (cursor) {
      if (
        cursor instanceof HTMLElement
        && cursor.hasAttribute(INLINE_PAGINATION_GAP_ATTRIBUTE)
        && cursor.style.display !== 'none'
      ) {
        return cursor
      }
      cursor = cursor.nextElementSibling
    }
    return null
  }

  private _captureSliceBaseline(
    entry: CompositionClipGuardEntry,
    slice: HTMLElement | null,
  ): void {
    entry.activeSlice = slice
    entry.adjacentMarker = this._findNextVisibleMarker(slice)
    if (!entry.activeSlice || !entry.adjacentMarker) {
      entry.adjacentMarker = null
      return
    }
    const parsedHeight = Number.parseFloat(entry.adjacentMarker.style.height)
    const markerVisualHeight = entry.adjacentMarker.getBoundingClientRect().height
    if (Number.isFinite(parsedHeight) && parsedHeight > 0 && markerVisualHeight > 0) {
      entry.initialMarkerCssHeight = parsedHeight
      entry.cssPerVisual = parsedHeight / markerVisualHeight
      entry.initialSliceCssHeight = entry.activeSlice.getBoundingClientRect().height * entry.cssPerVisual
    } else {
      entry.adjacentMarker = null
    }
  }

  private _suspendAncestorPaginationClips(entry: CompositionClipGuardEntry): void {
    entry.ancestorClipRestores = []
    const {container} = entry
    const regionOwner = container.closest<HTMLElement>('[data-bc-region-pagination-flow]')
    if (regionOwner) {
      const snap = captureStyleProperty(regionOwner, 'clip-path')
      regionOwner.style.setProperty('clip-path', 'none')
      entry.ancestorClipRestores.push(() => {
        if (regionOwner.isConnected) restoreStyleProperty(regionOwner, 'clip-path', snap)
      })
    }
    const tableOwner = container.closest<HTMLElement>('table')
    if (tableOwner && tableOwner.style.getPropertyValue('clip-path')) {
      const snap = captureStyleProperty(tableOwner, 'clip-path')
      tableOwner.style.removeProperty('clip-path')
      entry.ancestorClipRestores.push(() => {
        if (tableOwner.isConnected) restoreStyleProperty(tableOwner, 'clip-path', snap)
      })
    }
  }

  private _enterComposing(target: EventTarget | null): CompositionClipGuardEntry | null {
    const resolved = this._resolveEntryAndNode(target)
    if (!resolved) return null
    const {entry, node} = resolved
    if (this._active && this._active !== entry) {
      this._exitEntry(this._active, true)
    }
    this._active = entry
    if (!entry.state.composing) {
      entry.state.composing = true
      restoreStyleProperty(entry.container, 'clip-path', entry.fallbackSnapshot)
      this._suspendAncestorPaginationClips(entry)
      this._captureSliceBaseline(entry, this._resolveComposingSlice(entry, node))
    } else if (!entry.activeSlice) {
      this._captureSliceBaseline(entry, this._resolveComposingSlice(entry, node))
    }
    return entry
  }

  private _syncMarkerCompensation(
    entry: CompositionClipGuardEntry,
    target: EventTarget | null,
  ): void {
    if (!entry.state.composing) return
    if (!entry.activeSlice) {
      const resolved = this._resolveEntryAndNode(target)
      if (resolved?.entry === entry) {
        this._captureSliceBaseline(entry, this._resolveComposingSlice(entry, resolved.node))
      }
    }
    if (!entry.activeSlice?.isConnected || !entry.adjacentMarker?.isConnected) return
    const currentSliceCssHeight = entry.activeSlice.getBoundingClientRect().height * entry.cssPerVisual
    const delta = Math.max(0, currentSliceCssHeight - entry.initialSliceCssHeight)
    const nextHeight = Math.max(0, entry.initialMarkerCssHeight - delta)
    entry.adjacentMarker.style.height = `${nextHeight}px`
  }

  private _exitEntry(
    entry: CompositionClipGuardEntry,
    restoreContainerClip: boolean,
  ): void {
    if (this._active === entry) {
      this._active = null
    }
    if (!entry.state.composing) return
    entry.state.composing = false
    if (entry.adjacentMarker?.isConnected && entry.initialMarkerCssHeight > 0) {
      entry.adjacentMarker.style.height = `${entry.initialMarkerCssHeight}px`
    }
    for (let i = entry.ancestorClipRestores.length - 1; i >= 0; i--) {
      entry.ancestorClipRestores[i]()
    }
    entry.ancestorClipRestores = []
    entry.activeSlice = null
    entry.adjacentMarker = null
    entry.initialSliceCssHeight = 0
    entry.initialMarkerCssHeight = 0
    entry.cssPerVisual = 1
    if (restoreContainerClip && entry.state.latestClipValue && entry.container.isConnected) {
      entry.container.style.setProperty('clip-path', entry.state.latestClipValue)
    }
  }

  private readonly _onCompositionStart = (event: CompositionEvent) => {
    this._enterComposing(event.target)
  }

  private readonly _onCompositionUpdate = (event: CompositionEvent) => {
    const active = this._active ?? this._enterComposing(event.target)
    if (active) {
      this._syncMarkerCompensation(active, event.target)
    }
  }

  private readonly _onInput = (event: Event) => {
    const inputEvent = event as InputEvent
    if (!this._active && !inputEvent.isComposing) return
    const active = this._active ?? (inputEvent.isComposing ? this._enterComposing(event.target) : null)
    if (active) {
      this._syncMarkerCompensation(active, event.target)
    }
  }

  private readonly _onCompositionEnd = () => {
    if (this._active) {
      this._exitEntry(this._active, true)
    }
  }

  private readonly _onFocusOut = (event: FocusEvent) => {
    const active = this._active
    if (!active) return
    const root = active.container.closest('[data-blockcraft-root="true"]') ?? active.container
    if (event.relatedTarget instanceof Node && root.contains(event.relatedTarget)) {
      return
    }
    this._exitEntry(active, true)
  }
}

const compositionClipHubs = new WeakMap<Document, DocumentCompositionClipHub>()

/**
 * @internal Suspend pagination `clip-path` (on `container` and any enclosing
 * paginated table/region surface) while native IME preedit is active inside
 * `container`, and let the immediately following page-gap spacer absorb temporary
 * slice height growth so wrapped preedit stays visible without shifting the
 * next page's content down.
 */
export function bindInlinePaginationCompositionClipGuard(
  container: HTMLElement,
  fallbackSnapshot: InlineStylePropertySnapshot | undefined,
  state: {composing: boolean; latestClipValue: string},
): () => void {
  const ownerDoc = container.ownerDocument
  let hub = compositionClipHubs.get(ownerDoc)
  if (!hub) {
    hub = new DocumentCompositionClipHub(ownerDoc)
    compositionClipHubs.set(ownerDoc, hub)
  }
  return hub.register({
    container,
    fallbackSnapshot,
    state,
    activeSlice: null,
    adjacentMarker: null,
    initialSliceCssHeight: 0,
    initialMarkerCssHeight: 0,
    cssPerVisual: 1,
    ancestorClipRestores: [],
  })
}
