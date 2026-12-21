import { filter, fromEvent, Subscription, takeUntil } from 'rxjs';
import { getTableModelProjection } from '../../framework/modules/table';
import type { TableBlockModel } from './index';
import { fitTableColumnWidths, measureTableCellWidthMetrics, measureTableCellWidths } from './table-column-fit';
import type { TableColumnSizingContext } from './table-column-sizing-context';
import { TableColumnWidthObserver } from './table-column-width-observer';
import { PG_CLONE_ID_PREFIX } from './table-pagination-dom';
import { computeAutoColumnPercentages } from './table-auto-width';
import { smartTableColumnWidths, type TableCellWidthProfile } from './table-smart-width';

const TABLE_COL_RESIZE_PREVIEW_ATTR = 'data-bc-table-col-resize-preview'

const TABLE_MIN_COLUMN_WIDTH = 50

const TABLE_COL_RESIZE_HIT_WIDTH = 12

const TABLE_COL_RESIZE_OUTER_TOLERANCE = 2

const TABLE_COL_RESIZE_ADJACENT_TOLERANCE = 4

function elementContentWidth(element: HTMLElement): number {
  const style = element.ownerDocument.defaultView?.getComputedStyle(element)
  const paddingLeft = Number.parseFloat(style?.paddingLeft ?? '') || 0
  const paddingRight = Number.parseFloat(style?.paddingRight ?? '') || 0
  return Math.max(0, element.clientWidth - paddingLeft - paddingRight)
}

function equalTableColumnWidths(
  columnCount: number,
  containerWidth: number,
  minWidth: number,
  horizontalOverhead: number,
): number[] {
  const availableWidth = Math.max(
    columnCount * minWidth,
    Math.floor(containerWidth - Math.max(0, horizontalOverhead)),
  )
  const eachWidth = Math.floor(availableWidth / columnCount)
  const remainder = availableWidth - eachWidth * columnCount

  return Array.from(
    { length: columnCount },
    (_, index) => eachWidth + (index < remainder ? 1 : 0),
  )
}

/** @internal 实例级列宽控制器；模型写入、Undo、异步取消及事件顺序沿用原实现。 */
export class TableColumnSizingController {
  constructor(private readonly context: TableColumnSizingContext) { }

  get resizeHandleAnchor() { return this._columnResizeHandleAnchor; }
  get isResizing(): boolean { return this._colResizeGesture !== null; }
  cancelPendingFit(): void { this._columnFitSequence++; }
  disconnectObservation(): void {
    this._columnWidthObserver?.destroy();
    this._columnWidthObserver = undefined;
    this._clearAutoWidthTracking();
    this._autoColumnPercents = [];
    this._lastAutoParentWidth = 0;
  }

  private _columnFitSequence = 0

  private _autoColumnWidths: number[] = []

  private _autoColumnPercents: number[] = []

  private _autoWidthSubs = new Subscription()

  private _autoWidthTimer: ReturnType<typeof setTimeout> | null = null

  private _lastAutoParentWidth = 0

  private _columnWidthObserver?: TableColumnWidthObserver

  private _colResizeGesture: {
    anchorCellId: string
    startClientX: number
    startWidth: number
    width: number
    actualZoom: number
    boundaryClientX: number
    previewLine: HTMLElement
  } | null = null

  private _colResizeSubscriptions = new Subscription()

  /** 当前 overlay 手柄所代表的模型 cell 与实际分页 DOM 投影。 */
  private _columnResizeHandleAnchor: {
    cellId: string
    boundaryCell: HTMLTableCellElement
  } | null = null

  /** 仅视图使用。自动尺寸不写入 Yjs，也不进入撤销历史。 */
  get layoutColumnWidths(): number[] {
    return this.context.isAutoColumnWidth && this._autoColumnWidths?.length === this.context.colLength
      ? this._autoColumnWidths : this.context.props.colWidths
  }

  /** 仅视图使用。自动列宽模式下按内容均衡计算的百分比轨道。 */
  get autoColumnPercents(): readonly number[] {
    if (!this.context.isAutoColumnWidth || this.context.colLength <= 0) return []
    if (this._autoColumnPercents.length !== this.context.colLength) {
      this._autoColumnPercents = this._computeAutoColumnPercents()
    }
    return this._autoColumnPercents
  }

