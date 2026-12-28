import { ChangeDetectionStrategy, Component, effect, inject, input, signal, untracked } from '@angular/core'
import {
  BlockCraftDoc,
  DOC_FILE_SERVICE_TOKEN,
  EDITOR_ADAPTER_REGISTRY_TOKEN,
  MARKDOWN_ADAPTER_PROFILE_CONFIG,
  MarkdownAdapter,
  type BlockSnapshot,
  type IBlockSnapshot,
  type MarkdownAdapterProfile,
} from '@ccc/blockcraft'
import { Subscription } from 'rxjs'
import { EditorViewState } from './editor-view-state'

/** JSON.stringify replacer：把过长字符串（data URL 等）截断，避免快照面板被 base64 撑爆。 */
const truncate = (_k: string, v: unknown): unknown =>
  typeof v === 'string' && v.length > 120 ? `${v.slice(0, 80)}…(${v.length} chars)` : v

/** Adapter 往返会重建 id/meta；调试时比较真正由格式契约承载的内容结构。 */
const normalizeAdapterSnapshot = (snapshot: BlockSnapshot): unknown => {
  const normalizedChildren = Array.isArray(snapshot.children)
    ? snapshot.children.map(child => (
      child && typeof child === 'object' && 'flavour' in child
        ? normalizeAdapterSnapshot(child as BlockSnapshot)
        : child
    ))
    : snapshot.children
  if (snapshot.flavour === 'root') return {children: normalizedChildren}
  return {
    flavour: snapshot.flavour,
    nodeType: snapshot.nodeType,
    props: snapshot.props,
    children: normalizedChildren,
  }
}

/**
 * 调试面板三个区块的显隐开关（侧栏标题行的三个 checkbox，勾选=显示）。
 * set = 「设置」卡（编辑器宽度 + 文档与编辑操作，合成一张卡）；data = 实时数据 snapshot；selection = 实时选区。
 * 状态由 aside 持有（checkbox 长在它的标题行里），本组件只按值渲染。
 */
export interface DebugSections {
  set: boolean
  data: boolean
  selection: boolean
  adapter: boolean
}

/**
 * 左侧调试面板：实时展示文档数据（snapshot，铺满 + 字号可调）+ 可折叠的实时 Selection +
 * 「文档与编辑」调试操作（初始化/只读/追加段落），对齐 blockcraft 主页。设计页与使用页共用。
 */
