import {
  BlockNodeType,
  ClipboardEventState,
  DeltaInsert,
  DeltaOperation,
  DocEventRegister,
  EditableBlockComponent,
  EventListen,
  IEditableBlockProps,
  IBlockSnapshot, STR_LINE_BREAK,
  UIEventStateContext, UIEventState, EventSourceState, EventScopeSourceType,
  resolveParagraphLineHeight,
} from "../../block-std";
import {
  compareSimpleValue,
  deltaStrLength,
  deltaToString,
  nextTick, SimpleBasicType,
  sliceDelta
} from "../../../global";
import {resolveNextParagraphStyle} from "../../block-std/typography/paragraph-style";
import {Subject} from "rxjs";
import {
  ClipboardCopyFilter,
  ClipboardDataType,
  ClipboardPasteApplyResult,
  ClipboardPasteCompletedEvent,
  ClipboardPasteFormatType,
  ClipboardPasteOption,
  PasteRegion,
  PasteRegionPoint,
} from "./types";
import {IGapSelectionPoint, ISelectionPointJSON} from "../selection/types";
import {focusBlockSelectionEdge} from "../selection/restore";
import {
  generateId,
  replaceSnapshotsIdDeeply,
  snapshots2Text,
} from "../../utils";
import {DOC_ADAPTER_SERVICE_TOKEN} from '../../angular/host-service-tokens';
import {copyBlocks, writeClipboardItemsWithCommand} from "./copyBlocks";
import {applyCopyFilters, resolveCopyFilters, stripBlockLockMetaDeep} from "./copy-filter";
import {
  BLOCKCRAFT_WEB_SNAPSHOT_MIME,
  buildClipboardSnapshotMarkerHtml,
  buildClipboardItems,
  parseClipboardSnapshot,
  parseClipboardSnapshotFromHtml,
  serializeClipboardSnapshot,
  supportsClipboardWriteType,
} from "./internal-clipboard";
import {
  alignOrderedPrependBoundary,
  cloneSnapshot,
  getMarkdownClipboardText,
  looksLikeMarkdown,
  rebasePasteSnapshotsDepth,
} from "./paste-utils";
import {logPasteFormats} from "./paste-debug";
import type {ClipboardSourceAdapter, ClipboardSourceData} from './source-adapter';
import * as Y from "yjs";
import {
  BlockReadonlyError,
  BlockReadonlyOperation,
} from "../../doc/block-readonly.types";
import {focusEditingHostForBlock} from "../selection/focus-editing-host";
import {captureRelativeSelectionBookmark, resolveRelativeSelectionBookmark} from '../selection/relative-bookmark';
import {getClipboardNavigator} from "./dom-context";
import {insertAbsolutePlacementCopies} from '../object/block-placement/duplicate-command'
import {sanitizePasteSnapshot, sanitizePasteText} from './paste-text-safety';
import {checkIncomingContentSize, checkIncomingSourceSize, checkIncomingTextSize} from '../../doc/incoming-content';
import {parsePastedTextLinks} from './paste-text-links';

export * from './types'
export * from './copy-filter'
export type {ClipboardSourceAdapter, ClipboardSourceData} from './source-adapter'

interface GapPastePayload {
  rootSnapshot: IBlockSnapshot
  appliedType: ClipboardPasteFormatType
  exposeFormattedSnapshot: boolean
}

interface TextPastePayload {
  textLines: string[]
  firstLineDeltas: DeltaInsert[]
  appendedSnapshots: IBlockSnapshot[]
}

type SnapshotPasteOutcome =
  | { kind: 'inline'; insertLength: number }
  | { kind: 'prepended'; firstBlockId: string; lastBlockId: string }
  | { kind: 'appended'; lastBlockId: string }

@DocEventRegister
export class CoreClipboardManager {
  adapter = this.doc.injector.get(DOC_ADAPTER_SERVICE_TOKEN)
  private _richClipboardWriteVersion = 0

  private get _sourceAdapters() {
    return this.adapter?.clipboardSourceAdapters ?? this.defaultSourceAdapters
  }

  private _sanitizePasteText(text: string): string {
    return this.doc.config.pasteTextPolicy === 'remove-stacked-marks' ? sanitizePasteText(text) : text
  }

  private _sanitizePasteSnapshot(snapshot: IBlockSnapshot): void {
    if (this.doc.config.pasteTextPolicy === 'remove-stacked-marks') sanitizePasteSnapshot(snapshot)
  }

  private _prepareTextPaste(text: string, block: EditableBlockComponent, detectLinks = false): TextPastePayload | null {
    if (!text || !checkIncomingTextSize(this.doc, text, {splitLines: true})) return null
    const textLines = text.replace(/[\n\r]+$/, '').split('\n')
    const toDeltas = (line: string): DeltaInsert[] => detectLinks ? parsePastedTextLinks(line) : [{insert: line}]
    const firstLineDeltas = toDeltas(textLines[0])
    const appendedSnapshots = textLines.slice(1).map(line =>
      this.doc.schemas.createSnapshot('paragraph', [toDeltas(line), {depth: block.props.depth}])
    )
    return checkIncomingContentSize(this.doc, {inline: firstLineDeltas, snapshots: appendedSnapshots})
      ? {textLines, firstLineDeltas, appendedSnapshots} : null
  }

  private _parseSourceData(state: ClipboardSourceData): IBlockSnapshot | undefined {
    for (const adapter of this._sourceAdapters) {
      const snapshot = adapter.parseStructured?.(state, this.doc)
      if (snapshot?.children.length) return snapshot
    }
    return undefined
  }

  private _parseSourceHtml(html: string): IBlockSnapshot | undefined {
    for (const adapter of this._sourceAdapters) {
      const snapshot = adapter.parseHtml?.(html, this.doc)
      if (snapshot) return snapshot
    }
    return undefined
  }

  private _prepareSourceSnapshot(snapshot: IBlockSnapshot): boolean {
    const afterInsertCallbacks: Array<() => unknown> = []
    for (const adapter of this._sourceAdapters) {
      const afterInsert = adapter.prepareSnapshot?.(snapshot, this.doc)
      if (afterInsert) afterInsertCallbacks.push(afterInsert)
    }
    this._sanitizePasteSnapshot(snapshot)
    if (!checkIncomingContentSize(this.doc, {snapshots: snapshot.children as IBlockSnapshot[]})) return false
    for (const afterInsert of afterInsertCallbacks) nextTick().then(afterInsert)
    return true
  }

  /** Emits null to clear, or format data after a paste with alternatives. */
  readonly pasteFormatData$ = new Subject<ClipboardPasteCompletedEvent | null>()

  /** Composable copy-filter registry. Seeded by config; plugins append via registerCopyFilter. */
  private _copyFilters: ClipboardCopyFilter[] =
    this.doc.config.copyFilter ? [this.doc.config.copyFilter] : []

  /**
   * Register a copy filter. Returns a disposer.
   * Plugins call this in init() and the disposer in destroy(); filters compose in registration order.
   */
  registerCopyFilter(filter: ClipboardCopyFilter): () => void {
    this._copyFilters.push(filter)
    return () => {
      const i = this._copyFilters.indexOf(filter)
      if (i >= 0) this._copyFilters.splice(i, 1)
    }
  }

  constructor(
    public readonly doc: BlockCraft.Doc,
    private readonly defaultSourceAdapters: readonly ClipboardSourceAdapter[] = [],
  ) {
  }

  copyText(text: string) {
    return getClipboardNavigator(this.doc).clipboard.writeText(text)
  }

  copyBlocksModel = (
    snapshots: IBlockSnapshot[],
    opts?: { filter?: ClipboardCopyFilter | false }
  ): Promise<void> => {
    if (!snapshots?.length) return Promise.reject('no blocks to copy')
    let rootSnapshot = this._wrapSnapshotsByRoot(snapshots)
    const filters = resolveCopyFilters(this._copyFilters, opts?.filter)
    if (filters.length) {
      rootSnapshot = applyCopyFilters(rootSnapshot, filters, {source: 'programmatic', readonly: this.doc.isReadonly}, this.doc.logger)
      if (!rootSnapshot.children.length) return Promise.reject('all blocks filtered out')
    }
    rootSnapshot = stripBlockLockMetaDeep(rootSnapshot)
    return copyBlocks.call(this, rootSnapshot)
  }

  private _wrapDeltaByRoot(deltas: DeltaInsert[], props?: Partial<IEditableBlockProps>) {
    const p = props && Object.keys(props).length
      ? this.doc.schemas.createSnapshot('paragraph', [deltas, props] as any)
      : this.doc.schemas.createSnapshot('paragraph', [deltas])
    return this.doc.schemas.createSnapshot('root', [generateId(), [p]])
  }

  private _wrapSnapshotsByRoot(snapshots: IBlockSnapshot[]) {
    return this.doc.schemas.createSnapshot('root', [generateId(), snapshots])
  }

  private _hasModelBlock(blockId: string): boolean {
    return typeof (this.doc as any).model?.exists === 'function' && this.doc.model.exists(blockId)
  }

  private _copyBlockSnapshot(blockId: string): IBlockSnapshot {
    if (this._hasModelBlock(blockId)) {
      const snapshot = this.doc.model.toSnapshot(blockId)
      if (snapshot) return snapshot
    }
    return this.doc.getBlockById(blockId).toSnapshot()
  }

  private _copyBlockDeltas(blockId: string): DeltaInsert[] {
    if (this._hasModelBlock(blockId)) {
      return this.doc.model.getTextDeltas(blockId) ?? []
    }
    return (this.doc.getBlockById(blockId) as EditableBlockComponent).textDeltas()
  }

