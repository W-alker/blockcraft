import { filter, fromEvent, merge, takeUntil } from 'rxjs';
import type { BlockSelection } from '../../framework/modules/selection/blockSelection';
import { resolveTableCellSelectionTarget, type TableModelGrid, type TableModelRectangle } from '../../framework/modules/table';
import type { TableCellSelectionContext } from './table-cell-selection-context';
import { TableCellSelectionProjection } from './table-cell-selection-projection';
import type { TableCellBlockComponent } from './table-cell.block';
import type { TableCellsSelection } from './types';
import { adjustSelection, RectangleSelection } from './utils';

/** @internal 手势与可视投影协调器；SelectionManager 始终是模型选区的唯一权威。 */
export class TableCellSelectionController {
  readonly projection: TableCellSelectionProjection;
  constructor(private readonly context: TableCellSelectionContext) {
    this.projection = new TableCellSelectionProjection(context);
  }
  private readonly _originCleanups = new Set<() => void>();
  get selectedCount(): number { return this.projection.size; }
  isCellSelected(cell: TableCellBlockComponent): boolean { return this.projection.has(cell); }
  releaseGestureOrigins(): void {
    for (const cleanup of this._originCleanups) cleanup();
    this._originCleanups.clear();
  }

  pendingStart: TableCellBlockComponent | null = null

  private _prevAdjustedSelection: TableCellsSelection | null = null

  activeCellsRange: { start: [number, number], end: [number, number], anchorId: string } | null = null

  private _activeBarAnchorCellId: string | null = null

  private _suppressFocusSync = false

  // Drag intent is resolved against the cached model grid. Pointer hit-testing
  // still starts from a mounted <td>, but rectangle semantics never depend on
  // a complete table of row/cell ComponentRefs.
  private _dragModelGrid: TableModelGrid | null = null

  private _dragStartCoord: [number, number] | null = null

  /** 高频 pointermove 只保留本帧最后一个目标，避免跨过富文本子节点时重复投影矩形。 */
  private _pendingDragCell: TableCellBlockComponent | null = null

  private _dragSelectionFrame: number | null = null

  beginGesture(evt: MouseEvent, cell: TableCellBlockComponent, continuationMasterId: string | null | undefined): void {
    // 续页片段没有独立的可编辑模型内容，只是 master cell 的视觉接续。
    // 让它参与 hit-test，并在 table capture 阶段阻止事件进入占位 cell 的
    // contenteditable 子树；否则 pointer-events:none 会让 mousedown 落到 tr/table，
    // 整条表格手势未被武装，浏览器随后的拖动就会创建原生文本 Range。
    const startsFromContinuation = continuationMasterId !== null
      && continuationMasterId !== undefined
    if (startsFromContinuation) {
      evt.preventDefault()
      evt.stopPropagation()
    }

    this.clearSelectionUiState()
    this.pendingStart = cell

    // Resolve the model projection once for this gesture. Subsequent pointer
    // crossings are Map/array lookups and do not rebuild a Component matrix.
    this._dragModelGrid = this.context.getModelGrid()
    const startCoordinate = this._dragModelGrid?.getCellCoordinate(cell.id)
    this._dragStartCoord = startCoordinate
      ? [startCoordinate[0], startCoordinate[1]]
      : null

    const origin = cell

    // Primary promotion signal: mouseleave on the origin cell itself.
    // This fires the moment the cursor crosses the cell boundary, regardless
    // of pointer capture, native text-selection state, or selectionchange
    // timing. `{ once: true }` so we only promote once; `_handleNativeMouseOver`
    // handles subsequent cell crossings for rectangle expansion.
    const onOriginLeave = () => {
      if (this.context.startSelectingCell) return
      if (!this.pendingStart) return
      this.startCellSelection(origin)
    }
    const releaseOrigin = () => {
      origin.hostElement.removeEventListener('mouseleave', onOriginLeave);
      this._originCleanups.delete(releaseOrigin);
    };
    this._originCleanups.add(releaseOrigin);
    origin.hostElement.addEventListener('mouseleave', onOriginLeave, { once: true })

    // Native text selection can suppress/retarget mouseover + mouseleave in
    // WebKit (and in Chromium when the drag crosses pagination projection
    // nodes). Keep one window-level move listener for this gesture only. It
    // runs outside Angular, promotes the pending cell drag on the first real
    // cell crossing, and is removed synchronously on release.
    const dragMoveEvent = typeof PointerEvent === 'undefined'
      ? 'mousemove'
      : 'pointermove'
    const ownerWindow = this.context.hostElement.ownerDocument.defaultView ?? window
    const dragMoveSub = this.context.doc.ngZone.runOutsideAngular(() =>
      fromEvent<MouseEvent>(ownerWindow, dragMoveEvent, {
        capture: true,
        passive: false,
      }).pipe(takeUntil(this.context.onDestroy$)).subscribe(event => {
        this.handleNativeCellDragMove(event)
      }))

    // Safari may publish another native Range after the initial blur while
    // the primary button is still down. Guard selectionchange only for the
    // lifetime of this gesture; idle tables pay no document-listener cost.
    const nativeSelectionSub = this.context.doc.ngZone.runOutsideAngular(() =>
      fromEvent(
        this.context.hostElement.ownerDocument,
        'selectionchange',
      ).pipe(takeUntil(this.context.onDestroy$)).subscribe(() => {
        this.clearNativeSelectionWhileCellDragging()
      }))

    // selectionchange 是事后通知；WebKit 有时会先扩展并绘制一帧 Range。
    // 跨格拖拽一旦晋升为模型选区，就在 capture 阶段直接阻止后续 selectstart。
    const nativeSelectStartSub = this.context.doc.ngZone.runOutsideAngular(() =>
      fromEvent<Event>(
        this.context.hostElement.ownerDocument,
        'selectstart',
        { capture: true, passive: false },
      ).pipe(takeUntil(this.context.onDestroy$)).subscribe(event => {
        if (!this.context.startSelectingCell) return
        if (event.cancelable) event.preventDefault()
        this.clearNativeSelectionWhileCellDragging()
      }))

    let finished = false
    const finishSelection = () => {
      if (finished) return
      finished = true
      releaseOrigin()
      dragMoveSub.unsubscribe()
      nativeSelectionSub.unsubscribe()
      nativeSelectStartSub.unsubscribe()
      releaseSub.unsubscribe()
      this.context.endSelect()
    }

    // Release on primary button only. Right/middle-button up events fired
    // while the user is still holding left would otherwise terminate the
    // drag prematurely. Touchend has no button and always passes through.
    const isPrimaryRelease = (e: PointerEvent | MouseEvent) => e.button === 0
    const releaseSub = merge(
      // 手势由 mousedown 启动，鼠标路径必须等兼容 mouseup 才能撤销守卫。
      // pointerup 更早到达；若在那时结束，随后的 mouseup 默认动作仍可重建文本 Range。
      fromEvent<MouseEvent>(ownerWindow, 'mouseup', { capture: true }).pipe(filter(isPrimaryRelease)),
      fromEvent<TouchEvent>(ownerWindow, 'touchend', { capture: true }),
      fromEvent<PointerEvent>(ownerWindow, 'pointercancel', { capture: true }),
    ).pipe(takeUntil(this.context.onDestroy$)).subscribe(event => {
      // Prevent the browser's release default from restoring the text Range
      // after `endSelect` commits the model-owned table-cell selection.
      if (this.context.startSelectingCell) {
        if (event.cancelable) event.preventDefault()
        // 必须在 endSelect 把 `_startSelectingCell` 置空前清理，并同步消费
        // 本帧最后一个目标，避免快速甩动时 head 落后一格。
        this.clearNativeSelectionWhileCellDragging()
        this.flushPendingDragSelection()
      }
      finishSelection()
    })

    // 普通 cell 仍允许同格内的原生文本选择，跨格后再晋升为矩形选区；
    // 续页片段本身不可编辑，因此按下时立即由模型选区接管，彻底关闭原生 Range 窗口。
    if (startsFromContinuation) this.startCellSelection(origin)
  }

