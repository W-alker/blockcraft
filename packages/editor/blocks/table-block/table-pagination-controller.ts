import {
  EditableBlockComponent,
  resolveBlockPolicy
} from "../../framework";
import {
  applyInlinePaginationGaps,
  clearInlinePaginationGaps
} from "../../framework/block-std/inline/runtime/inline-pagination-access";
import {
  TablePaginationGeometry,
  TablePaginationMeasureOptions
} from "../../framework/modules/pagination/view/table-pagination-access";
import {
  TableModelGrid
} from "../../framework/modules/table";
import { getElementVisualRect } from "../../framework/utils/visual-rect";
import { buildCellMatrix } from "./callback";
import { TableCellBlockComponent } from "./table-cell.block";
import type { TablePaginationBreak, TablePaginationContext } from "./table-pagination-context";
import { buildPaginationSpacer, buildTablePaginationMask, PG_CONTINUATION_MASTER_ATTR } from "./table-pagination-dom";
import { TablePaginationMeasurer } from "./table-pagination-measurer";

interface TableCellFlowBlockOffsetSnapshot {
  value: string
  priority: string
}

interface TableCellFlowRuntimeGap {
  offset: number
  height: number
  backdropOffset: number
  backdropHeight: number
}

interface TableCellFlowAnchorOwner {
  rowId: string
  rowElement: Element | null
}

function shallowEqualNumberRecord(a: Record<string, number>, b: Record<string, number>): boolean {
  const ka = Object.keys(a)
  const kb = Object.keys(b)
  if (ka.length !== kb.length) return false
  return ka.every(k => a[k] === b[k])
}

/** @internal 统一持有分页投影、续片与恢复记录，不写入模型、Undo 或协同数据。 */
export class TablePaginationController {
  private readonly measurer: TablePaginationMeasurer;
  constructor(private readonly context: TablePaginationContext) {
    this.measurer = new TablePaginationMeasurer(context, (height, rows) => this._syncNestedAtomicLocks(height, rows));
  }

  getContinuations(cell: TableCellBlockComponent): readonly TableCellBlockComponent[] | undefined {
    return this._continuationsOf.get(cell);
  }

  releaseNormalFlowGeometry(): void { this._normalFlowPaginationGeometry = null; }

  /** 视图层分页断点沿用组件的受保护字段，不另存副本，也不写 Yjs/Undo。 */
  get pageBreakGaps(): Record<string, number> { return this.context.pageBreakGaps; }
  set pageBreakGaps(value: Record<string, number>) { this.context.pageBreakGaps = value; }

  /**
     * 上次重建占位行/续页表头克隆时的「视图结构签名」（列数 + 表头行 DOM）。占位行 colspan 和表头克隆是
     * **快照**，依赖列数与表头内容；这些变化不改页缝 gap，若只看 gapsChanged 重建会漏掉——加列后克隆/占位行
     * 仍是旧列数 → 错位。签名变化时强制重建。
     */
  private _pageBreakSig = ''

  /** 当前超高单元格投影；块锚点用可逆 margin，文字锚点用零模型长度 Inline 投影。 */
  private _cellFlowSig = ''

  private _cellFlowBlockOffsets = new Map<HTMLElement, TableCellFlowBlockOffsetSnapshot>()

  private _cellFlowMasks = new Set<HTMLElement>()

  private _cellFlowClip?: { element: HTMLElement; value: string; priority: string }

  private _cellFlowRuntimes = new Set<object>()

  /** Same-signature health check; bounded by the number of actual continuations. */
  private _cellFlowRuntimeGaps = new Map<object, TableCellFlowRuntimeGap[]>()

  private _cellFlowAnchorOwners = new Map<HTMLElement, TableCellFlowAnchorOwner>()

  private _lastPaginationBreaks: TablePaginationBreak[] = []

  /**
     * 全屏是连续表格编辑视角：纸张 backdrop 已被隔离，表格内部的 spacer / inline gap /
     * flow mask 若继续投影，只会留下没有页面上下文的灰带和错位手柄。暂停期间仍接收并
     * 记录分页引擎的最新断点，退出全屏后一次性重放，普通流与分页状态均不丢失。
     */
  private _paginationProjectionSuspended = false

  private _appliedPaginationBreakSig = ''

