import {NgComponentOutlet} from '@angular/common';
import {A11yModule, CdkTrapFocus} from '@angular/cdk/a11y';
import { AfterViewInit, ChangeDetectionStrategy, Component, computed, effect, ElementRef, inject, input, linkedSignal, OnDestroy, untracked, viewChild, output } from '@angular/core';
import { CsButtonComponent } from '@cses/ui/button';
import { CsColorPickerComponent } from '@cses/ui/color-picker';
import { CsInputNumberComponent } from '@cses/ui/input-number';
import { CsOptionComponent, CsSelectComponent } from '@cses/ui/select';
import {TYPOGRAPHY_FONT_FAMILIES} from '../../../framework/block-std/typography/core';
import {defineBorderConfigs} from '../kernel/material-border.util';
import {materialStyleFixedSize} from '../kernel/material-styles.util';
import {DATE_CARD_STYLES} from './date-card.styles';
import {dateCardFonts, storeDateCardFont, type DateCardFontRole} from './date-card-typography';
import {readDateCardLook} from './date-card-look.util';
import {partsOf} from './date-card-parts.util';
import type {DateCardModel} from './date-card-render.component';

type Props = DateCardModel['props'];

/** 独立于宿主侧栏；只在确认时提交改过的字段，预览不产生撤销记录。 */
@Component({
    selector: 'bc-date-card-settings', 
    changeDetection: ChangeDetectionStrategy.OnPush,
    imports: [NgComponentOutlet, CsColorPickerComponent, CsSelectComponent, CsOptionComponent, CsInputNumberComponent, CsButtonComponent, A11yModule],
    host: {contenteditable: 'false', '(keydown.escape)': 'cancel.emit()'},
    templateUrl: './date-card-settings.component.html',
    styleUrl: './date-card-settings.component.scss'
})
export class DateCardSettingsComponent implements AfterViewInit, OnDestroy {
    private readonly element = inject<ElementRef<HTMLElement>>(ElementRef);
    private readonly focusTrap = viewChild.required(CdkTrapFocus);
    private previouslyFocusedElement: HTMLElement | null = null;
    private focusFrame: number | null = null;
    private destroyed = false;
    private readonly dirty = new Set<string>();
    readonly props = input<Props>({});
    protected readonly value = linkedSignal<Props>(() => ({...this.props()}));
    private readonly initialStyle = computed(() => DATE_CARD_STYLES.resolve(this.props().style).id);
    private readonly _resetDirtyEffect = effect(() => {
        this.props();
        untracked(() => this.dirty.clear());
    });
    readonly scale = input(1);
    readonly returnFocusTo = input<HTMLElement | null>(null);
    readonly apply = output<Partial<Props>>();
    readonly cancel = output<void>();
    ngAfterViewInit(): void {
        this.destroyed = false;
        this.previouslyFocusedElement = this.returnFocusTo() ?? (this.element.nativeElement.ownerDocument.activeElement as HTMLElement | null);
        this.focusInitialWhenVisible();
    }
    ngOnDestroy(): void {
        this.destroyed = true;
        if (this.focusFrame !== null) {
            this.element.nativeElement.ownerDocument.defaultView?.cancelAnimationFrame(this.focusFrame);
            this.focusFrame = null;
        }
        // CDK 自动恢复使用普通 focus()，会把编辑宿主滚到顶部。
        // 保留原来的焦点归属，关闭设置时不触发浏览器滚动。
        const returnFocusTo = this.returnFocusTo();
        const restoreTarget = returnFocusTo?.isConnected ? returnFocusTo : this.previouslyFocusedElement;
        if (restoreTarget?.isConnected) {
            restoreTarget.focus({preventScroll: true});
        }
        this.previouslyFocusedElement = null;
    }
    private focusInitialWhenVisible(): void {
        const host = this.element.nativeElement;
        const view = host.ownerDocument.defaultView;
        const target = host.querySelector<HTMLElement>('[cdkFocusInitial], button') ?? host;
        const isVisible = () => host.isConnected && getComputedStyle(target).visibility === 'visible';
        const attempt = (remainingFrames: number) => {
            if (this.destroyed) return;
            if (isVisible() && this.focusTrap().focusTrap.focusInitialElement({preventScroll: true})) {
                return;
            }
            if (!view || remainingFrames <= 0) return;
            this.focusFrame = view.requestAnimationFrame(() => {
                this.focusFrame = null;
                attempt(remainingFrames - 1);
            });
        };
        attempt(16);
    }
    protected readonly styles = DATE_CARD_STYLES.all;
    protected readonly families = TYPOGRAPHY_FONT_FAMILIES;
    protected readonly borders = defineBorderConfigs()[0].options!;
    protected readonly colors = [
        {key: 'fg' as const, label: '文字 / 主色'},
        {key: 'bg' as const, label: '背景色'},
        {key: 'bc' as const, label: '边框色'}
    ];
    protected readonly look = computed(() => readDateCardLook(this.value()));
    protected readonly parts = computed(() => partsOf(this.value().date));
    protected readonly previewSize = computed(() => materialStyleFixedSize(this.look().style, this.value().format));
    // 缩略预览只缩放浮层内部，不参与卡片几何或字号持久化。
    protected readonly previewFit = computed(() => {
        const size = this.previewSize();
        const scale = Math.min(84 / size.width, 108 / size.height, 1);
        return {width: size.width * scale, height: size.height * scale, scale};
    });
    protected readonly fonts = computed(() => dateCardFonts(this.value().style, this.value(), this.value().format).filter(font => font.visible));
    protected get fontScale(): number { return this.look().style.id === this.initialStyle() ? this.scale() : 1; }
    protected displaySize(size: number): number { return Math.round(size * this.fontScale * 10) / 10; }
    protected set(key: string, value: unknown): void {
        if (value !== null && typeof value !== 'string') return;
        this.dirty.add(key);
        this.value.update(props => ({...props, [key]: value || null}));
    }
    protected setSize(role: DateCardFontRole, size: number | null): void {
        if (size === null) return;
        if (!Number.isFinite(size) || size < 4 || size > 512) return;
        const patch = storeDateCardFont(this.value().style, this.value(), role, size / this.fontScale);
        for (const [key, value] of Object.entries(patch)) this.set(key, value);
    }
    protected resetFonts(): void { this.set(this.fonts()[0].key, null); }
    protected resetColors(): void { for (const color of this.colors) this.set(color.key, null); }
    protected confirm(): void {
        this.apply.emit(Object.fromEntries([...this.dirty].map(key => [key, this.value()[key]])));
    }
}