  private _copyBlockText(blockId: string, visiting = new Set<string>()): string {
    if (this._hasModelBlock(blockId)) {
      if (visiting.has(blockId)) return ''
      const deltas = this.doc.model.getTextDeltas(blockId)
      if (deltas) return snapshots2Text([this._copyBlockSnapshot(blockId)]).replace(/\n$/, '')
      if (this.doc.model.getNodeType(blockId) === BlockNodeType.void) return ''

      visiting.add(blockId)
      const text = this.doc.model.getChildrenIds(blockId)
        .map(id => this._copyBlockText(id, visiting))
        .join(STR_LINE_BREAK)
      visiting.delete(blockId)
      return text
    }
    const block = this.doc.getBlockById(blockId)
    return block.nodeType === BlockNodeType.editable
      ? snapshots2Text([block.toSnapshot()]).replace(/\n$/, '')
      : block.textContent()
  }

  private _setClipboardData(clipboardData: DataTransfer, items: Record<string, string>) {
    for (const [type, value] of Object.entries(items)) {
      clipboardData.setData(type, value)
    }
  }

  copyFromSelection = async (
    selection: BlockCraft.Selection,
    clipboardData: DataTransfer,
    opts?: { filter?: ClipboardCopyFilter | false }
  ) => {
    let {snapshot, plainText} = this._buildCopyPayload(selection)
    const selectionReadonly = this._isSelectionReadonly(selection)
    const filters = resolveCopyFilters(this._copyFilters, opts?.filter)
    if (filters.length) {
      snapshot = applyCopyFilters(snapshot, filters, {source: 'selection', readonly: selectionReadonly}, this.doc.logger)
      if (!snapshot.children.length) return // all content filtered out → no-op, don't clobber clipboard
      plainText = this._filteredSelectionText(snapshot, selection)
    }
    snapshot = stripBlockLockMetaDeep(snapshot)

    const absoluteObjectSelection =
      this.doc.placement?.isAbsoluteObjectSelection(selection) === true
    if (absoluteObjectSelection || selectionReadonly) {
      // ClipboardEvent.clipboardData is writable only during the synchronous
      // copy event. Object selections have no native Range, so waiting for
      // async adapters can leave the real browser clipboard empty even though
      // a plain DataTransfer-based unit test succeeds. Readonly roots have the
      // same synchronous lifetime limit. Persist both the native snapshot MIME
      // and an HTML marker before the first await, so internal paste preserves
      // structure even if custom MIME is stripped or adapters are still pending.
      const marker = buildClipboardSnapshotMarkerHtml(snapshot)
      // External rich-text targets may prefer HTML even before adapters finish.
      // Keep readable text alongside the private marker instead of empty HTML.
      const fallbackHtml = selectionReadonly
        ? `<p>${plainText.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/\n/g, '<br>')}</p>${marker}`
        : marker
      this._setClipboardData(clipboardData, {
        [ClipboardDataType.TEXT]: plainText,
        [ClipboardDataType.HTML]: fallbackHtml,
        [ClipboardDataType.BLOCKCRAFT_SNAPSHOT]: serializeClipboardSnapshot(snapshot),
      })
      await this._writeRichClipboardAsync(snapshot, plainText)
      return
    }

    // 可编辑模式：沿用旧路径——await 完 adapter 转换后再一次性 setData。
    // 可编辑上下文里 Chromium 对同一 copy 事件 microtask 内的 setData 容忍
    // 度高，所有 adapter 产出的 MIME（含 text/markdown / text/rtf 等非内置
    // 类型）都能直写到 event.clipboardData，粘贴到外部应用时格式完整。
    const items = await buildClipboardItems(this.adapter.supportedAdapters, snapshot, plainText)
    this._setClipboardData(clipboardData, items)
  }

  private _isSelectionReadonly(selection: BlockCraft.Selection): boolean {
    if (this.doc.isReadonly) return true
    const manager = this.doc.readonlyManager
    if (!manager) return false

    const boundaryChildIds = selection.getBoundarySelectedChildIds?.()
    const blockIds = boundaryChildIds ?? (
      selection.isInSameBlock
        ? [selection.start.blockId]
        : this.doc.queryBlocksBetween(selection.firstBlock, selection.lastBlock, true)
    )
    return blockIds.some(blockId => manager.isReadonly(blockId))
  }

  private _assertClipboardSelection(
    selection: BlockCraft.Selection,
    operation: BlockReadonlyOperation,
  ): boolean {
    try {
      this.doc.inputManger?.assertSelectionWritable(selection, operation, 'clipboard')
      return true
    } catch (error) {
      if (!(error instanceof BlockReadonlyError)) throw error
      return false
    }
  }

  private _readAbsoluteObjectClipboardSnapshot(
    state: ClipboardEventState,
  ): IBlockSnapshot | null {
    if (state.dataTypes.includes(ClipboardDataType.BLOCKCRAFT_SNAPSHOT)) {
      const snapshot = parseClipboardSnapshot(
        state.getData(ClipboardDataType.BLOCKCRAFT_SNAPSHOT),
      )
      if (snapshot) return snapshot
    }
    if (state.dataTypes.includes(BLOCKCRAFT_WEB_SNAPSHOT_MIME)) {
      const snapshot = parseClipboardSnapshot(
        state.getData(BLOCKCRAFT_WEB_SNAPSHOT_MIME),
      )
      if (snapshot) return snapshot
    }
    if (state.dataTypes.includes(ClipboardDataType.HTML)) {
      return parseClipboardSnapshotFromHtml(
        state.getData(ClipboardDataType.HTML),
      )
    }
    return null
  }

  private _applyAbsoluteObjectPaste(
    selection: BlockCraft.Selection,
    state: ClipboardEventState,
  ): boolean {
    const rootSnapshot = this._readAbsoluteObjectClipboardSnapshot(state)
    if (
      !rootSnapshot ||
      rootSnapshot.nodeType !== BlockNodeType.root ||
      !rootSnapshot.children.length
    ) {
      return false
    }
    this._sanitizePasteSnapshot(rootSnapshot)
    if (!checkIncomingContentSize(this.doc, {snapshots: rootSnapshot.children as IBlockSnapshot[]})) return false
    try {
      return !!insertAbsolutePlacementCopies(
        this.doc,
        selection,
        rootSnapshot.children as IBlockSnapshot[],
        BlockReadonlyOperation.Paste,
        'clipboard',
      )
    } catch (error) {
      if (!(error instanceof BlockReadonlyError)) throw error
      return false
    }
  }

  private _filteredSelectionText(snapshot: IBlockSnapshot, selection: BlockCraft.Selection): string {
    const partialIds = new Set<string>()
    const start = selection.start, end = selection.end
    if (start.type === 'text' && start.offset > 0) partialIds.add(start.blockId)
    if (end.type === 'text' && end.offset < deltaStrLength(this._copyBlockDeltas(end.blockId))) {
      partialIds.add(end.blockId)
    }
    if (!partialIds.size) return snapshots2Text([snapshot])
    const parts: string[] = []
    const visit = (node: IBlockSnapshot) => {
      if (node.nodeType === BlockNodeType.editable) {
        parts.push(snapshots2Text([node], {includeBlockFormatting: !partialIds.has(node.id)}))
      } else if (node.nodeType === BlockNodeType.block || node.nodeType === BlockNodeType.root) {
        node.children.forEach(visit)
      }
    }
    visit(snapshot)
    return parts.join('')
  }

