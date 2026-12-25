import {
  ChangeDetectionStrategy,
  Component,
  Input,
  output,
  input
} from '@angular/core'
import { CsTooltipDirective } from '@cses/ui/tooltip'
import {
  BcFloatToolbarComponent,
  BcFloatToolbarItemComponent,
} from '../../components'
import {BLOCK_OBJECT_LAYOUT_OPTIONS, type BlockObjectLayout} from '../../framework'
import {
  INLINE_IMAGE_WRAP_LAYOUT_OPTIONS,
  type InlineWrapLayoutValue,
} from '../img-toolbar/widgets/inline-image-layout-options'

export const INLINE_OBJECT_WRAP_LAYOUT_OPTIONS = INLINE_IMAGE_WRAP_LAYOUT_OPTIONS

export const INLINE_OBJECT_LAYOUT_OPTIONS = [
  BLOCK_OBJECT_LAYOUT_OPTIONS[0],
  ...INLINE_OBJECT_WRAP_LAYOUT_OPTIONS,
  ...BLOCK_OBJECT_LAYOUT_OPTIONS.slice(1),
] as const

@Component({
  selector: 'bc-inline-object-toolbar',
  imports: [
    BcFloatToolbarComponent,
    BcFloatToolbarItemComponent,
    CsTooltipDirective,
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <bc-float-toolbar (onItemClick)="onItemClicked.emit($event)">
      @if (label) {
        <span class="bc-inline-object-toolbar__type">{{label}}</span>
        <span class="bc-float-toolbar__divider"></span>
      }
      @for (item of layoutOptions(); track item.value) {
        <bc-float-toolbar-item
          [icon]="item.icon"
          name="object-layout"
          [value]="item.value"
          [csTooltip]="item.label"
          [attr.aria-label]="item.label"
          [active]="item.value === normalizedLayout" />
      }
    </bc-float-toolbar>
  `,
  styles: [`
    .bc-inline-object-toolbar__type {
      display: inline-flex;
      align-items: center;
      padding: 0 8px;
      color: var(--bc-color-secondary, #666);
      font-size: 12px;
      white-space: nowrap;
    }
  `],
})
export class InlineObjectToolbarComponent {
  @Input() label = '对象'
  readonly layout = input<BlockObjectLayout | InlineWrapLayoutValue | 'wrap'>('inline');

  protected get normalizedLayout(): BlockObjectLayout | InlineWrapLayoutValue {
    const layout = this.layout();
    return layout === 'wrap' ? 'wrap-left' : layout
  }

  readonly onItemClicked = output<BcFloatToolbarItemComponent>()

  readonly layoutOptions = input<readonly (typeof INLINE_OBJECT_LAYOUT_OPTIONS)[number][]>(INLINE_OBJECT_LAYOUT_OPTIONS);
}
