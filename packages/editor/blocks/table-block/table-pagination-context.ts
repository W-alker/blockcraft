import type { TableCellFlowAnchor } from '../../framework/modules/pagination/engine/table-cell-flow';
import type { TableModelGrid } from '../../framework/modules/table';
import type { TableCellBlockComponent } from './table-cell.block';

/** @internal 表格分页使用的模型查询、几何换算及视图通知能力。 */
export interface TablePaginationContext {
  readonly doc: BlockCraft.Doc;
  readonly hostElement: HTMLElement;
  readonly tableBody: HTMLElement | undefined;
  readonly tableWrapper: HTMLElement;
  readonly colLength: number;
  readonly rowHead: boolean | undefined;
  readonly isFullscreen: boolean;
  /** 保留组件受保护字段的单一存储，兼容既有子类字段覆盖。 */
  pageBreakGaps: Record<string, number>;
  getRows(): BlockCraft.BlockComponent[];
  getModelGrid(): TableModelGrid | null;
  getLiveBlockById<T extends BlockCraft.BlockComponent>(id: string): T | null;
  isTableCellBlock(block: unknown): block is TableCellBlockComponent;
  layoutDistanceFromBcr(distance: number): number;
  stylePositionFromBcrDistance(distance: number): number;
  invalidateColumnResizeHandle(): void;
  isCellSelected(cell: TableCellBlockComponent): boolean;
  markRowBarForCheck(): void;
}

export type TablePaginationMeasureContext = Pick<TablePaginationContext,
  'doc' | 'hostElement' | 'tableBody' | 'colLength' | 'rowHead' | 'getRows' |
  'getModelGrid' | 'getLiveBlockById' | 'isTableCellBlock' | 'layoutDistanceFromBcr'>;

interface TableCellFlowRenderGap {
  cellId: string
  anchor: TableCellFlowAnchor
  gap: number
  backdropOffset: number
  backdropHeight: number
}

export type TablePaginationBreak =
  | { beforeRowId: string; gap: number }
  | {
    kind: 'cell-flow'
    rowId: string
    cells: TableCellFlowRenderGap[]
    mask: {
      top: number
      height: number
      backdropOffset: number
      backdropHeight: number
    }
  }
