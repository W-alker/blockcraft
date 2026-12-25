import {
  ChangeDetectionStrategy,
  ChangeDetectorRef,
  Component,
  ElementRef,
  inject,
  output,
  input
} from "@angular/core";
import { CsButtonComponent } from "@cses/ui/button";
import { CsEmptyComponent } from "@cses/ui/empty";
import {IMentionData, MentionType} from "../types";

const MENTION_TABS: {
  label: string,
  type: MentionType
}[] = [
  {
    label: '人员',
    type: 'user'
  },
  {
    label: '文档',
    type: 'doc'
  }
]

@Component({
  selector: 'mention-dialog',
  templateUrl: './mention-dialog.html',
  styleUrls: ['./mention-dialog.scss'],
  imports: [
    CsButtonComponent,
    CsEmptyComponent,
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: {
    '[style.top.px]': 'top()',
    '[style.left.px]': 'left()',
    '(mousedown)': 'mousedown($event)',
  }
})
export class MentionDialog {
  private elementRef = inject<ElementRef<HTMLElement>>(ElementRef);
  public readonly cdr = inject(ChangeDetectorRef);

  readonly top = input(0);

  readonly left = input(0);

  readonly list = input<IMentionData[]>([]);

  readonly tabChange = output<MentionType>()
  readonly confirm = output<IMentionData>()
  readonly close = output<boolean>()

  protected readonly MENTION_TABS = MENTION_TABS

  mousedown(event: MouseEvent) {
    event.stopPropagation()
    event.preventDefault()
  }


  activeTabIndex = 0
  protected selectIndex = 0

  moveSelect(direction: 'up' | 'down') {
    if (direction === 'up') {
      this.selectIndex = Math.max(0, this.selectIndex - 1)
    } else {
      this.selectIndex = Math.min(this.list().length - 1, this.selectIndex + 1)
    }
    this.elementRef.nativeElement.querySelector('.mention-dialog__content__item.active')?.scrollIntoView({block: 'center'})
    this.cdr.detectChanges()
  }

  ngOnInit() {
    this.onTabChange(0)
  }

  onItemClick(e: MouseEvent) {
    e.preventDefault()
    e.stopPropagation()

    const target = e.target
    if (!(target instanceof HTMLElement)) return
    const itemElement = target.closest('.mention-dialog__content__item')
    if (!itemElement) return
    const item = this.list().find(i => i.id === itemElement.getAttribute('data-id'))
    if (!item) return;
    this.confirm.emit(item)
  }

  onSure() {
    const list = this.list();
    if (!list.length) return
    this.confirm.emit(list[this.selectIndex])
  }

  onTabChange(index: number) {
    this.activeTabIndex = index
    this.selectIndex = 0
    this.tabChange.emit(MENTION_TABS[index].type)
  }

  moveTab(direction: 'prev' | 'next') {
    const offset = direction === 'prev' ? -1 : 1
    const nextIndex = (this.activeTabIndex + offset + MENTION_TABS.length) % MENTION_TABS.length
    this.onTabChange(nextIndex)
    this.cdr.detectChanges()
  }

  ngOnDestroy() {
    this.close.emit(true)
  }

}
