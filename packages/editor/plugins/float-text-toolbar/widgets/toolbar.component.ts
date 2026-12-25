import {PARAGRAPH_ALIGNMENT_OPTIONS} from '../../paragraph-alignment-options';
import {
  ChangeDetectionStrategy,
  Component,
  effect,
  Input,
  output,
  signal,
  untracked,
} from "@angular/core";
import {
  BcFloatToolbarComponent,
  BcFloatToolbarItemComponent,
  BcOverlayTriggerDirective,
  ColorGroup,
  ColorPickerComponent
} from "../../../components";
import {BlockCraftError, ErrorCode, IS_MAC, nextTick, SimpleValue} from "../../../global";
import {IInlineNodeAttrs, IEditableBlockProps, ISelectionJSON} from "../../../framework";
import {Overlay} from "@angular/cdk/overlay";
import {ComponentPortal} from "@angular/cdk/portal";
import {filter, merge} from "rxjs";
import {takeUntilDestroyed, outputToObservable} from "@angular/core/rxjs-interop";
import {LinkInputPad} from "./link-input-pad";
import {TextToolbarUtils} from "../utils";
import { CsTooltipDirective } from "@cses/ui/tooltip";
import {isFloatTextToolbarSelection} from "../selection";
import {isSelectionAlive} from "../../../framework/modules/selection/liveness";
import {captureRelativeSelectionBookmark, resolveRelativeSelectionBookmark} from "../../../framework/modules/selection/relative-bookmark";

export interface IToolbarMenuItem {
  label?: string
  name: string
  value: SimpleValue
  active?: boolean
  icon?: string
  intro?: string
  divide?: boolean
  tip?: string
  /**
   * 可选的展示时机判定函数，接收当前选区，返回 true 时展示该项。
   * 未设置时默认展示。
   */
  visible?: (selection: BlockCraft.Selection) => boolean
}

const HEADING_LIST: IToolbarMenuItem[] = [
  {
    name: "heading",
    icon: "bc_wenben",
    intro: "正文",
    value: null,
  },
  {
    name: "heading",
    value: 1,
    icon: "bc_biaoti_1",
    intro: "一级标题",
  },
  {
    name: "heading",
    value: 2,
    icon: "bc_biaoti_2",
    intro: "二级标题",
  },
  {
    name: "heading",
    value: 3,
    icon: "bc_biaoti_3",
    intro: "三级标题",
  },
  {
    name: "heading",
    value: 4,
    icon: "bc_biaoti_4",
    intro: "四级标题",
  }
]

export const LIST_LIST: IToolbarMenuItem[] = [
  {
    name: "list",
    icon: "bc_youxuliebiao",
    intro: "有序列表",
    value: "ordered",
  },
  {
    name: "list",
    icon: "bc_wuxuliebiao",
    intro: "无序列表",
    value: "bullet",
  },
  {
    name: "list",
    icon: "bc_gongzuoshixiang",
    intro: "待办事项",
    value: "todo",
  }
]

const ALIGN_LIST: IToolbarMenuItem[] = PARAGRAPH_ALIGNMENT_OPTIONS.map(item => ({
  name: 'align', value: item.value, icon: item.icon, intro: item.title,
}));

const DEFAULT_MENU_LIST: IToolbarMenuItem[] = [
  // ...ALIGN_LIST,
  {
    name: "bold",
    icon: "bc_jiacu",
    intro: "加粗",
    value: true,
    divide: true,
    tip: `加粗：${IS_MAC ? '⌘' : 'Ctrl'}+b`
  },
  {
    name: "strike",
    icon: "bc_shanchuxian",
    intro: "删除线",
    value: true,
    tip: `删除线：${IS_MAC ? '⌘' : 'Ctrl'}+d`
  },
  {
    name: "underline",
    icon: "bc_xiahuaxian",
    intro: "下划线",
    value: true,
    tip: `下划线：${IS_MAC ? '⌘' : 'Ctrl'}+u`
  },
  {
    name: "italic",
    icon: "bc_xieti",
    intro: "斜体",
    value: true,
    tip: `斜体：${IS_MAC ? '⌘' : 'Ctrl'}+i`
  },
  {
    name: "code",
    icon: "bc_daimakuai",
    intro: "行内代码",
    value: true,
    tip: `行内代码：${IS_MAC ? '⌘' : 'Ctrl'}+e`
  }
]

