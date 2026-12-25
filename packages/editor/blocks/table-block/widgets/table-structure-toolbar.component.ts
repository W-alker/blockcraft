import {
  ChangeDetectionStrategy,
  ChangeDetectorRef,
  Component,
  ComponentRef,
  effect,
  Input,
  OnDestroy,
  OnInit,
  signal,
  untracked,
  viewChildren,
  inject,
} from '@angular/core'
import { Subject, Subscription } from 'rxjs'
import {OverlayRef} from '@angular/cdk/overlay'
import { CsIconComponent } from '@cses/ui/icon'
import { CsTooltipDirective } from '@cses/ui/tooltip'
import {getPositionWithOffset} from '../../../framework'
import {TableStructureSubmenuComponent} from './table-structure-submenu.component'
import { BUILTIN_BG_COLOR_LIST, BUILTIN_COLOR_LIST } from '../../../components/color-picker/const'
import type { ColorGroup } from '../../../components/color-picker/color-picker'
import { nextTick } from '../../../global'
import { TableCellBlockModel } from '../index'
import { mergeTableCells, unMergeTableCell } from '../callback'

type TableCell = BlockCraft.IBlockComponents['table-cell']

interface AlignItem {
  name: 'textAlign' | 'verticalAlign'
  value: string | undefined
  icon: string
  text: string
}

const HORIZON_ALIGN_LIST: AlignItem[] = [
  { name: 'textAlign', value: undefined, icon: 'bc_zuoduiqi', text: '左对齐' },
  { name: 'textAlign', value: 'center', icon: 'bc_juzhongduiqi', text: '居中对齐' },
  { name: 'textAlign', value: 'right', icon: 'bc_youduiqi', text: '右对齐' },
]

const VERTICAL_ALIGN_LIST: AlignItem[] = [
  { name: 'verticalAlign', value: 'top', icon: 'bc_dingbuduiqi', text: '顶部对齐' },
  { name: 'verticalAlign', value: 'middle', icon: 'bc_juzhongduiqi1', text: '垂直对齐' },
  { name: 'verticalAlign', value: 'bottom', icon: 'bc_dibuduiqi', text: '底部对齐' },
]

export type TableSelectionKind = 'cell' | 'cells' | 'row' | 'col'

@Component({
  selector: 'table-structure-toolbar',
  imports: [CsIconComponent, CsTooltipDirective],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: {
    'contenteditable': 'false', 'data-bc-native-input': 'true',
    '(pointerover)': 'onMenuHover($event)', '(mouseleave)': 'deferSubmenuClose()', '(scroll)': 'closeSubmenu()',
    '(mousedown)': 'onHostMouseDown($event)',
    '(keydown)': 'onMenuKeyDown($event)',
  },
  templateUrl: './table-structure-toolbar.component.html',
  styleUrl: './table-structure-toolbar.component.scss',
})
export class TableStructureToolbarComponent implements OnInit, OnDestroy {
  private readonly cdr = inject(ChangeDetectorRef);

  @Input({ required: true }) table!: BlockCraft.IBlockComponents['table']
  private readonly _rowIndex = signal(0)
  @Input({ required: true })
  set rowIndex(value: number) { this._rowIndex.set(value) }
  get rowIndex(): number { return this._rowIndex() }

  private readonly _rowCount = signal(1)
  @Input()
  set rowCount(value: number) { this._rowCount.set(value) }
  get rowCount(): number { return this._rowCount() }

  private readonly _colIndex = signal(0)
  @Input({ required: true })
  set colIndex(value: number) { this._colIndex.set(value) }
  get colIndex(): number { return this._colIndex() }

  private readonly _colCount = signal(1)
  @Input()
  set colCount(value: number) { this._colCount.set(value) }
  get colCount(): number { return this._colCount() }

  private readonly _selectionKind = signal<TableSelectionKind>('cell')
  @Input()
  set selectionKind(value: TableSelectionKind) { this._selectionKind.set(value) }
  get selectionKind(): TableSelectionKind { return this._selectionKind() }