  private _buildCopyPayload(selection: BlockCraft.Selection): {snapshot: IBlockSnapshot, plainText: string} {
    const revisions = this.doc.revisions
    const boundaryChildIds = selection.getBoundarySelectedChildIds()
    if (boundaryChildIds) {
      const snapshots: IBlockSnapshot[] = []
      for (const id of boundaryChildIds) {
        if (revisions?.isBlockHiddenInFinal?.(id)) continue
        const raw = this._copyBlockSnapshot(id)
        const filtered = revisions?.filterCopySnapshot?.(raw) ?? raw
        if (filtered) snapshots.push(filtered)
      }
      return {
        snapshot: this._wrapSnapshotsByRoot(snapshots),
        plainText: snapshots2Text(snapshots),
      }
    }

    const s = selection.start, e = selection.end
    const startId = (selection as BlockCraft.Selection & {firstBlockId?: string}).firstBlockId ?? selection.firstBlock.id
    const endId = (selection as BlockCraft.Selection & {lastBlockId?: string}).lastBlockId ?? selection.lastBlock.id
    const modelBacked = this._hasModelBlock(startId) && this._hasModelBlock(endId)

    if (selection.isInSameBlock) {
      if (s.type === 'text') {
        if (revisions?.isBlockHiddenInFinal?.(startId)) {
          return {
            snapshot: this._wrapDeltaByRoot([]),
            plainText: '',
          }
        }
        const deltas = this._copyBlockDeltas(startId)
        const eOff = e.type === 'text' ? e.offset : deltaStrLength(deltas)
        const hasTextRevisions = !!revisions?.hasTextRevisions?.(startId)
        const sliceDeltas = hasTextRevisions
          ? revisions!.filterCopyDeltas(startId, deltas, s.offset, eOff)
          : sliceDelta(deltas, s.offset, eOff)
        const wholeBlock = s.offset === 0 && eOff === deltaStrLength(deltas)
        let wholeBlockLineHeight: Partial<IEditableBlockProps> | undefined
        if (wholeBlock && !this.doc.isPlainTextBlock?.(startId)) {
          const sourceProps = this._hasModelBlock(startId)
            ? this.doc.model.getProps(startId)
            : this.doc.getBlockById(startId)?.props
          const resolved = resolveParagraphLineHeight(sourceProps)
          if (resolved.mode === 'fixed' && resolved.value !== null) {
            wholeBlockLineHeight = {lhf: resolved.value}
          } else if (resolved.mode === 'multiple' && resolved.value !== null) {
            wholeBlockLineHeight = {lh: resolved.value}
          }
        }
        let plainText: string
        if (wholeBlock && !hasTextRevisions) {
          plainText = this._copyBlockText(startId)
        } else if (wholeBlock) {
          const sn = this._copyBlockSnapshot(startId)
          sn.children = sliceDeltas
          plainText = snapshots2Text([sn]).replace(/\n$/, '')
        } else {
          plainText = deltaToString(sliceDeltas)
        }
        return {
          snapshot: this._wrapDeltaByRoot(sliceDeltas, wholeBlockLineHeight),
          plainText,
        }
      }
      if (revisions?.isBlockHiddenInFinal?.(startId)) {
        return {
          snapshot: this._wrapSnapshotsByRoot([]),
          plainText: '',
        }
      }
      const raw = this._copyBlockSnapshot(startId)
      const filtered = revisions?.filterCopySnapshot?.(raw) ?? raw
      if (!filtered) {
        return {
          snapshot: this._wrapSnapshotsByRoot([]),
          plainText: '',
        }
      }
      return {
        snapshot: this._wrapSnapshotsByRoot([filtered]),
        plainText: filtered === raw
          ? this._copyBlockText(startId)
          : snapshots2Text([filtered]).replace(/\n$/, ''),
      }
    }

    const snapshots: IBlockSnapshot[] = []
    const plainTextParts: string[] = []
    const startBlock = modelBacked ? null : selection.firstBlock
    const endBlock = modelBacked ? null : selection.lastBlock
    const betweenBlocks = modelBacked
      ? this.doc.queryBlocksBetween(startId, endId)
      : this.doc.queryBlocksBetween(startBlock!, endBlock!)
    const pushSnapshot = (blockId: string) => {
      if (revisions?.isBlockHiddenInFinal?.(blockId)) return
      const raw = this._copyBlockSnapshot(blockId)
      const filtered = revisions?.filterCopySnapshot?.(raw) ?? raw
      if (!filtered) return
      snapshots.push(filtered)
      plainTextParts.push(
        filtered === raw
          ? this._copyBlockText(blockId)
          : snapshots2Text([filtered]).replace(/\n$/, ''),
      )
    }

    if (s.type === 'text') {
      if (!revisions?.isBlockHiddenInFinal?.(startId)) {
        const deltas = this._copyBlockDeltas(startId)
        const textLength = deltaStrLength(deltas)
        if (s.offset < textLength) {
          const hasTextRevisions = !!revisions?.hasTextRevisions?.(startId)
          const sliceDeltas = hasTextRevisions
            ? revisions!.filterCopyDeltas(startId, deltas, s.offset, textLength)
            : sliceDelta(deltas, s.offset, textLength)
          const sn = this._copyBlockSnapshot(startId)
          sn.children = sliceDeltas
          snapshots.push(sn)
          plainTextParts.push(
            s.offset === 0 && !hasTextRevisions
              ? this._copyBlockText(startId)
              : s.offset === 0
                ? snapshots2Text([sn]).replace(/\n$/, '')
                : deltaToString(sliceDeltas),
          )
        }
      }
    } else {
      pushSnapshot(startId)
    }

    for (const bid of betweenBlocks) {
      pushSnapshot(bid)
    }

    if (e.type === 'text') {
      if (!revisions?.isBlockHiddenInFinal?.(endId) && e.offset > 0) {
        const deltas = this._copyBlockDeltas(endId)
        const hasTextRevisions = !!revisions?.hasTextRevisions?.(endId)
        const sliceDeltas = hasTextRevisions
          ? revisions!.filterCopyDeltas(endId, deltas, 0, e.offset)
          : sliceDelta(deltas, 0, e.offset)
        const sn = this._copyBlockSnapshot(endId)
        sn.children = sliceDeltas
        snapshots.push(sn)
        plainTextParts.push(
          e.offset === deltaStrLength(deltas) && !hasTextRevisions
            ? this._copyBlockText(endId)
            : e.offset === deltaStrLength(deltas)
              ? snapshots2Text([sn]).replace(/\n$/, '')
              : deltaToString(sliceDeltas),
        )
      }
    } else {
      pushSnapshot(endId)
    }

    return {
      snapshot: this._wrapSnapshotsByRoot(snapshots),
      plainText: plainTextParts.join(STR_LINE_BREAK),
    }
  }

  private async _writeRichClipboardAsync(snapshot: IBlockSnapshot, plainText: string): Promise<void> {
    const copyVersion = ++this._richClipboardWriteVersion
    // Serialize regardless of async API availability. Older WebViews can still
    // write adapter HTML/Markdown through a new synchronous copy event.
    const pendingItems = buildClipboardItems(this.adapter.supportedAdapters, snapshot, plainText)
    // Let the native copy commit before touching the pasteboard again. WebKit
    // otherwise rejects a pending write when that event changes the pasteboard.
    await new Promise<void>(resolve => setTimeout(resolve, 0))
    if (copyVersion !== this._richClipboardWriteVersion) return
    const ownerNavigator = getClipboardNavigator(this.doc)

    if (ownerNavigator.clipboard?.write && typeof ClipboardItem !== 'undefined') {
      // Standard MIME types are written directly; supported Web Custom Formats
      // carry the remaining adapter data and the internal snapshot.
      const writeTypes = new Map<string, string>()
      const sourceTypes = new Set([
        ClipboardDataType.TEXT,
        ClipboardDataType.BLOCKCRAFT_SNAPSHOT,
        ...this.adapter.supportedAdapters.map(adapter => adapter.type),
      ])
      for (const type of sourceTypes) {
        if (supportsClipboardWriteType(type)) {
          writeTypes.set(type, type)
          continue
        }
        const webType = `web ${type}`
        if (supportsClipboardWriteType(webType)) {
          writeTypes.set(type, webType)
        }
      }

      const itemData: Record<string, Promise<Blob>> = {}
      for (const [sourceType, writeType] of writeTypes) {
        itemData[writeType] = pendingItems.then(items => {
          if (!(sourceType in items)) throw new Error(`Missing clipboard representation: ${sourceType}`)
          return new Blob([items[sourceType]], {type: writeType})
        })
      }
      try {
        await ownerNavigator.clipboard.write([new ClipboardItem(itemData)])
        return
      } catch {
        // Continue through the same native fallback as an unavailable API.
      }
    }

    // Reuse serialized adapter output without changing the user's native range
    // or re-entering the document's copy handlers.
    try {
      const items = await pendingItems
      if (copyVersion !== this._richClipboardWriteVersion) return
      await writeClipboardItemsWithCommand(this.doc, items)
    } catch (fallbackError) {
      this.doc.logger.warn('rich clipboard write error', fallbackError)
    }
  }

  /** Menu command: confirms a system clipboard write before deleting anything. */
  async copySelectionToClipboard(selection: BlockCraft.Selection, cut = false): Promise<boolean> {
    if (selection.collapsed) return false
    if (cut && !this._assertClipboardSelection(selection, BlockReadonlyOperation.Cut)) return false
    const bookmark = captureRelativeSelectionBookmark(selection, this.doc)
    if (!bookmark) return false
    let {snapshot, plainText} = this._buildCopyPayload(selection)
    const filters = resolveCopyFilters(this._copyFilters)
    if (filters.length) {
      snapshot = applyCopyFilters(snapshot, filters, {
        source: 'selection', readonly: this._isSelectionReadonly(selection),
      }, this.doc.logger)
      if (!snapshot.children.length) return false
      plainText = this._filteredSelectionText(snapshot, selection)
    }
    snapshot = stripBlockLockMetaDeep(snapshot)
    // A delayed write must never delete text that changed while the OS prompt was open.
    let changed = false
    const observe = (transaction: Y.Transaction) => { if (transaction.changed.size) changed = true }
    if (cut) this.doc.yDoc.on('afterTransaction', observe)
    try {
      // Native copy events accept configured adapter MIME types (Markdown,
      // RTF, etc.) that ClipboardItem.write may otherwise filter out.
      const items = await buildClipboardItems(this.adapter.supportedAdapters, snapshot, plainText)
      try {
        await writeClipboardItemsWithCommand(this.doc, items)
      } catch {
        await copyBlocks.call(this, snapshot, plainText)
      }
      if (!cut) return true
      if (this.doc.yDoc.isDestroyed) return false
      if (changed) {
        this.doc.messageService.warn('内容已复制；文档在复制期间发生变化，请重新选择后剪切')
        return false
      }
      const json = resolveRelativeSelectionBookmark(bookmark, this.doc)
      if (!json) return false
      const live = this.doc.selection.createSelection(json)
      if (!live) return false
      if (!this._assertClipboardSelection(live, BlockReadonlyOperation.Cut)) return false
      this.doc.selection.replay(json)
      this.doc.crud.undoManager.stopCapturing()
      this.deleteContentFromSelection(live)
      this.doc.crud.undoManager.stopCapturing()
      return true
    } finally {
      if (cut) this.doc.yDoc.off('afterTransaction', observe)
    }
  }

