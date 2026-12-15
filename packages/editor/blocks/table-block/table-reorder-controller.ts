import { TableCommandService, TableModelGrid } from '../../framework/modules/table';
import { buildCellMatrix, type CellMatrixEntry } from './callback';
import type { TableReorderContext } from './table-reorder-context';
import type { ColReorderEndEvent, ColReorderMoveEvent, ColReorderStartEvent } from './widgets/table-col-bar.component';
import type { RowReorderEndEvent, RowReorderMoveEvent, RowReorderStartEvent } from './widgets/table-row-bar.component';

/** @internal 行列拖排与菜单移动共用的合并闭包、预览及原子提交路径。 */
export class TableReorderController {
  constructor(private readonly context: TableReorderContext) { }

  menuMove(kind: 'row' | 'col', direction: -1 | 1) {
    const span = kind === 'row' ? this.context.resolveMenuRowSpan() : this.context.resolveMenuColSpan();
    if (this.context.isReadonly || !span)
      return;
    if (kind === 'row') {
      const closure = this.computeRowClosure(span.index, span.count), rows = this.context.getRowElements();
      const neighbor = rows[direction < 0 ? closure.start - 1 : closure.start + closure.count];
      if (!neighbor)
        return;
      const rect = neighbor.getBoundingClientRect();
      this.context.onRowReorderStart({ fromIndex: closure.start, count: closure.count });
      this.context.onRowReorderMove({ cursorY: direction < 0 ? rect.top - 1 : rect.bottom + 1 });
      this.context.onRowReorderEnd({ commit: true });
    }
    else {
      const closure = this.computeColClosure(span.index, span.count), target = direction < 0 ? closure.start - 1 : closure.start + closure.count;
      if (target < 0 || target >= this.context.colLength)
        return;
      const widths = this.context.readLayoutColumnWidths(), rect = this.context.wrapperElement.getBoundingClientRect();
      const sum = widths.reduce((a, b) => a + b, 0), scale = sum ? rect.width / sum : 1;
      const x = rect.left + widths.slice(0, direction < 0 ? target : target + 1).reduce((a, b) => a + b, 0) * scale;
      this.context.onColReorderStart({ fromIndex: closure.start, count: closure.count });
      this.context.onColReorderMove({ cursorX: x + direction });
      this.context.onColReorderEnd({ commit: true });
    }
  }

  onRowReorderStart(evt: RowReorderStartEvent) {
    if (this.context.isReadonly) return
    const rows = this.context.getRowElements()
    if (!rows.length) return

    // Expand drag range to the smallest merge-closed range so we never split
    // rowspan cells. A user clicking a single row may end up moving several
    // rows when that row is entangled in merges — the preview reflects this.
    const closure = this.computeRowClosure(evt.fromIndex, evt.count)
    const src = rows[closure.start]
    const srcEnd = rows[closure.start + closure.count - 1]
    if (!src || !srcEnd) return

    const wrapperRect = this.context.wrapperElement.getBoundingClientRect()
    const firstRect = rows[0].getBoundingClientRect()
    const srcRect = src.getBoundingClientRect()
    const srcEndRect = srcEnd.getBoundingClientRect()
    // position 跟 size 用独立的 zoom factor：WebKit 上两者可能不对称（top 当 visual，
    // height 仍 × zoom）。`previewVisualHeight` 存原始 visual 值，move 时用于 cursor
    // centering，避免 size factor 跟 position factor 不一致时中心算错位。
    const bcrH = srcEndRect.bottom - srcRect.top
    const bcrW = srcRect.width
    const visualH = this.context.visualDistanceFromBcr(srcEndRect.bottom - srcRect.top)

    // 抓拍源行的 block ID 数组，drag end 时用作协同兜底锚点。
    const rowBlocks = this.context.getChildrenBlocks()
    const anchorIds = rowBlocks
      .slice(closure.start, closure.start + closure.count)
      .map(b => b.id)
    if (anchorIds.length !== closure.count) return

    this.context.rowState = {
      fromIndex: closure.start,
      count: closure.count,
      targetIndex: closure.start,
      dropLineTop: this.context.stylePositionFromBcrDistance(firstRect.top - wrapperRect.top),
      previewTop: this.context.stylePositionFromBcrDistance(srcRect.top - wrapperRect.top),
      previewHeight: this.context.styleSizeFromBcrDistance(bcrH),
      previewWidth: this.context.styleSizeFromBcrDistance(bcrW),
      previewVisualHeight: visualH,
      anchorIds,
    }
    this.context.hideMenu()
    this.context.hoverVisible = false
    this.context.scheduleEdgeControls()
    this.context.markForCheck()
  }

