import { BehaviorSubject, Subscription } from "rxjs"
import {
  DocEventRegister,
  EventListen,
  IBlockProps,
  IBlockSnapshot,
  UIEventStateContext,
} from "../../block-std"
import { closetBlockId } from "../../utils"
import {BLOCK_POSITION} from '../../doc/block-position';
import { BlockReadonlyError, BlockReadonlyOperation } from "../../doc/block-readonly.types"
import { DOC_FILE_SERVICE_TOKEN } from "../../host/file.service"
import { BLOCK_CREATOR_SERVICE_TOKEN } from "../../host/block-creator.service"
import { BLOCK_PLACEMENT_LAYOUT_FLAVOUR } from "../object/block-placement/types"
import { captureRelativeSelectionBookmark } from "../selection/relative-bookmark"
import {focusAfterImageInsertion} from '../selection/after-insertion'
import { calcDragLineRect, calcPositionByRect, type DragLineRect, type DragPosition } from "./_dnd-geometry"

export enum DocDndDataTypes {
  /** @deprecated 内部 block 拖拽改走 DocInternalDragController + InternalDragData，本枚举值不再使用。 */
  originBlock = 'origin-block',
  /** @deprecated 同上。新 block 拖入请用 dragController.startDrag(evt, { kind: 'new-block', flavour, initProps?, initMeta? })。 */
  newBlock = 'new-block',
  /** @deprecated 配套 newBlock 使用，已废弃。 */
  newBlockProps = 'new-block-props',
  // 外部 OS 文件 —— HTML5 drop 路径仍在用
  file = 'Files',
}

export type DocDndDataType = `${DocDndDataTypes}` | string

export enum DocDndStatus {
  start = 'start',
  moving = 'moving',
  end = 'end',
}

/**
 * DocDndService 的职责（自 PointerEvents 重构后）：
 * - 提供 commit 类方法：onSortBlock / onSetColumn / onInsertFiles / onInsertNewBlock。
 *   这些方法被 DocInternalDragController（内部块拖拽）和外部文件 drop 路径共同调用。
 * - 维护外部 OS 文件拖入的 HTML5 路径（dragEnter + 临时 dragover/drop/dragleave 监听）。
 * - 暴露 dragStatus$，dragController 与本服务都会反向写入。
 *
 * 不再负责：
 * - 内部块拖拽的事件分发 / 状态机 / dropLine / ghost / auto-scroll —— 全部迁移到
 *   DocInternalDragController。
 */
@DocEventRegister
export class DocDndService {
  private readonly _subs = new Subscription()
  private _fileHostCleanup: (() => void) | null = null

  constructor(
    private readonly doc: BlockCraft.Doc
  ) {
    if (doc.readonlySwitch$?.subscribe) {
      this._subs.add(doc.readonlySwitch$.subscribe(readonly => {
        if (readonly) this._cleanupFileDrag()
      }))
    }
    doc.afterInit?.(() => this._bindFileDropHost())
    if (doc.onDestroy$?.subscribe) {
      this._subs.add(doc.onDestroy$.subscribe(() => this.destroy()))
    }
  }

  // 内部 dragController 和外部文件路径都会反向写这个状态，向后兼容订阅者。
  dragStatus$ = new BehaviorSubject(DocDndStatus.end)

  // 外部文件 drop 当前指向的 block + 位置。dragenter 启动这条路径，离开作用域 / 窗口 / drop 收尾。
  private _fileDropTarget: BlockCraft.BlockComponent | null = null
  private _fileDropPosition: DragPosition = 'none'
  private _fileDragCleanup: (() => void) | null = null

  // 外部文件路径专属的 dropLine（内部块拖拽的 dropLine 由 dragController 管，
  // 两条路径不会同时活跃，所以分开持有 DOM 元素也不会冲突）。
  private _fileDropLine: HTMLElement | null = null
  private _lastFileDropLineRect: DragLineRect | null = null
  private _cachedFileRootRect: { top: number, left: number, scale: number } | null = null
  // drag-over chain：祖先 block 接收 .drag-over class 用于 SCSS 高亮反馈。
  // 跟 dragController 内部那份逻辑一致，外部文件路径独立维护。
  private _fileDragOverChain: HTMLElement[] = []

  destroy(): void {
    this._fileHostCleanup?.()
    this._fileHostCleanup = null
    this._cleanupFileDrag()
    this._subs.unsubscribe()
  }

  private _getRootEl(): HTMLElement | null {
    try {
      return this.doc.root?.hostElement ?? null
    } catch {
      return null
    }
  }

  private _bindFileDropHost(): void {
    this._fileHostCleanup?.()
    this._fileHostCleanup = null
    const host = this.doc.config?.fileDropHost || this._getRootEl()
    if (!host) return
    const onEnterOrOver = (evt: DragEvent) => {
      if (!this._fileDragCleanup || evt.type === 'dragenter') {
        this._handleFileDrag(evt)
      }
    }
    host.addEventListener('dragenter', onEnterOrOver)
    host.addEventListener('dragover', onEnterOrOver)
    this._fileHostCleanup = () => {
      host.removeEventListener('dragenter', onEnterOrOver)
      host.removeEventListener('dragover', onEnterOrOver)
    }
  }