  clearSelectionUiState() {
    this.cancelPendingDragSelection()
    this.context.startSelectingCell = this.context.lastSelectingCell = null
    this._prevAdjustedSelection = null
    this.activeCellsRange = null
    this.context.hoveredRowHandle = null
    this.context.hoveredColHandle = null
    this.context.visibleRowHandle = null
    this.context.visibleColHandle = null
    // Keep the visual lockdown class in sync with `_startSelectingCell`. If we
    // null the state here (e.g. an interleaving second mousedown during an
    // active drag) without removing the class, the table stays in
    // `-webkit-user-modify: read-only` + `pointer-events: none` mode and the
    // user can no longer focus / edit any cell in the table.
    this.context.hostElement.classList.remove('is-selecting-cell')
    this._dragModelGrid = null
    this._dragStartCoord = null
    this.context.clearSelected()
    this.clearActiveRanges()
    // 注意：这里**不调用** _hideTableMenu()。
    // 这个函数在 mousedown 进入新选区时被调用，那时旧的工具栏应该原地保留——
    // 等 selectionchange 触发 syncTableFocusUi → _showTableMenu，让 reuse 路径
    // 只更新 inputs + 重定位，工具栏视觉上「滑动」到新位置，不重建。
    // 真正的隐藏发生在 syncTableFocusUi(null)（用户彻底离开表格）等路径。
    this.context.markForCheck()
  }

  handleNativeCellDragMove(evt: MouseEvent): void {
    if ((evt.buttons & 1) !== 1) return

    // 同一 cell 内的 pointermove 占绝大多数。先做无布局的 id 判断，避免每帧
    // 进入 `_isInsideCellFlowMask()` 读取所有分页 mask 的 BCR。
    const id = this.context.closestCellId(evt)
    if (!id || id !== this.context.hoveringCell?.id) this.context.handleNativeMouseOver(evt)
    if (!this.context.startSelectingCell) return

    // Once the gesture has crossed a cell boundary, the table model owns the
    // selection. Cancel native Range growth before the browser's default
    // action and clear any Range that WebKit created earlier in the gesture.
    if (evt.cancelable) evt.preventDefault()
    this.clearNativeSelectionWhileCellDragging()
  }

  clearNativeSelectionWhileCellDragging(): void {
    if (!this.context.startSelectingCell) return
    const nativeSelection = this.context.hostElement.ownerDocument.getSelection()
    if (!nativeSelection?.rangeCount) return

    const wasSuppressingFocusSync = this._suppressFocusSync
    this._suppressFocusSync = true
    try {
      this.context.doc.selection.blur()
    } finally {
      this._suppressFocusSync = wasSuppressingFocusSync
    }
  }

  queueDragSelection(cell: TableCellBlockComponent): void {
    this._pendingDragCell = cell
    if (this._dragSelectionFrame !== null) return
    const view = this.context.hostElement.ownerDocument.defaultView
    const callback = () => {
      this._dragSelectionFrame = null
      this.flushPendingDragSelection()
    }
    this._dragSelectionFrame = view
      ? view.requestAnimationFrame(callback)
      : requestAnimationFrame(callback)
  }