  private _appliedPaginationGrid: TableModelGrid | null = null

  private _nestedAtomicLocks = new Set<HTMLElement>()

  /**
     * 全屏是纯视图 overlay，不能让 fixed/padding/zoom 后的 DOM 尺寸污染分页 GeometryIndex。
     * 进入前保留最后一份普通流自然几何；全屏期间所有分页测量复用该快照。
     */
  private _normalFlowPaginationGeometry: TablePaginationGeometry | null = null

  /** 当前被分页拆分（视图层覆盖 rowspan/display）的单元格，供下一轮整体还原。 */
  private _splitCells = new Set<TableCellBlockComponent>()

  /**
     * 合并源单元格 → 其被 un-hide 的「续段」单元格（视图层跨页拆分产物）。
     * 用于把 `.selected` 高亮镜像到续段上：否则一个被拆到两页的合并单元格只有上半段
     * 高亮、下半段（续段）不亮，看起来「半选中」——违反「同一数据同一视觉」。纯视图态，
     * 每次 applyPaginationBreaks 重建。
     */
  private _continuationsOf = new Map<TableCellBlockComponent, TableCellBlockComponent[]>()

  getGeometry(
    options?: TablePaginationMeasureOptions,
  ): TablePaginationGeometry {
    // 全屏 DOM 的 fixed box、64px padding 和用户 zoom 都不是文档流几何。
    // 若把它们送进分页引擎，退出时会先恢复分页投影、再恢复 viewport anchor，
    // 与虚拟化自己的 anchor transaction 形成多帧互相修正。
    if (this.context.isFullscreen && this._normalFlowPaginationGeometry) {
      return this._normalFlowPaginationGeometry
    }

    const geometry = this._measurePaginationGeometryWithoutFullscreen(options)
    if (!this.context.isFullscreen) {
      this._normalFlowPaginationGeometry = geometry
    }
    return geometry
  }

  captureNormalFlowGeometry(): void {
    if (this._normalFlowPaginationGeometry || !this.context.hostElement?.isConnected) return
    this._normalFlowPaginationGeometry = this._measurePaginationGeometryWithoutFullscreen()
  }

  private _measurePaginationGeometryWithoutFullscreen(
    options?: TablePaginationMeasureOptions,
  ): TablePaginationGeometry {
    if (
      this._splitCells.size > 0
      || this._cellFlowBlockOffsets.size > 0
      || this._cellFlowMasks.size > 0
    ) {
      const snapshot = [...this._lastPaginationBreaks]
      this.applyBreaks([]) // 清空：合并单元格还原成整体、移除占位行/续页表头克隆
      try {
        return this.measurer.measureNaturalGeometry(options)
      } finally {
        this.applyBreaks(snapshot) // 恢复拆分态（含 spacer/clone/续段高亮镜像）
      }
    }
    return this.measurer.measureNaturalGeometry(options)
  }

  applyBreaks(breaks: TablePaginationBreak[]): void {
    if (!this.context.tableBody) return
    this._lastPaginationBreaks = [...breaks]
    if (this._paginationProjectionSuspended) return
    this._renderPaginationBreaks(breaks)
  }

