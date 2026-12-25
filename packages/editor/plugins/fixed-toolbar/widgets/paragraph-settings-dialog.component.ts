import {PARAGRAPH_ALIGNMENT_OPTIONS} from '../../paragraph-alignment-options';
import {paragraphAlignmentStyles} from '../../../framework/block-std/typography';
import {normalizeParagraphDecoration, paragraphDecorationStyles, ParagraphDecoration, decorationLengthMode, decorationLengthValue} from '../../../blocks/paragraph-block/decoration';
import {FormsModule} from "@angular/forms";
import {
  afterNextRender,
  type AfterRenderRef,
  ChangeDetectionStrategy,
  Component,
  ElementRef,
  Injector,
  inject,
  signal,
  computed,
} from "@angular/core";
import { CsColorPickerComponent } from "@cses/ui/color-picker";
import { CsInputNumberComponent } from "@cses/ui/input-number";
import { CS_MODAL_DATA } from "@cses/ui/modal";
import { CsOptionComponent, CsSelectComponent } from "@cses/ui/select";
import {
  normalizeParagraphSpacing,
  normalizeParagraphFirstLineIndent,
  normalizeParagraphHangingIndent,
  normalizeTypographyLineHeight,
  resolveParagraphSpecialIndent,
  type ParagraphSpecialIndentMode,
} from "../../../framework";
import type {
  ParagraphSettingsDialogData,
  ParagraphSettingsDialogResult,
} from "./typography-settings-dialog.types";

type ParagraphAlign = NonNullable<ParagraphSettingsDialogData["align"]>;
type LineHeightMode = 'default' | 'single' | 'one-half' | 'double' | 'multiple' | null;
const lineHeightModeFor = (value: number | null | undefined): LineHeightMode =>
  value === undefined ? null : value === null ? 'default' : value === 1 ? 'single' :
    value === 1.5 ? 'one-half' : value === 2 ? 'double' : 'multiple';
const isMixedProp = (obj: object, key: string): boolean =>
  Object.prototype.hasOwnProperty.call(obj, key) && (obj as Record<string, unknown>)[key] === undefined;

@Component({
  selector: "bc-paragraph-settings-dialog",
  imports: [
    FormsModule,
    CsColorPickerComponent,
    CsInputNumberComponent,
    CsOptionComponent,
    CsSelectComponent,
  ],
  templateUrl: "./paragraph-settings-dialog.component.html",
  styleUrl: "./paragraph-settings-dialog.component.scss",
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: {contenteditable: "false"},
})
export class ParagraphSettingsDialogComponent {
  private readonly data = inject(CS_MODAL_DATA) as ParagraphSettingsDialogData;
  private readonly host = inject(ElementRef) as ElementRef<HTMLElement>;
  private readonly injector = inject(Injector);
  private readonly dirty = new Set<string>();
  private focusRenderRef?: AfterRenderRef;
  protected readonly lengthMode = decorationLengthMode;
  protected readonly lengthValue = decorationLengthValue;
  protected readonly allowDecoration = this.data.allowDecoration ?? false;
  protected readonly allowTextSettings = this.data.allowTextSettings ?? true;
  protected readonly allowFirstLineIndent =
    (this.data.allowFirstLineIndent ?? this.allowTextSettings) && this.allowTextSettings;
  protected readonly selectedTab = signal<'spacing' | 'decoration'>('spacing');
  protected selectTab(tab: 'spacing' | 'decoration', focus = false): void {
    if (tab === 'decoration' && !this.allowDecoration) return;
    this.selectedTab.set(tab);
    if (focus) this.host.nativeElement.querySelector<HTMLElement>(`[data-paragraph-tab="${tab}"]`)?.focus();
  }
  protected onTabKeydown(event: KeyboardEvent): void {
    if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return;
    event.preventDefault();
    this.selectTab(event.key === 'Home' ? 'spacing' : event.key === 'End' ? 'decoration' :
      this.selectedTab() === 'spacing' ? 'decoration' : 'spacing', true);
  }
  protected readonly decoration = signal(normalizeParagraphDecoration(this.data.decoration));
  protected readonly decorationStyle = computed(() => paragraphDecorationStyles(this.decoration(), this.align()));
  protected readonly positions = [
    {value: 'none', label: '无装饰'}, {value: 'after', label: '右侧横线'},
    {value: 'before', label: '左侧横线'}, {value: 'both', label: '两侧横线'},
    {value: 'above', label: '上方横线'}, {value: 'below', label: '下方横线'},
  ];
  protected readonly lineStyles = ['solid', 'dashed', 'dotted', 'double'];
  protected readonly lineLabels = ['实线', '虚线', '点线', '双线'];
  protected readonly sides = [{key: 'before' as const, label: '前侧'}, {key: 'after' as const, label: '后侧'}];
  protected setDecoration(key: keyof ParagraphDecoration, value: unknown): void {
    this.decoration.set(value === 'none' ? null : normalizeParagraphDecoration({
      ...(this.decoration() ?? {position: 'after'}), [key]: value,
    }));
    this.dirty.add('decoration');
  }
  protected setDecorationLength(side: 'before' | 'after', key: 'mode' | 'value', value: unknown): void {
    const current = this.decoration()?.[side];
    const mode = key === 'mode' ? value : decorationLengthMode(current);
    const amount = key === 'value' ? Number(value) : decorationLengthValue(current);
    this.setDecoration(side, mode === 'auto' ? 'auto' : `${amount}${mode === 'px' ? 'px' : '%'}`);
  }