  flushPendingDragSelection(): void {
    if (this._dragSelectionFrame !== null) {
      const view = this.context.hostElement.ownerDocument.defaultView
      if (view) view.cancelAnimationFrame(this._dragSelectionFrame)
      else cancelAnimationFrame(this._dragSelectionFrame)
      this._dragSelectionFrame = null
    }
    const cell = this._pendingDragCell
    this._pendingDragCell = null
    if (!this.context.startSelectingCell || !cell) return
    if ((!this.context.lastSelectingCell && cell.id === this.context.startSelectingCell.id)
      || cell.id === this.context.lastSelectingCell?.id) return
    this.context.lastSelectingCell = cell
    this.context.setRectangleSelected()
  }

  cancelPendingDragSelection(): void {
    if (this._dragSelectionFrame !== null) {
      const view = this.context.hostElement?.ownerDocument?.defaultView
      if (view) view.cancelAnimationFrame(this._dragSelectionFrame)
      else cancelAnimationFrame(this._dragSelectionFrame)
    }
    this._dragSelectionFrame = null
    this._pendingDragCell = null
  }

  startCellSelection(cell: TableCellBlockComponent) {
    if (this.context.startSelectingCell) return
    // Apply visual state FIRST so the cell is already highlighted before we
    // touch the native selection. If we blur first, there's a flash where the
    // text cursor disappears but the 'selected' class hasn't painted yet.
    this.context.startSelectingCell = cell
    this.pendingStart = null
    // The normal mousedown path preloads the model grid. Non-standard
    // promotion paths rebuild it lazily without reading row/cell components.
    if (!this._dragModelGrid) {
      this._dragModelGrid = this.context.getModelGrid()
      const coordinate = this._dragModelGrid?.getCellCoordinate(cell.id)
      this._dragStartCoord = coordinate
        ? [coordinate[0], coordinate[1]]
        : null
    }
    this.context.hostElement.classList.add('is-selecting-cell')
    this.context.selectCell(cell)
    // Now clear the native selection so Safari doesn't keep extending it
    // across cells. Suppress sync so the transient null selectionchange
    // doesn't wipe the highlight/range state we just set.
    this._suppressFocusSync = true
    try {
      this.context.doc.selection.blur()
    } finally {
      this._suppressFocusSync = false
    }
  }

  endSelect() {
    this.flushPendingDragSelection()
    this.pendingStart = null
    // Defence-in-depth: always clear the lockdown class on drag-end, even if
    // the state machine got desynced. `clearSelectionUiState` also clears it,
    // but if endSelect is reached via a stale releaseSub closure whose
    // `_startSelectingCell` was nulled elsewhere, the early-return below would
    // otherwise leave the class on.
    this.context.hostElement.classList.remove('is-selecting-cell')
    this._dragModelGrid = null
    this._dragStartCoord = null
    if (!this.context.startSelectingCell) return;
    const anchorCell = this.context.startSelectingCell
    const headCell = this.context.lastSelectingCell ?? anchorCell
    this.context.startSelectingCell = this.context.lastSelectingCell = null

    const isMultiCell = this.projection.size > 1 && !!this._prevAdjustedSelection
    if (isMultiCell) {
      const sel = this._prevAdjustedSelection!
      this.activeCellsRange = {
        start: [sel.start[0], sel.start[1]],
        end: [sel.end[0], sel.end[1]],
        anchorId: anchorCell.id,
      }
    } else {
      // Single-cell drag-select: drop straight into text editing inside the
      // cell instead of entering framework block-selection. Block-selection
      // would set `contenteditable=false` on the <td>, which in Chrome
      // prevents the next click from positioning the caret (no selectionchange
      // fires, so the contenteditable=false sticks) and in Safari produces a
      // confusing "first click clears, caret lost" two-step. Cursor-placement
      // lets the user type immediately and matches the natural click flow.
      this.activeCellsRange = null
      this.context.clearSelected()
    }
    this._prevAdjustedSelection = null

    this._suppressFocusSync = true
    try {
      if (isMultiCell) {
        this.context.doc.selection.setTableCellSelection(this.context.table, anchorCell, headCell)
      } else {
        this.context.doc.selection.setCursorAtBlock(anchorCell, false, false)
      }
    } finally {
      this._suppressFocusSync = false
    }

    this.context.syncTableFocusUi(this.context.doc.selection.value)
  }

  // 根据上下坐标设置矩形区间选中
  setRectangleSelected() {
    const coordinates = this.context.getSelectedCellsCoordinates()
    if (!coordinates) {
      this.context.clearSelected()
      this._prevAdjustedSelection = null
      return;
    }
    const selection = this.context.confirmSelection(coordinates.start, coordinates.end)
    const { start, end } = selection
    if (this._prevAdjustedSelection?.start[0] === start[0]
      && this._prevAdjustedSelection?.end[0] === end[0]
      && this._prevAdjustedSelection?.start[1] === start[1]
      && this._prevAdjustedSelection?.end[1] === end[1]) return

    const previous = this._prevAdjustedSelection
    this._prevAdjustedSelection = selection
    const nextRectangle: TableModelRectangle = {
      start: [start[0], start[1]],
      end: [end[0], end[1]],
    }
    const grid = this._dragModelGrid ?? this.context.getModelGrid()
    if (previous && grid) {
      this.projection.applyRectangleSelectionDiff(
        grid,
        { start: [previous.start[0], previous.start[1]], end: [previous.end[0], previous.end[1]] },
        nextRectangle,
      )
      return
    }
    this.projection.applySelectedDiff(this.getMountedCellsByRectangle(nextRectangle))
  }

