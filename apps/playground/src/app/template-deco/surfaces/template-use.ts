import { AfterViewInit, ChangeDetectionStrategy, ChangeDetectorRef, Component, ElementRef, Injector, OnDestroy, computed, inject, input, output, viewChild } from '@angular/core'
import { BlockCraftDoc, IBlockSnapshot, DOC_WEATHER_SERVICE_TOKEN, materializeInlineWeatherSnapshots } from '@ccc/blockcraft'
import { FixedTextToolbarComponent } from '@ccc/blockcraft/plugins/fixed-toolbar'
import {
  TEMPLATE_CONSUMER_USER_ID,
  DECO_DOC_PROVIDERS,
  createDecoDoc,
  EDITOR_SURFACE_STYLES,
} from '../host/deco-doc-base'
import {
  guardDecoDeletion,
  handleContainerBlankMousedown,
  normalizeTemplateSnapshots,
  replaceRootChildren,
} from '../core/placement'
import {
  TEMPLATE_BLOCK_ADAPTERS,
  TEMPLATE_INLINE_EMBED_ADAPTERS,
  TEMPLATE_RENDER_EMBEDS,
  TEMPLATE_RENDER_SCHEMAS,
} from '../core/registry'
import { TEMPLATE_DATA } from '../data/template-data'
import {firstValueFrom} from 'rxjs'
import { EditorViewState } from '../debug-panel/editor-view-state'
import { TemplateSvgSpriteComponent } from '../core/template-svg-sprite.component'
import {createTemplateUseMutationPolicy} from '../core/template-region'
import {materializeTemplateSnapshots} from '../core/materialize-template'

/**
 * 「使用模版」surface：和编辑 surface 同款体验（toolbar + 居中白文档 + 全套编辑插件），
 * canonical 动态块在建档时把 draft meta 投影成真实 props，随后按普通文档块渲染；
 * Playground 自有装饰仍使用 render schema。页面整体保持可编辑。
 * 初始内容、整页背景和分页状态都由父页从 TemplateStore 读出后通过 @Input 透传。
 */
@Component({
  selector: 'template-use-surface',
  changeDetection: ChangeDetectionStrategy.OnPush,
  providers: [DECO_DOC_PROVIDERS],
  imports: [FixedTextToolbarComponent, TemplateSvgSpriteComponent],
  template: `
    <template-svg-sprite />
    @if (doc) {
      <div class="editor-fixed-toolbar">
        <bc-fixed-toolbar [doc]="doc" [stickyTop]="0"></bc-fixed-toolbar>
      </div>
    }
    <div
      class="editor-scroll"
      [style.--tpl-page-background]="bgStyle()">
      <div
        class="editor-container"
        #host
        [style.--tpl-editor-scale]="view.widthPct() / 100"
        [style.background-image]="paginationEnabled() ? null : bgStyle()"
        (mousedown)="onContainerMousedown($event)"></div>
    </div>
  `,
  styles: [EDITOR_SURFACE_STYLES],
})
export class TemplateUseSurfaceComponent implements AfterViewInit, OnDestroy {
  private readonly host = viewChild.required<ElementRef<HTMLElement>>('host')
  /** 初始内容（编辑页导出的模板快照的 root snapshot；可空）。 */
  readonly snapshot = input<IBlockSnapshot | null>(null)
  /** 整页背景图（data URL），随模板带过来。 */
  readonly background = input<string | null>(null)
  /** 模板保存的分页显示状态；固定使用 A4 纵向配置。 */
  readonly paginationEnabled = input(false)
  /** doc 就绪后抛给父页：左侧调试面板绑它。 */
  readonly ready = output<BlockCraftDoc>()
  private readonly injector = inject(Injector)
  private readonly cdr = inject(ChangeDetectorRef)
  private readonly data = inject(TEMPLATE_DATA)        // render embed 需要真实(mock)数据闭包
  /** 调试用：编辑器列宽缩放（滑块在调试面板）。 */
  protected readonly view = inject(EditorViewState)
  private readonly loadAbort = new AbortController()
  doc!: BlockCraftDoc
  private pagination!: ReturnType<typeof createDecoDoc>['pagination']
  /** 物料保全卫兵的订阅（使用页同样可编辑：全选删除只清普通内容，动态物料保持原布局）。 */
  private decoGuard: { unsubscribe(): void } | null = null

  protected readonly bgStyle = computed<string | null>(() => {
    const background = this.background()
    return background ? `url("${background}")` : null
  })

  ngAfterViewInit(): void {
    // 建 doc 的公共流程收进 createDecoDoc；本页只为模板域自有 Embed 注入真实数据字典。
    const runtime = createDecoDoc({
      additionalSchemas: TEMPLATE_RENDER_SCHEMAS,     // bundled canonical 块 + Playground 自有装饰
      additionalEmbeds: TEMPLATE_RENDER_EMBEDS(),
      additionalBlockAdapters: TEMPLATE_BLOCK_ADAPTERS,
      additionalInlineEmbedAdapters: TEMPLATE_INLINE_EMBED_ADAPTERS,
      injector: this.injector,
      hostEl: this.host().nativeElement,
      currentUserId: TEMPLATE_CONSUMER_USER_ID,
      blockMutationPolicy: createTemplateUseMutationPolicy(),
    })
    this.doc = runtime.doc
    this.pagination = runtime.pagination
    void this.loadTemplate().catch(error => {
      if (!this.loadAbort.signal.aborted) {
        this.doc.messageService.warn('模板加载失败')
        console.error(error)
      }
    })
    if (this.paginationEnabled()) this.pagination.enable()
    this.decoGuard = guardDecoDeletion(this.doc, this.host().nativeElement)
    this.cdr.markForCheck()                             // OnPush：doc 就绪后挂出 toolbar
    this.ready.emit(this.doc)
  }
  ngOnDestroy(): void {
    this.loadAbort.abort()
    this.decoGuard?.unsubscribe()
    this.doc?.destroy()
  }

  // 先迁移旧快照，再把 draft meta 投影成真实文档 props，最后经 DocCRUD 写入。
  private async loadTemplate(): Promise<void> {
    const rawChildren = (this.snapshot()?.children ?? []) as IBlockSnapshot[]
    if (!rawChildren.length) return
    const user = await firstValueFrom(this.data.user.current())
    this.loadAbort.signal.throwIfAborted()
    const createdAt = new Date()
    const normalized = normalizeTemplateSnapshots(rawChildren)
    const children = materializeTemplateSnapshots(normalized, {
      createdAt,
      creator: {
        name: user.name,
        avatar: user.avatarUrl,
        description: user.deptName ?? user.orgName,
      },
    })
    const resolved = await materializeInlineWeatherSnapshots(children, {
      createdAt,
      weather: this.doc.injector.get(DOC_WEATHER_SERVICE_TOKEN),
      signal: this.loadAbort.signal,
    })
    this.loadAbort.signal.throwIfAborted()
    replaceRootChildren(this.doc, resolved)
  }

  // 点空白处 → 光标落到末段/补空段（逻辑收在 core/placement，两个 surface 共用）
  onContainerMousedown(evt: MouseEvent): void { handleContainerBlankMousedown(this.doc, evt) }
}
