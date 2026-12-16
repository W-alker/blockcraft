import {
  createDefaultHiddenTableCellSnapshot as createBaseHiddenTableCellSnapshot,
  createDefaultTableParagraphSnapshot as createBaseTableParagraphSnapshot,
  createDefaultTableRowSnapshot as createBaseTableRowSnapshot,
  createDefaultVisibleTableCellSnapshot as createBaseVisibleTableCellSnapshot,
  type NormalizeTableSnapshotOptions,
} from '@ccc/blockcraft/framework/block-std/primitives'
import type {IBlockSnapshot} from '../../block-std'

export {
  isTableCellSnapshotNonEmpty,
  normalizeTableColumnWidths,
  normalizeTableSnapshot,
  expandSparseRowsToTableSnapshot,
  type NormalizeTableSnapshotOptions,
} from '@ccc/blockcraft/framework/block-std/primitives'

export function createDefaultTableParagraphSnapshot(): IBlockSnapshot {
  return createBaseTableParagraphSnapshot() as IBlockSnapshot
}

export function createDefaultVisibleTableCellSnapshot(
  createEmptyParagraph: () => IBlockSnapshot = createDefaultTableParagraphSnapshot,
): IBlockSnapshot {
  return createBaseVisibleTableCellSnapshot(createEmptyParagraph) as IBlockSnapshot
}

export function createDefaultHiddenTableCellSnapshot(): IBlockSnapshot {
  return createBaseHiddenTableCellSnapshot() as IBlockSnapshot
}

export function createDefaultTableRowSnapshot(
  cellCount = 0,
  createEmptyCell: () => IBlockSnapshot = createDefaultVisibleTableCellSnapshot,
): IBlockSnapshot {
  return createBaseTableRowSnapshot(cellCount, createEmptyCell) as IBlockSnapshot
}
