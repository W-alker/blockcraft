import {BlotType, IFormattedBlot, LeafBlot} from "./blot";
import {DeltaInsertEmbed, IInlineNodeAttrs} from "../../types";
import {INLINE_ELEMENT_TAG} from "../const";
import setAttributes from "../setAttributes";
import {createZeroSpace} from "../../../utils";
import {
  tryUpdateEmbedView,
  type EmbedConverter,
} from '@ccc/blockcraft/framework/block-std/primitives';

/** @internal Build a primitive identity key for pooling reusable EmbedBlots. */
export function embedDeltaReuseKey(delta: DeltaInsertEmbed): string | null {
  const keys = Object.keys(delta.insert)
  if (keys.length !== 1) return null
  const key = keys[0]
  const value = delta.insert[key]
  if (
    typeof value === 'string' ||
    (typeof value === 'number' && !Number.isNaN(value)) ||
    typeof value === 'boolean'
  ) {
    return `${key}\0${typeof value}:${String(value)}`
  }
  return null
}

/**
 * EmbedBlot represents an atomic inline embed (mention, formula, inline-image, etc.).
 *
 * Its logical length is always 1.
 *
 * DOM contract:
 * ```
 *   <c-element [attrs]>
 *     <span contenteditable="false">
 *       <!-- embed view rendered by converter -->
 *     </span>
 *     <span data-zero-space="true">​</span>
 *   </c-element>
 * ```
 *
 * The trailing zero-width space is the caret parking spot for "after embed" position.
 *
 * Lifecycle: the EmbedBlot owns its converter reference and delta snapshot,
 * so that `detach()` can automatically call `converter.onDestroy()`.
 */
export class EmbedBlot extends LeafBlot implements IFormattedBlot {
  readonly type = BlotType.Embed
  readonly length = 1

  attrs: IInlineNodeAttrs | undefined

  private _embedElement: HTMLElement
  private _converter: EmbedConverter | null
  private _delta: DeltaInsertEmbed

  constructor(
    embedView: HTMLElement,
    attrs?: IInlineNodeAttrs,
    converter?: EmbedConverter | null,
    delta?: DeltaInsertEmbed
  ) {
    const cElement = document.createElement(INLINE_ELEMENT_TAG)
    const span = document.createElement('span')
    span.setAttribute('contenteditable', 'false')
    span.appendChild(embedView)
    if (attrs) setAttributes(cElement, attrs)
    cElement.append(span, createZeroSpace())
    super(cElement)
    this._embedElement = embedView
    this.attrs = attrs
    this._converter = converter ?? null
    this._delta = delta ?? { insert: {} } as DeltaInsertEmbed
  }

  get cElement(): HTMLElement {
    return this.domNode as HTMLElement
  }

  get embedElement(): HTMLElement {
    return this._embedElement
  }

  get gapNode(): HTMLElement {
    return this.cElement.querySelector('[data-zero-space="true"]') as HTMLElement
  }

  get embedKey(): string {
    return Object.keys(this._delta.insert)[0] ?? ''
  }

  get reuseKey(): string | null {
    return embedDeltaReuseKey(this._delta)
  }

