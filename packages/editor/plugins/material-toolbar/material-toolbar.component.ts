import { ChangeDetectionStrategy, ChangeDetectorRef, Component, DestroyRef, ElementRef, OnInit, inject, output, viewChild, input } from '@angular/core';
import {takeUntilDestroyed} from '@angular/core/rxjs-interop';
import {auditTime, merge} from 'rxjs';
import { CsButtonComponent } from '@cses/ui/button';
import { CsIconComponent } from '@cses/ui/icon';
import { CsTooltipDirective } from '@cses/ui/tooltip';
import {BLOCK_OBJECT_LAYOUT_OPTIONS, type BlockObjectLayout} from '../../framework';
import {DateCardSettingsComponent} from '../../blocks/dynamic-material-blocks/date-card/date-card-settings.component';
import {DATE_CARD_WATCHED_PROPS, type DateCardRenderComponent, type DateCardModel} from '../../blocks/dynamic-material-blocks/date-card/date-card-render.component';
import {WeatherSettingsComponent} from '../../blocks/dynamic-material-blocks/weather/weather-settings.component';
import type {WeatherBlockComponent} from '../../blocks/dynamic-material-blocks/weather/weather-render.component';
import {draftPropMetaKey, hasDraftProps, projectDraftProps} from '../../blocks/dynamic-material-blocks/draft-props';

import {FloatingToolbarComponent, FloatingToolbarState} from '../../components/floating-toolbar';
import {OBJECT_FORMAT_POPUP_STYLES, ObjectFormatPopupState} from '../object-format-toolbar/object-format-popup';