  private _isFileDrag(evt: DragEvent | null | undefined, dropping = false): boolean {
    const data = evt?.dataTransfer
    if (!data) return false
    if (Array.from(data.types ?? []).includes(DocDndDataTypes.file)) return true
    return dropping && (data.files?.length ?? 0) > 0
  }

  private _isInFileDropScope(node: EventTarget | null, clientX?: number, clientY?: number): boolean {
    const rootEl = this._getRootEl()
    if (!rootEl || this.doc.isReadonly) return false
    const host = this.doc.config?.fileDropHost || rootEl
    if (host.isConnected) {
      const el = node instanceof Element ? node : node instanceof Node ? node.parentElement : null
      if (!el || !host.contains(el)) return false
      for (let cur: Element | null = el; cur && cur !== host; cur = cur.parentElement) {
        if (cur.classList.contains('bc-page-header')) return false
        if (cur !== rootEl && cur.getAttribute('data-blockcraft-root') === 'true') return false
      }
    }
    if (typeof clientX === 'number' && typeof clientY === 'number') {
      const rootRect = rootEl.getBoundingClientRect()
      if (rootRect.width > 0 && (clientX < rootRect.left || clientX > rootRect.right)) return false
      const hostRect = host.getBoundingClientRect()
      if (hostRect.height > 0 && (clientY < hostRect.top || clientY > hostRect.bottom)) return false
    }
    return true
  }

  // 外部文件 拖拽响应
  @EventListen('dragEnter')
  onRootDragEnter(ctx: UIEventStateContext) {
    return this._handleFileDrag(ctx.getDefaultEvent())
  }

  private _handleFileDrag(evt: DragEvent): boolean | void {
    if (!this._isFileDrag(evt)) return false
    if (!this._fileDragCleanup && this.dragStatus$.value !== DocDndStatus.end) return
    if (!this._isInFileDropScope(evt.target, evt.clientX, evt.clientY)) {
      this._cleanupFileDrag()
      return false
    }
    if (!this._fileDragCleanup) {
      this._startFileDragSession()
    }
    if (evt.type === 'dragover') {
      this._onFileDragOver(evt)
    }
    return true
  }

  private _cleanupFileDrag(): void {
    const fn = this._fileDragCleanup
    this._fileDragCleanup = null
    fn?.()
  }

  private _clearFileDropTarget(): void {
    this._fileDropTarget = null
    this._fileDropPosition = 'none'
    this._lastFileDropLineRect = null
    if (this._fileDropLine) this._fileDropLine.style.display = 'none'
    this._updateFileDragOverChain(null)
  }

  private _onFileDragOver(e: DragEvent): void {
    const el = document.elementFromPoint(e.clientX, e.clientY)
    if (
      !this._isFileDrag(e) ||
      !this._isInFileDropScope(e.target ?? el, e.clientX, e.clientY) ||
      (el && !this._isInFileDropScope(el))
    ) {
      this._cleanupFileDrag()
      return
    }
    const allowed = this._updateFileDropTarget(e, el)
    e.preventDefault()
    if (e.dataTransfer) {
      e.dataTransfer.dropEffect = allowed ? 'copy' : 'none'
    }
  }

  private _startFileDragSession(): void {
    this.dragStatus$.next(DocDndStatus.moving)
    this._fileDropTarget = null
    this._fileDropPosition = 'none'
    this._createFileDropLine()

    const onDragOver = (e: DragEvent) => this._onFileDragOver(e)
    const onDragLeave = (e: DragEvent) => {
      // macOS WKWebView 快速甩出窗口时 clientX/Y 可能仍为正值，但 relatedTarget 为 null
      const outOfViewport = e.clientX <= 0 || e.clientY <= 0 || e.clientX >= window.innerWidth || e.clientY >= window.innerHeight
      if (outOfViewport || !e.relatedTarget || !this._isInFileDropScope(e.relatedTarget)) {
        this._cleanupFileDrag()
      }
    }
    const onDrop = (e: DragEvent) => {
      const el = document.elementFromPoint(e.clientX, e.clientY)
      if (
        !this._isFileDrag(e, true) ||
        !this._isInFileDropScope(e.target ?? el, e.clientX, e.clientY) ||
        (el && !this._isInFileDropScope(el))
      ) {
        this._cleanupFileDrag()
        return
      }
      const allowed = this._updateFileDropTarget(e, el)
      e.preventDefault()
      e.stopPropagation()
      if (allowed && e.dataTransfer?.files?.length && this._fileDropTarget) {
        this.onInsertFiles(e.dataTransfer.files, this._fileDropTarget, this._fileDropPosition)
      }
      this._cleanupFileDrag()
    }
    const onDragEnd = () => this._cleanupFileDrag()
    const onScrollOrResize = () => {
      this._cachedFileRootRect = null
      if (this._fileDropTarget?.hostElement?.isConnected) {
        this._moveFileDropLine(this._fileDropTarget.hostElement, this._fileDropPosition)
      }
    }

    document.addEventListener('dragover', onDragOver)
    document.addEventListener('dragleave', onDragLeave)
    document.addEventListener('drop', onDrop, true)
    document.addEventListener('dragend', onDragEnd)
    window.addEventListener('scroll', onScrollOrResize, { passive: true, capture: true })
    window.addEventListener('resize', onScrollOrResize, { passive: true })

    this._fileDragCleanup = () => {
      document.removeEventListener('dragover', onDragOver)
      document.removeEventListener('dragleave', onDragLeave)
      document.removeEventListener('drop', onDrop, true)
      document.removeEventListener('dragend', onDragEnd)
      window.removeEventListener('scroll', onScrollOrResize, { capture: true } as any)
      window.removeEventListener('resize', onScrollOrResize)
      this._removeFileDropLine()
      this._updateFileDragOverChain(null)
      this._fileDropTarget = null
      this._fileDropPosition = 'none'
      this.dragStatus$.next(DocDndStatus.end)
    }
  }