  onRowReorderMove(evt: RowReorderMoveEvent) {
    if (!this.context.rowState) return
    const rows = this.context.getRowElements()
    if (!rows.length) return

    const wrapperRect = this.context.wrapperElement.getBoundingClientRect()
    const { fromIndex, count, previewVisualHeight } = this.context.rowState
    const { targetIndex, dropLineTop } = this.computeRowDropTarget(evt.cursorY, rows, wrapperRect, fromIndex, count)
    const cursorDistance = evt.cursorY - wrapperRect.top
    // 用 visualH（不是 previewHeight，后者按 size factor 已折算）做 centering：
    // 把 cursor 在 visual viewport 里的位置先减去 visualH/2，再 / posZ 折算回 style.top 单位。
    // 这样无论 position 和 size factor 是否一致，preview 渲染后的中心始终落在 cursor。
    const previewTop = this.context.stylePositionFromVisualDistance(cursorDistance - previewVisualHeight / 2)

    this.context.rowState = {
      ...this.context.rowState,
      targetIndex,
      dropLineTop,
      previewTop,
    }
    this.context.markForCheck()
  }

  onRowReorderEnd(evt: RowReorderEndEvent) {
    this.context.scheduleEdgeControls()
    const state = this.context.rowState
    this.context.rowState = null
    this.context.markForCheck()
    if (!state || !evt.commit) return

    const { fromIndex, count, targetIndex, anchorIds } = state
    // Dropping on or inside the source range is a no-op.
    if (targetIndex >= fromIndex && targetIndex <= fromIndex + count) return

    // 协同兜底：实表统一委托 TableCommandService（读 live Yjs 并二次校验合并边界），
    // 无模型图的最小化测试 mock 回退原有锚点路径。
    if (TableModelGrid.fromLiveDoc(this.context.doc, this.context.id)?.isStructurallyUsable) {
      TableCommandService.reorderRows(
        this.context.doc,
        this.context.id,
        anchorIds,
        fromIndex,
        targetIndex,
      );
    } else {
      this.context.doc.crud.transact(() => {
        const liveChildren = this.context.childrenIds
        const liveFromIndex = liveChildren.indexOf(anchorIds[0])
        if (liveFromIndex < 0) return // 源行被远端删除
        for (let i = 0; i < anchorIds.length; i++) {
          if (liveChildren[liveFromIndex + i] !== anchorIds[i]) return // 源段被远端打散
        }
        // 用源段漂移补偿 targetIndex（假设远端的增删主要发生在 fromIndex 之前）。
        const drift = liveFromIndex - fromIndex
        const liveTargetIndex = targetIndex + drift
        if (liveTargetIndex < 0 || liveTargetIndex > liveChildren.length) return
        if (liveTargetIndex >= liveFromIndex && liveTargetIndex <= liveFromIndex + count) return
        const adjustedTarget = liveTargetIndex > liveFromIndex + count
          ? liveTargetIndex - count
          : liveTargetIndex
        this.context.doc.crud.moveBlocks(this.context.id, liveFromIndex, count, this.context.id, adjustedTarget)
      })
    }

    // Reset any lingering row-selection UI — the rows just moved and the
    // previous selection range no longer points at the same data.
    this.context.activeRowRange = [-1, -1]
    this.context.clearSelected()
    this.context.clearActiveRanges()
    this.context.clearActiveCellsRange()
    this.context.hideMenu()
  }

