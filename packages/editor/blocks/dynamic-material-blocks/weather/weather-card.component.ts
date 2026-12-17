import {ChangeDetectionStrategy, Component, input} from '@angular/core'
import {WeatherMarkComponent} from './weather-mark.component'
import type {DocWeatherData} from '../../../framework/ports/weather'
import type {WeatherLayout} from './weather-presentation'
import type {WeatherChipStatus} from './weather-chip.util'

/** 无数据请求、无持久化副作用；画布与样式缩略图复用。 */
@Component({
  selector: 'bc-weather-card', changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [WeatherMarkComponent], styleUrl: './weather-card.scss',
  template: `
    <div class="weather-card" [attr.data-layout]="layout()" [attr.data-icon-mode]="iconMode()">
      @if (layout() === 'ledger') { <div class="weather-card__meta">WEATHER / 天气</div> }
      <weather-mark class="weather-card__icon" [tone]="weather()?.tone ?? 'sunny'" />
      <span class="weather-card__temp">{{ weather()?.temp ?? '--' }}°</span>
      <span class="weather-card__location" [title]="location">{{ layout() === 'classic' ? classicSubtitle : location }}</span>
      <span class="weather-card__condition" [title]="condition">{{ condition }}</span>
      @if (layout() !== 'classic') {
        <span class="weather-card__range" [style.visibility]="showRange() ? 'visible' : 'hidden'"
              [attr.aria-hidden]="!showRange()" aria-label="最高与最低温度">
          {{ weather()?.high ?? '--' }}°<span> / {{ weather()?.low ?? '--' }}°</span>
        </span>
      }
    </div>
  `,
})
export class WeatherCardComponent {
  readonly layout = input<WeatherLayout>('classic');
  readonly weather = input<DocWeatherData | null>(null);
  readonly status = input<WeatherChipStatus>('idle');
  readonly showRange = input(true);
  readonly iconMode = input<'original' | 'mono'>('original');
  get location(): string { return this.weather()?.location || '城市' }
  get classicSubtitle(): string { const status = this.status();
                                  return status === 'loading' || status === 'error' ? this.condition : `${this.location} · ${this.weather()?.condition || '天气'}` }
  get condition(): string {
    const status = this.status();
    if (status === 'loading') return '获取天气中…'
    if (status === 'error') return '天气获取失败'
    return this.weather()?.condition || '天气'
  }
}