  @Input() expandedView = false

  readonly HORIZON_ALIGN_LIST = HORIZON_ALIGN_LIST
  readonly VERTICAL_ALIGN_LIST = VERTICAL_ALIGN_LIST

  readonly colorGroups: ColorGroup[] = [
    {title: '字体颜色', type: 'color', list: BUILTIN_COLOR_LIST, templateUse: 'font'},
    {title: '背景颜色', type: 'backColor', list: BUILTIN_BG_COLOR_LIST, templateUse: 'fill'},
  ]
  protected panel: 'main' | 'align' | 'color' | 'width' | 'insert' = 'main'
  activeColors: Record<string, string | null> = {}
  textAlign: string | undefined = undefined
  verticalAlign: string | null = null
  protected isMerged = false
  protected canToggleMerge = false
  showHeaderRowToggle = false
  showHeaderColToggle = false

  private _submenuRef?: ComponentRef<TableStructureSubmenuComponent>
  private _submenuOverlay?: OverlayRef
  private readonly _closeSubmenu$ = new Subject<void>()
  private _submenuOrigin?: HTMLElement
  private _submenuTimer?: ReturnType<typeof setTimeout>
  private _destroyed = false
  private readonly tooltips = viewChildren(CsTooltipDirective)
  private _selectedCells: TableCell[] = []
  private _tablePropsSub?: Subscription


  onHostMouseDown(event: MouseEvent) {
    if (!(event.target as Element | null)?.closest('input, select, textarea')) event.preventDefault()
  }

