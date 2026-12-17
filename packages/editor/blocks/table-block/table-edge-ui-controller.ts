import type { OverlayRef } from '@angular/cdk/overlay';
import type { ComponentRef } from '@angular/core';
import { outputToObservable } from '@angular/core/rxjs-interop';
import { fromEvent, merge, skip, Subject, takeUntil } from 'rxjs';
import { getPositionWithOffset } from '../../framework';
import { getElementVisualRect } from '../../framework/utils/visual-rect';
import { TABLE_TOOLBAR_INTERACTION } from './interaction-config';
import { TableCellBlockComponent } from './table-cell.block';
import type { TableEdgeUiContext } from './table-edge-ui-context';
import { TableEdgeControlsComponent, type TableEdgeView } from './widgets/table-edge-controls.component';
import { TableStructureToolbarComponent } from './widgets/table-structure-toolbar.component';

/** @internal 边缘抓手、结构菜单、ID 锚点与调度/清理的单一所有者。 */
export class TableEdgeUiController {
  constructor(private readonly context: TableEdgeUiContext) { }
  get toolbarInstance() { return this.toolbarRef?.instance; }
  updateToolbarPosition(): void { this.toolbarOvr?.updatePosition(); }
  cancelPendingAction(): void { clearTimeout(this._edgeActionTimer); }

  private toolbarOvr?: OverlayRef

  private toolbarRef?: ComponentRef<TableStructureToolbarComponent>

  private _closeToolbar$ = new Subject()

  private _edgeRef?: ComponentRef<TableEdgeControlsComponent>

  private _edgeOverlay?: OverlayRef

  private _closeEdges$ = new Subject<void>()

  private _edgeFrame: number | null = null

  private _edgeFocusedElement: HTMLElement | null = null

  hoverElement: HTMLElement | null = null

  private _edgeActionTimer?: ReturnType<typeof setTimeout>

  private _edgeLeaveTimer?: ReturnType<typeof setTimeout>

  hasFocus = false

  tableHovered = false

  hoverVisible = false

  menuOpen = false

  controllerMenuOpen = false

  private _disposingEdges = false

  private _edgeKeyboardOpen = false

  private _edgeMenuOriginRect: DOMRect | null = null

  /** 协同兜底：showMenu 时抓拍的锚点 ID。菜单动作执行瞬间据此重定位
     *  行/列 span（indexOf + 连续性校验），远端增删让快照索引漂移时仍命中正确
     *  目标，锚点失效则安全放弃——绝不按错位索引执行破坏性操作。
     *  与 _tableMenu 一样在 hide 时保留（keep-alive 内联工具栏），每次 show 重抓。 */
  private _tableMenuAnchor: { rowIds: string[], colCellIds: string[], colAnchorRowId?: string } | null = null

  // ── 结构工具栏菜单动作（协同安全入口）─────────────────────────
  // 工具栏持有的 rowIndex/colIndex 是菜单展示时的快照，远端增删行列后会漂移。
  // 这些入口在点击瞬间用 _tableMenuAnchor 重定位；「解析 → 执行」在同一同步
  // 调用栈内完成（远端更新只能以宏任务到达），无需再进事务内二次校验。

  get menuAnchor(): { readonly rowIds: readonly string[]; readonly colCellIds: readonly string[]; readonly colAnchorRowId?: string } | null {
    return this._tableMenuAnchor;
  }

  /** 用锚点重算 span；锚点被远端删除/打散返回 null */
  resolveAnchoredSpan(anchorIds: readonly string[], liveIds: readonly string[]): { index: number, count: number } | null {
    if (!anchorIds.length) return null
    const index = liveIds.indexOf(anchorIds[0])
    if (index < 0) return null
    for (let i = 1; i < anchorIds.length; i++) {
      if (liveIds[index + i] !== anchorIds[i]) return null
    }
    return { index, count: anchorIds.length }
  }

  resolveMenuRowSpan() {
    const anchor = this._tableMenuAnchor
    return anchor ? this.resolveAnchoredSpan(anchor.rowIds, this.context.childrenIds) : null
  }

  resolveMenuColSpan() {
    const anchor = this._tableMenuAnchor
    const rowId = anchor?.colAnchorRowId
    const cellIds = rowId
      ? (this.context.doc.model.exists(rowId) ? this.context.doc.model.getChildrenIds(rowId) : null)
      : this.context.firstRow?.childrenIds
    return anchor && cellIds ? this.resolveAnchoredSpan(anchor.colCellIds, cellIds) : null
  }