  getSelectedCellsCoordinates() {
    let startCell = this.context.startSelectingCell
    let endCell = this.context.lastSelectingCell
    if (!startCell || !endCell) {
      const docSelection = this.context.doc.selection.value
      let firstBlock: BlockCraft.BlockComponent | null = null
      try {
        firstBlock = docSelection?.firstBlock ?? null
      } catch {
        return null
      }
      if (!firstBlock || firstBlock.flavour !== 'table-cell') return null
      const liveCell = this.context.getLiveBlockById<TableCellBlockComponent>(firstBlock.id)
      if (!this.context.isTableCellBlock(liveCell) || !this.context.hostElement.contains(liveCell.hostElement)) return null
      startCell = endCell = liveCell
    }

    // Hot path: model coordinates are stable-ID lookups and remain valid even
    // when future row virtualization leaves intermediate rows unmounted.
    const grid = this._dragModelGrid ?? this.context.getModelGrid()
    if (grid && this._dragStartCoord && startCell === this.context.startSelectingCell) {
      const startCoordinate = this._dragStartCoord
      if (startCell === endCell) {
        return { start: startCoordinate, end: startCoordinate }
      }
      const endCoordinate = grid.getCellCoordinate(endCell.id)
      if (endCoordinate) {
        return {
          start: [Math.min(startCoordinate[0], endCoordinate[0]), Math.min(startCoordinate[1], endCoordinate[1])],
          end: [Math.max(startCoordinate[0], endCoordinate[0]), Math.max(startCoordinate[1], endCoordinate[1])]
        }
      }
      // Fall through to slow path if the map is stale (e.g., remote mutation).
    }

    if (grid) {
      const startCoordinate = grid.getCellCoordinate(startCell.id)
      const endCoordinate = startCell === endCell ? startCoordinate : grid.getCellCoordinate(endCell.id)
      if (startCoordinate && endCoordinate) {
        return {
          start: [Math.min(startCoordinate[0], endCoordinate[0]), Math.min(startCoordinate[1], endCoordinate[1])],
          end: [Math.max(startCoordinate[0], endCoordinate[0]), Math.max(startCoordinate[1], endCoordinate[1])]
        }
      }
    }

    const rowIds = this.context.childrenIds
    const startCoordinate = [rowIds.indexOf(startCell.parentId!), startCell.getIndexOfParent()]

    if (startCell === endCell) {
      return { start: startCoordinate, end: startCoordinate }
    }

    const endCoordinate = [rowIds.indexOf(endCell.parentId!), endCell.getIndexOfParent()]
    return {
      start: [Math.min(startCoordinate[0], endCoordinate[0]), Math.min(startCoordinate[1], endCoordinate[1])],
      end: [Math.max(startCoordinate[0], endCoordinate[0]), Math.max(startCoordinate[1], endCoordinate[1])]
    }
  }

  getCellsMatrixByCoordinates(start: number[], end: number[]) {
    return this.context.childrenIds.slice(start[0], end[0] + 1)
      .map(rowId => this.context.doc.getBlockById(rowId).childrenIds.slice(start[1], end[1] + 1).map(cid => this.context.doc.getBlockById(cid)) as TableCellBlockComponent[])
  }

  confirmSelection(start: number[], end: number[]) {
    const grid = this._dragModelGrid ?? this.context.getModelGrid()
    const adjusted = grid?.adjustSelection(
      [start[0], start[1]],
      [end[0], end[1]],
    )
    if (adjusted) {
      return {
        start: [...adjusted.start],
        end: [...adjusted.end],
      }
    }
    const rect = new RectangleSelection(start[0], start[1], end[0], end[1])
    return adjustSelection(rect, this.context.table)
  }

  getSelectedCoordinates() {
    if (this.context.activeColRange[0] > -1 && this.context.activeColRange[1] > -1) {
      return {
        start: [0, this.context.activeColRange[0]],
        end: [this.context.rowLength - 1, this.context.activeColRange[1]]
      }
    }
    if (this.context.activeRowRange[0] > -1 && this.context.activeRowRange[1] > -1) {
      return {
        start: [this.context.activeRowRange[0], 0],
        end: [this.context.activeRowRange[1], this.context.colLength - 1]
      }
    }
    if (this.activeCellsRange) {
      return {
        start: [...this.activeCellsRange.start],
        end: [...this.activeCellsRange.end],
      }
    }
    const cellsSelection = this.context.getSelectedCellsCoordinates()
    if (!cellsSelection) return null
    return this.context.confirmSelection(cellsSelection.start, cellsSelection.end)
  }

  /**
     * Return only an explicit table-structure selection (dragged cells, row
     * range, or column range). Unlike getSelectedCoordinates(), this never falls
     * back to the current text/block selection's first cell.
     */
  getExplicitSelectedCoordinates(): TableCellsSelection | null {
    if (this.context.activeColRange[0] > -1 && this.context.activeColRange[1] > -1) {
      return {
        start: [0, this.context.activeColRange[0]],
        end: [this.context.rowLength - 1, this.context.activeColRange[1]]
      }
    }
    if (this.context.activeRowRange[0] > -1 && this.context.activeRowRange[1] > -1) {
      return {
        start: [this.context.activeRowRange[0], 0],
        end: [this.context.activeRowRange[1], this.context.colLength - 1]
      }
    }
    if (this.activeCellsRange) {
      return {
        start: [...this.activeCellsRange.start],
        end: [...this.activeCellsRange.end],
      }
    }
    if (this.projection.size <= 1) return null

    const coordinates = [...this.projection.cells()]
      .map(cell => this.context.getCellCoordinate(cell))
      .filter((coordinate): coordinate is { rowIdx: number, colIdx: number } => !!coordinate)
    if (coordinates.length <= 1) return null

    const rows = coordinates.map(coordinate => coordinate.rowIdx)
    const cols = coordinates.map(coordinate => coordinate.colIdx)
    return this.context.confirmSelection(
      [Math.min(...rows), Math.min(...cols)],
      [Math.max(...rows), Math.max(...cols)],
    )
  }

