import {readInlineTextFill} from '../../framework/block-std/inline/text-fill';
import {normalizeObjectPaint, objectPaintCssBackground, objectPaintTextColor} from '../../framework/block-std/block/object-format/object-format';
import type {Element, Properties} from 'hast'
import {INLINE_TYPOGRAPHY_ATTRS, IBlockProps, IEditableBlockProps, IInlineNodeAttrs} from '@ccc/blockcraft/framework/model';
import {normalizeInlineFontWeight, normalizeFontSizePixels, inlineFontSizeCss, paragraphAlignmentStyles, isTypographyFontFamilyId, matchTypographyFontFamily, normalizeDocumentFontSize, normalizeInlineFontScale, normalizeInlineLetterSpacing, normalizeParagraphFontScale, normalizeParagraphSpacing, normalizeTypographyLineHeight, paragraphPointsToCss, resolveTypographyFontFamily} from '@ccc/blockcraft/framework/block-std/typography';
import {normalizeParagraphDirection, normalizeParagraphFirstLineIndent, normalizeParagraphNextStyle, normalizeParagraphTextDefaults} from '@ccc/blockcraft/framework/block-std/typography';

type StyleMap = ReadonlyMap<string, string>

const propertyValue = (
  properties: Properties | undefined,
  key: string,
): unknown => properties?.[key]

const parseStyle = (properties: Properties | undefined): StyleMap => {
  const raw = propertyValue(properties, 'style')
  const source = Array.isArray(raw)
    ? raw.join(';')
    : typeof raw === 'string'
      ? raw
      : ''
  const declarations = new Map<string, string>()
  for (const declaration of source.split(';')) {
    const colon = declaration.indexOf(':')
    if (colon <= 0) continue
    const property = declaration.slice(0, colon).trim().toLowerCase()
    const value = declaration.slice(colon + 1).trim()
    if (property && value) declarations.set(property, value)
  }
  return declarations
}

const relativeEm = (
  value: unknown,
  normalize: (value: unknown) => number | null,
): number | null => {
  if (typeof value === 'number') return normalize(value)
  if (typeof value !== 'string') return null
  const match = /^([+-]?(?:\d+(?:\.\d+)?|\.\d+))em$/i.exec(value.trim())
  return match ? normalize(Number(match[1])) : null
}

const unitless = (
  value: unknown,
  normalize: (value: unknown) => number | null,
): number | null => {
  if (typeof value === 'number') return normalize(value)
  if (typeof value !== 'string') return null
  const normalized = value.trim()
  return /^[+-]?(?:\d+(?:\.\d+)?|\.\d+)$/.test(normalized)
    ? normalize(normalized)
    : null
}

const pixels = (value: unknown, normalize = normalizeDocumentFontSize): number | null => {
  if (typeof value === 'number') return normalize(value)
  if (typeof value !== 'string') return null
  const match = /^([+]?(?:\d+(?:\.\d+)?|\.\d+))px$/i.exec(value.trim())
  return match ? normalize(Number(match[1])) : null
}

const points = (
  value: unknown,
  normalize: (value: unknown) => number | null,
): number | null => {
  if (typeof value === 'number') return normalize(value)
  if (typeof value !== 'string') return null
  const source = value.trim()
  const pointMatch = /^([+-]?(?:\d+(?:\.\d+)?|\.\d+))pt$/i.exec(source)
  if (pointMatch) return normalize(Number(pointMatch[1]))
  const pixelMatch = /^([+-]?(?:\d+(?:\.\d+)?|\.\d+))px$/i.exec(source)
  return pixelMatch ? normalize(Number(pixelMatch[1]) * 0.75) : normalize(source)
}

const relativeFontScale = (value: unknown): number | null => {
  if (typeof value === 'number') return normalizeParagraphFontScale(value)
  if (typeof value !== 'string') return null
  const source = value.trim()
  const em = /^([+]?(?:\d+(?:\.\d+)?|\.\d+))em$/i.exec(source)
  if (em) return normalizeParagraphFontScale(Number(em[1]))
  const percent = /^([+]?(?:\d+(?:\.\d+)?|\.\d+))%$/i.exec(source)
  return percent
    ? normalizeParagraphFontScale(Number(percent[1]) / 100)
    : null
}

const safeFontId = (value: unknown) => {
  if (isTypographyFontFamilyId(value)) return value
  if (!resolveTypographyFontFamily(value)) return null
  return matchTypographyFontFamily(value)
}

