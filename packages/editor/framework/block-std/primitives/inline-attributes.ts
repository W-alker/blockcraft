import type {IInlineNodeAttrs} from '@ccc/blockcraft/framework/model'
import {toCamelCase} from '@ccc/blockcraft/global/utils'
import {
  applyInlineTypographyAttribute,
  INLINE_TYPOGRAPHY_ATTRS,
  isTypographyFontFamilyId,
  normalizeFontSizePixels,
  normalizeInlineFontScale,
  normalizeInlineLetterSpacing,
} from '@ccc/blockcraft/framework/block-std/typography'
import {
  normalizeObjectPaint,
  objectPaintCssBackground,
  objectPaintTextColor,
  type ObjectPaint,
} from '@ccc/blockcraft/framework/block-std/block/object-format'

export const finiteNumber = (value: unknown): number | undefined => {
  const parsed = typeof value === 'number' ? value : Number(value)
  return Number.isFinite(parsed) ? parsed : undefined
}

export const positiveNumber = (value: unknown): number | undefined => {
  const parsed = finiteNumber(value)
  return parsed !== undefined && parsed > 0 ? parsed : undefined
}

export const nonNegativeNumber = (value: unknown): number | undefined => {
  const parsed = finiteNumber(value)
  return parsed !== undefined && parsed >= 0 ? parsed : undefined
}

export const compareAttributes = (attrs1?: IInlineNodeAttrs, attrs2?: IInlineNodeAttrs): boolean => {
  if (!attrs1 && !attrs2) return true
  if (!attrs1 || !attrs2) return false
  const attrs1Entries = Object.entries(attrs1)
  const attrs2Entries = Object.entries(attrs2)
  if (attrs1Entries.length !== attrs2Entries.length) return false
  for (const [key, attr] of attrs1Entries) {
    if ((attrs2 as Record<string, unknown>)[key] !== attr) return false
  }
  return true
}

/** Internal bridge: one immutable Y.Text attribute owns a run's character fill. */
export function readInlineTextFill(value: unknown): ObjectPaint | null {
  if (typeof value !== 'string') return null
  try {
    const input = JSON.parse(value)
    if (!input || !['none', 'solid', 'linear-gradient'].includes(input.type)) return null
    return normalizeObjectPaint(input)
  } catch {
    return null
  }
}

export function applyInlineTextFill(element: HTMLElement, attrs: IInlineNodeAttrs): void {
  if (!('t:fill' in attrs)) return
  const fill = readInlineTextFill(attrs['t:fill'])
  const hadFill = element.hasAttribute('data-bc-text-fill')
  if (fill) element.setAttribute('data-bc-text-fill', JSON.stringify(fill))
  else element.removeAttribute('data-bc-text-fill')
  if (!fill && !hadFill) return
  const color = attrs['s:color']
  if (fill && typeof color === 'string' && color) element.setAttribute('data-bc-text-fill-color', color)
  else element.removeAttribute('data-bc-text-fill-color')
  element.style.color = typeof color === 'string' && color ? color : fill ? objectPaintTextColor(fill) : ''
  const glyph = element.querySelector<HTMLElement>('c-text')
  if (!glyph) return
  if (fill) {
    glyph.style.webkitTextFillColor = 'currentColor'
    glyph.style.backgroundImage = typeof color === 'string' && color ? 'none' : objectPaintCssBackground(fill) || 'none'
    glyph.style.backgroundClip = 'text'
    glyph.style.setProperty('-webkit-background-clip', 'text')
  } else {
    for (const key of ['-webkit-text-fill-color', 'background-image', 'background-clip', '-webkit-background-clip']) {
      glyph.style.removeProperty(key)
    }
  }
}

const COMPACT_DATA_ATTRIBUTES = new Set([
  'data-bc-ff',
  'data-bc-fs',
  'data-bc-px',
  'data-bc-ls',
  'data-bc-text-fill',
  'data-bc-text-fill-color',
])

export const getAttributesFrom = (ele: HTMLElement): IInlineNodeAttrs => {
  const attributeNames = ele.getAttributeNames()
  const attributes: IInlineNodeAttrs = {}
  for (const name of attributeNames) {
    if (name === 'style') continue
    if (COMPACT_DATA_ATTRIBUTES.has(name)) continue
    if (name.startsWith('data-')) {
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
    const key = css[i]!
    if (fill && ['color', '-webkit-text-fill-color', 'background-image', 'background-clip', '-webkit-background-clip'].includes(key)) continue
    if (
      (key === 'font-family' && hasCompactFontFamily) ||
      (key === 'font-size' && (fs !== null || px !== null)) ||
      (key === 'letter-spacing' && ls !== null)
    ) continue
    // Keep the public inline contract canonical (`font-size` → `fontSize`).
    attributes[`s:${toCamelCase(key)}`] = css.getPropertyValue(key)
  }
  return attributes
}

export const setAttributes = (element: HTMLElement, attributes?: IInlineNodeAttrs): void => {
  if (!attributes) return
  const hasCompactFontFamily = INLINE_TYPOGRAPHY_ATTRS.fontFamily in attributes
  const hasCompactFontScale = INLINE_TYPOGRAPHY_ATTRS.fontScale in attributes || INLINE_TYPOGRAPHY_ATTRS.fontSize in attributes
  const hasCompactLetterSpacing = INLINE_TYPOGRAPHY_ATTRS.letterSpacing in attributes
  for (const key in attributes) {
    if (key === 't:fill') continue
    const attr = (attributes as Record<string, unknown>)[key]
    if (applyInlineTypographyAttribute(element, key, attr)) {
      continue
    }
    if (key.startsWith('a:')) {
      const attrName = `${key.slice(2)}`
      attr ? element.setAttribute(attrName, attr + '') : element.removeAttribute(attrName)
      continue
    }
    if (key.startsWith('d:')) {
      attr ? element.dataset[key.slice(2)] = attr + '' : delete element.dataset[key.slice(2)]
      continue
    }
    if (key.startsWith('s:')) {
      // Compact semantic keys own the property when both aliases appear in a
      // transition patch, independent of object key order.
      if (
        (key === 's:fontFamily' && hasCompactFontFamily) ||
        (key === 's:fontSize' && hasCompactFontScale) ||
        (key === 's:letterSpacing' && hasCompactLetterSpacing)
      ) continue
      // `setProperty` 只认连字符式属性名（font-size），驼峰名（fontSize）会被静默忽略。
      // 把 `s:fontSize` / `s:fontFamily` 等驼峰 key 转成连字符再写入；
      // 自定义属性（--foo）大小写敏感，保持原样。
      const raw = key.slice(2)
      const k = raw.startsWith('--') ? raw : raw.replace(/[A-Z]/g, m => '-' + m.toLowerCase())
      attr ? element.style.setProperty(k, attr + '') : element.style.removeProperty(k)
    }
  }
  applyInlineTextFill(element, attributes)
}