  /**
   * Reuse this blot's live DOM element for a rebuilt/moved embed delta when its
   * converter supports lossless in-place patching (e.g. keeping a decoded `<img>`).
   */
  tryReuse(nextDelta: DeltaInsertEmbed): boolean {
    if (!this._converter) return false
    const key = this.reuseKey
    if (!key || embedDeltaReuseKey(nextDelta) !== key) return false

    const wrapper = this._embedElement.parentElement
    if (!wrapper || wrapper.tagName !== 'SPAN' || wrapper.getAttribute('contenteditable') !== 'false') {
      return false
    }

    try {
      if (!tryUpdateEmbedView(this._converter, this._embedElement, nextDelta, this._delta)) {
        return false
      }
    } catch {
      return false
    }

    if (wrapper.childNodes.length !== 1 || wrapper.firstChild !== this._embedElement) {
      wrapper.replaceChildren(this._embedElement)
    }
    let gap = this.gapNode
    if (!gap || gap.parentElement !== this.cElement) {
      gap = createZeroSpace()
    } else if (
      gap.childNodes.length !== 1 ||
      gap.firstChild?.nodeType !== Node.TEXT_NODE ||
      gap.textContent !== '\u200B'
    ) {
      gap.textContent = '\u200B'
    }
    if (
      this.cElement.childNodes.length !== 2 ||
      this.cElement.firstChild !== wrapper ||
      this.cElement.lastChild !== gap
    ) {
      this.cElement.replaceChildren(wrapper, gap)
    }

    const attrPatch: Record<string, any> = {}
    for (const prevKey of Object.keys(this.attrs ?? {})) {
      attrPatch[prevKey] = null
    }
    const nextAttrs: Record<string, any> = {}
    for (const [attrKey, attrValue] of Object.entries(nextDelta.attributes ?? {})) {
      if (attrValue !== null && attrValue !== undefined) {
        attrPatch[attrKey] = attrValue
        nextAttrs[attrKey] = attrValue
      }
    }
    this.attrs = Object.keys(nextAttrs).length ? (nextAttrs as IInlineNodeAttrs) : undefined
    if (Object.keys(attrPatch).length) {
      setAttributes(this.cElement, attrPatch as IInlineNodeAttrs)
    }
    this.cElement.classList.remove('bc-inline-embed--selected')
    this._delta = {
      insert: {...nextDelta.insert},
      ...(this.attrs ? {attributes: this.attrs} : {}),
    }
    return true
  }

  /**
   * Update formatting attributes on the outer c-element.
   * Merges with existing attrs; null values remove the attribute (delta semantics).
   */
  format(attrs: IInlineNodeAttrs) {
    const merged: Record<string, any> = {...(this.attrs || {})}
    for (const [k, v] of Object.entries(attrs)) {
      if (v === null || v === undefined) {
        delete merged[k]
      } else {
        merged[k] = v
      }
    }
    this.attrs = Object.keys(merged).length ? merged as IInlineNodeAttrs : undefined

    // 通用 DOM 格式属性（a:/d:/s:）直接、廉价地落到外层 c-element。
    setAttributes(this.cElement, attrs)

    // 无前缀的 embed 语义属性（如 mentionId/mentionType）决定 converter 渲染出的
    // 内层视图，setAttributes 不认这些 key。一旦它们变化（典型：远端 format 改了
    // mention 指向），必须刷新内层视图——优先尝试原位增量同步以保留已解码的媒体元素，
    // 不支持原位更新时回退到 converter.toView 重建。
    // a:/d:/s: 的常规格式化（加粗/颜色，含跨越 embed 的范围格式）不会命中这里，
    // 避免给 latex 等 embed 带来无谓的 KaTeX 重渲染。
    const hasSemanticChange = Object.keys(attrs).some(
      k => !k.startsWith('a:') && !k.startsWith('d:') && !k.startsWith('s:')
    )
    const nextDelta: DeltaInsertEmbed = {insert: this._delta.insert, attributes: this.attrs}
    if (hasSemanticChange && this._converter) {
      try {
        if (!tryUpdateEmbedView(this._converter, this._embedElement, nextDelta, this._delta)) {
          const newView = this._converter.toView(nextDelta)
          this._converter.onDestroy?.(this._embedElement, this._delta)
          this._embedElement.replaceWith(newView)
          this._embedElement = newView
        }
      } catch {
        // converter 渲染失败：保留旧视图，整段 rerender 是最终兜底
      }
    }
    this._delta = nextDelta
  }

  /**
   * Remove from DOM and call converter.onDestroy if registered.
   */
  override detach() {
    this._converter?.onDestroy?.(this._embedElement, this._delta)
    super.detach()
  }
}