const BG_GRAPH_LIST: Array<{ attr: string | null; class: string }> = [
  {
    attr: null,
    class: 'none'
  },
  {
    attr: 'r1',
    class: 'radius-1'
  },
  {
    attr: 'rb',
    class: 'right-border'
  }
]

@Component({
  selector: "div.float-text-toolbar",
  template: `
    <bc-float-toolbar (onItemClick)="onItemClicked($event)">
      @if (!readonly) {
      <bc-float-toolbar-item icon="bc_wenben" [expandable]="true"
                             [bcOverlayTrigger]="formatFloatBar" [offsetX]="8">
        {{ activeHeading.intro }}
      </bc-float-toolbar-item>

      <span class="bc-float-toolbar__divider"></span>

      <bc-float-toolbar-item icon="bc_zuoduiqi" [expandable]="true"
                             [bcOverlayTrigger]="alignFloatBar" [offsetX]="8"/>

      @for (item of defaultMenuList; track item.name + item.value) {
        @if (item.divide) {
          <span class="bc-float-toolbar__divider"></span>
        }

        <bc-float-toolbar-item [name]="item.name" [value]="activeAttrs.has(item.name) ? null : true"
                               [icon]="item.icon" [title]="item.tip" [active]="activeAttrs.has(item.name)"
                               [csTooltip]="item.tip ?? ''"
                               [csTooltipDisabled]="!item.tip">
        </bc-float-toolbar-item>
      }


      @if (isLinkAble) {
        <bc-float-toolbar-item name="link" [value]="activeAttrs.has('link') ? null : true"
                               [active]="activeAttrs.has('link')"
                               icon="bc_lianjie" title="链接">
        </bc-float-toolbar-item>
      }

      <span class="bc-float-toolbar__divider"></span>
      <bc-float-toolbar-item icon="bc_bianji" [bcOverlayTrigger]="colorPicker"
                             [style.color]="activeColors['color']"
                             [style.background-color]="activeColors['backColor']"/>

      }
      @if (extraItems.length) {
        @if (!readonly) {
          <span class="bc-float-toolbar__divider"></span>
        }
        @for (item of extraItems; track item.name) {
          <bc-float-toolbar-item [name]="item.name" [value]="item.value"
                                 [icon]="item.icon" [title]="item.tip"
                                 [active]="item.active"
                                 [csTooltip]="item.tip ?? ''"
                                 [csTooltipDisabled]="!item.tip">
            {{ item.label }}
          </bc-float-toolbar-item>
        }
      }

    </bc-float-toolbar>

    <ng-template #formatFloatBar>
      <bc-float-toolbar [direction]="'column'" (onItemClick)="onItemClicked($event)" [gapAround]="8">
        @for (item of headingList; track item.value) {
          <bc-float-toolbar-item [name]="item.name"
                                 [active]="activeHeading.value == item.value"
                                 [value]="item.value" [icon]="item.icon">{{ item.intro }}
          </bc-float-toolbar-item>
        }
        <span class="bc-float-toolbar__divider"></span>
        @for (item of listList; track item.value) {
          <bc-float-toolbar-item [name]="item.name"
                                 [active]="activeFlavour == item.value"
                                 [value]="item.value" [icon]="item.icon">{{ item.intro }}
          </bc-float-toolbar-item>
        }
      </bc-float-toolbar>
    </ng-template>

    <ng-template #colorPicker>
      <bc-color-picker (colorPicked)="onColorPicked($event)" [gapAround]="8"
                       [activeColors]="activeColors">
        <div class="bc-color-group">
          <div class="bc-color-group-title">背景图形</div>
          <div class="bg-list">
            @for (item of bgGraphList; track item.attr) {
              <div class="bg-graph-item"
                   [class]="item.class"
                   [class.active]="activeAttrs.get('bg') == item.attr"
                   (click)="onBgGraphPicked(item.attr)">
                <span [style.background-color]="activeColors['backColor'] || '#f4a1a1'"
                      [style.color]="activeColors['color'] || '#ffffff'">文本</span>
              </div>
            }
          </div>
        </div>
      </bc-color-picker>
    </ng-template>

    <ng-template #alignFloatBar>
      <bc-float-toolbar [direction]="'column'" (onItemClick)="onItemClicked($event)" [gapAround]="8">
        @for (item of alignList; track item.value) {
          <bc-float-toolbar-item [name]="item.name"
                                 [active]="activeProps.textAlign == item.value"
                                 [value]="item.value" [icon]="item.icon">{{ item.intro }}
          </bc-float-toolbar-item>
        }
      </bc-float-toolbar>
    </ng-template>
  `,
  styles: [`
    :host {
      display: block;
      user-select: none;
      -webkit-user-select: none;

      ::ng-deep * {
        user-select: none;
        -webkit-user-select: none;
      }
    }

    /* 动画只作用于内容，不改变 CDK 定位宿主的测量边界。 */
    :host > bc-float-toolbar {
      display: block;
      transform-origin: center bottom;
      animation: text-toolbar-enter 180ms cubic-bezier(0.16, 1, 0.3, 1) backwards;
    }

    @keyframes text-toolbar-enter {
      from { opacity: 0; transform: translateY(5px) scale(.96); }
      70% { opacity: 1; transform: translateY(-1px) scale(1.01); }
      to { opacity: 1; transform: none; }
    }

    @media (prefers-reduced-motion: reduce) {
      :host > bc-float-toolbar { animation: text-toolbar-fade 80ms ease-out backwards; }
    }

    @keyframes text-toolbar-fade {
      from { opacity: 0; }
      to { opacity: 1; }
    }

    .bg-list {
      display: flex;
      gap: 6px;
      flex-wrap: wrap;
    }

    .bg-graph-item {
      width: 46px;
      height: 27px;
      border-radius: 2px;
      border: 1px solid var(--bc-border-color);
      display: flex;
      align-items: center;
      justify-content: center;
      cursor: pointer;
    }

    .bg-graph-item:hover {
      border: 2px solid var(--bc-active-color-light);
    }

    .bg-graph-item.active {
      border: 2px solid var(--bc-active-color);
    }

    .bg-graph-item > span {
      width: 35px;
      height: 16px;
      font-size: 11px;
      color: #fff;
      text-align: center;
      background-color: #f4a1a1;
    }

    .bg-graph-item.none {
      background: linear-gradient(-29deg, transparent 49%, var(--bc-color-dark) 50%, transparent 51%);
    }

    .bg-graph-item.none > span {
      display: none;
    }

    .bg-graph-item.radius-1 > span {
      border-radius: 1em;
    }

    .bg-graph-item.right-border > span {
      border-radius: .3em;
      border-right: .25em solid var(--bc-active-color);
    }
  `],
  imports: [
    BcFloatToolbarComponent,
    BcFloatToolbarItemComponent,
    BcOverlayTriggerDirective,
    ColorPickerComponent,
    CsTooltipDirective
  ],
  host: {
    'contenteditable': 'false',
    '[style]': 'style',
  },
  changeDetection: ChangeDetectionStrategy.OnPush
})
export class FloatTextToolbarComponent {
  @Input({required: true})
  doc!: BlockCraft.Doc