  abortMenuAction(kind: 'row' | 'col') {
    this.context.doc.logger.warn(`table menu: anchored ${kind} span no longer exists (remote change), action skipped`)
    this.hideMenu()
  }

  canShowToolbar(kind: 'cell' | 'cells' | 'row' | 'col' = 'cell'): boolean {
    const policy = this.context.doc.interaction?.policy.plugins[TABLE_TOOLBAR_INTERACTION.namespace]
    return !this.context.isReadonly && policy?.['enabled'] !== false && (kind !== 'cell' || policy?.['textFocus'] !== false)
  }

  showMenu(options: {
    rowIndex: number,
    rowCount?: number,
    colIndex: number,
    colCount?: number,
    selectionKind?: 'cell' | 'cells' | 'row' | 'col',
  }) {
    if (!this.isUiLive()) {
      this.disposeToolbar()
      return
    }
    if (!this.canShowToolbar(options.selectionKind)) {
      this.hideMenu()
      return
    }

    const rowCount = options.rowCount ?? 1
    const colCount = options.colCount ?? 1
    const selectionKind = options.selectionKind ?? 'cell'

    if (this.menuOpen && !this.context.isFullscreen && selectionKind !== 'cells'
      && this.context.menu.selectionKind === selectionKind
      && this.context.menu.rowIndex === options.rowIndex
      && this.context.menu.rowCount === rowCount
      && this.context.menu.colIndex === options.colIndex
      && this.context.menu.colCount === colCount
      && this.resolveMenuSpan()) {
      this.scheduleRefresh()
      return
    }
    const liveRowIds = this.context.childrenIds
    const liveFirstRowCellIds = this.context.firstRow?.childrenIds ?? []
    this._tableMenuAnchor = {
      colAnchorRowId: liveRowIds[0],
      rowIds: liveRowIds.slice(options.rowIndex, options.rowIndex + rowCount),
      colCellIds: liveFirstRowCellIds.slice(options.colIndex, options.colIndex + colCount),
    }
    this.context.menu = {
      ...this.context.menu, visible: true, rowIndex: options.rowIndex,
      rowCount, colIndex: options.colIndex, colCount,
      selectionKind
    }
    if (selectionKind === 'cells' && !this.context.isSelectingCell
      && (rowCount > 1 || colCount > 1)) this.menuOpen = true
    this.context.hostElement.classList.add('active')
    if (this.context.isFullscreen) this.context.markLocalForCheck()
    this.scheduleRefresh()
  }

  hideMenu() {
    this.menuOpen = false
    this._edgeKeyboardOpen = false
    this._edgeFocusedElement?.classList.remove('bc-table-cell-focused')
    this._edgeFocusedElement = null
    this.scheduleRefresh()
    // 工具层关闭不清除索引书签，后续操作仍从模型重新解析目标。
    this.disposeToolbar()
    this.context.menu = { ...this.context.menu, visible: false }
    if (this.context.isFullscreen) this.context.markLocalForCheck()
    this.context.hostElement.classList.remove('active')
    this.context.markForCheck()
  }

  disposeToolbar() {
    if (this.toolbarOvr) {
      this.toolbarOvr.dispose()
      this.toolbarOvr = undefined
      this.toolbarRef = undefined
      this._closeToolbar$.next(true)
    }
  }

