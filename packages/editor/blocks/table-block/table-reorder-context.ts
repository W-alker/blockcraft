import type { ColReorderEndEvent, ColReorderMoveEvent, ColReorderStartEvent } from './widgets/table-col-bar.component';
import type { RowReorderEndEvent, RowReorderMoveEvent, RowReorderStartEvent } from './widgets/table-row-bar.component';

/** @internal 兼容组件原有的拖排视图记录，不另存会话副本。 */
export interface TableRowReorderState {
  fromIndex: number
  count: number
  targetIndex: number
  dropLineTop: number
  previewTop: number
  /** style.height 实际值（按 size factor 折算后） */
  previewHeight: number
  previewWidth: number
  /** 源行 visual height（不经 size factor 折算），用于 cursor centering 数学。
   *  WebKit 上 position 和 size 可能用不同 factor，centering 必须用 visual。 */
  previewVisualHeight: number
  /** 协同兜底：drag start 时锁定的源行 ID 数组（按拖拽顺序）。drag end 时
   *  在 crud.transact 内用 indexOf 重算真实 fromIndex 并逐项校验，远端
   *  在拖拽期间增删行也能正确定位（或安全 abort）。 */
  anchorIds: string[]
}

/** @internal 兼容组件原有的拖排视图记录，不另存会话副本。 */
export interface TableColReorderState {
  fromIndex: number
  count: number
  targetIndex: number
  dropLineLeft: number
  previewLeft: number
  /** style.width 实际值（按 size factor 折算后） */
  previewWidth: number
  previewHeight: number
  /** 源列 visual width（不经 size factor 折算），用于 cursor centering 数学。 */
  previewVisualWidth: number
  /** 协同兜底：drag start 时锁定的「每行独立的源 cell ID 数组」。drag end
   *  在 crud.transact 内逐行 indexOf 重算每行 fromIndex，并要求所有行漂移
   *  量一致（否则视为表格列结构已损坏，abort）。 */
  anchorCellIdsByRow: string[][]
}

/** @internal 模型、几何换算和原组件命令的窄能力适配器。 */
export interface TableReorderContext {
  readonly doc: BlockCraft.Doc;
  readonly id: string;
  readonly isReadonly: boolean;
  readonly colLength: number;
  readonly childrenIds: string[];
  readonly colWidths: number[];
  readonly layoutColumnWidths: number[];
  readonly fullscreenZoom: number;
  readonly wrapperElement: HTMLElement;
  readonly bodyElement: HTMLElement;
  rowState: TableRowReorderState | null;
  colState: TableColReorderState | null;
  activeRowRange: [number, number];
  activeColRange: [number, number];
  hoverVisible: boolean;
  getChildrenBlocks(): BlockCraft.BlockComponent[];
  getRowElements(): HTMLElement[];
  readLayoutColumnWidths(): number[];
  resolveMenuRowSpan(): { index: number; count: number } | null;
  resolveMenuColSpan(): { index: number; count: number } | null;
  updateProps(props: { colWidths: number[] }): void;
  hideMenu(): void;
  scheduleEdgeControls(): void;
  markForCheck(): void;
  clearSelected(): void;
  clearActiveRanges(): void;
  clearActiveCellsRange(): void;
  stylePositionFromBcrDistance(distance: number): number;
  stylePositionFromVisualDistance(distance: number): number;
  styleSizeFromBcrDistance(distance: number): number;
  styleSizeFromVisualDistance(distance: number): number;
  visualDistanceFromBcr(distance: number): number;
  layoutDistanceFromBcr(distance: number): number;
  zoomFactorForBcr(): number;
  onRowReorderStart(event: RowReorderStartEvent): void;
  onRowReorderMove(event: RowReorderMoveEvent): void;
  onRowReorderEnd(event: RowReorderEndEvent): void;
  onColReorderStart(event: ColReorderStartEvent): void;
  onColReorderMove(event: ColReorderMoveEvent): void;
  onColReorderEnd(event: ColReorderEndEvent): void;
}
