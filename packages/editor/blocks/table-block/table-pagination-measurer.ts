import {
  EditableBlockComponent
} from "../../framework";
import {
  measureInlinePaginationLineStarts
} from "../../framework/block-std/inline/runtime/inline-pagination-access";
import {
  planTableCellFlow,
  TableCellFlowInput,
  TableCellFlowPlan, TableCellFlowPlanningError, TableCellFlowPoint,
  TableFlowRowInput
} from "../../framework/modules/pagination/engine/table-cell-flow";
import {
  TableModelGrid
} from "../../framework/modules/table";
import { buildCellMatrix } from "./callback";
import { TableCellBlockComponent } from "./table-cell.block";
import type { TablePaginationMeasureContext } from "./table-pagination-context";
import { isPaginationViewRow } from "./table-pagination-dom";

const TABLE_PAGINATION_BOUNDARY_TOLERANCE = 2

/**
 * Extreme rich-cell tables must degrade to the existing atomic-row overflow
 * semantics before live pagination can monopolize the main thread. These are
 * view-planning budgets, not document/model limits.
 */
const TABLE_CELL_FLOW_MAX_PAGES_PER_ROW = 256

const TABLE_CELL_FLOW_MAX_CONTINUATIONS = 1024

const TABLE_CELL_FLOW_MAX_SAFE_ANCHORS = 2048

const TABLE_CELL_FLOW_MIN_LINE_SAMPLES = 64

const TABLE_CELL_FLOW_LINE_SAMPLES_PER_PAGE = 8

interface TableCellFlowMeasurementBudget {
  continuations: number
  safeAnchors: number
}

/** @internal 计算自然行几何与安全锚点；锁高由投影控制器协调，保留原两次测量上限。 */
export class TablePaginationMeasurer {
  constructor(
    private readonly context: TablePaginationMeasureContext,
    private readonly syncNestedAtomicLocks: (height: number, rows: readonly BlockCraft.BlockComponent[]) => boolean,
  ) { }

  /** rowspan 结构只随 TableModelGrid 冷路径失效；分页重算不再反复构建 Component 矩阵。 */
  private _paginationRowspanCache: {
    grid: TableModelGrid
    spans: Array<{ cellId: string; startRow: number; endRow: number }>
  } | null = null

  getCachedRowspans(grid: TableModelGrid | null) {
    return this._paginationRowspanCache?.grid === grid ? this._paginationRowspanCache.spans : null;
  }