  setAutoColumnWidths(enabled: boolean): void {
    if (this.context.isReadonly || enabled === this.context.isAutoColumnWidth) return
    const props: Partial<TableBlockModel['props']> = enabled
      ? { columnSizing: 'auto' }
      : { columnSizing: null, colWidths: this.readLayoutColumnWidths() }
    this.context.doc.crud.undoManager.captureUndoItem(() => this.context.updateProps(props))
  }

  readLayoutColumnWidths(): number[] {
    // 只在用户冻结布局/开始拖动时同步读取，渲染与输入热路径只用 ResizeObserver。
    const cells = this.context.getMetricCells()
    if (this.context.isAutoColumnWidth && cells.length === this.context.colLength) {
      const widths = cells.map(cell => this.context.layoutDistanceFromBcr(cell.getBoundingClientRect().width))
      if (widths.every(width => Number.isFinite(width) && width > 0)) return widths
    }
    return [...this.context.layoutColumnWidths]
  }

  syncObservation(): void {
    this._columnWidthObserver?.destroy()
    this._columnWidthObserver = undefined
    this._clearAutoWidthTracking()
    this._autoColumnWidths = []
    if (!this.context.isAutoColumnWidth) {
      this._autoColumnPercents = []
      this._lastAutoParentWidth = 0
      this.context.hostElement.style.removeProperty('--bc-table-auto-content-width')
      return
    }
    const parent = this.context.parentBlock
    const container = parent?.childrenRenderRef?.containerElement ?? parent?.hostElement
    this._columnWidthObserver = new TableColumnWidthObserver(
      this.context.hostElement.ownerDocument.defaultView!,
      (widths, parentWidth) => {
        if (!this.context.isAutoColumnWidth || !this.context.hostElement.isConnected) return
        if (parentWidth > 0) {
          this.context.hostElement.style.setProperty('--bc-table-auto-content-width', `${parentWidth}px`)
          if (Math.abs(parentWidth - this._lastAutoParentWidth) >= 4) {
            this._lastAutoParentWidth = parentWidth
            this._scheduleAutoColumnRecompute(0, false)
          }
        }
        if (widths.length === this._autoColumnWidths.length
          && widths.every((width, index) => Math.abs(width - this._autoColumnWidths[index]) < 0.1)) return
        this._autoColumnWidths = widths
        this.invalidateResizeHandle()
        this.context.markForCheck()
      },
    )
    this._columnWidthObserver.observe(
      this.context.getMetricCells(true), container,
    )
    const model = this.context.doc?.model
    if (model?.structureChange$) {
      this._autoWidthSubs.add(model.structureChange$.subscribe(change => {
        if (change.affectedParentIds.some(id => this._belongsToTable(id))) {
          this._scheduleAutoColumnRecompute(50, true)
        }
      }))
    }
    if (model?.contentChange$) {
      this._autoWidthSubs.add(model.contentChange$.subscribe(change => {
        if (change.blockIds.includes(this.context.id)) {
          this._scheduleAutoColumnRecompute(0, true)
          return
        }
        if (change.blockIds.some(id => this._belongsToTable(id))) {
          this._scheduleAutoColumnRecompute(120, false)
        }
      }))
    }
    this._scheduleAutoColumnRecompute(0, true)
  }

  private _clearAutoWidthTracking(): void {
    if (this._autoWidthTimer !== null) {
      clearTimeout(this._autoWidthTimer)
      this._autoWidthTimer = null
    }
    this._autoWidthSubs.unsubscribe()
    this._autoWidthSubs = new Subscription()
  }

  private _belongsToTable(blockId: string): boolean {
    const model = this.context.doc?.model
    if (!model?.getParentId) return false
    for (let current: string | null = blockId, depth = 0; current && depth <= 6; depth++, current = model.getParentId(current)) {
      if (current === this.context.id) return true
    }
    return false
  }

  private _computeAutoColumnPercents(): number[] {
    const model = this.context.doc?.model
    if (!model || typeof model.getChildrenIds !== 'function') return []
    const cssBudget = Number.parseFloat(
      this.context.hostElement?.style?.getPropertyValue('--bc-table-auto-content-width') ?? '',
    )
    const budget = (this._lastAutoParentWidth > 0 ? this._lastAutoParentWidth : 0)
      || (Number.isFinite(cssBudget) && cssBudget > 0 ? cssBudget : 0)
      || this.getParentContentWidth()
      || this.context.hostElement?.clientWidth
      || undefined
    try {
      return computeAutoColumnPercentages(model, this.context.id, this.context.colLength, budget)
    } catch {
      return []
    }
  }

