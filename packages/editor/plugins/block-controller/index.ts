import {fromEvent, merge, Subscription, takeUntil, takeWhile} from "rxjs";
import {ComponentRef, ViewContainerRef} from "@angular/core";
import {outputToObservable} from "@angular/core/rxjs-interop";
import {TriggerBtn} from "./widgets/trigger-btn";
import {
  BLOCK_OBJECT_LAYOUT_OPTIONS,
  BlockObjectLayout,
  closetBlockId,
  DocPlugin,
  EventListen,
} from "../../framework";
import {getSelectionCoveredBlockIds} from "../../framework/modules/selection/covered-blocks";
import {isSelectionAlive} from "../../framework/modules/selection/liveness";
import type {InternalDragData} from "../../framework/modules/drag-drop/internal-drag.controller";
import {
  BlockControllerPluginOptions,
  BlockControllerPositionResolver,
  BlockMenuActionEvent,
  BlockMenuActionHandler,
  BlockMenuContext,
  BlockMenuResolver,
  BlockMenuSection,
  customToolHandler,
  IContextMenuItem
} from "./types";
import {fixTable} from "../../blocks/table-block/callback";
import {BlockAppearancePickerComponent} from "./widgets/block-appearance-picker";
import {BLOCK_CONTROLLER_INTERACTION} from './interaction-config';
export {BLOCK_CONTROLLER_INTERACTION} from './interaction-config';

const TABLE_MENU_NAMES = {
  autoWidth: 'table-auto-width',
  smartWidth: 'table-smart-width',
  equalWidth: "table-equal-width",
  rowHead: "table-row-head",
  colHead: "table-col-head",
  fix: 'table-fix',
  fitWidth: 'table-fit-width',
  fullscreen: 'table-fullscreen',
} as const;

const PLACEMENT_MENU_NAMES = {
  inline: 'block-object-layout-inline',
  topBottom: 'block-object-layout-top-bottom',
  under: 'block-object-layout-under',
  over: 'block-object-layout-over',
} as const

const objectLayoutMenuName = (layout: BlockObjectLayout): string => ({
  inline: PLACEMENT_MENU_NAMES.inline,
  'top-bottom': PLACEMENT_MENU_NAMES.topBottom,
  under: PLACEMENT_MENU_NAMES.under,
  over: PLACEMENT_MENU_NAMES.over,
})[layout]

export class BlockControllerPlugin extends DocPlugin {
  override readonly interactionConfigs = [BLOCK_CONTROLLER_INTERACTION]
  override name = 'block-controller'
  override version = 1.0

  private _vcr!: ViewContainerRef
  private _cpr!: ComponentRef<TriggerBtn>

  private _activeBlock: BlockCraft.BlockComponent | null = null
  private readonly ownedHandles = new Set<ComponentRef<TriggerBtn>>()

  private isHidden = false

  private _timer?: number
  private _sub = new Subscription()
  private _handleClick?: Subscription

  public readonly customTools: IContextMenuItem[]
  private readonly customToolHandler?: customToolHandler
  private readonly blockMenuResolver?: BlockMenuResolver
  private readonly blockMenuActionHandler?: BlockMenuActionHandler
  private readonly positionResolver?: BlockControllerPositionResolver

  constructor(customTools?: IContextMenuItem[], customToolHandler?: customToolHandler)
  constructor(options?: BlockControllerPluginOptions)
  constructor(
    customToolsOrOptions: IContextMenuItem[] | BlockControllerPluginOptions = [],
    customToolHandler?: customToolHandler
  ) {
    super();
    if (Array.isArray(customToolsOrOptions)) {
      this.customTools = customToolsOrOptions
      this.customToolHandler = customToolHandler
      return
    }
    this.customTools = customToolsOrOptions.customTools || []
    this.customToolHandler = customToolsOrOptions.customToolHandler
    this.blockMenuResolver = customToolsOrOptions.blockMenuResolver
    this.blockMenuActionHandler = customToolsOrOptions.blockMenuActionHandler
    this.positionResolver = customToolsOrOptions.positionResolver
  }