  onColReorderStart(evt: ColReorderStartEvent) {
    if (this.context.isReadonly) return
    const colCount = this.context.colLength
    if (!colCount) return

    const closure = this.computeColClosure(evt.fromIndex, evt.count)
    const colWidths = this.context.readLayoutColumnWidths()
    const wrapperRect = this.context.wrapperElement.getBoundingClientRect()
    const tbodyRect = this.context.bodyElement.getBoundingClientRect()
    // 全程用 visual 坐标算位置/尺寸，最后才 / posZ 折成 style 单位——这样跨浏览器统一：
    // Chromium (posZ=actualZoom) 和 WebKit (posZ=1) 都自动得到正确的 style.left。
    // sizeZ 单独应用到 style.width / style.height（WebKit 上可能跟 posZ 不一致）。
    // colWidths 是 layout 值，需要 × actualZoom 折成 visual 才能跟 BCR (visual) 相加。
    const actualZoom = this.context.fullscreenZoom

    const layoutLeftOffset = this.colLeftOffset(closure.start, colWidths)
    const layoutWidth = colWidths.slice(closure.start, closure.start + closure.count).reduce((a, b) => a + b, 0)
    const visualLeftOffset = layoutLeftOffset * actualZoom
    const visualW = layoutWidth * actualZoom
    const visualH = this.context.visualDistanceFromBcr(tbodyRect.height)
    const visualDistanceToTbody = this.context.visualDistanceFromBcr(tbodyRect.left - wrapperRect.left)

    // 抓拍每行的源 cell ID 数组，drag end 时用作协同兜底锚点。
    const rowBlocks = this.context.getChildrenBlocks()
    const anchorCellIdsByRow = rowBlocks.map(row =>
      row.childrenIds.slice(closure.start, closure.start + closure.count)
    )
    if (anchorCellIdsByRow.some(ids => ids.length !== closure.count)) return

    this.context.colState = {
      fromIndex: closure.start,
      count: closure.count,
      targetIndex: closure.start,
      dropLineLeft: this.context.stylePositionFromVisualDistance(visualDistanceToTbody),
      previewLeft: this.context.stylePositionFromVisualDistance(visualDistanceToTbody + visualLeftOffset),
      previewWidth: this.context.styleSizeFromVisualDistance(visualW),
      previewHeight: this.context.styleSizeFromVisualDistance(visualH),
      previewVisualWidth: visualW,
      anchorCellIdsByRow,
    }
    this.context.hideMenu()
    this.context.hoverVisible = false
    this.context.scheduleEdgeControls()
    this.context.markForCheck()
  }

  onColReorderMove(evt: ColReorderMoveEvent) {
    if (!this.context.colState) return
    const wrapperRect = this.context.wrapperElement.getBoundingClientRect()
    const actualZoom = this.context.fullscreenZoom
    const { fromIndex, count, previewVisualWidth } = this.context.colState
    const { targetIndex, dropLineLeft } = this.computeColDropTarget(evt.cursorX, wrapperRect, fromIndex, count, actualZoom)
    // 用 visualW 做 cursor centering，跟 row reorder 同理（避免 sizeZ ≠ posZ 时中心偏移）。
    const cursorDistance = evt.cursorX - wrapperRect.left
    const previewLeft = this.context.stylePositionFromVisualDistance(cursorDistance - previewVisualWidth / 2)

    this.context.colState = {
      ...this.context.colState,
      targetIndex,
      dropLineLeft,
      previewLeft,
    }
    this.context.markForCheck()
  }

