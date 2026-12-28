import {readInlineTextFill} from '@ccc/blockcraft/framework/block-std/primitives';
import {normalizeObjectPaint, objectPaintCssBackground, objectPaintTextColor} from '@ccc/blockcraft/framework/block-std/block/object-format';
import type {Element, Properties} from 'hast'
import {INLINE_TYPOGRAPHY_ATTRS, IBlockProps, IEditableBlockProps, IInlineNodeAttrs} from '@ccc/blockcraft/framework/model';
import {normalizeInlineFontWeight, normalizeFontSizePixels, inlineFontSizeCss, paragraphAlignmentStyles, isTypographyFontFamilyId, matchTypographyFontFamily, normalizeDocumentFontSize, normalizeInlineFontScale, normalizeInlineLetterSpacing, normalizeParagraphFixedLineHeight, normalizeParagraphFontScale, normalizeParagraphSpacing, normalizeTypographyLineHeight, paragraphPointsToCss, resolveParagraphLineHeight, resolveTypographyFontFamily} from '@ccc/blockcraft/framework/block-std/typography';
import {
  normalizeParagraphFirstLineIndent,
  normalizeParagraphHangingIndent,
  normalizeParagraphNextStyle,
  normalizeParagraphTextDefaults,
  resolveParagraphSpecialIndent,
} from '@ccc/blockcraft/framework/block-std/typography';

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

const explicitLengthPoints = (
  value: unknown,
  normalize: (value: unknown) => number | null,
): number | null => {
  if (typeof value !== 'string') return null
  const source = value.trim()
  const pointMatch = /^([+]?(?:\d+(?:\.\d+)?|\.\d+))pt$/i.exec(source)
  if (pointMatch) return normalize(Number(pointMatch[1]))
  const pixelMatch = /^([+]?(?:\d+(?:\.\d+)?|\.\d+))px$/i.exec(source)
  return pixelMatch ? normalize(Number(pixelMatch[1]) * 0.75) : null
}