  protected readonly alignOptions = PARAGRAPH_ALIGNMENT_OPTIONS;
  protected readonly align = signal<ParagraphAlign>(this.data.align ?? "left");
  private readonly initialIndent = resolveParagraphSpecialIndent(this.data.paragraph);
  private readonly fliInitiallyMixed = isMixedProp(this.data.paragraph, 'fli');
  private readonly hiInitiallyMixed = isMixedProp(this.data.paragraph, 'hi');
  private readonly fliInitiallyPresentOrMixed =
    this.fliInitiallyMixed || (normalizeParagraphFirstLineIndent(this.data.paragraph.fli) ?? 0) > 0;
  private readonly hiInitiallyPresentOrMixed =
    this.hiInitiallyMixed || (normalizeParagraphHangingIndent(this.data.paragraph.hi) ?? 0) > 0;
  protected readonly specialIndent = signal<number | null>(
    this.initialIndent.mode === 'none'
      ? normalizeParagraphFirstLineIndent(this.data.paragraph.fli)
      : this.initialIndent.amount,
  );
  protected readonly indentMode = signal<ParagraphSpecialIndentMode | null>(
    this.fliInitiallyMixed || this.hiInitiallyMixed ? null : this.initialIndent.mode,
  );
  protected get indentValue(): number | null {
    return this.indentMode() === null ? null : this.specialIndent() || 2;
  }
  protected get previewIndent(): string {
    if (!this.allowFirstLineIndent) return '0em';
    const mode = this.indentMode();
    const amount = this.specialIndent() ?? 2;
    return mode === 'first-line' ? `${amount}em` : mode === 'hanging' ? `-${amount}em` : '0em';
  }
  protected get previewHangingIndent(): string | null {
    if (!this.allowFirstLineIndent || this.indentMode() !== 'hanging') return null;
    return `${this.specialIndent() ?? 2}em`;
  }
  protected setIndentMode(value: unknown): void {
    if (value !== 'none' && value !== 'first-line' && value !== 'hanging') return;
    this.indentMode.set(value);
    if ((value === 'first-line' || value === 'hanging') && !this.specialIndent()) this.specialIndent.set(2);
    this.dirty.add('indent');
  }
  protected setIndent(value: unknown): void {
    const indent = this.indentMode() === 'hanging'
      ? normalizeParagraphHangingIndent(value)
      : normalizeParagraphFirstLineIndent(value);
    if (indent === null) return;
    this.specialIndent.set(indent);
    this.indentMode.set(
      indent === 0 ? 'none' : this.indentMode() === 'hanging' ? 'hanging' : 'first-line',
    );
    this.dirty.add('indent');
  }
  protected readonly spaceBefore = signal<number | null>(
    this.data.paragraph.psb ?? null,
  );
  protected readonly spaceAfter = signal<number | null>(
    this.data.paragraph.psa ?? null,
  );
  protected readonly lineHeight = signal<number | null>(
    this.data.paragraph.lh ?? null,
  );

  private readonly spaceBeforeInitiallyMixed = this.data.paragraph.psb === undefined;
  private readonly spaceAfterInitiallyMixed = this.data.paragraph.psa === undefined;

  protected get spaceBeforeValue(): number | null {
    if (this.spaceBeforeInitiallyMixed && !this.dirty.has("psb")) return null;
    return this.spaceBefore() ?? 0;
  }

  protected get spaceAfterValue(): number | null {
    if (this.spaceAfterInitiallyMixed && !this.dirty.has("psa")) return null;
    return this.spaceAfter() ?? this.data.defaults.spaceAfter;
  }

