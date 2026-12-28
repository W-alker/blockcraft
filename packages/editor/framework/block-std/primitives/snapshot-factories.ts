import {BlockCraftError, ErrorCode} from '@ccc/blockcraft/global/exceptions'
import {isOrderedMarkerStyleId} from '@ccc/blockcraft/global/utils'
import {
  BlockNodeType,
  type BlockSnapshot,
  type DeltaInsert,
  type IBlockProps,
  type IEditableBlockProps,
} from '@ccc/blockcraft/framework/model'
import type {DocAttachmentInfo} from '@ccc/blockcraft/framework/ports'
import {
  normalizeFontSizePixels,
  normalizeParagraphFirstLineIndent,
  normalizeParagraphFixedLineHeight,
  normalizeParagraphFontScale,
  normalizeParagraphHangingIndent,
  normalizeParagraphNextStyle,
  normalizeParagraphSpacing,
  normalizeParagraphTextDefaults,
  normalizeTypographyLineHeight,
  supportsParagraphFirstLineIndent,
} from '@ccc/blockcraft/framework/block-std/typography'
import {getAttachmentIcon} from './attachment-icons'
import {
  BLOCK_OBJECT_GROUP_FLAVOUR,
  normalizeBlockObjectGroupProps,
  type BlockObjectGroupProps,
} from './block-placement'
import {generateId} from './id'
import {normalizeParagraphDecoration} from './paragraph-decoration'

export interface ImageBlockCreateInput {
  src: string
  wr?: number
  ar?: number
  /** 顺时针旋转角度，单位度；缺省为 0。 */
  rotation?: number
}

const normalizeRotationDegrees = (value: unknown): number => {
  const rotation = Number(value)
  if (!Number.isFinite(rotation)) return 0
  const normalized = ((rotation % 360) + 360) % 360
  return Object.is(normalized, -0) ? 0 : normalized
}

export function createEditableBlockSnapshot(
  flavour: string,
  defaultProps?: Omit<IEditableBlockProps, 'depth'>,
  ...args: unknown[]
): BlockSnapshot {
  const [deltas, props] = args
  const ch: DeltaInsert[] = []
  if (!deltas) {
    // empty
  } else if (typeof deltas === 'string') {
    ch.push({insert: deltas})
  } else if (Array.isArray(deltas)) {
    ch.push(...(deltas as DeltaInsert[]))
  } else {
    throw new BlockCraftError(
      ErrorCode.ModelCRUDError,
      `${flavour} block createSnapshot error: deltas must be string or deltas`,
    )
  }

  if (props !== undefined && typeof props !== 'object') {
    throw new BlockCraftError(
      ErrorCode.ModelCRUDError,
      `${flavour} block createSnapshot error: props must be undefined or object`,
    )
  }

  const _props: Record<string, unknown> = {
    ...defaultProps,
  }
  const inputProps = props as Record<string, unknown> | undefined
  _props['depth'] = inputProps?.['depth'] || 0
  const _textAlign = inputProps?.['textAlign'] || defaultProps?.['textAlign']
  if (_textAlign) _props['textAlign'] = _textAlign
  const _heading = inputProps?.['heading'] || defaultProps?.['heading'] || undefined
  if (_heading) _props['heading'] = _heading
  for (const key of ['backColor', 'borderColor'] as const) {
    const value = inputProps?.[key]
    if (typeof value === 'string' && value.trim()) _props[key] = value.trim()
    else if (value === null) _props[key] = null
  }
  const fs = normalizeFontSizePixels(inputProps?.['fs'])
  const pfs = normalizeParagraphFontScale(inputProps?.['pfs'])
  if (fs !== null || inputProps?.['fs'] === null) _props['fs'] = fs
  if (pfs !== null || inputProps?.['pfs'] === null) _props['pfs'] = pfs
  for (const [key, normalize] of [
    ['psb', normalizeParagraphSpacing],
    ['psa', normalizeParagraphSpacing],
  ] as const) {
    const value = normalize(inputProps?.[key])
    if (value !== null) _props[key] = value
  }
  for (const [key, normalize] of [
    ['lh', normalizeTypographyLineHeight],
    ['lhf', normalizeParagraphFixedLineHeight],
  ] as const) {
    if (!inputProps || !Object.prototype.hasOwnProperty.call(inputProps, key)) continue
    const normalized = normalize(inputProps[key])
    if (normalized !== null) _props[key] = normalized
    else if (inputProps[key] === null) delete _props[key]
  }
  const lhf = normalizeParagraphFixedLineHeight(_props['lhf'])
  const lh = normalizeTypographyLineHeight(_props['lh'])
  if (lhf !== null && lh !== null) {
    const inputSetsOnlyLh =
      normalizeTypographyLineHeight(inputProps?.['lh']) !== null
      && normalizeParagraphFixedLineHeight(inputProps?.['lhf']) === null
    delete _props[inputSetsOnlyLh ? 'lhf' : 'lh']
  } else {
    if (lhf === null) delete _props['lhf']
    if (lh === null) delete _props['lh']
  }
  if (!supportsParagraphFirstLineIndent(flavour)) {
    delete _props['fli']
    delete _props['hi']
  } else {
    for (const [key, normalize] of [
      ['fli', normalizeParagraphFirstLineIndent],
      ['hi', normalizeParagraphHangingIndent],
    ] as const) {
      if (!inputProps || !Object.prototype.hasOwnProperty.call(inputProps, key)) continue
      const normalized = normalize(inputProps[key])
      if (normalized !== null) _props[key] = normalized
      else if (inputProps[key] === null) delete _props[key]
    }
    const hi = normalizeParagraphHangingIndent(_props['hi'])
    const fli = normalizeParagraphFirstLineIndent(_props['fli'])
    if (hi !== null && hi > 0 && fli !== null && fli > 0) {
      const inputSetsOnlyFli =
        (normalizeParagraphFirstLineIndent(inputProps?.['fli']) ?? 0) > 0
        && !((normalizeParagraphHangingIndent(inputProps?.['hi']) ?? 0) > 0)
      delete _props[inputSetsOnlyFli ? 'hi' : 'fli']
    }
  }
  if (inputProps?.['textDefaults'] !== undefined) {
    const defaults = normalizeParagraphTextDefaults(inputProps['textDefaults'])
    if (Object.keys(defaults).length) _props['textDefaults'] = defaults
  }
  const nextStyle = normalizeParagraphNextStyle(inputProps?.['nextParagraphStyle'])
  if (nextStyle) _props['nextParagraphStyle'] = nextStyle

  return {
    id: generateId(),
    flavour,
    nodeType: BlockNodeType.editable,
    props: _props as IBlockProps,
    meta: {},
    children: ch,
  }
}

