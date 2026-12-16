// 有道云来源适配： table converter.
import {BlockNodeType} from '@ccc/blockcraft/framework/model';
import {generateId} from '@ccc/blockcraft/framework/block-std/primitives';
import type {BlockSnapshot} from '@ccc/blockcraft/framework/model';
import {normalizeTableSnapshot} from '@ccc/blockcraft/framework/block-std/primitives';
import {
  createParagraphBlockSnapshot,
  createTableBlockSnapshot,
  createTableCellBlockSnapshot,
} from '@ccc/blockcraft/framework/block-std/primitives';
import { richTextToDelta } from "./inline-converter";
import { YneBlock, YneTableCell } from "./types";

function cellToSnapshot(cell: YneTableCell): BlockSnapshot {
  // createTableCellBlockSnapshot() returns a cell with one default empty paragraph child.
  // We replace children when the cell has real content lines.
  const snap = createTableCellBlockSnapshot();

  // Covered cells: set display:'none' and zero children (no redundant empty paragraph)
  if (cell.mergePointDX != null || cell.mergePointDY != null) {
    snap.props['display'] = 'none';
    snap.children = [];
    return snap;
  }

  // Anchor cells: set colspan/rowspan
  if (cell.mergeWidth != null && cell.mergeWidth > 1) snap.props['colspan'] = cell.mergeWidth;
  if (cell.mergeHeight != null && cell.mergeHeight > 1) snap.props['rowspan'] = cell.mergeHeight;

  // Build paragraph children from content lines (each YneRichText → one paragraph)
  const lines = cell.content?.data ?? [];
  if (lines.length) {
    // Cast is required because BlockSnapshot.children is typed as `BlockSnapshot[]`
    // for block nodes, but the type union makes it `BlockSnapshot[] | [] | InlineModel`.
    // createParagraphBlockSnapshot() returns a valid BlockSnapshot at runtime.
    (snap.children as BlockSnapshot[]) = lines.map(line =>
      createParagraphBlockSnapshot(richTextToDelta(line)) as unknown as BlockSnapshot
    );
  }

  return snap;
}

export function yneTableToSnapshot(block: YneBlock): BlockSnapshot {
  const data = block.data;
  const widths = data?.widths ?? [];
  const heights = data?.heights ?? [];
  const cells = data?.cells ?? [];
  const colCount = widths.length;
  const rowCount = heights.length;

  if (!colCount || !rowCount || cells.length !== rowCount * colCount) {
    throw new Error('yne: malformed table dimensions');
  }

  const rows: BlockSnapshot[] = [];
  for (let r = 0; r < rowCount; r++) {
    const rowCells: BlockSnapshot[] = [];
    for (let c = 0; c < colCount; c++) {
      rowCells.push(cellToSnapshot(cells[r * colCount + c]));
    }
    rows.push({
      id: generateId(),
      flavour: 'table-row',
      nodeType: BlockNodeType.block,
      props: { height: heights[r] || 60 },
      meta: {},
      children: rowCells,
    } as unknown as BlockSnapshot);
  }

  // createTableBlockSnapshot(rows, cols) generates its own row/cell children.
  // We override children immediately after to use our converted rows.
  const table = createTableBlockSnapshot(rowCount, colCount);
  // Imported tables retain their source widths instead of the new-table mode.
  delete table.props['columnSizing'];
  table.props['colWidths'] = widths.slice();
  // Assign our rows, replacing the schema-generated default rows.
  (table.children as BlockSnapshot[]) = rows;
  return normalizeTableSnapshot(table, {
    defaultColWidth: 120,
    createEmptyParagraph: () => createParagraphBlockSnapshot(),
    createEmptyCell: () => createTableCellBlockSnapshot(),
    preserveRowHeight: true,
  });
}
