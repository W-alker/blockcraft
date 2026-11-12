import {
  ChangeDetectionStrategy,
  ChangeDetectorRef,
  Component, ElementRef,
  EventEmitter,
  Input,
  Output, OnDestroy
} from "@angular/core";
import {fromEvent, merge, Subject, take, takeUntil} from "rxjs";

const DRAG_THRESHOLD_PX = 4

export interface RowReorderStartEvent {
  fromIndex: number
  count: number
}

export interface RowReorderMoveEvent {
  cursorY: number
}

export interface RowReorderEndEvent {
  commit: boolean
}

@Component({
  selector: "table-row-bar",
  template: `
    @if (visibleHandleIndex != null) {
      <button type="button" class="handle visible" [attr.data-index]="visibleHandleIndex"
              aria-label="行操作，拖动可移动行" aria-haspopup="dialog" title="点击打开行菜单，拖动移动行"
              (mouseenter)="onHandleEnter(visibleHandleIndex!)" (mouseleave)="onHandleLeave()"
              (mousedown)="onMouseDown(visibleHandleIndex!, $event)"
              (click)="onKeyboardClick($event)">
        <span class="handle-line" aria-hidden="true"></span><span class="handle-grip" aria-hidden="true"><i class="bc_icon bc_yidong"></i></span>
      </button>
    }
  `,
  styles: [`
    :host {display:block;width:8px;height:24px;pointer-events:auto}
    .handle {width:8px;height:24px;border:0;padding:0;display:flex;align-items:center;justify-content:center;
      position:relative;cursor:grab;background:transparent;border-radius:3px;animation:bc-table-handle-in 140ms ease-out both}
    .handle-line {display:block;position:absolute;left:0;width:2px;height:18px;border-radius:3px;background:var(--bc-table-bar-pt-color);
      transition:opacity 120ms,background-color 120ms}
    .handle-grip {position:absolute;left:0;top:50%;width:16px;height:22px;display:flex;align-items:center;justify-content:center;
      background:var(--bc-float-toolbar-bg);border:1px solid var(--bc-float-toolbar-divider-color);border-radius:4px;
      box-shadow:0 4px 12px color-mix(in srgb,var(--bc-color) 14%,transparent);opacity:0;pointer-events:none;
      transform:translate(-50%,-50%) scale(.92);transition:opacity 120ms,transform 120ms}
    .handle-grip .bc_icon {font-size:12px;line-height:12px;color:var(--bc-color-light);}
    .handle:hover .handle-line,.handle:focus-visible .handle-line,:host(.reordering) .handle-line,:host(.menu-open) .handle-line {opacity:0}
    .handle:hover .handle-grip,.handle:focus-visible .handle-grip,:host(.reordering) .handle-grip,:host(.menu-open) .handle-grip {opacity:1;pointer-events:auto;transform:translate(-50%,-50%) scale(1)}
    .handle:focus-visible {outline:2px solid var(--bc-active-color);outline-offset:1px}
    :host(.reordering) .handle {cursor:grabbing}
    @keyframes bc-table-handle-in {from{opacity:0}to{opacity:1}}
    @media(prefers-reduced-motion:reduce){.handle{animation:none}.handle-line,.handle-grip{transition:none}}
  `],
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: {
    'contenteditable': 'false',
  }
})
export class TableRowBarComponent implements OnDestroy {
  private readonly destroy$ = new Subject<void>()
  ngOnDestroy() { this.destroy$.next(); this.destroy$.complete() }
  private _rowIds: string[] = []
  @Input()
  set rowIds(v: string[]) {
    this._rowIds = v
    this.changeDetectionRef.markForCheck()
  }
  get rowIds() {
    return this._rowIds
  }

  @Input()
  rowHeightsRecord: {[key: string]: number} = {}

  /** 屏幕分页断点：rowId → 该行手柄上方的页缝高度（px）。普通态为空对象。 */
  @Input()
  pageBreakGaps: {[key: string]: number} = {}

  @Input()
  visibleHandleIndex: number | null = null

  protected _selectedRange: [number, number] = [-1, -1]
  @Input()
  set selectedRange(val: [number, number]) {
    this._selectedRange = val
    this.changeDetectionRef.markForCheck()
  }

  @Output()
  selectedRangeChange = new EventEmitter<[number, number]>()

  @Output() menuKeyboardFocus = new EventEmitter<void>()
  onKeyboardClick(event: MouseEvent) {
    if (event.detail !== 0 || this.visibleHandleIndex == null) return
    this.selectedRangeChange.emit([this.visibleHandleIndex, this.visibleHandleIndex])
    this.menuKeyboardFocus.emit()
  }