  @Input({required: true})
  utils!: TextToolbarUtils

  @Input()
  style: string = ''

  readonly onDestroy = output<void>()

  defaultMenuList: IToolbarMenuItem[] = DEFAULT_MENU_LIST
  alignList: IToolbarMenuItem[] = ALIGN_LIST
  headingList: IToolbarMenuItem[] = HEADING_LIST
  listList: IToolbarMenuItem[] = LIST_LIST
  bgGraphList = BG_GRAPH_LIST

  /** 仅渲染自定义动作；不提供正文格式入口。 */
  @Input()
  readonly = false

  @Input()
  extraItems: IToolbarMenuItem[] = []

  readonly onExtraItemClick = output<BcFloatToolbarItemComponent>()

  @Input({required: true})
  activeAttrs = new Map<string, any>()

  @Input({required: true})
  activeColors: Record<string, string | null> = {}

  private readonly _activeProps = signal<Partial<IEditableBlockProps>>({})
  @Input({required: true})
  set activeProps(value: Partial<IEditableBlockProps>) { this._activeProps.set(value) }
  get activeProps(): Partial<IEditableBlockProps> { return this._activeProps() }

  private readonly _activeFlavour = signal<BlockCraft.BlockFlavour>('paragraph')
  @Input()
  set activeFlavour(value: BlockCraft.BlockFlavour) { this._activeFlavour.set(value) }
  get activeFlavour(): BlockCraft.BlockFlavour { return this._activeFlavour() }

