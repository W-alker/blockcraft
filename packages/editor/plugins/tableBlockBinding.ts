import {checkIncomingContentSize} from '../framework/doc/incoming-content'
import {TABLE_TOOLBAR_INTERACTION} from '../blocks/table-block/interaction-config'
export {TABLE_TOOLBAR_INTERACTION} from '../blocks/table-block/interaction-config'
import {
  BindHotKey,
  ClipboardDataType,
  DOC_ADAPTER_SERVICE_TOKEN,
  DocPlugin,
  EventListen,
  IBlockSnapshot,
  replaceSnapshotsIdDeeply
} from "../framework";
import {UIEventStateContext} from "../framework";
import {parseClipboardSnapshot, parseClipboardSnapshotFromHtml} from "../framework/modules/clipboard/internal-clipboard";
import {
  cloneSnapshot,
  createTableSnapshotFromMatrix,
  getMarkdownClipboardText,
  parseTabularText
} from "../framework/modules/clipboard/paste-utils";
import {
  getTableModelProjection,
  normalizeTableSnapshot,
  resolveTableCellSelectionTarget,
  TableModelGrid,
} from "../framework/modules/table";

export class TableBlockBinding extends DocPlugin {
  override readonly interactionConfigs = [TABLE_TOOLBAR_INTERACTION]
  override name = 'table-block-binding'

  private _isTableReadonly(table: BlockCraft.IBlockComponents['table']): boolean {
    const manager = this.doc.readonlyManager
    return !!manager?.isReadonly?.(table)
  }

  private _isVisibleCellTarget(
    cell: string | BlockCraft.IBlockComponents['table-cell'],
  ): boolean {
    if (typeof cell !== 'string') {
      return cell.props?.['display'] !== 'none'
    }
    const model = this.doc.model
    if (typeof model?.getFlavour === 'function' && model.getFlavour(cell) !== 'table-cell') {
      return false
    }
    return model?.getProps?.(cell)?.['display'] !== 'none'
  }

  private _isCellTargetProtected(
    cell: string | BlockCraft.IBlockComponents['table-cell'],
  ): boolean {
    const manager = this.doc.readonlyManager
    if (!manager || !this._isVisibleCellTarget(cell)) return false
    return !!manager.isReadonly?.(cell) || !!manager.containsReadonly?.(cell)
  }

  private _areCellTargetsProtected(
    cells: ReadonlyArray<string | BlockCraft.IBlockComponents['table-cell']>,
  ): boolean {
    if (!this.doc.readonlyManager) return false
    return cells.some(cell => this._isCellTargetProtected(cell))
  }

  private _getLiveTableFromSelection(selection: BlockCraft.Selection): BlockCraft.IBlockComponents['table'] | null {
    try {
      const tableCellSelection = selection.getTableCellSelection?.()
      if (tableCellSelection) {
        const table = this._getLiveBlockById<BlockCraft.IBlockComponents['table']>(tableCellSelection.tableId)
        return table?.flavour === 'table' ? table : null
      }
      const firstBlock = this._getSafeSelectionFirstBlock(selection)
      const tableId = firstBlock?.hostElement
        ?.closest('.table-block[data-block-id]')
        ?.getAttribute('data-block-id')
      if (!tableId) return null
      const table = this._getLiveBlockById<BlockCraft.IBlockComponents['table']>(tableId)
      return table?.flavour === 'table' ? table : null
    } catch {
      return null
    }
  }

  @EventListen('copy', {flavour: 'table'})
  handleCopy(context: UIEventStateContext) {
    return this._handleCopyOrCut(context, false)
  }

  @EventListen('cut', {flavour: 'table'})
  handleCut(context: UIEventStateContext) {
    if (this.doc.isReadonly) return
    return this._handleCopyOrCut(context, true)
  }

  @EventListen('paste', {flavour: 'table'})
  handlePaste(context: UIEventStateContext) {
    if (this.doc.isReadonly) return

    const state = context.get('clipboardState')
    const {selection} = state
    if (!selection) return false

    const table = this._getLiveTableFromSelection(selection)
    if (!table) return false

    if (!this._hasPastedTableData(state)) return false

    const startCoordinate = this._getPasteStartCoordinate(table, selection)
    if (!startCoordinate) return false
    const startCellId = this._getPasteStartCellId(table, startCoordinate)

    if (this._isTableReadonly(table)) {
      context.preventDefault()
      return true
    }

    context.preventDefault()
    void this._parsePastedTableSnapshot(state).then(tableSnapshot => {
      if (!tableSnapshot) return
      const resolved = this._resolveParsedTablePasteTarget(table, selection, startCoordinate, startCellId)
      if (!resolved) return
      if (this._isTableReadonly(resolved.table)) return
      this._fillTableFromSnapshot(resolved.table, tableSnapshot, resolved.startCoordinate)
    })
    return true
  }