  private _safeGetBlock(id: string | null | undefined): BlockCraft.BlockComponent | null {
    if (!id) return null
    try {
      return this.doc.getBlockById(id) ?? null
    } catch {
      return null
    }
  }

  private _isNonFlowBlock(block: BlockCraft.BlockComponent): boolean {
    if (block.hostElement?.dataset?.['bcPlacement'] === 'absolute') return true
    for (let cur: BlockCraft.BlockComponent | null = block; cur; cur = cur.parentBlock ?? null) {
      if (cur.flavour === BLOCK_PLACEMENT_LAYOUT_FLAVOUR) return true
    }
    return false
  }

  private _getMountedFlowChildren(container: BlockCraft.BlockComponent): BlockCraft.BlockComponent[] {
    const rootEl = this._getRootEl()
    const ids = container.flavour === 'root' && typeof this.doc.vm?.getMountedRootChildIds === 'function'
      ? this.doc.vm.getMountedRootChildIds()
      : (container.childrenRenderRef?.ids ?? container.childrenIds)
    if (!ids?.length) return []
    const out: BlockCraft.BlockComponent[] = []
    for (const id of ids) {
      const block = this.doc.vm?.get?.(id)?.instance ?? this._safeGetBlock(id)
      if (!block || block.flavour === 'root' || this._isNonFlowBlock(block)) continue
      if (rootEl?.isConnected && !block.hostElement?.isConnected) continue
      out.push(block)
    }
    return out
  }

  private _pickNearestByY(
    children: BlockCraft.BlockComponent[],
    clientX: number,
    clientY: number,
  ): { block: BlockCraft.BlockComponent, position: 'before' | 'after' } | null {
    let best: BlockCraft.BlockComponent | null = null
    let bestRect: DOMRect | null = null
    let bestDist = Infinity
    let bestMidDist = Infinity
    for (const child of children) {
      const r = child.hostElement.getBoundingClientRect()
      const dist = clientY < r.top ? r.top - clientY : clientY > r.bottom ? clientY - r.bottom : 0
      const midDist = Math.abs(clientY - (r.top + r.height / 2))
      if (dist < bestDist || (dist === bestDist && midDist < bestMidDist)) {
        best = child
        bestRect = r
        bestDist = dist
        bestMidDist = midDist
      }
    }
    if (!best || !bestRect) return null
    const pos = calcPositionByRect({ clientX, clientY }, bestRect) === 'after' ? 'after' : 'before'
    return this._unwrapContainerTarget(best, pos, clientX, clientY)
  }

  private _unwrapContainerTarget(
    block: BlockCraft.BlockComponent,
    fallbackPos: 'before' | 'after',
    clientX: number,
    clientY: number,
  ): { block: BlockCraft.BlockComponent, position: 'before' | 'after' } | null {
    if (block.flavour === 'columns') {
      for (const col of this._getMountedFlowChildren(block)) {
        const r = col.hostElement.getBoundingClientRect()
        if (r.width > 0 && clientX >= r.left && clientX <= r.right) {
          const colPos = calcPositionByRect({ clientX, clientY }, r) === 'after' ? 'after' : 'before'
          return this._unwrapContainerTarget(col, colPos, clientX, clientY)
        }
      }
      return { block, position: fallbackPos }
    }
    if (this.doc.schemas?.get?.(block.flavour)?.metadata.renderUnit) {
      const mounted = this._getMountedFlowChildren(block)
      if (mounted.length) return this._pickNearestByY(mounted, clientX, clientY)
      try {
        const edge = fallbackPos === 'before' ? block.firstChildren : block.lastChildren
        return edge ? { block: edge, position: fallbackPos } : null
      } catch {
        return null
      }
    }
    return { block, position: fallbackPos }
  }

  private _canInsertFilesInto(parentId: string): boolean {
    if (this.doc.isReadonly || this.doc.readonlyManager?.resolve?.(parentId)?.readonly) return false
    if (typeof this.doc.canInsertChild !== 'function') return true
    return this.doc.canInsertChild(parentId, 'attachment') || this.doc.canInsertChild(parentId, 'image')
  }