  /**
     * 只更新表格 DOM 的分页投影，不改 `_lastPaginationBreaks`。全屏切换用它清除/恢复
     * 纯视图节点，避免清除动作把待恢复的最新断点覆盖成空数组。
     */
  private _renderPaginationBreaks(breaks: TablePaginationBreak[]): void {
    if (!this.context.tableBody) return
    const breakSig = JSON.stringify(breaks)
    const modelGrid = this.context.getModelGrid()
    const cellFlowBreaks = breaks.filter(
      (value): value is Extract<TablePaginationBreak, { kind: 'cell-flow' }> =>
        'kind' in value && value.kind === 'cell-flow',
    )
    // 同一模型投影 + 同一断点的 ResizeObserver 反馈轮次无需再构建 row map、
    // 拆分矩阵或触碰 DOM。表头克隆目前禁用；若恢复，则 rowHead 仍走完整签名校验。
    if (
      !this.context.rowHead
      && breakSig === this._appliedPaginationBreakSig
      && modelGrid !== null
      && modelGrid === this._appliedPaginationGrid
    ) {
      // InlineRuntime revokes its zero-model marker before text mutations.
      // Numeric breaks can remain identical, so the table-level cache still
      // has to run the bounded cell-flow health check before returning.
      this._applyCellFlowProjection(cellFlowBreaks)
      return
    }
    this.context.invalidateColumnResizeHandle()
    const rowBreaks = breaks.filter(
      (value): value is { beforeRowId: string; gap: number } =>
        !('kind' in value),
    )
    const next: Record<string, number> = {}
    for (const b of rowBreaks) {
      if (b.gap > 0) next[b.beforeRowId] = b.gap
    }
    const gapsChanged = !shallowEqualNumberRecord(this.pageBreakGaps, next)

    const rowBlocks = this.context.getRows()
    const rowElById = new Map<string, HTMLElement>()
    const indexById = new Map<string, number>()
    rowBlocks.forEach((rowBlock, i) => {
      if (rowBlock.hostElement) rowElById.set(rowBlock.id, rowBlock.hostElement)
      indexById.set(rowBlock.id, i)
    })

    const breakIndices: number[] = []
    for (const rowId of Object.keys(next)) {
      const idx = indexById.get(rowId)
      if (idx !== undefined && idx > 0) breakIndices.push(idx)
    }
    breakIndices.sort((a, b) => a - b)

    // 合并单元格拆分：每次都按「当前合并结构」重算还原——合并/取消合并可能改了 rowspan 结构
    // 却没改页缝 gap（不触发 spacer 重建），故不能放进下面的 gap 早退里。开销仅落在真正被拆的表格上。
    this._clearCellOverrides()
    const cachedRowspans = this.measurer.getCachedRowspans(modelGrid)
    if (breakIndices.length > 0 && cachedRowspans?.length !== 0) {
      this._splitMergedCellsAtBreaks(rowBlocks, breakIndices)
    }

    // 占位行 + 续页重复表头 DOM：在断点集合（gap）变化时重建——避免每次重算都删/插造成滚动抖动。
    // 但占位行 colspan / 表头克隆是快照、依赖**列数 + 表头内容**，这些变化不改 gap；故再加一道「视图结构签名」
    // （列数 + 表头行 innerHTML）：签名变化（加/删列、改表头）时也强制重建，否则克隆/占位行停留在旧列数 → 错位。
    const headerRowEl = this.context.rowHead ? rowBlocks[0]?.hostElement ?? null : null
    const viewSig = `${this.context.colLength}|${headerRowEl ? headerRowEl.innerHTML : ''}`
    if (gapsChanged || viewSig !== this._pageBreakSig) {
      this.context.tableBody.querySelectorAll(':scope > tr.bc-pagination-spacer, :scope > tr.bc-pagination-header-clone')
        .forEach(el => el.remove())
      // 带表头（rowHead）的表格：每个续页顶部（占位行之后、断点行之前）重复一份表头克隆。
      for (const [rowId, gap] of Object.entries(next)) {
        const rowEl = rowElById.get(rowId)
        if (!rowEl) continue
        this.context.tableBody.insertBefore(buildPaginationSpacer(gap, this.context.colLength), rowEl)
        // [临时禁用 2026-06-30] 续页重复表头复制 bug 较多，先关掉。恢复：取消下面三行注释。
        // if (headerRowEl && headerRowEl !== rowEl) {
        //   this.context.tableBody.insertBefore(buildPaginationHeaderClone(headerRowEl), rowEl)
        // }
      }
      this.pageBreakGaps = next
      this._pageBreakSig = viewSig
    }

    this._applyCellFlowProjection(cellFlowBreaks)
    this.context.markRowBarForCheck()
    this._appliedPaginationBreakSig = breakSig
    this._appliedPaginationGrid = modelGrid
  }

  setProjectionSuspended(suspended: boolean): void {
    if (this._paginationProjectionSuspended === suspended) return
    this._paginationProjectionSuspended = suspended
    if (!this.context.tableBody) return
    this._renderPaginationBreaks(suspended ? [] : this._lastPaginationBreaks)
  }