  private _getLiveBlockById<T extends BlockCraft.BlockComponent = BlockCraft.BlockComponent>(id: string): T | null {
    try {
      return (this.doc.getBlockById(id) as T | null) ?? null
    } catch {
      return null
    }
  }

  private _getSafeSelectionFirstBlock(selection: BlockCraft.Selection | null | undefined): BlockCraft.BlockComponent | null {
    if (!selection) return null
    try {
      return selection.firstBlock ?? null
    } catch {
      return null
    }
  }

  private _isLiveTableCell(block: unknown): block is BlockCraft.IBlockComponents['table-cell'] {
    return !!block
      && (block as BlockCraft.BlockComponent).flavour === 'table-cell'
      && typeof (block as BlockCraft.IBlockComponents['table-cell']).getIndexOfParent === 'function'
  }

  private _getPasteStartCellId(
    table: BlockCraft.IBlockComponents['table'],
    startCoordinate: number[],
  ): string | null {
    const grid = this._getTableModelGrid(table.id)
    if (grid) {
      return grid.getVisibleSourceCellIdAt(startCoordinate[0], startCoordinate[1])
    }
    try {
      const cell = table.getCellByCoordinate?.(startCoordinate[0], startCoordinate[1])
      return cell?.id ?? null
    } catch {
      return null
    }
  }

  private _resolveParsedTablePasteTarget(
    table: BlockCraft.IBlockComponents['table'],
    selection: BlockCraft.Selection,
    startCoordinate: number[],
    startCellId: string | null = null,
  ): {table: BlockCraft.IBlockComponents['table']; startCoordinate: number[]} | null {
    const liveTable = this._getLiveBlockById<BlockCraft.IBlockComponents['table']>(table.id)
    if (!liveTable || liveTable.flavour !== 'table') {
      this.doc.logger.warn('table paste target selection is stale, abort')
      return null
    }

    const tableCellSelection = typeof selection.getTableCellSelection === 'function'
      ? selection.getTableCellSelection()
      : null
    if (tableCellSelection) {
      if (tableCellSelection.tableId !== liveTable.id || !this._getTableCellSelectionCoordinates(liveTable, selection)) {
        this.doc.logger.warn('table paste target selection is stale, abort')
        return null
      }
    } else {
      try {
        const firstBlock = this._getSafeSelectionFirstBlock(selection)
        if (!firstBlock || (firstBlock.id && !this._getLiveBlockById(firstBlock.id))) {
          this.doc.logger.warn('table paste target selection is stale, abort')
          return null
        }
      } catch {
        this.doc.logger.warn('table paste target selection is stale, abort')
        return null
      }
    }

    const grid = this._getTableModelGrid(liveTable.id)
    if (grid === null) {
      this.doc.logger.warn('table paste target cell is stale, abort')
      return null
    }
    if (grid) {
      if (startCellId) {
        const liveMasterId = grid.getMasterCellId(startCellId)
        const liveCoord = liveMasterId ? grid.getCellCoordinate(liveMasterId) : null
        if (!liveCoord) {
          this.doc.logger.warn('table paste target cell is stale, abort')
          return null
        }
        return {table: liveTable, startCoordinate: [...liveCoord]}
      }
      if (!grid.getVisibleSourceCellIdAt(startCoordinate[0], startCoordinate[1])) {
        this.doc.logger.warn('table paste target cell is stale, abort')
        return null
      }
      return {table: liveTable, startCoordinate}
    }

    const targetCell = liveTable.getCellByCoordinate(startCoordinate[0], startCoordinate[1])
    if (!targetCell || !this._getLiveBlockById(targetCell.id)) {
      this.doc.logger.warn('table paste target cell is stale, abort')
      return null
    }

    return {table: liveTable, startCoordinate}
  }

  private _getPasteStartCoordinate(table: BlockCraft.IBlockComponents['table'], selection: BlockCraft.Selection) {
    const tableCellCoordinates = this._getTableCellSelectionCoordinates(table, selection)
    if (tableCellCoordinates) return tableCellCoordinates.start
    if (this._hasTableCellSelection(selection)) return null

    const coordinates = table.getSelectedCoordinates()
    if (coordinates) return coordinates.start
    const firstBlock = this._getSafeSelectionFirstBlock(selection)
    if (!firstBlock) return null
    if (firstBlock.id && !this._getLiveBlockById(firstBlock.id)) return null

    const cellId = firstBlock.hostElement
      .closest('td[data-block-id]')
      ?.getAttribute('data-block-id')
    if (!cellId) return null

    const cell = this._getLiveBlockById<BlockCraft.IBlockComponents['table-cell']>(cellId)
    if (!this._isLiveTableCell(cell)) return null

    const rowIndex = table.childrenIds.indexOf(cell.parentId!)
    const colIndex = cell.getIndexOfParent()
    if (rowIndex < 0 || colIndex < 0) return null

    return [rowIndex, colIndex]
  }

