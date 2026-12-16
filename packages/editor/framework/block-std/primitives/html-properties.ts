import type {Element} from 'hast'
import {
  normalizeBlockObjectFormat,
  OBJECT_FORMAT_SECTION_KEYS,
  storeBlockObjectFormat,
  type BlockObjectFormatCapability,
  type BlockObjectFormatProps,
} from '@ccc/blockcraft/framework/block-std/block/object-format'
import {
  normalizeBlockSurfaceProps,
  type BlockSurfacePadding,
  type BlockSurfaceProps,
} from './block-surface'
import {resolveTextFit} from './text-fit'

export const stringProperty = (node: Element, name: string): string | undefined => {
  const value = node.properties?.[name]
  return typeof value === 'string' ? value : undefined
}

export const numberProperty = (node: Element, name: string): number | undefined => {
  const value = node.properties?.[name]
  if (typeof value === 'number') return value
  if (typeof value !== 'string' || value.trim() === '') return undefined
  const parsed = Number(value)
  return Number.isFinite(parsed) ? parsed : undefined
}

export function blockSurfacePropsFromHtml(node: Element): BlockSurfaceProps {
  return normalizeBlockSurfaceProps({
    p: paddingProperty(node),
    bgi: stringProperty(node, 'dataBcBgi'),
    bgo: numberProperty(node, 'dataBcBgo'),
  })
}

export function blockSurfacePropsToHtml(
  input: Readonly<Record<string, unknown>>,
): Element['properties'] {
  const props = normalizeBlockSurfaceProps(input)
  return {
    dataBcP: serializePadding(props.p),
    dataBcBgi: props.bgi,
    dataBcBgo: props.bgo,
  }
}

function paddingProperty(node: Element): BlockSurfacePadding | undefined {
  const value = node.properties?.['dataBcP']
  const tokens = typeof value === 'string' || typeof value === 'number'
    ? `${value}`.trim().split(/\s+/)
    : []
  if (!tokens.length || tokens.length > 4) return undefined
  const numbers = tokens.map(token => Number(token))
  if (numbers.some(number => !Number.isFinite(number))) return undefined
  switch (numbers.length) {
    case 1: return numbers[0]
    case 2: return [numbers[0]!, numbers[1]!]
    case 3: return [numbers[0]!, numbers[1]!, numbers[2]!]
    case 4: return [numbers[0]!, numbers[1]!, numbers[2]!, numbers[3]!]
    default: return undefined
  }
}

function serializePadding(
  value: BlockSurfacePadding | null | undefined,
): string | number | undefined {
  return Array.isArray(value) ? value.join(' ') : value ?? undefined
}

const GROUPS = [...new Set([...Object.values(OBJECT_FORMAT_SECTION_KEYS).flat(), 'textFit' as const])]
const propertyName = (key: string): string =>
  `dataBcObject${key[0]!.toUpperCase()}${key.slice(1)}`

export function objectFormatPropsFromHtml(node: Element): Partial<BlockObjectFormatProps> {
  const result: Record<string, unknown> = {}
  for (const key of GROUPS) {
    const value = node.properties?.[propertyName(key)]
    if (value === undefined || value === null) continue
    if (
      key === 'textFit' ||
      key === 'width' ||
      key === 'height' ||
      key === 'rotation' ||
      key === 'fillOpacity' ||
      key === 'textFillOpacity'
    ) {
      const number = typeof value === 'number'
        ? value
        : typeof value === 'string' && value.trim()
          ? Number(value)
          : NaN
      if (Number.isFinite(number)) result[key] = number
    } else if (key === 'lockRatio' || key === 'textWrap' || key === 'textRotate') {
      if (value === true || value === 'true') result[key] = true
      else if (value === false || value === 'false') result[key] = false
    } else if (typeof value === 'string' && value.length <= 32_000) {
      result[key] = value
    }
  }
  return result as Partial<BlockObjectFormatProps>
}

export function objectFormatPropsToHtml(
  props: Readonly<Partial<BlockObjectFormatProps>>,
  capability: Readonly<BlockObjectFormatCapability>,
): Record<string, string | number | boolean> {
  const stored = storeBlockObjectFormat(normalizeBlockObjectFormat(props, capability), capability)
  const fitted = resolveTextFit(props, capability)
  if (fitted) stored.textFit = fitted.size
  const result: Record<string, string | number | boolean> = {}
  for (const key of GROUPS) {
    const value = stored[key]
    if (value !== undefined && value !== null) {
      result[propertyName(key)] = typeof value === 'object' ? JSON.stringify(value) : value
    }
  }
  return result
}
