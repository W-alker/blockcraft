import type { Observable } from 'rxjs';
import type { BlockSelection } from '../../framework/modules/selection/blockSelection';
import type { TableModelGrid } from '../../framework/modules/table';
import type { TableCellBlockComponent } from './table-cell.block';
import type { TableEdgeMenuState } from './table-edge-ui-context';
import type { TableCellsSelection } from './types';
import type { TableColBarComponent } from './widgets/table-col-bar.component';
import type { TableRowBarComponent } from './widgets/table-row-bar.component';

/** @internal 兼容组件字段/方法，模型选区仍只由 SelectionManager 持有。 */
export interface TableCellSelectionContext {
  readonly table: BlockCraft.IBlockComponents['table'];
  readonly doc: BlockCraft.Doc;
  readonly id: string;
  readonly hostElement: HTMLElement;
  readonly childrenIds: string[];
  readonly firstRow: BlockCraft.BlockComponent | null | undefined;
  readonly rowLength: number;
  readonly colLength: number;
  readonly isReadonly: boolean;
  readonly hoveringCell: TableCellBlockComponent | null;
  readonly onDestroy$: Observable<unknown>;
  readonly rowBarComponent: TableRowBarComponent | undefined;
  readonly colBarComponent: TableColBarComponent | undefined;
  readonly tableMenu: Readonly<TableEdgeMenuState>;
  startSelectingCell: TableCellBlockComponent | null;
  lastSelectingCell: TableCellBlockComponent | null;
  activeRowRange: [number, number];
  activeColRange: [number, number];
  hoveredRowHandle: number | null;
  hoveredColHandle: number | null;
  visibleRowHandle: number | null;
  visibleColHandle: number | null;
  edgeHasFocus: boolean;
  edgeMenuOpen: boolean;
  markForCheck(): void;
  endSelect(): void;
  syncTableFocusUi(selection: BlockSelection | null): void;
  handleNativeMouseOver(event: MouseEvent): void;
  closestCellId(event: Event): string | undefined;
  clearSelected(): void;
  setRectangleSelected(): void;
  getSelectedCellsCoordinates(): TableCellsSelection | null;
  selectCell(cell: TableCellBlockComponent): void;
  confirmSelection(start: number[], end: number[]): TableCellsSelection;
  getCellsMatrixByCoordinates(start: number[], end: number[]): TableCellBlockComponent[][];
  getChildByIndex(index: number): BlockCraft.BlockComponent;
  getModelGrid(): TableModelGrid | null;
  getLiveBlockById<T extends BlockCraft.BlockComponent>(id: string): T | null;
  isTableCellBlock(block: unknown): block is TableCellBlockComponent;
  getCellCoordinate(cell: TableCellBlockComponent | null | undefined): { rowIdx: number; colIdx: number } | null;
  getContinuations(cell: TableCellBlockComponent): readonly TableCellBlockComponent[] | undefined;
  disposeToolbar(): void;
  closeSubmenu(): void;
  hideMenu(): void;
  scheduleEdgeControls(): void;
  resolveEdgeMenuSpan(): { start: [number, number]; end: [number, number] } | null;
  showMenu(options: { rowIndex: number; rowCount?: number; colIndex: number; colCount?: number; selectionKind?: 'cell' | 'cells' | 'row' | 'col' }): void;
}

export type TableCellSelectionProjectionContext = Pick<TableCellSelectionContext,
  'doc' | 'getLiveBlockById' | 'isTableCellBlock' | 'getContinuations'>;
