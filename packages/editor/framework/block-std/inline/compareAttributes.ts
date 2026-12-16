import {readInlineTextFill} from './text-fill';
import {IInlineNodeAttrs} from "../types";
import {
  INLINE_TYPOGRAPHY_ATTRS,
  inlineTypographyCssProperty,
  inlineTypographyDatasetKey,
  inlineFontSizeCss,
  normalizeInlineLetterSpacing,
  resolveTypographyFontFamily,
} from '@ccc/blockcraft/framework/block-std/typography'
import {getAttributesFrom} from './getAttributes'

export const compareAttributesWithEle = (ele: HTMLElement, attrs?: IInlineNodeAttrs): boolean => {
  const expected = Object.entries(attrs ?? {}).filter(([, value]) =>
    value !== null && value !== undefined && value !== false && value !== '',
  )
  const actual = getAttributesFrom(ele)
  if (expected.length !== Object.keys(actual).length) return false

  for (const [key, attr] of expected) {

    if (key.startsWith('a:')) {
      if (ele.getAttribute(`${key.slice(2)}`) !== attr + '') return false
    }
    if (key.startsWith('d:')) {
      if (ele.getAttribute('data-' + [key.slice(2)]) !== attr + '') return false
    }
    if (key.startsWith('s:')) {
      const raw = key.slice(2)
      const property = raw.startsWith('--')
        ? raw
        : raw.replace(/[A-Z]/g, value => `-${value.toLowerCase()}`)
      if (ele.style.getPropertyValue(property) !== attr + '') return false
    }
    if (key === 't:fill') {
      if (JSON.stringify(readInlineTextFill(attr)) !== actual[key]) return false
      continue
    }
    if (key.startsWith('t:')) {
      const property = inlineTypographyCssProperty(key)
      const datasetKey = inlineTypographyDatasetKey(key)
      if (!property || !datasetKey) return false
      const dataValue = ele.dataset[datasetKey]
      if (`${attr}` !== dataValue) return false
      const cssValue = key === INLINE_TYPOGRAPHY_ATTRS.fontFamily
        ? resolveTypographyFontFamily(attr)
        : key === INLINE_TYPOGRAPHY_ATTRS.fontScale || key === INLINE_TYPOGRAPHY_ATTRS.fontSize
          ? inlineFontSizeCss(attrs?.[INLINE_TYPOGRAPHY_ATTRS.fontSize], attrs?.[INLINE_TYPOGRAPHY_ATTRS.fontScale])
          : `${normalizeInlineLetterSpacing(attr)}em`
      if (!cssValue || ele.style.getPropertyValue(property) !== cssValue) return false
    }

    if (!(key in actual)) return false
    if (`${actual[key]}` !== `${attr}`) return false

  }

  return true
}

export {compareAttributes} from '@ccc/blockcraft/framework/block-std/primitives'
