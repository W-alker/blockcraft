import { ChangeDetectionStrategy, Component, inject, signal, viewChild } from '@angular/core'
import { Router, RouterLink } from '@angular/router'
import { BlockCraftDoc } from '@ccc/blockcraft'
import {
  TemplateEditSurfaceComponent,
  TemplatePageViewState,
} from './surfaces/template-edit'
import { DecoInsertPanelComponent } from './palette/deco-insert-panel.component'
import { DecoLayoutPanelComponent } from './palette/deco-layout-panel.component'
import { TemplateDebugAsideComponent } from './debug-panel/template-debug-aside.component'
import { EditorViewState } from './debug-panel/editor-view-state'
import {TemplateRegionInspectorComponent} from './palette/template-region-inspector.component'
import {StickerDemoPanelComponent} from './palette/sticker-demo-panel.component'

/**
 * /template 设计页：左「调试面板」+ 中「模板编辑」+ 右「装饰插入面板」+ 顶部「使用模版」。
 * 「使用模版」把当前模板（snapshot + 整页背景 + 分页状态）存入 TemplateStore，
 * 跳转 /template/use 使用页（不再弹预览窗）。
 */
@Component({
  selector: 'template-page',
  changeDetection: ChangeDetectionStrategy.OnPush,
  providers: [EditorViewState],                       // 本页内：调试面板的宽度滑块与编辑 surface 共享同一实例
  imports: [TemplateEditSurfaceComponent, DecoInsertPanelComponent, DecoLayoutPanelComponent, TemplateRegionInspectorComponent, StickerDemoPanelComponent, TemplateDebugAsideComponent, RouterLink],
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
        <a class="tpl-page__back" routerLink="/">← 返回</a>
        <span class="tpl-page__title">模板装饰</span>
        <span class="tpl-page__badge">TEMPLATE STUDIO</span>
        <div class="tpl-page__right">
          <a class="tpl-page__back" routerLink="/debug">工程调试台</a>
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
          <button class="tpl-page__action" type="button" [disabled]="!editDoc()" (click)="useTemplate()">使用模版</button>
        </div>
      </header>
      <div class="tpl-page__body">
        <template-debug-aside [doc]="editDoc()"></template-debug-aside>
        <main class="tpl-page__editor">
          <template-edit-surface
            (ready)="editDoc.set($event)"
            (pageViewStateChange)="pageViewState.set($event)">
          </template-edit-surface>
        </main>
        <aside class="tpl-page__panel tpl-page__panel--right" [class.is-collapsed]="!panelOpen()">
          @if (panelOpen()) {
            <div class="tpl-panel__head">
              <span class="tpl-panel__title">插入装饰</span>
              <button class="tpl-panel__toggle" type="button" title="收起" (click)="panelOpen.set(false)">
                <i class="bc_icon bc_daohangshouqi"></i>
              </button>
            </div>
            @if (editDoc(); as d) {
              <sticker-demo-panel [doc]="d"></sticker-demo-panel>
              <template-region-inspector [doc]="d"></template-region-inspector>
              <deco-layout-panel [doc]="d"></deco-layout-panel>
              <deco-insert-panel
                [doc]="d"
                [paginationEnabled]="pageViewState().paginationEnabled"
                [hasPageBackground]="pageViewState().hasBackground"
                (paginationToggle)="editSurface()?.togglePagination()"
                (pickPageBackground)="editSurface()?.pickPageBackground()"
                (clearPageBackground)="editSurface()?.clearPageBackground()">
              </deco-insert-panel>
            }
          } @else {
            <button class="tpl-panel__expand" type="button" title="展开插入装饰" (click)="panelOpen.set(true)">
              <i class="bc_icon bc_daohangzhankai"></i>
            </button>
          }
        </aside>
      </div>
    </div>
  `,
})
export class TemplatePageComponent {
  protected readonly editSurface = viewChild(TemplateEditSurfaceComponent)
  private readonly router = inject(Router)
  protected readonly editDoc = signal<BlockCraftDoc | null>(null)
  protected readonly panelOpen = signal(true)
  protected readonly darkMode = signal(document.body.getAttribute('blockcraft-theme') === 'dark')
  protected readonly pageViewState = signal<TemplatePageViewState>({
    paginationEnabled: false,
    hasBackground: false,
  })

  toggleTheme(): void {
    const next = this.darkMode() ? 'light' : 'dark'
    this.darkMode.set(next === 'dark')
    this.editDoc()?.toggleTheme(next)
    document.body.setAttribute('blockcraft-theme', next)
    document.documentElement.setAttribute('data-theme', next)
    document.documentElement.setAttribute('data-color-scheme', next)
  }

  /** 存当前模板（内容 + 整页背景 + 分页状态）→ 跳使用页。surface 先 flush 保证最新。 */
  useTemplate(): void {
    if (!this.editDoc()) return
    this.editSurface()?.persist()
    void this.router.navigate(['/template/use'])
  }
}
