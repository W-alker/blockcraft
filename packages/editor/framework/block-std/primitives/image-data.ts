import type {DeltaInsertEmbed} from '@ccc/blockcraft/framework/model'
import {finiteNumber, positiveNumber, nonNegativeNumber} from './inline-attributes'

export const INLINE_IMAGE_EMBED_KEY = 'image'
export const DEFAULT_INLINE_IMAGE_WIDTH = 320
export const DEFAULT_INLINE_IMAGE_HEIGHT = 240
export const DEFAULT_INLINE_IMAGE_WRAP_GAP = 12

export type InlineImageWrapSide = 'auto' | 'left' | 'right'

export interface InlineImageWrapOptions {
  wrap?: true
  side?: InlineImageWrapSide
  /** Normalized horizontal start in the owning editable container. */
  x?: number
  /** Uniform square-wrap distance in CSS pixels. */
  gap?: number
}

export interface InlineImageData extends InlineImageWrapOptions {
  src: string
  width?: number
  height?: number
}

const normalizedWrapSide = (value: unknown): InlineImageWrapSide | undefined =>
  value === 'auto' || value === 'left' || value === 'right'
    ? value
    : undefined

export function normalizeInlineImageWrapOptions(
  value: Partial<InlineImageWrapOptions> | undefined,
): InlineImageWrapOptions {
  if (value?.wrap !== true) return {}
  const x = finiteNumber(value.x)
  const gap = nonNegativeNumber(value.gap)
  return {
    wrap: true,
    side: normalizedWrapSide(value.side) ?? 'auto',
    x: Math.min(1, Math.max(0, x ?? 0)),
    ...(gap === undefined ? {} : {gap}),
  }
}

export function resolveInlineFloatDirection(
  side: InlineImageWrapSide | undefined,
  x: number | undefined,
): {
  resolvedTextSide: Exclude<InlineImageWrapSide, 'auto'>
  floatDirection: 'left' | 'right'
  edgeX: 0 | 1
} {
  const isRightFloat = side === 'left' || (side !== 'right' && (x ?? 0) >= 0.5)
  return isRightFloat
    ? {resolvedTextSide: 'left', floatDirection: 'right', edgeX: 1}
    : {resolvedTextSide: 'right', floatDirection: 'left', edgeX: 0}
}

export function applyStaticInlineFloatShellStyles(
  shell: HTMLElement,
  frame: HTMLElement | null,
  width: number,
  height: number,
  options: Pick<InlineImageWrapOptions, 'side' | 'x' | 'gap'>,
): void {
  const {resolvedTextSide, floatDirection, edgeX} =
    resolveInlineFloatDirection(options.side, options.x)
  const sideGap = nonNegativeNumber(options.gap) ?? DEFAULT_INLINE_IMAGE_WRAP_GAP
  const imageXExpr = edgeX === 0 ? '0px' : `calc(100% - ${width}px)`
  shell.dataset['bcInlineImageResolvedTextSide'] = resolvedTextSide
  shell.style.setProperty('--bc-inline-image-x', imageXExpr)
  shell.style.setProperty('--bc-inline-image-width', `${width}px`)
  shell.style.setProperty('--bc-inline-image-height', `${height}px`)
  shell.style.setProperty(
    '--bc-inline-image-exclusion-width',
    `${width + sideGap}px`,
  )
  shell.style.setProperty('--bc-inline-image-exclusion-height', `${height}px`)
  shell.style.cssFloat = floatDirection
  shell.style.width = `${width}px`
  shell.style.height = `${height}px`
  shell.style.margin = floatDirection === 'left'
    ? `0px ${sideGap}px 0px 0px`
    : `0px 0px 0px ${sideGap}px`
  if (frame) {
    frame.style.left = '0px'
    frame.style.width = `${width}px`
    frame.style.height = `${height}px`
    frame.style.aspectRatio = `${width} / ${height}`
  }
}

/** @internal Reset static float shell styles back to inline flow box sizing. */
export function clearStaticInlineFloatShellStyles(
  shell: HTMLElement,
  frame: HTMLElement | null,
  width: number,
  height: number,
): void {
  delete shell.dataset['bcInlineFloat']
  delete shell.dataset['bcInlineImageResolvedTextSide']
  for (const prop of [
    '--bc-inline-image-x',
    '--bc-inline-image-width',
    '--bc-inline-image-height',
    '--bc-inline-image-exclusion-width',
    '--bc-inline-image-exclusion-height',
    'float',
    'margin',
  ]) {
    shell.style.removeProperty(prop)
  }
  frame?.style.removeProperty('left')
  frame?.style.removeProperty('visibility')
  shell.style.width = `${width}px`
  shell.style.height = `${height}px`
  shell.style.aspectRatio = `${width} / ${height}`
}

export function createInlineImageDelta(
  src: unknown,
  width?: unknown,
  height?: unknown,
  wrapOptions?: Partial<InlineImageWrapOptions>,
): DeltaInsertEmbed | null {
  if (typeof src !== 'string' || !src.trim()) return null

  const normalizedWidth = positiveNumber(width)
  const normalizedHeight = positiveNumber(height)
  const normalizedWrap = normalizeInlineImageWrapOptions(wrapOptions)
  const attributes = {
    ...(normalizedWidth === undefined ? {} : {width: normalizedWidth}),
    ...(normalizedHeight === undefined ? {} : {height: normalizedHeight}),
    ...normalizedWrap,
  }

  return {
    insert: {[INLINE_IMAGE_EMBED_KEY]: src},
    ...(Object.keys(attributes).length ? {attributes} : {}),
  }
}

export function readInlineImageDelta(delta: DeltaInsertEmbed): InlineImageData {
  const rawSrc = delta.insert[INLINE_IMAGE_EMBED_KEY]
  const width = positiveNumber(delta.attributes?.['width'])
  const height = positiveNumber(delta.attributes?.['height'])
  const wrap = normalizeInlineImageWrapOptions({
    wrap: delta.attributes?.['wrap'] === true ? true : undefined,
    side: delta.attributes?.['side'] as InlineImageWrapSide | undefined,
    x: finiteNumber(delta.attributes?.['x']),
    gap: nonNegativeNumber(delta.attributes?.['gap']),
  })

  return {
    src: typeof rawSrc === 'string' ? rawSrc : '',
    ...(width === undefined ? {} : {width}),
    ...(height === undefined ? {} : {height}),
    ...wrap,
  }
}