  /** Read only on an explicit user action; route the result through normal paste handlers. */
  async pasteFromClipboard(
    selection: BlockCraft.Selection,
    format: 'auto' | 'plain-text' | 'markdown' = 'auto',
  ): Promise<boolean> {
    if (!this._assertClipboardSelection(selection, BlockReadonlyOperation.Paste)) return false
    const bookmark = captureRelativeSelectionBookmark(selection, this.doc)
    if (!bookmark) return false
    const clipboard = getClipboardNavigator(this.doc).clipboard
    const data = new DataTransfer()
    if (clipboard?.read) {
      const items = await clipboard.read()
      for (const item of items) {
        for (const type of item.types) {
          const normalized = type.startsWith('web ') ? type.slice(4) : type
          if (format !== 'auto' && normalized !== ClipboardDataType.TEXT &&
              !(format === 'markdown' && normalized === ClipboardDataType.MARKDOWN)) continue
          const blob = await item.getType(type)
          if (normalized.startsWith('text/') || normalized === ClipboardDataType.BLOCKCRAFT_SNAPSHOT) {
            data.setData(normalized, await blob.text())
          } else if (format === 'auto' && normalized.startsWith('image/')) {
            data.items.add(new File([blob], 'clipboard.png', {type: normalized}))
          }
        }
      }
    } else if (clipboard?.readText) {
      data.setData(ClipboardDataType.TEXT, await clipboard.readText())
    } else {
      throw new Error('Clipboard read is unavailable')
    }
    if (format === 'markdown') {
      const text = data.getData(ClipboardDataType.MARKDOWN) || data.getData(ClipboardDataType.TEXT)
      if (!text) return false
      const adapter = this.adapter.getAdapter(ClipboardDataType.MARKDOWN)
      if (!adapter) throw new Error('Markdown adapter is unavailable')
      if (!checkIncomingSourceSize(this.doc, adapter, text)) return false
      const snapshot = await adapter.toSnapshot(text)
      data.setData(ClipboardDataType.TEXT, text)
      data.setData(ClipboardDataType.BLOCKCRAFT_SNAPSHOT, serializeClipboardSnapshot(snapshot))
    }
    if (!data.types.length || this.doc.yDoc.isDestroyed) return false
    const json = resolveRelativeSelectionBookmark(bookmark, this.doc)
    if (!json) return false
    const live = this.doc.selection.createSelection(json)
    if (!live) return false
    if (!this._assertClipboardSelection(live, BlockReadonlyOperation.Paste)) return false
    this.doc.selection.replay(json)
    const event = new ClipboardEvent('paste', {cancelable: true})
    // Firefox does not consistently accept clipboardData in ClipboardEventInit.
    Object.defineProperty(event, 'clipboardData', {value: data})
    this.doc.crud.undoManager.stopCapturing()
    this.doc.event.run('paste', UIEventStateContext.from(
      new UIEventState(event),
      new ClipboardEventState({event, selection: live}),
      new EventSourceState({event, sourceType: EventScopeSourceType.Selection}),
    ))
    return true
  }

  deleteContentFromSelection = (selection: BlockCraft.Selection) => {
    this.doc.inputManger.deleteByRange(selection, true)
  }

  async applyPasteOption(option: ClipboardPasteOption, selection: BlockCraft.Selection): Promise<ClipboardPasteApplyResult | null> {
    return this._applyPasteOption(option, selection)
  }

  private async _applyPasteOption(option: ClipboardPasteOption, selection: BlockCraft.Selection, beforeApply?: () => void): Promise<ClipboardPasteApplyResult | null> {
    if (selection.start.type !== 'text') return null
    if (!this._assertClipboardSelection(selection, BlockReadonlyOperation.Paste)) return null
    // Normalize/check a private payload before blur, selection replacement or undo capture.
    const payload = option.payload.kind === 'snapshot'
      ? {kind: 'snapshot' as const, snapshot: cloneSnapshot(option.payload.snapshot)}
      : {kind: 'text' as const, text: this._sanitizePasteText(option.payload.text)}
    let textPaste: TextPastePayload | null = null
    if (payload.kind === 'snapshot') {
      this._sanitizePasteSnapshot(payload.snapshot)
      if (!checkIncomingContentSize(this.doc, {snapshots: payload.snapshot.children as IBlockSnapshot[]})) return null
    } else {
      textPaste = this._prepareTextPaste(payload.text, selection.firstBlock as EditableBlockComponent)
      if (!textPaste) return null
    }
    beforeApply?.()
    const originalCollapsedSelection = selection.collapsed ? selection.toJSON() : null
    this.doc.selection.blur()

    if (payload.kind === 'text') {
      return this._applyTextPasteOption(textPaste!, selection, originalCollapsedSelection)
    }

    if (payload.kind === 'snapshot') {
      // Clone first: _applySnapshotPasteOption mutates the snapshot in place
      // (replaceSnapshotsIdDeeply + snapshots.shift()). The same option object is
      // reused across every format switch, so applying it must never consume it —
      // otherwise re-selecting a format would paste a progressively shortened tree.
      return this._applySnapshotPasteOption(payload.snapshot, selection, originalCollapsedSelection)
    }

    return null
  }

  /**
   * Re-apply a paste option over the span a previous paste produced.
   *
   * Resolves the tracked {@link PasteRegion} (relative-position anchors) back to a
   * live range selection, then pastes the new option over it. This replaces the
   * old "undo() + re-apply" flow: switching format is now a self-contained,
   * single-undo-item replace that never depends on the global undo stack (which
   * could merge with prior edits, no-op under re-entrancy, or revert too much/little).
   *
   * @param collapsed when the original paste was at a collapsed cursor, leave a
   *   collapsed caret at the paste point (region start) instead of selecting the content.
   * @returns the new region for the next switch, or null if the region no longer resolves.
   */
  async replacePasteRegion(region: PasteRegion, option: ClipboardPasteOption, collapsed = false): Promise<ClipboardPasteApplyResult | null> {
    const selection = this._resolveRegionToSelection(region)
    if (!selection || selection.start.type !== 'text') return null
    if (!this._assertClipboardSelection(selection, BlockReadonlyOperation.Paste)) return null

    // Each switch is its own undo step: stopCapturing keeps Yjs from time-merging it
    // into the paste (or a prior switch).
    // Collapsed-origin: the caret belongs at the paste point (region start) and stays
    // there across every switch. Park it there BEFORE the change so the undo snapshot
    // records the paste point (not wherever the caret drifted), then
    // captureSelectionBeforeChange picks it up. Net caret position is unchanged → no flash.
    const result = await this._applyPasteOption(option, selection, () => {
      this.doc.crud.undoManager.stopCapturing()
      if (collapsed) this._placeCaretAtRegionStart(region)
      this.doc.crud.undoManager.captureSelectionBeforeChange()
    })
    if (!result) return result

    // Set the final selection ourselves, focusing the editing host FIRST so the caret
    // is visible — the content swap removes the node that held focus, dropping it to
    // <body> ("失焦"). collapsed → caret at the paste point (region start); range →
    // reselect the inserted content.
    this._finishSwitchSelection(result.region ?? region, collapsed)
    return result
  }

  /** Park a collapsed caret at the paste point (region start), syncing the model. */
  private _placeCaretAtRegionStart(region: PasteRegion) {
    const start = this._resolveRegionPoint(region.start)
    if (!start || start.type !== 'text') return
    try {
      const block = this.doc.getBlockById(start.blockId)
      this._setCursorAndSync(block, false, start.offset)
    } catch (e) {
      this.doc.logger.warn('placeCaretAtRegionStart error', e)
    }
  }

  /**
   * Final caret/selection after a switch. Focus the editing host first (the content
   * swap drops DOM focus to <body>, hiding the caret), then assert the selection:
   * collapsed-origin → caret at the paste point (region start — stable across switches
   * and undo); range-origin → reselect [start, end].
   */
  private _finishSwitchSelection(region: PasteRegion, collapsed: boolean) {
    const startJson = this._resolveRegionPoint(region.start)
    if (!startJson || startJson.type !== 'text') return
    const headJson = collapsed ? startJson : (this._resolveRegionPoint(region.end) ?? startJson)

    let block: BlockCraft.BlockComponent | null = null
    try {
      block = this.doc.getBlockById(startJson.blockId)
    } catch {
      // anchor block gone — fall back to the root editing host
    }

    try {
      focusEditingHostForBlock(this.doc, block)
      this.doc.selection.replay({anchor: startJson, head: headJson, commonParent: startJson.blockId})
    } catch (e) {
      this.doc.logger.warn('finishSwitchSelection error', e)
    }
  }

  /**
   * Capture the span [startIndex, endIndex] as relative-position anchors. Called
   * right after a paste transaction commits (Y.Text already reflects the inserted
   * content). `endIndex === null` marks a whole-block end (non-editable last block).
   * Start associates right, end associates left, so the region brackets exactly the
   * inserted content even if a remote peer edits at the boundaries before the switch.
   */
  private _captureRegion(
    startBlockId: string,
    startIndex: number,
    endBlockId: string,
    endIndex: number | null,
  ): PasteRegion | null {
    try {
      const startBlock = this.doc.getBlockById(startBlockId)
      if (!this.doc.isEditable(startBlock)) return null
      const start: PasteRegionPoint = {
        blockId: startBlockId,
        rel: Y.createRelativePositionFromTypeIndex(startBlock.yText, startIndex),
      }

      let end: PasteRegionPoint
      if (endIndex == null) {
        end = {blockId: endBlockId, rel: null}
      } else {
        const endBlock = this.doc.getBlockById(endBlockId)
        end = this.doc.isEditable(endBlock)
          ? {blockId: endBlockId, rel: Y.createRelativePositionFromTypeIndex(endBlock.yText, endIndex, -1)}
          : {blockId: endBlockId, rel: null}
      }
      return {start, end}
    } catch (e) {
      this.doc.logger.warn('capturePasteRegion error', e)
      return null
    }
  }

  private _resolveRegionToSelection(region: PasteRegion): BlockCraft.Selection | null {
    const anchor = this._resolveRegionPoint(region.start)
    if (!anchor || anchor.type !== 'text') return null
    const head = this._resolveRegionPoint(region.end)
    if (!head) return null

    // Build the selection WITHOUT a DOM round-trip (no replay → no cursor flash).
    // applyPasteOption works on the model selection directly; moving the live cursor
    // to the region first would visibly jump it on every switch.
    return this.doc.selection.createSelection({anchor, head, commonParent: anchor.blockId})
  }

  private _resolveRegionPoint(point: PasteRegionPoint): ISelectionPointJSON | null {
    let block: BlockCraft.BlockComponent
    try {
      block = this.doc.getBlockById(point.blockId)
    } catch {
      return null
    }
    if (point.rel === null) {
      return {blockId: point.blockId, type: 'selected'}
    }
    if (!this.doc.isEditable(block)) return null
    const abs = Y.createAbsolutePositionFromRelativePosition(point.rel, this.doc.yDoc)
    if (!abs || abs.type !== block.yText) return null
    const offset = Math.max(0, Math.min(abs.index, block.textLength))
    return {blockId: point.blockId, type: 'text', offset}
  }