const points = (
  value: unknown,
  normalize: (value: unknown) => number | null,
): number | null => {
  if (typeof value === 'number') return normalize(value)
  if (typeof value !== 'string') return null
  return explicitLengthPoints(value, normalize) ?? normalize(value.trim())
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

const inlineStartShorthandToken = (shorthand: string | undefined): string | undefined => {
  if (!shorthand) return undefined
  const parts = shorthand.trim().split(/\s+/).filter(Boolean)
  if (parts.length === 1) return parts[0]
  if (parts.length === 2 || parts.length === 3) return parts[1]
  if (parts.length === 4) return parts[3]
  return undefined
}

const cssLengthToPoints = (raw: string | undefined, baseFontPt: number): number | null => {
  if (!raw) return null
  const match = /^([+-]?(?:\d+(?:\.\d+)?|\.\d+))(pt|px|in|cm|mm|pc|em|rem|ch)$/i.exec(raw.trim())
  if (!match) return null
  const amount = Number(match[1])
  if (!Number.isFinite(amount)) return null
  switch (match[2].toLowerCase()) {
    case 'pt':
      return amount
    case 'px':
      return amount * 0.75
    case 'in':
      return amount * 72
    case 'cm':
      return (amount * 72) / 2.54
    case 'mm':
      return (amount * 72) / 25.4
    case 'pc':
      return amount * 12
    case 'em':
    case 'rem':
      return amount * baseFontPt
    case 'ch':
      return amount * baseFontPt * 0.5
    default:
      return null
  }
}

const maxPositiveInlineStartPoints = (style: StyleMap, baseFontPt: number): number => {
  let maxPt = 0
  for (const candidate of [
    style.get('padding-inline-start'),
    style.get('padding-left'),
    style.get('margin-inline-start'),
    style.get('margin-left'),
    inlineStartShorthandToken(style.get('padding')),
    inlineStartShorthandToken(style.get('margin')),
  ]) {
    const pt = cssLengthToPoints(candidate, baseFontPt)
    if (pt !== null && pt > maxPt) maxPt = pt
  }
  return maxPt
}

const parseSpecialIndentFromHtml = (
  element: Element,
  style: StyleMap,
  resolvedFontPx: number | null,
): { fli?: number; hi?: number } => {
  if (element.tagName === 'pre' || element.tagName === 'li') return {}

  const metaHi = normalizeParagraphHangingIndent(propertyValue(element.properties, 'dataBcHi'))
  if (metaHi !== null && metaHi > 0) return {hi: metaHi}

  const metaFli = normalizeParagraphFirstLineIndent(propertyValue(element.properties, 'dataBcFli'))
  if (metaFli !== null && metaFli > 0) return {fli: metaFli}

  const msoRaw = style.get('mso-char-indent-count')?.trim()
  if (msoRaw && /^[+-]?(?:\d+(?:\.\d+)?|\.\d+)$/.test(msoRaw)) {
    const msoCount = Number(msoRaw)
    if (msoCount < 0) {
      const hi = normalizeParagraphHangingIndent(-msoCount)
      if (hi !== null && hi > 0) return {hi}
    } else if (msoCount > 0) {
      const fli = normalizeParagraphFirstLineIndent(msoCount)
      if (fli !== null && fli > 0) return {fli}
    }
  }

  const rawTextIndent = style.get('text-indent')?.trim()
  if (!rawTextIndent) return {}

  const hangingKeywordMatch =
    /^(?:([+]?(?:\d+(?:\.\d+)?|\.\d+))em\s+hanging|hanging\s+([+]?(?:\d+(?:\.\d+)?|\.\d+))em)$/i.exec(rawTextIndent)
  if (hangingKeywordMatch) {
    const hi = normalizeParagraphHangingIndent(Number(hangingKeywordMatch[1] ?? hangingKeywordMatch[2]))
    return hi !== null && hi > 0 ? {hi} : {}
  }

  const fontPtMatch = /^([+]?(?:\d+(?:\.\d+)?|\.\d+))pt$/i.exec(style.get('font-size')?.trim() ?? '')
  const baseFontPt = resolvedFontPx !== null
    ? Math.max(6, resolvedFontPx * 0.75)
    : fontPtMatch
      ? Math.max(6, Number(fontPtMatch[1]))
      : 12

  const negativeEmMatch = /^-(\d+(?:\.\d+)?|\.\d+)em$/i.exec(rawTextIndent)
  if (negativeEmMatch) {
    if (maxPositiveInlineStartPoints(style, baseFontPt) <= 0) return {}
    const hi = normalizeParagraphHangingIndent(Number(negativeEmMatch[1]))
    return hi !== null && hi > 0 ? {hi} : {}
  }

  const positiveEm = relativeEm(rawTextIndent, normalizeParagraphFirstLineIndent)
  if (positiveEm !== null && positiveEm > 0) return {fli: positiveEm}

  // Word / WPS / Google Docs / LibreOffice paired hanging indent in physical units (e.g. margin-left:21pt; text-indent:-21pt)
  const textIndentPt = cssLengthToPoints(rawTextIndent, baseFontPt)
  if (textIndentPt !== null && textIndentPt < 0) {
    const absIndentPt = -textIndentPt
    const startOffsetPt = maxPositiveInlineStartPoints(style, baseFontPt)
    if (startOffsetPt >= absIndentPt * 0.5) {
      const approxChars = Math.round((absIndentPt / baseFontPt) * 2) / 2
      const hi = normalizeParagraphHangingIndent(approxChars)
      if (hi !== null && hi > 0) return {hi}
    }
  }

  return {}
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
  const lineHeight = resolveParagraphLineHeight(props)
  const psb = normalizeParagraphSpacing(props['psb'])
  const psa = normalizeParagraphSpacing(props['psa'])
  const specialIndent = resolveParagraphSpecialIndent(props)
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
  if (lineHeight.mode === 'fixed' && lineHeight.value !== null) {
    properties['dataBcLhf'] = lineHeight.value
    declarations.push(`line-height: ${paragraphPointsToCss(lineHeight.value)}`)
  } else if (lineHeight.mode === 'multiple' && lineHeight.value !== null) {
    properties['dataBcLh'] = lineHeight.value
    declarations.push(`line-height: ${lineHeight.value}`)
  }
  if (psb !== null) {
    properties['dataBcSb'] = psb
    declarations.push(`margin-top: ${paragraphPointsToCss(psb)}`)
  }
  if (psa !== null) {
    properties['dataBcSa'] = psa
    declarations.push(`margin-bottom: ${paragraphPointsToCss(psa)}`)
  }
  if (specialIndent.mode === 'hanging') {
    properties['dataBcHi'] = specialIndent.amount
    declarations.push(
      `padding-inline-start: ${specialIndent.amount}em`,
      `text-indent: -${specialIndent.amount}em`,
    )
  } else if (specialIndent.mode === 'first-line') {
    properties['dataBcFli'] = specialIndent.amount
    declarations.push(`text-indent: ${specialIndent.amount}em`)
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
  const dataLhf = normalizeParagraphFixedLineHeight(
    propertyValue(element.properties, 'dataBcLhf'),
  )
  const dataLh = normalizeTypographyLineHeight(
    propertyValue(element.properties, 'dataBcLh'),
  )
  const lhf = dataLhf !== null
    ? dataLhf
    : dataLh !== null
      ? null
      : explicitLengthPoints(style.get('line-height'), normalizeParagraphFixedLineHeight)
  const lh = lhf !== null
    ? null
    : dataLh ?? unitless(style.get('line-height'), normalizeTypographyLineHeight)
  const psb = points(
    propertyValue(element.properties, 'dataBcSb') ?? style.get('margin-top'),
    normalizeParagraphSpacing,
  )
  const psa = points(
    propertyValue(element.properties, 'dataBcSa') ?? style.get('margin-bottom'),
    normalizeParagraphSpacing,
  )
  const align = (style.get('text-align') ?? `${element.properties?.['align'] ?? ''}`).toLowerCase()
  const specialIndent = parseSpecialIndentFromHtml(element, style, px)
  const textAlign = align === 'justify'
    ? (style.get('text-align-last')?.toLowerCase() === 'justify' ? 'distributed' : 'justify')
    : align === 'center' || align === 'right' ? align : undefined
  return {
    ...(Object.keys(textDefaults).length ? {textDefaults} : {}),
    ...(Number.isSafeInteger(depth) && depth >= 0 ? {depth} : {}),
    ...(nextStyle ? {nextParagraphStyle: nextStyle} : {}),
    ...(textAlign ? {textAlign} : {}),
    ...(px === null ? {} : {fs: px}),
    ...(pfs === null ? {} : {pfs}),
    ...(lhf === null ? {} : {lhf}),
    ...(lh === null ? {} : {lh}),
    ...(psb === null ? {} : {psb}),
    ...(psa === null ? {} : {psa}),
    ...(specialIndent.fli ? {fli: specialIndent.fli} : {}),
    ...(specialIndent.hi ? {hi: specialIndent.hi} : {}),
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
