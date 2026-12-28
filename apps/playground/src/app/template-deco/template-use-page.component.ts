import { ChangeDetectionStrategy, Component, inject, signal } from '@angular/core'
import { RouterLink } from '@angular/router'
import { BlockCraftDoc } from '@ccc/blockcraft'
import { TemplateUseSurfaceComponent } from './surfaces/template-use'
import { TemplateDebugAsideComponent } from './debug-panel/template-debug-aside.component'
import { TemplateStore } from './data/template-store'
import { EditorViewState } from './debug-panel/editor-view-state'

/**
 * /template/use 使用页：和设计页同款（左调试 + 中编辑器），但**没有右侧插入装饰面板**。
 * 加载 TemplateStore 里存的模板（设计页点「使用模版」时存的），用 render 套渲染真实数据、可编辑填充正文。
 */
@Component({
  selector: 'template-use-page',
  changeDetection: ChangeDetectionStrategy.OnPush,
  providers: [EditorViewState],                       // 本页内：调试面板的宽度滑块与使用 surface 共享同一实例
  imports: [TemplateUseSurfaceComponent, TemplateDebugAsideComponent, RouterLink],
  template: `
    <div class="tpl-page">
      <header class="tpl-page__bar">
        <a class="tpl-page__brand" routerLink="/">
          <svg viewBox="0 0 36 36" width="20" height="20" fill="none" aria-hidden="true">
            <rect x="2" y="2" width="32" height="32" fill="var(--sp-ink, #14171a)"/>
            <rect x="7" y="7" width="10" height="10" fill="var(--sp-paper, #f7f6f2)"/>
            <rect x="19" y="7" width="10" height="10" fill="var(--sp-cobalt-fill, #2b4bff)"/>
            <rect x="7" y="19" width="22" height="10" fill="var(--sp-paper, #f7f6f2)"/>
          </svg>
          <span class="tpl-page__brand-name">BLOCKCRAFT</span>
        </a>
        <span class="tpl-page__sep" aria-hidden="true"></span>
        <a class="tpl-page__back" routerLink="/template">← 返回编辑</a>
        <span class="tpl-page__title">使用模版</span>
        <span class="tpl-page__badge">TEMPLATE USE</span>
        <div class="tpl-page__right">
          <button
            type="button"
            class="tpl-page__icon-btn"
            title="切换亮/暗主题"
            aria-label="切换亮/暗主题"
            (click)="toggleTheme()">
            @if (darkMode()) {
              <svg viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.5" aria-hidden="true">
                <circle cx="8" cy="8" r="3.2"/>
                <path d="M8 1.5v1.6M8 12.9v1.6M1.5 8h1.6M12.9 8h1.6M3.4 3.4l1.1 1.1M11.5 11.5l1.1 1.1M12.6 3.4l-1.1 1.1M4.5 11.5l-1.1 1.1"/>
              </svg>
            } @else {
              <svg viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.5" aria-hidden="true">
                <path d="M13.2 9.9A5.5 5.5 0 0 1 6.1 2.8a5.6 5.6 0 1 0 7.1 7.1Z"/>
              </svg>
            }
          </button>
        </div>
      </header>
      <div class="tpl-page__body">
        <template-debug-aside [doc]="useDoc()"></template-debug-aside>
        <main class="tpl-page__editor">
          <template-use-surface
            [snapshot]="payload?.snapshot ?? null"
            [background]="payload?.background ?? null"
            [paginationEnabled]="payload?.paginationEnabled === true"
            (ready)="useDoc.set($event)"></template-use-surface>
        </main>
      </div>
    </div>
  `,
})
export class TemplateUsePageComponent {
  private readonly store = inject(TemplateStore)
  protected readonly payload = this.store.load()
  protected readonly useDoc = signal<BlockCraftDoc | null>(null)
  protected readonly darkMode = signal(document.body.getAttribute('blockcraft-theme') === 'dark')

  toggleTheme(): void {
    const next = this.darkMode() ? 'light' : 'dark'
    this.darkMode.set(next === 'dark')
    this.useDoc()?.toggleTheme(next)
    document.body.setAttribute('blockcraft-theme', next)
    document.documentElement.setAttribute('data-theme', next)
    document.documentElement.setAttribute('data-color-scheme', next)
  }
}