  private _scheduleAutoColumnRecompute(delayMs: number, force: boolean): void {
    if (this._autoWidthTimer !== null) clearTimeout(this._autoWidthTimer)
    this._autoWidthTimer = setTimeout(() => {
      this._autoWidthTimer = null
      if (!this.context.isAutoColumnWidth || !this.context.hostElement?.isConnected) return
      if (this.context.doc?.inputManger?.compositionSession?.isActive) {
        this._scheduleAutoColumnRecompute(160, force)
        return
      }
      const next = this._computeAutoColumnPercents()
      if (next.length !== this.context.colLength) return
      const prev = this._autoColumnPercents
      const threshold = force ? 0.01 : 0.25
      if (prev.length === next.length && next.every((value, index) => Math.abs(value - prev[index]) < threshold)) {
        return
      }
      this._autoColumnPercents = next
      this.context.markForCheck()
    }, delayMs)
  }

  async measureAndFitColumnWidths(start: number, count: number, optimize = false): Promise<boolean> {
    if (this.context.isReadonly || this.context.doc.inputManger.compositionSession.isActive
      || !Number.isInteger(start) || !Number.isInteger(count)
      || start < 0 || count < 1 || start + count > this.context.colLength) return false
    const sequence = ++this._columnFitSequence
    let changed = false
    const invalidate = () => { changed = true }
    const valid = () => !changed && sequence === this._columnFitSequence
      && this.context.hostElement.isConnected && !this.context.isReadonly
      && !this.context.doc.inputManger.compositionSession.isActive
    const release = this.context.doc.virtualization.acquireBlockViewLease([this.context.id])
    this.context.doc.yDoc.on('update', invalidate)
    try {
      const fonts = this.context.hostElement.ownerDocument.fonts
      if (fonts.status === 'loading') await fonts.ready
      if (!valid()) return false
      const grid = this.context.getModelGrid()
      if (!grid?.rowCount) return false
      const widths = this.readLayoutColumnWidths()
      const maxWidth = this.getParentContentWidth() - (optimize ? this.getColumnFitBorderWidth() : 0)
      if (maxWidth <= 0) return false
      const ids = grid.getMasterCellIds({ start: [0, start], end: [grid.rowCount - 1, start + count - 1] })
        .filter(id => optimize || grid.getMaster(id)?.colspan === 1)
      const measured = new Map<number, number>()
      const profiles: TableCellWidthProfile[] = []
      // 表格后代随 root render unit 挂载。按模型遍历全部行，不只读取可见行。
      for (let offset = 0; offset < ids.length; offset += 32) {
        if (!valid()) return false
        const batch = ids.slice(offset, offset + 32)
        const cells = batch.map(id => this.context.doc.getBlockById(id)?.hostElement)
        // 缺失真实内容时整次取消，不能把部分可见行的宽度当作整列结果。
        if (cells.some(cell => !cell?.isConnected)) return false
        if (optimize) {
          const metrics = measureTableCellWidthMetrics(cells, maxWidth)
          batch.forEach((id, index) => {
            const cell = grid.getMaster(id)!
            profiles.push({
              ...metrics[index], row: cell.coordinate[0], column: cell.coordinate[1],
              rowspan: cell.rowspan, colspan: cell.colspan
            })
          })
        } else {
          const naturalWidths = measureTableCellWidths(cells)
          batch.forEach((id, index) => {
            const column = grid.getMaster(id)!.coordinate[1]
            measured.set(column, Math.max(measured.get(column) ?? 0, naturalWidths[index]))
          })
        }
        if (offset + 32 < ids.length) {
          await new Promise<void>(resolve => setTimeout(resolve, 0))
        }
      }
      if (!valid()) return false
      const next = optimize
        ? smartTableColumnWidths(widths.length, maxWidth, profiles)
        : fitTableColumnWidths(widths, measured, TABLE_MIN_COLUMN_WIDTH, maxWidth)
      if (!this.context.isAutoColumnWidth && next.every((width, index) => width === widths[index])) return false
      // 异步测量期间的本地/协同修改会使整次测量失效；不提交过期列索引或内容。
      this.context.doc.crud.undoManager.captureUndoItem(() => this.context.updateProps({
        colWidths: next, ...(this.context.isAutoColumnWidth ? { columnSizing: null } : {}),
      }))
      this.normalizeHorizontalScroll()
      this.context.refreshTableMenuFromSelection()
      return true
    } finally {
      this.context.doc.yDoc.off('update', invalidate)
      release()
    }
  }

