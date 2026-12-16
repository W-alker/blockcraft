import {
  type BlockSurfaceProps,
  normalizeBlockSurfaceProps,
  type BlockObjectSizeProps,
  normalizeObjectSize,
  resolveObjectDimensions,
} from '@ccc/blockcraft/framework/block-std/primitives'
import {normalizeRegionBorderProps, type RegionBorderProps} from './borders'
import {normalizeRenderUnitTypographyProps, type RenderUnitTypographyProps} from './typography'

export interface RenderUnitBlockProps extends BlockSurfaceProps, BlockObjectSizeProps, RenderUnitTypographyProps, RegionBorderProps {
  backColor?: string | null
  /** Background-color opacity from 0 to 1; omitted uses the theme default. */
  backOpacity?: number | null
  borderColor?: string | null
}

export const RENDER_UNIT_OBJECT_SIZING = {defaultWr: 100, defaultAr: 1} as const

const positive = (value: unknown): value is number =>
  typeof value === 'number' && Number.isFinite(value) && value > 0

/** 宽度可独立于固定高度保留；没有显式宽度时仍使用容器的自然宽度。 */
export function resolveRenderUnitWidth(
  props: Readonly<Record<string, unknown>>,
  referenceWidth: number,
): number | null {
  if (!positive(props['wr']) && !positive(props['width'])) return null
  return resolveObjectDimensions(props, referenceWidth, RENDER_UNIT_OBJECT_SIZING)?.width ?? null
}

/** 未设置完整尺寸的旧容器继续由内容撑高，不套用对象的默认正方形。 */
export function resolveRenderUnitDimensions(
  props: Readonly<Record<string, unknown>>,
  referenceWidth: number,
) {
  if (!(positive(props['wr']) && positive(props['ar'])) &&
      !(positive(props['width']) && positive(props['height']))) return null
  return resolveObjectDimensions(props, referenceWidth, RENDER_UNIT_OBJECT_SIZING)
}

export function normalizeRenderUnitBlockProps(
  input: Readonly<Record<string, unknown>> | null | undefined,
): RenderUnitBlockProps {
  const normalized: RenderUnitBlockProps = normalizeBlockSurfaceProps(input)
  if (!input) return normalized
  Object.assign(normalized, normalizeRenderUnitTypographyProps(input))
  Object.assign(normalized, normalizeRegionBorderProps(input))

  const backColor = normalizeColor(input['backColor'])
  if (backColor) normalized.backColor = backColor
  const backOpacity = input['backOpacity']
  if (typeof backOpacity === 'number' && Number.isFinite(backOpacity)) {
    normalized.backOpacity = Math.round(Math.min(1, Math.max(0, backOpacity)) * 100) / 100
  }
  const borderColor = normalizeColor(input['borderColor'])
  if (borderColor) normalized.borderColor = borderColor
  const dimensions = resolveRenderUnitDimensions(input, 100)
  if (dimensions?.source === 'ratio') {
    const size = normalizeObjectSize(input, RENDER_UNIT_OBJECT_SIZING)
    normalized.wr = size.wr
    normalized.ar = size.ar
  } else if (dimensions?.source === 'legacy') {
    normalized.width = dimensions.width
    normalized.height = dimensions.height
  } else if (positive(input['wr'])) {
    normalized.wr = normalizeObjectSize(input, RENDER_UNIT_OBJECT_SIZING).wr
  } else if (positive(input['width'])) {
    normalized.width = input['width']
  }
  return normalized
}

function normalizeColor(value: unknown): string | null {
  if (typeof value !== 'string') return null
  return value.trim() || null
}