  onColReorderEnd(evt: ColReorderEndEvent) {
    this.context.scheduleEdgeControls()
    const state = this.context.colState
    this.context.colState = null
    this.context.markForCheck()
    if (!state || !evt.commit) return

    const { fromIndex, count, targetIndex, anchorCellIdsByRow } = state
    if (targetIndex >= fromIndex && targetIndex <= fromIndex + count) return

    // 协同兜底：实表统一委托 TableCommandService（读 live Yjs 并二次校验合并边界），
    // 无模型图的最小化测试 mock 回退原有锚点路径。
    if (TableModelGrid.fromLiveDoc(this.context.doc, this.context.id)?.isStructurallyUsable) {
      TableCommandService.reorderColumns(
        this.context.doc,
        this.context.id,
        anchorCellIdsByRow,
        fromIndex,
        targetIndex,
      );
    } else {
      this.context.doc.crud.transact(() => {
        const rows = this.context.getChildrenBlocks()
        if (rows.length !== anchorCellIdsByRow.length) return // 行数被远端改了

        const liveFromIndices: number[] = []
        for (let r = 0; r < rows.length; r++) {
          const anchors = anchorCellIdsByRow[r]
          const cellIds = rows[r].childrenIds
          const liveFrom = cellIds.indexOf(anchors[0])
          if (liveFrom < 0) return // 该行的源段被远端删除
          for (let c = 0; c < anchors.length; c++) {
            if (cellIds[liveFrom + c] !== anchors[c]) return // 该行源段被打散
          }
          liveFromIndices.push(liveFrom)
        }

        const baseDrift = liveFromIndices[0] - fromIndex
        // 所有行漂移量必须一致——否则各行列数不齐，整张表已经不是合法的矩形。
        if (liveFromIndices.some(f => f - fromIndex !== baseDrift)) return

        const liveFromIndex = liveFromIndices[0]
        const liveTargetIndex = targetIndex + baseDrift
        const liveColCount = rows[0]?.childrenIds.length ?? 0
        if (liveTargetIndex < 0 || liveTargetIndex > liveColCount) return
        if (liveTargetIndex >= liveFromIndex && liveTargetIndex <= liveFromIndex + count) return
        const adjustedTarget = liveTargetIndex > liveFromIndex + count
          ? liveTargetIndex - count
          : liveTargetIndex

        // 先校验 colWidths（与 cell 段长度一致）；不通过则在改任何块之前 abort，
        // 避免「cells 已移动但 widths 没动」的半应用。
        const widths = [...(this.context.colWidths || [])]
        if (liveFromIndex + count > widths.length) return

        rows.forEach((row, r) => {
          this.context.doc.crud.moveBlocks(row.id, liveFromIndices[r], count, row.id, adjustedTarget)
        })
        const moving = widths.splice(liveFromIndex, count)
        widths.splice(adjustedTarget, 0, ...moving)
        this.context.updateProps({ colWidths: widths })
      })
    }

    this.context.activeColRange = [-1, -1]
    this.context.clearSelected()
    this.context.clearActiveRanges()
    this.context.clearActiveCellsRange()
    this.context.hideMenu()
  }

  /**
     * Expand a row range to the smallest superset that no rowspan crosses.
     * Iterates until stable: if any cell inside the range has its merge source
     * above `start`, pull `start` down; if any source inside the range has
     * rowspan extending past `end`, push `end` down. Works for any count ≥ 1.
     */
  computeRowClosure(fromIndex: number, count: number): { start: number, count: number } {
    const rows = this.context.getChildrenBlocks()
    const rowCount = rows.length
    const colCount = this.context.colLength
    if (!rowCount || !colCount) return { start: fromIndex, count }

    const matrix = buildCellMatrix(rows, rowCount, colCount)
    let start = Math.max(0, Math.min(fromIndex, rowCount - 1))
    let end = Math.max(start + 1, Math.min(fromIndex + count, rowCount))

    let changed = true
    while (changed) {
      changed = false
      for (let r = start; r < end; r++) {
        for (let c = 0; c < colCount; c++) {
          const info = matrix[r][c]
          if (!info) continue
          if (info.sourceRow < start) {
            start = info.sourceRow
            changed = true
          }
          if (info.sourceRow === r && info.sourceCol === c) {
            const span = info.cell.props.rowspan || 1
            if (r + span > end) {
              end = r + span
              changed = true
            }
          }
        }
      }
    }
    return { start, count: end - start }
  }

