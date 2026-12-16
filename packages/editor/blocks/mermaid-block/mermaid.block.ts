import { ChangeDetectionStrategy, ChangeDetectorRef, Component, inject, NgZone } from "@angular/core";
import { CsIconComponent, CsTooltipDirective } from '@cses/ui';
import {
  BaseBlockComponent, DOC_FILE_SERVICE_TOKEN,
  generateId,
  getPositionWithOffset,
} from "../../framework";
import { MermaidBlockModel } from "./index";
import mermaid from "mermaid";
import { Subject, takeUntil } from "rxjs";
import { MermaidTypeListComponent } from "./widgets/mermaid-type-list.component";
import { IMermaidType, MermaidViewMode } from "./types";
import { nextTick } from "../../global";
import { MermaidViewSwitchComponent } from "./widgets/mermaid-view-switch.component";
import { isFormatOnlyDelta } from "../code-block/color-merge";
import { BlockFullscreenController } from "../../framework/doc/view/block-fullscreen-controller";

import type {MermaidVisualSession} from './mermaid-visual-session';
import {type MermaidRenderTheme, renderMermaidWithTheme, resolveMermaidRenderTheme} from './mermaid-theme';
import {BLOCK_EXPANSION_HOST, type BlockExpansionController} from '../../framework/doc/view/block-expansion-host';
import type {TextEdit} from '@visimer/core';