  setEqualColumnWidths(minWidth = 50) {
    if (!this.context.colLength) return

    const normalizedMinWidth = Math.max(1, Math.ceil(minWidth))
    const containerWidth = this.getParentContentWidth()
      || this.context.scroller?.clientWidth
      || this.context.hostElement.clientWidth
      || this.context.colLength * normalizedMinWidth
    const overhead = this.getTableHorizontalOverhead()
    const nextWidths = equalTableColumnWidths(
      this.context.colLength,
      containerWidth,
      normalizedMinWidth,
      overhead,
    )

    this.context.updateProps({
      colWidths: nextWidths,
      ...(this.context.isAutoColumnWidth ? { columnSizing: null } : {}),
    })

    // 从超宽表格切换到均分时，重置并钳制滚动位置，避免右侧出现空白区
    this.normalizeHorizontalScroll(true)
  }

  /**
     * 列宽手势只需要目标 cell 当前覆盖的右边界。直接从 model graph 读取它所在
     * 的 row、物理下标与 colspan，复杂度只与列数有关；不能为了拖一条边界同步
     * 构建整张长表的严格投影。严格投影不可用时（例如协同历史表里有其他位置的
     * 孤立 hidden cell）也不应阻断当前这个合法边界。
     */
  resolveColumnResizeIndex(cellId: string): number | null {
    const widths = this.context.props.colWidths ?? []
    if (!widths.length) return null

    try {
      const model = this.context.doc.model
      if (
        typeof model?.getParentId === 'function'
        && typeof model.getChildrenIds === 'function'
        && typeof model.getFlavour === 'function'
        && typeof model.getProps === 'function'
      ) {
        const rowId = model.getParentId(cellId)
        const tableId = rowId ? model.getParentId(rowId) : null
        if (
          rowId
          && tableId === this.context.id
          && model.getFlavour(rowId) === 'table-row'
          && model.getFlavour(cellId) === 'table-cell'
        ) {
          const physicalIndex = model.getChildrenIds(rowId).indexOf(cellId)
          if (physicalIndex >= 0) {
            const rawColspan = model.getProps(cellId)?.['colspan']
            const colspan = typeof rawColspan === 'number'
              && Number.isInteger(rawColspan)
              && rawColspan > 0
              ? rawColspan
              : 1
            const boundaryIndex = physicalIndex + colspan - 1
            return boundaryIndex >= 0 && boundaryIndex < widths.length
              ? boundaryIndex
              : null
          }
        }
      }
    } catch {
      // Continue with the projection fallback below. Parent ownership can be
      // briefly unavailable while a remote structure transaction is settling.
    }

    // A legacy/corrupted parent edge can make the O(columns) lookup fail while
    // the table's row order still projects this cell unambiguously. Use the
    // diagnostic grid's conservative span even when some unrelated cell makes
    // the whole grid invalid. This is a cold recovery path, not the normal
    // mousedown path.
    try {
      const boundaryIndex = getTableModelProjection(this.context.doc, this.context.id)
        .grid
        .getSpan(cellId)
        ?.end[1]
      if (
        boundaryIndex !== undefined
        && boundaryIndex >= 0
        && boundaryIndex < widths.length
      ) {
        return boundaryIndex
      }
    } catch {
      // Compatibility for minimal test Docs without BlockModelGraph.
    }
    return this.context.getModelGrid()?.getSpan(cellId)?.end[1] ?? null
  }