  private async _applyTextPasteOption(
    prepared: TextPastePayload,
    selection: BlockCraft.Selection,
    originalCollapsedSelection: ReturnType<BlockCraft.Selection['toJSON']> | null
  ): Promise<ClipboardPasteApplyResult | null> {
    if (selection.start.type !== 'text') return null

    const editableBlock = selection.firstBlock as EditableBlockComponent
    const fromIndex = selection.start.offset
    const {textLines, appendedSnapshots} = prepared

    // Delete + insert in ONE transaction → a single undo step (so Ctrl+Z reverts the
    // whole switch, not just the insert leaving the delete behind).
    this.doc.crud.transact(() => {
      if (!selection.collapsed) {
        this.deleteContentFromSelection(selection)
      }
      editableBlock.replaceText(fromIndex, 0, textLines[0])
      if (appendedSnapshots.length) {
        this.doc.crud.insertBlocksAfter(editableBlock, appendedSnapshots)
      }
    })

    await nextTick()

    const len0 = textLines[0].length
    if (!this._isBlockAlive(editableBlock)) {
      return {anchorBlockId: editableBlock.id, region: null}
    }
    const lastAppended = appendedSnapshots.length
      ? this._getBlockByIdSafe(appendedSnapshots[appendedSnapshots.length - 1].id)
      : null
    if (appendedSnapshots.length && !lastAppended) {
      return {anchorBlockId: editableBlock.id, region: null}
    }
    const region = lastAppended
      ? this._captureRegion(editableBlock.id, fromIndex, lastAppended.id, this.doc.isEditable(lastAppended) ? lastAppended.textLength : null)
      : this._captureRegion(editableBlock.id, fromIndex, editableBlock.id, fromIndex + len0)

    if (selection.collapsed) {
      this._restoreCollapsedSelectionAndSync(originalCollapsedSelection)
    } else if (!lastAppended) {
      this._setTextRangeAndSync(editableBlock, fromIndex, len0)
    } else {
      this._setCrossBlockRangeAndSync(editableBlock, fromIndex, lastAppended)
    }
    return {anchorBlockId: editableBlock.id, region}
  }

  private async _applySnapshotPasteOption(
    snapshot: IBlockSnapshot,
    selection: BlockCraft.Selection,
    originalCollapsedSelection: ReturnType<BlockCraft.Selection['toJSON']> | null
  ): Promise<ClipboardPasteApplyResult | null> {
    if (selection.start.type !== 'text') return null
    if (snapshot.nodeType !== BlockNodeType.root || !snapshot.children.length) return null
    this._sanitizePasteSnapshot(snapshot)

    const editableBlock = selection.firstBlock as EditableBlockComponent
    const fromIndex = selection.start.offset
    const fromLength = selection.isInSameBlock && selection.end.type === 'text'
      ? selection.end.offset - fromIndex
      : editableBlock.textLength - fromIndex
    const {isInSameBlock, collapsed} = selection
    const snapshots: IBlockSnapshot[] = snapshot.children as IBlockSnapshot[]
    replaceSnapshotsIdDeeply(snapshots)
    rebasePasteSnapshotsDepth(snapshots, editableBlock.props?.depth)

    // All structural writes go into ONE transaction so the entire re-apply is a
    // single undo step (matching onPaste). Previously delete/split/insert landed in
    // separate Yjs transactions that only merged by a 500ms timer, so Ctrl+Z could
    // revert just a fragment of the switch — losing content or restoring a mid-state.
    let outcome: SnapshotPasteOutcome
    if (isInSameBlock) {
      outcome = this._executeSameBlockSnapshotPaste(editableBlock, fromIndex, fromLength, snapshots)
    } else {
      outcome = this._executeCrossBlockSnapshotPaste(selection, editableBlock, fromIndex, snapshots)
    }

    await nextTick()

    if (outcome.kind === 'prepended') {
      const firstBlock = this._getBlockByIdSafe(outcome.firstBlockId)
      const endBlock = this._getBlockByIdSafe(outcome.lastBlockId)
      if (!firstBlock || !endBlock) {
        return {anchorBlockId: editableBlock.id, region: null}
      }
      const region = this._captureRegion(
        firstBlock.id,
        0,
        endBlock.id,
        this.doc.isEditable(endBlock) ? endBlock.textLength : null,
      )
      this._setCursorAndSync(endBlock, true)
      return {anchorBlockId: firstBlock.id, region}
    }

    if (!this._isBlockAlive(editableBlock)) {
      return {anchorBlockId: editableBlock.id, region: null}
    }

    if (outcome.kind === 'inline') {
      const region = this._captureRegion(editableBlock.id, fromIndex, editableBlock.id, fromIndex + outcome.insertLength)
      if (collapsed) {
        this._restoreCollapsedSelectionAndSync(originalCollapsedSelection)
      } else {
        this._setTextRangeAndSync(editableBlock, fromIndex, outcome.insertLength)
      }
      return {anchorBlockId: editableBlock.id, region}
    }

    const endBlock = this._getBlockByIdSafe(outcome.lastBlockId)
    if (!endBlock) {
      return {anchorBlockId: editableBlock.id, region: null}
    }
    const region = this._captureRegion(
      editableBlock.id, fromIndex,
      endBlock.id, this.doc.isEditable(endBlock) ? endBlock.textLength : null,
    )
    if (collapsed) {
      this._restoreCollapsedSelectionAndSync(originalCollapsedSelection)
    } else {
      this._setCrossBlockRangeAndSync(editableBlock, fromIndex, endBlock)
    }
    return {anchorBlockId: editableBlock.id, region}
  }

  /**
   * Paste at a gap cursor (collapsed selection beside a void/container block).
   *
   * Inserts the clipboard blocks as SIBLINGS at the gap index — gap-before inserts
   * before the block, gap-after inserts after it — and KEEPS the void/container
   * block (never replaces it). Falls back to a plain-text paragraph paste when no
   * structured snapshot is available.
   *
   * @returns the applied paste result when blocks were inserted, or null on no-op
   *   (nothing usable on the clipboard, or the gap block's parent is gone).
   */
  private async _applyGapPaste(selection: BlockCraft.Selection, state: ClipboardEventState): Promise<ClipboardPasteApplyResult | null> {
    const gapPoint = selection.start as IGapSelectionPoint
    const gapBlock = gapPoint.block
    if (!gapBlock?.parentId) return null

    const gapDepth = gapBlock.props?.depth ?? 0
    const payload = await this._collectGapPasteSnapshot(state, gapDepth)
    const rootSnapshot = payload?.rootSnapshot
    if (!rootSnapshot || !rootSnapshot.children.length || rootSnapshot.nodeType !== BlockNodeType.root) {
      return null
    }
    try {
      this.doc.readonlyManager?.assertInsertable(
        gapBlock.parentId,
        BlockReadonlyOperation.Paste,
        'clipboard',
      )
    } catch (error) {
      if (!(error instanceof BlockReadonlyError)) throw error
      return null
    }

    const altPlainText = this._sanitizePasteText(state.getData(ClipboardDataType.TEXT) || '') || null
    const markdownText = this._sanitizePasteText(getMarkdownClipboardText(state) || '') || (altPlainText && looksLikeMarkdown(altPlainText) ? altPlainText : null)

    if (!this._prepareSourceSnapshot(rootSnapshot)) return null

    const savedHtmlSnapshot = payload.exposeFormattedSnapshot ? cloneSnapshot(rootSnapshot) : null
    const snapshots: IBlockSnapshot[] = rootSnapshot.children as IBlockSnapshot[]
    replaceSnapshotsIdDeeply(snapshots)
    rebasePasteSnapshotsDepth(snapshots, gapDepth)

    // Insert as siblings at the gap index. insertBlocksBefore/After resolve the
    // parent + index from the live block and run inside their own transaction, so
    // the void/container block is preserved (no delete) and this is a single undo step.
    const inserted = gapPoint.side === 'after'
      ? this.doc.crud.insertBlocksAfter(gapBlock, snapshots)
      : this.doc.crud.insertBlocksBefore(gapBlock, snapshots)
    if (!inserted.length) return null

    await nextTick()

    // Place the caret in the last inserted block (end of its text, or whole-block).
    const lastBlock = inserted[inserted.length - 1]
    this._setCursorAndSync(lastBlock, true)

    const region = this._captureGapPasteRegion(inserted)
    const result = {
      anchorBlockId: region?.start.blockId ?? lastBlock.id,
      region,
    }

    if (payload.exposeFormattedSnapshot) {
      this.pasteFormatData$.next({
        anchorBlockId: result.anchorBlockId,
        appliedType: payload.appliedType,
        htmlSnapshot: savedHtmlSnapshot,
        plainText: altPlainText,
        markdownText,
        region,
        collapsed: true,
      })
    }

    return result
  }