  protected activeHeading = HEADING_LIST[0]

  isLinkAble = false
  private _destroyed = false

  private readonly _syncSelectionEffect = effect(() => {
    this._activeProps()
    this._activeFlavour()
    untracked(() => {
      if (this.doc) this.syncSelectionState()
    })
  })

  ngOnInit() {
    this._destroyed = false
    this.syncSelectionState()
  }

  private syncSelectionState() {
    const selection = this.doc.selection.value
    this.isLinkAble = isFloatTextToolbarSelection(selection) && selection.isInSameBlock
    this.activeHeading = HEADING_LIST.find(v => v.value === this.activeProps.heading) || HEADING_LIST[0]
  }

  ngOnDestroy() {
    this._destroyed = true
    this.onDestroy.emit()
  }

  onItemClicked(evt: BcFloatToolbarItemComponent) {
    // 先检查是否是扩展按钮
    if (this.extraItems.some(i => i.name === evt.name)) {
      this.onExtraItemClick.emit(evt)
      return
    }

    if (this.readonly) return

    const value = evt.value;
    const name = evt.name;
    switch (name) {
      case 'heading':
        if (this.readonly) return
        this.utils.applyHeading(value as number | null)
        this.activeProps = {...this.activeProps, heading: value as any}
        this.activeHeading = HEADING_LIST.find(v => v.value === this.activeProps.heading) || HEADING_LIST[0]
        break
      case 'align':
        this.setProps({textAlign: value as any})
        break
      case 'list':
        this.transformList(value as any)
        break
      case 'italic':
      case 'bold':
      case 'underline':
      case 'strike':
      case 'code':
      case 'sub':
      case 'sup':
        this.formatText({['a:' + name]: value})
        value === true ? this.activeAttrs.set(name, value) : this.activeAttrs.delete(name)
        break
      case 'link':
        value ? this.onLink() : this.formatText({['a:link']: null})
        value === false && this.activeAttrs.delete(name)
        break
      case 'formula':
        this.onInlineFormula()
        break
    }
  }

  setProps(props: Partial<IEditableBlockProps>) {
    if (this.readonly) return
    this.utils.updateBlockProps(props)
    this.activeProps = {...this.activeProps, ...props}
  }

  transformList(flavour: BlockCraft.BlockFlavour) {
    if (this.readonly) return
    this.utils.transformBlocks(this.activeFlavour === flavour ? 'paragraph' : flavour)
  }

  formatText(attrs: IInlineNodeAttrs) {
    if (this.readonly) return
    this.utils.formatText(attrs)
  }

  onColorPicked(evt: { type: string; color: string | null; group: ColorGroup }) {
    if (this.readonly) return
    const prevColors = this.activeColors
    switch (evt.type) {
      case 'color':
        this.formatText({'s:color': evt.color})
        if (this.activeColors === prevColors) {
          this.syncFormatState(() => {
            this.activeColors = {...this.activeColors, color: evt.color}
          })
        }
        break
      case 'backColor': {
        const nextBackColor = evt.color === 'transparent' ? null : evt.color
        this.formatText({'s:background': nextBackColor})
        if (this.activeColors === prevColors) {
          this.syncFormatState(() => {
            this.activeColors = {...this.activeColors, backColor: nextBackColor}
          })
        }
        break
      }
    }
  }

  onBgGraphPicked(bg: string | null) {
    if (this.readonly) return
    const prevAttrs = this.activeAttrs
    this.formatText({'a:bg': bg})
    if (this.activeAttrs === prevAttrs) {
      this.syncFormatState(() => {
        const nextAttrs = new Map(this.activeAttrs)
        if (bg == null) nextAttrs.delete('bg')
        else nextAttrs.set('bg', bg)
        this.activeAttrs = nextAttrs
      })
    }
  }

