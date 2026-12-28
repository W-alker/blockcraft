import {ChangeDetectionStrategy, Component, input, output} from '@angular/core'
import {BlockCraftDoc, WEATHER_STYLES} from '@ccc/blockcraft'

@Component({
  selector:'playground-weather-debug',
  changeDetection:ChangeDetectionStrategy.OnPush,
  template:`<button type="button" (click)="insertExamples()" [disabled]="doc()?.isInitialized && doc()?.isReadonly">插入天气样式示例</button>`,
  styles:[`button{display:inline-flex;align-items:center;min-height:30px;font:inherit;font-size:12px;font-weight:550;padding:0 10px;color:var(--bc-color-light);background:var(--bc-bg-elevated);border:1px solid var(--bc-border-color);border-radius:8px;cursor:pointer;white-space:nowrap;transition:color 140ms ease,border-color 140ms ease,background-color 140ms ease;}button:hover:not(:disabled){color:var(--bc-color);border-color:var(--bc-active-color-light);background:var(--bc-bg-hover);}button:disabled{opacity:.45;cursor:not-allowed;}button:focus-visible{outline:2px solid var(--bc-active-color);outline-offset:2px;}`],
})
export class WeatherDebugComponent {
  readonly doc = input<BlockCraftDoc | null>(null)
  readonly prepare = output<void>()
  async insertExamples(): Promise<void> {
    this.prepare.emit()
    const doc = this.doc()
    if (!doc?.isInitialized || doc.isReadonly) return
    const snapshots = WEATHER_STYLES.all.map(style => ({...doc.schemas.createSnapshot('weather',[]), props:{style:style.id,date:'2026-09-21',frozen:{tone:'cloudy',temp:24,condition:'多云',location:'杭州',high:27,low:19}}}))
    doc.crud.insertBlockSnapshots(doc.rootId,0,snapshots)
    if (await doc.navigateToBlock(snapshots[0].id)) doc.selection.selectBlock(doc.getBlockById(snapshots[0].id))
  }
}