  private _getTableCellSelectionEndpoints(
    table: BlockCraft.IBlockComponents['table'],
    selection: BlockCraft.Selection,
  ) {
    const tableCellSelection = typeof selection.getTableCellSelection === 'function'
      ? selection.getTableCellSelection()
      : null
    if (!tableCellSelection || tableCellSelection.tableId !== table.id) return null

    const grid = this._getTableModelGrid(table.id)
    if (grid === null) return null
    if (grid) {
      const target = resolveTableCellSelectionTarget(this.doc, tableCellSelection)
      if (!target) return null
      const anchorCoordinate = target.grid.getCellCoordinate(target.anchorCellId)
      const headCoordinate = target.grid.getCellCoordinate(target.headCellId)
      if (!anchorCoordinate || !headCoordinate) return null
      return {
        anchorCellId: target.anchorCellId,
        headCellId: target.headCellId,
        anchor: {rowIdx: anchorCoordinate[0], colIdx: anchorCoordinate[1]},
        head: {rowIdx: headCoordinate[0], colIdx: headCoordinate[1]},
        grid: target.grid,
        target,
      }
    }

    let anchorCell: BlockCraft.IBlockComponents['table-cell'] | null
    let headCell: BlockCraft.IBlockComponents['table-cell'] | null
    try {
      anchorCell = this._getLiveBlockById<BlockCraft.IBlockComponents['table-cell']>(tableCellSelection.anchorCellId)
      headCell = this._getLiveBlockById<BlockCraft.IBlockComponents['table-cell']>(tableCellSelection.headCellId)
    } catch {
      return null
    }
    if (!this._isLiveTableCell(anchorCell) || !this._isLiveTableCell(headCell)) return null

    let anchor: {rowIdx: number; colIdx: number}
    let head: {rowIdx: number; colIdx: number}
    try {
      anchor = {
        rowIdx: table.childrenIds.indexOf(anchorCell.parentId!),
        colIdx: anchorCell.getIndexOfParent(),
      }
      head = {
        rowIdx: table.childrenIds.indexOf(headCell.parentId!),
        colIdx: headCell.getIndexOfParent(),
      }
    } catch {
      return null
    }
    if (anchor.rowIdx < 0 || anchor.colIdx < 0 || head.rowIdx < 0 || head.colIdx < 0) return null

    return {
      anchorCellId: anchorCell.id,
      headCellId: headCell.id,
      anchor,
      head,
      grid: null,
      target: null,
    }
  }

  /**
   * `undefined` means a compatibility Doc without BlockModelGraph. A malformed
   * real model returns `null` and fails closed instead of guessing from views.
   */
  private _getTableModelGrid(tableId: string): TableModelGrid | null | undefined {
    try {
      const model = this.doc.model
      if (
        !model ||
        typeof model.getChildrenIds !== 'function' ||
        typeof model.getFlavour !== 'function' ||
        typeof model.getProps !== 'function'
      ) {
        return undefined
      }
      const grid = getTableModelProjection(this.doc, tableId).grid
      return grid.isStructurallyUsable ? grid : null
    } catch {
      return null
    }
  }

  private _getTableCellSelectionCoordinates(
    table: BlockCraft.IBlockComponents['table'],
    selection: BlockCraft.Selection,
  ) {
    const endpoints = this._getTableCellSelectionEndpoints(table, selection)
    if (!endpoints) return null

    if (endpoints.target) {
      return {
        start: [...endpoints.target.rectangle.start],
        end: [...endpoints.target.rectangle.end],
      }
    }

    return table.confirmSelection(
      [Math.min(endpoints.anchor.rowIdx, endpoints.head.rowIdx), Math.min(endpoints.anchor.colIdx, endpoints.head.colIdx)],
      [Math.max(endpoints.anchor.rowIdx, endpoints.head.rowIdx), Math.max(endpoints.anchor.colIdx, endpoints.head.colIdx)],
    )
  }

  private _hasTableCellSelection(selection: BlockCraft.Selection | null | undefined): boolean {
    return !!selection && typeof selection.getTableCellSelection === 'function' && !!selection.getTableCellSelection()
  }

  private _findNextVisibleCell(
    table: BlockCraft.IBlockComponents['table'],
    grid: TableModelGrid | null,
    rowIdx: number,
    colIdx: number,
    rowDelta: number,
    colDelta: number,
  ): string | null {
    let nextRow = rowIdx + rowDelta
    let nextCol = colIdx + colDelta
    const rowCount = grid?.rowCount ?? table.rowLength
    const columnCount = grid?.columnCount ?? table.colLength
    while (
      nextRow >= 0 &&
      nextRow < rowCount &&
      nextCol >= 0 &&
      nextCol < columnCount
    ) {
      if (grid) {
        const cellId = grid.getVisibleSourceCellIdAt(nextRow, nextCol)
        if (cellId) return cellId
        nextRow += rowDelta
        nextCol += colDelta
        continue
      }
      const cell = table.getCellByCoordinate(nextRow, nextCol)
      if (cell && cell.props?.display !== 'none') return cell.id
      nextRow += rowDelta
      nextCol += colDelta
    }
    return null
  }