  private _applyCellFlowProjection(
    breaks: Array<Extract<TablePaginationBreak, { kind: 'cell-flow' }>>,
  ): void {
    const signature = JSON.stringify(breaks)
    if (!breaks.length) {
      this._clearCellFlowProjection()
      return
    }

    // Preserve the old O(continuations) hot path. Inline model mutations revoke
    // their markers without changing numeric breaks, so a signature match must
    // still re-apply runtime gaps and verify the small set of published owners.
    if (signature === this._cellFlowSig) {
      const projectionStillMatches = [...this._cellFlowBlockOffsets.keys()]
        .every(target => target.isConnected)
        && [...this._cellFlowAnchorOwners].every(([cellHost, owner]) => {
          if (!cellHost.isConnected) return false
          const currentRow = cellHost.closest('tr')
          if (currentRow !== owner.rowElement) return false
          const currentRowId = currentRow?.getAttribute('data-block-id')
          return !currentRowId || currentRowId === owner.rowId
        })
        && this._cellFlowMasks.size === breaks.length
        && [...this._cellFlowMasks].every(mask =>
          mask.isConnected && mask.parentElement === this.context.tableWrapper)
      if (projectionStillMatches) {
        for (const [runtime, gaps] of this._cellFlowRuntimeGaps) {
          if (!applyInlinePaginationGaps(runtime, gaps)) {
            this._clearCellFlowProjection()
            return
          }
        }
        return
      }
      this._clearCellFlowProjection()
    }

    const rows = this.context.getRows()
    const cellsByRow = new Map<string, Map<string, TableCellBlockComponent>>()
    for (const row of rows) {
      const cells = new Map<string, TableCellBlockComponent>()
      for (const block of row.getChildrenBlocks()) {
        if (block instanceof TableCellBlockComponent) cells.set(block.id, block)
      }
      cellsByRow.set(row.id, cells)
    }
    const runtimeGaps = new Map<object, TableCellFlowRuntimeGap[]>()
    const blockOffsets = new Map<HTMLElement, {
      offset: number
      wrapper: HTMLElement
      previous: HTMLElement | null
    }>()
    const anchorOwners = new Map<HTMLElement, TableCellFlowAnchorOwner>()

    for (const pageBreak of breaks) {
      // A flow mask and every continuation gap are one visual transaction.
      // Model/DOM updates can temporarily invalidate a measured row or anchor;
      // publishing only the mask would cover still-unprojected cell content.
      const rowCells = cellsByRow.get(pageBreak.rowId)
      if (!rowCells) {
        this._clearCellFlowProjection()
        return
      }
      for (const gap of pageBreak.cells) {
        const cell = rowCells.get(gap.cellId)
        if (!cell) {
          this._clearCellFlowProjection()
          return
        }
        const cellHost = cell.hostElement
        if (!(cellHost instanceof HTMLElement) || !cellHost.isConnected) {
          this._clearCellFlowProjection()
          return
        }
        anchorOwners.set(cellHost, {
          rowId: pageBreak.rowId,
          rowElement: cellHost.closest('tr'),
        })
        const children = cell.getChildrenBlocks()
        const anchor = gap.anchor

        if (anchor.kind === 'text') {
          const editable = children.find(child => child.id === anchor.blockId)
          if (!(editable instanceof EditableBlockComponent)) {
            this._clearCellFlowProjection()
            return
          }
          const runtime = editable.runtime
          const list = runtimeGaps.get(runtime) ?? []
          list.push({
            offset: anchor.offset,
            height: gap.gap,
            backdropOffset: gap.backdropOffset,
            backdropHeight: gap.backdropHeight,
          })
          runtimeGaps.set(runtime, list)
          continue
        }

        if (anchor.kind === 'cell-end') continue
        const wrapper = cell.hostElement.querySelector<HTMLElement>(
          ':scope > .table-cell__children-wrapper',
        )
        if (!wrapper) {
          this._clearCellFlowProjection()
          return
        }
        const target = anchor.kind === 'block'
          ? children.find(child => child.id === anchor.blockId)?.hostElement ?? null
          : children[0]?.hostElement ?? wrapper.firstElementChild
        if (!(target instanceof HTMLElement)) {
          this._clearCellFlowProjection()
          return
        }
        const childIndex = children.findIndex(child => child.hostElement === target)
        const previous = childIndex > 0
          ? children[childIndex - 1]?.hostElement ?? null
          : null
        const current = blockOffsets.get(target)
        if (current) {
          current.offset += gap.gap
        } else {
          blockOffsets.set(target, { offset: gap.gap, wrapper, previous })
        }
      }
    }

    this._clearCellFlowProjection()

    // 先批量读取自然 margin，再批量写入，避免 read/write 交错触发布局抖动。
    // 块边界只需要把锚点及其后续内容下推；直接复用真实块的 margin，不再向
    // contenteditable 单元格注入可见占位节点。分页占位统一从 table 绘制层扣除。
    const offsets = [...blockOffsets]
    const measured = offsets.map(([target, { offset, wrapper, previous }]) => ({
      target,
      offset,
      wrapper,
      previous,
      naturalDistance: target.getBoundingClientRect().top - (previous
        ? previous.getBoundingClientRect().bottom
        : wrapper.getBoundingClientRect().top),
      marginTop: Number.parseFloat(
        target.ownerDocument.defaultView?.getComputedStyle(target).marginTop ?? '',
      ) || 0,
    }))
    for (const { target, offset, marginTop } of measured) {
      this._cellFlowBlockOffsets.set(target, {
        value: target.style.getPropertyValue('margin-top'),
        priority: target.style.getPropertyPriority('margin-top'),
      })
      target.style.setProperty('margin-top', `${marginTop + offset}px`, 'important')
    }
    // 相邻 Block 的上下 margin 会折叠。仅做 `natural margin + offset` 会吞掉
    // 原本由前一块 margin-bottom 提供的间距，导致每个 Block 边界少推进几像素，
    // 多页后累积漂移。统一写完后批量读一次真实位移，再校正到精确 offset。
    const projectedDistances = measured.map(({ target, wrapper, previous }) =>
      target.getBoundingClientRect().top - (previous
        ? previous.getBoundingClientRect().bottom
        : wrapper.getBoundingClientRect().top),
    )
    measured.forEach(({ target, offset, naturalDistance, marginTop }, index) => {
      const correction = offset - (projectedDistances[index] - naturalDistance)
      if (Math.abs(correction) <= 0.01) return
      target.style.setProperty(
        'margin-top',
        `${marginTop + offset + correction}px`,
        'important',
      )
    })

    for (const [runtime, gaps] of runtimeGaps) {
      if (!applyInlinePaginationGaps(runtime, gaps)) {
        this._clearCellFlowProjection()
        return
      }
      this._cellFlowRuntimes.add(runtime)
    }

    const table = this.context.tableWrapper.querySelector<HTMLElement>('table')
    if (!table) {
      this._clearCellFlowProjection()
      return
    }
    const tableTopFromHost = this.context.stylePositionFromBcrDistance(
      table.getBoundingClientRect().top
      - this.context.hostElement.getBoundingClientRect().top,
    )
    // 与填写区相同：扣除完整占位带，透出页眉页脚、页边距及真实纸张阴影。
    // 有限的视口外轮廓保留边框外侧绘制；行列控件仍在 table 的兄弟层，不参与裁切。
    const start = '-100vmax'
    const end = 'calc(100% + 100vmax)'
    const origin = `${start} ${start}`
    const clipPoints = [origin, `${end} ${start}`, `${end} ${end}`, `${start} ${end}`, origin]
    for (const pageBreak of breaks) {
      const top = pageBreak.mask.top - tableTopFromHost
      const bottom = top + Math.max(0, pageBreak.mask.height)
      clipPoints.push(`${start} ${top}px`, `${start} ${bottom}px`,
        `${end} ${bottom}px`, `${end} ${top}px`, `${start} ${top}px`, origin)
      const mask = buildTablePaginationMask(
        pageBreak.mask,
        table,
        table.offsetTop + pageBreak.mask.top - tableTopFromHost,
      )
      this.context.tableWrapper.appendChild(mask)
      this._cellFlowMasks.add(mask)
    }
    this._cellFlowClip = {
      element: table,
      value: table.style.getPropertyValue('clip-path'),
      priority: table.style.getPropertyPriority('clip-path'),
    }
    table.style.setProperty('clip-path', `polygon(evenodd,${clipPoints.join(',')})`)
    this._cellFlowRuntimeGaps = new Map(
      [...runtimeGaps].map(([runtime, gaps]) => [
        runtime,
        gaps.map(gap => ({ ...gap })),
      ]),
    )
    this._cellFlowAnchorOwners = anchorOwners
    this._cellFlowSig = signature
  }

