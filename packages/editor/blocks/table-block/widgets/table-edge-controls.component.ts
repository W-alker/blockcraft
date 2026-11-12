import {ChangeDetectionStrategy, ChangeDetectorRef, Component, Input, ViewChild, ViewContainerRef} from '@angular/core'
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
  selector: 'bc-table-edge-controls', standalone: true,
  imports: [TableRowBarComponent, TableColBarComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './table-edge-controls.component.html',
  styleUrl: './table-edge-controls.component.scss',
  host: {'contenteditable': 'false', 'data-bc-native-input': 'true',
    '(mouseenter)': 'table.keepEdgeHover()', '(mouseleave)': 'table.releaseEdgeHover()'},
})
export class TableEdgeControlsComponent {
  @Input({required: true}) table!: BlockCraft.IBlockComponents['table']
  @ViewChild('controller', {read: ViewContainerRef, static: true}) private controllerContainer!: ViewContainerRef
  private controllerRef?: ReturnType<BlockControllerPlugin['createBlockHandle']>
  @ViewChild(TableRowBarComponent, {static: true}) rowBar!: TableRowBarComponent
  @ViewChild(TableColBarComponent, {static: true}) colBar!: TableColBarComponent
  view: TableEdgeView = {row: null, col: null, cell: null, addRow: null, addCol: null,
    controller: null,
    rowIndex: null, colIndex: null, rowRange: [-1,-1], colRange: [-1,-1], menuKind: null, menuOpen: false}
  constructor(private readonly cdr: ChangeDetectorRef) {}
  update(view: TableEdgeView) {
    this.view = view
    const plugin = this.table.doc.plugins.find(plugin => plugin.name === 'block-controller') as BlockControllerPlugin | undefined
    if (view.controller && plugin?.createBlockHandle) {
      this.controllerRef ??= plugin.createBlockHandle(this.table, this.controllerContainer)
      this.controllerRef.setInput('activeBlock', this.table)
    } else if (this.controllerRef) {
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