  private _findNextTabCell(
    table: BlockCraft.IBlockComponents['table'],
    grid: TableModelGrid | null,
    rowIdx: number,
    colIdx: number,
    backward: boolean,
  ): string | null {
    let nextRow = rowIdx
    let nextCol = colIdx
    const rowCount = grid?.rowCount ?? table.rowLength
    const columnCount = grid?.columnCount ?? table.colLength
    while (true) {
      if (backward) {
        nextCol--
        if (nextCol < 0) {
          nextRow--
          nextCol = columnCount - 1
        }
      } else {
        nextCol++
        if (nextCol >= columnCount) {
          nextRow++
          nextCol = 0
        }
      }
      if (nextRow < 0 || nextRow >= rowCount) return null
      if (grid) {
        const cellId = grid.getVisibleSourceCellIdAt(nextRow, nextCol)
        if (cellId) return cellId
        continue
      }
      const cell = table.getCellByCoordinate(nextRow, nextCol)
      if (cell && cell.props?.display !== 'none') return cell.id
    }
  }

  private _moveTableCellSelection(
    table: BlockCraft.IBlockComponents['table'],
    selection: BlockCraft.Selection,
    key: string,
    extend: boolean,
  ): boolean {
    const endpoints = this._getTableCellSelectionEndpoints(table, selection)
    if (!endpoints) return false

    const direction = {
      ArrowUp: [-1, 0],
      ArrowDown: [1, 0],
      ArrowLeft: [0, -1],
      ArrowRight: [0, 1],
    }[key] as [number, number] | undefined
    if (!direction) return false

    const nextCell = this._findNextVisibleCell(
      table,
      endpoints.grid,
      endpoints.head.rowIdx,
      endpoints.head.colIdx,
      direction[0],
      direction[1],
    )
    if (!nextCell) return true

    this.doc.selection.setTableCellSelection(
      table,
      extend ? endpoints.anchorCellId : nextCell,
      nextCell,
      true,
    )
    return true
  }

  private _moveTableCellSelectionByTab(
    table: BlockCraft.IBlockComponents['table'],
    selection: BlockCraft.Selection,
    backward: boolean,
  ): boolean {
    const endpoints = this._getTableCellSelectionEndpoints(table, selection)
    if (!endpoints) return false

    const nextCell = this._findNextTabCell(
      table,
      endpoints.grid,
      endpoints.head.rowIdx,
      endpoints.head.colIdx,
      backward,
    )
    if (!nextCell) return true

    this.doc.selection.setTableCellSelection(
      table,
      nextCell,
      nextCell,
      true,
    )
    return true
  }

  private _restoreCursorAtTableCellAnchor(selection: BlockCraft.Selection): boolean {
    const table = this._getLiveTableFromSelection(selection)
    if (!table) return false
    const endpoints = this._getTableCellSelectionEndpoints(table, selection)
    if (!endpoints) return false
    this.doc.selection.setCursorAtBlock(endpoints.anchorCellId, false, false)
    return true
  }

  private _hasPastedTableData(state: {
    dataTypes: readonly string[]
    getData: (type: ClipboardDataType) => string | null
  }) {
    if (state.dataTypes.includes(ClipboardDataType.BLOCKCRAFT_SNAPSHOT)) {
      const snapshot = parseClipboardSnapshot(state.getData(ClipboardDataType.BLOCKCRAFT_SNAPSHOT))
      if (snapshot && findFirstTableSnapshot(snapshot)) return true
    }

    if (state.dataTypes.includes(ClipboardDataType.HTML)) {
      const htmlString = state.getData(ClipboardDataType.HTML)
      const snapshot = parseClipboardSnapshotFromHtml(htmlString)
      if (snapshot && findFirstTableSnapshot(snapshot)) return true
      if (htmlString && /<table[\s>]/i.test(htmlString)) return true
    }

    const plainText = state.getData(ClipboardDataType.TEXT) || ''
    const markdownText = getMarkdownClipboardText(state) || (plainText && looksLikeMarkdownTable(plainText) ? plainText : null)
    if (markdownText && looksLikeMarkdownTable(markdownText)) return true

    const tabularText = state.getData(ClipboardDataType.TSV) || plainText
    return !!tabularText && !!parseTabularText(tabularText)
  }