  private _updateFileDropTarget(evt: DragEvent, hitEl?: Element | null): boolean {
    const el = hitEl !== undefined ? hitEl : document.elementFromPoint(evt.clientX, evt.clientY)
    if (!this._isInFileDropScope(evt.target ?? el, evt.clientX, evt.clientY) || (el && !this._isInFileDropScope(el))) {
      this._clearFileDropTarget()
      return false
    }

    const rootEl = this._getRootEl()
    let resolved: { block: BlockCraft.BlockComponent, position: 'before' | 'after' } | null = null

    if (el && el !== rootEl) {
      const hit = this._safeGetBlock(closetBlockId(el as Node))
      if (hit && hit.flavour !== 'root' && !this._isNonFlowBlock(hit)) {
        const pos = calcPositionByRect(evt, hit.hostElement.getBoundingClientRect()) === 'after' ? 'after' : 'before'
        resolved = this._unwrapContainerTarget(hit, pos, evt.clientX, evt.clientY)
      }
    }

    // 页边距、首末块上下空白、块间隙或分页留白按 Y 轴回退至最近已挂载流式块
    if (!resolved) {
      let rootBlock: BlockCraft.BlockComponent | null = null
      try { rootBlock = this.doc.root } catch { rootBlock = null }
      if (rootBlock) {
        resolved = this._pickNearestByY(this._getMountedFlowChildren(rootBlock), evt.clientX, evt.clientY)
      }
    }

    while (resolved) {
      const parentId = resolved.block.parentId ?? resolved.block.parentBlock?.id
      if (!parentId || this._canInsertFilesInto(parentId)) break
      const parent = resolved.block.parentBlock
      if (!parent || parent.flavour === 'root') {
        resolved = null
        break
      }
      const pos = calcPositionByRect(evt, parent.hostElement.getBoundingClientRect()) === 'after' ? 'after' : 'before'
      resolved = { block: parent, position: pos }
    }

    if (!resolved) {
      this._clearFileDropTarget()
      return false
    }

    this._fileDropTarget = resolved.block
    this._fileDropPosition = resolved.position
    const targetRect = resolved.block.hostElement.getBoundingClientRect()
    this._moveFileDropLine(resolved.block.hostElement, resolved.position, targetRect)
    this._updateFileDragOverChain(resolved.block)
    return true
  }

  private _updateFileDragOverChain(target: BlockCraft.BlockComponent | null): void {
    const next: HTMLElement[] = []
    let cursor: BlockCraft.BlockComponent | null = target
    while (cursor && cursor.flavour !== 'root') {
      next.push(cursor.hostElement)
      cursor = cursor.parentBlock ?? null
    }

    const prev = this._fileDragOverChain
    if (prev.length === next.length && prev.every((el, i) => el === next[i])) return

    const nextSet = new Set(next)
    for (const el of prev) {
      if (!nextSet.has(el)) el.classList.remove('drag-over')
    }
    const prevSet = new Set(prev)
    for (const el of next) {
      if (!prevSet.has(el)) el.classList.add('drag-over')
    }
    this._fileDragOverChain = next
  }

  private _createFileDropLine(): void {
    if (this._fileDropLine) return
    const rootEl = this._getRootEl()
    if (!rootEl) return
    const el = document.createElement('div')
    el.setAttribute('data-bc-file-drop-line', 'true')
    el.style.cssText = [
      'z-index: 20',
      'position: absolute',
      'display: none',
      'top: 0',
      'left: 0',
      'height: 2px',
      'background-color: #3a53d9',
      'pointer-events: none',
      'will-change: transform, width, height',
      'box-shadow: 0 0 2px var(--bc-active-color-light)',
    ].join(';')
    rootEl.appendChild(el)
    this._fileDropLine = el
    this._lastFileDropLineRect = null
    this._cachedFileRootRect = null
  }

  private _removeFileDropLine(): void {
    if (!this._fileDropLine) return
    this._fileDropLine.remove()
    this._fileDropLine = null
    this._lastFileDropLineRect = null
    this._cachedFileRootRect = null
  }

  private _moveFileDropLine(host: HTMLElement, position: DragPosition, hostRect = host.getBoundingClientRect()): void {
    if (!this._fileDropLine) return
    if (position === 'none') {
      this._fileDropLine.style.display = 'none'
      return
    }
    this._fileDropLine.style.display = ''
    const scale = this.doc.viewScale.geometryScale
    const rootRect = this._cachedFileRootRect?.scale === scale ? this._cachedFileRootRect : this._refreshFileRootRect()
    const rect = calcDragLineRect(rootRect, hostRect, position, scale)
    const prev = this._lastFileDropLineRect
    if (!prev || prev.left !== rect.left || prev.top !== rect.top) {
      this._fileDropLine.style.transform = `translate3d(${rect.left}px, ${rect.top}px, 0)`
    }
    if (!prev || prev.width !== rect.width) {
      this._fileDropLine.style.width = rect.width + 'px'
    }
    if (!prev || prev.height !== rect.height) {
      this._fileDropLine.style.height = rect.height + 'px'
    }
    this._lastFileDropLineRect = rect
  }

  private _refreshFileRootRect(): { top: number, left: number, scale: number } {
    const r = this.doc.root.hostElement.getBoundingClientRect()
    this._cachedFileRootRect = { top: r.top, left: r.left, scale: this.doc.viewScale.geometryScale }
    return this._cachedFileRootRect
  }

