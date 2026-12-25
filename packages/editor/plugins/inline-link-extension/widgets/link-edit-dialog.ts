import { ChangeDetectionStrategy, Component, ElementRef, input, linkedSignal, output, signal, viewChild } from "@angular/core";
import {FormsModule} from "@angular/forms";
import { CsButtonComponent } from "@cses/ui/button";
import {isUrl} from "../../../global";

@Component({
  selector: 'div.float-edit-dialog',
  template: `
    <div class="input-group" style="margin-bottom: 8px">
      <span>文本</span>
      <input type="text" placeholder="请输入标题" [ngModel]="updatedText()" (ngModelChange)="updatedText.set($event)"
             [class.error]="titleError()" #titleInput (keyup.enter)="onUpdate()"
             (keydown.tab)="titleInput.focus()" (keydown.escape)="close.emit()">
    </div>
    <div class="input-group">
      <span>地址</span>
      <input type="text" placeholder="请输入地址" [ngModel]="updatedHref()" (ngModelChange)="updatedHref.set($event)" [class.error]="urlError()"
              #urlInput (keyup.enter)="onUpdate()" (keydown.escape)="close.emit()">
      <button cs-button csType="primary" csSize="sm" (click)="onUpdate()">确定</button>
    </div>
  `,
  styles: [`
    :host {
      display: block;
      padding: 12px;
      width: 400px;
      max-width: calc(100vw - 24px);
      box-sizing: border-box;
      border-radius: 4px;
      border: 1px solid var(--bc-border-color);
      background: var(--bc-bg-primary);
      box-shadow: var(--bc-shadow-md);
      font-size: 14px;
      color: var(--bc-color);

      .input-group {
        width: 100%;
        display: flex;
        align-items: center;
        gap: 8px;
        min-width: 0;

        > input {
          flex: 1;
          min-width: 0;
          padding: 8px;
          border-radius: 4px;
          border: 1px solid var(--bc-border-color);
          outline: none;
          background: unset;
          overflow: hidden;
          text-overflow: ellipsis;

          &:focus {
            border-color: var(--bc-active-color);
          }

          &.error {
            border-color: var(--bc-error-color);
          }
        }
      }
    }
  `],
  imports: [
    CsButtonComponent,
    FormsModule,
  ],
  changeDetection: ChangeDetectionStrategy.OnPush
})
export class LinkEditFloatDialog {
  readonly text = input.required<string>()
  readonly href = input.required<string>()

  readonly close = output<void>()
  readonly update = output<{text:string, href:string}>()

  readonly titleInput = viewChild<unknown, ElementRef<HTMLInputElement>>('titleInput', { read: ElementRef })
  readonly urlInput = viewChild<unknown, ElementRef<HTMLInputElement>>('urlInput', { read: ElementRef })

  protected readonly titleError = signal(false)
  protected readonly urlError = signal(false)
  protected readonly updatedText = linkedSignal(() => this.text())
  protected readonly updatedHref = linkedSignal(() => this.href())

  focus() {
    this.titleInput()?.nativeElement.focus()
  }

  verifyText() {
    this.titleError.set(!this.updatedText())
  }

  verifyUrl() {
    this.urlError.set(!isUrl(this.updatedHref()))
  }

  onClose() {
    this.close.emit()
  }

  onUpdate() {
    this.verifyUrl()
    this.verifyText()
    if (this.titleError()) return this.titleInput()!.nativeElement.focus()
    if (this.urlError()) return this.urlInput()!.nativeElement.focus()
    this.update.emit({
      text: this.updatedText(),
      href: this.updatedHref()
    })
  }

}
