import {readInlineTextFill} from './text-fill';
import {IInlineNodeAttrs} from "../types";
import {toCamelCase} from "../../../global";
import {
  INLINE_TYPOGRAPHY_ATTRS,
  normalizeInlineFontScale,
  normalizeFontSizePixels,
  normalizeInlineLetterSpacing,
  isTypographyFontFamilyId,
} from '@ccc/blockcraft/framework/block-std/typography'

const COMPACT_DATA_ATTRIBUTES = new Set(['data-bc-ff', 'data-bc-fs', 'data-bc-px', 'data-bc-ls', 'data-bc-text-fill', 'data-bc-text-fill-color'])

export const getAttributesFrom = (ele: HTMLElement): IInlineNodeAttrs => {
  const attributeNames = ele.getAttributeNames()
  const attributes: IInlineNodeAttrs = {};
  for (const name of attributeNames) {
    if (name === 'style') continue
    if (COMPACT_DATA_ATTRIBUTES.has(name)) continue
    if (name.startsWith("data-")) {
      attributes[`d:${toCamelCase(name.slice(5))}`] = ele.getAttribute(name)
      continue
    }
    attributes[`a:${name}`] = ele.getAttribute(name)
  }
  const ff = ele.dataset['bcFf']
  const hasCompactFontFamily = isTypographyFontFamilyId(ff)
  const px = normalizeFontSizePixels(ele.dataset['bcPx'])
  const fs = normalizeInlineFontScale(ele.dataset['bcFs'])
  const ls = normalizeInlineLetterSpacing(ele.dataset['bcLs'])
  if (hasCompactFontFamily) attributes[INLINE_TYPOGRAPHY_ATTRS.fontFamily] = ff
  if (px !== null) attributes[INLINE_TYPOGRAPHY_ATTRS.fontSize] = px
  if (fs !== null) attributes[INLINE_TYPOGRAPHY_ATTRS.fontScale] = fs
  if (ls !== null) attributes[INLINE_TYPOGRAPHY_ATTRS.letterSpacing] = ls

  const fill = readInlineTextFill(ele.getAttribute('data-bc-text-fill'))
  if (fill) {
    attributes['t:fill'] = JSON.stringify(fill)
    const color = ele.getAttribute('data-bc-text-fill-color')
    if (color) attributes['s:color'] = color
  }

  const css = ele.style
  for (let i = 0; i < css.length; i++) {
    const key = css[i];
    if (fill && ['color', '-webkit-text-fill-color', 'background-image', 'background-clip', '-webkit-background-clip'].includes(key)) continue
    if (
      (key === 'font-family' && hasCompactFontFamily) ||
      (key === 'font-size' && (fs !== null || px !== null)) ||
      (key === 'letter-spacing' && ls !== null)
    ) continue
    // Keep the public inline contract canonical (`font-size` → `fontSize`).
    attributes[`s:${toCamelCase(key)}`] = css.getPropertyValue(key);
  }
  return attributes
}