  @Output()
  hoveredHandleChange = new EventEmitter<number | null>()

  @Output()
  reorderStart = new EventEmitter<RowReorderStartEvent>()

  @Output()
  reorderMove = new EventEmitter<RowReorderMoveEvent>()

  @Output()
  reorderEnd = new EventEmitter<RowReorderEndEvent>()

  protected _hoveredIndex: number | null = null

  constructor(
    public readonly changeDetectionRef: ChangeDetectorRef,
    private host: ElementRef<HTMLElement>
  ) {
  }

  onHandleEnter(idx: number) {
    if (this.host.nativeElement.classList.contains('reordering')) return
    this._hoveredIndex = idx
    this.hoveredHandleChange.emit(idx)
    this.changeDetectionRef.markForCheck()
  }

  onHandleLeave() {
    if (this.host.nativeElement.classList.contains('reordering')) return
    this._hoveredIndex = null
    this.hoveredHandleChange.emit(null)
    this.changeDetectionRef.markForCheck()
  }

  onMouseDown(idx: number, event: MouseEvent) {
    event.preventDefault()
    event.stopPropagation()

    // Preserve an existing multi-row selection when the mousedown lands on a
    // handle inside that range — so dragging moves the whole selection, not
    // just the clicked row. Click outside the range resets to single.
    const inExistingRange = this._selectedRange[0] !== -1
      && idx >= this._selectedRange[0]
      && idx <= this._selectedRange[1]
    if (!inExistingRange) {
      this._selectedRange = [idx, idx]
    }
    const dragFromIndex = this._selectedRange[0]
    const dragCount = this._selectedRange[1] - this._selectedRange[0] + 1
    this.host.nativeElement.classList.add('selecting')

    const startX = event.clientX
    const startY = event.clientY
    const stop$ = new Subject<void>()
    let mode: 'pending' | 'dragging' = 'pending'

    fromEvent<PointerEvent>(document, 'pointermove')
      .pipe(takeUntil(merge(stop$, this.destroy$)))
      .subscribe(e => {
        if (mode === 'pending') {
          const dx = e.clientX - startX
          const dy = e.clientY - startY
          if (dx * dx + dy * dy < DRAG_THRESHOLD_PX * DRAG_THRESHOLD_PX) return
          mode = 'dragging'
          this.host.nativeElement.classList.add('reordering')
          this.host.nativeElement.classList.remove('selecting')
          this._hoveredIndex = null
          this.reorderStart.emit({ fromIndex: dragFromIndex, count: dragCount })
        }
        this.reorderMove.emit({ cursorY: e.clientY })
      })

    fromEvent<KeyboardEvent>(document, 'keydown', { capture: true })
      .pipe(takeUntil(merge(stop$, this.destroy$)))
      .subscribe(e => {
        if (e.key !== 'Escape' || mode !== 'dragging') return
        e.preventDefault()
        mode = 'pending'   // mark as cancelled so mouseup treats it as a no-op
        stop$.next()
        stop$.complete()
        this._cleanupReorder()
        this.reorderEnd.emit({ commit: false })
      })

    merge(
      fromEvent<PointerEvent>(window, 'pointerup', { capture: true }),
      fromEvent<MouseEvent>(window, 'mouseup', { capture: true }),
    ).pipe(take(1), takeUntil(merge(stop$, this.destroy$))).subscribe(() => {
      stop$.next()
      stop$.complete()
      if (mode === 'dragging') {
        this._cleanupReorder()
        this.reorderEnd.emit({ commit: true })
      } else {
        this.host.nativeElement.classList.remove('selecting')
        this._hoveredIndex = null
        this.hoveredHandleChange.emit(null)
        this.changeDetectionRef.markForCheck()
        this.selectedRangeChange.emit(this._selectedRange)
      }
    })
  }

  private _cleanupReorder() {
    this.host.nativeElement.classList.remove('reordering')
    this.host.nativeElement.classList.remove('selecting')
    this._hoveredIndex = null
    this.hoveredHandleChange.emit(null)
    this.changeDetectionRef.markForCheck()
  }

  resetVisualState() {
    this.host.nativeElement.classList.remove('reordering')
    this.host.nativeElement.classList.remove('selecting')
    this._hoveredIndex = null
    this._selectedRange = [-1, -1]
    this.visibleHandleIndex = null
    this.hoveredHandleChange.emit(null)
    this.changeDetectionRef.markForCheck()
  }
}