  /**
   * Resolve the clipboard payload to a root snapshot for a gap paste, trying the
   * structured formats first (internal snapshot → web-custom snapshot → source adapters →
   * HTML adapter) and falling back to splitting plain text into paragraphs.
   */
  private async _collectGapPasteSnapshot(state: ClipboardEventState, gapDepth: number): Promise<GapPastePayload | undefined> {
    let rootSnapshot: IBlockSnapshot | undefined
    let exposeFormattedSnapshot = false

    if (state.dataTypes.includes(ClipboardDataType.BLOCKCRAFT_SNAPSHOT)) {
      rootSnapshot = parseClipboardSnapshot(state.getData(ClipboardDataType.BLOCKCRAFT_SNAPSHOT)) || undefined
      exposeFormattedSnapshot = !!rootSnapshot
    }
    if (!rootSnapshot && state.dataTypes.includes(BLOCKCRAFT_WEB_SNAPSHOT_MIME)) {
      rootSnapshot = parseClipboardSnapshot(state.getData(BLOCKCRAFT_WEB_SNAPSHOT_MIME)) || undefined
      exposeFormattedSnapshot = !!rootSnapshot
    }

    if (!rootSnapshot) {
      rootSnapshot = this._parseSourceData(state)
      exposeFormattedSnapshot = !!rootSnapshot
    }

    if (!rootSnapshot && state.dataTypes.includes(ClipboardDataType.HTML)) {
      const htmlString = state.getData(ClipboardDataType.HTML)
      if (htmlString) {
        rootSnapshot = parseClipboardSnapshotFromHtml(htmlString) || undefined
        exposeFormattedSnapshot = !!rootSnapshot
        if (!rootSnapshot) {
          rootSnapshot = this._parseSourceHtml(htmlString)
          exposeFormattedSnapshot = !!rootSnapshot
        }
        if (!rootSnapshot) {
          const htmlAdapter = this.adapter?.getAdapter(ClipboardDataType.HTML)
          if (htmlAdapter) {
            if (!checkIncomingSourceSize(this.doc, htmlAdapter, htmlString)) return undefined
            try {
              rootSnapshot = await htmlAdapter.toSnapshot(htmlString)
              exposeFormattedSnapshot = !!rootSnapshot
            } catch (e) {
              this.doc.logger.warn('html2snapshot error in gap paste', e)
            }
          }
        }
      }
    }

    // Plain-text fallback: one paragraph per line, wrapped in a root snapshot.
    if (!rootSnapshot && state.dataTypes.includes(ClipboardDataType.TEXT)) {
      const text = state.getData(ClipboardDataType.TEXT)
      if (!text) return undefined
      const normalizedText = this._sanitizePasteText(text)
      // Source preparation is allowed to rewrite this fallback snapshot. Only
      // reject raw text here when no later source hook can shrink it.
      if (!this._sourceAdapters.some(adapter => adapter.prepareSnapshot)
        && !checkIncomingTextSize(this.doc, normalizedText, {splitLines: true})) return undefined
      const lines = normalizedText.replace(/[\n\r]+$/, '').split('\n')
      const paras = lines.map(line =>
        this.doc.schemas.createSnapshot('paragraph', [parsePastedTextLinks(line), {depth: gapDepth}])
      )
      rootSnapshot = this._wrapSnapshotsByRoot(paras)
    }

    return rootSnapshot
      ? {rootSnapshot, appliedType: exposeFormattedSnapshot ? 'html' : 'plain-text', exposeFormattedSnapshot}
      : undefined
  }

  private _captureGapPasteRegion(inserted: BlockCraft.BlockComponent[]): PasteRegion | null {
    const firstBlock = inserted[0]
    const lastBlock = inserted[inserted.length - 1]
    if (!firstBlock || !lastBlock || !this.doc.isEditable(firstBlock)) return null

    return this._captureRegion(
      firstBlock.id,
      0,
      lastBlock.id,
      this.doc.isEditable(lastBlock) ? lastBlock.textLength : null,
    )
  }

  private _restoreCollapsedSelectionAndSync(selectionJSON: ReturnType<BlockCraft.Selection['toJSON']> | null) {
    if (!selectionJSON) return

    try {
      this.doc.selection.replay(selectionJSON)
    } catch (e) {
      this.doc.logger.warn('restoreCollapsedPasteSelection error', e)
    }
  }

  private _isBlockAlive(block: BlockCraft.BlockComponent | null | undefined): block is BlockCraft.BlockComponent {
    if (!block) return false
    if (typeof (this.doc as any).getBlockById !== 'function') return true
    try {
      return this.doc.getBlockById(block.id) === block
    } catch {
      return false
    }
  }

  private _getBlockByIdSafe(id: string): BlockCraft.BlockComponent | null {
    try {
      return this.doc.getBlockById(id)
    } catch {
      return null
    }
  }

  private _setInlineRangeIfAlive(block: EditableBlockComponent, index: number, length?: number) {
    if (!this._isBlockAlive(block)) return false
    const rangeLength = length ?? 0
    if (
      !Number.isInteger(index) ||
      !Number.isInteger(rangeLength) ||
      index < 0 ||
      rangeLength < 0 ||
      index + rangeLength > block.textLength
    ) {
      return false
    }
    try {
      focusEditingHostForBlock(this.doc, block)
      if (rangeLength > 0) {
        this.doc.selection.setSelection(
          {blockId: block.id, type: 'text', offset: index, block} as any,
          {blockId: block.id, type: 'text', offset: index + rangeLength, block} as any,
        )
      } else {
        this.doc.selection.setCursorAt(block, index)
      }
      this.doc.selection.scrollSelectionIntoView?.()
      return true
    } catch (e) {
      this.doc.logger.warn('setInlineRange after paste failed', e)
      return false
    }
  }

  private _setTextRangeAndSync(block: EditableBlockComponent, index: number, length: number) {
    this._setInlineRangeIfAlive(block, index, length)
  }

  private _setCrossBlockRangeAndSync(startBlock: EditableBlockComponent, startOffset: number, endBlock: BlockCraft.BlockComponent) {
    if (!this._isBlockAlive(startBlock) || !this._isBlockAlive(endBlock)) return
    try {
      focusEditingHostForBlock(this.doc, startBlock)
      this.doc.selection.setSelection({
        blockId: startBlock.id,
        type: 'text',
        offset: startOffset,
        block: startBlock,
      } as any, (this.doc.isEditable(endBlock) ? {
        blockId: endBlock.id,
        type: 'text',
        offset: endBlock.textLength,
        block: endBlock,
      } : {
        blockId: endBlock.id,
        type: 'selected',
        block: endBlock,
      }) as any)
      this.doc.selection.scrollSelectionIntoView?.()
    } catch (e) {
      this.doc.logger.warn('setCrossBlockRange after paste failed', e)
    }
  }

  private _setCursorAndSync(block: BlockCraft.BlockComponent, atEnd = false, index?: number) {
    if (!this._isBlockAlive(block)) return
    try {
      focusEditingHostForBlock(this.doc, block)
      if (this.doc.isEditable(block)) {
        const offset = index ?? (atEnd ? block.textLength : 0)
        this.doc.selection.setCursorAt(block, offset)
      } else if (!focusBlockSelectionEdge(this.doc, block, !atEnd)) {
        this.doc.selection.setCursorAtBlock(block, !atEnd, false)
      }
      this.doc.selection.scrollSelectionIntoView?.()
    } catch (e) {
      this.doc.logger.warn('setCursor after paste failed', e)
    }
  }

  @EventListen('copy')
  async onCopy(context: UIEventStateContext) {
    const state = context.get('clipboardState')
    state.raw.preventDefault()
    this.copyFromSelection(state.selection, state.clipboardData!)
    return true
  }

  @EventListen('cut')
  onCut(context: UIEventStateContext) {
    const state = context.get('clipboardState')
    context.preventDefault()

    const sel = state.selection
    if (!this._assertClipboardSelection(sel, BlockReadonlyOperation.Cut)) return true
    const startType = sel.start.type
    const startBlockId = sel.start.blockId
    const startOffset = startType === 'text' ? sel.start.offset : 0
    this.copyFromSelection(sel, state.clipboardData!).then(() => {
      if (!this._assertClipboardSelection(sel, BlockReadonlyOperation.Cut)) return
      // 异步复制期间端点块可能被远端删除：内容已入剪贴板，删除环节安全放弃，
      // 避免对悬空选区执行删除时未捕获异常中断整个 cut 流程
      const startAlive = !!this.doc.vm.get(startBlockId)
      const endAlive = sel.isInSameBlock || !!this.doc.vm.get(sel.end.blockId)
      if (!startAlive || !endAlive) {
        this.doc.logger.warn('cut: selection block removed during copy, skip delete')
        return
      }
      this.deleteContentFromSelection(sel)
      if (startType === 'text') {
        const block = this.doc.getBlockById(startBlockId) as EditableBlockComponent | null
        if (!block) return
        // 远端并发编辑后旧 offset 可能越界，夹取到现存文本范围
        this.doc.selection.setCursorAt(block as any, Math.min(startOffset, block.textLength))
      }
    }).catch(e => {
      this.doc.logger.warn('cut: delete after copy failed', e)
    })
    return true
  }

