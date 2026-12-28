import {ChangeDetectionStrategy, Component, input, output} from '@angular/core'
import {BcFloatToolbarComponent, BcFloatToolbarItemComponent} from '@ccc/blockcraft'
import type {BgTagNavigationDirection, BgTagNavigationScope} from '../bg-tag-index'

@Component({
  selector: 'bc-bg-tag-navigation-toolbar',
  template: `
    <bc-float-toolbar (onItemClick)="onItemClick($event)">
      <bc-float-toolbar-item
        class="bc-bg-tag-nav__scope"
        name="scope"
        value="same-text"
        role="button"
        [active]="scope() === 'same-text'"
        [attr.aria-pressed]="scope() === 'same-text'"
        [attr.title]="'仅在「' + label() + '」标签间跳转（' + sameTextCount() + ' 处）'"
      >
        <span>同名</span>
      </bc-float-toolbar-item>

      <bc-float-toolbar-item
        class="bc-bg-tag-nav__scope"
        name="scope"
        value="all"
        role="button"
        [active]="scope() === 'all'"
        [attr.aria-pressed]="scope() === 'all'"
        [attr.title]="'在文档全部背景图形标签间跳转（' + allCount() + ' 处）'"
      >
        <span>全部</span>
      </bc-float-toolbar-item>

      <span class="bc-float-toolbar__divider"></span>

      <span class="bc-bg-tag-nav__counter" aria-live="polite">
        {{ total() > 0 ? currentIndex() + 1 : 0 }} / {{ total() }}
      </span>

      <span class="bc-float-toolbar__divider"></span>

      <bc-float-toolbar-item
        name="prev"
        icon="bc_shang"
        role="button"
        [disabled]="total() <= 1"
        [attr.aria-disabled]="total() <= 1"
        aria-label="上一个标签"
        title="上一个标签"
      />

      <bc-float-toolbar-item
        name="next"
        icon="bc_xia"
        role="button"
        [disabled]="total() <= 1"
        [attr.aria-disabled]="total() <= 1"
        aria-label="下一个标签"
        title="下一个标签"
      />
    </bc-float-toolbar>
  `,
  styles: [`
    :host {
      display: block;
      user-select: none;
      -webkit-user-select: none;
    }

    :host bc-float-toolbar bc-float-toolbar-item.bc-bg-tag-nav__scope {
      padding-inline: 8px;
      font-size: var(--bc-fs-xs);
      font-weight: 500;
    }

    .bc-bg-tag-nav__counter {
      display: inline-flex;
      align-items: center;
      padding: 0 6px;
      font-size: var(--bc-fs-xs);
      line-height: 1;
      color: var(--bc-color-light);
      font-variant-numeric: tabular-nums;
      white-space: nowrap;
      pointer-events: none;
    }

    :host bc-float-toolbar bc-float-toolbar-item.disabled {
      cursor: not-allowed;
    }
  `],
  imports: [BcFloatToolbarComponent, BcFloatToolbarItemComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: {
    'data-bc-bg-tag-nav-toolbar': 'true',
  },
})
export class BgTagNavigationToolbarComponent {
  readonly scope = input<BgTagNavigationScope>('same-text')
  readonly label = input<string>('')
  readonly currentIndex = input<number>(0)
  readonly total = input<number>(0)
  readonly sameTextCount = input<number>(0)
  readonly allCount = input<number>(0)

  readonly scopeChange = output<BgTagNavigationScope>()
  readonly navigate = output<BgTagNavigationDirection>()

  protected onItemClick(item: BcFloatToolbarItemComponent): void {
    if (item.disabled) return
    if (item.name === 'scope') {
      const nextScope = item.value as BgTagNavigationScope
      if (nextScope !== this.scope()) {
        this.scopeChange.emit(nextScope)
      }
      return
    }
    if (item.name === 'prev' || item.name === 'next') {
      this.navigate.emit(item.name)
    }
  }
}