  // --- Commit 类方法：被 DocInternalDragController 和外部文件路径共同调用 ---

  private _tryReadonlyCheck(check: () => void): boolean {
    try {
      check()
      return true
    } catch (error) {
      if (error instanceof BlockReadonlyError) return false
      throw error
    }
  }

  private _tryAssertPropsWritable(blockId: string): boolean {
    return this._tryReadonlyCheck(() => this.doc.readonlyManager.assertPropsWritable(
      blockId,
      BlockReadonlyOperation.Move,
      'drag',
    ))
  }

  private _tryAssertInsertable(parentId: string, operation = BlockReadonlyOperation.Move): boolean {
    return this._tryReadonlyCheck(() => this.doc.readonlyManager.assertInsertable(
      parentId,
      operation,
      'drag',
    ))
  }

  private _tryAssertMovable(blockIds: readonly string[], targetParentId: string): boolean {
    return this._tryReadonlyCheck(() => this.doc.readonlyManager.assertMovable(
      blockIds,
      targetParentId,
      BlockReadonlyOperation.Move,
      'drag',
    ))
  }

  private _handleSourceParentAfterMove(blockId: string) {
    const sourceParent = this.doc.getBlockById(blockId)
    if (sourceParent?.childrenLength === 0) {
      const schema = this.doc.schemas.get(sourceParent.flavour)!
      if (schema.metadata.renderUnit) {
        this.doc.crud.insertBlocks(sourceParent.id, 0, [this.doc.schemas.createSnapshot('paragraph', [])])
      } else {
        this.doc.crud.deleteBlockById(sourceParent.id)
      }
    }
  }

  onSetColumn(block: BlockCraft.BlockComponent, targetBlock: BlockCraft.BlockComponent, position: DragPosition) {
    const parent = targetBlock.parentBlock
    const columnSchema = this.doc.schemas.get('column')
    if (!parent || !columnSchema) return
    if (parent.flavour === 'column') {
      const columnsBlock = parent.parentBlock
      if (!columnsBlock || columnsBlock.childrenLength >= 8) {
        this.doc.messageService.warn(`分栏最多支持8列`)
        return
      }

      if (!this._tryAssertMovable([block.id], columnsBlock.id)) return

      const newColumn = this.doc.schemas.createSnapshot('column', [[]])
      const _insertIdx = parent.getIndexOfParent() + (position === 'left' ? 0 : 1)

      const sourceParentId = block.parentId!
      this.doc.crud.insertBlocks(parent.parentId!, _insertIdx, [newColumn])
      this.doc.crud.moveBlocks(block.parentId!, block.getIndexOfParent(), 1, newColumn.id, 0)
      this._handleSourceParentAfterMove(sourceParentId)
      return
    }
    if (!this.doc.schemas.isValidChildren(block.flavour, columnSchema) || !this.doc.schemas.isValidChildren(targetBlock.flavour, columnSchema)) {
      this.doc.messageService.warn(`不允许的分栏内容`)
      return
    }
    if (!this.doc.canInsertChild(parent.id, 'columns')) {
      this.doc.messageService.warn(`当前位置不允许添加分栏`)
      return
    }
    if (!targetBlock.parentId || !this._tryAssertMovable([block.id, targetBlock.id], targetBlock.parentId)) return
    const columns = this.doc.schemas.createSnapshot('columns', [2])
    const column1 = columns.children[0] as IBlockSnapshot
    const column2 = columns.children[1] as IBlockSnapshot
    column1.children = []
    column2.children = []
    this.doc.crud.transact(() => {
      this.doc.crud.insertBlocks(targetBlock.parentId!, targetBlock.getIndexOfParent(), [columns])
    })
    this.doc.crud.transact(() => {
      const sourceParentId = block.parentId!
      this.doc.crud.moveBlocks(block.parentId!, block.getIndexOfParent(), 1, position === 'left' ? column1.id : column2.id, 0)
      this.doc.crud.moveBlocks(targetBlock.parentId!, targetBlock.getIndexOfParent(), 1, position === 'left' ? column2.id : column1.id, 0)
      this._handleSourceParentAfterMove(sourceParentId)
    })
  }