  measureNaturalGeometry(options?: {
    contentHeight: number
    widowOrphanLines: number
  }, nestedLocksSettled = false): {
    naturalHeight: number
    headerHeight: number
    rows: Array<{ id: string; top: number; bottom: number; coveredFromAbove: boolean; coveredByContentMerge: boolean }>
    cellFlowPlan?: TableCellFlowPlan
  } {
    const host = this.context.hostElement
    const hostTop = host.getBoundingClientRect().top
    const rowBlocks = this.context.getRows()

    // 逐行判定「是否被上方 rowspan 覆盖」：边界被合并单元格跨越则不可在此切（否则会腰斩合并单元格）。
    // 并区分覆盖它的合并单元格**有没有内容**：带内容的合并单元格无法跨页拆（内容流不进空续段、必溢出），
    // 这类边界连 splitOffsets 都不收 → keep-together；空合并单元格仍可拆。
    const { covered, coveredByContent } = this._getPaginationRowCoverage(rowBlocks)

    // 表头高（rowHead 时 = 首行自然 border-box 高）；无表头为 0。供引擎预留续页重复表头空间。
    const rowHead = this.context.rowHead && rowBlocks.length > 0
    const headerHeight = rowHead ? (rowBlocks[0]?.hostElement?.offsetHeight ?? 0) : 0

    // 按 DOM 顺序遍历 tbody 的 <tr>：累计「视图行」（占位行 + 续页表头克隆）的**实际**高度作为 accGap，
    // 数据行的自然 top/bottom = DOM 位置 − accGap。用实际渲染高（而非估算）保证自然几何稳定、不形成测量反馈环
    // （估算与克隆实际高有几像素差时，切点会漂移 → computeTableBreaks 的 2px 匹配失败 → 断点反复加/删抖动）。
    const rows: Array<{ id: string; top: number; bottom: number; coveredFromAbove: boolean; coveredByContentMerge: boolean }> = []
    let accGap = 0
    let dataIdx = 0
    const trList = this.context.tableBody
      ? Array.from(this.context.tableBody.querySelectorAll(':scope > tr')) as HTMLElement[]
      : []
    for (const tr of trList) {
      if (isPaginationViewRow(tr)) { accGap += tr.offsetHeight; continue }
      const r = tr.getBoundingClientRect()
      rows.push({
        id: rowBlocks[dataIdx]?.id ?? (tr.getAttribute('data-block-id') ?? ''),
        // Pagination geometry is expressed in layout px (offsetHeight,
        // contentHeight). BCR is visual px under CSS zoom, so mixing it here
        // shifts cell-flow anchors away from the table mask at non-100% scale.
        top: this.context.layoutDistanceFromBcr(r.top - hostTop) - accGap,
        bottom: this.context.layoutDistanceFromBcr(r.bottom - hostTop) - accGap,
        coveredFromAbove: covered[dataIdx] ?? false,
        coveredByContentMerge: coveredByContent[dataIdx] ?? false,
      })
      dataIdx++
    }
    const refinedContentCoverage = this._refinePaginationContentMergeCoverage(
      rows,
      coveredByContent,
      hostTop,
    )
    rows.forEach((row, index) => {
      row.coveredByContentMerge = refinedContentCoverage[index] ?? false
    })
    const naturalHeight = host.offsetHeight - accGap
    if (options && naturalHeight > options.contentHeight) {
      const oversizedRows: BlockCraft.BlockComponent[] = []
      let previousBottom = 0
      for (let index = 0; index < rows.length; index++) {
        const row = rows[index]
        if (row.bottom - previousBottom > options.contentHeight && rowBlocks[index]) {
          oversizedRows.push(rowBlocks[index])
        }
        previousBottom = row.bottom
      }
      // 普通大表的每一行都远小于一页，不应为了极少见的巨大媒体/原子子块
      // 扫描所有 cell 并触发布局读取。只有已经超页的候选行才需要做局部锁高。
      // 若锁高改变了行几何，只额外测量一次稳定后的自然布局。
      const locksChanged = this.syncNestedAtomicLocks(
        options.contentHeight,
        oversizedRows,
      )
      if (locksChanged && !nestedLocksSettled) {
        return this.measureNaturalGeometry(options, true)
      }
    }
    const cellFlowPlan = options && naturalHeight > options.contentHeight
      ? this._buildCellFlowPlan(
        rows,
        rowBlocks,
        naturalHeight,
        hostTop,
        options,
      )
      : undefined
    return { naturalHeight, headerHeight, rows, cellFlowPlan }
  }

  private _getPaginationRowCoverage(rowBlocks: BlockCraft.BlockComponent[]): {
    covered: boolean[]
    coveredByContent: boolean[]
  } {
    const rowCount = rowBlocks.length
    const covered = new Array<boolean>(rowCount).fill(false)
    const coveredByContent = new Array<boolean>(rowCount).fill(false)
    const grid = this.context.getModelGrid()
    if (!grid) {
      const colCount = this.context.colLength
      if (colCount <= 0) return { covered, coveredByContent }
      const matrix = buildCellMatrix(rowBlocks, rowCount, colCount)
      for (let row = 0; row < rowCount; row++) {
        for (let col = 0; col < colCount; col++) {
          const info = matrix[row]?.[col]
          if (!info || info.sourceRow >= row) continue
          covered[row] = true
          if ((info.cell as TableCellBlockComponent)?.hasContent) coveredByContent[row] = true
        }
      }
      return { covered, coveredByContent }
    }

    let spans = this._paginationRowspanCache?.grid === grid
      ? this._paginationRowspanCache.spans
      : null
    if (!spans) {
      spans = []
      for (let row = 0; row < grid.rowCount; row++) {
        const rowId = grid.rowIds[row]
        for (const cellId of this.context.doc.model.getChildrenIds(rowId)) {
          if (grid.getMasterCellId(cellId) !== cellId) continue
          const span = grid.getSpan(cellId)
          // 只收 master source，避免 rowspan/colspan 的隐藏 continuation 重复计入。
          if (!span || span.start[0] !== row || span.end[0] <= row) continue
          spans.push({ cellId, startRow: row, endRow: span.end[0] })
        }
      }
      this._paginationRowspanCache = { grid, spans }
    }

    for (const span of spans) {
      const cell = this.context.getLiveBlockById<TableCellBlockComponent>(span.cellId)
      const hasContent = this.context.isTableCellBlock(cell) && cell.hasContent
      const end = Math.min(rowCount - 1, span.endRow)
      for (let row = span.startRow + 1; row <= end; row++) {
        covered[row] = true
        if (hasContent) coveredByContent[row] = true
      }
    }
    return { covered, coveredByContent }
  }