  showMenuOverlay() {
    if (this.context.isFullscreen) { this.disposeToolbar(); return; }
    if (!this.isUiLive() || !this.menuOpen || !this.canShowToolbar(this.context.menu.selectionKind)
      || !this.context.menu.visible || !this._edgeMenuOriginRect) {
      this.disposeToolbar();
      return;
    }
    if (this.toolbarRef && this.toolbarOvr) {
      this.applyToolbarInputs(this.toolbarRef);
      this.toolbarRef.instance.syncCellState();
      this.toolbarOvr.updatePosition();
      this.toolbarRef.instance.refreshSubmenuPosition();
      return;
    }
    const close = () => { this.toolbarOvr = undefined; this.toolbarRef = undefined; this.menuOpen = false; this.scheduleRefresh(); };
    const { componentRef, overlayRef } = this.context.doc.overlayService.createConnectedOverlay<TableStructureToolbarComponent>({
      target: this.context.table, getOriginRect: () => this._edgeMenuOriginRect,
      component: TableStructureToolbarComponent, flexibleDimensions: false, fitToAvailableSpace: true,
      clampTo: (this.context.isFullscreen ? this.context.hostElement : this.context.doc.scrollContainer) ?? this.context.hostElement,
      // Open into the table first. Above/right-aligned menus can cover the
      // external block-controller when a tall row moves the origin down.
      positions: this.context.menu.selectionKind === 'cells'
        ? [getPositionWithOffset('top-left', 0, 7), getPositionWithOffset('bottom-left', 0, 7),
        getPositionWithOffset('right-top', 7, 0), getPositionWithOffset('left-top', 7, 0)]
        : this.context.menu.selectionKind === 'col'
          ? [getPositionWithOffset('bottom-left', 0, 7), getPositionWithOffset('top-left', 0, 7),
          getPositionWithOffset('right-top', 7, 0), getPositionWithOffset('left-top', 7, 0)]
          : [getPositionWithOffset('right-top', 7, 0), getPositionWithOffset('left-top', 7, 0),
          getPositionWithOffset('bottom-right', 0, 7), getPositionWithOffset('top-right', 0, 7)], backdrop: false,
    }, this._closeToolbar$, close);
    this.toolbarOvr = overlayRef;
    this.toolbarRef = componentRef;
    this.applyToolbarInputs(componentRef);
    componentRef.changeDetectorRef.detectChanges();
    if (this._edgeKeyboardOpen) {
      componentRef.location.nativeElement.querySelector('button:not(:disabled)')?.focus({ preventScroll: true });
      this._edgeKeyboardOpen = false;
    }
  }

  isUiLive(): boolean {
    return this.context.hostElement.isConnected && this.context.doc.model.exists(this.context.id);
  }

  scheduleRefresh() {
    if (!this.context.doc?.overlayService || this._edgeFrame != null || this.context.isGone())
      return;
    this._edgeFrame = requestAnimationFrame(() => { this._edgeFrame = null; this.context.refreshProjection(); });
  }

  disposeEdges() {
    this._disposingEdges = true;
    try {
      this.menuOpen = false;
      this.controllerMenuOpen = false;
      this.disposeToolbar();
      if (this.context.rowReordering)
        this.context.cancelRowReorder();
      if (this.context.colReordering)
        this.context.cancelColReorder();
      if (this._edgeFrame != null)
        cancelAnimationFrame(this._edgeFrame);
      this._edgeFrame = null;
      this.context.keepEdgeHover();
      this._closeEdges$.next();
      this._edgeOverlay?.dispose();
      this._edgeOverlay = undefined;
      this._edgeRef = undefined;
      this.context.rowBarComponent = undefined;
      this.context.colBarComponent = undefined;
    } finally {
      this._disposingEdges = false;
    }
  }