@Component({
  selector: 'template-debug-panel',
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="dbg">
      @if (visible().set) {
        <!-- 「设置」卡：编辑器宽度 + 文档与编辑操作合成一张（对应标题行 set 开关） -->
        <section class="dbg-card">
          <div class="dbg-card__head">
            <span class="dbg-card__title">设置 · 编辑器宽度</span>
            <span class="dbg-pill dbg-pill--on">{{ view.widthPct() }}%</span>
          </div>
          <input class="dbg-range" type="range" min="5" max="100" step="1"
                 [value]="view.widthPct()" (input)="onWidthInput($event)" />
          <div class="dbg-actions">
            <button type="button" class="dbg-btn dbg-btn--primary" (click)="doInit()">初始化</button>
            <button type="button" class="dbg-btn" (click)="doReadonly()">{{ readonly() ? '取消只读' : '只读' }}</button>
            <button type="button" class="dbg-btn" (click)="doAddParagraph()">追加段落</button>
            <button type="button" class="dbg-btn" (click)="doLog()">打印到控制台</button>
          </div>
        </section>
      }

      @if (visible().data) {
        <section class="dbg-card dbg-card--grow">
          <div class="dbg-card__head">
            <span class="dbg-card__title">实时数据 · snapshot</span>
            <span class="dbg-head__right">
              <span class="dbg-pill">{{ blockCount() }} blocks</span>
              <span class="dbg-font">
                <button type="button" class="dbg-iconbtn" title="缩小字号" (click)="fontDelta(-1)">−</button>
                <button type="button" class="dbg-iconbtn" title="放大字号" (click)="fontDelta(1)">＋</button>
              </span>
            </span>
          </div>
          <pre class="dbg-pre" [style.font-size.px]="fontSize()">{{ snapshotJson() }}</pre>
        </section>
      }

      @if (visible().selection) {
        <section class="dbg-card dbg-card--sel" [class.is-open]="selOpen()">
          <button type="button" class="dbg-card__toggle" (click)="selOpen.set(!selOpen())">
            <span class="dbg-card__title">实时 Selection</span>
            <span class="dbg-pill" [class.dbg-pill--on]="hasSelection()">{{ hasSelection() ? '已同步' : '无选区' }}</span>
            <span class="dbg-caret" [class.is-open]="selOpen()">▾</span>
          </button>
          @if (selOpen()) {
            <pre class="dbg-pre dbg-pre--sm">{{ selectionJson() || '当前没有可展示的选区数据' }}</pre>
          }
        </section>
      }

      @if (visible().adapter) {
        <section class="dbg-card dbg-card--adapter">
          <div class="dbg-card__head">
            <span class="dbg-card__title">Adapter Lab · Markdown</span>
            <select class="dbg-select" [value]="adapterProfile()" (change)="onAdapterProfileChange($event)">
              <option value="portable">portable</option>
              <option value="hybrid">hybrid（默认）</option>
              <option value="blockcraft">blockcraft</option>
            </select>
          </div>
          <div class="dbg-actions">
            <button type="button" class="dbg-btn dbg-btn--primary" [disabled]="adapterBusy()" (click)="exportMarkdown()">导出当前文档</button>
            <button type="button" class="dbg-btn" [disabled]="adapterBusy()" (click)="parseMarkdown()">解析源码</button>
            <button type="button" class="dbg-btn" [disabled]="adapterBusy()" (click)="roundTripMarkdown()">往返校验</button>
          </div>
          <textarea class="dbg-source" spellcheck="false" aria-label="Markdown source"
                    [value]="adapterSource()" (input)="adapterSource.set($any($event.target).value)"></textarea>
          @if (adapterStatus()) {
            <div class="dbg-adapter-status" [class.is-error]="adapterError()">{{ adapterStatus() }}</div>
          }
          @if (adapterResult()) {
            <pre class="dbg-pre dbg-pre--adapter">{{ adapterResult() }}</pre>
          }
        </section>
      }
    </div>
  `,
  styles: [`
    :host{ display:block; height:100%; min-height:0 }
    .dbg{ box-sizing:border-box; height:100%; display:flex; flex-direction:column; gap:12px; padding:12px; background:var(--sp-paper); color:var(--sp-ink); overflow:auto }
    .dbg-card{ display:flex; flex-direction:column; gap:10px; padding:12px; border:1px solid var(--sp-rule); border-top:2px solid var(--sp-rule-strong); border-radius:0; background:var(--sp-paper-elevated) }
    .dbg-card--grow{ flex:1 1 auto; min-height:120px }
    .dbg-card--sel{ flex:none }
    .dbg-card--adapter{ flex:none; min-height:0 }
    .dbg-card__head{ display:flex; align-items:center; justify-content:space-between; gap:8px }
    .dbg-head__right{ display:flex; align-items:center; gap:8px }
    .dbg-card__title{ margin:0; font-size:12px; font-weight:700; color:var(--sp-ink) }
    .dbg-card__toggle{ display:flex; align-items:center; gap:8px; width:100%; padding:0; border:0; background:transparent; color:var(--sp-ink); cursor:pointer; text-align:left }
    .dbg-caret{ margin-left:auto; color:var(--sp-ink-3); font-size:11px; transition:transform .15s }
    .dbg-caret.is-open{ transform:rotate(180deg) }
    .dbg-pill{ font-family:var(--sp-font-mono); font-size:10px; color:var(--sp-ink-2); padding:2px 7px; border-radius:0; border:1px solid var(--sp-rule); background:var(--sp-paper); font-variant-numeric:tabular-nums }
    .dbg-pill--on{ color:var(--sp-cobalt); border-color:var(--sp-cobalt); background:var(--sp-cobalt-wash) }
    .dbg-actions{ display:flex; flex-wrap:wrap; gap:6px }
    .dbg-btn{ flex:none; height:28px; padding:0 10px; border:1px solid var(--sp-rule); border-radius:0; background:var(--sp-paper); color:var(--sp-ink); font:inherit; font-size:11.5px; font-weight:600; cursor:pointer; transition:border-color 120ms ease, color 120ms ease, background-color 120ms ease }
    .dbg-btn:hover:not(:disabled){ border-color:var(--sp-ink); background:var(--sp-paper-elevated) }
    .dbg-btn--primary{ background:var(--sp-cobalt-fill); border-color:var(--sp-cobalt-fill); color:#fff }
    .dbg-btn--primary:hover:not(:disabled){ background:var(--sp-cobalt-hover); border-color:var(--sp-cobalt-hover); color:#fff }
    .dbg-btn:disabled{ cursor:wait; opacity:.5 }
    .dbg-font{ display:inline-flex; gap:4px }
    .dbg-iconbtn{ width:22px; height:22px; display:inline-flex; align-items:center; justify-content:center; border:1px solid var(--sp-rule); border-radius:0; background:var(--sp-paper); color:var(--sp-ink-2); font-size:13px; line-height:1; cursor:pointer }
    .dbg-iconbtn:hover{ border-color:var(--sp-ink); color:var(--sp-ink) }
    .dbg-pre{ margin:0; flex:1 1 auto; min-height:0; overflow:auto; padding:10px 12px; border:1px solid var(--sp-code-border); border-radius:0; background:var(--sp-code-bg); color:var(--sp-code-text); line-height:1.55; white-space:pre-wrap; word-break:break-all; font-family:var(--sp-font-mono) }
    .dbg-pre--sm{ flex:none; max-height:200px; background:var(--sp-paper); border-color:var(--sp-rule); color:var(--sp-ink-2); font-size:11px }
    .dbg-pre--adapter{ flex:none; max-height:180px; font-size:10.5px }
    .dbg-range{ width:100%; margin:0; accent-color:var(--sp-cobalt); cursor:pointer }
    .dbg-select{ height:26px; padding:0 7px; border:1px solid var(--sp-rule); border-radius:0; background:var(--sp-paper); color:var(--sp-ink); font-family:var(--sp-font-mono); font-size:11px }
    .dbg-source{ box-sizing:border-box; width:100%; min-height:100px; max-height:220px; resize:vertical; padding:9px; border:1px solid var(--sp-rule); border-radius:0; background:var(--sp-paper); color:var(--sp-ink); line-height:1.5; font:11px var(--sp-font-mono) }
    .dbg-source:focus{ outline:none; border-color:var(--sp-cobalt) }
    .dbg-adapter-status{ padding:6px 8px; border:1px solid var(--sp-rule); border-radius:0; background:var(--sp-success-bg); color:var(--sp-success); font-size:11px }
    .dbg-adapter-status.is-error{ background:var(--sp-danger-bg); border-color:var(--sp-danger); color:var(--sp-danger) }
  `],
})
export class TemplateDebugPanelComponent {
  readonly doc = input.required<BlockCraftDoc>()
  /** 区块显隐（aside 标题行的 checkbox 状态透传；默认全显，保持无开关时的旧观感）。 */
  readonly visible = input<DebugSections>({ set: true, data: true, selection: true, adapter: true })
  protected readonly snapshotJson = signal('')
  protected readonly selectionJson = signal('')
  protected readonly blockCount = signal(0)
  protected readonly hasSelection = signal(false)
  protected readonly readonly = signal(false)
  protected readonly fontSize = signal(11)              // snapshot 字号，- / + 调节
  protected readonly selOpen = signal(false)            // 实时 Selection 默认折叠，给 snapshot 让位
  protected readonly adapterProfile = signal<MarkdownAdapterProfile>('hybrid')
  protected readonly adapterSource = signal('')
  protected readonly adapterResult = signal('')
  protected readonly adapterStatus = signal('')
  protected readonly adapterError = signal(false)
  protected readonly adapterBusy = signal(false)
  /** 编辑器列宽（5–100%）共享状态：滑块写它，surface 读它缩放 .editor-container（同页 provide，见 template-page）。 */
  protected readonly view = inject(EditorViewState)

  private snapHandle: ReturnType<typeof setTimeout> | null = null

  constructor() {
    effect(onCleanup => {
      const doc = this.doc()
      const sub = new Subscription()
      const onYUpdate = (): void => this.scheduleSnapshot(doc)
      untracked(() => {
        this.readonly.set(doc.isReadonly)
        this.refreshSnapshot(doc)
      })
      sub.add(doc.selection.changeObserve().subscribe(sel => {
        this.hasSelection.set(!!sel)
        this.selectionJson.set(sel ? JSON.stringify(sel.toJSON(), null, 2) : '')
      }))
      sub.add(doc.subscribeReadonlyChange(ro => {
        this.readonly.set(ro)
      }))
      doc.yDoc.on('afterAllTransactions', onYUpdate)
      onCleanup(() => {
        sub.unsubscribe()
        doc.yDoc.off('afterAllTransactions', onYUpdate)
        if (this.snapHandle) {
          clearTimeout(this.snapHandle)
          this.snapHandle = null
        }
      })
    })
  }

  fontDelta(d: number): void { this.fontSize.update(v => Math.min(22, Math.max(8, v + d))) }

  /** 宽度滑块 → 共享状态（5–100%），surface 即时缩放编辑器列宽，用于现场验证百分比自适应。 */
  onWidthInput(e: Event): void { this.view.widthPct.set(Number((e.target as HTMLInputElement).value)) }

  // ── 文档与编辑（对齐主页 runAction，去掉「主题」） ──
  /** 初始化：清空内容、回到单个空段落（doc 已 init，故做内容 reset 而非 initBySnapshot）。 */
  doInit(): void {
    const doc = this.doc()
    const count = doc.root.childrenLength
    if (count > 0) doc.crud.deleteBlocks(doc.rootId, 0, count, true)
    doc.crud.insertBlocks(doc.rootId, 0, [doc.schemas.createSnapshot('paragraph', [''])])
  }
  doReadonly(): void {
    const doc = this.doc()
    doc.toggleReadonly(!doc.isReadonly)
  }
  doAddParagraph(): void {
    const doc = this.doc()
    const idx = doc.root.childrenLength
    doc.crud.insertBlocks(doc.rootId, idx, [doc.schemas.createSnapshot('paragraph', [`追加段落 #${idx + 1}`])])
  }
  /** 打印当前快照 + 选区到控制台（对象形式，可在 DevTools 展开查看完整 props/children）。 */
  doLog(): void {
    const doc = this.doc()
    const sel = doc.selection.value
    console.log('[template] snapshot', doc.exportSnapshot())
    console.log('[template] selection', sel ? sel.toJSON() : null)
  }

  onAdapterProfileChange(event: Event): void {
    this.adapterProfile.set((event.target as HTMLSelectElement).value as MarkdownAdapterProfile)
    this.adapterStatus.set('')
    this.adapterResult.set('')
  }

  async exportMarkdown(): Promise<void> {
    await this.runAdapterAction(async adapter => {
      const markdown = await adapter.toMarkdown(this.currentSnapshot())
      this.adapterSource.set(markdown)
      this.adapterResult.set('')
      this.adapterStatus.set(`已用 ${this.adapterProfile()} profile 导出当前文档。`)
    })
  }

  async parseMarkdown(): Promise<void> {
    await this.runAdapterAction(async adapter => {
      const snapshot = this.requireAdapterSnapshot(
        await adapter.toBlockSnapshot(this.adapterSource()),
      )
      this.adapterResult.set(JSON.stringify(snapshot, truncate, 2))
      this.adapterStatus.set('解析成功；结果仅预览，不会覆盖当前文档。')
    })
  }

  async roundTripMarkdown(): Promise<void> {
    await this.runAdapterAction(async adapter => {
      const original = this.currentSnapshot()
      const markdown = await adapter.toMarkdown(original)
      const restored = this.requireAdapterSnapshot(
        await adapter.toBlockSnapshot(markdown),
      )
      const expected = JSON.stringify(normalizeAdapterSnapshot(original))
      const actual = JSON.stringify(normalizeAdapterSnapshot(restored))
      const exactRoundTrip = expected === actual
      this.adapterSource.set(markdown)
      this.adapterResult.set(JSON.stringify(restored, truncate, 2))
      this.adapterError.set(false)
      this.adapterStatus.set(exactRoundTrip
        ? '往返通过：内容结构一致（忽略运行时 id/meta）。'
        : '往返存在信息降级：Markdown 优先保留跨工具可读语义；完整保真请使用 Snapshot/.bcdoc。')
    })
  }

  private createMarkdownAdapter(): MarkdownAdapter {
    const doc = this.doc()
    const fileService = doc.injector.get(DOC_FILE_SERVICE_TOKEN)
    const registry = doc.injector.get(EDITOR_ADAPTER_REGISTRY_TOKEN)
    return new MarkdownAdapter(
      fileService,
      new Map([[MARKDOWN_ADAPTER_PROFILE_CONFIG, this.adapterProfile()]]),
      registry,
    )
  }

  private currentSnapshot(): IBlockSnapshot {
    const snapshot = this.doc().exportSnapshot()
    if (!snapshot) throw new Error('文档尚未初始化，无法执行 Adapter。')
    return snapshot
  }

  private requireAdapterSnapshot(
    snapshot: BlockSnapshot | undefined,
  ): BlockSnapshot {
    if (!snapshot) throw new Error('Adapter 没有产生可用的 Snapshot。')
    return snapshot
  }

  private async runAdapterAction(
    action: (adapter: MarkdownAdapter) => Promise<void>,
  ): Promise<void> {
    this.adapterBusy.set(true)
    this.adapterError.set(false)
    try {
      await action(this.createMarkdownAdapter())
    } catch (error) {
      this.adapterError.set(true)
      this.adapterStatus.set(error instanceof Error ? error.message : String(error))
    } finally {
      this.adapterBusy.set(false)
    }
  }

  private scheduleSnapshot(doc: BlockCraftDoc): void {
    if (this.snapHandle) return
    this.snapHandle = setTimeout(() => {
      this.snapHandle = null
      this.refreshSnapshot(doc)
    }, 150)
  }

  private refreshSnapshot(doc: BlockCraftDoc): void {
    const snap = doc.exportSnapshot()
    this.blockCount.set(snap?.children?.length ?? 0)
    this.snapshotJson.set(snap ? JSON.stringify(snap, truncate, 2) : '')
  }
}
