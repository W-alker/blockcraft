import { ChangeDetectionStrategy, Component, computed, ElementRef, input, linkedSignal, output, viewChild } from "@angular/core";

@Component({
  selector: "rename-input-pad",
  template: `
    <div class="input-wrapper" [class.is-error]="isError()">
      <input placeholder="输入文件名" [value]="displayValue()" (keydown.enter)="$event.preventDefault(); onSubmit()"
             (keydown.escape)="cancel.emit()"
             #inputEle/>
      <span>{{ '.' + suffix() }}</span>
    </div>

    <i class="bc_icon bc_xuanzhong icon-confirm" (mousedown)="$event.preventDefault(); onSubmit()"></i>
  `,
  styles: [`
    :host {
      width: 300px;
      display: flex;
      align-items: center;
      gap: var(--bc-padding-md);
      border-radius: 4px;
      border: 1px solid var(--bc-border-color);
      background: var(--bc-bg-primary);
      box-shadow: var(--bc-shadow-md);
      font-size: 14px;
      color: #333;
      padding: var(--bc-padding-lg);

      .input-wrapper {
        flex: 1;
        display: flex;
        align-items: flex-end;
        gap: 8px;
        border-radius: 4px;
        border: 1px solid var(--bc-border-color);
        padding: 4px 8px;
        margin: 0;
        color: var(--bc-color);

        &:focus-within {
          border-color: var(--bc-active-color);
        }

        &.is-error {
          border-color: var(--bc-error-color) !important;
        }

        > input {
          width: 100%;
          outline: none;
          margin: 0;
          border: none;
          background: none;
        }

        > span {
          color: var(--bc-color-lighter);
          font-size: 14px;
        }
      }

      .icon-confirm {
        display: flex;
        align-items: center;
        justify-content: center;
        width: 24px;
        height: 24px;
        font-size: 20px;
        color: var(--bc-color-light);
        cursor: pointer;
        border-radius: 4px;

        &:hover {
          background-color: var(--bc-bg-hover);
        }
      }
    }
  `],
  changeDetection: ChangeDetectionStrategy.OnPush
})
export class RenameInputPad {
  readonly value = input<string>('');

  protected readonly displayValue = computed(() => {
    const raw = this.value();
    const point = raw.lastIndexOf('.');
    return point ? raw.substring(0, point) : raw;
  });

  readonly suffix = computed(() => {
    const raw = this.value();
    return raw ? (raw.split('.').pop() || '') : '';
  });

  readonly isError = linkedSignal(() => {
    this.value();
    return false;
  });

  readonly valueChange = output<string>();

  readonly cancel = output<void>();

  readonly inputEle = viewChild<unknown, ElementRef<HTMLInputElement>>('inputEle', { read: ElementRef });

  focus() {
    this.inputEle()!.nativeElement.focus()
  }

  onSubmit() {
    const value = this.inputEle()!.nativeElement.value;
    if (!value) {
      this.isError.set(true);
      return;
    }

    this.valueChange.emit(value + '.' + this.suffix());
  }
}