  onSortBlock(block: BlockCraft.BlockComponent, targetBlock: BlockCraft.BlockComponent, position: DragPosition) {
    if (!block || position === 'none' || targetBlock === block) return
    if (block.flavour === 'column') {
      this._onSortColumn(block, targetBlock, position)
      return
    }
    const isDepthEqual = block.props['depth'] === targetBlock.props['depth']
    if (position === 'left' || position === 'right') {
      this.onSetColumn(block, targetBlock, position)
      return
    }

    if (block.hostElement.nextElementSibling === targetBlock.hostElement && position === 'before') {
      if (!isDepthEqual && this._tryAssertPropsWritable(block.id)) {
        block.updateProps({ depth: targetBlock.props.depth })
      }
      return
    }

    if (block.hostElement.previousElementSibling === targetBlock.hostElement && position === 'after') {
      if (!isDepthEqual && this._tryAssertPropsWritable(block.id)) {
        block.updateProps({ depth: targetBlock.props.depth })
      }
      return
    }

    const targetParent = targetBlock.parentBlock
    if (!targetParent) return
    if (!this.doc.canInsertChild(targetParent.id, block.flavour)) {
      this.doc.messageService.warn(`不允许的移动`)
      return
    }

    let targetIdx = targetBlock.getIndexOfParent()
    const posRelationship = this.doc.compareBlockPosition(block, targetBlock)
    if (position === 'before' && posRelationship === BLOCK_POSITION.AFTER) {
      targetIdx = Math.max(0, targetIdx - 1)
    }
    if (position === 'after' && (targetBlock.parentId !== block.parentId || posRelationship === BLOCK_POSITION.BEFORE)) {
      targetIdx += 1
    }
    if (!this._tryAssertMovable([block.id], targetParent.id)) return

    this.doc.crud.transact(() => {
      if (!isDepthEqual) {
        block.updateProps({ depth: targetBlock.props['depth'] })
      }

      const sourceParentId = block.parentId!
      this.doc.crud.moveBlocks(sourceParentId, block.getIndexOfParent(), 1,
        targetParent.id, targetIdx)

      this._handleSourceParentAfterMove(sourceParentId)
    })
  }

  /** 子栏抓手只在所属分栏组内重排；命令层也拒绝组外落点。 */
  private _onSortColumn(source: BlockCraft.BlockComponent, target: BlockCraft.BlockComponent, position: DragPosition) {
    const parent = source.parentBlock
    if (parent?.flavour !== 'columns' || target.flavour !== 'column' || target.parentId !== parent.id) return
    if (position !== 'left' && position !== 'right') return
    if (!this._tryAssertMovable([source.id], parent.id)) return
    const sourceIndex = parent.childrenIds.indexOf(source.id)
    const targetIndex = parent.childrenIds.indexOf(target.id)
    if (sourceIndex < 0 || targetIndex < 0) return
    let index = targetIndex + (position === 'right' ? 1 : 0)
    if (sourceIndex < index) index--
    if (sourceIndex === index) return
    this.doc.crud.moveBlocks(parent.id, sourceIndex, 1, parent.id, index)
  }

  /**
   * Multi-block sibling reorder. Sources must be same-parent contiguous siblings;
   * caller is responsible for that invariant (block-controller computes via
   * doc.queryBlocksBetween). Service performs defensive checks and silently
   * returns on violation.
   */
  onSortBlocks(
    sources: BlockCraft.BlockComponent[],
    target: BlockCraft.BlockComponent,
    position: DragPosition
  ): void {
    if (!sources.length || position === 'none') return
    if (sources.includes(target)) return
    if (sources.some(s => s.hostElement.contains(target.hostElement))) return

    if (sources.length === 1) {
      this.onSortBlock(sources[0], target, position)
      return
    }

    const sourceParent = sources[0].parentBlock
    if (!sourceParent || sources.some(s => s.parentId !== sourceParent.id)) return
    const targetParent = target.parentBlock
    if (!targetParent) return

    if (position === 'left' || position === 'right') {
      this._onSetColumnBatch(sources, target, position)
      return
    }

    for (const s of sources) {
      if (!this.doc.canInsertChild(targetParent.id, s.flavour)) {
        this.doc.messageService.warn(`不允许的移动`)
        return
      }
    }

    // Source positions are read fresh here, but the block ids were captured at
    // pointerdown. A concurrent remote edit during the drag may have reordered
    // them, so don't trust the captured array order: derive the range from the
    // min/max of current indices, then confirm the contiguous run is EXACTLY the
    // source set before moving. Otherwise a remote swap that preserves the span
    // could drag a foreign block and strand a source one.
    const indices = sources.map(s => s.getIndexOfParent())
    if (indices.some(i => i < 0)) return                       // a source left this parent
    const firstIdx = Math.min(...indices)
    const lastIdx = Math.max(...indices)
    const count = lastIdx - firstIdx + 1
    if (count !== sources.length) return                       // gap → not contiguous
    const sourceIds = new Set(sources.map(s => s.id))
    if (sourceParent.childrenIds.slice(firstIdx, firstIdx + count).some(id => !sourceIds.has(id))) return

    if (sourceParent === targetParent) {
      const targetIdx = target.getIndexOfParent()
      if (targetIdx === firstIdx - 1 && position === 'after') return
      if (targetIdx === lastIdx + 1 && position === 'before') return
    }

    // Compute insert index. Use count-aware adjustment instead of the ±1 that
    // single-block onSortBlock uses (see table-block row reorder for the same
    // pattern). For same-parent reorder where sources lie before target in the
    // children array, the delete inside crud.moveBlocks shifts target's index
    // down by `count`; account for that before applying the +1 for 'after'.
    let targetIdx = target.getIndexOfParent()
    if (sourceParent === targetParent && firstIdx < targetIdx) {
      targetIdx -= count
    }
    if (position === 'after') {
      targetIdx += 1
    }
    if (!this._tryAssertMovable(sources.map(source => source.id), targetParent.id)) return

    this.doc.crud.transact(() => {
      // Move the range without flattening its existing paragraph hierarchy.
      this.doc.crud.moveBlocks(sourceParent.id, firstIdx, count, targetParent.id, targetIdx)
      this._handleSourceParentAfterMove(sourceParent.id)
    })
  }

