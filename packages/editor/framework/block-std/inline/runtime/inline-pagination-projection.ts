import {ScrollBlot, TextBlot} from '../blot'
import {readInlinePaginationLayout} from './inline-pagination-layout'

export const INLINE_PAGINATION_GAP_ATTRIBUTE =
  'data-bc-inline-pagination-gap'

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

/**
 * 可逆的行内分页 DOM 投影。它只拆分真实 TextBlot 并插入零模型长度节点，
 * revoke 后恢复规范 DOM 顺序并合并所有临时文本段。
 *
 * @internal Pagination view only.
 */
export class InlinePaginationProjection {
  private _splits: Array<readonly [TextBlot, TextBlot]> = []
  private _markers: HTMLElement[] = []
  private _signature = ''
  private _containerWidthSnapshot?: {value: string; priority: string}
  private _containerPaddingSnapshot?: {value: string; priority: string}
  private _autoTableSizing = false

  constructor(private readonly _scroll: ScrollBlot) {}

  get active(): boolean {
    return this._markers.length > 0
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
      const layout = readInlinePaginationLayout(this._scroll.domNode)
      this._freezeContainerWidth(layout.width)
      for (const offset of [...new Set(normalized.map(gap => gap.offset))]) {
        const split = this._scroll.splitTextForLayout(offset)
        if (split) this._splits.push(split)
      }
      this._applyFlow(normalized, layout.paddingBottom)
      this._signature = signature
      return true
    } catch {
      this.revoke()
      return false
    }
  }

  revoke(): void {
    if (
      !this._markers.length
      && !this._splits.length
      && !this._signature
      && !this._containerWidthSnapshot
      && !this._containerPaddingSnapshot
      && this._hasCanonicalDomOrder()
    ) {
      return
    }

    this._scroll.restoreCanonicalDomOrder()
    for (const marker of this._markers) marker.remove()
    this._markers = []
    for (let index = this._splits.length - 1; index >= 0; index--) {
      this._scroll.mergeLayoutTextSplit(this._splits[index])
    }
    this._splits = []
    this._signature = ''
    this._autoTableSizing = false
    const padding = this._containerPaddingSnapshot
    this._containerPaddingSnapshot = undefined
    if (padding?.value) {
      this._scroll.domNode.style.setProperty('padding-bottom', padding.value, padding.priority)
    } else if (padding) {
      this._scroll.domNode.style.removeProperty('padding-bottom')
    }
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

    this._containerWidthSnapshot = {
      value: container.style.getPropertyValue('width'),
      priority: container.style.getPropertyPriority('width'),
    }
    container.style.setProperty('width', `${width}px`)
  }

  private _restoreContainerWidth(): void {
    const snapshot = this._containerWidthSnapshot
    if (!snapshot) return
    this._containerWidthSnapshot = undefined
    if (snapshot.value) {
      this._scroll.domNode.style.setProperty(
        'width',
        snapshot.value,
        snapshot.priority,
      )
    } else {
      this._scroll.domNode.style.removeProperty('width')
    }
  }

  /**
   * A full-line float advances actual line boxes instead of painting text at a
   * relative offset. WebKit's native selection/AX line walk must see the same
   * coordinates that are painted. Keep its border box zero-width so a Range
   * cannot mistake this zero-model-length spacer for a glyph or inline Embed.
   * The inline margin reserves a full line without ending the paragraph's
   * formatting context (including justification, indentation and hard breaks).
   */
  private _applyFlow(gaps: readonly InlinePaginationGap[], paddingBottom: number): void {
    const container = this._scroll.domNode
    const leaves = this._scroll.leaves
    const breakNode = this._scroll.children.find(child => child.type === 'break')?.domNode ?? null
    let leafIndex = 0
    let offset = 0
    let trailingGap = 0
    for (const gap of gaps) {
      while (leafIndex < leaves.length && offset < gap.offset) {
        offset += leaves[leafIndex++].length
      }
      if (offset !== gap.offset) {
        throw new Error(`Inline pagination offset ${gap.offset} is not projectable`)
      }
      const anchor = gap.offset === 0 && this._scroll.leadingGapNode?.parentNode === container
        ? this._scroll.leadingGapNode
        : leaves[leafIndex]?.domNode ?? breakNode
      const marker = buildInlinePaginationGapMarker(gap)
      marker.style.width = '0'
      if (gap.offset === this._scroll.textLength) {
        // No following line can contain a terminal float. Preserve the old
        // height-only end-gap behavior without shifting any painted text.
        trailingGap += gap.height
        marker.style.display = 'none'
      } else {
        marker.style.cssFloat = 'left'
        marker.style.marginInlineStart = '100%'
      }
      container.insertBefore(marker, anchor)
      this._markers.push(marker)
    }
    if (trailingGap > 0) {
      this._containerPaddingSnapshot = {
        value: container.style.getPropertyValue('padding-bottom'),
        priority: container.style.getPropertyPriority('padding-bottom'),
      }
      container.style.setProperty('padding-bottom', `${paddingBottom + trailingGap}px`)
    }
  }

  private _isHealthy(expectedMarkerCount: number): boolean {
    return this._markers.length === expectedMarkerCount
      && this._markers.every(marker =>
        marker.isConnected && marker.parentNode === this._scroll.domNode,
      )
      && this._hasCanonicalDomOrder()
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