  init() {
    this._vcr = this.doc.injector.get(ViewContainerRef)
    this._cpr = this._vcr.createComponent(TriggerBtn, {
      injector: this.doc.injector
    })
    this._cpr.setInput('doc', this.doc)
    this._cpr.setInput('customTools', this.customTools)
    this._cpr.setInput('customToolHandler', this.customToolHandler)
    this._cpr.setInput('blockMenuResolver', this.resolveBlockMenus)
    this._cpr.setInput('blockMenuActionHandler', this.handleBlockMenuAction)
    this._cpr.setInput('positionResolver', this.positionResolver)
    this.doc.root.hostElement.appendChild(this._cpr.location.nativeElement)

    this._sub.add(
      outputToObservable(this._cpr.instance.closed)
        .pipe(takeUntil(this.doc.onDestroy$))
        .subscribe(() => {
          this.clearTimer()
          // TriggerBtn closes itself from inside the component. Keep the
          // ComponentRef input cache in sync as well, otherwise Angular skips
          // the next setInput when the same block is hovered again.
          this.clearActiveBlock()
        })
    )

    this._sub.add(
      fromEvent<MouseEvent>(this.doc.root.hostElement, 'mouseover')
        .pipe(takeUntil(this.doc.onDestroy$))
        .subscribe(e => {
          if (this.doc.isReadonly || !this.controllerEnabled || this.isHidden || this._cpr.instance.menuPinned || [...this.ownedHandles].some(ref => ref.instance.menuPinned)) return
          this.clearTimer()

          const target = e.target as HTMLElement
          if (target === this.doc.root.hostElement // 根元素不响应
            || target === this._activeBlock?.hostElement.parentElement // 防止因为margin导致的在父子块之间来回移动
            || this._cpr.location.nativeElement.contains(target)
          ) return

          const blockId = closetBlockId(target)
          if (!blockId || this._activeBlock?.id === blockId) return
          const block = this.doc.getBlockById(blockId)
          const schema = this.doc.schemas.get(block.flavour)
          const protectedBlock = this.isBlockProtected(block)
          const placementBlock = !!schema?.metadata.placement
          if (
            !schema ||
            !this.isControllerEligible(block) ||
            schema.metadata.isLeaf ||
            (
              block.nodeType === 'block' &&
              !target.isContentEditable &&
              !protectedBlock &&
              !placementBlock
            )
          ) return

          this._timer = setTimeout(() => {
            if (!this.controllerEnabled || this.isHidden || this._cpr.instance.menuPinned || !this.isBlockAlive(block) || !this.isControllerEligible(block)) {
              this.clearTimer()
              return
            }
            this._cpr.setInput('activeBlock', this._activeBlock = block)
            this.clearTimer()
          }, 0)
        })
    )

    this._sub.add(
      this.doc.selection.selectionChange$
        .pipe(takeUntil(this.doc.onDestroy$))
        .subscribe(v => {
          if (this.syncHidden(v)) return
          if (
            this._activeBlock &&
            (
              !this.isBlockAlive(this._activeBlock) ||
              !this.isControllerEligible(this._activeBlock)
            )
          ) {
            this.clearActiveBlock()
          }
          if (this._cpr.instance.menuPinned || [...this.ownedHandles].some(ref => ref.instance.menuPinned)) return
          // Cross-block selection: anchor the handle on the first selected block so the
          // user can drag the whole range immediately without re-hovering. Single-block
          // selections still rely on hover to pick the active block.
          const selectedBlock = v ? this.resolveSelectionActiveBlock(v) : null
          if (selectedBlock && this._activeBlock !== selectedBlock) {
            this._cpr.setInput('activeBlock', this._activeBlock = selectedBlock)
          }
        })
    )

    this._sub.add(
      this.doc.subscribeReadonlyChange(() => {
        this.syncHidden()
      })
    )
    const syncInteraction = () => {
      this._cpr.setInput('hoverMenu', this.doc.interaction?.get(BLOCK_CONTROLLER_INTERACTION).hoverMenu !== false)
      for (const ref of this.ownedHandles) ref.setInput('hoverMenu', this.doc.interaction?.get(BLOCK_CONTROLLER_INTERACTION).hoverMenu !== false)
      this.syncHidden()
    }
    if (this.doc.interaction) this._sub.add(this.doc.interaction.policyChanges$.subscribe(syncInteraction))
    syncInteraction()
    this.addDraggable()
    // Table capture gestures can consume the compatibility mouseup before the
    // routed selectEnd event. A native release still ends handle hit shielding.
    const ownerWindow = this.doc.root.hostElement.ownerDocument.defaultView!
    this._sub.add(merge(
      fromEvent(ownerWindow, 'pointerup', {capture:true}),
      fromEvent(ownerWindow, 'pointercancel', {capture:true}),
      fromEvent(ownerWindow, 'blur'),
    ).subscribe(() => this.onSelectEnd()))
  }

