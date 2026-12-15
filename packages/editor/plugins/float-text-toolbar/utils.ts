import {type EditableBlockComponent, ITextCommonAttrs, TextToolbarHelper} from "../../framework";
import {getCommonAttributesFromDeltas, sliceDelta} from "../../global";

export {ITextCommonAttrs} from "../../framework";

export class TextToolbarUtils extends TextToolbarHelper {}

/**
 * 读取 TextMarker 浮层当前单块选区的公共格式与颜色。
 * `TextToolbarHelper.getCurrentCommonAttrs` 会跳过 `plainTextOnly` 块（如 `code` / `mermaid-textarea`），
 * 而 `TextMarkerPlugin` 显式允许为这类块设置文字颜色与背景色，因此此处对 `plainTextOnly` 块直接基于 delta 切片读取。
 */
export function readTextMarkerCommonAttrs(
  doc: BlockCraft.Doc,
  selection: BlockCraft.Selection,
  utils?: Pick<TextToolbarUtils, 'getCurrentCommonAttrs'>,
): ITextCommonAttrs {
  const firstBlock = selection.firstBlock as EditableBlockComponent | undefined
  const blockId = firstBlock?.id
  const isPlainText = !!blockId && (
    (typeof (doc as any).isPlainTextBlock === 'function' && doc.isPlainTextBlock(blockId)) ||
    firstBlock?.plainTextOnly === true
  )

  if (!isPlainText && typeof utils?.getCurrentCommonAttrs === 'function') {
    return utils.getCurrentCommonAttrs(selection)
  }

  const attrs = new Map<string, any>()
  if (!blockId || selection.start.type !== 'text') {
    return {attrs, colors: {color: null, backColor: null}, props: {}}
  }

  const deltas = typeof (doc as any).model?.getTextDeltas === 'function' && doc.model.exists?.(blockId)
    ? doc.model.getTextDeltas(blockId) ?? []
    : typeof firstBlock?.textDeltas === 'function'
      ? firstBlock.textDeltas()
      : []
  const textLength = typeof (doc as any).model?.getTextLength === 'function' && doc.model.exists?.(blockId)
    ? doc.model.getTextLength(blockId)
    : firstBlock?.textLength ?? 0

  const start = Math.max(0, Math.min(selection.start.offset, textLength))
  const end = selection.isInSameBlock && selection.end.type === 'text'
    ? Math.max(start, Math.min(selection.end.offset, textLength))
    : textLength
  const commonAttrs = getCommonAttributesFromDeltas(sliceDelta(deltas, start, end))
  Object.entries(commonAttrs).forEach(([key, value]) => {
    attrs.set(key.slice(2), value)
  })
  return {
    attrs,
    colors: {
      color: typeof commonAttrs['s:color'] === 'string' && commonAttrs['s:color'] ? commonAttrs['s:color'] : null,
      backColor: typeof commonAttrs['s:background'] === 'string' && commonAttrs['s:background'] ? commonAttrs['s:background'] : null,
    },
    props: {},
  }
}
