import { ChangeDetectionStrategy, Component, output, input } from '@angular/core';
import { CsButtonComponent } from '@cses/ui/button';
import { CsIconComponent } from '@cses/ui/icon';
import { CsTooltipDirective } from '@cses/ui/tooltip';

@Component({
  selector: 'bc-divider-toolbar',
  imports: [CsButtonComponent, CsIconComponent, CsTooltipDirective],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: {
    contenteditable: 'false',
    '(pointerdown)': '$event.stopPropagation()',
    '(mousedown)': '$event.stopPropagation()',
  },
  template: `
    <button type="button" cs-button csType="text" csSize="sm"
            aria-label="分割线样式" csTooltip="分割线样式" [csTooltipDisabled]="expanded()"
            [class.active]="expanded()" [attr.aria-expanded]="expanded()"
            (click)="toggle.emit()">
      <cs-icon csType="design" aria-hidden="true" />
    </button>
  `,
  styles: `
    :host{display:block;box-sizing:border-box;width:28px;padding:2px;border:1px solid var(--bc-float-toolbar-divider-color);border-radius:7px;background:var(--bc-float-toolbar-bg);box-shadow:var(--bc-fixed-toolbar-shadow);color:var(--bc-float-toolbar-item-color)}
    .cs-btn{display:flex;align-items:center;justify-content:center;box-sizing:border-box;width:22px;min-width:22px;height:22px;min-height:22px;padding:0;border-radius:4px;background:transparent;color:inherit}
    cs-icon{font-size:13px}
    .cs-btn:hover:not(:disabled){background:var(--bc-float-toolbar-item-hover-bg)}
    .cs-btn.active{background:var(--bc-active-color-lighter);color:var(--bc-active-color)}
    .cs-btn:focus-visible{outline:2px solid var(--bc-active-color);outline-offset:2px}
    @media(pointer:coarse){:host{width:42px;padding:3px}.cs-btn{width:34px;min-width:34px;height:34px;min-height:34px}cs-icon{font-size:14px}}
  `,
})
export class DividerToolbarComponent {
  readonly expanded = input(false);
  readonly toggle = output<void>();
}