  getMountedCellsByRectangle(
    rectangle: TableModelRectangle,
  ): Set<TableCellBlockComponent> {
    const grid = this._dragModelGrid ?? this.context.getModelGrid()
    if (!grid) {
      return new Set(this.context.getCellsMatrixByCoordinates(
        [...rectangle.start],
        [...rectangle.end],
      ).flat(1))
    }

    const cells = new Set<TableCellBlockComponent>()
    for (const cellId of grid.getMasterCellIds(rectangle)) {
      if (typeof this.context.doc.vm?.isMounted === 'function' && !this.context.doc.vm.isMounted(cellId)) {
        continue
      }
      const cell = this.context.getLiveBlockById<TableCellBlockComponent>(cellId)
      if (this.context.isTableCellBlock(cell)) cells.add(cell)
    }
    return cells
  }

  resolveCellFromSelection(selection: BlockSelection | null) {
    if (!selection) return null
    let block: BlockCraft.BlockComponent
    try {
      block = selection.firstBlock
    } catch {
      return null
    }
    const liveBlock = this.context.getLiveBlockById(block.id)
    if (!liveBlock?.hostElement) return null
    block = liveBlock
    if (!this.context.hostElement.contains(block.hostElement)) return null
    let cell: TableCellBlockComponent | null = null
    if (this.context.isTableCellBlock(block)) {
      cell = block as TableCellBlockComponent
    } else {
      const cellId = block.hostElement.closest('td[data-block-id]')?.getAttribute('data-block-id')
      if (!cellId) return null
      const candidate = this.context.getLiveBlockById<TableCellBlockComponent>(cellId)
      cell = this.context.isTableCellBlock(candidate) ? candidate : null
    }
    if (!cell) return null
    if (cell.props?.display === 'none') {
      const masterId = this.context.getModelGrid()?.getMasterCellId(cell.id)
      if (masterId && masterId !== cell.id) {
        const master = this.context.getLiveBlockById<TableCellBlockComponent>(masterId)
        if (this.context.isTableCellBlock(master)) return master
      }
    }
    return cell
  }

  syncFromTableCellSelection(selection: BlockSelection | null) {
    const tableCellSelection = selection?.getTableCellSelection()
    if (!tableCellSelection || tableCellSelection.tableId !== this.context.id) return false

    const grid = this.context.getModelGrid()
    if (grid) {
      const target = resolveTableCellSelectionTarget(this.context.doc, tableCellSelection)
      if (!target) return false
      const adjusted = target.rectangle
      const anchorCell = this.context.getLiveBlockById<TableCellBlockComponent>(target.anchorCellId)

      this.clearActiveRanges()
      this.activeCellsRange = {
        start: [adjusted.start[0], adjusted.start[1]],
        end: [adjusted.end[0], adjusted.end[1]],
        anchorId: target.anchorCellId,
      }
      this.projection.applySelectedDiff(this.getMountedCellsByRectangle(adjusted))
      this.context.scheduleEdgeControls()

      const colRange: [number, number] = [adjusted.start[1], adjusted.end[1]]
      const rowRange: [number, number] = [adjusted.start[0], adjusted.end[0]]
      if (this.context.colBarComponent) {
        if (this.context.colBarComponent) this.context.colBarComponent.selectedRange = colRange
        this.context.colBarComponent?.changeDetectionRef.markForCheck()
      }
      if (this.context.rowBarComponent) {
        if (this.context.rowBarComponent) this.context.rowBarComponent.selectedRange = rowRange
        this.context.rowBarComponent?.changeDetectionRef.markForCheck()
      }

      this.context.showMenu({
        rowIndex: adjusted.start[0],
        rowCount: adjusted.end[0] - adjusted.start[0] + 1,
        colIndex: adjusted.start[1],
        colCount: adjusted.end[1] - adjusted.start[1] + 1,
        selectionKind: 'cells',
      })
      return true
    }

    const anchorCell = this.context.getLiveBlockById<TableCellBlockComponent>(tableCellSelection.anchorCellId)
    const headCell = this.context.getLiveBlockById<TableCellBlockComponent>(tableCellSelection.headCellId)
    if (!this.context.isTableCellBlock(anchorCell) || !this.context.isTableCellBlock(headCell)) return false

    const anchorCoordinate = this.context.getCellCoordinate(anchorCell)
    const headCoordinate = this.context.getCellCoordinate(headCell)
    if (!anchorCoordinate || !headCoordinate) return false

    this.clearActiveRanges()
    const adjusted = this.context.confirmSelection(
      [
        Math.min(anchorCoordinate.rowIdx, headCoordinate.rowIdx),
        Math.min(anchorCoordinate.colIdx, headCoordinate.colIdx),
      ],
      [
        Math.max(anchorCoordinate.rowIdx, headCoordinate.rowIdx),
        Math.max(anchorCoordinate.colIdx, headCoordinate.colIdx),
      ],
    )
    this.activeCellsRange = {
      start: [adjusted.start[0], adjusted.start[1]],
      end: [adjusted.end[0], adjusted.end[1]],
      anchorId: anchorCell.id,
    }
    this.projection.applySelectedDiff(new Set(this.context.getCellsMatrixByCoordinates(adjusted.start, adjusted.end).flat(1)))
    this.context.scheduleEdgeControls()

    const colRange: [number, number] = [adjusted.start[1], adjusted.end[1]]
    const rowRange: [number, number] = [adjusted.start[0], adjusted.end[0]]
    if (this.context.colBarComponent) {
      if (this.context.colBarComponent) this.context.colBarComponent.selectedRange = colRange
      this.context.colBarComponent?.changeDetectionRef.markForCheck()
    }
    if (this.context.rowBarComponent) {
      if (this.context.rowBarComponent) this.context.rowBarComponent.selectedRange = rowRange
      this.context.rowBarComponent?.changeDetectionRef.markForCheck()
    }

    this.context.showMenu({
      rowIndex: adjusted.start[0],
      rowCount: adjusted.end[0] - adjusted.start[0] + 1,
      colIndex: adjusted.start[1],
      colCount: adjusted.end[1] - adjusted.start[1] + 1,
      selectionKind: 'cells',
    })
    return true
  }

