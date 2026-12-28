import type {SimpleValue} from '@ccc/blockcraft/global/types';
import type {IInlineNodeAttrs} from './inline';

export type ParagraphNextStyle = 'same' | 'body';

/**
 * root = 'root',
 * block: 普通的块级节点，一般这代表它有children\
 * void: 无children的block节点，且不可编辑，类似html的 \<img /> 闭合标签类型 \
 * editable: 可编辑的文本块节点，和void一样，是最底层的block节点\
 */
export enum BlockNodeType {
  root = 'root',
  block = 'block',
  void = 'void',
  editable = 'editable'
}

export interface IBlockProps {
  textAlign?: 'center' | 'right' | 'justify' | 'distributed'
  depth?: number
  /** Atomic "x y" in layout px, at most two decimals; used in absolute planes. */
  position?: string
  /** Omitted means the default `over` layer. */
  placementLayer?: 'under'
  /** Native CSS animation shorthand using the bundled bc-* keyframes. Null removes it. */
  animation?: string | null
  /** Persisted editable-block fill color. `null` removes the override. */
  backColor?: string | null
  /** Persisted editable-block outline color. `null` removes the override. */
  borderColor?: string | null

  [key: string]: SimpleValue
}

export interface IEditableBlockProps extends IBlockProps {
  depth: number
  heading?: number
  /** Fixed base font size in CSS pixels; null inherits the semantic size. */
  fs?: number | null
  /** Independent paragraph multiplier; omitted/null means 1. */
  pfs?: number | null
  /** Compact unitless line-height ratio; omitted inherits the document root. */
  lh?: number | null
  /** Fixed paragraph line-height in typographic points (pt); mutually exclusive with `lh`. */
  lhf?: number | null
  /** Paragraph space before, in typographic points. */
  psb?: number | null
  /** Paragraph space after, in typographic points; omitted inherits the theme gap. */
  psa?: number | null
  /** First-line indent in character units (em), 0–20; null/omitted means none. */
  fli?: number | null
  /** Hanging indent in character units (em), 0–20; null/omitted means none. Mutually exclusive with `fli`. */
  hi?: number | null
  /** 段落标记的字符外观；空文本在导航、保存重开后仍从这里继承。 */
  textDefaults?: IInlineNodeAttrs | null
  /** 段尾 Enter 的下一段样式；缺省按当前段落语义决定。 */
  nextParagraphStyle?: ParagraphNextStyle | null
}
