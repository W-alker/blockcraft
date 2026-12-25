import { ChangeDetectionStrategy, Component, computed, input, linkedSignal, output } from '@angular/core'
import { CsButtonComponent } from '@cses/ui/button'
import { CsOptionComponent, CsSelectComponent } from '@cses/ui/select'
import type {DeltaInsertEmbed} from '../../framework/block-std/types'
import {
  INLINE_WEATHER_FORMATS, InlineWeatherFormat, formatInlineWeatherDelta,
  isInlineWeatherFormat, readInlineWeatherDelta,
} from '../../embeds/weather'

@Component({
  selector: 'div.bc-inline-weather-dialog',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: {role: 'dialog', 'aria-label': '行内天气格式'},
  imports: [CsButtonComponent, CsOptionComponent, CsSelectComponent],
  template: `
    <div class="dialog-header">
      <label>显示格式</label>
      @if (canRefresh()) {
        <button class="refresh-trigger" cs-button csType="text" csSize="sm" type="button" aria-label="刷新天气"
          [title]="loading() ? '刷新中…' : '刷新天气'" [csLoading]="loading()" (click)="refresh.emit(format())">
          @if (!loading()) { <i class="bc_icon bc_huanyige" aria-hidden="true"></i> }
        </button>
      }
    </div>
    <cs-select aria-label="显示格式" csSize="sm" [csDisabled]="loading()" [csValue]="format()" (csValueChange)="selectFormat($event)">
      @for (option of options(); track option.value) {
        <cs-option [csValue]="option.value" [csLabel]="option.label" />
      }
    </cs-select>
    <div class="actions">
      <button cs-button csType="secondary" csSize="sm" (click)="close.emit()">取消</button>
      <button cs-button csSize="sm" csType="primary" [disabled]="loading()" (click)="update.emit(format())">确定</button>
    </div>
  `,
  styles: [`
    :host {
      display: grid; gap: 8px; width: 280px; max-width: calc(100vw - 24px);
      box-sizing: border-box; padding: 12px; font-size: var(--bc-fs, 14px);
      color: var(--bc-color); background: var(--bc-bg-primary);
      border: 1px solid var(--bc-border-color); border-radius: var(--bc-radius-lg);
      box-shadow: var(--bc-shadow-md);
    }
    .dialog-header {display:flex;align-items:center;justify-content:space-between;gap:8px;}
    .refresh-trigger {display:inline-flex;align-items:center;justify-content:center;width:28px;min-width:28px;height:28px;padding:0;}
    .refresh-trigger {color:var(--bc-color);background:transparent;border-color:transparent;}
    @media (any-hover:hover) {
      .refresh-trigger:hover:not(:disabled) {color:var(--bc-color);background:var(--bc-float-toolbar-item-hover-bg);}
    }
    .refresh-trigger:active:not(:disabled) {color:var(--bc-active-color);background:var(--bc-float-toolbar-item-hover-bg);}
    .refresh-trigger:focus-visible {outline-color:var(--bc-active-color);}
    .actions { display: flex; justify-content: flex-end; gap: 8px; }
  `],
})
export class InlineWeatherFormatDialog {
  readonly loading = input(false)
  readonly delta = input.required<DeltaInsertEmbed>()
  protected readonly canRefresh = computed(() => this.delta().attributes?.['weatherSource'] !== 'createdTime')
  protected readonly format = linkedSignal<InlineWeatherFormat>(() => {
    const format = this.delta().attributes?.['weatherFormat']
    return isInlineWeatherFormat(format) ? format : 'full'
  })
  protected readonly options = computed(() => {
    const delta = this.delta()
    const labels: Record<InlineWeatherFormat, string> = {
      full: '图标 · 温度 · 天气 · 城市',
      'weather-temp': '图标 · 温度 · 天气',
      temp: '图标 · 温度',
      condition: '图标 · 天气',
    }
    return INLINE_WEATHER_FORMATS.map(value => ({
      value,
      label: readInlineWeatherDelta(delta)
        ? formatInlineWeatherDelta({...delta, attributes: {...delta.attributes, weatherFormat: value}})
        : labels[value],
    }))
  })
  readonly refresh = output<InlineWeatherFormat>()
  readonly close = output<void>()
  readonly update = output<InlineWeatherFormat>()

  protected selectFormat(value: unknown): void {
    if (isInlineWeatherFormat(value)) this.format.set(value)
  }
}