  private get controllerEnabled(): boolean {
    return this.doc.interaction?.get(BLOCK_CONTROLLER_INTERACTION).enabled !== false
  }

  private syncHidden(selection = this.doc.selection.value): boolean {
    const objectSelected = !!this.doc.placement?.isAbsoluteObjectSelection?.(selection)
    const hidden = this.doc.isReadonly || !this.controllerEnabled || objectSelected
    if (hidden !== this.isHidden) this._cpr.setInput('hidden', this.isHidden = hidden)
    for (const ref of this.ownedHandles) ref.setInput('hidden', hidden)
    if (hidden) {
      this.clearTimer()
      this._handleClick?.unsubscribe()
    }
    return hidden
  }

  private resolveSelectedRangeIds(selection: BlockCraft.Selection): string[] {
    if (!isSelectionAlive(selection as any, this.doc)) return []
    if (selection.isInSameBlock) return []
    const ids = getSelectionCoveredBlockIds(selection, this.doc)
    return ids.length >= 2 ? ids : []
  }

  private resolveSelectionActiveBlock(selection: BlockCraft.Selection): BlockCraft.BlockComponent | null {
    const ids = this.resolveSelectedRangeIds(selection)
    if (!ids.length) return null
    try {
      const block = this.doc.getBlockById(ids[0])
      return this.isBlockAlive(block) && this.isControllerEligible(block)
        ? block
        : null
    } catch {
      return null
    }
  }

  private isBlockAlive(block: BlockCraft.BlockComponent | null | undefined): block is BlockCraft.BlockComponent {
    if (!block) return false
    try {
      return this.doc.getBlockById(block.id) === block
    } catch {
      return false
    }
  }

  private isBlockProtected(block: BlockCraft.BlockComponent): boolean {
    const manager = this.doc.readonlyManager
    return manager
      ? manager.isReadonly(block) || manager.containsReadonly(block)
      : !!block.isReadonly
  }

  private isControllerEligible(block: BlockCraft.BlockComponent): boolean {
    // Tables own their persistent table-level settings handle. Descendant
    // content blocks keep the ordinary controller and its drag semantics.
    return block.flavour !== 'table' && this.isFlowControllerEligible(block)
  }

  private isFlowControllerEligible(block: BlockCraft.BlockComponent): boolean {
    const placement = this.doc.placement
    if (!placement) return true
    return !placement.isPlacementLayout?.(block) &&
      !placement.isInAbsoluteLayout?.(block) &&
      placement.getState?.(block)?.mode !== 'absolute'
  }

  private resolveDragData(activeBlock: BlockCraft.BlockComponent, selectedIds?: string[]): InternalDragData {
    const sel = this.doc.selection.value
    if (!sel || !isSelectionAlive(sel as any, this.doc) || sel.isInSameBlock) {
      return { kind: 'origin-block', blockId: activeBlock.id }
    }
    if (sel.firstBlock.parentId !== sel.lastBlock.parentId) {
      return { kind: 'origin-block', blockId: activeBlock.id }
    }
    const ids = selectedIds ?? this.resolveSelectedRangeIds(sel)
    if (!ids.includes(activeBlock.id)) {
      return { kind: 'origin-block', blockId: activeBlock.id }
    }
    return { kind: 'origin-blocks', blockIds: ids }
  }