const styleProperties = (declarations: string[]): Pick<Properties, 'style'> | object =>
  declarations.length ? {style: declarations.join('; ')} : {}

export const inlineTypographyToHtmlProperties = (
  attributes: IInlineNodeAttrs | undefined,
): Properties | null => {
  if (!attributes) return null

  const ff = safeFontId(
    attributes[INLINE_TYPOGRAPHY_ATTRS.fontFamily]
      ?? attributes['s:fontFamily']
      ?? attributes['s:font-family'],
  )
  const fs = normalizeInlineFontScale(
    attributes[INLINE_TYPOGRAPHY_ATTRS.fontScale],
  ) ?? relativeEm(attributes['s:fontSize'] ?? attributes['s:font-size'], normalizeInlineFontScale)
  const ls = normalizeInlineLetterSpacing(
    attributes[INLINE_TYPOGRAPHY_ATTRS.letterSpacing],
  ) ?? relativeEm(
    attributes['s:letterSpacing'] ?? attributes['s:letter-spacing'],
    normalizeInlineLetterSpacing,
  )

  const px = normalizeFontSizePixels(attributes[INLINE_TYPOGRAPHY_ATTRS.fontSize])
  const legacyPx = fs === null ? pixels(attributes['s:fontSize'], normalizeFontSizePixels) : null
  const weight = normalizeInlineFontWeight(attributes['s:fontWeight'] ?? attributes['s:font-weight'])
  const declarations: string[] = []
  if (weight !== null) declarations.push(`font-weight: ${weight}`)
  const properties: Properties = {}
  const fill = readInlineTextFill(attributes['t:fill'])
  if (fill) {
    properties['dataBcTextFill'] = JSON.stringify(fill)
    const color = attributes['s:color']
    if (typeof color === 'string' && color) properties['dataBcTextFillColor'] = color
    const cssColor = typeof color === 'string' && color
      ? objectPaintTextColor(normalizeObjectPaint({type: 'solid', color, opacity: 1})) : objectPaintTextColor(fill)
    declarations.push(`color: ${cssColor}`,
      '-webkit-text-fill-color: currentColor',
      `background-image: ${typeof color === 'string' && color ? 'none' : objectPaintCssBackground(fill) || 'none'}`,
      'background-clip: text', '-webkit-background-clip: text')
  }
  if (ff) {
    properties['dataBcFf'] = ff
    declarations.push(`font-family: ${resolveTypographyFontFamily(ff)}`)
  }
  if (fs !== null) {
    properties['dataBcFs'] = fs
    if (px === null) declarations.push(`font-size: ${fs}em`)
  }
  if (px !== null) {
    properties['dataBcPx'] = px
    declarations.push(`font-size: ${inlineFontSizeCss(px, fs)}`)
  } else if (legacyPx !== null) {
    declarations.push(`font-size: ${legacyPx}px`)
  }
  if (ls !== null) {
    properties['dataBcLs'] = ls
    declarations.push(`letter-spacing: ${ls}em`)
  }
  if (!declarations.length) return null
  return {...properties, ...styleProperties(declarations)}
}

export const inlineTypographyFromHtml = (
  element: Element,
): IInlineNodeAttrs | null => {
  const style = parseStyle(element.properties)
  const dataFf = propertyValue(element.properties, 'dataBcFf')
  const styleFf = style.get('font-family')
  const ff = safeFontId(dataFf) ?? safeFontId(styleFf)
  const fs = normalizeInlineFontScale(
    propertyValue(element.properties, 'dataBcFs'),
  ) ?? relativeEm(style.get('font-size'), normalizeInlineFontScale)
  const ls = normalizeInlineLetterSpacing(
    propertyValue(element.properties, 'dataBcLs'),
  ) ?? relativeEm(style.get('letter-spacing'), normalizeInlineLetterSpacing)

  const px = normalizeFontSizePixels(propertyValue(element.properties, 'dataBcPx'))
  const legacyPx = pixels(style.get('font-size'), normalizeFontSizePixels)
  const attributes: IInlineNodeAttrs = {}
  const fill = readInlineTextFill(propertyValue(element.properties, 'dataBcTextFill'))
  if (fill) {
    attributes['t:fill'] = JSON.stringify(fill)
    const color = propertyValue(element.properties, 'dataBcTextFillColor')
    if (typeof color === 'string' && color) attributes['s:color'] = color
  }
  const weight = normalizeInlineFontWeight(style.get('font-weight'))
  if (weight !== null) {
    attributes['s:fontWeight'] = String(weight)
    if (weight >= 600) attributes['a:bold'] = true
  }
  if (px !== null) attributes[INLINE_TYPOGRAPHY_ATTRS.fontSize] = px
  else if (legacyPx !== null && fs === null) attributes['s:fontSize'] = `${legacyPx}px`
  if (ff) attributes[INLINE_TYPOGRAPHY_ATTRS.fontFamily] = ff
  if (fs !== null) attributes[INLINE_TYPOGRAPHY_ATTRS.fontScale] = fs
  if (ls !== null) attributes[INLINE_TYPOGRAPHY_ATTRS.letterSpacing] = ls
  return Object.keys(attributes).length ? attributes : null
}