  ensureEdges() {
    if (this._edgeRef)
      return this._edgeRef;
    const { componentRef, overlayRef } = this.context.doc.overlayService.createGlobalOverlay<TableEdgeControlsComponent>({ component: TableEdgeControlsComponent, top: '0px', left: '0px', backdrop: false }, this._closeEdges$, () => { this._edgeRef = undefined; this._edgeOverlay = undefined; });
    this._edgeRef = componentRef;
    this._edgeOverlay = overlayRef;
    // Decoration belongs below ordinary CDK menus and tooltips. Establish the
    // stacking context on the wrapper so a grip's own z-index cannot escape it.
    overlayRef.hostElement.style.zIndex = '0';
    overlayRef.overlayElement.style.cssText += ';width:0;height:0;pointer-events:none;overflow:visible;';
    componentRef.setInput('table', this.context.table);
    componentRef.changeDetectorRef.detectChanges();
    this.context.rowBarComponent = componentRef.instance.rowBar;
    this.context.colBarComponent = componentRef.instance.colBar;
    if (componentRef.instance.controllerMenuOpenChange) {
      outputToObservable(componentRef.instance.controllerMenuOpenChange)
        .pipe(takeUntil(merge(this._closeEdges$, this.context.onDestroy$)))
        .subscribe(open => this.onControllerMenuOpenChange(open));
    }
    fromEvent(this.context.hostElement.ownerDocument, 'scroll', { capture: true })
      .pipe(takeUntil(merge(this._closeEdges$, this.context.onDestroy$))).subscribe(event => {
        const target = event.target;
        if (!(target instanceof Node) || !(target === this.context.hostElement.ownerDocument || target.contains(this.context.hostElement) || this.context.hostElement.contains(target)))
          return;
        this.hoverVisible = false;
        this.scheduleRefresh();
      });
    fromEvent(this.context.hostElement.ownerDocument.defaultView!, 'resize').pipe(takeUntil(merge(this._closeEdges$, this.context.onDestroy$))).subscribe(() => this.scheduleRefresh());
    this.context.doc.viewScale?.change$?.pipe(skip(1), takeUntil(merge(this._closeEdges$, this.context.onDestroy$))).subscribe(() => this.scheduleRefresh());
    fromEvent<MouseEvent>(this.context.hostElement.ownerDocument, 'mousedown', { capture: true }).pipe(takeUntil(merge(this._closeEdges$, this.context.onDestroy$))).subscribe(event => {
      const target = event.target as Element | null;
      if (!this.menuOpen || target?.closest?.('bc-table-edge-controls,table-structure-toolbar,table-structure-submenu,bc-color-picker,.cs-dropdown-menu,.cs-color-picker-panel'))
        return;
      this.menuOpen = false;
      this.disposeToolbar();
      this.scheduleRefresh();
    });
    fromEvent<KeyboardEvent>(this.context.hostElement.ownerDocument, 'keydown', { capture: true }).pipe(takeUntil(merge(this._closeEdges$, this.context.onDestroy$))).subscribe(event => {
      if (event.key === 'Escape' && this.menuOpen) {
        if (this.toolbarRef?.instance.closeSubmenuFromEscape()) { event.preventDefault(); event.stopPropagation(); return }
        event.preventDefault();
        event.stopPropagation();
        this.menuOpen = false;
        this.disposeToolbar();
        this.scheduleRefresh();
        this._edgeRef?.location.nativeElement.querySelector('.cell-dot')?.focus({ preventScroll: true });
      }
    });
    return componentRef;
  }

  edgeViewport(table: DOMRect) {
    const win = this.context.hostElement.ownerDocument.defaultView!;
    const editor = getElementVisualRect((this.context.isFullscreen ? this.context.hostElement : this.context.doc.scrollContainer) ?? this.context.hostElement);
    const scroll = getElementVisualRect(this.context.scroller);
    return {
      left: Math.max(8, editor.left), right: Math.min(win.innerWidth - 8, editor.right),
      top: Math.max(8, editor.top, this.context.isFullscreen ? scroll.top : editor.top), bottom: Math.min(win.innerHeight - 8, editor.bottom),
      tableLeft: Math.max(table.left, scroll.left, editor.left, 8), tableRight: Math.min(table.right, scroll.right, editor.right, win.innerWidth - 8)
    };
  }

  /** At most four model boundary cells; continuation DOM remains a view detail. */
  edgeCellRectangle(): {
    bounds: DOMRect;
    fragments: DOMRect[];
  } | null {
    if (!this.context.menu.visible)
      return null;
    const m = this.context.menu, grid = this.context.getModelGrid();
    const points = [[m.rowIndex, m.colIndex], [m.rowIndex, m.colIndex + m.colCount - 1],
    [m.rowIndex + m.rowCount - 1, m.colIndex], [m.rowIndex + m.rowCount - 1, m.colIndex + m.colCount - 1]];
    const rects: DOMRect[] = [], seen = new Set<string>();
    for (const [r, c] of points) {
      const id = grid?.getMasterCellIdAt(r, c) ?? this.context.getCellByCoordinate(r, c)?.id;
      if (!id || seen.has(id))
        continue;
      seen.add(id);
      const cell = this.context.getLiveBlockById<TableCellBlockComponent>(id);
      const element = cell?.hostElement;
      if (!element?.isConnected)
        continue;
      const rect = getElementVisualRect(element);
      if (rect.width > 0 && rect.height > 0)
        rects.push(rect);
      // Pagination owns a bounded set of split projections. Match their source
      // ID rather than scanning/mounting every table row to find continuations.
      for (const split of (cell ? this.context.getContinuations(cell) : null) ?? []) {
        const projection = split.hostElement;
        if (!projection.isConnected)
          continue;
        const fragment = getElementVisualRect(projection);
        if (fragment.width > 0 && fragment.height > 0)
          rects.push(fragment);
      }
    }
    if (!rects.length)
      return null;
    const left = Math.min(...rects.map(r => r.left)), right = Math.max(...rects.map(r => r.right));
    const top = Math.min(...rects.map(r => r.top)), bottom = Math.max(...rects.map(r => r.bottom));
    return { bounds: new DOMRect(left, top, right - left, bottom - top), fragments: rects };
  }

