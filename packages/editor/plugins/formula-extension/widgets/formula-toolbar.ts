import {
  AfterViewInit,
  ChangeDetectionStrategy,
  ChangeDetectorRef,
  Component,
  ElementRef,
  OnDestroy,
  inject,
  output,
  viewChild,
  input
} from "@angular/core";
import {CsButtonComponent} from "@cses/ui";
// @ts-ignore
import katex from 'katex';

@Component({
  selector: "div.formula-toolbar",
  template: `
    <div class="ft-container">
      <div class="ft-preview" #preview></div>
      <div class="ft-editor">
        <textarea #latexInput class="ft-input" aria-label="LaTeX 公式" [value]="latex"
          (input)="onInput($event)" (keydown.meta.enter)="onConfirm()"
          (keydown.control.enter)="onConfirm()"
          placeholder="输入 LaTeX 公式，如 E = mc^2" rows="3"></textarea>
        <div class="ft-footer">
          <span class="ft-hint">Ctrl + Enter 确认</span>
          <button cs-button csType="primary" csSize="sm" class="ft-btn" (click)="onConfirm()">确定</button>
        </div>
      </div>
    </div>
  `,
  styles: [`
    .ft-container {
      width: min(400px, calc(100vw - 24px));
      box-sizing: border-box;
      background: var(--bc-bg-primary);
      border-radius: 8px;
      border: 1px solid var(--bc-border-color);
      box-shadow: var(--bc-shadow-md);
      overflow: hidden;
    }
    .ft-preview {
      padding: 16px 20px;
      min-height: 48px;
      display: flex;
      align-items: center;
      justify-content: center;
      border-bottom: 1px solid var(--bc-border-color);
    }
    .ft-preview:empty::after {
      content: '公式预览';
      color: var(--bc-color-lighter);
      font-size: 13px;
      font-style: italic;
    }
    .ft-editor {
      background: var(--bc-bg-secondary);
    }
    .ft-input {
      display: block;
      width: 100%;
      padding: 10px 14px;
      border: none;
      outline: none;
      resize: none;
      background: transparent;
      color: var(--bc-color);
      font-family: Consolas, Monaco, 'Andale Mono', monospace;
      font-size: 13px;
      line-height: 1.6;
      box-sizing: border-box;
    }
    .ft-input::placeholder {
      color: var(--bc-color-lighter);
    }
    .ft-footer {
      display: flex;
      align-items: center;
      justify-content: space-between;
      padding: 6px 12px;
    }
    .ft-hint {
      font-size: 11px;
      color: var(--bc-color-lighter);
    }
  `],
  imports: [CsButtonComponent],
  changeDetection: ChangeDetectionStrategy.OnPush
})
export class FormulaBlockToolbar implements AfterViewInit, OnDestroy {
  private cdr = inject(ChangeDetectorRef);

  readonly block = input.required<BlockCraft.IBlockComponents['formula']>();
  readonly doc = input.required<BlockCraft.Doc>();
  readonly initialLatex = input('');
  readonly confirm = output<string>();

  readonly preview = viewChild<ElementRef<HTMLElement>>('preview');
  readonly latexInput = viewChild<ElementRef<HTMLTextAreaElement>>('latexInput');

  latex = '';
  private _destroyed = false;
  private _focusTimer: ReturnType<typeof setTimeout> | null = null;


  ngAfterViewInit() {
    this._destroyed = false;
    this.latex = this.initialLatex() || this.block()?.props?.latex || '';
    this.cdr.detectChanges();
    this.renderPreview();
    this._focusTimer = setTimeout(() => {
      this._focusTimer = null;
      if (this._destroyed) return;
      this.latexInput()?.nativeElement.focus();
      const len = this.latexInput()?.nativeElement.value.length || 0;
      this.latexInput()?.nativeElement.setSelectionRange(len, len);
    });
  }

  ngOnDestroy() {
    this._destroyed = true;
    if (this._focusTimer !== null) {
      clearTimeout(this._focusTimer);
      this._focusTimer = null;
    }
  }

  onInput(event: Event) {
    this.latex = (event.target as HTMLTextAreaElement).value;
    this.renderPreview();
  }

  onConfirm() {
    this.confirm.emit(this.latex);
  }

  private renderPreview() {
    if (!this.preview()?.nativeElement) return;
    const el = this.preview()!.nativeElement;
    if (!this.latex) { el.innerHTML = ''; return; }
    try {
      katex.render(this.latex, el, { displayMode: true, throwOnError: false, output: 'mathml' });
    } catch { el.textContent = this.latex; }
  }
}