export const editableTypographyToHtmlProperties = (
  props: IBlockProps,
): Properties => {
  const px = normalizeFontSizePixels(props['fs'])
  const pfs = normalizeParagraphFontScale(props['pfs'])
  const lh = normalizeTypographyLineHeight(props['lh'])
  const psb = normalizeParagraphSpacing(props['psb'])
  const psa = normalizeParagraphSpacing(props['psa'])
  const fli = normalizeParagraphFirstLineIndent(props['fli'])
  const dir = normalizeParagraphDirection(props['dir'])
  const declarations: string[] = []
  const properties: Properties = {}
  const textDefaults = normalizeParagraphTextDefaults(props['textDefaults'])
  const depth = props['depth']
  if (typeof depth === 'number' && Number.isSafeInteger(depth) && depth > 0) {
    properties['dataBcDepth'] = depth
    declarations.push(`margin-left: ${depth * 32}px`)
  }
  const nextStyle = normalizeParagraphNextStyle(props['nextParagraphStyle'])
  if (Object.keys(textDefaults).length) properties['dataBcTextDefaults'] = JSON.stringify(textDefaults)
  if (nextStyle) properties['dataBcNextStyle'] = nextStyle
  if (props.textAlign) {
    const alignment = paragraphAlignmentStyles(props.textAlign)
    if (alignment.textAlign) {
      declarations.push(`text-align: ${alignment.textAlign}`)
      if (props.textAlign === 'justify' || props.textAlign === 'distributed') {
        declarations.push(`text-align-last: ${alignment.textAlignLast}`, `text-justify: ${alignment.textJustify}`)
      }
    }
  }
  declarations.push(`--bc-block-fs-scale: ${pfs ?? 1}`)
  if (px !== null) {
    properties['dataBcPx'] = px
    declarations.push(`font-size: ${px * (pfs ?? 1)}px`)
  }
  if (pfs !== null) {
    properties['dataBcPfs'] = pfs
    if (px === null) declarations.push(`font-size: ${pfs * 100}%`)
  }
  if (lh !== null) {
    properties['dataBcLh'] = lh
    declarations.push(`line-height: ${lh}`)
  }
  if (psb !== null) {
    properties['dataBcSb'] = psb
    declarations.push(`margin-top: ${paragraphPointsToCss(psb)}`)
  }
  if (psa !== null) {
    properties['dataBcSa'] = psa
    declarations.push(`margin-bottom: ${paragraphPointsToCss(psa)}`)
  }
  if (dir) {
    properties['dir'] = dir
    declarations.push(`direction: ${dir}`, 'unicode-bidi: isolate')
  }
  if (fli !== null && fli > 0) {
    properties['dataBcFli'] = fli
    declarations.push(`text-indent: ${fli}em`)
  }
  return {...properties, ...styleProperties(declarations)}
}

