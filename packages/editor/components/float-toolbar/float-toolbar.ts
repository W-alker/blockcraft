import {
  ChangeDetectionStrategy,
  Component,
  contentChildren,
  ElementRef,
  inject,
  output,
  input
} from '@angular/core';
import { BcFloatToolbarItemComponent } from "./float-toolbar-item";

@Component({
  selector: 'bc-float-toolbar',
  template: `
    <div class="bc-float-toolbar__wrapper" [style]="styles()"
         [attr.data-direction]="direction()">
      <ng-content></ng-content>
    </div>
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: {
    '[style.padding.px]': 'gapAround()',
    '[attr.data-direction]': 'direction()',
    '(mousedown)': 'onMouseDown($event)',
  }
})
export class BcFloatToolbarComponent {
  private el = inject<ElementRef<HTMLElement>>(ElementRef);

  readonly gapAround = input(0);

  readonly direction = input<'row' | 'column'>('row');

  readonly styles = input<string>('');

  readonly onItemClick = output<BcFloatToolbarItemComponent>()

  readonly items = contentChildren(BcFloatToolbarItemComponent)


  ngAfterViewInit() {
  }

  timestamp: number = 0

  onMouseDown(event: MouseEvent) {
    event.stopPropagation()
    event.preventDefault()

    if (event.timeStamp - this.timestamp < 100) return;
    this.timestamp = event.timeStamp

    const target = event.target as Node | null
    if (!target) return
    const targetEle = target instanceof HTMLElement ? target : target.parentElement!
    const closetItem = targetEle.closest('bc-float-toolbar-item')
    if (!closetItem) return
    const item = this.items().find(i => i.hostEle === closetItem)
    if (!item) return
    this.onItemClick.emit(item)
  }
}