  private async _parsePastedTableSnapshot(state: {
    dataTypes: readonly string[]
    getData: (type: ClipboardDataType) => string | null
  }) {
    let rootSnapshot: IBlockSnapshot | null = null

    if (state.dataTypes.includes(ClipboardDataType.BLOCKCRAFT_SNAPSHOT)) {
      rootSnapshot = parseClipboardSnapshot(state.getData(ClipboardDataType.BLOCKCRAFT_SNAPSHOT))
    }

    if (!rootSnapshot && state.dataTypes.includes(ClipboardDataType.HTML)) {
      const htmlString = state.getData(ClipboardDataType.HTML)
      rootSnapshot = parseClipboardSnapshotFromHtml(htmlString)
      if (!rootSnapshot && htmlString) {
        const htmlAdapter = this.doc.injector.get(DOC_ADAPTER_SERVICE_TOKEN)?.getAdapter(ClipboardDataType.HTML)
        if (htmlAdapter) {
          try {
            rootSnapshot = await htmlAdapter.toSnapshot(htmlString)
          } catch (e) {
            this.doc.logger.warn('table html paste parse error', e)
          }
        }
      }
    }

    const plainText = state.getData(ClipboardDataType.TEXT) || ''
    const markdownText = getMarkdownClipboardText(state) || (plainText && looksLikeMarkdownTable(plainText) ? plainText : null)
    if (!rootSnapshot && markdownText) {
      const markdownAdapter = this.doc.injector.get(DOC_ADAPTER_SERVICE_TOKEN)?.getAdapter(ClipboardDataType.MARKDOWN)
      if (markdownAdapter) {
        try {
          rootSnapshot = await markdownAdapter.toSnapshot(markdownText)
        } catch (e) {
          this.doc.logger.warn('table markdown paste parse error', e)
        }
      }
    }

    if (!rootSnapshot) {
      const tabularText = state.getData(ClipboardDataType.TSV) || plainText
      const matrix = tabularText ? parseTabularText(tabularText) : null
      if (matrix) {
        return createTableSnapshotFromMatrix(this.doc, matrix, 0)
      }
    }

    return rootSnapshot ? findFirstTableSnapshot(rootSnapshot) : null
  }

  private _filterAllowedCellChildren(
    cellId: string,
    children: IBlockSnapshot[],
  ): IBlockSnapshot[] {
    const schemas = this.doc.schemas as any
    if (typeof schemas?.isValidChildrenForInstance !== 'function' || typeof schemas?.get !== 'function') {
      return children
    }
    const cellSchema = schemas.get('table-cell', false)
    if (!cellSchema) return children
    const yMeta = this.doc.crud?.getYBlock?.(cellId)?.get('meta') as {toJSON?: () => Record<string, unknown>} | undefined
    const cellMeta = yMeta?.toJSON?.() ?? {}
    return children.filter(child =>
      child && typeof child === 'object' && 'flavour' in child &&
      schemas.isValidChildrenForInstance(child.flavour, cellSchema, cellMeta)
    )
  }

  private _fillTableFromSnapshot(
    table: BlockCraft.IBlockComponents['table'],
    sourceTable: IBlockSnapshot,
    start: number[]
  ) {
    const normalizedSource = normalizeTableSnapshot(cloneSnapshot(sourceTable), {
      createEmptyParagraph: () => this.doc.schemas.createSnapshot('paragraph', []),
    })
    const sourceRows = getPastedTableCellGrid(normalizedSource)
    if (!sourceRows.length) return

    const grid = this._getTableModelGrid(table.id)
    if (grid === null) return
    // Build the complete write plan first. Only cells inside the target grid count;
    // protected targets or over-limit paste must not clear even the first target cell.
    const writes: Array<{
      id: string
      target: string | BlockCraft.IBlockComponents['table-cell']
      children: IBlockSnapshot[]
      deleteCount: number
    }> = []
    for (let r = 0; r < sourceRows.length; r++) {
      const targetRowIndex = start[0] + r
      if (targetRowIndex >= (grid?.rowCount ?? table.rowLength)) break
      const targetRow = grid ? null : table.getChildrenByIndex(targetRowIndex)
      if (!grid && !targetRow) continue
      for (let c = 0; c < sourceRows[r].length; c++) {
        const sourceCell = sourceRows[r][c]
        const targetColumnIndex = start[1] + c
        if (grid && targetColumnIndex >= grid.columnCount) break
        if (!sourceCell) continue
        const id = grid
          ? grid.getVisibleSourceCellIdAt(targetRowIndex, targetColumnIndex)
          : targetRow!.childrenIds[targetColumnIndex]
        if (!id) {
          if (!grid) break
          continue
        }
        const targetCell = grid ? null : this._getLiveBlockById<BlockCraft.IBlockComponents['table-cell']>(id)
        if (!grid && (!this._isLiveTableCell(targetCell) || targetCell.props.display === 'none')) continue
        const rawChildren = cloneSnapshot(sourceCell.children || []) as IBlockSnapshot[]
        const children = this._filterAllowedCellChildren(id, rawChildren)
        if (!children.length) children.push(this.doc.schemas.createSnapshot('paragraph', []))
        replaceSnapshotsIdDeeply(children)
        writes.push({
          id,
          target: grid ? id : targetCell!,
          children,
          deleteCount: grid
            ? this.doc.model.getChildrenIds(id).length
            : targetCell!.childrenLength,
        })
      }
    }
    if (!writes.length) return
    if (
      this._isTableReadonly(table) ||
      this._areCellTargetsProtected(writes.map(write => write.target))
    ) {
      return
    }
    if (!checkIncomingContentSize(this.doc, {snapshots: writes.flatMap(write => write.children)})) return
    this.doc.crud.transact(() => {
      for (const write of writes) {
        if (write.deleteCount) this.doc.crud.deleteBlocks(write.id, 0, write.deleteCount, true)
        if (grid) this.doc.crud.insertBlockSnapshots(write.id, 0, write.children)
        else this.doc.crud.insertBlocks(write.id, 0, write.children)
      }
    })
    requestAnimationFrame(() => {
      this._restoreCursorInCell(table, start)
    })
  }