/** 块外迷你工具栏：布局、层级和已有的物料设置共享同一个浮层。 */
@Component({
  selector: 'bc-material-toolbar', 
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [FloatingToolbarComponent, CsButtonComponent, CsIconComponent, CsTooltipDirective, DateCardSettingsComponent, WeatherSettingsComponent],
  host: {'data-bc-native-input': '', '(keydown.escape)': 'onEscape($event)', '[attr.data-testid]': "block().flavour === 'weather' ? 'weather-toolbar' : 'material-toolbar'"},
  template: `
    <bc-floating-toolbar [state]="toolbarState()" label="物料工具栏" (collapsedChange)="$event && collapseToolbar()">
    @if (!toolbarState().collapsed()) {
    <div class="object-format">
    <nav class="object-format__rail" aria-label="物料工具栏">
      @if (layoutOptions.length) {
        <button #layoutTrigger cs-button csType="text" csSize="sm" type="button" aria-label="布局" csTooltip="布局"
          [class.active]="popup.activePanel === 'layout'" [attr.aria-expanded]="popup.activePanel === 'layout'"
          (click)="toggleLayout()"><i class="bc_icon bc_buju" aria-hidden="true"></i></button>
      }
      @if (weatherBlock; as weather) {
        @if (weather.canRefreshWeather) {
          <button cs-button csType="text" csSize="sm" type="button" aria-label="刷新天气"
            [csTooltip]="weather.weatherStatus === 'loading' ? '刷新中…' : '刷新天气'"
            [csLoading]="weather.weatherStatus === 'loading'" [disabled]="!writable"
            (click)="weather.refreshWeather()">
            @if (weather.weatherStatus !== 'loading') { <i class="bc_icon bc_huanyige" aria-hidden="true"></i> }
          </button>
        }
      }
      @if (settingsLabel) {
        <button #settingsTrigger cs-button csType="text" csSize="sm" type="button" [attr.aria-label]="settingsLabel"
          [csTooltip]="settingsLabel" [class.active]="settingsOpen" [attr.aria-expanded]="settingsOpen"
          [disabled]="!writable" (click)="settingsOpen ? closeSettings() : openSettings()">
          <cs-icon csType="setting" aria-hidden="true" />
        </button>
      }
    </nav>
    @if (popup.activePanel === 'layout') {
      <aside class="object-format__panel object-layout-panel" aria-label="物料布局" (keydown.escape)="closeSettings($event)">
        <div class="object-format__scroll"><div class="object-layout-list">
      @for (item of layoutOptions; track item.value) {
        <button cs-button csType="text" csSize="sm" type="button" class="object-layout-option" [attr.aria-label]="item.label"
          [csTooltip]="item.label" [class.active]="objectLayout === item.value" [attr.aria-pressed]="objectLayout === item.value"
          [disabled]="!writable" (click)="setLayout(item.value)">
          <i [class]="'bc_icon ' + item.icon" aria-hidden="true"></i><span>{{item.label}}</span>
        </button>
      }
      @if (showsLayers) {
        <div class="object-layout-tools">
        <button cs-button csType="text" csSize="sm" type="button" class="object-layout-action" (click)="move('forward')"
          aria-label="上移一层" csTooltip="上移一层" [disabled]="!canMoveForward">
          <i class="bc_icon bc_cengji-shangyi" aria-hidden="true"></i><span>上移一层</span>
        </button>
        <button cs-button csType="text" csSize="sm" type="button" class="object-layout-action" (click)="move('backward')"
          aria-label="下移一层" csTooltip="下移一层" [disabled]="!canMoveBackward">
          <i class="bc_icon bc_cengji-xiayi" aria-hidden="true"></i><span>下移一层</span>
        </button>
        </div>
      }
        </div></div>
      </aside>
    }
    @if (settingsOpen) {
      <div class="object-format__panel material-toolbar__settings" (keydown.escape)="closeSettings($event)">
        @if (dateBlock; as date) {
          <bc-date-card-settings [props]="dateProps" [scale]="date.contentScale"
            [returnFocusTo]="settingsTrigger()?.nativeElement ?? null"
            (apply)="applyDateSettings($event)" (cancel)="closeSettings()" />
        }
        @if (weatherBlock; as weather) {
          <bc-weather-settings [block]="weather" (apply)="closeSettings()" (cancel)="closeSettings()" />
        }
      </div>
    }
    </div>
    }
    </bc-floating-toolbar>
  `,
  styles: [`${OBJECT_FORMAT_POPUP_STYLES}
    .material-toolbar__settings {--object-format-settings-panel-width:320px;padding:0;border:0;border-radius:0;background:transparent;box-shadow:none;overflow:visible;}
    .material-toolbar__settings > * {display:flex;flex-direction:column;width:100%;max-width:100%;min-height:0;max-height:inherit;}
    .material-toolbar__settings ::ng-deep .settings-panel {min-height:0;max-height:inherit;}
    @media print {:host {display:none;}}
  `],
})
export class MaterialToolbarComponent implements OnInit {
  readonly block = input.required<BlockCraft.BlockComponent>();
  readonly layoutChange = output<void>();
  protected readonly settingsTrigger = viewChild<unknown, ElementRef<HTMLButtonElement>>('settingsTrigger', { read: ElementRef });
  readonly toolbarState = input(new FloatingToolbarState());
  private readonly layoutTrigger = viewChild<unknown, ElementRef<HTMLButtonElement>>('layoutTrigger', { read: ElementRef });
  protected readonly popup = new ObjectFormatPopupState<'layout' | 'settings'>();
  get settingsOpen(): boolean { return this.popup.activePanel === 'settings'; }
  get panelOpen(): boolean { return this.popup.activePanel !== null; }
  protected toggleLayout(): void {
    this.popup.toggle('layout');
    this.layoutChange.emit();
  }
  protected collapseToolbar(): void {
    this.popup.close();
    this.layoutChange.emit();
  }
  protected dateProps: DateCardModel['props'] = {};
  private dateDraft = false;
  protected canMoveForward = false;
  protected canMoveBackward = false;
  private readonly cdr = inject(ChangeDetectorRef);
  private readonly destroyRef = inject(DestroyRef);