export const editableTypographyFromHtml = (
  element: Element,
): Partial<IEditableBlockProps> => {
  const style = parseStyle(element.properties)
  let textDefaults: IInlineNodeAttrs = {}
  const rawDepth = propertyValue(element.properties, 'dataBcDepth')
  const depth = typeof rawDepth === 'number' || typeof rawDepth === 'string' && /^\d+$/.test(rawDepth)
    ? Number(rawDepth) : NaN
  try {
    const raw = propertyValue(element.properties, 'dataBcTextDefaults')
    if (typeof raw === 'string') textDefaults = normalizeParagraphTextDefaults(JSON.parse(raw))
  } catch { /* 外部 HTML 的无效元数据不影响正文导入。 */ }
  const nextStyle = normalizeParagraphNextStyle(propertyValue(element.properties, 'dataBcNextStyle'))
  const pfs = normalizeParagraphFontScale(
    propertyValue(element.properties, 'dataBcPfs'),
  ) ?? relativeFontScale(style.get('font-size'))
  const px = normalizeFontSizePixels(propertyValue(element.properties, 'dataBcPx'))
    ?? pixels(style.get('font-size'), normalizeFontSizePixels)
  const lh = normalizeTypographyLineHeight(
    propertyValue(element.properties, 'dataBcLh'),
  ) ?? unitless(style.get('line-height'), normalizeTypographyLineHeight)
  const psb = points(
    propertyValue(element.properties, 'dataBcSb') ?? style.get('margin-top'),
    normalizeParagraphSpacing,
  )
  const psa = points(
    propertyValue(element.properties, 'dataBcSa') ?? style.get('margin-bottom'),
    normalizeParagraphSpacing,
  )
  const align = (style.get('text-align') ?? `${element.properties?.['align'] ?? ''}`).toLowerCase()
  // Character units round-trip without guessing an external document's base font size.
  const fli = element.tagName === 'pre' ? null :
    normalizeParagraphFirstLineIndent(propertyValue(element.properties, 'dataBcFli'))
      ?? relativeEm(style.get('text-indent'), normalizeParagraphFirstLineIndent)
      ?? unitless(style.get('mso-char-indent-count'), normalizeParagraphFirstLineIndent)
  const dir = element.tagName === 'pre' ? null :
    normalizeParagraphDirection(style.get('direction')?.toLowerCase())
      ?? normalizeParagraphDirection(`${element.properties?.['dir'] ?? ''}`.toLowerCase())
  const textAlign = align === 'justify'
    ? (style.get('text-align-last')?.toLowerCase() === 'justify' ? 'distributed' : 'justify')
    : align === 'center' || align === 'right' ? align : undefined
  return {
    ...(Object.keys(textDefaults).length ? {textDefaults} : {}),
    ...(Number.isSafeInteger(depth) && depth >= 0 ? {depth} : {}),
    ...(nextStyle ? {nextParagraphStyle: nextStyle} : {}),
    ...(textAlign ? {textAlign} : {}),
    ...(dir ? {dir} : {}),
    ...(px === null ? {} : {fs: px}),
    ...(pfs === null ? {} : {pfs}),
    ...(lh === null ? {} : {lh}),
    ...(psb === null ? {} : {psb}),
    ...(psa === null ? {} : {psa}),
    ...(fli === null || fli === 0 ? {} : {fli}),
  }
}

export const rootTypographyToHtmlProperties = (
  props: IBlockProps,
): Properties => {
  const rawFf = props['ff']
  const ff = resolveTypographyFontFamily(rawFf)
  const fs = normalizeDocumentFontSize(props['fs'])
  const lh = normalizeTypographyLineHeight(props['lh'])
  const declarations: string[] = []
  const properties: Properties = {}
  if (ff) {
    properties['dataBcFf'] = `${rawFf}`.trim()
    declarations.push(`font-family: ${ff}`)
  }
  if (fs !== null) {
    properties['dataBcFs'] = fs
    declarations.push(`font-size: ${fs}px`)
  }
  if (lh !== null) {
    properties['dataBcLh'] = lh
    declarations.push(`line-height: ${lh}`)
  }
  return {...properties, ...styleProperties(declarations)}
}

export const rootTypographyFromHtml = (
  element: Element,
): Partial<Pick<IBlockProps, 'ff' | 'fs' | 'lh'>> => {
  const style = parseStyle(element.properties)
  const dataFf = propertyValue(element.properties, 'dataBcFf')
  const styleFf = style.get('font-family')
  const ff = isTypographyFontFamilyId(dataFf)
    ? dataFf
    : resolveTypographyFontFamily(dataFf)
      ? `${dataFf}`.trim()
      : safeFontId(styleFf) ?? (
        resolveTypographyFontFamily(styleFf) ? styleFf!.trim() : null
      )
  const fs = normalizeDocumentFontSize(
    propertyValue(element.properties, 'dataBcFs'),
  ) ?? pixels(style.get('font-size'))
  const lh = normalizeTypographyLineHeight(
    propertyValue(element.properties, 'dataBcLh'),
  ) ?? unitless(style.get('line-height'), normalizeTypographyLineHeight)
  return {
    ...(ff === null ? {} : {ff}),
    ...(fs === null ? {} : {fs}),
    ...(lh === null ? {} : {lh}),
  }
}