  resetHandleBars() {
    this.context.rowBarComponent?.resetVisualState()
    this.context.colBarComponent?.resetVisualState()
  }

  clearActiveRanges() {
    this._activeBarAnchorCellId = null
    if (this.context.activeColRange[0] !== -1 || this.context.activeColRange[1] !== -1) {
      this.context.activeColRange = [-1, -1]
    }
    if (this.context.activeRowRange[0] !== -1 || this.context.activeRowRange[1] !== -1) {
      this.context.activeRowRange = [-1, -1]
    }
    this.resetHandleBars()
  }

  private _resetTableSelectionUi(): void {
    this.context.hideMenu()
    this.context.visibleRowHandle = null
    this.context.visibleColHandle = null
    this.context.clearSelected()
    this.clearActiveRanges()
    this.activeCellsRange = null
  }

  syncTableFocusUi(selection: BlockSelection | null) {
    this.context.edgeHasFocus = selection?.anchor?.blockId === this.context.id || !!this.resolveCellFromSelection(selection)
    const nativeTextRange = selection && !selection.collapsed && selection.start.type === 'text' && selection.end.type === 'text'
    if (nativeTextRange && this.context.edgeMenuOpen) { this.context.edgeMenuOpen = false; this.context.disposeToolbar() }

    const intent = selection?.getTableCellSelection()
    if (intent?.tableId === this.context.id) {
      if (this.context.edgeMenuOpen) {
        const grid = this.context.getModelGrid()
        const anchorMaster = grid?.getMasterCellId(intent.anchorCellId)
        const headMaster = grid?.getMasterCellId(intent.headCellId)
        const anchor = anchorMaster ? grid?.getCellCoordinate(anchorMaster) : null
        const head = headMaster ? grid?.getCellCoordinate(headMaster) : null
        const next = anchor && head ? grid?.adjustSelection(anchor, head) : null
        const current = this.context.resolveEdgeMenuSpan()
        const isMultiCell = !!next && (next.end[0] > next.start[0] || next.end[1] > next.start[1])
        // Keep popup focus/null projections stable, but a new model rectangle
        // supersedes the old menu bookmark and its selection-dependent actions.
        if (next && (!current || this.context.tableMenu.selectionKind !== 'cells' ||
          next.start[0] !== current.start[0] || next.start[1] !== current.start[1] ||
          next.end[0] !== current.end[0] || next.end[1] !== current.end[1])) {
          this.context.edgeMenuOpen = false
          this.context.closeSubmenu()
          if (!isMultiCell) {
            this.context.disposeToolbar()
          }
        }
      }
      if (this.context.isReadonly) {
        this.context.hideMenu()
      }
      if (this.syncFromTableCellSelection(selection)) return
    }

    const isUndoRedoing = !!this.context.doc.crud?.undoManager?.undoRedoing$?.value
    if (!selection) {
      // Transient null selection while focus moved into the open toolbar/submenu.
      // During Undo/Redo (or once the anchored span is gone), always tear down
      // stale highlights and overlays so restored selections project cleanly.
      if (this.context.edgeMenuOpen && !this.context.isReadonly && !isUndoRedoing
        && this.context.resolveEdgeMenuSpan()) {
        this.context.scheduleEdgeControls()
        return
      }
      // `selectBlock` fires a transient null selectionchange between
      // `removeAllRanges()` and `addRange()`. Skip so we don't wipe the range
      // and highlights we just set in `endSelect`.
      if (this._suppressFocusSync) return
      // Also skip while an active cell-drag is in progress: we deliberately
      // blur the native selection inside `startCellSelection` to stop Safari
      // extending text selection, so a null selection is EXPECTED during drag.
      // Without this guard the async selectionchange dispatched by
      // `removeAllRanges()` would wipe the rectangle we just highlighted.
      if (this.context.startSelectingCell) return
      this._resetTableSelectionUi()
      return
    }

    if (this.context.isReadonly) {
      this.context.hideMenu()
    }

    if (this.syncFromTableCellSelection(selection)) return

    const cell = this.resolveCellFromSelection(selection)
    if (!cell) {
      if (this._suppressFocusSync) return
      if (this.context.startSelectingCell) return
      this._resetTableSelectionUi()
      return
    }

    if (this.context.startSelectingCell) return

    const coordinate = this.context.getCellCoordinate(cell)
    if (!coordinate) return

    const textRange = selection && !selection.collapsed && selection.start.type === 'text' && selection.end.type === 'text'

    if (!textRange && this.context.activeColRange[0] > -1 && this.context.activeColRange[1] > -1
      && (cell.id === this._activeBarAnchorCellId
        || (coordinate.rowIdx === 0 && coordinate.colIdx === this.context.activeColRange[0]))) {
      if (this.context.edgeMenuOpen && this.context.tableMenu.selectionKind !== 'col') {
        this.context.edgeMenuOpen = false
        this.context.closeSubmenu()
        this.context.disposeToolbar()
      }
      this.context.visibleColHandle = this.context.activeColRange[0]
      this.context.visibleRowHandle = null
      if (this.context.colBarComponent) {
        this.context.colBarComponent.visibleHandleIndex = this.context.visibleColHandle
        this.context.colBarComponent.selectedRange = this.context.activeColRange
      }
      if (this.context.rowBarComponent) {
        this.context.rowBarComponent.visibleHandleIndex = null
        this.context.rowBarComponent.selectedRange = [-1, -1]
      }
      this.context.markForCheck()
      this.context.showMenu({
        rowIndex: 0,
        rowCount: this.context.rowLength,
        colIndex: this.context.activeColRange[0],
        colCount: this.context.activeColRange[1] - this.context.activeColRange[0] + 1,
        selectionKind: 'col',
      })
      return
    }

    if (!textRange && this.context.activeRowRange[0] > -1 && this.context.activeRowRange[1] > -1
      && (cell.id === this._activeBarAnchorCellId
        || (coordinate.rowIdx === this.context.activeRowRange[0] && coordinate.colIdx === 0))) {
      if (this.context.edgeMenuOpen && this.context.tableMenu.selectionKind !== 'row') {
        this.context.edgeMenuOpen = false
        this.context.closeSubmenu()
        this.context.disposeToolbar()
      }
      this.context.visibleRowHandle = this.context.activeRowRange[0]
      this.context.visibleColHandle = null
      if (this.context.rowBarComponent) {
        this.context.rowBarComponent.visibleHandleIndex = this.context.visibleRowHandle
        this.context.rowBarComponent.selectedRange = this.context.activeRowRange
      }
      if (this.context.colBarComponent) {
        this.context.colBarComponent.visibleHandleIndex = null
        this.context.colBarComponent.selectedRange = [-1, -1]
      }
      this.context.markForCheck()
      this.context.showMenu({
        rowIndex: this.context.activeRowRange[0],
        rowCount: this.context.activeRowRange[1] - this.context.activeRowRange[0] + 1,
        colIndex: 0,
        colCount: this.context.colLength,
        selectionKind: 'row',
      })
      return
    }

    this.activeCellsRange = null
    this.context.clearSelected()
    this.clearActiveRanges()

    if (this.context.edgeMenuOpen) {
      const current = this.context.resolveEdgeMenuSpan()
      const sameSingleCellMenu = !textRange
        && this.context.tableMenu.selectionKind === 'cell'
        && !!current
        && current.start[0] === coordinate.rowIdx && current.end[0] === coordinate.rowIdx
        && current.start[1] === coordinate.colIdx && current.end[1] === coordinate.colIdx
      if (!sameSingleCellMenu) {
        this.context.edgeMenuOpen = false
        this.context.closeSubmenu()
        this.context.disposeToolbar()
      }
    }

    this.context.scheduleEdgeControls()

    // Text ranges own the text-format toolbar. Keep structure controls out of
    // the way without changing the model selection or the single-caret menu.
    if (textRange) {
      this.context.hideMenu()
      return
    }

    this.context.showMenu({
      rowIndex: coordinate.rowIdx,
      colIndex: coordinate.colIdx,
      selectionKind: 'cell',
    })
  }