  private _restoreCursorInCell(table: BlockCraft.IBlockComponents['table'], coordinate: number[]) {
    try {
      const liveTable = this._getLiveBlockById<BlockCraft.IBlockComponents['table']>(table.id)
      if (!liveTable || liveTable.flavour !== 'table') return
      const grid = this._getTableModelGrid(table.id)
      if (grid === null) return
      if (grid) {
        const targetCellId = grid.getVisibleSourceCellIdAt(coordinate[0], coordinate[1])
        if (!targetCellId) return
        this.doc.selection.setCursorAtBlock(targetCellId, false, false)
        return
      }
      const targetCell = liveTable.getCellByCoordinate(coordinate[0], coordinate[1])
      if (!targetCell || !this._getLiveBlockById(targetCell.id)) return
      this.doc.selection.setCursorAtBlock(targetCell, false, false)
    } catch (e) {
      this.doc.logger.warn('restoreTablePasteCursor error', e)
    }
  }

  private _handleCopyOrCut(context: UIEventStateContext, isCut: boolean): boolean {
    const selection = this.doc.selection.value
    if (!selection) return false
    const tableCellSelection = selection.getTableCellSelection?.()
    const firstBlock = this._getSafeSelectionFirstBlock(selection)
    if (!tableCellSelection && (!firstBlock || !firstBlock.flavour.startsWith('table'))) return false
    if (selection.isAllSelected && firstBlock?.flavour === 'table') return false

    const table = this._getLiveTableFromSelection(selection)
    if (!table) return false

    const tableCellCoordinates = this._getTableCellSelectionCoordinates(table, selection)
    if (this._hasTableCellSelection(selection) && !tableCellCoordinates) return false

    const coordinates = tableCellCoordinates || table.getSelectedCoordinates()
    if (!coordinates) return false

    if (isCut && this._isTableReadonly(table)) {
      context.preventDefault()
      return true
    }

    const {start, end} = coordinates
    const modelCells = this._getModelCellProjection(table.id, start, end)
    if (modelCells === null) return false
    if (modelCells) {
      const targets = modelCells.matrix.flat()
      if (isCut && this._areCellTargetsProtected(targets)) {
        context.preventDefault()
        return true
      }
      const tableSnapshot = this._createTableSnapshotFromCellIds(
        table.id,
        modelCells.matrix,
        modelCells.start,
        modelCells.end,
      )
      if (!tableSnapshot) return false
      const legalSnapshot = legalizeTableModels(tableSnapshot, () => this.doc.schemas.createSnapshot('paragraph', []))

      context.preventDefault()
      void this.doc.clipboard.copyBlocksModel([legalSnapshot]).then(() => {
        this.doc.messageService.success('已复制')
        if (isCut && !this._isTableReadonly(table) && !this._areCellTargetsProtected(targets)) {
          this._clearCellContentTargets(targets)
        }
      }).catch(e => {
        this.doc.logger.warn(isCut ? 'table cut failed' : 'table copy failed', e)
      })
      return true
    }

    const matrix = table.getCellsMatrixByCoordinates(start, end)
    const targets = matrix.flat()
    if (isCut && this._areCellTargetsProtected(targets)) {
      context.preventDefault()
      return true
    }

    context.preventDefault()
    const tableSnapshot = this._createTableSnapshot(table, matrix, start, end)
    const legalSnapshot = legalizeTableModels(tableSnapshot, () => this.doc.schemas.createSnapshot('paragraph', []))

    void this.doc.clipboard.copyBlocksModel([legalSnapshot]).then(() => {
      this.doc.messageService.success('已复制')
      if (isCut && !this._isTableReadonly(table) && !this._areCellTargetsProtected(targets)) {
        this._clearCellContentTargets(targets)
      }
    }).catch(e => {
      this.doc.logger.warn(isCut ? 'table cut failed' : 'table copy failed', e)
    })

    return true
  }

