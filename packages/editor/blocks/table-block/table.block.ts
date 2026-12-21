import { ChangeDetectionStrategy, ChangeDetectorRef, Component, effect, ElementRef, inject, untracked, viewChildren, viewChild } from "@angular/core";
import { BehaviorSubject, fromEvent, skip, takeUntil } from "rxjs";
import {
  BaseBlockComponent,
  replaceSnapshotsIdDeeply
} from "../../framework";
import { BLOCK_EXPANSION_HOST } from '../../framework/doc/view/block-expansion-host';
import {
  registerTablePaginationAccess,
  TablePaginationGeometry,
  TablePaginationMeasureOptions,
} from "../../framework/modules/pagination/view/table-pagination-access";
import { BlockSelection } from "../../framework/modules/selection/blockSelection";
import {
  getTableModelProjection,
  TableCommandService,
  TableModelGrid
} from "../../framework/modules/table";
import * as Y from "yjs";
import { debounce, nextTick, throttle } from "../../global";
import { addTableCol, addTableRow, deleteTableCols, deleteTableRows } from "./callback";
import { TableBlockModel } from "./index";
import { TABLE_TOOLBAR_INTERACTION } from './interaction-config';
import { TableCellSelectionController } from './table-cell-selection-controller';
import { TableCellBlockComponent } from "./table-cell.block";
import { TableCoordinateSpace } from './table-coordinate-space';
import { TableColumnSizingController } from './table-column-sizing-controller';
import { TableEdgeUiController } from './table-edge-ui-controller';
import { HostedTableExpansionController, TableFullscreenController } from "./table-fullscreen-controller";
import { attachTableNormalizer } from "./table-normalize";
import type { TablePaginationBreak } from "./table-pagination-context";
import { TablePaginationController } from "./table-pagination-controller";
import { PG_CONTINUATION_MASTER_ATTR } from "./table-pagination-dom";
import { TableReorderController } from './table-reorder-controller';
import { TableCellsSelection } from "./types";
import { ColReorderEndEvent, ColReorderMoveEvent, ColReorderStartEvent, TableColBarComponent } from "./widgets/table-col-bar.component";
import { RowReorderEndEvent, RowReorderMoveEvent, RowReorderStartEvent, TableRowBarComponent } from "./widgets/table-row-bar.component";
import { TableStructureToolbarComponent } from "./widgets/table-structure-toolbar.component";



