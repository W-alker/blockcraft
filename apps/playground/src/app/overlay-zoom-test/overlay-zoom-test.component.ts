import {
  AfterViewInit,
  ChangeDetectionStrategy,
  ChangeDetectorRef,
  Component,
  NgZone,
  OnDestroy,
  ViewChild,
  inject,
} from '@angular/core';
import {EditorComponent, IBlockSnapshot, ISelectionJSON} from '@ccc/blockcraft';
import {BlockCraftAwareness} from '@ccc/blockcraft/editor/awa';
import {
  getEffectiveCssZoom,
  getElementVisualRect,
  getZoomRectCapabilities,
  type ZoomRectCapabilities,
} from '@ccc/blockcraft/framework/utils/visual-rect';
import {Subscription, auditTime, fromEvent, merge} from 'rxjs';

type AwarenessChangePayload = {added: number[]; updated: number[]; removed: number[]};
type AwarenessHandler = (changes: AwarenessChangePayload, origin: unknown) => void;

/** 无需 WebSocket 的本地模拟 Awareness，用于在实机测试页中驱动真实 BlockCraftAwareness。 */
class LocalMockAwareness {
  private readonly states = new Map<number, Record<string, unknown>>();
  private readonly listeners = new Set<AwarenessHandler>();

  getStates() {
    return this.states;
  }

  setLocalStateField(field: string, value: unknown) {
    const local = this.states.get(1) ?? {};
    local[field] = value;
    this.states.set(1, local);
  }

  on(event: string, handler: AwarenessHandler) {
    if (event === 'change') this.listeners.add(handler);
  }

  off(event: string, handler: AwarenessHandler) {
    if (event === 'change') this.listeners.delete(handler);
  }

  upsertRemote(clientId: number, state: Record<string, unknown>) {
    const existed = this.states.has(clientId);
    this.states.set(clientId, state);
    this.emit(
      existed
        ? {added: [], updated: [clientId], removed: []}
        : {added: [clientId], updated: [], removed: []},
      'remote',
    );
  }

  removeRemote(clientId: number) {
    if (!this.states.delete(clientId)) return;
    this.emit({added: [], updated: [], removed: [clientId]}, 'remote');
  }

  private emit(changes: AwarenessChangePayload, origin: unknown) {
    for (const handler of this.listeners) {
      handler(changes, origin);
    }
  }
}