  private _onSetColumnBatch(
    sources: BlockCraft.BlockComponent[],
    target: BlockCraft.BlockComponent,
    position: 'left' | 'right'
  ): void {
    const parent = target.parentBlock
    const columnSchema = this.doc.schemas.get('column')
    if (!parent || !columnSchema) return

    const sourceParent = sources[0].parentBlock
    if (!sourceParent) return

    // Case A: target is already inside an existing `column` — add a new sibling column.
    if (parent.flavour === 'column') {
      const columnsBlock = parent.parentBlock
      if (!columnsBlock || columnsBlock.childrenLength >= 8) {
        this.doc.messageService.warn(`分栏最多支持8列`)
        return
      }
      if (!this._tryAssertMovable(sources.map(source => source.id), columnsBlock.id)) return
      const newColumn = this.doc.schemas.createSnapshot('column', [[]])
      const insertIdx = parent.getIndexOfParent() + (position === 'left' ? 0 : 1)

      const sourceParentId = sourceParent.id
      const firstIdx = sources[0].getIndexOfParent()
      const count = sources.length

      this.doc.crud.transact(() => {
        this.doc.crud.insertBlocks(columnsBlock.id, insertIdx, [newColumn])
        this.doc.crud.moveBlocks(sourceParentId, firstIdx, count, newColumn.id, 0)
        this._handleSourceParentAfterMove(sourceParentId)
      })
      return
    }

    // Case B: target is a regular block — create a new `columns` wrapper around it.
    for (const s of sources) {
      if (!this.doc.schemas.isValidChildren(s.flavour, columnSchema)) {
        this.doc.messageService.warn(`不允许的分栏内容`)
        return
      }
    }
    if (!this.doc.schemas.isValidChildren(target.flavour, columnSchema)) {
      this.doc.messageService.warn(`不允许的分栏内容`)
      return
    }
    if (
      !target.parentId ||
      !this.doc.canInsertChild(target.parentId, 'columns')
    ) {
      this.doc.messageService.warn(`当前位置不允许添加分栏`)
      return
    }
    if (!target.parentId || !this._tryAssertMovable(
      [...sources.map(source => source.id), target.id],
      target.parentId,
    )) return

    const columns = this.doc.schemas.createSnapshot('columns', [2])
    const column1 = columns.children[0] as IBlockSnapshot
    const column2 = columns.children[1] as IBlockSnapshot
    column1.children = []
    column2.children = []

    this.doc.crud.transact(() => {
      this.doc.crud.insertBlocks(target.parentId!, target.getIndexOfParent(), [columns])
    })
    this.doc.crud.transact(() => {
      const sourceParentId = sourceParent.id
      const firstIdx = sources[0].getIndexOfParent()
      const count = sources.length
      this.doc.crud.moveBlocks(sourceParentId, firstIdx, count, position === 'left' ? column1.id : column2.id, 0)
      this.doc.crud.moveBlocks(target.parentId!, target.getIndexOfParent(), 1, position === 'left' ? column2.id : column1.id, 0)
      this._handleSourceParentAfterMove(sourceParentId)
    })
  }