@Component({
  selector: 'div.mermaid-block',
  template: `
    <div class="head" (mousedown)="onFocus($event)">
      <div class="btn">Mermaid</div>

      @if (!isReadonly) {
        <div class="template-btn btn" (click)="onShowList($event, 'prefix')" [hidden]="props.mode === 'graph'">类型
          <i class="bc_icon bc_xiajaintou" style="font-size: .8em"></i>
        </div>
        <div class="template-btn btn" (click)="onShowList($event, 'template')" [hidden]="props.mode === 'graph'">模板
          <i class="bc_icon bc_xiajaintou"></i>
        </div>
      }

      <div class="download-btn btn icon-btn"
           [hidden]="props.mode === 'text'"
           title="导出 SVG"
           (mousedown)="onDownloadSvg($event)">
        <i class="bc_icon bc_xiazai"></i>
      </div>

      <div class="control-btns" [hidden]="props.mode === 'text' ">
        <span class="btn icon-btn" (mousedown)="scaleGraph(-0.25)" title="缩小"><i class="bc_icon bc_suoxiao"></i></span>
        <span class="btn icon-btn" (mousedown)="scaleGraph(0.25)" title="放大"><i class="bc_icon bc_fangda"></i></span>
        <!--        <span class="text">缩放： {{ graphScale | scaleRatio }}</span>-->
      </div>

      <div class="switch-btn btn icon-btn" [hidden]="isReadonly" (mousedown)="onSwitchView($event)">
        <i class="bc_icon bc_qiehuan"></i>
      </div>

      <button class="fullscreen-btn btn icon-btn"
              type="button"
              contenteditable="false"
              [class.only-fullscreen]="isReadonly && props.mode === 'text'"
              [attr.aria-label]="expansionLabel"
              [csTooltip]="isFullscreen ? expansionLabel + ' · Esc' : expansionLabel"
              csTooltipPlacement="bottomRight"
              (mousedown)="$event.preventDefault(); $event.stopPropagation()"
              (click)="toggleFullscreen(); $event.stopPropagation()">
        <cs-icon [csType]="isFullscreen ? 'fullscreen-shrink' : 'fullscreen-expand'" aria-hidden="true"></cs-icon>
      </button>
    </div>

    <div class="content">
      <div class="text-container children-render-container" spellcheck="false">
      </div>

      <div class="graph-container" (mousedown)="onFocus($event)">
        @if (visualLoading || (visualSession && !visualReady && !visualRenderFailed)) { <div class="visual-status" role="status">正在加载图形编辑器…</div> }
        @if (visualError) { <button type="button" class="visual-status" (click)="startVisualEditor()">图形编辑器加载失败，点击重试</button> }
        @if ((visualRenderFailed && !visualReady) || (previewRenderFailed && !visualSession)) {
          <div class="mermaid-render-error" role="status" contenteditable="false">
            <i class="bc_icon bc_info-circle" aria-hidden="true"></i>
            <div>
              <strong>图表暂时无法显示</strong>
              <p>请检查 Mermaid 语法，修正后将自动更新。</p>
            </div>
          </div>
        }
        <div class="graph-con" [hidden]="visualReady" (mousedown)="onPreviewGraph($event)"></div>
        <div class="visual-con" [class.visual-pending]="!visualReady" [hidden]="!visualSession" contenteditable="false" data-bc-native-input
             (mousedown)="$event.stopPropagation()"></div>
      </div>

    </div>
  `,
  standalone: true,
  imports: [CsIconComponent, CsTooltipDirective],
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class MermaidBlockComponent extends BaseBlockComponent<MermaidBlockModel> {
  protected visualSession?: MermaidVisualSession
  protected visualRenderFailed = false
  protected visualReady = false
  protected visualLoading = false
  protected visualError = false
  protected previewRenderFailed = false
  private visualGeneration = 0
  private previewGeneration = 0
  private textObserverFrame: number | null = null
  private previewTimer: ReturnType<typeof setTimeout> | null = null
  private destroyed = false
  private readonly zone = inject(NgZone)
  private readonly expansionHost = inject(BLOCK_EXPANSION_HOST, {optional: true})
  private expansionController?: BlockExpansionController
  private releaseFullscreenViewLease: () => void = () => undefined
  private readonly cdr = inject(ChangeDetectorRef)

  protected graphScale = 1
  protected graphMaxWidth = 0

  protected graphContainer!: HTMLDivElement
  protected isIntersecting = false
  protected intersectionObserver = new IntersectionObserver(([entry]) => {
    this.isIntersecting = entry.isIntersecting
    if (this.isIntersecting) this.setView(this.props.mode)
  }, {
    threshold: [0, 1]
  })

  protected _viewMode: MermaidViewMode | null = null

  override ngAfterViewInit() {
    super.ngAfterViewInit();

    this.expansionController = this.expansionHost?.createController(this.hostElement, this.doc) ?? new BlockFullscreenController(
      this.hostElement,
      () => this.doc.scrollContainer,
      () => this.doc.viewScale?.value ?? 1,
      'block',
    )
    this.expansionController.state$
      .pipe(takeUntil(this.onDestroy$))
      .subscribe(isFullscreen => {
        this.releaseFullscreenViewLease()
        this.releaseFullscreenViewLease = isFullscreen
          ? this.doc.virtualization.acquireBlockViewLease([this.id])
          : () => undefined
        if (isFullscreen) void this.startVisualEditor()
        else this.stopVisualEditor()
        this.cdr.markForCheck()
      })

    this.graphContainer = this.hostElement.querySelector('.graph-con') as HTMLDivElement;

    this.setView(this.props.mode)

    this.onPropsChange.pipe(takeUntil(this.onDestroy$)).subscribe(map => {
      if (map.has('mode')) {
        this.setView(this.props.mode)
      }
    })

    this.doc.themeChange$?.pipe(takeUntil(this.onDestroy$)).subscribe(() => {
      this.onThemeChange()
    })

    this.textObserverFrame = requestAnimationFrame(() => {
      this.textObserverFrame = null
      if (this.destroyed) return
      const textarea = this.firstChildren as BlockCraft.IBlockComponents['mermaid-textarea']
      textarea.onTextChange.pipe(takeUntil(this.onDestroy$)).subscribe(e => {
        // 纯格式变更（如染色）不改变 mermaid 文本，图无需重渲，跳过预览调度
        if (isFormatOnlyDelta(e.op)) return
        if (this.visualSession) {
          const cancelled = this.zone.runOutsideAngular(() => this.visualSession?.sync())
          if (cancelled && !e.tr.local) this.doc.messageService.warn('图表已被其他协作者更新，未提交的标签输入已取消，请重新编辑')
        } else this._onPreviewObserver()
      })
    })

  }

  override ngOnDestroy() {
    this.destroyed = true
    if (this.textObserverFrame !== null) cancelAnimationFrame(this.textObserverFrame)
    if (this.previewTimer !== null) clearTimeout(this.previewTimer)
    this.textObserverFrame = null
    this.previewTimer = null
    this.stopVisualEditor()
    this.expansionController?.destroy()
    this.releaseFullscreenViewLease()
    this.releaseFullscreenViewLease = () => undefined
    this.intersectionObserver.disconnect()
    super.ngOnDestroy();
  }

  override applyReadonlyViewState(): void {
    super.applyReadonlyViewState()
    if (this.isReadonly) this.stopVisualEditor()
    else if (this.isFullscreen) void this.startVisualEditor()
  }

  protected async startVisualEditor(): Promise<void> {
    if (this.destroyed || !this.isFullscreen || this.isReadonly || this.visualSession || this.visualLoading) return
    const generation = ++this.visualGeneration
    this.visualLoading = true
    this.visualError = false
    this.cdr.markForCheck()
    try {
      const {MermaidVisualSession} = await import('./mermaid-visual-session')
      if (generation !== this.visualGeneration || this.destroyed || !this.isFullscreen || this.isReadonly) return
      const container = this.hostElement.querySelector<HTMLElement>('.visual-con')!
      this.visualSession = this.zone.runOutsideAngular(() => new MermaidVisualSession(container, {
        // 使用文档已有的 Mermaid 配置，避免第三方 initialize 改写全局配置。
        initialize: () => undefined,
        render: (id, code) => {
          const theme = this.resolveMermaidTheme()
          return renderMermaidWithTheme(id, code, theme).then(result => {
            if (generation === this.visualGeneration && !this.destroyed) {
              this._visualRenderedTheme = theme
            }
            return result
          })
        },
        parse: (code) => mermaid.parse(code),
      }, {
        read: () => this.getGraphDefinition(),
        write: (base, edits) => this.applyVisualEdits(base, edits),
        undo: () => { if (!this.isReadonly) this.doc.crud.undoManager.undo() },
        redo: () => { if (!this.isReadonly) this.doc.crud.undoManager.redo() },
        canUndo: () => this.doc.crud.undoManager.isCanUndo(),
        canRedo: () => this.doc.crud.undoManager.isCanRedo(),
      }, ok => {
        if (generation !== this.visualGeneration || this.destroyed) return
        this.visualRenderFailed = !ok
        if (ok) this.visualReady = true
        this.cdr.markForCheck()
      }))
    } catch (error) {
      if (generation === this.visualGeneration) this.visualError = true
      this.doc.logger?.warn('mermaidVisualEditorLoadError', error)
    } finally {
      if (generation === this.visualGeneration) {
        this.visualLoading = false
        this.cdr.markForCheck()
      }
    }
  }

  private applyVisualEdits(base: string, edits: readonly TextEdit[]): boolean {
    const textarea = this.firstChildren as BlockCraft.IBlockComponents['mermaid-textarea']
    if (this.destroyed || !this.visualSession || this.isReadonly || textarea.isReadonly || textarea.textContent() !== base) return false
    const sorted = [...edits].sort((a, b) => a.start - b.start)
    let end = 0
    for (const edit of sorted) {
      if (!Number.isInteger(edit.start) || !Number.isInteger(edit.end) || edit.start < end || edit.end < edit.start || edit.end > base.length) return false
      end = edit.end
    }
    const history = this.doc.crud.undoManager
    history.captureSelectionBeforeChange()
    history.stopCapturing()
    try {
      this.doc.crud.transact(() => {
        for (const edit of sorted.reverse()) textarea.replaceText(edit.start, edit.end - edit.start, edit.text)
      })
    } finally { history.stopCapturing() }
    return true
  }

  private stopVisualEditor(): void {
    ++this.visualGeneration
    this.visualLoading = false
    this.visualError = false
    const session = this.visualSession
    if (session && !this.destroyed && !this.isReadonly) session.flush()
    // 将最后一次成功渲染的原始 SVG 交给普通预览，再卸载交互 DOM。
    // 最新文本仍在渲染或语法暂时无效时，保留这个可见结果。
    const preview = session?.snapshot()
    const previewTheme = this._visualRenderedTheme
    this._visualRenderedTheme = null
    if (preview && !this.destroyed) this.commitPreview(preview.svg, preview.code, previewTheme)
    this.visualReady = false
    this.visualRenderFailed = false
    this.visualSession = undefined
    session?.destroy()
    if (!this.destroyed && this.graphContainer && this.props.mode !== 'text') void this.renderGraph(true)
    this.cdr.markForCheck()
  }

  protected get isFullscreen(): boolean {
    return this.expansionController?.isExpanded ?? false
  }

  protected get expansionLabel(): string {
    return this.isFullscreen
      ? (this.expansionHost?.collapseLabel ?? '退出全屏')
      : (this.expansionHost?.expandLabel ?? '全屏')
  }

  protected toggleFullscreen(): void {
    this.expansionController?.toggle()
  }

  override _init() {
    super._init()
    nextTick().then(() => {
      if (!this.destroyed) this.intersectionObserver.observe(this.hostElement)
    })
  }

  protected override beforeDetach() {
    if (this.expansionHost) this.expansionController?.set(false)
    this.intersectionObserver.unobserve(this.hostElement)
    this.isIntersecting = false
  }

  private _onPreviewObserver(): void {
    if (this.previewTimer !== null) clearTimeout(this.previewTimer)
    this.previewTimer = setTimeout(() => {
      this.previewTimer = null
      void this.renderGraph()
    }, 500)
  }

  private _renderedTextContent = ''
  private _renderedTheme: MermaidRenderTheme | null = null
  private _visualRenderedTheme: MermaidRenderTheme | null = null

  private resolveMermaidTheme(): MermaidRenderTheme {
    return resolveMermaidRenderTheme(this.doc?.theme, this.hostElement)
  }

  private onThemeChange(): void {
    if (this.destroyed) return
    const nextTheme = this.resolveMermaidTheme()
    if (this.visualSession) {
      this.zone.runOutsideAngular(() => this.visualSession?.refreshTheme())
      return
    }
    if (this.props.mode !== 'text' && this._renderedTheme !== nextTheme) {
      void this.renderGraph()
    }
  }

  protected onFocus($event: MouseEvent) {
    $event.stopPropagation()
    $event.preventDefault()
    this.doc.selection.selectBlock(this.id)
  }

  async renderGraph(force = false) {
    if (this.destroyed || this.visualSession || !this.graphContainer || this.props.mode === 'text') return
    if (!force && !this.isIntersecting) return
    const graphDefinition = this.getGraphDefinition()
    const generation = ++this.previewGeneration
    if (!graphDefinition.trim()) {
      this.graphContainer.replaceChildren()
      this._renderedTextContent = ''
      this._renderedTheme = null
      this.previewRenderFailed = false
      this.cdr.markForCheck()
      return
    }
    const renderTheme = this.resolveMermaidTheme()
    if (
      graphDefinition === this._renderedTextContent &&
      this._renderedTheme === renderTheme &&
      this.graphContainer.querySelector('svg')
    ) {
      this.previewRenderFailed = false
      this.cdr.markForCheck()
      return
    }
    try {
      // 不把可见预览容器交给 Mermaid：render 会先清空容器，失败时造成空白。
      const {svg} = await renderMermaidWithTheme('graph' + generateId(11), graphDefinition, renderTheme)
      if (this.destroyed || this.visualSession || generation !== this.previewGeneration ||
          graphDefinition !== this.getGraphDefinition() || renderTheme !== this.resolveMermaidTheme()) return
      this.commitPreview(svg, graphDefinition, renderTheme)
    } catch {
      if (this.destroyed || this.visualSession || generation !== this.previewGeneration ||
          graphDefinition !== this.getGraphDefinition()) return
      // 保留上一次成功的预览，同时让首次失败或无效源码有可见反馈。
      this.previewRenderFailed = true
      this.cdr.markForCheck()
    }
  }

  private commitPreview(svg: string, code: string, theme: MermaidRenderTheme | null): void {
    this.graphContainer.innerHTML = svg
    this._renderedTextContent = code
    this._renderedTheme = theme
    this.previewRenderFailed = false
    this.cdr.markForCheck()
    const element = this.graphContainer.querySelector('svg')
    const width = parseFloat(element?.style.maxWidth ?? '')
    this.graphMaxWidth = Number.isFinite(width) && width > 0 ? width : 0
    this.setGraphWidth(this.graphScale)
  }

  setView(view: MermaidViewMode) {
    this.hostElement.setAttribute('data-mode', this._viewMode = view)
    if (view !== 'text') void this.renderGraph()
    // 文本模式只隐藏预览，不销毁最后一次成功的 SVG，便于无空白交接。
  }

  onSwitchView($event: MouseEvent) {
    if (this.isReadonly) return
    $event.preventDefault()
    $event.stopPropagation()

    const close$ = new Subject()
    const btn = $event.currentTarget as HTMLElement
    btn.classList.add('active')
    const { componentRef } = this.doc.overlayService.createConnectedOverlay<MermaidViewSwitchComponent>({
      target: btn,
      component: MermaidViewSwitchComponent,
      backdrop: true,
      clampTo: this.isFullscreen ? this.hostElement : undefined,
      positions: [getPositionWithOffset('top-right', 0, 6), getPositionWithOffset('bottom-right', 0, 6)]
    }, close$, () => {
      btn.classList.remove('active')
    })
    componentRef.setInput('viewMode', this.props.mode)

    componentRef.instance.itemClicked.pipe(takeUntil(close$)).subscribe(v => {
      close$.next(true)
      if (this.isReadonly) return
      this.updateProps({
        mode: v
      })
    })

  }

  onShowList($event: MouseEvent, prefix: string) {
    if (this.isReadonly) return
    $event.preventDefault()
    $event.stopPropagation()

    const close$ = new Subject()
    const btn = $event.currentTarget as HTMLElement
    btn.classList.add('active')
    const { componentRef } = this.doc.overlayService.createConnectedOverlay<MermaidTypeListComponent>({
      target: btn,
      component: MermaidTypeListComponent,
      backdrop: true,
      clampTo: this.isFullscreen ? this.hostElement : undefined,
      positions: [getPositionWithOffset('top-center', 0, 6), getPositionWithOffset('bottom-center', 0, 6)]
    }, close$, () => {
      btn.classList.remove('active')
    })

    componentRef.instance.itemClicked.pipe(takeUntil(close$)).subscribe(v => {
      close$.next(true)
      if (this.isReadonly) return
      switch (prefix) {
        case 'prefix':
          this.addTypePrefix(v.prefix);
          break;
        case 'template':
          this.useTemplate(v);
          break;
      }
    })
  }

  onDownloadSvg($event: MouseEvent) {
    $event.preventDefault()
    $event.stopPropagation()
    if (this.props.mode === 'text') {
      return
    }
    void this.exportSvg()
  }

  addTypePrefix(prefix: string) {
    (this.firstChildren as BlockCraft.IBlockComponents['mermaid-textarea']).insertText(0, prefix)
  }

  useTemplate(item: IMermaidType) {
    const textarea = this.firstChildren as BlockCraft.IBlockComponents['mermaid-textarea']
    textarea.textLength && textarea.deleteText(0, textarea.textLength)
    textarea.insertText(0, item.prefix + item.template)
  }

  scaleGraph(number: number) {
    if (this.visualSession) {
      this.visualSession.zoomBy(number > 0 ? 1.25 : 0.8)
      return
    }
    let ratio = this.graphScale + number
    if (number < 0) {
      ratio = Math.max(0.5, ratio)
    } else {
      ratio = Math.min(8, ratio)
    }
    if (ratio === this.graphScale) return
    this.graphScale = ratio
    this.graphContainer.style.width = ratio * 100 + '%'
    this.setGraphWidth(ratio)
  }

  private setGraphWidth(ratio: number) {
    const svg = this.graphContainer.firstElementChild! as SVGElement
    if (!svg) return;
    if (this.graphMaxWidth > 0) svg.style.maxWidth = this.graphMaxWidth * ratio + 'px'
  }

  private createPreviewSvg(svg: SVGElement) {
    const previewSvg = svg.cloneNode(true) as SVGElement
    if (!(previewSvg instanceof SVGSVGElement)) return previewSvg

    // Mermaid 默认会输出 width="100%" + max-width，脱离原容器后会导致固有尺寸异常
    previewSvg.style.removeProperty('max-width')
    previewSvg.style.removeProperty('width')
    previewSvg.style.removeProperty('height')

    let width = 0
    let height = 0
    const viewBoxAttr = previewSvg.getAttribute('viewBox')
    if (viewBoxAttr) {
      const viewBox = viewBoxAttr.split(/[\s,]+/).map(v => Number(v.trim()))
      if (viewBox.length === 4 && viewBox.every(Number.isFinite) && viewBox[2] > 0 && viewBox[3] > 0) {
        width = viewBox[2]
        height = viewBox[3]
      }
    }

    if (!width || !height) {
      const rect = svg.getBoundingClientRect()
      if (rect.width > 0 && rect.height > 0) {
        width = rect.width
        height = rect.height
      }
    }

    if (width > 0 && height > 0) {
      previewSvg.setAttribute('width', `${width}`)
      previewSvg.setAttribute('height', `${height}`)
    }

    return previewSvg
  }

  private async exportSvg() {
    const source = this.getGraphDefinition()
    if (!source.trim()) {
      this.doc.messageService.warn('Mermaid 内容为空，无法导出')
      return
    }

    const svg = await this.createExportSvg(source)
    if (!svg) return

    const svgBlob = new Blob([this.serializeSvg(svg)], { type: 'image/svg+xml;charset=utf-8' })

    // 通过宿主注入的 DocFileService 下载，而不是直接走浏览器 <a download>。
    // 浏览器环境下基类实现回退到锚点下载；在 Tauri/WKWebView 等宿主中，
    // 宿主可重写 downloadAttachment 走原生保存对话框（锚点下载在 WKWebView 中会被静默忽略）。
    const blobUrl = URL.createObjectURL(svgBlob)
    try {
      await this.doc.injector
        .get(DOC_FILE_SERVICE_TOKEN)
        .downloadAttachment({ url: blobUrl, name: this.getExportFileName() })
    } finally {
      URL.revokeObjectURL(blobUrl)
    }
  }

  private async createExportSvg(graphDefinition: string) {
    const renderTheme = this.resolveMermaidTheme()
    const renderedSvg = this.graphContainer.firstElementChild
    if (
      renderedSvg instanceof SVGElement &&
      graphDefinition === this._renderedTextContent &&
      this._renderedTheme === renderTheme
    ) {
      return this.createPreviewSvg(renderedSvg)
    }

    try {
      const container = document.createElement('div')
      const { svg } = await renderMermaidWithTheme('graph' + generateId(11), graphDefinition, renderTheme, container)
      const parsedSvg = this.parseSvgMarkup(svg)
      if (!parsedSvg) {
        throw new Error('invalid svg')
      }
      return this.createPreviewSvg(parsedSvg)
    } catch {
      this.doc.messageService.warn('Mermaid 语法有误，无法导出图表')
      return null
    }
  }

  private getGraphDefinition() {
    const textarea = this.firstChildren as BlockCraft.IBlockComponents['mermaid-textarea']
    return textarea.textLength ? textarea.textContent() : ''
  }

  private parseSvgMarkup(svgMarkup: string) {
    const doc = new DOMParser().parseFromString(svgMarkup, 'image/svg+xml')
    return doc.querySelector('svg')
  }

  private serializeSvg(svg: SVGElement) {
    return new XMLSerializer().serializeToString(svg)
  }

  private getExportFileName() {
    return `mermaid-${this.id}.svg`
  }

  async onPreviewGraph(evt: MouseEvent) {
    if (this.isFullscreen) return
    const sel = this.doc.selection.value
    if (
      !sel ||
      !sel.isInSameBlock ||
      sel.start.blockId !== this.id ||
      sel.anchor.type !== 'selected' ||
      sel.head.type !== 'selected'
    ) return
    evt.stopPropagation()
    evt.preventDefault()
    const svg = this.graphContainer.firstElementChild
    if (!svg || !(svg instanceof SVGElement)) return
    //svg转img
    const svgString = new XMLSerializer().serializeToString(this.createPreviewSvg(svg));
    const svgBlob = new Blob([svgString], { type: 'image/svg+xml;charset=utf-8' });
    const url = URL.createObjectURL(svgBlob);
    const img = new Image()
    img.onload = () => {
      this.doc.injector.get(DOC_FILE_SERVICE_TOKEN).previewImg({
        el: img,
        title: 'mermaid',
        className: 'blockcraft-mermaid-preview-graph',
        hidden: () => {
          url && URL.revokeObjectURL(url)
        }
      })
      img.dispatchEvent(new MouseEvent('click', { bubbles: false, cancelable: true, view: window }))
    }
    img.onerror = () => {
      url && URL.revokeObjectURL(url)
    }
    img.src = url
  }
}