  private syncFormatState(fallback: () => void): void {
    if (typeof this.utils?.getCurrentCommonAttrs === 'function') {
      const selection = this.doc?.selection?.value
      if (!selection) return
      const common = this.utils.getCurrentCommonAttrs(selection)
      this.activeAttrs = common.attrs
      this.activeColors = common.colors
      return
    }
    fallback()
  }

  onLink() {
    if (this.readonly) return
    const selection = this.doc.selection.value
    if (!isFloatTextToolbarSelection(selection) || !selection.isInSameBlock || !isSelectionAlive(selection as any, this.doc)) return
    const bookmark = captureRelativeSelectionBookmark(selection, this.doc)
    if (!bookmark) return

    const rect = this.doc.selection.getSelectionRect()
    if (!rect) return
    let fake
    try {
      fake = this.doc.selection.createFakeRange(selection)
    } catch {
      return
    }
    const overlay = this.doc.injector.get(Overlay)

    const positionStrategy = overlay.position().global().top(rect.bottom + 'px').left(rect.left + 'px')
    const portal = new ComponentPortal(LinkInputPad)
    const ovr = overlay.create({
      positionStrategy,
      hasBackdrop: true,
      backdropClass: 'cdk-overlay-transparent-backdrop',
    })

    // The floating toolbar is dismissed when the panel's native input takes
    // focus. The panel's saved document range outlives that toolbar instance.
    let documentDestroyed = false
    const restore = () => {
      if (documentDestroyed || this.doc.isReadonly) return null
      const saved = resolveRelativeSelectionBookmark(bookmark, this.doc)
      if (!saved) return null
      try {
        this.doc.selection.replay(saved)
        const live = this.doc.selection.value
        return isSelectionAlive(live, this.doc) && !this.doc.readonlyManager.isSelectionReadonly(live!) ? live : null
      } catch {
        return null
      }
    }
    const close = () => {
      ovr.dispose()
      fake.destroy()
      nextTick().then(() => {
        restore()
      })
    }
    const cpr = ovr.attach(portal)
    merge(ovr.backdropClick(), outputToObservable(cpr.instance.onCancel)).pipe(takeUntilDestroyed(cpr.instance.destroyRef)).subscribe(close)
    this.doc.onDestroy$.pipe(takeUntilDestroyed(cpr.instance.destroyRef)).subscribe(() => {
      documentDestroyed = true
      close()
    })
    this.doc.readonlySwitch$.pipe(filter(Boolean), takeUntilDestroyed(cpr.instance.destroyRef)).subscribe(close)
    outputToObservable(cpr.instance.onConfirm).pipe(takeUntilDestroyed(cpr.instance.destroyRef)).subscribe((url: string) => {
      close()
      const liveSelection = restore()
      if (!isFloatTextToolbarSelection(liveSelection) || !liveSelection.isInSameBlock || liveSelection.start.type !== 'text') return
      const startBlock = liveSelection.firstBlock as any
      const index = liveSelection.start.offset
      const length = liveSelection.end.type === 'text' ? liveSelection.end.offset - index : startBlock.textLength - index
      startBlock.formatText(index, length, {'a:link': url})
    })
  }

  private replaySelection(selectionJSON: ISelectionJSON | null): BlockCraft.Selection | null {
    if (this._destroyed || !selectionJSON) return null
    try {
      this.doc.selection.replay(selectionJSON)
      const selection = this.doc.selection.value
      return isSelectionAlive(selection as any, this.doc) ? selection : null
    } catch {
      return null
    }
  }

  onInlineFormula() {
    if (this.readonly) return
    const selection = this.doc.selection.value
    if (!isFloatTextToolbarSelection(selection) || selection.start.type !== 'text' || !isSelectionAlive(selection as any, this.doc)) return
    const block = selection.firstBlock as any
    const index = selection.start.offset
    const length = selection.isInSameBlock && selection.end.type === 'text' ? selection.end.offset - index : block.textLength - index
    const text = this.doc.selection.getSelectedText()
    block.applyDeltaOperations([
      ...(index > 0 ? [{retain: index}] : []),
      {delete: length},
      {insert: {latex: text}}
    ])
  }

}