  onColResizerMousedown(
    evt: MouseEvent,
    resolvedAnchor = this.resolveResizeAnchor(),
  ) {
    if (evt.button !== 0) return
    evt.preventDefault()
    evt.stopPropagation()

    if (this.context.isReadonly) return
    if (!resolvedAnchor) return
    const resizingColIdx = this.resolveColumnResizeIndex(resolvedAnchor.cellId)
    if (resizingColIdx === null) return
    const startWidth = Number(this.readLayoutColumnWidths()[resizingColIdx])
    if (!Number.isFinite(startWidth) || startWidth <= 0) return

    const wrapper = this.context.wrapper
    if (!wrapper) return
    this.finishResize(false)
    const wrapperRect = wrapper.getBoundingClientRect()
    const boundaryRect = resolvedAnchor.boundaryCell.getBoundingClientRect()
    const ownerDocument = this.context.hostElement.ownerDocument
    const ownerWindow = ownerDocument.defaultView ?? window
    const previewLine = this.createResizePreview(
      ownerDocument,
      ownerWindow,
      wrapperRect,
      boundaryRect,
    )
    const gesture = {
      anchorCellId: resolvedAnchor.cellId,
      startClientX: evt.clientX,
      startWidth,
      width: startWidth,
      actualZoom: this.context.actualCssZoom(),
      boundaryClientX: boundaryRect.right,
      previewLine,
    }
    this._colResizeGesture = gesture
    this.context.setResizing(true)
    this.context.hostElement.classList.add('is-resizing-col')
    this.renderResizePreview()

    const subscriptions = new Subscription()
    this._colResizeSubscriptions = subscriptions
    subscriptions.add(
      fromEvent<MouseEvent>(ownerDocument, 'mousemove', {
        capture: true,
        passive: false,
      }).pipe(
        takeUntil(this.context.onDestroy$),
      ).subscribe(event => {
        if (event.cancelable) event.preventDefault()
        this.updateResizePreview(event.clientX)
      }),
    )
    subscriptions.add(
      fromEvent<MouseEvent>(ownerDocument, 'mouseup', { capture: true })
        .pipe(
          filter(event => event.button === 0),
          takeUntil(this.context.onDestroy$),
        )
        .subscribe(event => {
          if (event.cancelable) event.preventDefault()
          this.updateResizePreview(event.clientX)
          this.finishResize(true)
        }),
    )
    subscriptions.add(
      fromEvent<FocusEvent>(ownerWindow, 'blur', { capture: true })
        .pipe(takeUntil(this.context.onDestroy$))
        .subscribe(() => this.finishResize(false)),
    )
    subscriptions.add(
      fromEvent<KeyboardEvent>(ownerWindow, 'keydown', { capture: true })
        .pipe(
          filter(event => event.key === 'Escape'),
          takeUntil(this.context.onDestroy$),
        )
        .subscribe(event => {
          event.preventDefault()
          this.finishResize(false)
        }),
    )
    subscriptions.add(
      fromEvent<Event>(ownerDocument, 'selectstart', {
        capture: true,
        passive: false,
      }).pipe(takeUntil(this.context.onDestroy$)).subscribe(event => {
        if (!this._colResizeGesture) return
        event.preventDefault()
      }),
    )
  }

  /**
     * 列宽手势以手柄当前所在的真实 cell DOM 为起点，再把分页 continuation
     * 映射回稳定的 model cell ID。不能依赖 hoveringCell：Angular/分页重绘可把
     * 手柄恢复到模板声明位置，而 hover 状态仍保留旧值。
     */
  resolveResizeAnchor(): {
    cellId: string
    boundaryCell: HTMLTableCellElement
  } | null {
    const overlayAnchor = this._columnResizeHandleAnchor
    if (
      overlayAnchor
      && overlayAnchor.boundaryCell.isConnected
      && this.context.hostElement.contains(overlayAnchor.boundaryCell)
    ) {
      return overlayAnchor
    }

    // Compatibility for tests and hosts that project an older template while
    // Angular completes a hot-reload pass.
    const boundaryCell = this.context.resizeHandle?.parentElement
      ?.closest<HTMLTableCellElement>('td[data-block-id]')
    if (!boundaryCell || !this.context.hostElement.contains(boundaryCell)) return null
    const cellId = this.context.modelCellIdFromElement(boundaryCell)
    if (!cellId || cellId.startsWith(PG_CLONE_ID_PREFIX)) return null
    return { cellId, boundaryCell }
  }