  /**
     * `rowspan` 有内容不代表它跨过的每个行边界都不可分页。典型分类列只在合并
     * 单元格顶部放一个短标题，后续几十行仍可在标题之后安全拆开。若把整段都标成
     * content-covered，分页引擎找不到行切点，只能让整段穿过纸张页缝。
     *
     * 这里只收紧 model-grid 路径：边界仍处于 rowspan 内，但仅当 master cell 的
     * 实际内容底边越过该边界时才禁止拆分。视图拆分会把原内容留在首段、后续段用
     * 隐藏 continuation cell 承接，因此内容已经结束的边界无需 cell-flow。
     */
  private _refinePaginationContentMergeCoverage(
    rows: Array<{ top: number }>,
    conservative: readonly boolean[],
    hostTop: number,
  ): boolean[] {
    const grid = this.context.getModelGrid()
    const spans = this._paginationRowspanCache?.grid === grid
      ? this._paginationRowspanCache.spans
      : null
    if (!grid || !spans) return [...conservative]

    const refined = new Array<boolean>(rows.length).fill(false)
    for (const span of spans) {
      const cell = this.context.getLiveBlockById<TableCellBlockComponent>(span.cellId)
      if (!this.context.isTableCellBlock(cell) || !cell.hasContent) continue

      const children = cell.getChildrenBlocks()
      let contentBottom = Number.NEGATIVE_INFINITY
      for (const child of children) {
        const element = child.hostElement
        if (!element) continue
        const rect = element.getBoundingClientRect()
        if (!Number.isFinite(rect.bottom)) continue
        contentBottom = Math.max(
          contentBottom,
          this.context.layoutDistanceFromBcr(rect.bottom - hostTop),
        )
      }

      // 缺失/断连 DOM 时保持旧的保守语义，不能凭空允许一个可能腰斩内容的切点。
      if (!Number.isFinite(contentBottom)) {
        for (let row = span.startRow + 1; row <= span.endRow; row++) {
          if (row < refined.length) refined[row] = true
        }
        continue
      }

      const end = Math.min(rows.length - 1, span.endRow)
      for (let row = span.startRow + 1; row <= end; row++) {
        if (contentBottom > rows[row].top + TABLE_PAGINATION_BOUNDARY_TOLERANCE) {
          refined[row] = true
        }
      }
    }
    return refined
  }

