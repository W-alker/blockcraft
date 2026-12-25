import { ChangeDetectionStrategy, ChangeDetectorRef, Component, DestroyRef, inject, Input, OnInit, ViewContainerRef, output, viewChild } from '@angular/core'
import {takeUntilDestroyed} from '@angular/core/rxjs-interop'
import {EMPTY, filter, merge, Observable, Subscription} from 'rxjs'
import { CsIconComponent } from '@cses/ui/icon'
import { CsTooltipDirective } from '@cses/ui/tooltip'
import {TableRowBarComponent} from './table-row-bar.component'
import {TableColBarComponent} from './table-col-bar.component'
import type {BlockControllerPlugin} from '../../../plugins/block-controller'

type Point = {x: number; y: number}
export interface TableEdgeView {
  row: Point | null
  col: Point | null
  cell: Point | null
  addRow: Point | null
  addCol: Point | null
  controller: Point | null
  rowIndex: number | null
  colIndex: number | null
  rowRange: [number, number]
  colRange: [number, number]
  menuKind: 'cell' | 'cells' | 'row' | 'col' | null
  menuOpen: boolean
}

/** Private table UI projection. Geometry is viewport based; gestures remain table owned. */
@Component({
  selector: 'bc-table-edge-controls', 
  imports: [TableRowBarComponent, TableColBarComponent, CsIconComponent, CsTooltipDirective],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './table-edge-controls.component.html',
  styleUrl: './table-edge-controls.component.scss',
  host: {'contenteditable': 'false', 'data-bc-native-input': 'true',
    '(mouseenter)': 'table.keepEdgeHover()', '(mouseleave)': 'table.releaseEdgeHover()'},
})
export class TableEdgeControlsComponent implements OnInit {
  private readonly cdr = inject(ChangeDetectorRef);

  @Input({required: true}) table!: BlockCraft.IBlockComponents['table']
  private readonly _controllerContainerQuery = viewChild('controller', { read: ViewContainerRef })
  private get controllerContainer(): ViewContainerRef { return this._controllerContainerQuery()! }
  private controllerRef?: ReturnType<BlockControllerPlugin['createBlockHandle']>
  private controllerMenuSub?: Subscription
  private readonly destroyRef = inject(DestroyRef)
  readonly controllerMenuOpenChange = output<boolean>()
  private readonly _rowBarQuery = viewChild(TableRowBarComponent)
  get rowBar(): TableRowBarComponent { return this._rowBarQuery()! }
  private readonly _colBarQuery = viewChild(TableColBarComponent)
  get colBar(): TableColBarComponent { return this._colBarQuery()! }
  view: TableEdgeView = {row: null, col: null, cell: null, addRow: null, addCol: null,
    controller: null,
    rowIndex: null, colIndex: null, rowRange: [-1,-1], colRange: [-1,-1], menuKind: null, menuOpen: false}
  ngOnInit() {
    this.destroyRef.onDestroy(() => {
      this.controllerMenuSub?.unsubscribe()
      this.controllerMenuSub = undefined
    })
    merge(
      this.table.onPropsChange.pipe(filter(changes => changes.has('columnSizing'))),
      this.table.doc.interaction?.policyChanges$ ?? EMPTY,
    ).pipe(takeUntilDestroyed(this.destroyRef)).subscribe(() => this.cdr.markForCheck())
  }
  get isControllerMenuOpen(): boolean {
    return !!(this.controllerRef?.instance as {menuOpen?: boolean} | undefined)?.menuOpen
  }
  protected get showActions(): boolean {
    const {doc} = this.table
    return !doc.isReadonly
      && doc.interaction?.policy.plugins['tableToolbar']?.['enabled'] !== false
      && !doc.placement?.isAbsoluteObjectSelection?.(doc.selection.value)
  }
  protected fullscreen(event: MouseEvent) {
    event.stopPropagation()
    this.table.toggleFullscreen()
  }
  protected toggleAutoWidth(event: MouseEvent) {
    event.stopPropagation()
    this.table.setAutoColumnWidths(!this.table.isAutoColumnWidth)
  }
  update(view: TableEdgeView) {
    this.view = view
    const plugin = this.table.doc.plugins.find(plugin => plugin.name === 'block-controller') as BlockControllerPlugin | undefined
    if (view.controller && plugin?.createBlockHandle) {
      if (!this.controllerRef) {
        this.controllerRef = plugin.createBlockHandle(this.table, this.controllerContainer)
        this.controllerRef.setInput('preserveSpaceWhenHidden', true)
        this.controllerMenuSub?.unsubscribe()
        const menuOpenChange = (this.controllerRef.instance as {menuOpenChange?: Observable<boolean>} | undefined)?.menuOpenChange
        this.controllerMenuSub = menuOpenChange?.subscribe(open => this.controllerMenuOpenChange.emit(open))
      }
      this.controllerRef.setInput('activeBlock', this.table)
    } else if (this.controllerRef) {
      this.controllerMenuSub?.unsubscribe()
      this.controllerMenuSub = undefined
      this.controllerContainer.clear(); this.controllerRef = undefined
    }
    // Table selection cleanup may reset a mounted bar between identical hover
    // indexes. Re-project visibility even when Angular sees the same input.
    this.rowBar.visibleHandleIndex = view.rowIndex
    this.colBar.visibleHandleIndex = view.colIndex
    this.rowBar.changeDetectionRef.markForCheck()
    this.colBar.changeDetectionRef.markForCheck()
    this.cdr.markForCheck()
  }
}