  // TODO 文件处理应该交由插件
  onInsertFiles(files: FileList, targetBlock: BlockCraft.BlockComponent, position: DragPosition) {
    if (!files?.length || position === 'none') return
    const targetParent = targetBlock.parentBlock
    if (!targetParent) return
    if (!files.length) return
    if (files.length === 1 && files[0].type.startsWith('image/')) {
      if (!this.doc.canInsertChild(targetParent.id, 'image')) {
        this.doc.messageService.warn('此处不能添加图片')
        return
      }
      if (!this._tryAssertInsertable(
        targetParent.id,
        BlockReadonlyOperation.Insert,
      )) {
        return
      }
      this._insertImageFile(files[0], targetBlock, position)
      return
    }

    if (files.length === 1 && files[0].type.startsWith('video/')) {
      if (this.doc.schemas.get('video') && this.doc.canInsertChild(targetParent.id, 'video')) {
        if (!this._tryAssertInsertable(targetParent.id, BlockReadonlyOperation.Insert)) return
        const fileService = this.doc.injector.get(DOC_FILE_SERVICE_TOKEN)
        if (fileService.isOverMaxSize(files[0].size)) {
          this.doc.messageService.warn('视频文件过大')
          return
        }
        const url = fileService.createObjectURL(files[0])
        const snapshot = this.doc.schemas.createSnapshot('video', [{
          url,
          name: files[0].name,
          size: files[0].size,
          type: files[0].type,
          sourceType: 'local' as const,
        }])
        snapshot.props.depth = targetBlock.props['depth']
        this.doc.crud.insertBlocks(targetBlock.parentId!, targetBlock.getIndexOfParent() + (position === 'after' ? 1 : 0), [snapshot])
        return
      }
    }

    if (files.length === 1 && files[0].type.startsWith('audio/')) {
      if (this.doc.schemas.get('audio') && this.doc.canInsertChild(targetParent.id, 'audio')) {
        if (!this._tryAssertInsertable(targetParent.id, BlockReadonlyOperation.Insert)) return
        const fileService = this.doc.injector.get(DOC_FILE_SERVICE_TOKEN)
        if (files[0].size > 50 * 1024 * 1024 || fileService.isOverMaxSize(files[0].size)) {
          this.doc.messageService.warn('音频文件过大，最大支持 50MB')
          return
        }
        const url = fileService.createObjectURL(files[0])
        const snapshot = this.doc.schemas.createSnapshot('audio', [{
          url,
          name: files[0].name,
          size: files[0].size,
          type: files[0].type,
          sourceType: 'local' as const,
        }])
        snapshot.props.depth = targetBlock.props['depth']
        this.doc.crud.insertBlocks(targetBlock.parentId!, targetBlock.getIndexOfParent() + (position === 'after' ? 1 : 0), [snapshot])
        return
      }
    }

    if (!this.doc.canInsertChild(targetParent.id, 'attachment')) {
      this.doc.messageService.warn(`此处不能添加文件`)
      return
    }

    const _files = Array.from(files).filter(v => !v.type.startsWith('image/'))
    if (!_files.length) return
    if (!this._tryAssertInsertable(targetParent.id, BlockReadonlyOperation.Insert)) return
    const fileService = this.doc.injector.get(DOC_FILE_SERVICE_TOKEN)
    const _blocks: IBlockSnapshot[] = []
    for (const f of _files) {
      if (fileService.isOverMaxSize(f.size)) {
        this.doc.messageService.warn(`文件过大：${f.name}`)
        continue
      }
      const url = fileService.createObjectURL(f)
      _blocks.push(this.doc.schemas.createSnapshot('attachment', [{
        name: f.name,
        size: f.size,
        type: f.type,
        url,
      }]))
    }

    if (!_blocks.length) return
    // TAG: Depth
    _blocks.forEach(b => b.props.depth = targetBlock.props['depth'])
    this.doc.crud.insertBlocks(targetBlock.parentId!, targetBlock.getIndexOfParent() + (position === 'after' ? 1 : 0), _blocks)
  }

  private _insertImageFile(
    file: File,
    targetBlock: BlockCraft.BlockComponent,
    position: DragPosition,
  ): void {
    const fileService = this.doc.injector.get(DOC_FILE_SERVICE_TOKEN)
    if (fileService.isOverMaxSize(file.size)) {
      this.doc.messageService.warn('图片过大')
      return
    }

    const url = fileService.createObjectURL(file)
    const snapshot = this.doc.schemas.createSnapshot('image', [{
      src: url,
    }])
    const depth = targetBlock.props['depth']
    if (typeof depth === 'number') {
      snapshot.props.depth = depth
    }
    try {
      this.doc.crud.insertBlocks(
        targetBlock.parentId!,
        targetBlock.getIndexOfParent() + (position === 'after' ? 1 : 0),
        [snapshot],
      )
    } catch {
      fileService.removeObjectURL(url)
      this.doc.messageService.warn('图片插入失败')
      return
    }
    focusAfterImageInsertion(this.doc, snapshot)
  }

  onInsertNewBlock(
    flavour: BlockCraft.BlockFlavour,
    initProps: IBlockProps,
    targetBlock: BlockCraft.BlockComponent,
    position: DragPosition,
    initMeta: Record<string, unknown> = {},
  ) {
    if (position === 'none') return
    const targetParent = targetBlock.parentBlock
    if (!targetParent) return
    if (!this.doc.canInsertChild(targetParent.id, flavour)) {
      const newSchema = this.doc.schemas.get(flavour)
      this.doc.messageService.warn(`此处不能添加${newSchema?.metadata.label}`)
      return
    }

    if (!this.doc.schemas.has(flavour)) return
    if (!this._tryAssertInsertable(targetParent.id, BlockReadonlyOperation.Insert)) return
    const blockCreator = this.doc.injector.get(BLOCK_CREATOR_SERVICE_TOKEN)
    const bookmark = captureRelativeSelectionBookmark(this.doc.selection.value, this.doc)
    blockCreator.getParamsByScheme(this.doc.schemas.get(flavour)!).then(params => {
      if (!params) {
        if (bookmark && this.doc.root.hostElement.isConnected) this.doc.selection.restoreBookmark(bookmark)
        return
      }
      const currentParent = targetBlock.parentBlock
      if (!currentParent) return
      if (!this.doc.canInsertChild(currentParent.id, flavour)) return
      if (!this._tryAssertInsertable(currentParent.id, BlockReadonlyOperation.Insert)) return
      const snapshot = this.doc.schemas.createSnapshot(flavour, <any>params)
      initProps && Object.assign(snapshot.props, initProps)
      initMeta && Object.assign(snapshot.meta, initMeta)
      void this.doc.chain()
        .insertSnapshots(currentParent.id, targetBlock.getIndexOfParent() + (position === 'after' ? 1 : 0), [snapshot])
        .tap(() => {
          if (!focusAfterImageInsertion(this.doc, snapshot)) {
            this.doc.selection.setCursorAtBlock(snapshot.id, true)
          }
        })
        .run()
        .catch(error => {
          if (!(error instanceof BlockReadonlyError)) throw error
        })
    })
  }
}