@Component({
  selector: 'div.table-block',
  templateUrl: './table.block.html',
  imports: [TableStructureToolbarComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: {
    '[class.row-head]': 'props.rowHead',
    '[class.col-head]': 'props.colHead',
    '[class.is-auto-column-width]': 'isAutoColumnWidth',
    '[class.has-col-handle-hover]': '_hoveredColHandle != null',
    '[class.has-row-handle-hover]': '_hoveredRowHandle != null',
    '[class.has-col-handle-visible]': '_visibleColHandle != null',
    '[class.has-row-handle-visible]': '_visibleRowHandle != null',
    '[class.is-reordering-row]': '_rowReorder != null',
    '[class.is-reordering-col]': '_colReorder != null',
  }
})
export class TableBlockComponent extends BaseBlockComponent<TableBlockModel> {
  private _coordinateSpace?: TableCoordinateSpace;
  private get coordinateSpace(): TableCoordinateSpace {
    if (this._coordinateSpace) return this._coordinateSpace;
    const table = this;
    return this._coordinateSpace = new TableCoordinateSpace({
      get fullscreenZoom() { return table.fullscreenController?.zoom$.value ?? 1; },
      get documentZoom() { return table.doc.viewScale?.geometryScale ?? table.doc.viewScale?.value ?? 1; },
      get isFullscreen() { return table.fullscreenController?.isFullscreen; },
      documentScaleMode: 'transform',
    });
  }

  private _reorder?: TableReorderController;
  private get reorder(): TableReorderController {
    if (this._reorder) return this._reorder;
    const table = this;
    return this._reorder = new TableReorderController({
      get doc() { return table.doc; },
      get id() { return table.id; },
      get isReadonly() { return table.isReadonly; },
      get colLength() { return table.colLength; },
      get childrenIds() { return table.childrenIds; },
      get colWidths() { return table.props.colWidths; },
      get layoutColumnWidths() { return table.layoutColumnWidths; },
      get fullscreenZoom() { return table.fullscreenController?.zoom$.value ?? 1; },
      get wrapperElement() { return table.tableWrapper.nativeElement; },
      get bodyElement() { return table.tableBody; },
      get rowState() { return table._rowReorder; },
      set rowState(value) { table._rowReorder = value; },
      get colState() { return table._colReorder; },
      set colState(value) { table._colReorder = value; },
      get activeRowRange() { return table._activeRowRange; },
      set activeRowRange(value) { table._activeRowRange = value; },
      get activeColRange() { return table._activeColRange; },
      set activeColRange(value) { table._activeColRange = value; },
      get hoverVisible() { return table.edgeUi.hoverVisible; },
      set hoverVisible(value) { table.edgeUi.hoverVisible = value; },
      getChildrenBlocks: () => table.getChildrenBlocks(),
      getRowElements: () => table._getRowElements(),
      readLayoutColumnWidths: () => table._readLayoutColumnWidths(),
      resolveMenuRowSpan: () => table._resolveMenuRowSpan(),
      resolveMenuColSpan: () => table._resolveMenuColSpan(),
      updateProps: props => table.updateProps(props),
      hideMenu: () => table._hideTableMenu(),
      scheduleEdgeControls: () => table._scheduleEdgeControls(),
      markForCheck: () => table.changeDetectorRef.markForCheck(),
      clearSelected: () => table._clearSelected(),
      clearActiveRanges: () => table._clearActiveRanges(),
      clearActiveCellsRange: () => { table.cellSelection.activeCellsRange = null; },
      stylePositionFromBcrDistance: distance => table._stylePositionFromBcrDistance(distance),
      stylePositionFromVisualDistance: distance => table._stylePositionFromVisualDistance(distance),
      styleSizeFromBcrDistance: distance => table._styleSizeFromBcrDistance(distance),
      styleSizeFromVisualDistance: distance => table._styleSizeFromVisualDistance(distance),
      visualDistanceFromBcr: distance => table._visualDistanceFromBcr(distance),
      layoutDistanceFromBcr: distance => table._layoutDistanceFromBcr(distance),
      zoomFactorForBcr: () => table._zoomFactorForBcr(),
      onRowReorderStart: event => table.onRowReorderStart(event),
      onRowReorderMove: event => table.onRowReorderMove(event),
      onRowReorderEnd: event => table.onRowReorderEnd(event),
      onColReorderStart: event => table.onColReorderStart(event),
      onColReorderMove: event => table.onColReorderMove(event),
      onColReorderEnd: event => table.onColReorderEnd(event),
    });
  }

  private _cellSelection?: TableCellSelectionController;
  private get cellSelection(): TableCellSelectionController {
    if (this._cellSelection) return this._cellSelection;
    const table = this;
    return this._cellSelection = new TableCellSelectionController({
      table,
      get doc() { return table.doc; },
      get id() { return table.id; },
      get hostElement() { return table.hostElement; },
      get childrenIds() { return table.childrenIds; },
      get firstRow() { return table.firstChildren; },
      get rowLength() { return table.rowLength; },
      get colLength() { return table.colLength; },
      get isReadonly() { return table.isReadonly; },
      get hoveringCell() { return table.hoveringCell; },
      get onDestroy$() { return table.onDestroy$; },
      get rowBarComponent() { return table.rowBarComponent; },
      get colBarComponent() { return table.colBarComponent; },
      get tableMenu() { return table._tableMenu; },
      get startSelectingCell() { return table._startSelectingCell; },
      set startSelectingCell(value) { table._startSelectingCell = value; },
      get lastSelectingCell() { return table._lastSelectingCell; },
      set lastSelectingCell(value) { table._lastSelectingCell = value; },
      get activeRowRange() { return table._activeRowRange; },
      set activeRowRange(value) { table._activeRowRange = value; },
      get activeColRange() { return table._activeColRange; },
      set activeColRange(value) { table._activeColRange = value; },
      get hoveredRowHandle() { return table._hoveredRowHandle; },
      set hoveredRowHandle(value) { table._hoveredRowHandle = value; },
      get hoveredColHandle() { return table._hoveredColHandle; },
      set hoveredColHandle(value) { table._hoveredColHandle = value; },
      get visibleRowHandle() { return table._visibleRowHandle; },
      set visibleRowHandle(value) { table._visibleRowHandle = value; },
      get visibleColHandle() { return table._visibleColHandle; },
      set visibleColHandle(value) { table._visibleColHandle = value; },
      get edgeHasFocus() { return table.edgeUi.hasFocus; },
      set edgeHasFocus(value) { table.edgeUi.hasFocus = value; },
      get edgeMenuOpen() { return table.edgeUi.menuOpen; },
      set edgeMenuOpen(value) { table.edgeUi.menuOpen = value; },
      markForCheck: () => table.changeDetectorRef.markForCheck(),
      endSelect: () => table.onEndSelect(),
      syncTableFocusUi: selection => table._syncTableFocusUi(selection),
      handleNativeMouseOver: event => table._handleNativeMouseOver(event),
      closestCellId: event => table._closetCell(event),
      clearSelected: () => table._clearSelected(),
      setRectangleSelected: () => table._setRectangleSelected(),
      getSelectedCellsCoordinates: () => table._getSelectedCellsCoordinates(),
      selectCell: cell => table.selectCell(cell),
      confirmSelection: (start, end) => table.confirmSelection(start, end),
      getCellsMatrixByCoordinates: (start, end) => table.getCellsMatrixByCoordinates(start, end),
      getChildByIndex: index => table.getChildrenByIndex(index),
      getModelGrid: () => table._getTableModelGrid(),
      getLiveBlockById: <T extends BlockCraft.BlockComponent>(id: string) => table._getLiveBlockById<T>(id),
      isTableCellBlock: (block: unknown): block is TableCellBlockComponent => table._isTableCellBlock(block),
      getCellCoordinate: cell => table._getCellCoordinate(cell),
      getContinuations: cell => table._pagination?.getContinuations(cell),
      disposeToolbar: () => table._disposeToolbar(),
      closeSubmenu: () => table.edgeUi.toolbarInstance?.closeSubmenu(),
      hideMenu: () => table._hideTableMenu(),
      scheduleEdgeControls: () => table._scheduleEdgeControls(),
      resolveEdgeMenuSpan: () => table._resolveEdgeMenuSpan(),
      showMenu: options => table._showTableMenu(options),
    });
  }

  private _edgeUi?: TableEdgeUiController;
  private get edgeUi(): TableEdgeUiController {
    if (this._edgeUi) return this._edgeUi;
    const table = this;
    return this._edgeUi = new TableEdgeUiController({
      table,
      get doc() { return table.doc; },
      get id() { return table.id; },
      get hostElement() { return table.hostElement; },
      get scroller() { return table.tableScrollable.nativeElement; },
      get childrenIds() { return table.childrenIds; },
      get firstRow() { return table.firstChildren; },
      get colLength() { return table.colLength; },
      get rowLength() { return table.rowLength; },
      get isFullscreen() { return table.isFullscreen; },
      get isReadonly() { return table.isReadonly; },
      get isSelectingCell() { return !!table._startSelectingCell; },
      get rowReordering() { return !!table._rowReorder; },
      get colReordering() { return !!table._colReorder; },
      get resizingColumn() { return table.resizingCol$.value; },
      get activeRowRange() { return table._activeRowRange; },
      get activeColRange() { return table._activeColRange; },
      get pageBreakGaps() { return table._pageBreakGaps; },
      get onDestroy$() { return table.onDestroy$; },
      get menu() { return table._tableMenu; },
      set menu(value) { table._tableMenu = value; },
      get rowBarComponent() { return table.rowBarComponent; },
      set rowBarComponent(value) { table.rowBarComponent = value; },
      get colBarComponent() { return table.colBarComponent; },
      set colBarComponent(value) { table.colBarComponent = value; },
      isGone: () => table._isGone(),
      markForCheck: () => table.changeDetectorRef.markForCheck(),
      markLocalForCheck: () => table.cdrLocal.markForCheck(),
      refreshProjection: () => table._refreshEdgeControls(),
      keepEdgeHover: () => table.keepEdgeHover(),
      finishCellAction: () => {
        table._startSelectingCell = table._lastSelectingCell = null;
        table.cellSelection.pendingStart = null;
        table.hostElement.classList.remove('is-selecting-cell');
        table.refreshTableMenuFromSelection();
      },
      cancelRowReorder: () => table.onRowReorderEnd({commit: false}),
      cancelColReorder: () => table.onColReorderEnd({commit: false}),
      onRowBarSelected: range => table.onRowBarSelected(range),
      onColBarSelected: range => table.onColBarSelected(range),
      getModelGrid: () => table._getTableModelGrid(),
      getLiveBlockById: <T extends BlockCraft.BlockComponent>(id: string) => table._getLiveBlockById<T>(id),
      getCellByCoordinate: (row, col) => table.getCellByCoordinate(row, col),
      getCellsMatrixByCoordinates: (start, end) => table.getCellsMatrixByCoordinates(start, end),
      getCellCoordinate: cell => table._getCellCoordinate(cell),
      getContinuations: cell => table._pagination?.getContinuations(cell),
      modelCellIdFromElement: cell => table._modelCellIdFromElement(cell),
      isInsideCellFlowMask: (x, y) => table._isInsideCellFlowMask(x, y),
    });
  }

  private _columnSizing?: TableColumnSizingController;
  private get columnSizing(): TableColumnSizingController {
    if (this._columnSizing) return this._columnSizing;
    const table = this;
    return this._columnSizing = new TableColumnSizingController({
      get doc() { return table.doc; },
      get id() { return table.id; },
      get props() { return table.props; },
      get colLength() { return table.colLength; },
      get isReadonly() { return table.isReadonly; },
      get isAutoColumnWidth() { return table.isAutoColumnWidth; },
      get layoutColumnWidths() { return table.layoutColumnWidths; },
      get hostElement() { return table.hostElement; },
      get wrapper() { return table.tableWrapper?.nativeElement; },
      get resizeHandle() { return table.colResizeBar?.nativeElement; },
      get scroller() { return table.tableScrollable?.nativeElement; },
      get parentBlock() { return table.parentBlock; },
      get firstRow() { return table.firstChildren; },
      get onDestroy$() { return table.onDestroy$; },
      getMetricCells: (requireView = false) => (requireView
        ? table._columnMetricCells()
        : table._columnMetricCells?.() ?? []).map(cell => cell.nativeElement),
      getModelGrid: () => table._getTableModelGrid(),
      updateProps: props => table.updateProps(props),
      markForCheck: () => table.changeDetectorRef.markForCheck(),
      setResizing: value => table.resizingCol$.next(value),
      refreshTableMenuFromSelection: () => table.refreshTableMenuFromSelection(),
      closestCellElement: event => table._closestCellElement(event),
      modelCellIdFromElement: cell => table._modelCellIdFromElement(cell),
      layoutDistanceFromBcr: distance => table._layoutDistanceFromBcr(distance),
      visualDistanceFromBcr: distance => table._visualDistanceFromBcr(distance),
      zoomFactorForVisualSize: () => table._zoomFactorForVisualSize(),
      stylePositionFromVisualDistance: distance => table._stylePositionFromVisualDistance(distance),
      stylePositionFromBcrDistance: distance => table._stylePositionFromBcrDistance(distance),
      styleSizeFromBcrDistance: distance => table._styleSizeFromBcrDistance(distance),
      actualCssZoom: () => table._actualCssZoom(),
    });
  }

  private _pagination?: TablePaginationController;
  private get pagination(): TablePaginationController {
    if (this._pagination) return this._pagination;
    const table = this;
    return this._pagination = new TablePaginationController({
      get doc() { return table.doc; },
      get hostElement() { return table.hostElement; },
      get tableBody() { return table.tableBody; },
      get tableWrapper() { return table.tableWrapper.nativeElement; },
      get colLength() { return table.colLength; },
      get rowHead() { return table.props.rowHead; },
      get isFullscreen() { return table.fullscreenController?.isFullscreen ?? false; },
      get pageBreakGaps() { return table._pageBreakGaps; },
      set pageBreakGaps(value) { table._pageBreakGaps = value; },
      getRows: () => table.getChildrenBlocks(),
      getModelGrid: () => table._getTableModelGrid(),
      getLiveBlockById: <T extends BlockCraft.BlockComponent>(id: string) => table._getLiveBlockById<T>(id),
      isTableCellBlock: (block: unknown): block is TableCellBlockComponent => table._isTableCellBlock(block),
      layoutDistanceFromBcr: distance => table._layoutDistanceFromBcr(distance),
      stylePositionFromBcrDistance: distance => table._stylePositionFromBcrDistance(distance),
      invalidateColumnResizeHandle: () => table._invalidateColumnResizeHandle(),
      isCellSelected: cell => table._cellSelection?.isCellSelected(cell) ?? false,
      markRowBarForCheck: () => table.rowBarComponent?.changeDetectionRef.markForCheck(),
    });
  }
  private readonly _columnMetricCells = viewChildren<ElementRef<HTMLTableCellElement>>('columnMetric')
  private readonly _syncColumnMetricsEffect = effect(() => {
    this._columnMetricCells()
    if (this.tableBody) {
      untracked(() => this._syncColumnWidthObserver())
    }
  })

  get isAutoColumnWidth(): boolean {
    return this.props.columnSizing === 'auto'
  }

  /** 仅视图使用。自动尺寸不写入 Yjs，也不进入撤销历史。 */
  protected get layoutColumnWidths(): number[] {
    return this.columnSizing.layoutColumnWidths;
  }

  protected get autoColumnPercents(): readonly number[] {
    return this.columnSizing.autoColumnPercents;
  }

  setAutoColumnWidths(enabled: boolean): void {
    return this.columnSizing.setAutoColumnWidths(enabled);
  }

  private _readLayoutColumnWidths(): number[] {
    return this.columnSizing.readLayoutColumnWidths();
  }

  private _syncColumnWidthObserver(): void {
    return this.columnSizing.syncObservation();
  }
  protected hoveringCell: TableCellBlockComponent | null = null
  protected resizingCol$ = new BehaviorSubject(false)

  protected _startSelectingCell: TableCellBlockComponent | null = null
  protected _lastSelectingCell: TableCellBlockComponent | null = null

  private tableBody!: HTMLElement

  private readonly _tableScrollableQuery = viewChild<unknown, ElementRef<HTMLElement>>('tableScrollable', { read: ElementRef })
  get tableScrollable(): ElementRef<HTMLElement> { return this._tableScrollableQuery?.()! }
  private readonly _tableWrapperQuery = viewChild<unknown, ElementRef<HTMLElement>>('tableWrapper', { read: ElementRef })
  get tableWrapper(): ElementRef<HTMLElement> { return this._tableWrapperQuery?.()! }
  private readonly _colResizeBarQuery = viewChild<unknown, ElementRef<HTMLElement>>('colResizeBar', { read: ElementRef })
  get colResizeBar(): ElementRef<HTMLElement> { return this._colResizeBarQuery?.()! }
  colBarComponent?: TableColBarComponent
  rowBarComponent?: TableRowBarComponent


  protected _activeColRange: [number, number] = [-1, -1]
  protected _activeRowRange: [number, number] = [-1, -1]
  protected _hoveredColHandle: number | null = null
  protected _hoveredRowHandle: number | null = null
  protected _visibleColHandle: number | null = null
  protected _visibleRowHandle: number | null = null
  protected _tableMenu = {
    visible: false,
    left: -9999,
    top: -9999,
    width: 0,
    height: 0,
    rowIndex: 0,
    rowCount: 1,
    colIndex: 0,
    colCount: 1,
    selectionKind: 'cell' as 'cell' | 'cells' | 'row' | 'col',
  }

  protected _rowReorder: {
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
  } | null = null

  protected _colReorder: {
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
  } | null = null

  private resizeObserver = new ResizeObserver(() => {
    this._invalidateColumnResizeHandle()
    this._scheduleEdgeControls()
  })
  private mutationObserver = new MutationObserver(() => {
    if (this._columnSizing?.resizeHandleAnchor?.boundaryCell.isConnected === false) this._invalidateColumnResizeHandle()
    this._scheduleEdgeControls()
  })

  /** 保留原字段形式供模板/子类使用；分页控制器通过适配器管理同一份页缝记录。 */
  protected _pageBreakGaps: Record<string, number> = {}
  private _releaseTablePaginationAccess = registerTablePaginationAccess(this, {
    measure: options => this._getPaginationGeometry(options),
    apply: breaks => this._applyPaginationBreaks(breaks),
    clear: () => this._applyPaginationBreaks([]),
  })


  /**
   * 全屏视图状态控制器。负责本地 CSS class / body 锁滚动 / Esc 退出 / IME 守卫 / 全局单例。
   * 状态不写入 Yjs，不进 Undo 历史。
   */
  private fullscreenController!: TableFullscreenController | HostedTableExpansionController
  private readonly expansionHost = inject(BLOCK_EXPANSION_HOST, {optional: true})
  private releaseFullscreenViewLease: () => void = () => undefined

  /** ChangeDetectorRef 用于全屏 toolbar 上 zoom 百分比 / disabled 状态的更新。 */
  private readonly cdrLocal = inject(ChangeDetectorRef)

  private _selectionSyncQueued = false

  override ngAfterViewInit() {
    super.ngAfterViewInit();
    this.fullscreenController = this.expansionHost
      ? new HostedTableExpansionController(this.hostElement, this.expansionHost.createController(this.hostElement, this.doc))
      : new TableFullscreenController(
      this.hostElement,
      () => this.doc.scrollContainer,
      () => this.doc.viewScale?.value ?? 1,
    )
    // 切换时释放旧工具层；展开态使用顶部工具栏，普通态按模型选区重建浮层。
    this.fullscreenController.state$
      .pipe(takeUntil(this.onDestroy$))
      .subscribe(isFullscreen => {
        this.releaseFullscreenViewLease()
        this.releaseFullscreenViewLease = isFullscreen
          ? this.doc.virtualization.acquireBlockViewLease([this.id])
          : () => undefined
        this._setPaginationProjectionSuspended(isFullscreen)
        // state$ 在 controller 完成 class/zoom 切换后发出。退出时立即放开快照，
        // 后续 ResizeObserver 只需提交一次真实普通流几何。
        if (!isFullscreen) this._pagination?.releaseNormalFlowGeometry()
        // 宿主可能使用原生顶层投影，旧 CDK 层需重建才能由宿主同步提升。
        this._disposeEdges()
        const selection = this.doc.selection.value
        if (isFullscreen && selection) {
          const owned = (id: string | null): boolean => {
            for (; id; id = this.doc.model.getParentId(id)) if (id === this.id) return true
            return false
          }
          if (!owned(selection.firstBlockId) || !owned(selection.lastBlockId)) this.doc.selection.blur()
        }
        this.cdrLocal.markForCheck()
        Promise.resolve().then(() => this.refreshTableMenuFromSelection())
      })
    // 缩放变化时直接写 CSS zoom（OnPush 下绕过 CD），并触发模板 CD（百分比刷新）
    this.fullscreenController.zoom$
      .pipe(takeUntil(this.onDestroy$))
      .subscribe(z => {
        if (this._columnSizing?.isResizing) this._finishColumnResize(false)
        if (this.tableWrapper?.nativeElement) {
          this.tableWrapper.nativeElement.style.zoom = String(z)
        }
        this._invalidateColumnResizeHandle()
        this._scheduleEdgeControls()
        this.cdrLocal.markForCheck()
      })
    // 全屏期间 viewport 尺寸变化也需要重新对齐
    fromEvent(window, 'resize')
      .pipe(takeUntil(this.onDestroy$))
      .subscribe(() => {
        if (this.fullscreenController.isFullscreen) {
          this._edgeUi?.updateToolbarPosition()
        }
      })
    this.tableBody = this.tableScrollable.nativeElement.querySelector('tbody')!
    this.resizeObserver.observe(this.tableBody, {box: 'border-box'})
    this.mutationObserver.observe(this.tableBody, { childList: true, subtree: true })
    this.onDetach$.pipe(takeUntil(this.onDestroy$))
      .subscribe(() => this._columnSizing?.disconnectObservation())
    this.onReattach$.pipe(takeUntil(this.onDestroy$))
      .subscribe(() => this._syncColumnWidthObserver())
    this._syncColumnWidthObserver()
    fromEvent(this.hostElement, 'mouseenter').pipe(takeUntil(this.onDestroy$)).subscribe(() => {
      this.edgeUi.tableHovered = true; this.keepEdgeHover(); this._scheduleEdgeControls()
    })
    fromEvent<MouseEvent>(this.hostElement, 'mouseleave').pipe(takeUntil(this.onDestroy$)).subscribe(event => {
      if ((event.relatedTarget as Element | null)?.closest?.('bc-table-edge-controls,table-structure-toolbar')) return
      this.releaseEdgeHover()
    })
    this.doc.viewScale.change$.pipe(skip(1), takeUntil(this.onDestroy$)).subscribe(() => this._scheduleEdgeControls())
    this.onDetach$.pipe(takeUntil(this.onDestroy$)).subscribe(() => this._disposeEdges())
    nextTick().then(() => {
      this.rowBarComponent?.changeDetectionRef.markForCheck()
    })

    // Attach native DOM listeners directly to the table host so routing
    // cannot swallow the events. Capture-phase mousedown guarantees we arm
    // selection state before any other handler runs.
    //
    // The idle mousemove stream runs OUTSIDE Angular's zone. `mouseover` is not
    // reliable after pagination projection/reparenting: the pointer can already
    // be over the same hit target when the table view is rebuilt, so no new
    // enter/over event is emitted and the template-owned resize handle remains
    // orphaned on the table host. Mouse movement repairs that ownership. The
    // fast path below performs only closest()/identity checks and no layout read.
    fromEvent<MouseEvent>(this.hostElement, 'mousedown', { capture: true })
      .pipe(takeUntil(this.onDestroy$))
      .subscribe(e => this._handleNativeMouseDown(e))
    fromEvent<MouseEvent>(this.hostElement, 'mousemove')
      .pipe(takeUntil(this.onDestroy$))
      .subscribe(e => this._handleIdleCellMouseMove(e))
    // Safari 不会为原生 scrollbar 上的点击发 mousedown，因此用排除法：
    // 记录最近一次 wheel 时间戳，scroll 触发时若没有近期 wheel，就视为非滚轮源（滚动条拖拽 / 键盘 / 触摸）。
    fromEvent<WheelEvent>(this.tableScrollable.nativeElement, 'wheel', { passive: true, capture: true })
      .pipe(takeUntil(this.onDestroy$))
      .subscribe(() => {
        this._lastWheelTime = performance.now()
      })
    this.doc.selection.selectionChange$
      .pipe(takeUntil(this.onDestroy$))
      .subscribe(selection => {
        this._syncTableFocusUi(selection)
      })

    // 表格结构或合并属性变化时，模型选区的 cellId 可能保持不变但坐标/跨度已变化，
    // 甚至所选单元格已被删或子块被迁移。按当前表做 O(affected) 过滤后微任务重投影。
    const belongsToThisTable = (blockId: string): boolean => {
      if (blockId === this.id) return true
      const parentId = this.doc.model?.getParentId?.(blockId)
      if (!parentId) return false
      if (parentId === this.id) return true
      return this.doc.model?.getParentId?.(parentId) === this.id
    }
    this.doc.model?.structureChange$?.pipe(takeUntil(this.onDestroy$)).subscribe(change => {
      if (change.affectedParentIds.some(belongsToThisTable)) {
        this._scheduleTableSelectionSync()
      }
    })
    this.doc.model?.contentChange$?.pipe(takeUntil(this.onDestroy$)).subscribe(change => {
      if (!change.kinds.includes('props')) return
      if (change.blockIds.some(belongsToThisTable)) {
        this._scheduleTableSelectionSync()
      }
    })

    let toolbarPolicy = this.doc.interaction?.policy.plugins[TABLE_TOOLBAR_INTERACTION.namespace]
    this.doc.interaction?.policyChanges$.pipe(takeUntil(this.onDestroy$)).subscribe(({policy}) => {
      const next = policy.plugins[TABLE_TOOLBAR_INTERACTION.namespace]
      if (next?.['enabled'] === toolbarPolicy?.['enabled'] && next?.['textFocus'] === toolbarPolicy?.['textFocus']) return
      toolbarPolicy = next
      this._hideTableMenu()
      this.refreshTableMenuFromSelection()
    })
    this.doc.readonlyManager.stateChange$.pipe(takeUntil(this.onDestroy$)).subscribe(() => {
      this.cdrLocal.markForCheck()
      this._scheduleEdgeControls()
      if (this._tableMenu.visible && !this._isGone() && this.isReadonly) this._hideTableMenu()
    })

    // 在表格内进行文本编辑（普通打字 / IME 提交）时折叠行/列多选高亮。
    // Model-owned table-cell 选区切换到文本光标时会由 _syncTableFocusUi 同步清理；
    // 这里保留为本地文本更新的兜底路径，覆盖旧的显式行/列选择和异步渲染交错。
    this.doc.crud.onTextUpdate$
      .pipe(takeUntil(this.onDestroy$))
      .subscribe(e => {
        if (!e.local || this._startSelectingCell) return
        const hasRectSelection = !!this.cellSelection.activeCellsRange
          || this.cellSelection.selectedCount > 0
          || this._activeColRange[0] > -1
          || this._activeRowRange[0] > -1
        if (!hasRectSelection) return
        const editedInThisTable = e.transactions.some(t =>
          this.hostElement.contains(t.block.hostElement))
        if (!editedInThisTable) return
        this.cellSelection.activeCellsRange = null
        this._clearSelected()
        this._clearActiveRanges()
        this.changeDetectorRef.markForCheck()
      })

    // 协同兜底：远端结构事务后校验矩形不变量与 colWidths 对齐。
    // 仅远端事务触发 + O(rows) 预检，本地编辑路径零开销，见 table-normalize.ts
    attachTableNormalizer(this)
  }

  override ngOnDestroy() {
    this._selectionSyncQueued = false
    this._columnSizing?.cancelPendingFit()
    this._edgeUi?.cancelPendingAction()
    this._disposeEdges()
    this._columnSizing?.disconnectObservation()
    super.ngOnDestroy();
    this._finishColumnResize(false)
    this._cellSelection?.cancelPendingDragSelection();
    this._cellSelection?.releaseGestureOrigins()
    this._releaseTablePaginationAccess()
    this._releaseTablePaginationAccess = () => undefined
    this._pagination?.destroy()
    this.mutationObserver.disconnect()
    this.resizeObserver.disconnect()
    this.fullscreenController?.destroy()
    this.releaseFullscreenViewLease()
    this.releaseFullscreenViewLease = () => undefined
    // 软隐策略下 _hideTableMenu 不再销毁 CDK overlay；组件销毁时必须显式清理，
    // 否则 overlay 仍挂在 body 下监听 scroll/resize，存在内存泄漏。
    this._disposeToolbar()
  }

  /** 当前是否处于全屏视图。模板用。 */
  get isFullscreen(): boolean {
    return this.fullscreenController?.isFullscreen ?? false
  }

  /** 使用与 Mermaid 相同的宿主展开/收起名称；未配置时保留全屏名称。 */
  get expansionLabel(): string {
    return this.isFullscreen
      ? this.expansionHost?.collapseLabel ?? '退出全屏'
      : this.expansionHost?.expandLabel ?? '全屏'
  }

  protected override beforeDetach(): void {
    if (this.expansionHost) this.fullscreenController?.set(false)
  }

  protected get showExpandedToolbar(): boolean {
    return this.isFullscreen && this._tableMenu.visible && this._canShowTableToolbar(this._tableMenu.selectionKind)
  }

  /** 全屏状态可观察流（外部 / 工具栏订阅）。 */
  get isFullscreen$() {
    return this.fullscreenController?.state$
  }

  /** 切换全屏视图。 */
  toggleFullscreen(): void {
    if (!this.isFullscreen) this._captureNormalFlowPaginationGeometry()
    this.fullscreenController?.toggle()
  }

  /** 显式设置全屏视图状态。 */
  setFullscreen(value: boolean): void {
    if (value && !this.isFullscreen) this._captureNormalFlowPaginationGeometry()
    this.fullscreenController?.set(value)
  }

  /** 全屏视图当前缩放比例（1 = 100%）。普通态恒为 1。 */
  get fullscreenZoom(): number {
    return this.fullscreenController?.zoom$.value ?? 1
  }

  /** 显式设置全屏缩放（会按 [0.5, 3] clamp，普通态调用是 no-op 直到下次进入全屏前被重置）。 */
  setFullscreenZoom(value: number): void {
    this.fullscreenController?.setZoom(value)
  }

  /** 全屏放大一步。 */
  fullscreenZoomIn(): void {
    this.fullscreenController?.zoomIn()
  }

  /** 全屏缩小一步。 */
  fullscreenZoomOut(): void {
    this.fullscreenController?.zoomOut()
  }

  /** 全屏缩放重置到 100%。 */
  resetFullscreenZoom(): void {
    this.fullscreenController?.resetZoom()
  }

  /** 模板用：当前缩放百分比（已 round）。 */
  get zoomPercent(): number {
    return Math.round(this.fullscreenZoom * 100)
  }

  /** 模板用：是否还能继续放大（用于 button[disabled]）。 */
  get canZoomIn(): boolean {
    return this.fullscreenZoom < TableFullscreenController.ZOOM_MAX - 0.001
  }

  /** 模板用：是否还能继续缩小。 */
  get canZoomOut(): boolean {
    return this.fullscreenZoom > TableFullscreenController.ZOOM_MIN + 0.001
  }

  /**
   * 适合宽度：一键让表格视觉宽度填满 viewport（扣除全屏 padding）。
   *
   * 手动模式用模型列宽，自动模式用 ResizeObserver 的布局像素；
   * 不直接累加经过缩放的 BCR，避免重复“适合”时倍率累积。
   * 边框引起的几像素误差忽略不计。
   */
  fullscreenFitToWidth(): void {
    if (!this.isFullscreen) return
    const colWidths = this.layoutColumnWidths
    if (!colWidths || colWidths.length === 0) return
    const tableWidth = colWidths.reduce((sum, w) => sum + w, 0)
    if (tableWidth <= 0) return
    const scroller = this.tableScrollable.nativeElement
    const style = getComputedStyle(scroller)
    const availableWidth = scroller.clientWidth - (parseFloat(style.paddingLeft) || 0) - (parseFloat(style.paddingRight) || 0)
    if (availableWidth <= 0) return
    this.setFullscreenZoom(availableWidth / tableWidth)
  }

  get colLength() {
    try {
      const yTable = this.doc?.crud?.getYBlock?.(this.id);
      if (yTable instanceof Y.Map) {
        const yRows = yTable.get('children');
        if (yRows instanceof Y.Array && yRows.length > 0) {
          const firstRowId = yRows.get(0) as string | undefined;
          const yFirstRow = firstRowId ? this.doc.crud.getYBlock(firstRowId) : undefined;
          const yCells = yFirstRow instanceof Y.Map ? yFirstRow.get('children') : undefined;
          if (yCells instanceof Y.Array) return yCells.length;
        }
      }
    } catch {
      // Fallback below for partial/mocked table instances.
    }
    try {
      const firstRowId = this.doc?.model?.getChildrenIds?.(this.id)?.[0];
      if (firstRowId) {
        return this.doc.model.getChildrenIds(firstRowId).length;
      }
    } catch {
      // Fallback below.
    }
    try {
      if (this.yBlock) {
        const firstRow = this.firstChildren;
        if (firstRow) return firstRow.childrenLength;
      }
    } catch {
      // Fallback to persisted colWidths.
    }
    return this.props?.colWidths?.length ?? 0;
  }

  get rowLength() {
    return this.childrenLength
  }

  getCellByCoordinate(rowIdx: number, colIdx: number) {
    return this.getChildrenByIndex(rowIdx).getChildrenByIndex(colIdx) as TableCellBlockComponent
  }

  addColumn(index: number) {
    addTableCol.call(this, index)
  }

  addRow(index: number) {
    addTableRow.call(this, index)
  }

  deleteColumns(index: number, count: number = 1) {
    this._activeColRange = [-1, -1]
    deleteTableCols.call(this, index, count)
  }

  deleteRows(index: number, count = 1) {
    this._activeRowRange = [-1, -1]
    deleteTableRows.call(this, index, count)
  }

  private _resolveMenuRowSpan() {
    return this.edgeUi.resolveMenuRowSpan();
  }

  private _resolveMenuColSpan() {
    return this.edgeUi.resolveMenuColSpan();
  }

  private _abortMenuAction(kind: 'row' | 'col') {
    return this.edgeUi.abortMenuAction(kind);
  }

  menuAddRowAbove() {
    const span = this._resolveMenuRowSpan()
    if (!span) return this._abortMenuAction('row')
    this.addRow(span.index)
  }

  menuAddRowBelow() {
    const span = this._resolveMenuRowSpan()
    if (!span) return this._abortMenuAction('row')
    this.addRow(span.index + span.count)
  }

  /** @returns 实际执行删除的起始行索引；锚点失效返回 null（未执行任何删除） */
  menuDeleteRows(): number | null {
    const span = this._resolveMenuRowSpan()
    if (!span) {
      this._abortMenuAction('row')
      return null
    }
    this.deleteRows(span.index, span.count)
    return span.index
  }

  menuAddColumnLeft() {
    const span = this._resolveMenuColSpan()
    if (!span) return this._abortMenuAction('col')
    this.addColumn(span.index)
  }

  menuAddColumnRight() {
    const span = this._resolveMenuColSpan()
    if (!span) return this._abortMenuAction('col')
    this.addColumn(span.index + span.count)
  }

  /** @returns 实际执行删除的起始列索引；锚点失效返回 null（未执行任何删除） */
  menuDeleteColumns(): number | null {
    const span = this._resolveMenuColSpan()
    if (!span) {
      this._abortMenuAction('col')
      return null
    }
    this.deleteColumns(span.index, span.count)
    return span.index
  }

  /** 按菜单稳定列锚点调整所选列。 */
  menuFitColumnWidths(): Promise<boolean> {
    const span = this._resolveMenuColSpan()
    if (!span) {
      this._abortMenuAction('col')
      return Promise.resolve(false)
    }
    return this.fitColumnWidths(span.index, span.count)
  }

  /** 一次性按内容调整列宽；省略范围时处理整表，成功写入返回 true。 */
  fitColumnWidths(start = 0, count = this.colLength): Promise<boolean> {
    return this._measureAndFitColumnWidths(start, count)
  }

  /** 在正文宽度预算内优化整表换行；不改变双击最适列宽的含义。 */
  optimizeColumnWidths(): Promise<boolean> {
    return this._measureAndFitColumnWidths(0, this.colLength, true)
  }

  private _measureAndFitColumnWidths(start: number, count: number, optimize = false): Promise<boolean> {
    return this.columnSizing.measureAndFitColumnWidths(start, count, optimize);
  }

  setEqualColumnWidths(minWidth = 50) {
    return this.columnSizing.setEqualColumnWidths(minWidth);
  }

  toggleHeaderRow() {
    this.updateProps({
      rowHead: !this.props.rowHead
    })
  }

  toggleHeaderColumn() {
    this.updateProps({
      colHead: !this.props.colHead
    })
  }

  private _closestCellElement(event: Event): HTMLTableCellElement | undefined {
    const target = event.target
    if (!(target instanceof Node)) return undefined
    const ele = target instanceof HTMLElement ? target : target.parentElement
    if (!ele) return undefined
    return ele.closest<HTMLTableCellElement>('td') ?? undefined
  }

  private _closetCell(event: Event) {
    const closestCell = this._closestCellElement(event)
    return this._modelCellIdFromElement(closestCell)
  }

  /**
   * 分页续段使用 master cell ID；普通单元格使用自己的 block ID。
   * 这里只解析 DOM 投影身份，不要求对应组件仍挂载。
   */
  private _modelCellIdFromElement(cell: Element | null | undefined): string | undefined {
    return cell?.getAttribute(PG_CONTINUATION_MASTER_ATTR)
      ?? cell?.getAttribute('data-block-id')
      ?? undefined
  }

  // Armed at capture-phase native mousedown on the table host. Native
  // listeners (not the framework dispatcher) so routing can't swallow events.
  private _handleNativeMouseDown(evt: MouseEvent) {
    // Only react to primary (left) button. On Mac WebView / Safari the
    // trackpad's two-finger tap and force-touch can dispatch button=2
    // mousedown during an active left-button drag; on Chrome a stray
    // right-click can do the same. Letting those into `_clearSelectionUiState`
    // would null `_startSelectingCell` while the visual lockdown class stays
    // on the table host — locking the entire table as read-only.
    if (evt.button !== 0) return

    // Resize owns the gesture at the table's capture boundary. This check must
    // run before pagination masks and rectangle-selection arming: the handle is
    // rendered inside a cell and can overlap a cell-flow mask, while its target
    // phase is too late to stop root/table capture listeners that already ran.
    const resizeAnchor = this._resolveColumnResizePointerAnchor(evt)
    if (resizeAnchor) {
      if (evt.detail === 2) {
        evt.preventDefault()
        evt.stopImmediatePropagation()
        this._finishColumnResize(false)
        const index = this._resolveColumnResizeIndex(resizeAnchor.cellId)
        if (index !== null) {
          const [from, to] = this._activeColRange
          const inSelection = index >= from && index <= to && from >= 0
          void this.fitColumnWidths(inSelection ? from : index, inSelection ? to - from + 1 : 1)
        }
        return
      }
      this.onColResizerMousedown(evt, resizeAnchor)
      evt.stopImmediatePropagation()
      return
    }

    if (this._isInsideCellFlowMask(evt.clientX, evt.clientY)) {
      evt.preventDefault()
      evt.stopImmediatePropagation()
      return
    }
    const hitCell = this._closestCellElement(evt)
    const continuationMasterId = hitCell?.getAttribute(PG_CONTINUATION_MASTER_ATTR)
    const id = continuationMasterId ?? hitCell?.getAttribute('data-block-id')
    if (!id) return
    const cell = this.doc.getBlockById(id) as TableCellBlockComponent
    if (!cell) return

    // Shift-click extends an existing cell rectangle; ordinary text Shift-click
    // remains native text selection until the user has made a cell selection.
    const anchor = this.doc.selection?.value?.anchor
    if (evt.shiftKey && anchor?.type === 'table-cell') {
      const start = this._getLiveBlockById<TableCellBlockComponent>(anchor.blockId)
      if (start && this._getCellCoordinate(start)) {
        evt.preventDefault(); evt.stopImmediatePropagation()
        this.doc.selection.setTableCellSelection(this, start, cell)
        return
      }
    }

    this.cellSelection.beginGesture(evt, cell, continuationMasterId);
  }

  private _handleIdleCellMouseMove(evt: MouseEvent): void {
    if ((!this.edgeUi.menuOpen || this._tableMenu.selectionKind === 'cells') && !this._startSelectingCell && (evt.buttons & 1) === 0) {
      const element = this._closestCellElement(evt)
      if (element) this.keepEdgeHover()
      if (element && (element !== this.edgeUi.hoverElement || !this.edgeUi.hoverVisible)) {
        this.edgeUi.hoverElement = element; this.edgeUi.hoverVisible = true; this._scheduleEdgeControls()
      }
    }
    // Active primary-button gestures have their own document-level move path:
    // resize updates the guide, rectangle selection updates its model head.
    if ((evt.buttons & 1) === 1 || this.resizingCol$.value) return
    const hitCellElement = this._closestCellElement(evt)
    const id = this._modelCellIdFromElement(hitCellElement)
    const barCellElement = this._columnSizing?.resizeHandleAnchor?.boundaryCell
    if (id && hitCellElement && this.hoveringCell?.id === id
      && barCellElement === hitCellElement) {
      return
    }
    this._handleNativeMouseOver(evt)
  }

  private _handleNativeMouseOver(evt: MouseEvent) {
    if (this._isInsideCellFlowMask(evt.clientX, evt.clientY)) return
    // 列宽拖拽期间命中目标固定在手势起点；mousemove 只移动预览线。
    // 不更新 hoveringCell，避免松手后 resize bar 的 DOM 归属与内部状态错位。
    if (this.resizingCol$.value) return
    const rawHitCellElement = this._closestCellElement(evt)
    const hitCellElement = rawHitCellElement
      ? this._resolveCellLeftOfBoundaryHit(evt, rawHitCellElement)
        ?? rawHitCellElement
      : undefined
    const id = this._modelCellIdFromElement(hitCellElement)
    if (!id || !hitCellElement) return
    const barCellElement = this._columnSizing?.resizeHandleAnchor?.boundaryCell

    // 同一个 model cell 可能有多个分页 DOM 投影（master + continuation）。
    // 只有模型身份和实际 DOM 归属都相同才短路；否则分页重绘把 bar 放回
    // table host 后，旧 hoveringCell 会让这里永远无法重新挂载手柄。
    if (this.hoveringCell?.id === id && barCellElement === hitCellElement) return

    // 模型目标变化（或同 ID 单元格经删除+撤回被重建）时再解析组件；
    // 同一存活模型 cell 的分页投影切换只需移动 bar，不重复执行 getBlockById。
    const hoveringStale = !!this.hoveringCell
      && (!this.hoveringCell.hostElement?.isConnected
        || (this.doc.vm?.get?.(id)?.instance && this.doc.vm.get(id)!.instance !== this.hoveringCell))
    if (this.hoveringCell?.id !== id || hoveringStale) {
      const hoveringCell = this.doc.getBlockById(id) as TableCellBlockComponent | null
      if (!hoveringCell) return
      this.hoveringCell = hoveringCell
    }

    // 列宽命中层独立于 td，保留同步定位以保证 WebKit 边界命中和分页投影重挂。
    if (!this.resizingCol$.value && !this._startSelectingCell) {
      this._positionColumnResizeHandle(id, hitCellElement)
    }

    // Promote pending on first different-cell crossing (belt + suspenders
    // alongside the document pointermove listener).
    if (!this._startSelectingCell && this.cellSelection.pendingStart && evt.buttons >= 1
      && id !== this.cellSelection.pendingStart.id) {
      this.cellSelection.startCellSelection(this.cellSelection.pendingStart)
    }

    if (!this._startSelectingCell || evt.buttons < 1) return
    if ((!this._lastSelectingCell && id === this._startSelectingCell.id)
      || id === this._lastSelectingCell?.id) return
    this.cellSelection.queueDragSelection(this.hoveringCell)
  }

  private _isInsideCellFlowMask(clientX: number, clientY: number): boolean {
    return this._pagination?.containsCellFlowMask(clientX, clientY) ?? false;
  }

  private onEndSelect = () => {
    return this.cellSelection.endSelect();
  }

  protected selectCell = (cell: TableCellBlockComponent) => {
    return this.cellSelection.projection.selectCell(cell);
  }

  protected _clearSelected() {
    return this.cellSelection.projection.clearSelected();
  }

  protected _setRectangleSelected() {
    return this.cellSelection.setRectangleSelected();
  }

  protected _getSelectedCellsCoordinates() {
    return this.cellSelection.getSelectedCellsCoordinates();
  }

  getCellsMatrixByCoordinates(start: number[], end: number[]) {
    return this.cellSelection.getCellsMatrixByCoordinates(start, end);
  }

  confirmSelection(start: number[], end: number[]): TableCellsSelection {
    return this.cellSelection.confirmSelection(start, end);
  }

  getSelectedCoordinates() {
    return this.cellSelection.getSelectedCoordinates();
  }

  getExplicitSelectedCoordinates(): TableCellsSelection | null {
    return this.cellSelection.getExplicitSelectedCoordinates();
  }

  onColHandleHovered(index: number | null) {
    return this.cellSelection.onColHandleHovered(index);
  }

  onRowHandleHovered(index: number | null) {
    return this.cellSelection.onRowHandleHovered(index);
  }

  private _getLiveBlockById<T extends BlockCraft.BlockComponent = BlockCraft.BlockComponent>(id: string): T | null {
    try {
      return (this.doc.getBlockById(id) as T | null) ?? null
    } catch {
      return null
    }
  }

  private _getTableModelGrid(): TableModelGrid | null {
    try {
      const grid = getTableModelProjection(this.doc, this.id).grid
      return grid.isStructurallyUsable ? grid : null
    } catch {
      return null
    }
  }

  private _resolveColumnResizeIndex(cellId: string): number | null {
    return this.columnSizing.resolveColumnResizeIndex(cellId);
  }

  private _isTableCellBlock(block: unknown): block is TableCellBlockComponent {
    return !!block
      && (block as BlockCraft.BlockComponent).flavour === 'table-cell'
      && typeof (block as TableCellBlockComponent).getIndexOfParent === 'function'
  }

  private _getCellCoordinate(cell: TableCellBlockComponent | null | undefined) {
    if (!this._isTableCellBlock(cell)) return null
    const coordinate = this._getTableModelGrid()?.getCellCoordinate(cell.id)
    if (coordinate) return {rowIdx: coordinate[0], colIdx: coordinate[1]}
    const rowIdx = this.childrenIds.indexOf(cell.parentId!)
    const colIdx = cell.getIndexOfParent()
    if (rowIdx < 0 || colIdx < 0) return null
    return { rowIdx, colIdx }
  }

  private _canShowTableToolbar(kind: 'cell' | 'cells' | 'row' | 'col' = 'cell'): boolean {
    return this.edgeUi.canShowToolbar(kind);
  }

  private _showTableMenu(options: {
    rowIndex: number,
    rowCount?: number,
    colIndex: number,
    colCount?: number,
    selectionKind?: 'cell' | 'cells' | 'row' | 'col',
  }) {
    return this.edgeUi.showMenu(options);
  }

  private _hideTableMenu() {
    return this.edgeUi.hideMenu();
  }

  private _clearActiveRanges() {
    return this.cellSelection.clearActiveRanges();
  }

  private _syncTableFocusUi(selection: BlockSelection | null) {
    if (this._isGone() || (this.doc.model?.exists && !this.doc.model.exists(this.id))) return
    return this.cellSelection.syncTableFocusUi(selection);
  }

  private _scheduleTableSelectionSync(): void {
    if (this._selectionSyncQueued || this._isGone()) return
    if (this.doc.crud?.undoManager?.undoRedoing$?.value) return
    this._selectionSyncQueued = true
    Promise.resolve().then(() => {
      this._selectionSyncQueued = false
      if (this._isGone() || this._startSelectingCell) return
      if (this.doc.crud?.undoManager?.undoRedoing$?.value) return
      this._reconcileSelectionAfterTableMutation()
    })
  }

  private _reconcileSelectionAfterTableMutation(): void {
    const selection = this.doc.selection.value
    if (!selection) {
      if (this.cellSelection.selectedCount > 0 || this.cellSelection.activeCellsRange
        || this._activeRowRange[0] > -1 || this._activeColRange[0] > -1
        || (this._tableMenu.visible && !this._resolveEdgeMenuSpan())) {
        this._syncTableFocusUi(null)
      }
      return
    }

    const intent = selection.getTableCellSelection()
    if (intent?.tableId === this.id) {
      this._syncTableFocusUi(selection)
      return
    }

    if (this._activeRowRange[0] > -1) {
      const rowSpan = this._resolveMenuRowSpan()
      if (rowSpan) {
        this._activeRowRange = [rowSpan.index, rowSpan.index + rowSpan.count - 1]
        this.cellSelection.reprojectActiveRowRange()
        this._scheduleEdgeControls()
      } else {
        this._clearActiveRanges()
        this._syncTableFocusUi(selection)
      }
      return
    }

    if (this._activeColRange[0] > -1) {
      const colSpan = this._resolveMenuColSpan()
      if (colSpan) {
        this._activeColRange = [colSpan.index, colSpan.index + colSpan.count - 1]
        this.cellSelection.reprojectActiveColRange()
        this._scheduleEdgeControls()
      } else {
        this._clearActiveRanges()
        this._syncTableFocusUi(selection)
      }
      return
    }

    const cell = this.cellSelection.resolveCellFromSelection(selection)
    if (!cell) return
    if (selection.anchor.type === 'text' && selection.head.type === 'text'
      && !this.doc.event?.status?.isComposing
      && this.doc.root?.hostElement?.contains(this.hostElement.ownerDocument.activeElement)) {
      const nativeSel = this.hostElement.ownerDocument.getSelection()
      const anchorEl = nativeSel?.rangeCount
        ? (nativeSel.getRangeAt(0).startContainer.nodeType === 1
          ? nativeSel.getRangeAt(0).startContainer as Element
          : nativeSel.getRangeAt(0).startContainer.parentElement)
        : null
      const domBlockId = anchorEl?.closest?.('[data-block-id]')?.getAttribute('data-block-id')
      if (domBlockId !== selection.anchor.blockId) {
        this.doc.selection.replay(selection.toJSON())
        return
      }
    }
    this._syncTableFocusUi(selection)
  }

  refreshTableMenuFromSelection() {
    if (this._isGone()) return
    this._syncTableFocusUi(this.doc.selection.value)
  }

  private _disposeToolbar() {
    return this.edgeUi.disposeToolbar();
  }

  private _scheduleEdgeControls() {
    return this.edgeUi.scheduleRefresh();
  }

  private _disposeEdges() {
    return this.edgeUi.disposeEdges();
  }

  private _refreshEdgeControls() {
    return this.edgeUi.refresh();
  }

  keepEdgeHover() {
    return this.edgeUi.keepEdgeHover();
  }

  releaseEdgeHover() {
    return this.edgeUi.releaseEdgeHover();
  }

  onEdgeRowSelected(range: [
    number,
    number
  ]) {
    return this.edgeUi.onEdgeRowSelected(range);
  }

  onEdgeColSelected(range: [
    number,
    number
  ]) {
    return this.edgeUi.onEdgeColSelected(range);
  }

  requestEdgeMenuFocus() {
    return this.edgeUi.requestEdgeMenuFocus();
  }

  closeEdgeToolbar() {
    return this.edgeUi.closeEdgeToolbar();
  }

  openEdgeCellMenu(event: MouseEvent) {
    return this.edgeUi.openEdgeCellMenu(event);
  }

  appendEdgeRow(event: MouseEvent) {
    event.preventDefault();
    event.stopPropagation();
    if (!this.isReadonly) {
      const um = this.doc.crud?.undoManager;
      um?.stopCapturing?.();
      this.addRow(this.rowLength);
      um?.stopCapturing?.();
    }
  }

  appendEdgeColumn(event: MouseEvent) {
    event.preventDefault();
    event.stopPropagation();
    if (!this.isReadonly) {
      const um = this.doc.crud?.undoManager;
      um?.stopCapturing?.();
      this.addColumn(this.colLength);
      um?.stopCapturing?.();
    }
  }

  private _resolveEdgeMenuSpan() {
    return this.edgeUi.resolveMenuSpan();
  }

  resolveEdgeMenuTarget() {
    return this.edgeUi.resolveEdgeMenuTarget();
  }

  finishEdgeCellAction() {
    return this.edgeUi.finishEdgeCellAction();
  }

  menuDuplicate(kind: 'row' | 'col') {
    const span = kind === 'row' ? this._resolveMenuRowSpan() : this._resolveMenuColSpan();
    if (this.isReadonly || !span)
      return;
    const anchor = this.edgeUi.menuAnchor;
    if (anchor) {
      const handled = kind === 'row'
        ? TableCommandService.duplicateRows(this.doc, this.id, anchor.rowIds)
        : TableCommandService.duplicateColumns(this.doc, this.id, anchor.colCellIds, anchor.colAnchorRowId);
      if (handled) {
        this._hideTableMenu();
        return;
      }
    }
    const closure = kind === 'row' ? this._computeRowClosure(span.index, span.count) : this._computeColClosure(span.index, span.count);
    this.doc.crud.transact(() => {
      if (kind === 'row') {
        const snapshots = this.getChildrenBlocks().slice(closure.start, closure.start + closure.count).map(row => row.toSnapshot());
        replaceSnapshotsIdDeeply(snapshots);
        this.doc.crud.insertBlockSnapshots(this.id, closure.start + closure.count, snapshots);
      }
      else {
        this.getChildrenBlocks().forEach(row => {
          const snapshots = row.getChildrenBlocks().slice(closure.start, closure.start + closure.count).map(cell => cell.toSnapshot());
          replaceSnapshotsIdDeeply(snapshots);
          this.doc.crud.insertBlockSnapshots(row.id, closure.start + closure.count, snapshots);
        });
        const widths = [...this.props.colWidths];
        widths.splice(closure.start + closure.count, 0, ...widths.slice(closure.start, closure.start + closure.count));
        this.updateProps({ colWidths: widths });
      }
    });
    this._hideTableMenu();
  }

  menuMove(kind: 'row' | 'col', direction: -1 | 1) {
    return this.reorder.menuMove(kind, direction);
  }

  onColBarSelected(range: [number, number]) {
    return this.cellSelection.onColBarSelected(range);
  }

  onRowBarSelected(range: [number, number]) {
    return this.cellSelection.onRowBarSelected(range);
  }

  /**
   * BCR-derived 距离换算到 inline style 时的除数。Chromium 通常是 zoom，
   * WKWebView 在部分版本里 BCR 不乘 zoom，但 absolute style 会乘 zoom，此时除数是 1。
   */
  private _zoomFactorForBcr(): number {
    return this.coordinateSpace.zoomFactorForBcr();
  }

  /**
   * BCR-derived 尺寸换算到 style.height / style.width 时的除数。
   * position 和 size 在 WebKit 上可能不对称，所以不能复用 position factor。
   */
  private _zoomFactorForBcrSize(): number {
    return this.coordinateSpace.zoomFactorForBcrSize();
  }

  private _actualCssZoom(): number {
    return this.coordinateSpace.actualCssZoom();
  }

  private _zoomFactorForBcrMeasure(): number {
    return this.coordinateSpace.zoomFactorForBcrMeasure();
  }

  private _zoomFactorForVisualPosition(): number {
    return this.coordinateSpace.zoomFactorForVisualPosition();
  }

  private _zoomFactorForVisualSize(): number {
    return this.coordinateSpace.zoomFactorForVisualSize();
  }

  private _stylePositionFromBcrDistance(distance: number): number {
    return this.coordinateSpace.stylePositionFromBcrDistance(distance);
  }

  private _stylePositionFromVisualDistance(distance: number): number {
    return this.coordinateSpace.stylePositionFromVisualDistance(distance);
  }

  private _styleSizeFromBcrDistance(distance: number): number {
    return this.coordinateSpace.styleSizeFromBcrDistance(distance);
  }

  private _styleSizeFromVisualDistance(distance: number): number {
    return this.coordinateSpace.styleSizeFromVisualDistance(distance);
  }

  private _visualDistanceFromBcr(distance: number): number {
    return this.coordinateSpace.visualDistanceFromBcr(distance);
  }

  private _layoutDistanceFromBcr(distance: number): number {
    return this.coordinateSpace.layoutDistanceFromBcr(distance);
  }

  onRowReorderStart(evt: RowReorderStartEvent) {
    return this.reorder.onRowReorderStart(evt);
  }

  onRowReorderMove(evt: RowReorderMoveEvent) {
    return this.reorder.onRowReorderMove(evt);
  }

  onRowReorderEnd(evt: RowReorderEndEvent) {
    return this.reorder.onRowReorderEnd(evt);
  }

  private _getRowElements(): HTMLElement[] {
    if (!this.tableBody) return []
    // 排除分页占位行——行 reorder / 选区 / 几何只认真实数据行。
    return Array.from(this.tableBody.querySelectorAll(':scope > tr:not(.bc-pagination-spacer):not(.bc-pagination-header-clone)')) as HTMLElement[]
  }

  // ───────── 分页协作 API（仅屏幕分页子系统调用；普通态 _pageBreakGaps 为空、零行为变化）─────────

  /**
   * 返回表格的「自然」几何（排除已施加的分页占位行高度），供分页引擎测量与定位行切点。
   * - `naturalHeight`：host border-box 高度减去所有占位行高度。
   * - `rows`：每行 host 相对 table host 顶的自然 top/bottom（已扣除其上方累计占位高度）。
   *
   * **测量反馈环防护**：占位行（spacer/clone）的影响由 accGap 扣掉，但**合并单元格跨页拆分**的视图覆盖
   * （`_splitMergedCellsAtBreaks` 把 master rowspan 缩小、un-hide 续段）会真实改变**行高分配**——被拆合并
   * 单元格的内容塞进首段、首段那几行被撑高，于是测到的行几何**依赖当前拆分结果** → 拆分→行高变→引擎选
   * 不同切点→重拆→…… 疯狂重算抖动（content 高过行 span 时尤甚）。因此当存在 active 拆分覆盖（`_splitCells`）
   * 时，先把分页视图态整体清掉、量「真·自然几何」（合并单元格完整、无占位行），量完**恢复原拆分态**
   * （pure，无净副作用，打印测量路径同样安全）——使引擎输入与当前拆分无关、稳定收敛。
   */
  getPaginationGeometry(): {
    naturalHeight: number
    headerHeight: number
    rows: Array<{ id: string; top: number; bottom: number; coveredFromAbove: boolean; coveredByContentMerge: boolean }>
  } {
    const geometry = this._getPaginationGeometry()
    return {
      naturalHeight: geometry.naturalHeight,
      headerHeight: geometry.headerHeight,
      rows: geometry.rows.map(row => ({
        ...row,
        coveredByContentMerge: row.coveredByContentMerge ?? false,
      })),
    }
  }

  private _getPaginationGeometry(
    options?: TablePaginationMeasureOptions,
  ): TablePaginationGeometry {
    return this.pagination.getGeometry(options);
  }

  private _captureNormalFlowPaginationGeometry(): void {
    return this.pagination.captureNormalFlowGeometry();
  }

  /**
   * 施加/更新/清除分页断点（视图层占位行 + 行栏对齐间隙）。幂等：与当前一致则不动 DOM。
   * 传 `[]` 清除全部。占位行无边框、无 data-block-id、不可编辑、不响应指针，纯撑高把后续行推到下一页。
   */
  applyPaginationBreaks(breaks: Array<{beforeRowId: string; gap: number}>): void {
    this._applyPaginationBreaks(breaks)
  }

  private _applyPaginationBreaks(breaks: TablePaginationBreak[]): void {
    return this.pagination.applyBreaks(breaks);
  }

  private _setPaginationProjectionSuspended(suspended: boolean): void {
    return this.pagination.setProjectionSuspended(suspended);
  }

  /** 清除分页视图与局部锁高，沿用原公共入口。 */
  clearPaginationBreaks(): void { this.pagination.clearBreaks(); }

  /**
   * Expand a row range to the smallest superset that no rowspan crosses.
   * Iterates until stable: if any cell inside the range has its merge source
   * above `start`, pull `start` down; if any source inside the range has
   * rowspan extending past `end`, push `end` down. Works for any count ≥ 1.
   */
  private _computeRowClosure(fromIndex: number, count: number): { start: number, count: number } {
    return this.reorder.computeRowClosure(fromIndex, count);
  }

  onColReorderStart(evt: ColReorderStartEvent) {
    return this.reorder.onColReorderStart(evt);
  }

  onColReorderMove(evt: ColReorderMoveEvent) {
    return this.reorder.onColReorderMove(evt);
  }

  onColReorderEnd(evt: ColReorderEndEvent) {
    return this.reorder.onColReorderEnd(evt);
  }

  /**
   * Column analog of `_computeRowClosure`. Expands range until no colspan
   * crosses the boundary. Iterates until stable.
   */
  private _computeColClosure(fromIndex: number, count: number): { start: number, count: number } {
    return this.reorder.computeColClosure(fromIndex, count);
  }

  onColResizerMousedown(
    evt: MouseEvent,
    resolvedAnchor = this._resolveColumnResizeAnchor(),
  ) {
    return this.columnSizing.onColResizerMousedown(evt, resolvedAnchor);
  }

  private _resolveColumnResizeAnchor(): {
    cellId: string
    boundaryCell: HTMLTableCellElement
  } | null {
    return this.columnSizing.resolveResizeAnchor();
  }

  private _positionColumnResizeHandle(
    cellId: string,
    boundaryCell: HTMLTableCellElement,
  ): void {
    return this.columnSizing.positionResizeHandle(cellId, boundaryCell);
  }

  private _invalidateColumnResizeHandle(): void {
    return this.columnSizing.invalidateResizeHandle();
  }

  private _resolveColumnResizePointerAnchor(evt: MouseEvent): {
    cellId: string
    boundaryCell: HTMLTableCellElement
  } | null {
    return this.columnSizing.resolvePointerAnchor(evt);
  }

  private _resolveCellLeftOfBoundaryHit(
    evt: MouseEvent,
    hitCell: HTMLTableCellElement,
  ): HTMLTableCellElement | null {
    return this.columnSizing.resolveCellLeftOfBoundaryHit(evt, hitCell);
  }

  private _finishColumnResize(commit: boolean): void {
    return this.columnSizing.finishResize(commit);
  }

  private _getTableHorizontalOverhead() {
    return this.columnSizing.getTableHorizontalOverhead();
  }

  private _getColumnFitBorderWidth(): number {
    return this.columnSizing.getColumnFitBorderWidth();
  }

  private _getParentContentWidth() {
    return this.columnSizing.getParentContentWidth();
  }

  private _normalizeHorizontalScroll(resetToStart = false) {
    return this.columnSizing.normalizeHorizontalScroll(resetToStart);
  }

  private _prevScrollLeft = 0
  private _isShiftScroll = false
  private _lastWheelTime = 0
  private _isNonWheelScroll = false

  onScrollEnd = debounce(() => {
    const scroller = this.tableScrollable.nativeElement
    if (this._isNonWheelScroll && !this._isShiftScroll && scroller.scrollLeft !== this._prevScrollLeft) {
      this.doc.messageService.info('按住 shift 键加滚轮可快速横向滚动')
      this._prevScrollLeft = scroller.scrollLeft
    }
    if (this._tableMenu.visible) {
      this.refreshTableMenuFromSelection()
    }
    this._isShiftScroll = false
    this._isNonWheelScroll = false
  }, 1000)

  onScroll = throttle((evt: Event) => {
    if (this._tableMenu.visible) {
      this.refreshTableMenuFromSelection()
    } else {
      this._edgeUi?.updateToolbarPosition()
    }
    if (this.doc.event.status.isShiftKeyPressing) {
      this._isShiftScroll = true
    }
    // wheel 事件先于 scroll 触发，间隔通常 < 50ms；放宽到 200ms 容忍调度抖动
    if (performance.now() - this._lastWheelTime > 200) {
      this._isNonWheelScroll = true
    }
    // Safari < 18.2 不支持原生 scrollend，统一由 debounce 兜底
    this.onScrollEnd()
  }, 50)
}