  private _clearCellFlowProjection(): void {
    if (this._cellFlowClip) {
      const { element, value, priority } = this._cellFlowClip
      if (value) element.style.setProperty('clip-path', value, priority)
      else element.style.removeProperty('clip-path')
      this._cellFlowClip = undefined
    }
    for (const runtime of this._cellFlowRuntimes) clearInlinePaginationGaps(runtime)
    this._cellFlowRuntimes.clear()
    for (const [target, snapshot] of this._cellFlowBlockOffsets) {
      if (snapshot.value) {
        target.style.setProperty('margin-top', snapshot.value, snapshot.priority)
      } else {
        target.style.removeProperty('margin-top')
      }
    }
    this._cellFlowBlockOffsets.clear()
    for (const mask of this._cellFlowMasks) mask.remove()
    this._cellFlowMasks.clear()
    this._cellFlowRuntimeGaps.clear()
    this._cellFlowAnchorOwners.clear()
    this._cellFlowSig = ''
  }

  /**
     * 对每个被 `breakIndices` 跨越的竖向合并单元格做视图层拆分（Word 式）：
     * 源单元格 rowspan 缩到第一个断点，之后每段在断点行 un-hide 一个续段单元格（空、接续合并）。
     * 续段单元格 = 该断点行在源列的占位（display:none）单元格——矩形网格里它一定存在。
     */
  private _splitMergedCellsAtBreaks(rowBlocks: BlockCraft.BlockComponent[], breakIndices: number[]): void {
    if (!breakIndices.length) return
    const colCount = this.context.colLength
    if (!colCount) return
    const matrix = buildCellMatrix(rowBlocks, rowBlocks.length, colCount)

    for (let s = 0; s < rowBlocks.length; s++) {
      for (let c = 0; c < colCount; c++) {
        const info = matrix[s]?.[c]
        if (!info || info.sourceRow !== s || info.sourceCol !== c) continue // 只在合并源处理一次
        const span = info.cell.props.rowspan || 1
        if (span <= 1) continue
        const crossing = breakIndices.filter(b => b > s && b < s + span)
        if (!crossing.length) continue

        const colspan = info.cell.props.colspan || 1
        const segStarts = [s, ...crossing]
        const segEnds = [...crossing, s + span]
        const master = info.cell as TableCellBlockComponent
        // 段0：源单元格，rowspan 缩到第一个断点（仍带内容、本页）。缩到 1 行时置 null（移除 rowspan 属性，对齐模型约定）。
        const srcRowspan = segEnds[0] - s
        this._setCellOverride(master, { rowspan: srcRowspan > 1 ? srcRowspan : null })
        // 段1..：每个断点行的占位单元格 un-hide 成续段（空、接续下页）。
        // 续段是模型里 display:none 的「被覆盖」单元格，纯视觉接续。它保持可命中，
        // 但通过 master-id 代理 + contenteditable=false 只参与矩形选区，不允许编辑占位模型。
        const conts: TableCellBlockComponent[] = []
        for (let i = 1; i < segStarts.length; i++) {
          const contCell = rowBlocks[segStarts[i]]?.getChildrenByIndex(c) as TableCellBlockComponent | undefined
          if (!contCell) continue
          this._setCellOverride(
            contCell,
            { display: '', rowspan: segEnds[i] - segStarts[i], colspan },
            master.id,
          )
          conts.push(contCell)
        }
        if (conts.length) {
          this._continuationsOf.set(master, conts)
          // 若该合并源此刻正被选中，把高亮镜像到刚生成的续段上（分页在选区存活期间重算时）。
          if (this.context.isCellSelected(master)) {
            for (const c2 of conts) c2.hostElement?.classList.add('selected')
          }
        }
      }
    }
  }

