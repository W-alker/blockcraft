import {
  ChangeDetectionStrategy,
  Component,
  computed,
  effect,
  input,
  signal,
  untracked,
} from '@angular/core';
import {DocumentViewScaleManager} from '@ccc/blockcraft';

type ScaleMode = 'percent' | 'fit-width' | 'fit-page';

const SCALE_PRESETS = [50, 75, 100, 125, 150, 200] as const;
const VIEWPORT_GUTTER = 32;

/**
 * Playground 专用文档缩放调试面板。
 *
 * 它只负责宿主层能力：缩放 UI、适合宽度/整页计算，以及缩放面在固定滚动
 * 视口中的居中。缩放状态仍由 DocumentViewScaleManager 统一持有。
 */
@Component({
  selector: 'bc-document-scale-settings',
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @if (collapsed()) {
      <button
        type="button"
        class="scale-launcher"
        title="展开文档缩放调试"
        (click)="collapsed.set(false)">
        <span class="scale-launcher__icon">⌕</span>
        {{ percent() }}%
      </button>
    } @else {
      <section class="scale-panel" aria-label="文档缩放调试">
        <header class="scale-titlebar">
          <div>
            <strong>文档缩放</strong>
            <span>{{ modeLabel() }}</span>
          </div>
          <button type="button" class="icon-button" title="收起" (click)="collapsed.set(true)">×</button>
        </header>

        <div class="scale-main-row">
          <button
            type="button"
            class="step-button"
            title="缩小 10%"
            [disabled]="percent() <= minPercent()"
            (click)="zoomOut()">−</button>
          <input
            class="scale-range"
            type="range"
            [min]="minPercent()"
            [max]="maxPercent()"
            step="10"
            [value]="percent()"
            aria-label="文档缩放百分比"
            (input)="onRangeInput($event)" />
          <button
            type="button"
            class="step-button"
            title="放大 10%"
            [disabled]="percent() >= maxPercent()"
            (click)="zoomIn()">＋</button>
          <button type="button" class="percent-button" title="恢复 100%" (click)="setPercent(100)">
            {{ percent() }}%
          </button>
        </div>

        <div class="scale-modes" role="group" aria-label="自适应缩放模式">
          <button
            type="button"
            [class.active]="mode() === 'fit-width'"
            (click)="setFitMode('fit-width')">
            适合宽度
          </button>
          <button
            type="button"
            [class.active]="mode() === 'fit-page'"
            (click)="setFitMode('fit-page')">
            整页
          </button>
        </div>

        <div class="scale-presets" aria-label="缩放预设">
          @for (preset of presets; track preset) {
            <button
              type="button"
              [class.active]="mode() === 'percent' && percent() === preset"
              (click)="setPercent(preset)">
              {{ preset }}%
            </button>
          }
        </div>

        <p class="scale-hint">Ctrl/Cmd + 滚轮也会按 10% 调整；缩放不写入文档数据。</p>
      </section>
    }
  `,
  styles: [`
    :host {
      position: fixed;
      right: 24px;
      bottom: 20px;
      z-index: 120;
      display: block;
      font: 13px/1.4 -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
      color: #172033;
    }

    button,
    input {
      font: inherit;
    }

    button {
      appearance: none;
      cursor: pointer;
    }

    button:disabled {
      cursor: not-allowed;
      opacity: .42;
    }

    .scale-launcher {
      display: inline-flex;
      align-items: center;
      gap: 7px;
      min-height: 38px;
      padding: 0 13px;
      border: 1px solid rgba(15, 23, 42, .12);
      border-radius: 12px;
      background: #fff;
      color: #334155;
      font-weight: 700;
      box-shadow: 0 12px 30px rgba(15, 23, 42, .18);
    }

    .scale-launcher__icon {
      font-size: 18px;
      line-height: 1;
      transform: rotate(-18deg);
    }

    .scale-panel {
      width: 320px;
      box-sizing: border-box;
      padding: 14px;
      border: 1px solid rgba(15, 23, 42, .11);
      border-radius: 16px;
      background: rgba(255, 255, 255, .96);
      box-shadow: 0 18px 48px rgba(15, 23, 42, .2);
      backdrop-filter: blur(18px);
    }

    .scale-titlebar,
    .scale-main-row {
      display: flex;
      align-items: center;
    }

    .scale-titlebar {
      justify-content: space-between;
      gap: 12px;
      margin-bottom: 13px;
    }

    .scale-titlebar > div {
      display: flex;
      align-items: baseline;
      gap: 9px;
    }

    .scale-titlebar strong {
      font-size: 14px;
    }

    .scale-titlebar span,
    .scale-hint {
      color: #7c879b;
      font-size: 11px;
    }

    .icon-button,
    .step-button,
    .percent-button,
    .scale-modes button,
    .scale-presets button {
      border: 1px solid rgba(15, 23, 42, .12);
      background: #f8fafc;
      color: #334155;
    }

    .icon-button {
      width: 28px;
      height: 28px;
      border: 0;
      border-radius: 8px;
      background: transparent;
      font-size: 18px;
    }

    .icon-button:hover,
    .step-button:hover,
    .percent-button:hover,
    .scale-modes button:hover,
    .scale-presets button:hover {
      border-color: rgba(72, 87, 226, .46);
      background: #eef0ff;
      color: #4857e2;
    }

    .scale-main-row {
      gap: 8px;
    }

    .step-button {
      flex: 0 0 32px;
      height: 32px;
      border-radius: 9px;
      font-size: 18px;
      line-height: 1;
    }

    .scale-range {
      min-width: 0;
      flex: 1;
      accent-color: #4857e2;
    }

    .percent-button {
      min-width: 58px;
      height: 32px;
      padding: 0 8px;
      border-radius: 9px;
      font-weight: 700;
    }

    .scale-modes {
      display: grid;
      grid-template-columns: 1fr 1fr;
      gap: 7px;
      margin-top: 12px;
    }

    .scale-modes button {
      height: 32px;
      border-radius: 9px;
      font-weight: 650;
    }

    .scale-presets {
      display: grid;
      grid-template-columns: repeat(6, 1fr);
      gap: 5px;
      margin-top: 9px;
    }

    .scale-presets button {
      min-width: 0;
      height: 27px;
      padding: 0 2px;
      border-radius: 7px;
      font-size: 10px;
    }

    .scale-modes button.active,
    .scale-presets button.active {
      border-color: #4857e2;
      background: #4857e2;
      color: #fff;
    }

    .scale-hint {
      margin: 10px 0 0;
    }
  `],
})
export class DocumentScaleSettingsComponent {
  readonly manager = input.required<DocumentViewScaleManager>();
  readonly viewport = input.required<HTMLElement>();
  readonly stage = input.required<HTMLElement>();
  readonly surface = input.required<HTMLElement>();

  readonly presets = SCALE_PRESETS;
  readonly collapsed = signal(false);
  readonly mode = signal<ScaleMode>('percent');
  readonly percent = signal(100);

  readonly minPercent = computed(() => Math.round(this.manager().min * 100));
  readonly maxPercent = computed(() => Math.round(this.manager().max * 100));
  readonly modeLabel = computed(() => {
    const m = this.mode();
    if (m === 'fit-width') return '适合宽度';
    if (m === 'fit-page') return '整页';
    return '自定义比例';
  });

  constructor() {
    effect(onCleanup => {
      const manager = this.manager();
      const viewport = this.viewport();
      const stage = this.stage();
      const surface = this.surface();
      if (!manager || !viewport || !stage || !surface) return;

      const detachScale = untracked(() => manager.attach(surface, {
        wheel: true,
        viewport,
        stage,
        onViewportResize: () => {
          if (this.mode() !== 'percent') this.applyFitScale();
        },
      }));
      const scaleSubscription = manager.change$.subscribe(change => {
        this.percent.set(Math.round(change.scale * 100));
        if (change.source === 'wheel') this.mode.set('percent');
      });

      onCleanup(() => {
        scaleSubscription.unsubscribe();
        detachScale();
      });
    });
  }

  zoomIn(): void {
    this.mode.set('percent');
    this.manager().zoomIn();
  }

  zoomOut(): void {
    this.mode.set('percent');
    this.manager().zoomOut();
  }

  setPercent(percent: number): void {
    this.mode.set('percent');
    this.manager().setScale(percent / 100);
  }

  onRangeInput(event: Event): void {
    this.setPercent(Number((event.target as HTMLInputElement).value));
  }

  setFitMode(mode: Exclude<ScaleMode, 'percent'>): void {
    this.mode.set(mode);
    this.applyFitScale();
  }

  private applyFitScale(): void {
    const target = this.resolveFitTarget();
    if (!target.width || !target.height) return;

    const viewport = this.viewport();
    const availableWidth = Math.max(1, viewport.clientWidth - VIEWPORT_GUTTER);
    const availableHeight = Math.max(1, viewport.clientHeight - VIEWPORT_GUTTER);
    const widthScale = availableWidth / target.width;
    const scale = this.mode() === 'fit-page'
      ? Math.min(widthScale, availableHeight / target.height)
      : widthScale;
    this.manager().setScale(scale);
  }

  private resolveFitTarget(): {width: number; height: number} {
    const surface = this.surface();
    const viewport = this.viewport();
    const page = surface.querySelector<HTMLElement>('.bc-page-sheet');
    if (page) {
      return {width: page.offsetWidth, height: page.offsetHeight};
    }

    const root = surface.querySelector<HTMLElement>('[data-blockcraft-root="true"]');
    if (root) {
      return {width: root.offsetWidth, height: root.scrollHeight};
    }
    return {width: Math.max(1, viewport.clientWidth), height: surface.scrollHeight};
  }
}