export function createRootBlockSnapshot(
  id: string,
  children?: BlockSnapshot[],
): BlockSnapshot {
  return {
    id,
    flavour: 'root',
    nodeType: BlockNodeType.root,
    meta: {
      createdTime: Date.now(),
      lastModified: {
        time: Date.now(),
        user: null,
      },
    },
    props: {},
    children: children?.length ? children : [],
  }
}

export function createParagraphBlockSnapshot(
  deltas?: string | DeltaInsert[],
  props?: Record<string, unknown>,
): BlockSnapshot {
  const snapshot = createEditableBlockSnapshot('paragraph', undefined, deltas, props)
  const decoration = normalizeParagraphDecoration(props?.['decoration'])
  if (decoration) snapshot.props['decoration'] = decoration
  return snapshot
}

export function createBulletBlockSnapshot(
  deltas?: string | DeltaInsert[],
  props?: Record<string, unknown>,
): BlockSnapshot {
  return createEditableBlockSnapshot('bullet', undefined, deltas, props)
}

export function createOrderedBlockSnapshot(
  deltas?: string | DeltaInsert[],
  props?: Record<string, unknown>,
): BlockSnapshot {
  const snapshot = createEditableBlockSnapshot('ordered', {order: 0}, deltas, props)
  const markerStyle = props?.['ms']
  if (isOrderedMarkerStyleId(markerStyle)) {
    snapshot.props['ms'] = markerStyle
  }
  return snapshot
}

export function createTodoBlockSnapshot(
  deltas?: string | DeltaInsert[],
  props?: Record<string, unknown>,
): BlockSnapshot {
  return createEditableBlockSnapshot('todo', {created: Date.now(), checked: 0}, deltas, props)
}

export function createCodeBlockSnapshot(
  deltas?: string | DeltaInsert[],
  props?: Record<string, unknown>,
): BlockSnapshot {
  return createEditableBlockSnapshot('code', {lang: 'PlainText'}, deltas, props)
}

export function createDividerBlockSnapshot(): BlockSnapshot {
  return {
    id: generateId(),
    flavour: 'divider',
    nodeType: BlockNodeType.void,
    props: {},
    meta: {},
    children: [],
  }
}

