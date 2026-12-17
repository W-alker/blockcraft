import { ChangeDetectionStrategy, ChangeDetectorRef, Component, Input, OnDestroy, inject, output } from "@angular/core";
import { BcFloatToolbarComponent, BcFloatToolbarItemComponent } from "../../../components";
import { nextTick } from "../../../global";

const ORDER_MODE_LIST = [
  {
    name: 'continue',
    value: 'continue',
    label: '继续编号'
  },
  {
    name: 'reset',
    value: 'reset',
    label: '重新编号'
  },
  {
    name: 'recalculate',
    value: 'recalculate',
    label: '重新计算'
  }
]

@Component({
  selector: "ordered-prefix-toolbar",
  template: `
    <bc-float-toolbar direction="column" (onItemClick)="onItemClicked($event)">
      @for (item of ORDER_MODE_LIST; track item.value) {
        <bc-float-toolbar-item [name]="item.name"  [disabled]="item.value === activeMode">
          {{ item.label }}
        </bc-float-toolbar-item>
      }
    </bc-float-toolbar>
  `,
  imports: [
    BcFloatToolbarItemComponent,
    BcFloatToolbarComponent
  ],
  changeDetection: ChangeDetectionStrategy.OnPush
})
export class OrderedPrefixToolbar implements OnDestroy {
  private cdr = inject(ChangeDetectorRef);

  @Input()
  orderedBlock!: BlockCraft.IBlockComponents['ordered']

  @Input()
  isBlockAlive: (block: BlockCraft.BlockComponent) => boolean = () => true

  readonly onPropsChanged$ = output<BlockCraft.IBlockComponents['ordered']['props']>()

  protected ORDER_MODE_LIST = ORDER_MODE_LIST

  protected activeMode = 'continue'
  private _destroyed = false


  ngOnInit() {
    this._destroyed = false
    this.checkMode()
  }

  ngOnDestroy() {
    this._destroyed = true
  }

  checkMode() {
    if (!this.orderedBlock || !this.isBlockAlive(this.orderedBlock)) return
    this.activeMode = this.orderedBlock.props.start ? 'reset'
      : this.orderedBlock.props.continuePrevious === true ? 'continue' : ''
    this.cdr.markForCheck()
  }

  onItemClicked($event: BcFloatToolbarItemComponent) {
    const name = $event.name;
    if (this.activeMode === name) return
    if (!this.orderedBlock || !this.isBlockAlive(this.orderedBlock)) return
    switch (name) {
      case 'recalculate':
        break
      case 'reset':
        this.orderedBlock.updateProps({
          start: 1,
          continuePrevious: false,
          order: 0
        })
        break
      case 'continue':
        this.orderedBlock.updateProps({
          start: 0,
          continuePrevious: true
        })
        break
    }
    nextTick().then(() => {
      if (this._destroyed) return
      if (!this.orderedBlock || !this.isBlockAlive(this.orderedBlock)) return
      this.checkMode()
      this.onPropsChanged$.emit(this.orderedBlock.props)
    })
  }
}