  @EventListen('paste')
  async onPaste(context: UIEventStateContext) {
    context.preventDefault()
    this.pasteFormatData$.next(null)
    const state = context.get('clipboardState')

    // Dev-only: dump raw clipboard formats. No-op unless window.__BC_PASTE_LOG__ is set.
    logPasteFormats(state.clipboardData)

    const selection = state.selection
    if (this.doc.placement?.isAbsoluteObjectSelection(selection)) {
      return this._applyAbsoluteObjectPaste(selection, state)
    }
    if (!this._assertClipboardSelection(selection, BlockReadonlyOperation.Paste)) {
      return false
    }

    // Gap cursor paste: insert clipboard blocks as siblings beside the void/container
    // block (keeping it), instead of the text-only paste path below.
    if (selection.start.type === 'gap') {
      return !!(await this._applyGapPaste(selection, state))
    }

    if (selection.start.type !== 'text') return

    const editableBlock = selection.firstBlock as EditableBlockComponent
    // HTML 异步解析路径会在 await 后用 RelativePosition 重解析这两个坐标，其余路径同步使用
    let fromIndex = selection.start.offset
    let fromLength = selection.isInSameBlock && selection.end.type === 'text'
      ? selection.end.offset - fromIndex
      : editableBlock.textLength - fromIndex
    const {isInSameBlock, collapsed} = selection

    // 纯文本块，或只要求粘贴降级为纯文本的可格式化块。
    const pastePlainTextOnly = editableBlock.plainTextOnly ||
      this.doc.schemas?.get?.(editableBlock.flavour, false)
        ?.metadata.pastePlainTextOnly === true
    if (pastePlainTextOnly) {
      const text = this._sanitizePasteText(state.clipboardData?.getData(ClipboardDataType.TEXT) || '')
      if (!text) return false
      if (!checkIncomingContentSize(this.doc, {inline: [{insert: text}]})) return true
      editableBlock.replaceText(fromIndex, fromLength, text)
      // 收缩选区粘贴后不重设光标位置；仅范围选区时把粘贴内容选中
      if (!collapsed) {
        nextTick().then(() => this._setInlineRangeIfAlive(editableBlock, fromIndex, text.length))
      }
      return true
    }

    // file
    if (state.dataTypes.includes(ClipboardDataType.FILES)) {
      return false
    }

    let rootSnapshot: IBlockSnapshot | undefined

    // internal snapshot —— 优先取直 MIME；若被 navigator.clipboard.write 覆盖到
    // `web ` 前缀变体下也能恢复，保证 BC↔BC 内部粘贴不依赖 HTML marker 路径。
    if (!rootSnapshot && state.dataTypes.includes(ClipboardDataType.BLOCKCRAFT_SNAPSHOT)) {
      rootSnapshot = parseClipboardSnapshot(state.getData(ClipboardDataType.BLOCKCRAFT_SNAPSHOT)) || undefined
    }
    if (!rootSnapshot && state.dataTypes.includes(BLOCKCRAFT_WEB_SNAPSHOT_MIME)) {
      rootSnapshot = parseClipboardSnapshot(state.getData(BLOCKCRAFT_WEB_SNAPSHOT_MIME)) || undefined
    }

    // 来源适配同步解析私有结构；不识别时继续 HTML / 纯文本回退。
    if (!rootSnapshot) rootSnapshot = this._parseSourceData(state)

    // HTML marker → 来源 HTML 适配 → 通用 HtmlAdapter；只有通用解析存在异步间隙。
    if (!rootSnapshot && state.dataTypes.includes(ClipboardDataType.HTML)) {
      const htmlString = state.getData(ClipboardDataType.HTML)
      if (htmlString) {
        rootSnapshot = parseClipboardSnapshotFromHtml(htmlString) || undefined
        if (!rootSnapshot) rootSnapshot = this._parseSourceHtml(htmlString)
        if (!rootSnapshot) {
          const htmlAdapter = this.adapter?.getAdapter(ClipboardDataType.HTML)
          if (htmlAdapter) {
            if (!checkIncomingSourceSize(this.doc, htmlAdapter, htmlString)) return true
            // HTML 解析是本流程唯一的异步间隙：解析期间远端可能编辑/删除锚点块，
            // 事件时刻捕获的 fromIndex/fromLength 会漂移。用 RelativePosition
            // 锚定选区端点（一次性创建，无热路径开销），解析完成后重解析回绝对坐标
            const anchorStart = Y.createRelativePositionFromTypeIndex(editableBlock.yText, fromIndex)
            const anchorEnd = Y.createRelativePositionFromTypeIndex(editableBlock.yText, fromIndex + fromLength)
            try {
              rootSnapshot = await htmlAdapter.toSnapshot(htmlString)
            } catch (e) {
              this.doc.logger.warn('html2snapshot error', e)
            }
            // 锚点块在解析期间被远端删除：数据未动，放弃本次粘贴（安全降级）
            if (!this.doc.vm.get(editableBlock.id)) {
              this.doc.logger.warn('paste: anchor block removed during html parsing, abort')
              return false
            }
            const liveStart = Y.createAbsolutePositionFromRelativePosition(anchorStart, this.doc.yDoc)
            const liveEnd = Y.createAbsolutePositionFromRelativePosition(anchorEnd, this.doc.yDoc)
            const liveMax = editableBlock.textLength
            fromIndex = Math.max(0, Math.min(liveStart?.index ?? fromIndex, liveMax))
            fromLength = Math.max(0, Math.min(liveEnd?.index ?? (fromIndex + fromLength), liveMax) - fromIndex)
          }
        }
      }
    }

    // 插入/克隆前清理来源临时数据；下一 tick 执行收尾，继续使用原 snapshot 的最终 ID。
    if (rootSnapshot && !this._prepareSourceSnapshot(rootSnapshot)) return true

    // HTML parsing can yield to remote collaboration. Recheck immediately
    // before the first mutation so a newly locked target cannot be changed.
    if (!this._assertClipboardSelection(selection, BlockReadonlyOperation.Paste)) {
      return false
    }

    // Collect alternative format data before mutations (plugin uses this for format selector)
    const altPlainText = this._sanitizePasteText(state.getData(ClipboardDataType.TEXT) || '') || null
    const savedHtmlSnapshot = rootSnapshot ? cloneSnapshot(rootSnapshot) : null
    const markdownText = this._sanitizePasteText(getMarkdownClipboardText(state) || '') || (altPlainText && looksLikeMarkdown(altPlainText) ? altPlainText : null)

    const emitFormatData = (
      appliedType: ClipboardPasteFormatType,
      region: PasteRegion | null,
      anchorBlockId = editableBlock.id,
    ) => {
      this.pasteFormatData$.next({
        anchorBlockId,
        appliedType,
        htmlSnapshot: savedHtmlSnapshot,
        plainText: altPlainText,
        markdownText,
        region,
        collapsed,
      })
    }

    if (rootSnapshot && rootSnapshot.children.length && rootSnapshot.nodeType === BlockNodeType.root) {
      const snapshots: IBlockSnapshot[] = rootSnapshot.children as IBlockSnapshot[]

      replaceSnapshotsIdDeeply(snapshots)
      rebasePasteSnapshotsDepth(snapshots, editableBlock.props?.depth)

      let outcome: SnapshotPasteOutcome
      if (isInSameBlock) {
        outcome = this._executeSameBlockSnapshotPaste(editableBlock, fromIndex, fromLength, snapshots)
      } else {
        // 端点存活校验：HTML 异步解析期间选区端点块可能已被远端删除
        const endPoint = state.selection.end
        if (endPoint.blockId !== editableBlock.id && !this.doc.vm.get(endPoint.blockId)) {
          this.doc.logger.warn('paste: selection end block removed during parsing, abort')
          return false
        }
        outcome = this._executeCrossBlockSnapshotPaste(state.selection, editableBlock, fromIndex, snapshots)
      }

      if (outcome.kind === 'inline') {
        outcome.insertLength > 0 && nextTick().then(() => {
          collapsed
            ? this._setInlineRangeIfAlive(editableBlock, fromIndex + outcome.insertLength)
            : this._setInlineRangeIfAlive(editableBlock, fromIndex, outcome.insertLength)
        })
        emitFormatData('html', this._captureRegion(editableBlock.id, fromIndex, editableBlock.id, fromIndex + outcome.insertLength))
        return
      }

      if (outcome.kind === 'prepended') {
        const firstBlock = this._getBlockByIdSafe(outcome.firstBlockId)
        const endBlock = this._getBlockByIdSafe(outcome.lastBlockId)
        if (!firstBlock || !endBlock) return true
        nextTick().then(() => this._setCursorAndSync(endBlock, true))
        emitFormatData(
          'html',
          this._captureRegion(
            firstBlock.id,
            0,
            endBlock.id,
            this.doc.isEditable(endBlock) ? endBlock.textLength : null,
          ),
          firstBlock.id,
        )
        return true
      }

      // 粘贴块的选区设置（原 chain.tap 逻辑；插入已在上方事务内完成）
      const endBlock = this._getBlockByIdSafe(outcome.lastBlockId)
      if (!endBlock) return true
      if (!collapsed) {
        this.doc.selection.setSelection({
          blockId: editableBlock.id,
          type: 'text',
          offset: fromIndex,
          block: editableBlock,
        } as any, (this.doc.isEditable(endBlock) ? {
          blockId: endBlock.id,
          type: 'text',
          offset: endBlock.textLength,
          block: endBlock,
        } : {
          blockId: endBlock.id,
          type: 'selected',
          block: endBlock,
        }) as any)
      }
      emitFormatData('html', this._captureRegion(
        editableBlock.id, fromIndex,
        endBlock.id, this.doc.isEditable(endBlock) ? endBlock.textLength : null,
      ))
      return true
    }

    // plain-text
    if (state.dataTypes.includes(ClipboardDataType.TEXT)) {
      let text = altPlainText
      if (!text) return false
      text = text.replace(/\n$/g, '')
      const prepared = this._prepareTextPaste(text, editableBlock, true)
      if (!prepared) return true
      const {textLines, firstLineDeltas, appendedSnapshots} = prepared
      const linkDelta = isInSameBlock && textLines.length === 1 && firstLineDeltas.length === 1
        && firstLineDeltas[0].attributes?.['a:link'] ? firstLineDeltas[0] : null
      if (linkDelta) {
        selection.collapsed ?
          editableBlock.insertText(fromIndex, textLines[0], linkDelta.attributes)
          : editableBlock.formatText(fromIndex, fromLength, linkDelta.attributes)
        nextTick().then(() => {
          collapsed
            ? this._setInlineRangeIfAlive(editableBlock, fromIndex + textLines[0].length)
            : this._setInlineRangeIfAlive(editableBlock, fromIndex, fromLength)
        })
        return true
      }

      let finalCursorBlockId = editableBlock.id
      let finalCursorOffset = fromIndex + textLines[0].length
      this.doc.crud.transact(() => {
        if (isInSameBlock) {
          editableBlock.replaceText(fromIndex, fromLength, textLines[0])
          let offset = fromIndex
          for (const delta of firstLineDeltas) {
            const length = (delta.insert as string).length
            if (delta.attributes?.['a:link']) editableBlock.formatText(offset, length, delta.attributes)
            offset += length
          }
        } else {
          this.deleteContentFromSelection(state.selection)
          editableBlock.applyDeltaOperations([{retain: fromIndex}, ...firstLineDeltas])
        }
        if (textLines.length > 1) {
          const inserted = this.doc.crud.insertBlocksAfter(editableBlock, appendedSnapshots)
          const lastInserted = inserted[inserted.length - 1]
          finalCursorBlockId = lastInserted?.id ?? appendedSnapshots[appendedSnapshots.length - 1].id
          finalCursorOffset = textLines[textLines.length - 1].length
        }
      })
      if (markdownText) {
        emitFormatData('plain-text', this._captureRegion(
          editableBlock.id,
          fromIndex,
          finalCursorBlockId,
          finalCursorOffset,
        ))
      }
      requestAnimationFrame(() => {
        const finalBlock = this._getBlockByIdSafe(finalCursorBlockId)
        if (!finalBlock || !this.doc.isEditable(finalBlock)) return
        this._setCursorAndSync(
          finalBlock,
          false,
          Math.min(finalCursorOffset, finalBlock.textLength),
        )
      })
      return true
    }

    return false
  }