  private _buildCellFlowPlan(
    rows: Array<{ id: string; top: number; bottom: number }>,
    rowBlocks: BlockCraft.BlockComponent[],
    naturalHeight: number,
    hostTop: number,
    options: { contentHeight: number; widowOrphanLines: number },
  ): TableCellFlowPlan | undefined {
    const inputs: TableFlowRowInput[] = []
    const budget: TableCellFlowMeasurementBudget = {
      continuations: 0,
      safeAnchors: 0,
    }
    let previousBottom = 0
    let hasOversizedRow = false

    for (let index = 0; index < rows.length; index++) {
      const row = rows[index]
      const stride = Math.max(0, row.bottom - previousBottom)
      if (stride > options.contentHeight) {
        hasOversizedRow = true
        const cells = this._measureCellFlowInputs(
          rowBlocks[index],
          previousBottom,
          row.bottom,
          hostTop,
          options.contentHeight,
          options.widowOrphanLines,
          budget,
        )
        if (!cells.length) return undefined
        inputs.push({ kind: 'cell-flow', rowId: row.id, cells })
      } else {
        inputs.push({ kind: 'atomic', rowId: row.id, height: stride })
      }
      previousBottom = row.bottom
    }
    if (!hasOversizedRow) return undefined

    try {
      const plan = planTableCellFlow(inputs, options.contentHeight)
      // table host 可能在最后一行之后还有 collapsed border / padding；把它留在末片段，
      // 但不制造一个无法映射回真实 rowId 的伪行断点。
      const trailing = Math.max(0, naturalHeight - previousBottom)
      if (trailing > 0 && plan.segments.length) {
        const last = plan.segments[plan.segments.length - 1]
        last.height += trailing
        last.toOffset += trailing
        plan.paginationHeight += trailing
      }
      return plan
    } catch (error) {
      // 不可拆的巨大原子内容没有安全锚点：保留旧的整行溢出语义，后续由局部锁高降级接管。
      if (error instanceof TableCellFlowPlanningError) return undefined
      return undefined
    }
  }

  private _measureCellFlowInputs(
    rowBlock: BlockCraft.BlockComponent | undefined,
    rowOrigin: number,
    rowBottom: number,
    hostTop: number,
    contentHeight: number,
    widowOrphanLines: number,
    budget: TableCellFlowMeasurementBudget,
  ): TableCellFlowInput[] {
    if (!rowBlock) return []
    const rowStride = Math.max(0, rowBottom - rowOrigin)
    const cells: TableCellBlockComponent[] = []
    for (const candidate of rowBlock.getChildrenBlocks()) {
      if (
        candidate instanceof TableCellBlockComponent
        && candidate.props.display !== 'none'
        && candidate.hostElement?.style.display !== 'none'
      ) {
        cells.push(candidate as unknown as TableCellBlockComponent)
      }
    }
    const pageCount = Math.max(1, Math.ceil(rowStride / contentHeight))
    const continuationCost = pageCount * cells.length
    if (
      pageCount > TABLE_CELL_FLOW_MAX_PAGES_PER_ROW
      || budget.continuations + continuationCost > TABLE_CELL_FLOW_MAX_CONTINUATIONS
    ) {
      return []
    }
    budget.continuations += continuationCost

    const measured: TableCellFlowInput[] = []
    for (const cell of cells) {
      const input = this._measureSingleCellFlow(
        cell,
        rowOrigin,
        rowStride,
        hostTop,
        contentHeight,
        widowOrphanLines,
        budget,
      )
      if (!input) return []
      measured.push(input)
    }
    if (!measured.length) return []

    // collapsed table border 会让内容底与行底差少量像素。只把自然最低的那列延长到真实行底，
    // 其余短列仍可提前结束，不会被空白高度误判成“未完成内容”。
    let tallestIndex = 0
    for (let index = 1; index < measured.length; index++) {
      if (
        measured[index].points[measured[index].points.length - 1].offset
        > measured[tallestIndex].points[measured[tallestIndex].points.length - 1].offset
      ) {
        tallestIndex = index
      }
    }
    return measured.map((cell, index) => {
      if (index !== tallestIndex) return cell
      return {
        ...cell,
        points: [
          ...cell.points.slice(0, -1),
          { offset: rowStride, anchor: { kind: 'cell-end' } as const },
        ],
      }
    })
  }