  /**
     * Given a raw targetIndex from cursor hit-testing, snap to the nearest
     * boundary that no rowspan crosses. A boundary i is valid iff for every
     * column c, no cell covering (i, c) has sourceRow < i (which would mean a
     * merge straddles i).
     */
  snapRowBoundary(targetIndex: number, cursorY: number, rows: HTMLElement[], matrix: CellMatrixEntry[][], colCount: number): number {
    const rowCount = rows.length
    if (targetIndex <= 0) return 0
    if (targetIndex >= rowCount) return rowCount

    const splitsMerge = (idx: number) => {
      if (idx <= 0 || idx >= rowCount) return false
      for (let c = 0; c < colCount; c++) {
        const info = matrix[idx]?.[c]
        if (info && info.sourceRow < idx) return true
      }
      return false
    }

    if (!splitsMerge(targetIndex)) return targetIndex

    // Search up and down for the nearest valid boundary; pick the side the
    // cursor is physically closer to.
    let up = targetIndex
    while (up > 0 && splitsMerge(up)) up--
    let down = targetIndex
    while (down < rowCount && splitsMerge(down)) down++

    const upY = up === 0 ? rows[0].getBoundingClientRect().top : rows[up].getBoundingClientRect().top
    const downY = down === rowCount
      ? rows[rowCount - 1].getBoundingClientRect().bottom
      : rows[down].getBoundingClientRect().top

    const wrapperTop = this.context.wrapperElement.getBoundingClientRect().top
    const cursorYInBcr = wrapperTop + this.context.stylePositionFromVisualDistance(cursorY - wrapperTop) * this.context.zoomFactorForBcr()
    return Math.abs(cursorYInBcr - upY) <= Math.abs(cursorYInBcr - downY) ? up : down
  }

  computeRowDropTarget(
    cursorY: number,
    rows: HTMLElement[],
    wrapperRect: DOMRect,
    fromIndex: number,
    count: number,
  ): { targetIndex: number, dropLineTop: number } {
    const cursorYInBcr = wrapperRect.top + this.context.stylePositionFromVisualDistance(cursorY - wrapperRect.top) * this.context.zoomFactorForBcr()
    let targetIndex = rows.length
    for (let i = 0; i < rows.length; i++) {
      const rect = rows[i].getBoundingClientRect()
      if (cursorYInBcr < rect.top + rect.height / 2) {
        targetIndex = i
        break
      }
    }

    // Snap the raw hit to a boundary that doesn't split a rowspan.
    const colCount = this.context.colLength
    const rowBlocks = this.context.getChildrenBlocks()
    const matrix = buildCellMatrix(rowBlocks, rowBlocks.length, colCount)
    targetIndex = this.snapRowBoundary(targetIndex, cursorY, rows, matrix, colCount)

    // Snap target inside source range to boundary (no-op position).
    if (targetIndex > fromIndex && targetIndex < fromIndex + count) {
      targetIndex = fromIndex
    }
    const dropLineTop = this.context.stylePositionFromBcrDistance(this.computeDropLineTop(rows, targetIndex) - wrapperRect.top)
    return { targetIndex, dropLineTop }
  }

  computeDropLineTop(rows: HTMLElement[], targetIndex: number): number {
    if (targetIndex >= rows.length) {
      const last = rows[rows.length - 1].getBoundingClientRect()
      return last.bottom
    }
    return rows[targetIndex].getBoundingClientRect().top
  }

  /** Sum of col widths before `colIdx` — used as x-offset from tbody left edge. */
  colLeftOffset(colIdx: number, colWidths: number[]): number {
    let x = 0
    for (let i = 0; i < colIdx; i++) x += colWidths[i] || 0
    return x
  }

  /**
     * Column analog of `computeRowClosure`. Expands range until no colspan
     * crosses the boundary. Iterates until stable.
     */
  computeColClosure(fromIndex: number, count: number): { start: number, count: number } {
    const rows = this.context.getChildrenBlocks()
    const rowCount = rows.length
    const colCount = this.context.colLength
    if (!rowCount || !colCount) return { start: fromIndex, count }

    const matrix = buildCellMatrix(rows, rowCount, colCount)
    let start = Math.max(0, Math.min(fromIndex, colCount - 1))
    let end = Math.max(start + 1, Math.min(fromIndex + count, colCount))

    let changed = true
    while (changed) {
      changed = false
      for (let c = start; c < end; c++) {
        for (let r = 0; r < rowCount; r++) {
          const info = matrix[r][c]
          if (!info) continue
          if (info.sourceCol < start) {
            start = info.sourceCol
            changed = true
          }
          if (info.sourceRow === r && info.sourceCol === c) {
            const span = info.cell.props.colspan || 1
            if (c + span > end) {
              end = c + span
              changed = true
            }
          }
        }
      }
    }
    return { start, count: end - start }
  }