  // drag handle 拖拽响应
  addDraggable() {
    this._sub.add(this.bindHandleDrag(this._cpr, () => this._activeBlock, block => this.isControllerEligible(block)))
  }

  /** Reuse the complete block menu and drag gesture on a block-owned UI surface. */
  createBlockHandle(block: BlockCraft.BlockComponent, container: ViewContainerRef): ComponentRef<unknown> {
    const ref = container.createComponent(TriggerBtn, {injector: this.doc.injector})
    ref.setInput('doc', this.doc)
    ref.setInput('ownedHandle', true)
    ref.setInput('customTools', this.customTools)
    ref.setInput('customToolHandler', this.customToolHandler)
    ref.setInput('blockMenuResolver', this.resolveBlockMenus)
    ref.setInput('blockMenuActionHandler', this.handleBlockMenuAction)
    ref.setInput('hoverMenu', this.doc.interaction?.get(BLOCK_CONTROLLER_INTERACTION).hoverMenu !== false)
    ref.setInput('hidden', this.isHidden)
    ref.setInput('activeBlock', block)
    ref.location.nativeElement.setAttribute('data-bc-owned-block-handle', block.id)
    this.ownedHandles.add(ref)
    const lifetime = this.bindHandleDrag(ref, () => ref.instance.activeBlock, value => this.isFlowControllerEligible(value))
    lifetime.add(fromEvent(ref.location.nativeElement, 'mouseenter').subscribe(() => this.clearActiveBlock()))
    lifetime.add(outputToObservable(ref.instance.closed).subscribe(() => ref.setInput('activeBlock', null)))
    lifetime.add(fromEvent<KeyboardEvent>(ref.location.nativeElement, 'keydown').subscribe(event => {
      if (!['Enter', ' '].includes(event.key) || event.target !== ref.location.nativeElement) return
      event.preventDefault(); event.stopPropagation()
      if (!this.controllerEnabled || this.doc.isReadonly || !this.isBlockAlive(block)) return
      ref.instance.openPinnedMenu(() => this.doc.selection.selectBlock(block))
    }))
    ref.onDestroy(() => {lifetime.unsubscribe(); this.ownedHandles.delete(ref)})
    ref.changeDetectorRef.detectChanges()
    return ref
  }

  private bindHandleDrag(ref: ComponentRef<TriggerBtn>, resolveBlock: () => BlockCraft.BlockComponent | null,
                         eligible: (block: BlockCraft.BlockComponent) => boolean): Subscription {
    const lifetime = new Subscription()
    lifetime.add(
      fromEvent<PointerEvent>(ref.location.nativeElement, 'pointerdown')
        .pipe(takeUntil(this.doc.onDestroy$))
        .subscribe(evt => {
          this._handleClick?.unsubscribe()
          const activeBlock = resolveBlock()
          if (!activeBlock) return
          if (evt.button !== 0) return
          if (this.doc.isReadonly || !this.controllerEnabled) return
          if (!this.isBlockAlive(activeBlock)) {
            ref === this._cpr ? this.clearActiveBlock() : ref.setInput('activeBlock', null)
            return
          }
          if (!eligible(activeBlock)) {
            ref === this._cpr ? this.clearActiveBlock() : ref.setInput('activeBlock', null)
            return
          }
          const dragController = this.doc.dragController
          const initialState = dragController.state
          if (initialState !== 'idle') return
          const selection = this.doc.selection.value
          const selectedIds = selection ? this.resolveSelectedRangeIds(selection) : []
          const clickIds = selectedIds.includes(activeBlock.id) ? selectedIds : [activeBlock.id]
          // 保留按下前的多段选区，避免原生 mousedown 将它折叠到抓手旁。
          evt.preventDefault()
          if (!this.isBlockProtected(activeBlock)) {
            dragController.startDrag(evt, this.resolveDragData(activeBlock, selectedIds))
          }
          this.confirmHandleClick(evt, activeBlock, clickIds, ref, eligible, lifetime)
          if (dragController.state !== 'armed') return

          // A press only arms the gesture. Keep the hovered menu open until
          // movement crosses the drag threshold, then restore it on teardown.
          const sub = dragController.state$
            .pipe(
              takeWhile(state => state !== 'idle', true),
              takeUntil(this.doc.onDestroy$),
            )
            .subscribe(state => {
              const disabled = state === 'dragging' || state === 'dropping'
              if (ref.instance.menuDisabled === disabled) return
              ref.instance.menuDisabled = disabled
              ref.instance.cdr.detectChanges()
            })
          lifetime.add(sub)
        })
    )
    return lifetime
  }

