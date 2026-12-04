import type { Observable } from 'rxjs';
import type { TableModelGrid } from '../../framework/modules/table';
import type { TableCellBlockComponent } from './table-cell.block';
import type { TableColBarComponent } from './widgets/table-col-bar.component';
import type { TableRowBarComponent } from './widgets/table-row-bar.component';

export interface TableEdgeMenuState {
  visible: boolean; left: number; top: number; width: number; height: number;
  rowIndex: number; rowCount: number; colIndex: number; colCount: number;
  selectionKind: 'cell' | 'cells' | 'row' | 'col';
}

/** @internal 边缘 UI 的当前模型/视图能力；不保存选区、分页续片或拖排会话。 */
export interface TableEdgeUiContext {
  readonly table: BlockCraft.IBlockComponents['table'];
  readonly doc: BlockCraft.Doc;
  readonly id: string;
  readonly hostElement: HTMLElement;
  readonly scroller: HTMLElement;
  readonly childrenIds: string[];
  readonly firstRow: BlockCraft.BlockComponent | null | undefined;
  readonly colLength: number;
  readonly rowLength: number;
  readonly isFullscreen: boolean;
  readonly isReadonly: boolean;
  readonly isSelectingCell: boolean;
  readonly rowReordering: boolean;
  readonly colReordering: boolean;
  readonly resizingColumn: boolean;
  readonly activeRowRange: [number, number];
  readonly activeColRange: [number, number];
  readonly pageBreakGaps: Record<string, number>;
  readonly onDestroy$: Observable<unknown>;
  /** 保留组件受保护字段形式，只读写原来的单一记录。 */
  menu: TableEdgeMenuState;
  rowBarComponent: TableRowBarComponent | undefined;
  colBarComponent: TableColBarComponent | undefined;
  isGone(): boolean;
  markForCheck(): void;
  markLocalForCheck(): void;
  refreshProjection(): void;
  keepEdgeHover(): void;
  finishCellAction(): void;
  cancelRowReorder(): void;
  cancelColReorder(): void;
  onRowBarSelected(range: [number, number]): void;
  onColBarSelected(range: [number, number]): void;
  getModelGrid(): TableModelGrid | null;
  getLiveBlockById<T extends BlockCraft.BlockComponent>(id: string): T | null;
  getCellByCoordinate(row: number, col: number): TableCellBlockComponent | undefined;
  getCellsMatrixByCoordinates(start: [number, number], end: [number, number]): TableCellBlockComponent[][];
  getCellCoordinate(cell: TableCellBlockComponent | null | undefined): { rowIdx: number; colIdx: number } | null;
  getContinuations(cell: TableCellBlockComponent): readonly TableCellBlockComponent[] | undefined;
  modelCellIdFromElement(cell: Element | null | undefined): string | undefined;
  isInsideCellFlowMask(x: number, y: number): boolean;
}