  snapColBoundary(
    targetIndex: number,
    cursorX: number,
    colWidths: number[],
    matrix: CellMatrixEntry[][],
    rowCount: number,
    wrapperRect: DOMRect,
    tbodyLeft: number,
    actualZoom: number = 1,
  ): number {
    const colCount = colWidths.length
    if (targetIndex <= 0) return 0
    if (targetIndex >= colCount) return colCount

    const splitsMerge = (idx: number) => {
      if (idx <= 0 || idx >= colCount) return false
      for (let r = 0; r < rowCount; r++) {
        const info = matrix[r]?.[idx]
        if (info && info.sourceCol < idx) return true
      }
      return false
    }

    if (!splitsMerge(targetIndex)) return targetIndex

    let up = targetIndex
    while (up > 0 && splitsMerge(up)) up--
    let down = targetIndex
    while (down < colCount && splitsMerge(down)) down++

    // 比较 cursor 跟两个候选边界哪个更近，要统一到同一坐标系。
    // clientX 是 visual viewport 坐标；部分 WKWebView 下 BCR 距离可能是 layout 坐标，
    // 所以先转成 BCR 坐标差，再折成 colWidths 使用的 layout 坐标。
    const cursorLayoutFromWrapper = (cursorX - wrapperRect.left) / actualZoom
    const tbodyLayoutFromWrapper = this.context.layoutDistanceFromBcr(tbodyLeft - wrapperRect.left)
    const cursorInLocal = cursorLayoutFromWrapper - tbodyLayoutFromWrapper
    const upLocal = this.colLeftOffset(up, colWidths)
    const downLocal = this.colLeftOffset(down, colWidths)

    return Math.abs(cursorInLocal - upLocal) <= Math.abs(cursorInLocal - downLocal) ? up : down
  }

  /**
     * @param actualZoom 当前 CSS zoom 实际值（不是 posZ）；用于 visual ↔ layout 互转。
     *                   dropLineLeft 的 / posZ 折算单独在末尾应用。
     */
  computeColDropTarget(
    cursorX: number,
    wrapperRect: DOMRect,
    fromIndex: number,
    count: number,
    actualZoom: number = 1,
  ): { targetIndex: number, dropLineLeft: number } {
    const colWidths = this.context.layoutColumnWidths || []
    const colCount = colWidths.length
    const tbodyRect = this.context.bodyElement.getBoundingClientRect()
    const tbodyLeft = tbodyRect.left

    // 把 cursor 从 viewport visual 坐标折算成 tbody 内部 layout 坐标（colWidths 累加单位）。
    // 部分 WKWebView 下 BCR 自身不乘 zoom，直接用 visual/BCR 差值会把坐标放大一倍。
    const cursorLayoutFromWrapper = (cursorX - wrapperRect.left) / actualZoom
    const tbodyLayoutFromWrapper = this.context.layoutDistanceFromBcr(tbodyLeft - wrapperRect.left)
    const cursorInLocal = cursorLayoutFromWrapper - tbodyLayoutFromWrapper

    // Walk cumulative widths and find which column mid-point the cursor passed.
    let acc = 0
    let targetIndex = colCount
    for (let i = 0; i < colCount; i++) {
      const w = colWidths[i] || 0
      if (cursorInLocal < acc + w / 2) {
        targetIndex = i
        break
      }
      acc += w
    }

    // Snap to merge-safe boundary.
    const rows = this.context.getChildrenBlocks()
    const matrix = buildCellMatrix(rows, rows.length, colCount)
    targetIndex = this.snapColBoundary(targetIndex, cursorX, colWidths, matrix, rows.length, wrapperRect, tbodyLeft, actualZoom)

    if (targetIndex > fromIndex && targetIndex < fromIndex + count) {
      targetIndex = fromIndex
    }

    // dropLineLeft 给 inline style 用：先在 visual 坐标算出列边界相对 wrapper 的偏移，
    // 再按实际 position 渲染语义折成 style.left 单位。
    const layoutOffset = this.colLeftOffset(targetIndex, colWidths)
    const visualOffset = layoutOffset * actualZoom
    const visualDistance = this.context.visualDistanceFromBcr(tbodyLeft - wrapperRect.left)
    const dropLineLeft = this.context.stylePositionFromVisualDistance(visualDistance + visualOffset)
    return { targetIndex, dropLineLeft }
  }
}