  onMenuKeyDown(event: KeyboardEvent) {
    const trigger = (event.target as HTMLElement).closest<HTMLElement>('[data-submenu]')
    const inPanel = (event.currentTarget as Element).matches('table-structure-submenu')
    if (event.key === 'ArrowDown' && trigger && !inPanel) {
      this.openSubmenu(event, trigger.dataset['submenu'] as 'color' | 'align' | 'width' | 'insert', true, trigger)
      return
    }
    if (event.key === 'ArrowLeft' && inPanel) {
      event.preventDefault(); event.stopPropagation(); this.closeSubmenuFromEscape(); return
    }
    if (!['ArrowDown', 'ArrowUp', 'ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key) || (event.target as Element).matches('input,textarea')) return
    const root = (event.currentTarget as HTMLElement)
    const buttons = Array.from(root.querySelectorAll<HTMLButtonElement>('button:not(:disabled)'))
    const index = buttons.indexOf(event.target as HTMLButtonElement)
    if (!buttons.length) return
    event.preventDefault(); event.stopPropagation()
    const next = event.key === 'Home' ? 0 : event.key === 'End' ? buttons.length-1 : (index + (['ArrowDown','ArrowRight'].includes(event.key) ? 1 : -1) + buttons.length) % buttons.length
    buttons[next].focus({preventScroll: true})
  }

  ngOnInit() {
    this._syncCellState()
    if (this.expandedView) {
      this._tablePropsSub = new Subscription()
      this._tablePropsSub.add(this.table.onPropsChange.subscribe(() => this.cdr.markForCheck()))
      this._tablePropsSub.add(this.table.doc.selection.selectionChange$.subscribe(() => this._syncCellState()))
    }
  }

  private readonly _syncSelectionEffect = effect(() => {
    this._rowIndex()
    this._rowCount()
    this._colIndex()
    this._colCount()
    this._selectionKind()
    untracked(() => {
      if (this.table && !this._destroyed) this._syncCellState()
    })
  })

  ngOnDestroy() {
    this._tablePropsSub?.unsubscribe()
    this._destroyed = true
    this.closeSubmenu()
    this._closeSubmenu$.complete()
  }

  syncCellState() {
    if (this._destroyed) return
    this._syncCellState()
  }

  private _syncCellState() {

    const startRow = this.rowIndex
    const endRow = this.rowIndex + this.rowCount - 1
    const startCol = this.colIndex
    const endCol = this.colIndex + this.colCount - 1
    const explicitRange = this.selectionKind !== 'cell'
    this.showHeaderRowToggle = explicitRange && this.selectionKind !== 'col' && startRow === 0 && this.rowCount === 1
      && startCol === 0 && this.colCount === this.table.colLength
    this.showHeaderColToggle = explicitRange && this.selectionKind !== 'row' && startCol === 0 && this.colCount === 1
      && startRow === 0 && this.rowCount === this.table.rowLength
    const matrix = this.table.getCellsMatrixByCoordinates([startRow, startCol], [endRow, endCol])
    const cells = matrix.flat(1) as TableCell[]
    this._selectedCells = cells

    if (!cells.length) {
      this.canToggleMerge = false
      this.isMerged = false
      this.activeColors = {}
      this.textAlign = undefined
      this.verticalAlign = null
      this.cdr.markForCheck()
      return
    }

    const first = cells[0]
    const isSingleMergedCell = cells.length === 1 && (
      !!first.props.rowspan && first.props.rowspan > 1
      || !!first.props.colspan && first.props.colspan > 1
    )
    let commonColor: string | null = first.props.color ?? null
    let commonBackColor: string | null = first.props.backColor ?? null
    let commonVerticalAlign: string | null = (first.props as any).verticalAlign ?? null
    let commonTextAlign: string | undefined = (first.props as any).textAlign
    let visibleCount = 0

    for (const cell of cells) {
      if (cell.props.display !== 'none') visibleCount++
      if (cell.props.color !== commonColor) commonColor = null
      if (cell.props.backColor !== commonBackColor) commonBackColor = null
      const va = (cell.props as any).verticalAlign ?? null
      if (va !== commonVerticalAlign) commonVerticalAlign = null
      const ta = (cell.props as any).textAlign
      if (ta !== commonTextAlign) commonTextAlign = undefined
    }

    this.activeColors = { color: commonColor, backColor: commonBackColor }
    this.textAlign = commonTextAlign
    this.verticalAlign = commonVerticalAlign
    this.isMerged = isSingleMergedCell || (cells.length > 1 && visibleCount === 1)
    this.canToggleMerge = isSingleMergedCell || cells.length > 1
    this.cdr.markForCheck()
  }

  onMenuHover(event: MouseEvent) {
    if (!(event.target as Element).closest('[data-submenu]')) this.deferSubmenuClose()
  }
  keepSubmenu() {clearTimeout(this._submenuTimer); this._submenuTimer = undefined}
  deferSubmenuClose() {
    if (this.panel === 'main') return
    this.keepSubmenu()
    this._submenuTimer = setTimeout(() => this.closeSubmenu(),160)
  }
  openSubmenu(event: MouseEvent | KeyboardEvent, kind: 'align' | 'color' | 'width' | 'insert', keyboard = false, trigger?: HTMLElement) {
    this.keepSubmenu()
    this.tooltips().forEach(tooltip => tooltip.hide())
    if (event.type === 'click' || keyboard) this._consume(event)
    const origin = trigger ?? event.currentTarget as HTMLElement
    if (this.panel !== kind || !this._submenuRef) {
      this.closeSubmenu()
      this.panel = kind
      this._submenuOrigin = origin
      const bound = (this.table.isFullscreen ? this.table.hostElement : this.table.doc.scrollContainer) ?? this.table.hostElement
      const positions = [getPositionWithOffset('bottom-left', 0, 6), getPositionWithOffset('top-left', 0, 6),
        getPositionWithOffset('bottom-right', 0, 6), getPositionWithOffset('top-right', 0, 6)]
      const {componentRef,overlayRef} = this.table.doc.overlayService.createConnectedOverlay<TableStructureSubmenuComponent>({
        target: this.table, origin, component: TableStructureSubmenuComponent,
        positions, flexibleDimensions: false, fitToAvailableSpace: true, clampTo: bound, backdrop: false,
      }, this._closeSubmenu$, () => {
        this._submenuRef = undefined; this._submenuOverlay = undefined; this.panel = 'main'
        if (!this._destroyed) this.cdr.markForCheck()
      })
      this._submenuRef = componentRef; this._submenuOverlay = overlayRef
      componentRef.setInput('controller', this); componentRef.setInput('kind', kind)
      componentRef.changeDetectorRef.detectChanges()
      this.cdr.markForCheck()
    }
    if (keyboard) this._submenuRef?.location.nativeElement.querySelector('button:not(:disabled)')?.focus({preventScroll:true})
  }
  closeSubmenu() {
    this.keepSubmenu()
    this._closeSubmenu$.next()
    this._submenuOverlay?.dispose()
    this._submenuRef = undefined; this._submenuOverlay = undefined; this.panel = 'main'
  }
  closeSubmenuFromEscape(): boolean {
    if (this.panel === 'main') return false
    const origin = this._submenuOrigin
    this.closeSubmenu()
    origin?.focus({preventScroll:true})
    return true
  }
  refreshSubmenuPosition() {
    this._submenuRef?.changeDetectorRef.detectChanges()
    this._submenuOverlay?.updatePosition()
  }
  private _withUndoBoundary<T>(action: () => T): T {
    const um = this.table?.doc?.crud?.undoManager
    um?.stopCapturing?.()
    try {
      return action()
    } finally {
      um?.stopCapturing?.()
    }
  }

  private _isTableAlive(): boolean {
    if (!this.table) return false
    if (this.table.hostElement && !this.table.hostElement.isConnected) return false
    if (this.table.doc?.model?.exists && !this.table.doc.model.exists(this.table.id)) return false
    return true
  }

  duplicate(event: Event) {
    this._consume(event); this._withUndoBoundary(() => this.table.menuDuplicate(this.selectionKind === 'col' ? 'col' : 'row'))
  }
  fitColumnWidths(event: Event) { this._consume(event); void this.table.fitColumnWidths() }
  equalColumnWidths(event: Event) { this._consume(event); this.closeSubmenu(); this.table.setEqualColumnWidths() }
  optimizeColumnWidths(event: Event) { this._consume(event); this.closeSubmenu(); void this.table.optimizeColumnWidths() }
  toggleAutoColumnWidths(event: Event) { this._consume(event); this.table.setAutoColumnWidths(!this.table.isAutoColumnWidth) }
  move(event: Event, direction: -1 | 1) {
    this._consume(event); this._withUndoBoundary(() => this.table.menuMove(this.selectionKind === 'col' ? 'col' : 'row', direction))
  }

  private _consume(event: Event) {
    event.preventDefault()
    event.stopPropagation()
  }

  // 结构动作统一走 table 的 menu* 协同安全入口：内部用菜单展示时抓拍的
  // 锚点 ID 在点击瞬间重定位，本组件持有的 rowIndex/colIndex 快照漂移时
  // 也不会按错位索引执行（详见 table.block.ts 菜单动作一节）。

  insertRowBefore(event: MouseEvent) {
    this._consume(event)
    this.closeSubmenu()
    this._withUndoBoundary(() => this.table.menuAddRowAbove())
    nextTick().then(() => this.table.refreshTableMenuFromSelection?.())
  }

  insertRowAfter(event: MouseEvent) {
    this._consume(event)
    this.closeSubmenu()
    this._withUndoBoundary(() => this.table.menuAddRowBelow())
    nextTick().then(() => this.table.refreshTableMenuFromSelection?.())
  }

  deleteRow(event: MouseEvent) {
    this._consume(event)
    const region = this.selectionKind === 'cells'
    const liveIndex = this._withUndoBoundary(() => this.table.menuDeleteRows())
    if (liveIndex === null) return
    if (region) {this.table.finishEdgeCellAction(); return}
    nextTick().then(() => {
      if (!this._isTableAlive() || !this.table.rowLength) return
      const nextIndex = Math.min(liveIndex, this.table.rowLength - 1)
      this.table.onRowBarSelected([nextIndex, nextIndex])
    })
  }

  insertColBefore(event: MouseEvent) {
    this._consume(event)
    this.closeSubmenu()
    this._withUndoBoundary(() => this.table.menuAddColumnLeft())
    nextTick().then(() => this.table.refreshTableMenuFromSelection?.())
  }

  insertColAfter(event: MouseEvent) {
    this._consume(event)
    this.closeSubmenu()
    this._withUndoBoundary(() => this.table.menuAddColumnRight())
    nextTick().then(() => this.table.refreshTableMenuFromSelection?.())
  }

  deleteCol(event: MouseEvent) {
    this._consume(event)
    const region = this.selectionKind === 'cells'
    const liveIndex = this._withUndoBoundary(() => this.table.menuDeleteColumns())
    if (liveIndex === null) return
    if (region) {this.table.finishEdgeCellAction(); return}
    nextTick().then(() => {
      if (!this._isTableAlive() || !this.table.colLength) return
      const nextIndex = Math.min(liveIndex, this.table.colLength - 1)
      this.table.onColBarSelected([nextIndex, nextIndex])
    })
  }

  toggleHeaderRow(event: MouseEvent) {
    this._consume(event)
    this._withUndoBoundary(() => this.table.toggleHeaderRow())
    this.cdr.markForCheck()
    nextTick().then(() => this.table.refreshTableMenuFromSelection?.())
  }

  toggleHeaderColumn(event: MouseEvent) {
    this._consume(event)
    this._withUndoBoundary(() => this.table.toggleHeaderColumn())
    this.cdr.markForCheck()
    nextTick().then(() => this.table.refreshTableMenuFromSelection?.())
  }

  toggleMerge(event: MouseEvent) {
    this._consume(event)
    const live = this.table.resolveEdgeMenuTarget()
    if (!live || live.cells.some(cell => cell.isReadonly)) return
    this._selectedCells = live.cells
    this._syncCellState()
    if (!this.canToggleMerge) return
    this._withUndoBoundary(() => {
      if (this.isMerged) {
        const source = this._selectedCells.find(cell => cell.props.display !== 'none')
        if (source) unMergeTableCell.call(this.table, source)
      } else {
        const target = this.table.resolveEdgeMenuTarget()
        if (!target) return
        const start = target.start
        const end = target.end
        mergeTableCells.call(this.table, start, end)
      }
    })
    this._syncCellState()
    this.table.finishEdgeCellAction()
  }

  onAlignPicked(event: MouseEvent, item: AlignItem) {
    this._consume(event)
    this._setCellsProp(item.name, item.value)
    if (item.name === 'textAlign') this.textAlign = item.value
    else this.verticalAlign = item.value ?? null
    this._submenuRef?.changeDetectorRef.markForCheck()
    this.cdr.markForCheck()
  }

  onColorPicked(obj: { type: string, color: string | null, group: ColorGroup }) {
    this._setCellsProp(obj.type as keyof TableCellBlockModel['props'], obj.color)
    this.activeColors = { ...this.activeColors, [obj.type]: obj.color }
    this._submenuRef?.changeDetectorRef.markForCheck()
    this.cdr.markForCheck()
  }

  private _setCellsProp(prop: keyof TableCellBlockModel['props'] | string, value: unknown) {
    const live = this.table.resolveEdgeMenuTarget()
    if (!live || live.cells.some(cell => cell.isReadonly)) return
    this.table.doc.crud.transact(() => live.cells.forEach(cell => {
      cell.updateProps({ [prop]: value } as Partial<TableCellBlockModel['props']>)
    }))
  }
}