  private confirmHandleClick(
    startEvent: PointerEvent,
    activeBlock: BlockCraft.BlockComponent,
    blockIds: string[],
    ref: ComponentRef<TriggerBtn> = this._cpr,
    eligible: (block: BlockCraft.BlockComponent) => boolean = block => this.isControllerEligible(block),
    lifetime: Subscription = this._sub,
  ): void {
    const gesture = this._handleClick = new Subscription()
    lifetime.add(gesture)
    const host = ref.location.nativeElement as HTMLElement
    const view = host.ownerDocument.defaultView!
    const cancel = () => gesture.unsubscribe()
    gesture.add(() => {
      if (this._handleClick === gesture) this._handleClick = undefined
    })
    gesture.add(this.doc.onDestroy$.subscribe(cancel))
    gesture.add(this.doc.dragController.state$.subscribe(state => {
      if (state === 'dragging' || state === 'dropping') cancel()
    }))
    gesture.add(fromEvent<PointerEvent>(view, 'pointerup', {capture: true}).subscribe(event => {
      if (event.pointerId !== startEvent.pointerId) return
      cancel()
      if (
        this.doc.isReadonly || !this.controllerEnabled ||
        !this.isBlockAlive(activeBlock) ||
        !eligible(activeBlock) ||
        !(event.target instanceof view.Node) || !host.contains(event.target)
      ) return
      // 协作删除/换父级时不把旧范围扩展到其它内容。
      const current = this.doc.selection.value
      const currentIds = current ? this.resolveSelectedRangeIds(current) : []
      if (blockIds.length > 1 && (
        currentIds.length !== blockIds.length ||
        currentIds.some((id, index) => id !== blockIds[index])
      )) return
      this.clearTimer()
      ref.instance.openPinnedMenu(() => {
        if (blockIds.length === 1) {
          this.doc.selection.selectBlock(activeBlock)
        } else if (current?.start.type === 'text' && current.end.type === 'text' &&
          current.firstBlock.parentId !== current.lastBlock.parentId) {
          // 跨列等文本范围保留文本边界，整块端点会提升为整列/整个祖先分支。
          this.doc.selection.replay({
            anchor: {blockId: current.start.blockId, type: 'text', offset: 0},
            head: {blockId: current.end.blockId, type: 'text', offset: current.end.block.textLength},
            commonParent: current.commonParent,
          })
        } else {
          this.doc.selection.setSelection(
            {blockId: blockIds[0], type: 'selected'},
            {blockId: blockIds[blockIds.length - 1], type: 'selected'},
          )
        }
      })
    }))
    gesture.add(fromEvent<PointerEvent>(view, 'pointercancel', {capture: true}).subscribe(event => {
      if (event.pointerId === startEvent.pointerId) cancel()
    }))
    gesture.add(fromEvent(view, 'pointerdown', {capture: true}).subscribe(cancel))
    gesture.add(fromEvent(view, 'blur').subscribe(cancel))
    gesture.add(fromEvent<KeyboardEvent>(view, 'keydown', {capture: true}).subscribe(event => {
      if (event.key === 'Escape') cancel()
    }))
  }

  @EventListen('selectStart', {flavour: "root"})
  onSelectStart() {
    this._cpr.location.nativeElement.style.pointerEvents = 'none'
    for (const ref of this.ownedHandles) ref.location.nativeElement.style.pointerEvents = 'none'
  }

  @EventListen('selectEnd', {flavour: "root"})
  onSelectEnd() {
    this._cpr.location.nativeElement.style.pointerEvents = 'auto'
    for (const ref of this.ownedHandles) ref.location.nativeElement.style.pointerEvents = 'auto'
  }

