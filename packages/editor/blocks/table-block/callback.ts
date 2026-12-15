import {
  repairTableNow,
  TableCommandService,
} from "../../framework/modules/table";
import { TableBlockComponent } from "./table.block";
import { TableCellBlockComponent } from "./table-cell.block";
import { TableRowBlockComponent } from "./table-row.block";

export type CellMatrixEntry = { cell: TableCellBlockComponent; sourceRow: number; sourceCol: number } | null;

/**
 * 核心工具：构建表格的虚拟矩阵，记录每个逻辑位置被哪个源单元格占据。
 * 供视图层分页拆分与拖拽预览使用；结构写入命令统一走 `TableCommandService`。
 */
export const buildCellMatrix = (
  rows: BlockCraft.BlockComponent[],
  rowCount: number,
  colCount: number
): CellMatrixEntry[][] => {
  const matrix: CellMatrixEntry[][] = [];
  for (let i = 0; i < rowCount; i++) {
    matrix[i] = new Array<CellMatrixEntry>(colCount).fill(null);
  }

  for (let r = 0; r < rowCount; r++) {
    const row = rows[r];
    if (!row) continue;

    for (let c = 0; c < colCount; c++) {
      const cell = row.getChildrenByIndex(c) as TableCellBlockComponent;
      if (!cell || cell.props.display === "none") continue;

      const rowspan = cell.props.rowspan || 1;
      const colspan = cell.props.colspan || 1;

      for (let rr = r; rr < r + rowspan && rr < rowCount; rr++) {
        for (let cc = c; cc < c + colspan && cc < colCount; cc++) {
          matrix[rr][cc] = { cell, sourceRow: r, sourceCol: c };
        }
      }
    }
  }

  return matrix;
};

export function mergeTableCells(this: TableBlockComponent, start: number[], end: number[]) {
  const result = TableCommandService.mergeCells(
    this.doc,
    this.id,
    [start[0], start[1]],
    [end[0], end[1]],
  );
  if (!result.masterCellId) return undefined;

  let firstCell: TableCellBlockComponent | undefined;
  try {
    firstCell = this.doc.getBlockById(result.masterCellId) as TableCellBlockComponent;
  } catch {
    firstCell = undefined;
  }

  this._clearSelected();
  this._startSelectingCell = this._lastSelectingCell = null;
  if (firstCell) {
    try {
      if (typeof this.doc.selection?.setTableCellSelection === "function") {
        this.doc.selection.setTableCellSelection(this.id, firstCell.id, firstCell.id);
      } else {
        this.doc.selection?.selectBlock?.(firstCell);
      }
    } catch {
      // Ignore if table/cell was destroyed during mutation.
    }
  }

  return firstCell;
}

export function unMergeTableCell(this: TableBlockComponent, cell: TableCellBlockComponent) {
  const result = TableCommandService.unmergeCell(this.doc, this.id, cell.id);
  if (!result.mutated) return;

  this._startSelectingCell = this._lastSelectingCell = null;
  const endCellId = result.lastCellId ?? cell.id;
  try {
    if (typeof this.doc.selection?.setTableCellSelection === "function") {
      this.doc.selection.setTableCellSelection(this.id, cell.id, endCellId);
    }
  } catch {
    // Ignore if table/cell was destroyed during mutation.
  }
}

export function addTableRow(this: TableBlockComponent, index: number) {
  return TableCommandService.addRow(this.doc, this.id, index);
}

export function addTableCol(this: TableBlockComponent, index: number) {
  TableCommandService.addColumn(this.doc, this.id, index);
}

export function deleteTableCols(this: TableBlockComponent, index: number, count: number) {
  TableCommandService.deleteColumns(this.doc, this.id, index, count);
}

export function deleteTableRows(this: TableBlockComponent, index: number, count: number) {
  TableCommandService.deleteRows(this.doc, this.id, index, count);
}

/**
 * 修复表格中逻辑合并与物理属性不一致的问题。
 * 统一委托模型层确定性自愈引擎 `repairTableNow`（内容零丢失、隐藏格零子块、单事务可撤销）。
 */
export function fixTable(this: TableBlockComponent) {
  const result = repairTableNow(this.doc, this.id);
  if (result.repaired) {
    this.doc.logger?.warn?.(`fixTable: repaired ${result.fixCount} adjustment(s) in ${this.id}`);
  }
}

export function debugTableMerge(this: TableBlockComponent) {
  const rows = this.getChildrenBlocks();
  const rowCount = rows.length;
  const colCount = rows[0]?.childrenLength || 0;

  console.log("\n========== 表格合并情况 ==========");
  console.log(`表格大小: ${rowCount} 行 × ${colCount} 列\n`);

  const matrix = buildCellMatrix(rows, rowCount, colCount);

  console.log("【逻辑矩阵】每个位置应该被哪个源单元格占据:");
  const logicalTable: Record<string, Record<string, string>> = {};
  for (let r = 0; r < rowCount; r++) {
    const rowData: Record<string, string> = {};
    for (let c = 0; c < colCount; c++) {
      const cellInfo = matrix[r][c];
      rowData[`列${c}`] = cellInfo ? `(${cellInfo.sourceRow},${cellInfo.sourceCol})` : "空";
    }
    logicalTable[`行${r}`] = rowData;
  }
  console.table(logicalTable);

  console.log("\n【物理结构】每行的实际单元格属性:");
  const physicalTable: Record<string, Record<string, string>> = {};
  rows.forEach((row, r) => {
    const cells = row.getChildrenBlocks() as TableCellBlockComponent[];
    const rowData: Record<string, string> = {};
    cells.forEach((cell, c) => {
      const display = cell.props.display;
      const rowspan = cell.props.rowspan || 1;
      const colspan = cell.props.colspan || 1;
      if (display === "none") rowData[`列${c}`] = "隐藏";
      else if (rowspan > 1 || colspan > 1) rowData[`列${c}`] = `${rowspan}×${colspan}`;
      else rowData[`列${c}`] = "1×1";
    });
    physicalTable[`行${r}`] = rowData;
  });
  console.table(physicalTable);

  console.log("\n【差异检测】逻辑与物理不一致的单元格:");
  const errors: Array<{ 位置: string; 问题: string }> = [];
  for (let r = 0; r < rowCount; r++) {
    const row = rows[r] as TableRowBlockComponent;
    const cells = row.getChildrenBlocks() as TableCellBlockComponent[];
    cells.forEach((cell, logicalCol) => {
      const cellInfo = matrix[r]?.[logicalCol];
      const isHidden = cell.props.display === "none";
      if (!cellInfo) {
        errors.push({ 位置: `(${r},${logicalCol})`, 问题: isHidden ? "孤立隐藏单元格" : "未被任何源占据" });
      } else if (cellInfo.sourceRow === r && cellInfo.sourceCol === logicalCol) {
        if (isHidden) errors.push({ 位置: `(${r},${logicalCol})`, 问题: "源单元格被错误隐藏" });
      } else if (!isHidden) {
        errors.push({ 位置: `(${r},${logicalCol})`, 问题: `被(${cellInfo.sourceRow},${cellInfo.sourceCol})占据但未隐藏` });
      }
    });
  }
  if (errors.length === 0) console.log("✅ 表格合并属性完全一致！");
  else console.table(errors);
  console.log("==================================\n");
}