  protected get dateBlock(): DateCardRenderComponent | null {
    const block = this.block();
    return block.flavour === 'date-card' ? block as DateCardRenderComponent : null;
  }
  protected get weatherBlock(): WeatherBlockComponent | null {
    const block = this.block();
    return block.flavour === 'weather' ? block as WeatherBlockComponent : null;
  }
  protected get settingsLabel(): string {
    return this.dateBlock ? '日期设置' : this.weatherBlock ? '天气样式与配色' : '';
  }
  protected get objectLayout() { return this.block().doc.placement.getObjectLayout(this.block()); }
  protected get layoutOptions() {
    return BLOCK_OBJECT_LAYOUT_OPTIONS.filter(item => this.block().doc.placement.supportsObjectLayout(this.block(), item.value));
  }
  protected get showsLayers(): boolean {
    const placement = this.block().doc.placement;
    const block = this.block();
    return !placement.isInObjectGroup(block) && placement.getState(block).mode === 'absolute';
  }
  protected get writable(): boolean {
    const block = this.block();
    const doc = block.doc;
    return !doc.isReadonly && doc.model.exists(block.id)
      && doc.vm.get(block.id)?.instance === block && !block.isReadonly;
  }

  ngOnInit(): void {
    const doc = this.block().doc;
    merge(doc.onChildrenUpdate$, doc.onPropsUpdate$, doc.readonlyManager.stateChange$)
      .pipe(auditTime(0), takeUntilDestroyed(this.destroyRef))
      .subscribe(() => { this.refresh(); this.cdr.markForCheck(); });
    this.refresh();
  }
  private refresh(): void {
    const movable = this.writable && this.showsLayers;
    this.canMoveForward = movable && this.block().doc.placement.canMoveForward(this.block());
    this.canMoveBackward = movable && this.block().doc.placement.canMoveBackward(this.block());
  }
  protected setLayout(layout: BlockObjectLayout): void {
    const {doc} = this.block();
    const block = this.block();
    if (!this.writable || !doc.placement.supportsObjectLayout(block, layout)) return;
    doc.crud.undoManager.stopCapturing();
    doc.placement.setObjectLayout(block, layout);
    doc.crud.undoManager.stopCapturing();
    this.refresh();
    this.layoutChange.emit();
  }
  protected move(direction: 'forward' | 'backward'): void {
    if (!this.writable || !this.showsLayers) return;
    const {doc} = this.block();
    if (!(direction === 'forward' ? doc.placement.canMoveForward(this.block()) : doc.placement.canMoveBackward(this.block()))) return;
    doc.crud.undoManager.stopCapturing();
    if (direction === 'forward') doc.placement.moveForward(this.block());
    else doc.placement.moveBackward(this.block());
    doc.crud.undoManager.stopCapturing();
    this.refresh();
  }
  openSettings(): void {
    if (!this.writable || !this.settingsLabel) return;
    const date = this.dateBlock;
    if (date) {
      this.dateDraft = hasDraftProps(date.meta);
      this.dateProps = projectDraftProps(date.props, date.meta, DATE_CARD_WATCHED_PROPS);
    }
    this.settingsTrigger()?.nativeElement.focus({preventScroll: true});
    this.toolbarState().setCollapsed(false);
    this.popup.activePanel = 'settings';
    this.cdr.markForCheck();
    this.layoutChange.emit();
  }
  closeSettings(event?: Event): void {
    event?.preventDefault(); event?.stopPropagation();
    if (!this.panelOpen) return;
    const trigger = this.settingsOpen ? this.settingsTrigger() : this.layoutTrigger();
    trigger?.nativeElement.focus({preventScroll: true});
    this.popup.close();
    this.cdr.markForCheck();
    this.layoutChange.emit();
  }
  protected onEscape(event: Event): void {
    // 子设置面板可能已同步取消；在稳定的工具栏 host 消费同一次 Escape。
    if (event.target instanceof Element && event.target.closest('.object-format__panel')) this.closeSettings(event);
  }
  protected applyDateSettings(patch: Partial<DateCardModel['props']>): void {
    const date = this.dateBlock;
    if (date && this.writable && this.dateDraft === hasDraftProps(date.meta) && Object.keys(patch).length) {
      date.doc.crud.undoManager.stopCapturing();
      date.doc.crud.transact(() => {
        if (this.dateDraft) date.updateMeta(Object.fromEntries(Object.entries(patch).map(([key, value]) =>
          [draftPropMetaKey(key), value ?? (date.props[key] ? '' : null)])));
        else date.updateProps(patch);
      });
      date.doc.crud.undoManager.stopCapturing();
    }
    this.closeSettings();
  }
}