  positionResizeHandle(
    cellId: string,
    boundaryCell: HTMLTableCellElement,
  ): void {
    const wrapper = this.context.wrapper
    const bar = this.context.resizeHandle
    if (!wrapper || !bar) return
    const wrapperRect = wrapper.getBoundingClientRect()
    const cellRect = boundaryCell.getBoundingClientRect()
    if (cellRect.width <= 0 || cellRect.height <= 0) return

    const boundaryVisual = this.context.visualDistanceFromBcr(
      cellRect.right - wrapperRect.left,
    )
    const handleVisualWidth = TABLE_COL_RESIZE_HIT_WIDTH
      * this.context.zoomFactorForVisualSize()
    const wrapperVisualWidth = this.context.visualDistanceFromBcr(wrapperRect.width)
    // The hit target is normally centred on the column boundary. At the last
    // column that would leave half of its 12px box outside the wrapper, and an
    // absolutely positioned descendant still expands the ancestor's
    // scrollable overflow area. Clamp the whole hit target into the wrapper so
    // a table that already fits does not gain a 6px horizontal scrollbar.
    // Geometry-based capture still accepts the pointer just outside the visual
    // boundary, so this does not narrow Safari's resize ownership seam.
    const idealHandleVisualLeft = Math.max(
      0,
      boundaryVisual - handleVisualWidth / 2,
    )
    const maxHandleVisualLeft = Math.max(
      0,
      wrapperVisualWidth - handleVisualWidth,
    )
    const handleVisualLeft = Math.min(
      idealHandleVisualLeft,
      maxHandleVisualLeft,
    )
    const handleLeft = this.context.stylePositionFromVisualDistance(
      handleVisualLeft,
    )
    bar.style.left = `${handleLeft}px`
    bar.style.right = 'auto'
    bar.style.top = `${this.context.stylePositionFromBcrDistance(
      cellRect.top - wrapperRect.top,
    )}px`
    bar.style.height = `${this.context.styleSizeFromBcrDistance(cellRect.height)}px`
    // Keep the wide hit target inside the scrollable wrapper, but let its thin
    // visible line still meet the actual last-column border. Right-aligning the
    // line also keeps the painted pixels inside the wrapper, so the old
    // horizontal-overflow regression does not return.
    const visibleLine = bar.firstElementChild as HTMLElement | null
    if (visibleLine) {
      const clampedRight = idealHandleVisualLeft > maxHandleVisualLeft
      visibleLine.style.left = clampedRight ? '100%' : ''
      visibleLine.style.transform = clampedRight ? 'translateX(-100%)' : ''
    }
    bar.classList.add('is-visible')
    this._columnResizeHandleAnchor = { cellId, boundaryCell }
  }

  invalidateResizeHandle(): void {
    this._columnResizeHandleAnchor = null
    this.context.resizeHandle?.classList.remove('is-visible')
  }

  /**
     * Safari/WebKit can paint an absolutely positioned resize handle inside a
     * collapsed-border table cell yet hit-test the same point as the td/content
     * below it (especially with overflow clipping and pagination projection).
     * Resolve the gesture by geometry at the table capture boundary so resize
     * ownership does not depend on the browser choosing the handle as target.
     * This runs only on primary mousedown, never on the move hot path.
     */
  resolvePointerAnchor(evt: MouseEvent): {
    cellId: string
    boundaryCell: HTMLTableCellElement
  } | null {
    // Fail closed until the resize UI is mounted. Besides protecting early
    // lifecycle/test paths, this prevents any ordinary cell edge from stealing
    // rectangle-selection ownership when pagination temporarily detaches the
    // template-owned handle or wrapper.
    if (!this.context.resizeHandle || !this.context.wrapper) {
      return null
    }

    const isNearRightBoundary = (cell: HTMLTableCellElement) => {
      const rect = cell.getBoundingClientRect()
      if (rect.width <= 0 || rect.height <= 0) return false
      const right = rect.right
      return evt.clientY >= rect.top - TABLE_COL_RESIZE_OUTER_TOLERANCE
        && evt.clientY <= rect.bottom + TABLE_COL_RESIZE_OUTER_TOLERANCE
        && evt.clientX >= right - TABLE_COL_RESIZE_HIT_WIDTH
        && evt.clientX <= right + TABLE_COL_RESIZE_OUTER_TOLERANCE
    }

    // Prefer the visual handle's current owner. On WebKit the event target may
    // be the adjacent td even though the pointer is still over this boundary.
    const handleAnchor = this.resolveResizeAnchor()
    const target = evt.target as Node | null
    if (handleAnchor && target
      && this.context.resizeHandle.contains(target)) {
      return handleAnchor
    }
    if (handleAnchor && isNearRightBoundary(handleAnchor.boundaryCell)) {
      return handleAnchor
    }

    const hitCell = this.context.closestCellElement(evt)
    if (!hitCell || !this.context.hostElement.contains(hitCell)) {
      return null
    }
    const boundaryCell = isNearRightBoundary(hitCell)
      ? hitCell
      : this.resolveCellLeftOfBoundaryHit(evt, hitCell)
    if (!boundaryCell || !isNearRightBoundary(boundaryCell)) return null
    const cellId = this.context.modelCellIdFromElement(boundaryCell)
    if (!cellId || cellId.startsWith(PG_CLONE_ID_PREFIX)) return null
    return { cellId, boundaryCell }
  }