  private _setCellOverride(
    cell: TableCellBlockComponent,
    render: { rowspan?: number | null; colspan?: number | null; display?: string | null },
    continuationMasterId?: string,
  ): void {
    cell.setPaginationRender(render)
    if (continuationMasterId && cell.hostElement) {
      // 必须可命中，table capture 才能把手势代理回 master；contenteditable=false
      // 与 user-select:none 保证代理 cell 本身不会被编辑或产生浏览器文本选区。
      cell.hostElement.style.pointerEvents = 'auto'
      cell.hostElement.style.userSelect = 'none'
      cell.hostElement.style.webkitUserSelect = 'none'
      cell.hostElement.setAttribute('contenteditable', 'false')
      cell.hostElement.setAttribute(PG_CONTINUATION_MASTER_ATTR, continuationMasterId)
    }
    this._splitCells.add(cell)
  }

  private _clearCellOverrides(): void {
    for (const cell of this._splitCells) {
      const host = cell.hostElement
      const wasContinuationProxy = host?.hasAttribute(PG_CONTINUATION_MASTER_ATTR) ?? false
      cell.setPaginationRender(null)
      if (host && wasContinuationProxy) {
        host.style.pointerEvents = ''
        host.style.userSelect = ''
        host.style.webkitUserSelect = ''
        host.removeAttribute('contenteditable')
        host.removeAttribute(PG_CONTINUATION_MASTER_ATTR)
      }
    }
    // 续段重新隐藏（display:none），去掉镜像上去的 `.selected`，避免残留到下次 un-merge。
    for (const conts of this._continuationsOf.values()) {
      for (const c of conts) c.hostElement?.classList.remove('selected')
    }
    this._continuationsOf.clear()
    this._splitCells.clear()
  }

