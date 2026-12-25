import { ChangeDetectionStrategy, Component, computed, effect, input, output, signal, untracked } from '@angular/core'
import {Subscription} from 'rxjs'
import { CsButtonComponent } from '@cses/ui/button'
import { CsColorPickerComponent } from '@cses/ui/color-picker'
import { CsOptionComponent, CsSelectComponent } from '@cses/ui/select'
import { CsSwitchComponent } from '@cses/ui/switch'
import {WeatherCardComponent} from './weather-card.component'
import {readFrozenWeather} from './weather-anchor.const'
import {defineBorderConfigs} from '../kernel/material-border.util'
import {resolveWeatherLayout} from './weather-presentation'
import {WEATHER_STYLES} from './weather.styles'
import {WEATHER_PALETTES, weatherPalettePatch, type WeatherPalette} from './weather-presentation'
import {readWeatherLook} from './weather-look.util'
import {WEATHER_WATCHED_PROPS, type WeatherBlockComponent, type WeatherModel} from './weather-render.component'
import {hasDraftProps, projectDraftProps, draftPropMetaKey} from '../draft-props'

/** 天气专属设置；持有明确的块引用，面板取焦不会丢失目标。 */
@Component({
  selector:'bc-weather-settings', imports:[WeatherCardComponent, CsButtonComponent, CsColorPickerComponent, CsOptionComponent, CsSelectComponent, CsSwitchComponent],
  changeDetection:ChangeDetectionStrategy.OnPush,
  host:{'data-bc-native-input':''},
  templateUrl:'./weather-settings.component.html',
  styleUrl:'./weather-settings.component.scss',
})
export class WeatherSettingsComponent {
  readonly block = input.required<WeatherBlockComponent>()
  readonly apply = output<void>()
  readonly cancel = output<void>()
  readonly styleOptions = WEATHER_STYLES.config.options
  readonly borders = defineBorderConfigs()[0].options!
  private pending: Partial<WeatherModel['props']> = {}
  readonly palettes = WEATHER_PALETTES
  readonly colors = [{key:'fg',label:'文字 / 主色'},{key:'accent',label:'强调色'},{key:'line',label:'线条色'},{key:'bg',label:'背景色'},{key:'bc',label:'边框色'}] as const
  private readonly _props = signal<WeatherModel['props']>({})
  private readonly _look = computed(() => readWeatherLook(this._props()))
  get props(): WeatherModel['props'] { return this._props() }
  get look() { return this._look() }

  private readonly _syncBlockEffect = effect(onCleanup => {
    const block = this.block()
    untracked(() => {
      const subscriptions = new Subscription()
      this.pending = {}
      const refresh = () => {
        this._props.set({...projectDraftProps(block.props, block.meta, WEATHER_WATCHED_PROPS), ...this.pending})
      }
      subscriptions.add(block.onPropsChange.subscribe(refresh))
      subscriptions.add(block.doc.onMetaUpdate$.subscribe(event => {
        if (event.transactions.some(t => t.blockId === block.id)) refresh()
      }))
      subscriptions.add(block.doc.subscribeReadonlyChange(refresh))
      refresh()
      onCleanup(() => subscriptions.unsubscribe())
    })
  })
  patch(patch: Partial<WeatherModel['props']>): void {
    this.pending = {...this.pending, ...patch}
    this._props.set({...this._props(), ...patch})
  }
  confirm(): void {
    const patch = this.pending
    if (!Object.keys(patch).length) { this.apply.emit(); return }
    const block = this.block()
    if (block.isReadonly || !block.doc.model.exists(block.id)) return
    block.doc.crud.undoManager.stopCapturing()
    block.doc.crud.transact(() => {
      if (hasDraftProps(block.meta)) block.updateMeta(Object.fromEntries(Object.entries(patch).map(([key,value]) => [draftPropMetaKey(key),value ?? ''])))
      else block.updateProps(patch)
    })
    block.doc.crud.undoManager.stopCapturing()
    this.pending = {}
    this.apply.emit()
  }
  setPalette(value: unknown): void {
    if (value !== null && typeof value !== 'string') return
    if (!value) this.patch({...weatherPalettePatch('document'), palette:null})
    else if (this.palettes.some(p=>p.id===value)) this.patch(weatherPalettePatch(value as WeatherPalette))
  }
  setTransparent(transparent: boolean): void {
    const preset = readWeatherLook({...this.props, bg:null}).bg
    this.patch({bg:transparent ? 'transparent' : preset === 'transparent' ? 'var(--bc-bg-primary, #fff)' : null})
  }
  set(key: string, value: unknown): void {
    if (value !== null && typeof value !== 'string') return
    this.patch({[key]:value || null})
  }
  resetColors(): void { this.patch(Object.fromEntries(this.colors.map(color => [color.key,null]))) }
  get previewWeather() { return readFrozenWeather(this.props.frozen) }
  get previewSize() { const layout = resolveWeatherLayout(this.look.style); return {width:layout.width + 8,height:layout.height + 8} }
  get previewFit() {
    const {width,height} = this.previewSize, scale = Math.min(84 / width,108 / height,1)
    return {width:width*scale,height:height*scale,scale}
  }
}