  protected readonly lineHeightMode = signal<LineHeightMode>(lineHeightModeFor(this.data.paragraph.lh));
  protected get lineHeightAmount(): number | null {
    return this.lineHeightMode() === null ? null : this.lineHeight() ?? this.data.defaults.lineHeight;
  }
  protected setLineHeightMode(value: unknown): void {
    if (value === 'default') this.setLineHeight(null);
    else if (value === 'single') this.setLineHeight(1);
    else if (value === 'one-half') this.setLineHeight(1.5);
    else if (value === 'double') this.setLineHeight(2);
    else if (value === 'multiple') {
      this.setLineHeight(this.lineHeight() ?? this.data.defaults.lineHeight);
      this.lineHeightMode.set('multiple');
    }
  }
  protected setLineHeightAmount(value: unknown): void {
    if (this.lineHeightMode() !== 'multiple' || normalizeTypographyLineHeight(value) === null) return;
    this.setLineHeight(value);
    this.lineHeightMode.set('multiple');
  }

  protected get defaultLineHeightLabel(): string {
    return `文档默认（${this.data.defaults.lineHeight} 倍）`;
  }

  protected get mixedNumberPlaceholder(): string {
    return "多种值";
  }

  protected get previewAlignment() {
    return paragraphAlignmentStyles(this.align());
  }

  protected get previewLineHeight(): string {
    return `${this.lineHeight() ?? this.data.defaults.lineHeight}`;
  }

  protected get previewSpaceBefore(): string {
    return `${this.spaceBefore() ?? 0}pt`;
  }

  protected get previewSpaceAfter(): string {
    return `${this.spaceAfter() ?? this.data.defaults.spaceAfter}pt`;
  }

  protected setAlign(value: unknown): void {
    const option = this.alignOptions.find(item => item.value === value);
    if (!option) return;
    this.align.set(option.value);
    this.dirty.add("textAlign");
  }

  protected setSpacing(key: "psb" | "psa", value: unknown): void {
    const normalized = value === null ? null : normalizeParagraphSpacing(value);
    (key === "psb" ? this.spaceBefore : this.spaceAfter).set(normalized);
    this.dirty.add(key);
  }

  protected setLineHeight(value: unknown): void {
    this.lineHeight.set(
      value === null
        ? null
        : normalizeTypographyLineHeight(value),
    );
    this.lineHeightMode.set(lineHeightModeFor(this.lineHeight()));
    this.dirty.add("lh");
  }

  focusTarget(): void {
    this.focusRenderRef?.destroy();
    this.focusRenderRef = afterNextRender(() => {
      this.focusRenderRef = undefined;
      const field = this.host.nativeElement.querySelector<HTMLElement>(
        `[data-setting-field="${this.data.target}"]`,
      );
      if (!field) return;
      field.scrollIntoView({block: "nearest"});
      const focusable = field.querySelector<HTMLElement>(
        "input,button,[tabindex]:not([tabindex='-1'])",
      ) ?? field.querySelector<HTMLElement>("cs-select,cs-input-number,cs-segmented") ?? field;
      focusable.focus();
    }, {injector: this.injector});
  }

  buildResult(): ParagraphSettingsDialogResult {
    const patch: ParagraphSettingsDialogResult["patch"] = {};
    if (this.allowTextSettings && this.dirty.has("textAlign")) {
      const align = this.align();
      patch.textAlign = align === "left" ? null : align;
    }
    if (this.allowTextSettings && this.dirty.has("lh")) patch.lh = this.lineHeight();
    if (this.allowFirstLineIndent && this.dirty.has('indent')) {
      const mode = this.indentMode();
      if (mode === 'hanging') {
        patch.hi = this.specialIndent();
        if (this.fliInitiallyPresentOrMixed) patch.fli = null;
      } else if (mode === 'first-line') {
        patch.fli = this.specialIndent();
        if (this.hiInitiallyPresentOrMixed) patch.hi = null;
      } else if (mode === 'none') {
        if (this.fliInitiallyPresentOrMixed || !this.hiInitiallyPresentOrMixed) patch.fli = null;
        if (this.hiInitiallyPresentOrMixed) patch.hi = null;
      }
    }
    if (this.dirty.has("psb")) {
      patch.psb = this.spaceBefore() === 0 ? null : this.spaceBefore();
    }
    if (this.dirty.has("psa")) patch.psa = this.spaceAfter();
    if (this.allowDecoration && this.dirty.has('decoration')) patch.decoration = this.decoration();
    return {patch};
  }
}