  private _createSplitTailSnapshot(
    editableBlock: EditableBlockComponent,
    sliceDeltas: DeltaInsert[],
  ): IBlockSnapshot {
    const nextStyle = resolveNextParagraphStyle(editableBlock.flavour, editableBlock.props, false)
    return this.doc.schemas.createSnapshot(
      nextStyle.flavour as any,
      [sliceDeltas, nextStyle.props] as any,
    )
  }

  private _canMergeFirstSnapshot(
    editableBlock: EditableBlockComponent,
    firstSnapshot: IBlockSnapshot,
    checkHeading: boolean,
  ): firstSnapshot is Extract<IBlockSnapshot, {nodeType: BlockNodeType.editable}> {
    if (firstSnapshot.nodeType !== BlockNodeType.editable) return false
    if (firstSnapshot.flavour !== 'paragraph' && firstSnapshot.flavour !== editableBlock.flavour) return false
    if (!checkHeading) return true
    return compareSimpleValue(firstSnapshot.props['heading'] as SimpleBasicType, editableBlock.props['heading']) <= 0
  }

  private _mergedEmptyBlockLineHeightPatch(
    editableBlock: EditableBlockComponent,
    firstSnapshot: Extract<IBlockSnapshot, {nodeType: BlockNodeType.editable}>,
  ): Partial<IEditableBlockProps> | null {
    if (editableBlock.textLength !== 0 || editableBlock.plainTextOnly) return null
    const resolved = resolveParagraphLineHeight(firstSnapshot.props)
    if (resolved.mode === 'fixed' && resolved.value !== null) {
      return editableBlock.props?.['lh'] != null ? {lhf: resolved.value, lh: null} : {lhf: resolved.value}
    }
    if (resolved.mode === 'multiple' && resolved.value !== null) {
      return editableBlock.props?.['lhf'] != null ? {lh: resolved.value, lhf: null} : {lh: resolved.value}
    }
    return null
  }

  private _executeSameBlockSnapshotPaste(
    editableBlock: EditableBlockComponent,
    fromIndex: number,
    fromLength: number,
    snapshots: IBlockSnapshot[],
  ): SnapshotPasteOutcome {
    const textLength = editableBlock.textLength
    const firstSnapshot = snapshots[0]
    const canMergeFirst = this._canMergeFirstSnapshot(editableBlock, firstSnapshot, true)
    const mergedLineHeightPatch = canMergeFirst
      ? this._mergedEmptyBlockLineHeightPatch(editableBlock, firstSnapshot)
      : null

    // 分支 ①：单块可合并内容 → 行内替换/插入，不拆块
    if (snapshots.length === 1 && canMergeFirst) {
      const insertLength = deltaStrLength(firstSnapshot.children)
      const ops: DeltaOperation[] = [{retain: fromIndex}, ...firstSnapshot.children]
      // 删除 + 插入并入同一事务：协同方观察不到「已删未插」的中间态
      this.doc.crud.transact(() => {
        editableBlock.deleteText(fromIndex, fromLength)
        editableBlock.applyDeltaOperations(ops)
        if (mergedLineHeightPatch) editableBlock.updateProps(mergedLineHeightPatch as any)
      })
      return {kind: 'inline', insertLength}
    }

    // 分支 ②：非空块段首折叠光标 → 作为前置兄弟块插入原块之前，保留原块身份/状态与修订边界
    if (fromIndex === 0 && fromLength === 0 && textLength > 0) {
      const targetPropsPatch = alignOrderedPrependBoundary(editableBlock, snapshots)
      const firstBlockId = snapshots[0].id
      const lastBlockId = snapshots[snapshots.length - 1].id
      const applyPrepend = () => {
        const inserted = this.doc.crud.insertBlocksBefore(editableBlock, snapshots)
        if (inserted.length && targetPropsPatch) {
          editableBlock.updateProps(targetPropsPatch as any)
        }
      }
      this.doc.crud.transact(() => {
        if (this.doc.revisions?.isTracking) {
          this.doc.revisions.runInGroup(applyPrepend)
          return
        }
        applyPrepend()
      })
      return {kind: 'prepended', firstBlockId, lastBlockId}
    }

    // 分支 ③ / ④：块中拆分或块尾覆盖插入；全部写入合并进单一事务，协同方无中间态
    const ops: DeltaOperation[] = [{retain: fromIndex}]
    if (canMergeFirst) {
      ops.push(...firstSnapshot.children)
      snapshots.shift()
    }
    const lastBlockId = snapshots[snapshots.length - 1].id

    this.doc.crud.transact(() => {
      if (this.doc.revisions?.isTracking && fromIndex + fromLength < textLength) {
        this._pasteMultipleSnapshotsWithRevisionTracking(
          editableBlock,
          fromIndex,
          fromLength,
          ops.slice(1) as DeltaInsert[],
          snapshots,
        )
        return
      }
      if (this.doc.revisions?.isTracking) {
        this.doc.revisions.runInGroup(() => {
          editableBlock.deleteText(fromIndex, fromLength)
          editableBlock.applyDeltaOperations(ops)
          if (mergedLineHeightPatch) editableBlock.updateProps(mergedLineHeightPatch as any)
          this.doc.crud.insertBlocksAfter(editableBlock, snapshots)
        })
        return
      }
      if (fromIndex + fromLength < textLength) {
        ops.push({delete: textLength - fromIndex})
        const sliceDeltas = sliceDelta(editableBlock.textDeltas(), fromIndex + fromLength, textLength)
        const splitSnapshot = this._createSplitTailSnapshot(editableBlock, sliceDeltas)
        this.doc.crud.insertBlocksAfter(editableBlock, [splitSnapshot])
      } else {
        editableBlock.deleteText(fromIndex, fromLength)
      }
      editableBlock.applyDeltaOperations(ops)
      if (mergedLineHeightPatch) editableBlock.updateProps(mergedLineHeightPatch as any)
      this.doc.crud.insertBlocksAfter(editableBlock, snapshots)
    })

    return {kind: 'appended', lastBlockId}
  }

  private _executeCrossBlockSnapshotPaste(
    selection: BlockCraft.Selection,
    editableBlock: EditableBlockComponent,
    fromIndex: number,
    snapshots: IBlockSnapshot[],
  ): SnapshotPasteOutcome {
    let mergedInsertLength = 0
    // 跨块粘贴：删选区 + 首块合并 + 插入后续块并入同一事务。
    // 注：deleteContentFromSelection 内部 _replaceText 原设计是「删除事务 +
    // 独立 append 事务」两步；嵌套后被 Yjs 合并为单事务——这是有意为之：
    // 整次粘贴成为一步 undo，远端也只观察到一次原子变更。观察者收到的
    // 合并 delta 若超出增量应用能力，会走一致性检查 → rerender 兜底。
    this.doc.crud.transact(() => {
      this.deleteContentFromSelection(selection)

      const firstSnapshot = snapshots[0]
      if (this._canMergeFirstSnapshot(editableBlock, firstSnapshot, false)) {
        mergedInsertLength = deltaStrLength(firstSnapshot.children)
        editableBlock.applyDeltaOperations([{retain: fromIndex}, ...firstSnapshot.children])
        snapshots.shift()
      }

      if (snapshots.length) {
        this.doc.crud.insertBlocksAfter(editableBlock, snapshots)
      }
    })

    return snapshots.length
      ? {kind: 'appended', lastBlockId: snapshots[snapshots.length - 1].id}
      : {kind: 'inline', insertLength: mergedInsertLength}
  }

  private _pasteMultipleSnapshotsWithRevisionTracking(
    editableBlock: EditableBlockComponent,
    fromIndex: number,
    fromLength: number,
    inlineInsertDeltas: DeltaInsert[],
    trailingSnapshots: IBlockSnapshot[],
  ): void {
    const revisions = this.doc.revisions
    const parentId = editableBlock.parentId
    if (!revisions || !parentId) return

    revisions.runInGroup(() => {
      const tailRelPos = Y.createRelativePositionFromTypeIndex(
        editableBlock.yText,
        fromIndex + fromLength,
        0,
      )
      if (fromLength > 0) {
        editableBlock.deleteText(fromIndex, fromLength)
      }
      const resolvedTail = Y.createAbsolutePositionFromRelativePosition(
        tailRelPos,
        this.doc.yDoc,
      )
      const splitOffset = resolvedTail?.type === editableBlock.yText
        ? resolvedTail.index
        : Math.min(editableBlock.textLength, fromIndex + fromLength)

      if (splitOffset < editableBlock.textLength) {
        const migrateTextRevisions = revisions.prepareBlockSplitTextRevisions(
          editableBlock.id,
          splitOffset,
        )
        const sliceDeltas = sliceDelta(
          editableBlock.textDeltas(),
          splitOffset,
          editableBlock.textLength,
        )
        const splitSnapshot = this._createSplitTailSnapshot(editableBlock, sliceDeltas)
        revisions.runWithoutTracking(() => {
          editableBlock.yText.delete(splitOffset, editableBlock.textLength - splitOffset)
          this.doc.crud.insertBlocksAfter(editableBlock, [splitSnapshot])
        })
        migrateTextRevisions?.(splitSnapshot.id)
        revisions.recordBoundary(
          'block-split',
          parentId,
          editableBlock.id,
          splitSnapshot.id,
        )
      }

      if (inlineInsertDeltas.length > 0) {
        const insertOffset = Math.min(fromIndex, editableBlock.textLength)
        const insertOps: DeltaOperation[] = insertOffset > 0
          ? [{retain: insertOffset}, ...inlineInsertDeltas]
          : [...inlineInsertDeltas]
        editableBlock.applyDeltaOperations(insertOps)
      }

      if (trailingSnapshots.length > 0) {
        this.doc.crud.insertBlocksAfter(editableBlock, trailingSnapshots)
      }
    })
  }
}