  onColHandleHovered(index: number | null) {
    this.context.hoveredColHandle = index
    this.context.markForCheck()
  }

  onRowHandleHovered(index: number | null) {
    this.context.hoveredRowHandle = index
    this.context.markForCheck()
  }

  private _resolveVisibleBarAnchorCell(
    kind: 'row' | 'col',
    range: [number, number],
  ): TableCellBlockComponent | null {
    const grid = this.context.getModelGrid?.()
    if (grid) {
      if (kind === 'row') {
        for (let c = 0; c < grid.columnCount; c++) {
          const id = grid.getVisibleSourceCellIdAt(range[0], c)
          if (!id) continue
          const cell = this.context.getLiveBlockById<TableCellBlockComponent>(id)
          if (this.context.isTableCellBlock(cell)) return cell
        }
        const masterId = grid.getMasterCellIdAt(range[0], 0)
        if (masterId) {
          const master = this.context.getLiveBlockById<TableCellBlockComponent>(masterId)
          if (this.context.isTableCellBlock(master)) return master
        }
      } else {
        for (let r = 0; r < grid.rowCount; r++) {
          const id = grid.getVisibleSourceCellIdAt(r, range[0])
          if (!id) continue
          const cell = this.context.getLiveBlockById<TableCellBlockComponent>(id)
          if (this.context.isTableCellBlock(cell)) return cell
        }
        const masterId = grid.getMasterCellIdAt(0, range[0])
        if (masterId) {
          const master = this.context.getLiveBlockById<TableCellBlockComponent>(masterId)
          if (this.context.isTableCellBlock(master)) return master
        }
      }
    }

    if (kind === 'row') {
      const row = this.context.getChildByIndex(range[0])
      const fallback = row?.getChildrenByIndex(0) as TableCellBlockComponent | undefined
      if (!fallback || fallback.props?.display !== 'none') return fallback ?? null
      for (let c = 1; c < this.context.colLength; c++) {
        const candidate = row.getChildrenByIndex(c) as TableCellBlockComponent | undefined
        if (candidate && candidate.props?.display !== 'none') return candidate
      }
      return fallback
    }

    const fallback = this.context.firstRow?.getChildrenByIndex(range[0]) as TableCellBlockComponent | undefined
    if (!fallback || fallback.props?.display !== 'none') return fallback ?? null
    for (let r = 1; r < this.context.rowLength; r++) {
      const candidate = this.context.getChildByIndex(r)?.getChildrenByIndex(range[0]) as TableCellBlockComponent | undefined
      if (candidate && candidate.props?.display !== 'none') return candidate
    }
    return fallback
  }

