import {
  BlockNodeType,
  type BlockSnapshot,
  type DeltaInsert,
  type IBaseMetadata,
  type InlineModel,
} from '@ccc/blockcraft/framework/model'
import {
  createParagraphBlockSnapshot,
  generateId,
} from '@ccc/blockcraft/framework/block-std/primitives'
import {
  normalizeRenderUnitBlockProps,
  type RenderUnitBlockProps,
} from './render-unit/props'
import {
  DEFAULT_SHAPE_BLOCK_PROPS,
  DEFAULT_SHAPE_PROPS,
  type ShapeKind,
} from './shape/shape.types'
import {createStickerProps} from './sticker/sticker-props'
import {
  normalizeTextBoxSnapshotProps,
  type TextBoxBlockProps,
} from './text-box/text-box.types'
import {
  normalizeWordArtSnapshotProps,
  type WordArtBlockProps,
} from './word-art/word-art.types'

export type WordArtCreateText = string | InlineModel

const normalizeShapeText = (
  value: string | DeltaInsert[] | undefined,
): DeltaInsert[] => {
  if (typeof value === 'string') return value ? [{insert: value}] : []
  if (!value) return []

  const result: DeltaInsert[] = []
  for (const delta of value) {
    if (typeof delta.insert === 'string') {
      if (delta.insert) {
        result.push(delta.attributes
          ? {insert: delta.insert, attributes: {...delta.attributes}}
          : {insert: delta.insert})
      }
      continue
    }
    if (delta.insert?.['break']) {
      result.push({insert: {break: '\n'}})
    }
  }
  return result
}

const normalizeWordArtText = (
  value: WordArtCreateText | undefined,
): DeltaInsert[] => {
  const source = value === undefined ? '艺术字' : value
  if (typeof source === 'string') {
    return source ? [{insert: source}] : []
  }
  const result: DeltaInsert[] = []
  for (const delta of source) {
    if (typeof delta.insert === 'string') {
      if (delta.insert) result.push({insert: delta.insert})
      continue
    }
    if (delta.insert?.['break']) {
      result.push({insert: {break: '\n'}})
    }
  }
  return result
}

export function createRenderUnitBlockSnapshot(
  meta: IBaseMetadata = {},
  props: Partial<RenderUnitBlockProps> = {},
): BlockSnapshot {
  return {
    id: generateId(),
    flavour: 'render-unit',
    nodeType: BlockNodeType.block,
    props: normalizeRenderUnitBlockProps(props),
    meta: {...meta},
    children: [],
  }
}

export function createShapeTextBlockSnapshot(
  text?: string | DeltaInsert[],
): BlockSnapshot {
  return {
    id: generateId(),
    flavour: 'shape-text',
    nodeType: BlockNodeType.editable,
    props: {depth: 0},
    meta: {},
    children: normalizeShapeText(text),
  }
}

export function createShapeBlockSnapshot(
  shapeType: ShapeKind = DEFAULT_SHAPE_PROPS.shapeType,
  text?: string | DeltaInsert[],
): BlockSnapshot {
  const normalizedText = normalizeShapeText(text)
  return {
    id: generateId(),
    flavour: 'shape',
    nodeType: BlockNodeType.block,
    props: {
      ...DEFAULT_SHAPE_BLOCK_PROPS,
      shape: shapeType,
    },
    meta: {},
    children: normalizedText.length > 0
      ? [createShapeTextBlockSnapshot(normalizedText)]
      : [],
  }
}

export function createStickerBlockSnapshot(
  presetId?: string,
  colors?: unknown,
  presetVersion = 1,
): BlockSnapshot {
  return {
    id: generateId(),
    flavour: 'sticker',
    nodeType: BlockNodeType.void,
    props: createStickerProps(presetId, presetVersion, colors),
    meta: {},
    children: [],
  }
}

export function createTextBoxBlockSnapshot(
  text: string | DeltaInsert[] = '',
  props: Partial<TextBoxBlockProps> = {},
): BlockSnapshot {
  return {
    id: generateId(),
    flavour: 'text-box',
    nodeType: BlockNodeType.block,
    props: normalizeTextBoxSnapshotProps(props),
    meta: {},
    children: [createParagraphBlockSnapshot(text)],
  }
}

export function createWordArtBlockSnapshot(
  text?: WordArtCreateText,
  props?: Partial<WordArtBlockProps>,
): BlockSnapshot {
  return {
    id: generateId(),
    flavour: 'word-art',
    nodeType: BlockNodeType.editable,
    props: normalizeWordArtSnapshotProps(props),
    meta: {},
    children: normalizeWordArtText(text),
  }
}