  /**
     * WebKit assigns an exact collapsed-border pixel to the cell on the right.
     * Probe a few pixels to the left so the resize boundary keeps its left-cell
     * ownership even when mousemove/mousedown target the adjacent cell. The
     * probe is cold (hover/begin only), bounded, and also works for rowspan and
     * paginated continuation projections because elementFromPoint returns the
     * cell that actually paints at that y coordinate.
     */
  resolveCellLeftOfBoundaryHit(
    evt: MouseEvent,
    hitCell: HTMLTableCellElement,
  ): HTMLTableCellElement | null {
    const hitRect = hitCell.getBoundingClientRect()
    if (hitRect.width <= 0 || hitRect.height <= 0) return null
    if (
      evt.clientX < hitRect.left - TABLE_COL_RESIZE_OUTER_TOLERANCE
      || evt.clientX > hitRect.left + TABLE_COL_RESIZE_ADJACENT_TOLERANCE
    ) {
      return null
    }

    const ownerDocument = this.context.hostElement.ownerDocument
    const probeX = Math.min(
      evt.clientX - 1,
      hitRect.left - TABLE_COL_RESIZE_ADJACENT_TOLERANCE,
    )
    const probeTarget = ownerDocument.elementFromPoint(probeX, evt.clientY)
    const leftCell = probeTarget?.closest<HTMLTableCellElement>('td') ?? null
    if (
      !leftCell
      || leftCell === hitCell
      || !this.context.hostElement.contains(leftCell)
    ) {
      return null
    }
    const leftRect = leftCell.getBoundingClientRect()
    return Math.abs(leftRect.right - hitRect.left)
      <= TABLE_COL_RESIZE_ADJACENT_TOLERANCE
      ? leftCell
      : null
  }

  private createResizePreview(
    ownerDocument: Document,
    ownerWindow: Window,
    wrapperRect: DOMRect,
    boundaryRect: DOMRect,
  ): HTMLElement {
    const line = ownerDocument.createElement('div')
    line.setAttribute(TABLE_COL_RESIZE_PREVIEW_ATTR, '')
    line.setAttribute('aria-hidden', 'true')
    line.setAttribute('role', 'presentation')
    line.setAttribute('inert', '')

    // The preview lives at body level so a rightward drag can cross the current
    // table/wrapper width. Keeping it inside `.table-wrapper` lets the host's
    // overflow clipping hide the guide exactly when the last column grows.
    const viewportHeight = ownerWindow.innerHeight
    let top = Math.max(0, wrapperRect.top)
    let bottom = Math.min(viewportHeight, wrapperRect.bottom)
    if (bottom <= top) {
      top = Math.max(0, boundaryRect.top)
      bottom = Math.min(viewportHeight, boundaryRect.bottom)
    }
    const activeColor = ownerWindow.getComputedStyle(this.context.hostElement)
      .getPropertyValue('--bc-active-color')
      .trim()

    line.style.position = 'fixed'
    line.style.top = `${top}px`
    line.style.left = '0'
    line.style.width = '2px'
    line.style.height = `${Math.max(1, bottom - top)}px`
    line.style.zIndex = '2147483646'
    line.style.pointerEvents = 'none'
    line.style.userSelect = 'none'
    line.style.borderRadius = '1px'
    line.style.background = activeColor || '#4857e2'
    line.style.willChange = 'transform'
    ownerDocument.body.appendChild(line)
    return line
  }

  private updateResizePreview(clientX: number): void {
    const state = this._colResizeGesture
    if (!state) return
    const delta = (clientX - state.startClientX)
      / Math.max(state.actualZoom, Number.EPSILON)
    state.width = Math.max(TABLE_MIN_COLUMN_WIDTH, state.startWidth + delta)
    this.renderResizePreview()
  }