@Component({
  selector: 'bc-overlay-zoom-test',
  standalone: true,
  imports: [EditorComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './overlay-zoom-test.component.html',
  styleUrl: './overlay-zoom-test.component.scss',
})
export class OverlayZoomTestComponent implements AfterViewInit, OnDestroy {
  @ViewChild(EditorComponent) editor!: EditorComponent;
  private readonly zone = inject(NgZone);
  private readonly cdr = inject(ChangeDetectorRef);
  private readonly subscriptions = new Subscription();

  readonly zoomPresets = [0.5, 0.75, 1, 1.25, 1.5, 1.75, 2];

  ready = false;
  error = '';
  scale = 1;
  geometryScale = 1;
  effectiveZoom = 1;
  remoteCursorsEnabled = true;
  cursorSlotIndex = 0;
  showHostPanel = false;
  hostPanelZ = 20;
  caps: ZoomRectCapabilities | null = null;
  userAgent = typeof navigator !== 'undefined' ? navigator.userAgent : '';

  rawAnchorSummary = '—';
  visualAnchorSummary = '—';
  labelDeltaSummary = '—';
  labelZSummary = '—';
  activeOverlaySummary = '未打开 CDK 浮层';

  private surface?: HTMLElement;
  private awareness?: BlockCraftAwareness;
  private readonly mockAwareness = new LocalMockAwareness();
  private paragraphIds: string[] = [];
  private activeCursorBlocks: [string, string] | null = null;

  private get doc() {
    return this.editor.doc;
  }

  private get viewport(): HTMLElement {
    return this.editor.container.nativeElement;
  }

  ngAfterViewInit(): void {
    queueMicrotask(() => {
      if (this.subscriptions.closed) return;
      this.zone.runOutsideAngular(() => {
        try {
          const snapshot = this.createFixture();
          this.surface = document.createElement('div');
          this.surface.className = 'overlay-zoom-surface';
          this.viewport.append(this.surface);
          this.doc.config.scrollContainer = this.viewport;
          this.doc.initBySnapshot(snapshot, this.surface);

          const detachScale = this.doc.viewScale.attach(this.surface, {wheel: true});
          this.doc.onDestroy(detachScale);

          this.awareness = new BlockCraftAwareness(this.doc, this.mockAwareness as any);
          this.awareness.setLocalUser({id: 'local-tester', name: '本地测试'});
          this.applyRemoteCursors();

          this.subscriptions.add(
            merge(
              fromEvent(this.viewport, 'scroll', {passive: true}),
              fromEvent(window, 'resize', {passive: true}),
              this.doc.viewScale.change$,
            )
              .pipe(auditTime(80))
              .subscribe(() => this.refreshDiagnostics()),
          );

          this.ready = true;
          this.refreshDiagnostics();
        } catch (err) {
          this.zone.run(() => {
            this.error = err instanceof Error ? err.message : String(err);
            this.cdr.markForCheck();
          });
        }
      });
    });
  }

  ngOnDestroy(): void {
    this.subscriptions.unsubscribe();
    this.awareness?.destroy();
  }

  setScale(next: number): void {
    if (!this.ready) return;
    this.doc.viewScale.setScale(next);
    this.scheduleDiagnostics();
  }

  onScaleSlider(event: Event): void {
    const value = Number((event.target as HTMLInputElement).value);
    if (Number.isFinite(value)) {
      this.setScale(value);
    }
  }

  toggleRemoteCursors(): void {
    this.remoteCursorsEnabled = !this.remoteCursorsEnabled;
    if (this.remoteCursorsEnabled) {
      this.applyRemoteCursors();
    } else {
      this.activeCursorBlocks = null;
      this.mockAwareness.removeRemote(101);
      this.mockAwareness.removeRemote(102);
    }
    this.scheduleDiagnostics();
  }

  cycleRemoteCursors(): void {
    this.cursorSlotIndex = (this.cursorSlotIndex + 1) % 3;
    if (!this.remoteCursorsEnabled) {
      this.remoteCursorsEnabled = true;
    }
    this.applyRemoteCursors();
    this.scheduleDiagnostics();
  }

  private scheduleDiagnostics(): void {
    requestAnimationFrame(() => requestAnimationFrame(() => this.refreshDiagnostics()));
  }

  toggleHostPanel(): void {
    this.showHostPanel = !this.showHostPanel;
    this.cdr.markForCheck();
  }

  setHostPanelZ(z: number): void {
    this.hostPanelZ = z;
    this.showHostPanel = true;
    this.cdr.markForCheck();
  }

  selectSampleText(): void {
    if (!this.ready || !this.paragraphIds.length) return;
    const id = this.paragraphIds[Math.min(this.cursorSlotIndex, this.paragraphIds.length - 1)];
    try {
      this.doc.selection.setSelection({
        type: 'text',
        blockId: id,
        index: 4,
        length: 14,
      });
      this.doc.selection.scrollSelectionIntoView();
      setTimeout(() => this.refreshDiagnostics(), 450);
    } catch {
      // Ignore if paragraph text was edited shorter.
    }
  }

  refreshDiagnostics(): void {
    if (!this.ready || this.subscriptions.closed) return;
    const doc = this.viewport.ownerDocument;
    const caps = getZoomRectCapabilities(doc);
    const scale = this.doc.viewScale.value;
    const geometryScale = this.doc.viewScale.geometryScale;
    const effectiveZoom = this.surface ? getEffectiveCssZoom(this.surface) : 1;

    const refId = this.paragraphIds[Math.min(this.cursorSlotIndex, this.paragraphIds.length - 1)];
    const refEl = refId ? doc.querySelector<HTMLElement>(`[data-block-id="${refId}"]`) : null;
    let rawAnchorSummary = '—';
    let visualAnchorSummary = '—';
    if (refEl) {
      const raw = refEl.getBoundingClientRect();
      const vis = getElementVisualRect(refEl);
      rawAnchorSummary = `(${Math.round(raw.left)}, ${Math.round(raw.top)}) ${Math.round(raw.width)}×${Math.round(raw.height)}`;
      visualAnchorSummary = `(${Math.round(vis.left)}, ${Math.round(vis.top)}) ${Math.round(vis.width)}×${Math.round(vis.height)}`;
    }

    const labelLayer = doc.querySelector<HTMLElement>('[data-blockcraft-cursor-label-layer="true"]');
    const tags = labelLayer
      ? Array.from(labelLayer.querySelectorAll<HTMLElement>('.blockcraft-cursor-tag'))
      : [];
    const primaryTag =
      tags.find(tag => tag.textContent?.includes('张三')) ?? tags[0] ?? null;
    const primaryBlockId = this.activeCursorBlocks?.[0] ?? null;
    const primaryCursorPart = primaryBlockId
      ? doc.querySelector<HTMLElement>(`[data-block-id="${primaryBlockId}"] .blockcraft-cursor > span`)
      : doc.querySelector<HTMLElement>('.blockcraft-cursor > span');
    let labelDeltaSummary = '无远程光标';
    let labelZSummary = '—';
    if (labelLayer) {
      const layerZ = getComputedStyle(labelLayer).zIndex;
      const mountHost = labelLayer.parentElement
        ? `${labelLayer.parentElement.tagName.toLowerCase()}${labelLayer.parentElement.classList[0] ? '.' + labelLayer.parentElement.classList[0] : ''}`
        : 'detached';
      const cursorEl = doc.querySelector<HTMLElement>('.blockcraft-cursor');
      const cursorZ = cursorEl ? getComputedStyle(cursorEl).zIndex : '—';
      labelZSummary = `labelLayer=${layerZ} (${mountHost}) / cursor=${cursorZ}`;
    }
    if (primaryTag && primaryCursorPart) {
      const visible = primaryTag.getAttribute('data-visible') !== 'false';
      const hovered = primaryTag.getAttribute('data-hovered') === 'true';
      if (!visible) {
        labelDeltaSummary = '已自动隐藏（移到伪光标/选区上可重新显示）';
      } else {
        const tagRect = primaryTag.getBoundingClientRect();
        const anchorRaw = primaryCursorPart.getBoundingClientRect();
        const anchorVisual = getElementVisualRect(primaryCursorPart);
        const dx = tagRect.left - anchorVisual.left;
        const dy = tagRect.bottom + 2 - anchorVisual.top;
        const stateText = hovered ? '悬停显示' : '自动显示';
        labelDeltaSummary = `[${stateText}] Δx=${dx.toFixed(1)}px, Δy=${dy.toFixed(1)}px (tag=${Math.round(tagRect.left)},${Math.round(tagRect.bottom + 2)} / raw=${Math.round(anchorRaw.left)},${Math.round(anchorRaw.top)})`;
      }
    }

    const pane = doc.querySelector<HTMLElement>('.cdk-overlay-pane');
    let activeOverlaySummary = '未打开 CDK 浮层';
    if (pane) {
      const r = pane.getBoundingClientRect();
      activeOverlaySummary = `pane (${Math.round(r.left)}, ${Math.round(r.top)}) ${Math.round(r.width)}×${Math.round(r.height)}`;
    }

    this.zone.run(() => {
      this.caps = caps;
      this.scale = scale;
      this.geometryScale = geometryScale;
      this.effectiveZoom = effectiveZoom;
      this.rawAnchorSummary = rawAnchorSummary;
      this.visualAnchorSummary = visualAnchorSummary;
      this.labelDeltaSummary = labelDeltaSummary;
      this.labelZSummary = labelZSummary;
      this.activeOverlaySummary = activeOverlaySummary;
      this.cdr.markForCheck();
    });
  }

  private applyRemoteCursors(): void {
    if (!this.paragraphIds.length) return;
    const pTop = this.paragraphIds[0];
    const pMid = this.paragraphIds[Math.min(1, this.paragraphIds.length - 1)];
    const pBot = this.paragraphIds[Math.min(2, this.paragraphIds.length - 1)];
    const slotOrder = [
      [pTop, pMid],
      [pMid, pBot],
      [pBot, pTop],
    ];
    const [firstId, secondId] = slotOrder[this.cursorSlotIndex % slotOrder.length];
    this.activeCursorBlocks = [firstId, secondId];

    const caretCursor: ISelectionJSON = {
      anchor: {blockId: firstId, type: 'text', offset: 8},
      head: {blockId: firstId, type: 'text', offset: 8},
      commonParent: firstId,
    };
    const rangeCursor: ISelectionJSON = {
      anchor: {blockId: secondId, type: 'text', offset: 4},
      head: {blockId: secondId, type: 'text', offset: 20},
      commonParent: secondId,
    };

    this.mockAwareness.upsertRemote(101, {
      user: {id: 'u-alice', name: '张三 · 光标', color: '#2563eb'},
      cursor: caretCursor,
    });
    this.mockAwareness.upsertRemote(102, {
      user: {id: 'u-bob', name: '李四 · 选区', color: '#0f766e'},
      cursor: rangeCursor,
    });
  }

  private createFixture(): IBlockSnapshot {
    const s = this.doc.schemas;
    this.paragraphIds = [];

    const p1 = s.createSnapshot('paragraph', [
      '【顶部测试段】拖选这段文字触发浮动工具栏；输入 / 测试斜杠菜单；输入 @ 测试提及面板；悬停左侧测试块抓手与菜单。',
    ]);
    const callout = s.createSnapshot('callout', []);
    callout.children = [
      s.createSnapshot('paragraph', ['【提示块】点击左侧 Emoji 图标测试表情选择器浮层定位。']),
    ];
    const code = s.createSnapshot('code', [
      'function checkZoomOverlay(scale: number) {\n  return `点击左上角语言按钮测试代码块语言下拉浮层 (${scale * 100}%)`;\n}',
    ]);
    const p2 = s.createSnapshot('paragraph', [
      '【中部测试段】切换上方缩放（50% ~ 200%）后，检查浮动工具栏、斜杠菜单、块菜单和协同人员标签是否紧贴文字无线性偏移。',
    ]);
    const table = s.createSnapshot('table', [3, 3]);
    const divider = s.createSnapshot('divider', []);
    const fillers = Array.from({length: 6}, (_, i) =>
      s.createSnapshot('paragraph', [
        `第 ${i + 1} 段占位内容：用于拉开页面纵向距离，在缩放后观察底部区域浮层与协同光标标签是否存在随 Y 坐标放大的线性偏移。`,
      ]),
    );
    const p3 = s.createSnapshot('paragraph', [
      '【底部测试段】滚到底部并在 150% / 200% 缩放下划词、输入 / 或移动远程光标，验证底部坐标与视口翻转避让是否准确。',
    ]);

    this.paragraphIds.push(p1.id, p2.id, p3.id);

    const shape = s.createSnapshot('shape', ['rectangle']);
    Object.assign(shape.props, {position: '560 40', width: 160, height: 64});
    const textBox = s.createSnapshot('text-box', [
      '浮动对象（over 层 z=2），点击测试对象工具栏',
      {position: '560 130', width: 180, height: 64, textFont: '13px 400', textPadding: '6 8'},
    ]);
    const layout = s.createSnapshot('placement-layout', [[shape, textBox]]);

    return s.createSnapshot('root', [
      this.editor.rootId,
      [p1, callout, code, p2, table, divider, ...fillers, p3, layout],
    ]);
  }
}