  emptyEdgeView(): TableEdgeView {
    return {
      row: null, col: null, cell: null, addRow: null, addCol: null, controller: null,
      rowIndex: null, colIndex: null, rowRange: this.context.activeRowRange,
      colRange: this.context.activeColRange, menuKind: this.menuOpen ? this.context.menu.selectionKind : null, menuOpen: this.menuOpen
    };
  }

  refresh() {
    if (!this.isUiLive() || this.context.doc.isReadonly) {
      this.disposeEdges();
      return;
    }
    const canEditCells = this.canShowToolbar('cells');
    if (!canEditCells && this.context.menu.visible) this.hideMenu();
    const hover = this.hoverElement?.isConnected ? this.hoverElement : null;
    if (!hover && !this.context.menu.visible && !this.hasFocus && !this.tableHovered && !this._edgeRef)
      return;
    if (this.context.menu.visible) {
      const target = this.resolveMenuSpan();
      if (!target) {
        this.hideMenu();
        return;
      }
      this.context.menu = {
        ...this.context.menu, rowIndex: target.start[0], colIndex: target.start[1],
        rowCount: target.end[0] - target.start[0] + 1, colCount: target.end[1] - target.start[1] + 1
      };
    }
    const focused = this.context.menu.visible && this.context.menu.selectionKind === 'cell'
      ? this.context.getCellByCoordinate(this.context.menu.rowIndex, this.context.menu.colIndex)?.hostElement ?? null : null;
    if (focused !== this._edgeFocusedElement) {
      this._edgeFocusedElement?.classList.remove('bc-table-cell-focused');
      this._edgeFocusedElement = focused;
      focused?.classList.add('bc-table-cell-focused');
    }
    const table = getElementVisualRect(this.context.scroller.querySelector('table')!);
    const v = this.edgeViewport(table);
    if (v.right <= v.left || v.bottom <= v.top) {
      this.menuOpen = false;
      this.disposeToolbar();
      if (this.context.menu.visible) {
        const ref = this.ensureEdges();
        ref.instance.update(this.emptyEdgeView());
        ref.changeDetectorRef.detectChanges();
      }
      else
        this.disposeEdges();
      return;
    }
    const view = this.emptyEdgeView();
    if (!this.context.isFullscreen && (this.tableHovered || this.hasFocus || this.menuOpen || this.isControllerMenuOpen)) {
      view.controller = { x: Math.max(v.left + 2, v.tableLeft - 42), y: Math.max(v.top + 2, table.top - 24) };
    }
    const wholeBlockSelected = this.context.hostElement.classList.contains('selected') && !this.context.doc.selection.value?.getTableCellSelection();
    const dragging = !!(!canEditCells || wholeBlockSelected || this.context.rowReordering || this.context.colReordering || this.context.isSelectingCell || this.context.resizingColumn);
    if (!dragging && hover && this.hoverVisible && (!this.menuOpen || this.context.menu.selectionKind === 'cells')) {
      const id = this.context.modelCellIdFromElement(hover), cell = id ? this.context.getLiveBlockById<TableCellBlockComponent>(id) : null;
      const physical = this.context.getModelGrid()?.getCellCoordinate(hover.getAttribute('data-block-id') ?? '');
      const coordinate = physical ? { rowIdx: physical[0], colIdx: physical[1] } : this.context.getCellCoordinate(cell);
      const rect = getElementVisualRect(hover);
      // A rowspan cell can extend beyond its owning <tr>. Anchor to the visible
      // cell fragment, while retaining the physical row index for row gestures.
      const rowElement = (hover as HTMLTableCellElement).rowSpan > 1 ? null : hover.closest('tr');
      const row = rowElement ? getElementVisualRect(rowElement) : rect;
      if (coordinate && row.bottom > v.top && row.top < v.bottom && rect.right > v.tableLeft && rect.left < v.tableRight) {
        view.rowIndex = coordinate.rowIdx;
        view.colIndex = coordinate.colIdx;
        view.row = { x: v.tableLeft + 1, y: (Math.max(row.top, v.top) + Math.min(row.bottom, v.bottom)) / 2 - 12 };
        if (table.top >= v.top && table.top < v.bottom)
          view.col = { x: Math.max(v.tableLeft, Math.min((Math.max(rect.left, v.tableLeft) + Math.min(rect.right, v.tableRight)) / 2 - 12, v.tableRight - 24)), y: table.top + 1 };
        if (coordinate.rowIdx + ((hover as HTMLTableCellElement).rowSpan || 1) >= this.context.rowLength && table.bottom + 24 < v.bottom)
          view.addRow = { x: (v.tableLeft + v.tableRight) / 2 - 16, y: table.bottom + 2 };
        if (coordinate.colIdx + ((hover as HTMLTableCellElement).colSpan || 1) >= this.context.colLength && table.right + 24 < v.right)
          view.addCol = { x: table.right + 2, y: Math.max(v.top + 2, Math.min((Math.max(row.top, v.top) + Math.min(row.bottom, v.bottom)) / 2 - 16, v.bottom - 34)) };
      }
    }
    const geometry = !dragging ? this.edgeCellRectangle() : null;
    const rect = geometry?.bounds ?? null;
    if (rect && rect.right <= v.tableRight + 1 && rect.right > v.tableLeft && rect.bottom > v.top && rect.top < v.bottom) {
      let y = (Math.max(rect.top, v.top) + Math.min(rect.bottom, v.bottom)) / 2;
      // Avoid anchoring the cell menu in a projected page gap.
      if (this.context.isInsideCellFlowMask(rect.right - 2, y)
        || (Object.keys(this.context.pageBreakGaps).length > 0 && !geometry?.fragments.some(r => y >= r.top && y <= r.bottom))) {
        const fragment = geometry?.fragments.find(r => Math.abs(r.right - rect.right) < 2
          && r.bottom > v.top && r.top < v.bottom
          && !this.context.isInsideCellFlowMask(r.right - 2, (Math.max(r.top, v.top) + Math.min(r.bottom, v.bottom)) / 2));
        if (fragment)
          y = (Math.max(fragment.top, v.top) + Math.min(fragment.bottom, v.bottom)) / 2;
      }
      if (!this.menuOpen || this.context.menu.selectionKind === 'cell' || this.context.menu.selectionKind === 'cells') {
        view.cell = { x: rect.right - 11, y: y - 11 };
        if (!this.menuOpen && this.context.menu.colIndex + this.context.menu.colCount === this.context.colLength && table.right + 29 < v.right)
          view.addCol = { x: table.right + 10, y: Math.max(v.top + 2, Math.min(y - 16, v.bottom - 34)) };
      }
    }
    if (this.menuOpen) {
      const kind = this.context.menu.selectionKind;
      let origin: DOMRect | null = view.cell ? new DOMRect(view.cell.x, view.cell.y, 22, 22) : null;
      if (kind === 'cells' && rect && rect.right > v.tableLeft && rect.left < v.tableRight && rect.bottom > v.top && rect.top < v.bottom) {
        origin = new DOMRect(Math.max(rect.left, v.tableLeft), Math.max(rect.top, v.top),
          Math.min(rect.right, v.tableRight) - Math.max(rect.left, v.tableLeft),
          Math.min(rect.bottom, v.bottom) - Math.max(rect.top, v.top));
        view.cell = null;
      }
      if (kind === 'row' && rect && rect.bottom > v.top && rect.top < v.bottom) {
        origin = new DOMRect(v.tableLeft + 1, (Math.max(rect.top, v.top) + Math.min(rect.bottom, v.bottom)) / 2 - 12, 8, 24);
        view.row = { x: origin.x, y: origin.y };
        view.rowIndex = this.context.menu.rowIndex;
      }
      if (kind === 'col' && rect && rect.right > v.tableLeft && rect.left < v.tableRight && table.top >= v.top && table.top < v.bottom) {
        origin = new DOMRect(Math.max(v.tableLeft, Math.min(rect.left + rect.width / 2 - 12, v.tableRight - 24)), table.top + 1, 24, 8);
        view.col = { x: origin.x, y: origin.y };
        view.colIndex = this.context.menu.colIndex;
      }
      if (!origin) {
        this.menuOpen = false;
        this.disposeToolbar();
        this.scheduleRefresh();
      }
      else {
        this._edgeMenuOriginRect = origin;
        this.showMenuOverlay();
      }
    } else if (this.toolbarOvr) {
      this.disposeToolbar();
    }
    if (!view.controller && !view.row && !view.col && !view.cell && !this.menuOpen && !dragging && !this.context.menu.visible) {
      this.disposeEdges();
      return;
    }
    const ref = this.ensureEdges();
    ref.instance.update(view);
    ref.changeDetectorRef.detectChanges();
  }