  private _getModelCellProjection(
    tableId: string,
    start: number[],
    end: number[],
  ): {matrix: string[][], start: number[], end: number[]} | null | undefined {
    const grid = this._getTableModelGrid(tableId)
    if (grid === null) return null
    if (!grid) return undefined
    const adjusted = grid.adjustSelection(
      [start[0], start[1]],
      [end[0], end[1]],
    )
    return adjusted
      ? {
          matrix: grid.getPhysicalCellIds(adjusted),
          start: [...adjusted.start],
          end: [...adjusted.end],
        }
      : null
  }

  private _createTableSnapshotFromCellIds(
    tableId: string,
    matrix: string[][],
    start: number[],
    end: number[],
  ): IBlockSnapshot | null {
    const snapshot = this.doc.model.toSnapshot(tableId)
    if (!snapshot || snapshot.flavour !== 'table') return null
    const rows: IBlockSnapshot[] = []
    for (const cellIds of matrix) {
      const row = this.doc.schemas.createSnapshot('table-row', [0])
      const cells: IBlockSnapshot[] = []
      for (const cellId of cellIds) {
        const cellSnapshot = this.doc.model.toSnapshot(cellId)
        if (!cellSnapshot || cellSnapshot.flavour !== 'table-cell') return null
        cells.push(cellSnapshot)
      }
      row.children = cells
      rows.push(row)
    }
    snapshot.children = rows
    const colWidths = this.doc.model.getProps(tableId)?.['colWidths']
    snapshot.props['colWidths'] = Array.isArray(colWidths)
      ? colWidths.slice(start[1], end[1] + 1)
      : []
    return snapshot
  }

  private _createTableSnapshot(table: BlockCraft.IBlockComponents['table'], matrix: BlockCraft.IBlockComponents['table-cell'][][], start: number[], end: number[]) {
    const snapshot = table.toSnapshot(false)
    snapshot.children = matrix.map(cells => {
      const row = this.doc.schemas.createSnapshot('table-row', [0])
      row.children = cells.map(cell => cell.toSnapshot())
      return row
    })
    snapshot.props['colWidths'] = table.props['colWidths'].slice(start[1], end[1] + 1)
    return snapshot
  }

  @BindHotKey({
    key: ['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'],
    shiftKey: null,
    ctrlKey: false,
    altKey: false,
    metaKey: false,
  }, {flavour: 'table-cell'})
  handleArrow(context: UIEventStateContext) {
    const state = context.get('keyboardState')
    const {raw: evt, selection} = state
    if (!this._hasTableCellSelection(selection)) return false

    const table = this._getLiveTableFromSelection(selection)
    if (!table) return false
    if (!this._getTableCellSelectionEndpoints(table, selection)) return false
    context.preventDefault()
    if (this._moveTableCellSelection(table, selection, evt.key, evt.shiftKey)) return true
    return true
  }

  @BindHotKey({
    key: 'Tab',
    shiftKey: null,
    ctrlKey: false,
    altKey: false,
    metaKey: false,
  }, {flavour: 'table-cell'})
  handleTab(context: UIEventStateContext) {
    const state = context.get('keyboardState')
    const {raw: evt, selection} = state
    if (!this._hasTableCellSelection(selection)) return false

    const table = this._getLiveTableFromSelection(selection)
    if (!table) return false
    if (!this._getTableCellSelectionEndpoints(table, selection)) return false
    context.preventDefault()
    this._moveTableCellSelectionByTab(table, selection, !!evt.shiftKey)
    return true
  }

  @BindHotKey({key: ['Delete', 'Backspace'], shiftKey: null}, {flavour: 'table'})
  handleDelete(context: UIEventStateContext) {
    if (this.doc.isReadonly) return
    const state = context.get('keyboardState')
    const {raw: evt, selection} = state
    if (!selection) return false
    const tableCellSelection = selection.getTableCellSelection?.()
    const firstBlock = this._getSafeSelectionFirstBlock(selection)
    if (!tableCellSelection && !firstBlock) return false
    if (selection.isAllSelected && firstBlock?.flavour === 'table') return false

    const table = this._getLiveTableFromSelection(selection)
    if (!table) return false

    const tableCellCoordinates = this._getTableCellSelectionCoordinates(table, selection)
    if (this._hasTableCellSelection(selection) && !tableCellCoordinates) return false

    const explicitCoordinates = tableCellCoordinates || table.getExplicitSelectedCoordinates()
    const coordinates = explicitCoordinates || (
      selection.isAllSelected && firstBlock?.flavour === 'table-cell'
        ? table.getSelectedCoordinates()
        : null
    )
    if (!coordinates) {
      return false
    }

    if (this._isTableReadonly(table)) {
      evt.preventDefault()
      return true
    }

    const modelCells = this._getModelCellProjection(table.id, coordinates.start, coordinates.end)
    if (modelCells === null) return false
    let targets: Array<string | BlockCraft.IBlockComponents['table-cell']>
    if (modelCells) {
      targets = modelCells.matrix.flat()
    } else {
      const adjustedSelection = table.confirmSelection(coordinates.start, coordinates.end)
      targets = table.getCellsMatrixByCoordinates(adjustedSelection.start, adjustedSelection.end).flat(1)
    }
    evt.preventDefault()
    if (this._areCellTargetsProtected(targets)) {
      return true
    }
    this._clearCellContentTargets(targets)
    return true
  }