  private _measureSingleCellFlow(
    cell: TableCellBlockComponent,
    rowOrigin: number,
    rowStride: number,
    hostTop: number,
    contentHeight: number,
    widowOrphanLines: number,
    budget: TableCellFlowMeasurementBudget,
  ): TableCellFlowInput | null {
    const points: TableCellFlowPoint[] = []
    const children = cell.getChildrenBlocks()

    // A visible but empty cell contributes no indivisible content. Mark it as
    // completed near the row origin; the table-level clip removes page bands
    // across that column. Treating the whole row stride as its only cell-end
    // point would make an otherwise splittable oversized row fail closed.
    if (!children.length) {
      if (budget.safeAnchors >= TABLE_CELL_FLOW_MAX_SAFE_ANCHORS) return null
      budget.safeAnchors++
      return {
        cellId: cell.id,
        points: [{
          offset: Math.min(1, rowStride),
          anchor: { kind: 'cell-end' },
        }],
      }
    }

    for (let childIndex = 0; childIndex < children.length; childIndex++) {
      const child = children[childIndex]
      const childRect = child.hostElement.getBoundingClientRect()
      const childTop = this.context.layoutDistanceFromBcr(childRect.top - hostTop)
      // Keep the first child's top as an explicit boundary too. A short cell
      // may be vertically centered inside a multi-page row, leaving more than
      // one page of safe empty prefix before this boundary.
      if (childIndex > 0 || childTop - rowOrigin > 0.01) {
        if (budget.safeAnchors >= TABLE_CELL_FLOW_MAX_SAFE_ANCHORS) return null
        budget.safeAnchors++
        points.push({
          offset: childTop - rowOrigin,
          anchor: { kind: 'block', blockId: child.id },
        })
      }

      if (child instanceof EditableBlockComponent) {
        const requestedLineSamples = Math.max(
          TABLE_CELL_FLOW_MIN_LINE_SAMPLES,
          Math.ceil(
            Math.max(0, this.context.layoutDistanceFromBcr(childRect.height))
            / contentHeight,
          )
          * TABLE_CELL_FLOW_LINE_SAMPLES_PER_PAGE,
        )
        const availableLineSamples = Math.min(
          requestedLineSamples,
          TABLE_CELL_FLOW_MAX_SAFE_ANCHORS - budget.safeAnchors,
        )
        if (availableLineSamples <= 0) return null
        const lines = measureInlinePaginationLineStarts(
          child.runtime,
          availableLineSamples,
        )
        budget.safeAnchors += lines.length
        const totalLines = lines.length + 1
        const minimum = Math.max(1, widowOrphanLines)
        const widowSafe = lines.filter((_line, lineIndex) => {
          const boundaryLine = lineIndex + 1
          return !(
            boundaryLine < minimum
            || totalLines - boundaryLine < minimum
          )
        })
        // 若严格 widow/orphan 后一个点都不剩，优先放宽排版美观约束，不能退回整行溢出。
        const usableLines = widowSafe.length ? widowSafe : lines
        const containerTop = child.containerElement.getBoundingClientRect().top
        usableLines.forEach(line => {
          points.push({
            offset: this.context.layoutDistanceFromBcr(
              containerTop + line.top - hostTop,
            ) - rowOrigin,
            anchor: { kind: 'text', blockId: child.id, offset: line.offset },
            requiredTail: this.context.layoutDistanceFromBcr(
              line.visualGuardHeight,
            ),
          })
        })
      }
    }

    if (budget.safeAnchors >= TABLE_CELL_FLOW_MAX_SAFE_ANCHORS) return null
    budget.safeAnchors++
    let contentEnd = Math.min(rowStride, Math.max(0, rowStride))
    const lastChild = children[children.length - 1]
    if (lastChild?.hostElement) {
      const style = getComputedStyle(lastChild.hostElement)
      const marginBottom = Number.parseFloat(style.marginBottom) || 0
      contentEnd = Math.max(
        0.01,
        Math.min(
          rowStride,
          this.context.layoutDistanceFromBcr(
            lastChild.hostElement.getBoundingClientRect().bottom - hostTop,
          )
          + marginBottom
          - rowOrigin,
        ),
      )
    }

    const normalized: TableCellFlowPoint[] = []
    for (const point of points
      .filter(point => point.offset > 0.01 && point.offset < contentEnd - 0.01)
      .sort((left, right) => left.offset - right.offset)) {
      const previous = normalized[normalized.length - 1]
      if (previous && Math.abs(previous.offset - point.offset) <= 0.5) {
        // 块边界比同行文字边界稳定，优先用块 id 锚定。
        if (point.anchor.kind === 'block') normalized[normalized.length - 1] = point
        continue
      }
      normalized.push(point)
    }
    normalized.push({ offset: contentEnd, anchor: { kind: 'cell-end' } })
    return { cellId: cell.id, points: normalized }
  }
}