  private _collectVisibleBarCells(
    kind: 'row' | 'col',
    range: [number, number],
  ): TableCellBlockComponent[] {
    const len = range[1] - range[0] + 1
    if (kind === 'col') {
      return this.context.getCellsMatrixByCoordinates([0, range[0]], [this.context.rowLength - 1, range[1]])
        .map(row => row.filter((cell, cellAddIdx) =>
          cell?.props?.display !== 'none'
          && (!cell.props?.colspan || cell.props.colspan + cellAddIdx <= len)
        ))
        .flat(1)
    }
    return this.context.getCellsMatrixByCoordinates([range[0], 0], [range[1], this.context.colLength - 1])
      .map((row, rowAddIdx) => row.filter(cell =>
        cell?.props?.display !== 'none'
        && (!cell.props?.rowspan || cell.props.rowspan + rowAddIdx <= len)
      ))
      .flat(1)
  }

  reprojectActiveColRange(): void {
    const range = this.context.activeColRange
    if (range[0] < 0 || range[1] < range[0] || range[1] >= this.context.colLength) return
    const nextCells = new Set(this._collectVisibleBarCells('col', range))
    this.projection.applySelectedDiff(nextCells)
    this.context.visibleColHandle = range[0]
    if (this.context.colBarComponent) {
      this.context.colBarComponent.selectedRange = range
      this.context.colBarComponent.visibleHandleIndex = range[0]
      this.context.colBarComponent.changeDetectionRef.markForCheck()
    }
    this.context.markForCheck()
  }

  reprojectActiveRowRange(): void {
    const range = this.context.activeRowRange
    if (range[0] < 0 || range[1] < range[0] || range[1] >= this.context.rowLength) return
    const nextCells = new Set(this._collectVisibleBarCells('row', range))
    this.projection.applySelectedDiff(nextCells)
    this.context.visibleRowHandle = range[0]
    if (this.context.rowBarComponent) {
      this.context.rowBarComponent.selectedRange = range
      this.context.rowBarComponent.visibleHandleIndex = range[0]
      this.context.rowBarComponent.changeDetectionRef.markForCheck()
    }
    this.context.markForCheck()
  }

  onColBarSelected(range: [number, number]) {
    const firstCell = this._resolveVisibleBarAnchorCell('col', range)
    if (!firstCell) return
    const len = range[1] - range[0] + 1
    const applySelection = () => {
      this.context.clearSelected()
      this.activeCellsRange = null
      if (this.context.activeRowRange[0] > -1 || this.context.activeRowRange[1] > -1) {
        this.context.activeRowRange = [-1, -1]
        if (this.context.rowBarComponent) this.context.rowBarComponent.selectedRange = [-1, -1]
        this.context.rowBarComponent?.changeDetectionRef.markForCheck()
      }
      this._activeBarAnchorCellId = firstCell.id
      this.context.activeColRange = range
      if (this.context.colBarComponent) this.context.colBarComponent.selectedRange = range
      this.context.colBarComponent?.changeDetectionRef.markForCheck()
      const selectedCells = this._collectVisibleBarCells('col', range)
      selectedCells.forEach(cell => this.context.selectCell(cell))
      this.context.hoveredRowHandle = null
      this.context.hoveredColHandle = null
      this.context.visibleColHandle = range[0]
      if (this.context.colBarComponent) this.context.colBarComponent.visibleHandleIndex = range[0]
      if (this.context.rowBarComponent) this.context.rowBarComponent.visibleHandleIndex = null

      this.context.showMenu({
        rowIndex: 0,
        rowCount: this.context.rowLength,
        colIndex: range[0],
        colCount: len,
        selectionKind: 'col',
      })
    }

    this.context.doc.selection.selectBlock(firstCell)
    applySelection()

  }

  onRowBarSelected(range: [number, number]) {
    const firstCell = this._resolveVisibleBarAnchorCell('row', range)
    if (!firstCell) return

    const len = range[1] - range[0] + 1

    const applySelection = () => {
      this.context.clearSelected()
      this.activeCellsRange = null
      if (this.context.activeColRange[0] > -1 || this.context.activeColRange[1] > -1) {
        this.context.activeColRange = [-1, -1]
        if (this.context.colBarComponent) this.context.colBarComponent.selectedRange = [-1, -1]
        this.context.colBarComponent?.changeDetectionRef.markForCheck()
      }
      this._activeBarAnchorCellId = firstCell.id
      this.context.activeRowRange = range
      if (this.context.rowBarComponent) this.context.rowBarComponent.selectedRange = range
      this.context.rowBarComponent?.changeDetectionRef.markForCheck()
      const selectedCells = this._collectVisibleBarCells('row', range)
      selectedCells.forEach(cell => this.context.selectCell(cell))
      this.context.hoveredRowHandle = null
      this.context.hoveredColHandle = null
      this.context.visibleRowHandle = range[0]
      if (this.context.rowBarComponent) this.context.rowBarComponent.visibleHandleIndex = range[0]
      if (this.context.colBarComponent) this.context.colBarComponent.visibleHandleIndex = null

      this.context.showMenu({
        rowIndex: range[0],
        rowCount: len,
        colIndex: 0,
        colCount: this.context.colLength,
        selectionKind: 'row',
      })
    }

    this.context.doc.selection.selectBlock(firstCell)
    applySelection()
  }
}
