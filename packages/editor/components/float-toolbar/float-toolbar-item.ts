import { ChangeDetectionStrategy, Component, ElementRef, inject, Input } from '@angular/core';
import { CsIconComponent, CsIconRegistry } from '@cses/ui/icon';
import {registerBlockCraftIcons} from '@ccc/blockcraft/components/svg-icon';

@Component({
  selector: 'bc-float-toolbar-item',
  template: `
    @if (svgIcon) {
      <cs-icon class="bc-toolbar-svg-icon" [csType]="svgIcon" useSvg [attr.data-bc-svg-icon]="svgIcon"></cs-icon>
    } @else if (icon) {
      <i [class]="['bc_icon',icon]"></i>
    }
    <ng-content></ng-content>
    @if (expandable) {
      <i class="bc_icon bc_xiajaintou dropdown"></i>
    }
  `,
  styles: [`
    .bc-toolbar-svg-icon {
      width: 1em;
      height: 1em;
      flex: none;
      vertical-align: middle;
      overflow: visible;
    }
  `],
  imports: [CsIconComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: {
    '[class.active]': 'active',
    '[class.disabled]': 'disabled',
  }
})
export class BcFloatToolbarItemComponent {
  private readonly el = inject<ElementRef<HTMLElement>>(ElementRef);

  private readonly iconRegistry = inject(CsIconRegistry, {optional: true});

  @Input()
  name!: string;

  @Input()
  value!: any;

  @Input() icon?: string;
  @Input() svgIcon?: string;

  @Input()
  active?: boolean = false;

  @Input()
  disabled?: boolean = false;

  @Input()
  expandable = false;

  constructor() {
    registerBlockCraftIcons(this.iconRegistry);
  }

  get hostEle() {
    return this.el.nativeElement
  }
}