  clearTimer() {
    if (!this._timer) return
    clearTimeout(this._timer)
    this._timer = undefined
  }

  private clearActiveBlock() {
    this._activeBlock = null
    this._cpr.setInput('activeBlock', null)
  }

  private resolveBlockMenus = (ctx: BlockMenuContext): BlockMenuSection[] => {
    const builtinSections = [
      ...this.resolveAppearanceMenu(ctx),
      ...this.resolvePlacementMenu(ctx),
      ...this.resolveTableMenu(ctx),
    ]
    const customSections = this.blockMenuResolver?.(ctx) || []
    return [...builtinSections, ...customSections]
  }

  private handleBlockMenuAction = (event: BlockMenuActionEvent, ctx: BlockMenuContext): boolean => {
    if (this.handlePlacementMenuAction(event, ctx)) return true
    if (this.handleTableMenuAction(event, ctx)) return true
    const customHandled = this.blockMenuActionHandler?.(event, ctx)
    if (customHandled) return true
    return false
  }

  private resolvePlacementMenu(ctx: BlockMenuContext): BlockMenuSection[] {
    const block = ctx.activeBlock
    const current = this.doc.placement.getObjectLayout(block)
    const layoutItems = BLOCK_OBJECT_LAYOUT_OPTIONS
      .filter(option => this.doc.placement.supportsObjectLayout(block, option.value))
      .map(option => ({
        type: 'simple' as const,
        name: objectLayoutMenuName(option.value),
        icon: option.icon,
        label: option.label,
        value: option.value,
        active: current === option.value,
      }))
    if (!layoutItems.length) return []

    const items: BlockMenuSection['items'] = [{
      type: 'dropdown',
      name: 'block-object-layout',
      icon: layoutItems.find(item => item.active)?.icon ?? 'bc_tuwenraopaishangxiashi',
      label: '文字环绕',
      items: layoutItems,
    }]
    return [{
      key: 'block-placement',
      title: '布局',
      items,
    }]
  }

  private handlePlacementMenuAction(event: BlockMenuActionEvent, ctx: BlockMenuContext): boolean {
    const layout = BLOCK_OBJECT_LAYOUT_OPTIONS.find(
      option => objectLayoutMenuName(option.value) === event.item.name,
    )?.value
    if (layout) {
      const handled = this.doc.placement.setObjectLayout(ctx.activeBlock, layout)
      if (
        handled &&
        this.doc.placement.isInAbsoluteLayout?.(ctx.activeBlock.id)
      ) {
        this.clearActiveBlock()
      }
      return handled
    }
    return false
  }

  private resolveAppearanceMenu(ctx: BlockMenuContext): BlockMenuSection[] {
    const block = ctx.activeBlock
    const selection = this.doc.selection.value
    const selectedIds = selection ? this.resolveSelectedRangeIds(selection) : []
    const selectionBlockIds = selectedIds.includes(block.id)
      ? selectedIds
      : [block.id]
    const multiSelection = selectionBlockIds.length > 1
    const targetBlockIds = selectionBlockIds.filter(blockId =>
      this.isAppearanceEligible(blockId, block)
      && (!multiSelection || !this.isAppearanceBlockProtected(blockId))
    )
    if (!targetBlockIds.length) return []
    const readonlyBehavior = multiSelection ? 'allow' as const : 'hide' as const

    return [{
      key: 'block-appearance',
      items: [{
        type: 'dropdown',
        name: 'block-appearance',
        icon: 'bc_sepan',
        label: '颜色',
        menuWidth: 240,
        readonlyBehavior,
        items: [{
          type: 'custom',
          name: 'block-appearance-colors',
          component: BlockAppearancePickerComponent,
          componentInputs: {block, doc: ctx.doc, targetBlockIds, selectionBlockIds},
          readonlyBehavior,
        }],
      }],
    }]
  }

