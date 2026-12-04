import type { Observable } from 'rxjs';
import type { TableModelGrid } from '../../framework/modules/table';
import type { TableBlockModel } from './index';

/** @internal 列宽只读模型/DOM、公共写入入口与共享坐标换算，不持有选区或分页状态。 */
export interface TableColumnSizingContext {
  readonly doc: BlockCraft.Doc;
  readonly id: string;
  readonly props: TableBlockModel['props'];
  readonly colLength: number;
  readonly isReadonly: boolean;
  readonly isAutoColumnWidth: boolean;
  readonly layoutColumnWidths: number[];
  readonly hostElement: HTMLElement;
  readonly wrapper: HTMLElement | undefined;
  readonly resizeHandle: HTMLElement | undefined;
  readonly scroller: HTMLElement | undefined;
  readonly parentBlock: BlockCraft.BlockComponent | null | undefined;
  readonly firstRow: BlockCraft.BlockComponent | null | undefined;
  readonly onDestroy$: Observable<unknown>;
  getMetricCells(requireView?: boolean): HTMLElement[];
  getModelGrid(): TableModelGrid | null;
  updateProps(props: Partial<TableBlockModel['props']>): void;
  markForCheck(): void;
  setResizing(value: boolean): void;
  refreshTableMenuFromSelection(): void;
  closestCellElement(event: Event): HTMLTableCellElement | undefined;
  modelCellIdFromElement(cell: Element | null | undefined): string | undefined;
  layoutDistanceFromBcr(distance: number): number;
  visualDistanceFromBcr(distance: number): number;
  zoomFactorForVisualSize(): number;
  stylePositionFromVisualDistance(distance: number): number;
  stylePositionFromBcrDistance(distance: number): number;
  styleSizeFromBcrDistance(distance: number): number;
  actualCssZoom(): number;
}
