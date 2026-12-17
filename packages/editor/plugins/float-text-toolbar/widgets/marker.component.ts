import {
  ChangeDetectionStrategy,
  Component,
  HostListener,
  Input,
  output,
  input
} from "@angular/core";
import {
  BcFloatToolbarComponent,
  BcFloatToolbarItemComponent,
  BcOverlayTriggerDirective,
  ColorGroup,
  ColorPickerComponent
} from "../../../components";
import {SimpleValue} from "../../../global";
import {IInlineNodeAttrs} from "../../../framework";
import {isSelectionAlive} from "../../../framework/modules/selection/liveness";
import {readTextMarkerCommonAttrs, TextToolbarUtils} from "../utils";

export interface IToolbarMenuItem {
  label?: string
  name: string
  value: SimpleValue
  active?: boolean
  icon?: string
  intro?: string
  divide?: boolean
}

const DEFAULT_MENU_LIST: IToolbarMenuItem[] = [
  {
    name: "bold",
    icon: "bc_jiacu",
    intro: "加粗",
    value: true,
  },
  {
    name: "strike",
    icon: "bc_shanchuxian",
    intro: "删除线",
    value: true,
  },
  {
    name: "underline",
    icon: "bc_xiahuaxian",
    intro: "下划线",
    value: true,
  },
  {
    name: "italic",
    icon: "bc_xieti",
    intro: "斜体",
    value: true,
  }
]

@Component({
  selector: "div.text-marker-toolbar",
  template: `
    <bc-float-toolbar (onItemClick)="onItemClicked($event)">
      @if (!colorOnly()) {
        @for (item of defaultMenuList; track item.name + item.value) {
          <bc-float-toolbar-item [name]="item.name" [value]="activeAttrs.has(item.name) ? null : true"
                                 [icon]="item.icon" [title]="item.intro" [active]="activeAttrs.has(item.name)">
          </bc-float-toolbar-item>
        }
        <span class="bc-float-toolbar__divider"></span>
      }
      <bc-float-toolbar-item icon="bc_bianji" [bcOverlayTrigger]="colorPicker"
                             [style.color]="activeColors['color']"
                             [style.background-color]="activeColors['backColor']"/>
    </bc-float-toolbar>

    <ng-template #colorPicker>
      <bc-color-picker (colorPicked)="onColorPicked($event)" [gapAround]="8"
                       [activeColors]="activeColors"></bc-color-picker>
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
  `],
  imports: [
    BcFloatToolbarComponent,
    BcFloatToolbarItemComponent,
    BcOverlayTriggerDirective,
    ColorPickerComponent
  ],
  host: {
    'contenteditable': 'false',
    '[style]': 'style()',
  },
  changeDetection: ChangeDetectionStrategy.OnPush
})
export class TextMarkerComponent {
  readonly doc = input.required<BlockCraft.Doc>();

  readonly utils = input.required<TextToolbarUtils>();

  readonly style = input<string>('');

  readonly onDestroy = output<void>()

  defaultMenuList: IToolbarMenuItem[] = DEFAULT_MENU_LIST

  @Input({required: true})
  activeAttrs = new Map<string, any>()

  @Input({required: true})
  activeColors: Record<string, string | null> = {}

  readonly colorOnly = input(false);

  constructor() {
  }

  ngOnDestroy() {
    this.onDestroy.emit()
  }

  onItemClicked(evt: BcFloatToolbarItemComponent) {
    const value = evt.value;
    const name = evt.name;
    switch (name) {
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
    }
  }

  formatText(attrs: IInlineNodeAttrs): boolean {
    const selection = this.doc().selection.value
    const doc = this.doc();
    if (!selection || !isSelectionAlive(selection as any, doc)) return false

    if (selection.start.type === 'text') {
      const block = selection.firstBlock as any
      const s = selection.start, e = selection.end
      const len = selection.isInSameBlock && e.type === 'text' ? e.offset - s.offset : block.textLength - s.offset
      block.formatText(s.offset, len, attrs)
      // 格式化会拆分 blot 使原生选区塌缩；非折叠选区重新 setSelection 把 range 恢复回来，
      // 对齐 TextToolbarHelper.formatText（不要再 recalculate，否则会把塌缩后的 DOM 选区写回模型）。
      if (!selection.collapsed) {
        doc.selection.setSelection(s, e)
      }
      return true
    }
    return false
  }

  onColorPicked(evt: { type: string; color: string | null; group: ColorGroup }) {
    const prevColors = this.activeColors
    switch (evt.type) {
      case 'color':
        if (!this.formatText({'s:color': evt.color})) return
        if (this.activeColors === prevColors) {
          this.syncFormatState(() => {
            this.activeColors = {...this.activeColors, color: evt.color}
          })
        }
        break
      case 'backColor': {
        // 透明 = 清除背景：写 null 移除 attr，避免在 Y.Text 里留下 's:background':'transparent' 脏数据。
        // 对齐 fixed-toolbar 的处理。
        const nextBackColor = evt.color === 'transparent' ? null : evt.color
        if (!this.formatText({'s:background': nextBackColor})) return
        if (this.activeColors === prevColors) {
          this.syncFormatState(() => {
            this.activeColors = {...this.activeColors, backColor: nextBackColor}
          })
        }
        break
      }
    }
  }

  private syncFormatState(fallback: () => void): void {
    const doc = this.doc();
    const selection = doc?.selection?.value
    const utils = this.utils();
    if (selection) {
      const firstBlock = selection.firstBlock as any
      const isPlainText = (typeof (doc as any)?.isPlainTextBlock === 'function' && doc.isPlainTextBlock(firstBlock?.id)) ||
        firstBlock?.plainTextOnly === true
      if (isPlainText || typeof utils?.getCurrentCommonAttrs === 'function') {
        const common = readTextMarkerCommonAttrs(doc, selection, utils)
        this.activeAttrs = common.attrs
        this.activeColors = common.colors
        return
      }
    }
    if (typeof utils?.getCurrentCommonAttrs === 'function') return
    fallback()
  }
}