  private get isControllerMenuOpen(): boolean {
    return this.controllerMenuOpen || !!this._edgeRef?.instance?.isControllerMenuOpen;
  }

  onControllerMenuOpenChange(open: boolean): void {
    if (this._disposingEdges) return;
    this.controllerMenuOpen = open;
    if (open) {
      this.keepEdgeHover();
    } else {
      this.scheduleRefresh();
    }
  }

  keepEdgeHover() { clearTimeout(this._edgeLeaveTimer); this._edgeLeaveTimer = undefined; }

  releaseEdgeHover() {
    this.context.keepEdgeHover();
    this._edgeLeaveTimer = setTimeout(() => { this.tableHovered = false; this.hoverVisible = false; this.scheduleRefresh(); }, 140);
  }

  onEdgeRowSelected(range: [
    number,
    number
  ]) { this.openRange('row', range); }

  onEdgeColSelected(range: [
    number,
    number
  ]) { this.openRange('col', range); }

  openRange(kind: 'row' | 'col', range: [
    number,
    number
  ]) {
    const m = this.context.menu;
    const same = this.menuOpen && m.selectionKind === kind
      && (kind === 'row' ? m.rowIndex === range[0] && m.rowCount === range[1] - range[0] + 1
        : m.colIndex === range[0] && m.colCount === range[1] - range[0] + 1);
    this.menuOpen = false;
    this._edgeKeyboardOpen = false;
    this.disposeToolbar();
    if (!same) {
      if (kind === 'row')
        this.context.onRowBarSelected(range);
      else
        this.context.onColBarSelected(range);
      this.menuOpen = true;
    }
    this.scheduleRefresh();
  }