  private isAppearanceEligible(
    blockId: string,
    activeBlock: BlockCraft.BlockComponent,
  ): boolean {
    try {
      const block = blockId === activeBlock.id
        ? activeBlock
        : this.doc.model?.exists?.(blockId)
          ? null
          : this.doc.getBlockById(blockId)
      const nodeType = block?.nodeType ?? this.doc.model?.getNodeType?.(blockId)
      const flavour = block?.flavour ?? this.doc.model?.getFlavour?.(blockId)
      if (nodeType !== 'editable' || !flavour) return false
      const schema = this.doc.schemas.get(flavour, false)
      return !schema?.metadata.isLeaf
        && !['placement-layout', 'render-unit', 'table-row'].includes(flavour)
    } catch {
      return false
    }
  }

  private isAppearanceBlockProtected(blockId: string): boolean {
    if (this.doc.isReadonly) return true
    const manager = this.doc.readonlyManager
    if (!manager) return true
    try {
      return manager.isReadonly(blockId) || manager.containsReadonly(blockId)
    } catch {
      return true
    }
  }

  private resolveTableMenu(ctx: BlockMenuContext): BlockMenuSection[] {
    if (ctx.activeBlock.flavour !== 'table') return []
    const table = ctx.activeBlock as BlockCraft.IBlockComponents['table']
    return [
      {
        key: 'table-tools',
        items: [
          {
            type: 'simple',
            icon: 'bc_xiufubiaoge',
            name: TABLE_MENU_NAMES.fix,
            label: '修复表格'
          },
          {
            type: 'dropdown',
            icon: 'bc_zidongliekuan',
            name: 'table-column-width',
            label: '列宽调整',
            items: [
              {type: 'simple', name: TABLE_MENU_NAMES.fitWidth, label: '适应宽度'},
              {
                type: 'simple',
                name: TABLE_MENU_NAMES.equalWidth,
                label: '均分列宽',
              },
              {
                type: 'simple',
                name: TABLE_MENU_NAMES.smartWidth,
                label: '智能调整列宽',
              },
            ],
          },
          {
            type: 'switch',
            name: TABLE_MENU_NAMES.autoWidth,
            icon: 'bc_zidongliekuan1',
            label: '自动列宽',
            checked: table.isAutoColumnWidth,
          },
          {
            type: 'switch',
            name: TABLE_MENU_NAMES.rowHead,
            control: 'switch',
            icon: 'bc_biaotihang',
            label: '标题行',
            checked: !!table.props.rowHead
          },
          {
            type: 'switch',
            name: TABLE_MENU_NAMES.colHead,
            control: 'switch',
            icon: 'bc_biaotilie',
            label: '标题列',
            checked: !!table.props.colHead
          },
          {type: 'simple', name: TABLE_MENU_NAMES.fullscreen, icon: 'bc_arrow-expand', label: table.expansionLabel, readonlyBehavior: 'allow'}
        ]
      }
    ]
  }

  private handleTableMenuAction(event: BlockMenuActionEvent, ctx: BlockMenuContext) {
    if (ctx.activeBlock.flavour !== 'table') return false
    const table = ctx.activeBlock as BlockCraft.IBlockComponents['table']
    switch (event.item.name) {
      case TABLE_MENU_NAMES.fitWidth:
        void table.fitColumnWidths(); return true
      case TABLE_MENU_NAMES.fullscreen:
        table.toggleFullscreen(); return true
      case TABLE_MENU_NAMES.autoWidth:
        table.setAutoColumnWidths(!table.isAutoColumnWidth)
        return true
      case TABLE_MENU_NAMES.smartWidth:
        void table.optimizeColumnWidths()
        return true
      case TABLE_MENU_NAMES.fix:
        fixTable.call(table);
        return true
      case TABLE_MENU_NAMES.equalWidth:
        table.setEqualColumnWidths()
        return true
      case TABLE_MENU_NAMES.rowHead:
        table.toggleHeaderRow()
        return true
      case TABLE_MENU_NAMES.colHead:
        table.toggleHeaderColumn()
        return true
      default:
        return false
    }
  }

  destroy() {
    this.clearTimer()
    this._sub.unsubscribe()
    for (const ref of [...this.ownedHandles]) ref.destroy()
    this._cpr.destroy()
  }

}

export * from "./types"