export function createCaptionBlockSnapshot(
  deltas?: string | DeltaInsert[],
  props?: Record<string, unknown>,
): BlockSnapshot {
  return createEditableBlockSnapshot('caption', {textAlign: 'center'}, deltas, props)
}

export function createImageBlockSnapshot(
  source: string | ImageBlockCreateInput,
  w?: number,
  h?: number,
  title?: string | DeltaInsert[],
): BlockSnapshot {
  const input: ImageBlockCreateInput = typeof source === 'string'
    ? {src: source}
    : source
  const hasLegacyWidth = Number.isFinite(w) && Number(w) > 0
  const hasLegacyHeight = Number.isFinite(h) && Number(h) > 0
  const wr = Number.isFinite(input.wr) && Number(input.wr) > 0
    ? Number(input.wr)
    : 100
  const ar = Number.isFinite(input.ar) && Number(input.ar) > 0
    ? Number(input.ar)
    : null
  const rotation = normalizeRotationDegrees(input.rotation)
  return {
    id: generateId(),
    flavour: 'image',
    nodeType: BlockNodeType.block,
    meta: {},
    props: {
      src: input.src,
      ...(rotation ? {rotation} : {}),
      ...(hasLegacyWidth
        ? {
            width: w,
            ...(hasLegacyHeight ? {height: h} : {}),
          }
        : {
            wr,
            ...(ar == null ? {} : {ar}),
          }),
    },
    children: title ? [createCaptionBlockSnapshot(title)] : [],
  }
}

export function createAttachmentBlockSnapshot(
  params: DocAttachmentInfo,
): BlockSnapshot {
  return {
    id: generateId(),
    flavour: 'attachment',
    nodeType: BlockNodeType.void,
    props: {
      name: params.name || '',
      url: params.url,
      type: params.type,
      size: params.size,
      icon: getAttachmentIcon(params.type),
    },
    meta: {},
    children: [],
  }
}

export function createTableCellBlockSnapshot(): BlockSnapshot {
  return {
    id: generateId(),
    flavour: 'table-cell',
    nodeType: BlockNodeType.block,
    props: {
      verticalAlign: 'top',
    },
    meta: {},
    children: [createParagraphBlockSnapshot()],
  }
}

export function createTableRowBlockSnapshot(cellCount: number): BlockSnapshot {
  const children: BlockSnapshot[] = []
  for (let i = 0; i < cellCount; i++) {
    children.push(createTableCellBlockSnapshot())
  }
  return {
    id: generateId(),
    flavour: 'table-row',
    nodeType: BlockNodeType.block,
    props: {},
    meta: {},
    children,
  }
}

export function createTableBlockSnapshot(
  rows = 3,
  cells = 3,
  values?: readonly (readonly string[])[],
): BlockSnapshot {
  if (values !== undefined) {
    if (
      !Number.isInteger(rows) || rows < 1 || rows > 100 ||
      !Number.isInteger(cells) || cells < 1 || cells > 50 ||
      !Array.isArray(values) || values.length !== rows ||
      values.some(row =>
        !Array.isArray(row) || row.length !== cells ||
        row.some(value => typeof value !== 'string' || value.length > 4000)) ||
      values.reduce(
        (total, row) => total + row.reduce((size: number, value: string) => size + value.length, 0),
        0,
      ) > 120000
    ) {
      throw new Error('Table values must match the row/column dimensions and stay within the content limit.')
    }
  }
  const children: BlockSnapshot[] = []
  for (let i = 0; i < rows; i++) {
    const row = createTableRowBlockSnapshot(cells)
    if (values) {
      ;(row.children as BlockSnapshot[]).forEach((cell, index) => {
        cell.children = [createParagraphBlockSnapshot(values[i][index])]
      })
    }
    children.push(row)
  }
  return {
    id: generateId(),
    flavour: 'table',
    nodeType: BlockNodeType.block,
    props: {
      columnSizing: 'auto',
      colWidths: Array.from({length: cells}, () => 100),
    },
    meta: {},
    children,
  }
}

export function createObjectGroupBlockSnapshot(
  props: Partial<BlockObjectGroupProps> = {},
  children: BlockSnapshot[] = [],
): BlockSnapshot {
  return {
    id: generateId(),
    flavour: BLOCK_OBJECT_GROUP_FLAVOUR,
    nodeType: BlockNodeType.block,
    props: normalizeBlockObjectGroupProps(props),
    meta: {},
    children,
  }
}