  @BindHotKey({key: ['A', 'a'], shortKey: true}, {flavour: 'table-cell'})
  handleCtrlA(context: UIEventStateContext) {
    if (this.doc.isReadonly) return
    const state = context.get('keyboardState')
    const {raw: evt, selection} = state
    if (!selection) return false
    const firstBlock = this._getSafeSelectionFirstBlock(selection)
    if (!this._hasTableCellSelection(selection) && !(selection.isAllSelected && firstBlock?.flavour === 'table-cell')) return false
    const table = this._getLiveTableFromSelection(selection)
    if (!table) return false
    if (this._hasTableCellSelection(selection) && !this._getTableCellSelectionEndpoints(table, selection)) return false
    evt.preventDefault()
    this.doc.selection.selectBlock(table)
    return true
  }

  @BindHotKey({key: 'Escape'}, {flavour: 'table-cell'})
  handleEscape(context: UIEventStateContext) {
    const state = context.get('keyboardState')
    const {selection} = state
    if (!this._hasTableCellSelection(selection)) return false
    const restored = this._restoreCursorAtTableCellAnchor(selection)
    if (!restored) return false
    context.preventDefault()
    return true
  }

  clearCellContent(cells: BlockCraft.IBlockComponents['table-cell'][]) {
    this._clearCellContentTargets(cells)
  }

  private _clearCellContentTargets(
    cells: Array<string | BlockCraft.IBlockComponents['table-cell']>,
  ) {
    this.doc.crud.transact(() => {
      cells.forEach(cell => {
        if (typeof cell !== 'string') {
          cell.clearContent()
          return
        }
        if (
          this.doc.model.getFlavour(cell) !== 'table-cell' ||
          this.doc.model.getProps(cell)?.['display'] === 'none'
        ) {
          return
        }
        const children = this.doc.model.getChildrenIds(cell)
        const firstChildId = children[0]
        const hasContent = children.length !== 1 || (
          !!firstChildId && (
            this.doc.model.getFlavour(firstChildId) !== 'paragraph' ||
            this.doc.model.getTextLength(firstChildId) > 0
          )
        )
        if (!hasContent) return
        const paragraph = this.doc.schemas.createSnapshot('paragraph', [])
        this.doc.crud.insertBlockSnapshots(cell, 0, [paragraph])
        if (children.length) {
          this.doc.crud.deleteBlocks(cell, 1, children.length, true)
        }
      })
    })
  }

  destroy(): void {
  }

  init(): void {
  }

}

function looksLikeMarkdownTable(text: string) {
  return /(^|\n)\s*\|.+\|\s*\n\s*\|?\s*:?-{3,}:?\s*(\|\s*:?-{3,}:?\s*)+\|?\s*(\n|$)/.test(text.trim())
}

function legalizeTableModels(snapshot: IBlockSnapshot, fillCb: () => IBlockSnapshot) {
  return normalizeTableSnapshot(snapshot, {
    createEmptyParagraph: fillCb,
    defaultColWidth: 120,
  })
}

export function findFirstTableSnapshot(snapshot: IBlockSnapshot): IBlockSnapshot | null {
  if (snapshot.flavour === 'table') return snapshot
  const children = Array.isArray(snapshot.children) ? snapshot.children : []
  for (const child of children) {
    if (!child || typeof child !== 'object' || !('flavour' in child)) continue
    const table = findFirstTableSnapshot(child as IBlockSnapshot)
    if (table) return table
  }
  return null
}

type PastedTableCellGrid = Array<Array<IBlockSnapshot | null>>

function getPastedTableCellGrid(tableSnapshot: IBlockSnapshot): PastedTableCellGrid {
  if (tableSnapshot.flavour !== 'table') return []
  const rows = (tableSnapshot.children || []) as IBlockSnapshot[]
  return rows
    .filter(row => row.flavour === 'table-row')
    .map(row => ((row.children || []) as IBlockSnapshot[])
      .filter(cell => cell.flavour === 'table-cell')
      .map(cell => cell.props['display'] === 'none' ? null : cell))
    .filter(row => row.length > 0)
}

export function getPastedTableCellRows(tableSnapshot: IBlockSnapshot): IBlockSnapshot[][] {
  if (tableSnapshot.flavour !== 'table') return []
  const rows = (tableSnapshot.children || []) as IBlockSnapshot[]
  return rows
    .filter(row => row.flavour === 'table-row')
    .map(row => ((row.children || []) as IBlockSnapshot[])
      .filter(cell => cell.flavour === 'table-cell' && cell.props['display'] !== 'none'))
    .filter(row => row.length > 0)
}