  /** 清除全部分页占位行 + 还原拆分的合并单元格（分页关闭 / 组件销毁时调用）。 */
  clearBreaks(): void {
    this.applyBreaks([])
    this._clearNestedAtomicLocks()
  }

  private _syncNestedAtomicLocks(
    contentHeight: number,
    candidateRows: readonly BlockCraft.BlockComponent[],
  ): boolean {
    let changed = false
    if (!Number.isFinite(contentHeight) || contentHeight <= 0) {
      changed = this._nestedAtomicLocks.size > 0
      this._clearNestedAtomicLocks()
      return changed
    }

    // 已锁元素数量通常为 0 或个位数；只维护这部分，不重新扫描完整表格。
    for (const element of [...this._nestedAtomicLocks]) {
      if (element.isConnected && element.scrollHeight > contentHeight) continue
      element.classList.remove('bc-page-nested-height-locked')
      this._nestedAtomicLocks.delete(element)
      changed = true
    }

    for (const row of candidateRows) {
      for (const rawCell of row.getChildrenBlocks()) {
        if (!(rawCell instanceof TableCellBlockComponent)) continue
        for (const child of rawCell.getChildrenBlocks()) {
          const policy = resolveBlockPolicy({
            flavour: child.flavour,
            nodeType: child.nodeType,
          })
          const element = child.hostElement
          const natural = Math.max(element.offsetHeight, element.scrollHeight)
          if (natural <= contentHeight) continue
          const lineHeight = child instanceof EditableBlockComponent
            ? Number.parseFloat(getComputedStyle(child.containerElement).lineHeight)
            : 0
          const isIrreducibleEditable = Number.isFinite(lineHeight)
            && lineHeight > contentHeight
          if (!policy.capHeight && !isIrreducibleEditable) continue
          if (this._nestedAtomicLocks.has(element)) continue
          element.classList.add('bc-page-nested-height-locked')
          this._nestedAtomicLocks.add(element)
          changed = true
        }
      }
    }
    return changed
  }

  private _clearNestedAtomicLocks(): void {
    for (const element of this._nestedAtomicLocks) {
      element.classList.remove('bc-page-nested-height-locked')
    }
    this._nestedAtomicLocks.clear()
  }

  containsCellFlowMask(clientX: number, clientY: number): boolean {
    for (const mask of this._cellFlowMasks) {
      const rect = getElementVisualRect(mask)
      if (
        clientX >= rect.left
        && clientX <= rect.right
        && clientY >= rect.top
        && clientY <= rect.bottom
      ) {
        return true
      }
    }
    return false
  }

  destroy(): void {
    this._clearCellFlowProjection();
    this._clearNestedAtomicLocks();
    this.context.tableBody?.querySelectorAll(':scope > tr.bc-pagination-spacer, :scope > tr.bc-pagination-header-clone').forEach(el => el.remove());
    this._clearCellOverrides();
  }
}
