import type { TableModelGrid, TableModelRectangle } from '../../framework/modules/table';
import type { TableCellSelectionProjectionContext } from './table-cell-selection-context';
import type { TableCellBlockComponent } from './table-cell.block';

const TABLE_CELL_SELECTED_CLASS = 'bc-table-cell-selected';

/** @internal 只对账挂载单元格和分页续片的高亮，不另存模型矩形。 */
export class TableCellSelectionProjection {
  constructor(private readonly context: TableCellSelectionProjectionContext) { }
  private _selectedCellSet = new Set<TableCellBlockComponent>();
  get size(): number { return this._selectedCellSet.size; }
  has(cell: TableCellBlockComponent): boolean { return this._selectedCellSet.has(cell); }
  cells(): IterableIterator<TableCellBlockComponent> { return this._selectedCellSet.values(); }

  selectCell(cell: TableCellBlockComponent) {
    if (this._selectedCellSet.has(cell)) return
    this._selectedCellSet.add(cell)
    this.toggleCellSelected(cell, true)
  }

  clearSelected() {
    this._selectedCellSet.forEach(cell => this.toggleCellSelected(cell, false))
    this._selectedCellSet.clear()
  }

  /**
   * 给单元格加/去 `.selected`，并把同样状态镜像到它的分页续段单元格上。
   * 续段是模型里 display:none、被分页 un-hide 的视觉接续；若不镜像，跨页合并单元格
   * 只会高亮上半段。选区坐标仍只认模型（master cell），续段纯做视觉同步。
   */
  toggleCellSelected(cell: TableCellBlockComponent, on: boolean): void {
    cell.hostElement?.classList.toggle(TABLE_CELL_SELECTED_CLASS, on)
    const conts = this.context.getContinuations(cell)
    if (conts) {
      for (const continuation of conts) {
        continuation.hostElement?.classList.toggle(TABLE_CELL_SELECTED_CLASS, on)
      }
    }
  }

  // Apply a new selected-cell set by diff'ing against the current one — only
  // touch classList on cells that actually changed state. The previous
  // implementation cleared every cell and re-added all of them on every
  // mouseover, producing O(prev + curr) DOM writes per cell-boundary crossing.
  applySelectedDiff(nextCells: Set<TableCellBlockComponent>) {
    this._selectedCellSet.forEach(cell => {
      if (!nextCells.has(cell)) {
        this.toggleCellSelected(cell, false)
      }
    })
    nextCells.forEach(cell => {
      if (!this._selectedCellSet.has(cell)) {
        this.toggleCellSelected(cell, true)
      }
    })
    this._selectedCellSet = nextCells
  }

  /**
   * 两个闭包安全矩形之间只处理变化的边条。向 100×100 选区再扩一列时，
   * 从重新扫描 10,000 个坐标降为只访问新增的 100 个坐标。
   */
  applyRectangleSelectionDiff(
    grid: TableModelGrid,
    previous: TableModelRectangle,
    next: TableModelRectangle,
  ): void {
    const removedIds = this.masterIdsInRectangleDifference(grid, previous, next)
    const addedIds = this.masterIdsInRectangleDifference(grid, next, previous)

    for (const cellId of removedIds) {
      const cell = this.context.getLiveBlockById<TableCellBlockComponent>(cellId)
      if (!this.context.isTableCellBlock(cell) || !this._selectedCellSet.delete(cell)) continue
      this.toggleCellSelected(cell, false)
    }
    for (const cellId of addedIds) {
      if (typeof this.context.doc.vm?.isMounted === 'function' && !this.context.doc.vm.isMounted(cellId)) continue
      const cell = this.context.getLiveBlockById<TableCellBlockComponent>(cellId)
      if (!this.context.isTableCellBlock(cell) || this._selectedCellSet.has(cell)) continue
      this._selectedCellSet.add(cell)
      this.toggleCellSelected(cell, true)
    }
  }

  masterIdsInRectangleDifference(
    grid: TableModelGrid,
    source: TableModelRectangle,
    subtract: TableModelRectangle,
  ): Set<string> {
    const result = new Set<string>()
    const visit = (startRow: number, endRow: number, startCol: number, endCol: number) => {
      if (startRow > endRow || startCol > endCol) return
      for (let row = startRow; row <= endRow; row++) {
        for (let col = startCol; col <= endCol; col++) {
          const cellId = grid.getMasterCellIdAt(row, col)
          if (cellId) result.add(cellId)
        }
      }
    }

    const top = Math.max(source.start[0], subtract.start[0])
    const left = Math.max(source.start[1], subtract.start[1])
    const bottom = Math.min(source.end[0], subtract.end[0])
    const right = Math.min(source.end[1], subtract.end[1])
    if (top > bottom || left > right) {
      visit(source.start[0], source.end[0], source.start[1], source.end[1])
      return result
    }

    visit(source.start[0], top - 1, source.start[1], source.end[1])
    visit(bottom + 1, source.end[0], source.start[1], source.end[1])
    visit(top, bottom, source.start[1], left - 1)
    visit(top, bottom, right + 1, source.end[1])
    return result
  }
}