  requestEdgeMenuFocus() { this._edgeKeyboardOpen = true; this.scheduleRefresh(); }

  closeEdgeToolbar() {
    this.menuOpen = false; this.disposeToolbar(); this.scheduleRefresh();
  }

  openEdgeCellMenu(event: MouseEvent) {
    event.preventDefault();
    event.stopPropagation();
    this.menuOpen = !this.menuOpen;
    this._edgeKeyboardOpen = this.menuOpen && event.detail === 0;
    if (!this.menuOpen)
      this.disposeToolbar();
    this.scheduleRefresh();
  }

  resolveMenuSpan() {
    if (this.context.isReadonly)
      return null;
    const rows = this.resolveMenuRowSpan(), cols = this.resolveMenuColSpan();
    if (!rows || !cols)
      return null;
    const start: [
      number,
      number
    ] = [rows.index, cols.index];
    const end: [
      number,
      number
    ] = [rows.index + rows.count - 1, cols.index + cols.count - 1];
    return { start, end };
  }

  /** Resolve the menu's ID bookmark immediately before any cell write. */
  resolveEdgeMenuTarget() {
    const span = this.resolveMenuSpan();
    return span ? { ...span, cells: this.context.getCellsMatrixByCoordinates(span.start, span.end).flat(1) } : null;
  }

  /** @internal Click/keyboard menu commands complete after the pointer release. */
  finishEdgeCellAction() {
    clearTimeout(this._edgeActionTimer);
    // Queue behind the legacy merge helper's zero-delay selection callback.
    // nextTick may use scheduler.yield(), which can run before that callback.
    this._edgeActionTimer = setTimeout(() => {
      this._edgeActionTimer = undefined;
      if (this.context.isGone())
        return;
      this.context.finishCellAction();
    }, 0);
  }

  applyToolbarInputs(ref: ComponentRef<TableStructureToolbarComponent>) {
    ref.setInput('table', this.context.table)
    ref.setInput('rowIndex', this.context.menu.rowIndex)
    ref.setInput('rowCount', this.context.menu.rowCount)
    ref.setInput('colIndex', this.context.menu.colIndex)
    ref.setInput('colCount', this.context.menu.colCount)
    ref.setInput('selectionKind', this.context.menu.selectionKind)
  }
}
