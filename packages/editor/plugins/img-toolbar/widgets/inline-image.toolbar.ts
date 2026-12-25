import {
  ChangeDetectionStrategy,
  Component,
  output,
  input
} from '@angular/core';
import { CsTooltipDirective } from '@cses/ui/tooltip';
import {
  BcFloatToolbarComponent,
  BcFloatToolbarItemComponent,
} from '../../../components';
import {
  BLOCK_OBJECT_LAYOUT_OPTIONS,
} from '../../../framework';
import {
  INLINE_IMAGE_WRAP_LAYOUT_OPTIONS,
  type InlineWrapLayoutValue,
} from './inline-image-layout-options';

export type InlineImageToolbarLayout = 'inline' | InlineWrapLayoutValue | 'wrap';

const INLINE_IMAGE_LAYOUT_OPTIONS = [
  BLOCK_OBJECT_LAYOUT_OPTIONS[0],
  ...INLINE_IMAGE_WRAP_LAYOUT_OPTIONS,
  ...BLOCK_OBJECT_LAYOUT_OPTIONS.slice(1),
] as const;

@Component({
  selector: 'bc-inline-image-toolbar',
  template: `
    <bc-float-toolbar (onItemClick)="onItemClicked.emit($event)">
      <span class="bc-inline-image-toolbar__size">{{width()}} × {{height()}}</span>
      <span class="bc-float-toolbar__divider"></span>
      @for (item of LAYOUT_OPTIONS; track item.value) {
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
    .bc-inline-image-toolbar__size {
      display: inline-flex;
      align-items: center;
      padding: 0 8px;
      color: var(--bc-color-secondary, #666);
      font-size: 12px;
      white-space: nowrap;
    }
  `],
  imports: [
    BcFloatToolbarComponent,
    BcFloatToolbarItemComponent,
    CsTooltipDirective,
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class InlineImageToolbar {
  readonly width = input(0);
  readonly height = input(0);
  readonly layout = input<InlineImageToolbarLayout>('inline');

  protected get normalizedLayout(): 'inline' | InlineWrapLayoutValue {
    const layout = this.layout();
    return layout === 'wrap' ? 'wrap-left' : layout;
  }

  readonly onItemClicked = output<BcFloatToolbarItemComponent>();

  protected readonly LAYOUT_OPTIONS = INLINE_IMAGE_LAYOUT_OPTIONS;
}
