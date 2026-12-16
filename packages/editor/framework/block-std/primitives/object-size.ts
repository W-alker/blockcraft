import type {IBlockProps} from '@ccc/blockcraft/framework/model'

export interface BlockObjectSizingCapability {
  defaultWr: number
  defaultAr: number
}

const MIN_WR = 1
const MAX_WR = 100
const FALLBACK_AR = 1
const PRECISION_WR = 4
const PRECISION_AR = 6

export interface BlockObjectSizeProps extends IBlockProps {
  wr?: number | null
  ar?: number | null
  /** @deprecated Legacy CSS pixel width. */
  width?: number | null
  /** @deprecated Legacy CSS pixel height. */
  height?: number | null
}

export type ObjectDimensionsSource = 'ratio' | 'legacy' | 'default'

export interface NormalizedObjectSize {
  wr: number
  ar: number
  source: ObjectDimensionsSource
  exact: boolean
}

export interface ResolvedObjectDimensions extends NormalizedObjectSize {
  width: number
  height: number
}

type ObjectSizeInput = Readonly<Record<string, unknown>>

const finitePositive = (value: unknown): number | null =>
  typeof value === 'number' && Number.isFinite(value) && value > 0
    ? value
    : null

const clampWr = (value: number): number =>
  Math.min(MAX_WR, Math.max(MIN_WR, value))

const roundTo = (value: number, precision: number): number => {
  const factor = 10 ** precision
  return Math.round(value * factor) / factor
}

const normalizeCapability = (
  capability: BlockObjectSizingCapability,
): BlockObjectSizingCapability => ({
  defaultWr: clampWr(finitePositive(capability.defaultWr) ?? MAX_WR),
  defaultAr: finitePositive(capability.defaultAr) ?? FALLBACK_AR,
})

export function normalizeObjectSize(
  props: ObjectSizeInput | null | undefined,
  capability: BlockObjectSizingCapability,
  allowOverflow = false,
): NormalizedObjectSize {
  const defaults = normalizeCapability(capability)
  const wr = finitePositive(props?.['wr'])
  const ar = finitePositive(props?.['ar'])
  if (wr !== null) {
    return {
      wr: allowOverflow ? Math.max(MIN_WR, wr) : clampWr(wr),
      ar: ar ?? defaults.defaultAr,
      source: 'ratio',
      exact: ar !== null,
    }
  }

  const legacyWidth = finitePositive(props?.['width'])
  if (legacyWidth !== null) {
    const legacyHeight = finitePositive(props?.['height'])
    return {
      wr: defaults.defaultWr,
      ar: legacyHeight === null
        ? defaults.defaultAr
        : legacyWidth / legacyHeight,
      source: 'legacy',
      exact: legacyHeight !== null,
    }
  }

  return {
    wr: defaults.defaultWr,
    ar: ar ?? defaults.defaultAr,
    source: 'default',
    exact: false,
  }
}

export function resolveObjectDimensions(
  props: ObjectSizeInput | null | undefined,
  rootContentWidth: number,
  capability: BlockObjectSizingCapability,
  allowOverflow = false,
): ResolvedObjectDimensions | null {
  const normalized = normalizeObjectSize(props, capability, allowOverflow)
  const legacyWidth = finitePositive(props?.['width'])
  const legacyHeight = finitePositive(props?.['height'])

  if (normalized.source === 'legacy' && legacyWidth !== null) {
    return {
      ...normalized,
      width: legacyWidth,
      height: legacyHeight ?? legacyWidth / normalized.ar,
    }
  }

  if (!Number.isFinite(rootContentWidth) || rootContentWidth <= 0) return null
  const width = rootContentWidth * normalized.wr / 100
  return {
    ...normalized,
    width,
    height: width / normalized.ar,
  }
}

export function deriveObjectSizeFromPixels(
  width: number,
  height: number,
  rootContentWidth: number,
  allowOverflow = false,
): Pick<NormalizedObjectSize, 'wr' | 'ar'> | null {
  const normalizedWidth = finitePositive(width)
  const normalizedHeight = finitePositive(height)
  const normalizedRootWidth = finitePositive(rootContentWidth)
  if (
    normalizedWidth === null ||
    normalizedHeight === null ||
    normalizedRootWidth === null
  ) {
    return null
  }
  return {
    wr: roundTo(
      allowOverflow
        ? Math.max(MIN_WR, normalizedWidth / normalizedRootWidth * 100)
        : clampWr(normalizedWidth / normalizedRootWidth * 100),
      PRECISION_WR,
    ),
    ar: roundTo(normalizedWidth / normalizedHeight, PRECISION_AR),
  }
}
