import type {IBlockProps} from '@ccc/blockcraft/framework/model'

export type BlockPlacementMode = 'relative' | 'absolute'
export type BlockPlacementLayer = 'under' | 'over'

export type BlockPosition = {
  x: number
  y: number
}

export type ResolvedBlockPosition = {
  mode: BlockPlacementMode
  x: number
  y: number
  layer: BlockPlacementLayer
}

export const BLOCK_PLACEMENT_LAYOUT_FLAVOUR = 'placement-layout' as const
export const BLOCK_OBJECT_GROUP_FLAVOUR = 'object-group' as const
export const BLOCK_OBJECT_GROUP_PADDING = 4

export interface BlockObjectGroupProps extends IBlockProps {
  width: number
  height: number
}

const MIN_OBJECT_GROUP_CONTENT_SIZE = 1
const DEFAULT_OBJECT_GROUP_SIZE = MIN_OBJECT_GROUP_CONTENT_SIZE

const normalizeGroupLength = (value: unknown): number =>
  typeof value === 'number' && Number.isFinite(value) && value > 0
    ? Math.max(DEFAULT_OBJECT_GROUP_SIZE, value)
    : DEFAULT_OBJECT_GROUP_SIZE

export function normalizeBlockObjectGroupProps(
  props: Partial<BlockObjectGroupProps> | null | undefined,
): BlockObjectGroupProps {
  return {
    width: normalizeGroupLength(props?.width),
    height: normalizeGroupLength(props?.height),
  }
}

export type BlockPlacementDragState = 'idle' | 'armed' | 'dragging'

export const finitePlacementNumber = (value: unknown, fallback = 0): number =>
  typeof value === 'number' && Number.isFinite(value) ? value : fallback

export const resolvePlacementLayer = (value: unknown): BlockPlacementLayer =>
  value === 'under' ? 'under' : 'over'

export function parseBlockPosition(value: unknown): BlockPosition | null {
  if (typeof value !== 'string' || value.length > 128) return null
  const parts = value.trim().split(/\s+/)
  if (parts.length !== 2 || parts.some(part =>
    !/^[+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?$/i.test(part),
  )) return null
  const [x, y] = parts.map(Number)
  return Number.isFinite(x) && Number.isFinite(y) ? {x: x!, y: y!} : null
}

export function resolveBlockPosition(value: unknown): BlockPosition {
  return parseBlockPosition(value) ?? {x: 0, y: 0}
}

export function storeBlockPosition(value: Readonly<BlockPosition>): string {
  const coordinate = (number: number) => String(Number(finitePlacementNumber(number).toFixed(2)))
  return `${coordinate(value.x)} ${coordinate(value.y)}`
}