  private renderResizePreview(): void {
    const state = this._colResizeGesture
    if (!state) return
    const widthDeltaVisual = (state.width - state.startWidth) * state.actualZoom
    const clientX = state.boundaryClientX + widthDeltaVisual
    state.previewLine.style.transform = `translate3d(${clientX - 1}px, 0, 0)`
  }

  finishResize(commit: boolean): void {
    const state = this._colResizeGesture
    if (!state) return
    this._colResizeGesture = null
    this._colResizeSubscriptions.unsubscribe()
    this._colResizeSubscriptions = new Subscription()
    this.context.setResizing(false)
    this.context.hostElement.classList.remove('is-resizing-col')
    this.invalidateResizeHandle()
    state.previewLine.remove()
    if (!commit || this.context.isReadonly) return

    // 拖动期间可能收到远端列重排。提交时从稳定 cell ID 重新解析它当前覆盖的
    // 右边界，避免按手势开始时的旧索引修改另一列；锚点失效则安全取消。
    const liveColumnIndex = this.resolveColumnResizeIndex(state.anchorCellId)
    const widths = this.readLayoutColumnWidths()
    if (
      liveColumnIndex == null
      || liveColumnIndex < 0
      || liveColumnIndex >= widths.length
    ) {
      return
    }
    if (this.context.isAutoColumnWidth && Math.abs(state.width - state.startWidth) < 0.01) return
    widths[liveColumnIndex] = state.width
    if (this.context.isAutoColumnWidth) {
      this.context.doc.crud.undoManager.captureUndoItem(() => this.context.updateProps({ colWidths: widths, columnSizing: null }))
    } else {
      if (widths[liveColumnIndex] === this.context.props.colWidths[liveColumnIndex]) return
      this.context.updateProps({ colWidths: widths })
    }
    this.normalizeHorizontalScroll()
  }

  /** 内容预算只扣 CSS 边框/间距，不把浏览器撑宽或全屏缩放当作边框开销。 */
  getColumnFitBorderWidth(): number {
    const table = this.context.hostElement.querySelector('table')
    if (!table) return 0
    const view = table.ownerDocument.defaultView!
    const style = view.getComputedStyle(table)
    const number = (value: string) => Number.parseFloat(value) || 0
    if (style.borderCollapse !== 'collapse') {
      return Math.ceil(number(style.borderLeftWidth) + number(style.borderRightWidth)
        + number(style.paddingLeft) + number(style.paddingRight)
        + number(style.borderSpacing) * (this.context.colLength + 1))
    }
    const cells = this.context.firstRow?.getChildrenBlocks().filter(cell => cell.props.display !== 'none') ?? []
    const left = cells[0] ? view.getComputedStyle(cells[0].hostElement) : style
    const right = cells.length ? view.getComputedStyle(cells[cells.length - 1].hostElement) : style
    return Math.ceil((Math.max(number(style.borderLeftWidth), number(left.borderLeftWidth))
      + Math.max(number(style.borderRightWidth), number(right.borderRightWidth))) / 2)
  }

  getTableHorizontalOverhead() {
    const table = this.context.hostElement.querySelector('table') as HTMLElement | null
    if (!table) return 0
    const colsTotal = this.context.layoutColumnWidths.reduce((sum, width) => sum + width, 0)
    if (!colsTotal) return 0
    return Math.max(
      0,
      Math.ceil(this.context.layoutDistanceFromBcr(table.getBoundingClientRect().width) - colsTotal),
    )
  }

  getParentContentWidth() {
    const parent = this.context.parentBlock
    const container = parent?.childrenRenderRef?.containerElement ?? parent?.hostElement
    return container ? elementContentWidth(container) : 0
  }

  normalizeHorizontalScroll(resetToStart = false) {
    requestAnimationFrame(() => {
      requestAnimationFrame(() => {
        const scroller = this.context.scroller
        if (!scroller) return
        if (resetToStart) {
          scroller.scrollLeft = 0
        }
        const maxScrollLeft = Math.max(0, scroller.scrollWidth - scroller.clientWidth)
        if (scroller.scrollLeft > maxScrollLeft) {
          scroller.scrollLeft = maxScrollLeft
        }
      })
    })
  }
}
