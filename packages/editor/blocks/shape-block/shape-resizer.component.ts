import {
  ChangeDetectionStrategy,
  Component,
  EventEmitter,
  Input,
  NgZone,
  OnDestroy,
  Output,
} from '@angular/core'
import {normalizeShapeRotation} from './shape.types'
import {MIN_FORMATTED_OBJECT_SIZE, MAX_FORMATTED_OBJECT_SIZE} from '../../framework/block-std/block/object-format/geometry-limits'

export type ShapeResizeHandle =
  | 'north-west'
  | 'north'
  | 'north-east'
  | 'east'
  | 'south-east'
  | 'south'
  | 'south-west'
  | 'west'

type ShapeMoveEdge = 'north' | 'east' | 'south' | 'west'

export interface ShapeResizeBox {
  width: number
  height: number
  offsetX: number
  offsetY: number
}

export interface ShapeResizeCommit extends ShapeResizeBox {
  handle: ShapeResizeHandle
}

export function preserveResizeAspectRatio(
  event: ShapeResizeCommit,
  currentWidth: number,
  currentHeight: number,
): ShapeResizeCommit {
  const horizontal = event.handle.includes('east') || event.handle.includes('west')
  const vertical = event.handle.includes('north') || event.handle.includes('south')
  const ratio = currentWidth / Math.max(1, currentHeight)
  let width = event.width
  let height = event.height
  if (horizontal && vertical) {
    const widthDelta = Math.abs(event.width / Math.max(1, currentWidth) - 1)
    const heightDelta = Math.abs(event.height / Math.max(1, currentHeight) - 1)
    if (widthDelta >= heightDelta) height = width / ratio
    else width = height * ratio
  } else if (horizontal) {
    height = width / ratio
  } else if (vertical) {
    width = height * ratio
  }
  // Clamp a single scale so a locked ratio survives both size boundaries.
  const scale = Math.min(MAX_FORMATTED_OBJECT_SIZE / Math.max(currentWidth, currentHeight),
    Math.max(MIN_FORMATTED_OBJECT_SIZE / Math.min(currentWidth, currentHeight), width / currentWidth))
  width = currentWidth * scale
  height = currentHeight * scale
  const offsetX = event.handle.includes('west')
    ? currentWidth - width
    : vertical && !horizontal ? (currentWidth - width) / 2 : event.offsetX
  const offsetY = event.handle.includes('north')
    ? currentHeight - height
    : horizontal && !vertical ? (currentHeight - height) / 2 : event.offsetY
  return {...event, width, height, offsetX, offsetY}
}

export interface ShapeRotateCommit {
  rotation: number
}

export interface ShapeVector {
  x: number
  y: number
}

export type ShapeResizeCalculator = (
  handle: ShapeResizeHandle,
  start: ShapeResizeBox,
  deltaX: number,
  deltaY: number,
  maxWidth?: number,
) => ShapeResizeBox

const MIN_WIDTH = 48
const MIN_HEIGHT = 32
const ROTATION_SNAP_DEGREES = 15

export function rotateShapeVector(
  vector: ShapeVector,
  degrees: number,
): ShapeVector {
  const radians = (degrees * Math.PI) / 180
  const cosine = Math.cos(radians)
  const sine = Math.sin(radians)
  return {
    x: vector.x * cosine - vector.y * sine,
    y: vector.x * sine + vector.y * cosine,
  }
}

export function calculateShapeRotation(
  startRotation: number,
  startPointerAngle: number,
  currentPointerAngle: number,
  snap = false,
): number {
  const delta = ((currentPointerAngle - startPointerAngle + 540) % 360) - 180
  const rotation = normalizeShapeRotation(startRotation + delta)
  return snap
    ? normalizeShapeRotation(
        Math.round(rotation / ROTATION_SNAP_DEGREES) * ROTATION_SNAP_DEGREES,
      )
    : rotation
}

export function calculateShapeResize(
  handle: ShapeResizeHandle,
  start: ShapeResizeBox,
  deltaX: number,
  deltaY: number,
  maxWidth = Number.POSITIVE_INFINITY,
): ShapeResizeBox {
  const west = handle.includes('west')
  const east = handle.includes('east')
  const north = handle.includes('north')
  const south = handle.includes('south')

  let width = start.width + (east ? deltaX : west ? -deltaX : 0)
  let height = start.height + (south ? deltaY : north ? -deltaY : 0)
  const effectiveMaxWidth = Number.isFinite(maxWidth)
    ? Math.max(MIN_WIDTH, maxWidth)
    : Number.POSITIVE_INFINITY
  width = Math.min(effectiveMaxWidth, Math.max(MIN_WIDTH, width))
  height = Math.max(MIN_HEIGHT, height)

  return {
    width,
    height,
    offsetX: start.offsetX + (west ? start.width - width : 0),
    offsetY: start.offsetY + (north ? start.height - height : 0),
  }
}

@Component({
  selector: 'shape-resizer',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: {
    'data-bc-placement-pick-ignore': '',
    '[style.top.px]': 'rotatable ? -48 : -12',
    '[style.--_bc-resizer-frame-offset.px]': 'frameOffset',
  },
  template: `
    <div class="shape-resizer__frame" [style.top.px]="rotatable ? 48 : 12" [style.border-radius.px]="frameRadius">
      @for (edge of moveEdges; track edge) {
          <span
            class="shape-resizer__move-edge"
            [attr.data-bc-object-drag-handle]="borderDraggable ? '' : null"
            [attr.data-bc-object-select-handle]="borderDraggable ? null : ''"
            [attr.data-move-edge]="edge"
            contenteditable="false"
            aria-hidden="true"
          >
          </span>
      }
      @for (handle of handles; track handle) {
        <button
          type="button"
          class="shape-resizer__handle"
          [attr.data-handle]="handle"
          [attr.aria-label]="handle"
          [disabled]="!!resizeDisabledReason"
          [attr.aria-description]="resizeDisabledReason || null"
          contenteditable="false"
          (pointerdown)="onPointerDown($event, handle)"
        ></button>
      }
      @if (rotatable) {
        <span class="shape-resizer__rotation-stem" aria-hidden="true"></span>
        <button
          type="button"
          class="shape-resizer__rotate"
          [attr.aria-label]="rotationLabel"
          contenteditable="false"
          (pointerdown)="onRotatePointerDown($event)"
        ></button>
      }
    </div>
  `,
  styles: [
    `
      :host {
        position: absolute;
        /* The paint box includes the handles and rotation control outside the
           object frame, so hiding it invalidates the complete chrome bounds. */
        /* Reserve the taller top paint area only for a visible rotation knob. */
        inset: -12px;
        z-index: 4;
        display: none;
        pointer-events: none;
        contain: paint;
      }

      .shape-resizer__frame {
        position: absolute;
        inset: 12px;
        outline: 1px solid var(--bc-active-color, #4857e2);
        outline-offset: var(--_bc-resizer-frame-offset);
      }

      @media print {
        :host { display: none !important; }
      }

      .shape-resizer__handle {
        position: absolute;
        z-index: 2;
        width: 8px;
        height: 8px;
        padding: 0;
        border: 1px solid var(--bc-active-color, #4857e2);
        border-radius: 50%;
        background: var(--bc-bg-primary, #fff);
        pointer-events: auto;
        touch-action: none;
      }

      .shape-resizer__move-edge {
        position: absolute;
        z-index: 1;
        display: block;
        pointer-events: auto;
        touch-action: none;
        cursor: move;
      }
      .shape-resizer__move-edge[data-bc-object-select-handle] { display: none; cursor: default; touch-action: auto; }
      @media screen {
        :host-context([data-bc-interaction-layout-controls='true'][data-bc-interaction-move-existing-blocks='false']) .shape-resizer__move-edge[data-bc-object-select-handle] { display: block; }
      }

      .shape-resizer__move-edge[data-move-edge='north'] {
        top: -4px;
        right: -4px;
        left: -4px;
        height: 8px;
      }

      .shape-resizer__move-edge[data-move-edge='east'] {
        top: -4px;
        right: -4px;
        bottom: -4px;
        width: 8px;
      }

      .shape-resizer__move-edge[data-move-edge='south'] {
        right: -4px;
        bottom: -4px;
        left: -4px;
        height: 8px;
      }

      .shape-resizer__move-edge[data-move-edge='west'] {
        top: -4px;
        bottom: -4px;
        left: -4px;
        width: 8px;
      }

      [data-handle='north-west'] {
        cursor: nwse-resize;
      }
      [data-handle='north'] {
        left: 50%;
        transform: translateX(-50%);
        cursor: ns-resize;
      }
      [data-handle='north-east'] {
        cursor: nesw-resize;
      }
      [data-handle='east'] {
        top: 50%;
        transform: translateY(-50%);
        cursor: ew-resize;
      }
      [data-handle='south-east'] {
        cursor: nwse-resize;
      }
      [data-handle='south'] {
        left: 50%;
        transform: translateX(-50%);
        cursor: ns-resize;
      }
      [data-handle='south-west'] {
        cursor: nesw-resize;
      }
      [data-handle='west'] {
        top: 50%;
        transform: translateY(-50%);
        cursor: ew-resize;
      }

      /* Center each 8px knob on the 1px outline, independently of ancestors. */
      [data-handle*='north'] { top: calc(-4.5px - var(--_bc-resizer-frame-offset)); }
      [data-handle*='east'] { right: calc(-4.5px - var(--_bc-resizer-frame-offset)); }
      [data-handle*='south'] { bottom: calc(-4.5px - var(--_bc-resizer-frame-offset)); }
      [data-handle*='west'] { left: calc(-4.5px - var(--_bc-resizer-frame-offset)); }

      .shape-resizer__rotation-stem {
        position: absolute;
        top: calc(-4.5px - var(--_bc-resizer-frame-offset) - 14px);
        left: 50%;
        width: 1px;
        height: 14px;
        background: var(--bc-active-color, #4857e2);
        transform: translateX(-50%);
        pointer-events: none;
      }

      .shape-resizer__rotate {
        position: absolute;
        z-index: 2;
        top: calc(-4.5px - var(--_bc-resizer-frame-offset) - 14px - 8px);
        left: 50%;
        width: 8px;
        height: 8px;
        padding: 0;
        border: 1px solid var(--bc-active-color, #4857e2);
        border-radius: 50%;
        background: var(--bc-active-color, #4857e2);
        transform: translateX(-50%);
        pointer-events: auto;
        touch-action: none;
        cursor: url('../../assets/cursors/rotate.svg') 20 10, crosshair;
      }

      .shape-resizer__handle:disabled {
        opacity: .45;
        cursor: not-allowed;
      }
    `,
  ],
})
export class ShapeResizerComponent implements OnDestroy {
  /** Frame outset in layout pixels; retained when the component is portalled. */
  @Input() frameOffset = 2
  @Input() frameRadius = 0
  @Input({required: true}) target!: HTMLElement
  @Input() previewMirror?: HTMLElement
  @Input() maxWidthContainer?: HTMLElement
  /**
   * 拉伸宽度上限求值器（layout px）。手势开始时求值一次：它要读布局，既不能
   * 进变更检测路径，也不该在每次 pointermove 里重算。返回 null 表示不设上限
   * （浮动对象的宽度完全归用户）；未绑定求值器时退回容器 clientWidth。
   */
  @Input() maxWidthResolver?: () => number | null
  @Input() rotation = 0
  @Input() rotatable = true
  @Input() rotationLabel = '旋转形状'
  @Input() borderDraggable = false
  @Input() resizeCalculator: ShapeResizeCalculator = calculateShapeResize
  private _resizeDisabledReason = ''
  /** Only disables resizing; rotation and border dragging retain their own policy. */
  @Input() set resizeDisabledReason(reason: string) {
    this._resizeDisabledReason = reason
    if (reason && this._activeGesture?.kind === 'resize') this._cancel(false)
  }
  get resizeDisabledReason(): string { return this._resizeDisabledReason }
  /** 可选的无单位内容倍率 CSS 变量；只随角手柄缩放，边手柄保持原值。 */
  @Input() scaleVariable: string | null = null
  @Output() resizeStart = new EventEmitter<ShapeResizeHandle>()
  @Output() resizeEnd = new EventEmitter<void>()
  @Output() resizeCommit = new EventEmitter<ShapeResizeCommit>()
  @Output() rotateCommit = new EventEmitter<ShapeRotateCommit>()

  readonly handles: readonly ShapeResizeHandle[] = [
    'north-west',
    'north',
    'north-east',
    'east',
    'south-east',
    'south',
    'south-west',
    'west',
  ]
  readonly moveEdges: readonly ShapeMoveEdge[] = [
    'north',
    'east',
    'south',
    'west',
  ]

  private _activeGesture:
    | {kind: 'resize'; handle: ShapeResizeHandle}
    | {kind: 'rotate'}
    | null = null
  private _activePointerId: number | null = null
  private _startClientX = 0
  private _startClientY = 0
  private _startRotation = 0
  private _startCenter: ShapeVector | null = null
  private _startPointerAngle = 0
  private _gestureVisualScale = 1
  private _gestureMaxWidth = Number.POSITIVE_INFINITY
  private _startBox: ShapeResizeBox | null = null
  private _previewBox: ShapeResizeBox | null = null
  private _previewRotation: number | null = null
  private _startInlineStyle: {
    width: string
    height: string
    transform: string
    fontSize: string
  } | null = null
  private _startMirrorInlineStyle: {
    width: string
    height: string
    transform: string
  } | null = null
  private _raf = 0
  private _pendingPointer: PointerEvent | null = null
  private _startContentScale: {property: string; inline: string; value: number} | null = null

  constructor(private readonly ngZone: NgZone) {}

  onPointerDown(event: PointerEvent, handle: ShapeResizeHandle): void {
    if (this.resizeDisabledReason) {
      event.preventDefault()
      event.stopPropagation()
      return
    }
    this._beginGesture(event, {kind: 'resize', handle})
  }

  onRotatePointerDown(event: PointerEvent): void {
    this._beginGesture(event, {kind: 'rotate'})
  }

  private _beginGesture(
    event: PointerEvent,
    gesture: {kind: 'resize'; handle: ShapeResizeHandle} | {kind: 'rotate'},
  ): void {
    if (event.button !== 0 || this._activePointerId != null) return
    event.preventDefault()
    event.stopPropagation()

    const rect = this.target.getBoundingClientRect()
    const inlineWidth = Number.parseFloat(this.target.style.width)
    const inlineHeight = Number.parseFloat(this.target.style.height)
    this._activePointerId = event.pointerId
    this._activeGesture = gesture
    this._startClientX = event.clientX
    this._startClientY = event.clientY
    const scaleContainer = this.maxWidthContainer
    const measuredScale = scaleContainer && scaleContainer.clientWidth > 0
      ? scaleContainer.getBoundingClientRect().width / scaleContainer.clientWidth
      : 1
    const resolvedMaxWidth = this.maxWidthResolver?.()
    this._gestureMaxWidth = resolvedMaxWidth === null
      ? Number.POSITIVE_INFINITY
      : typeof resolvedMaxWidth === 'number' &&
          Number.isFinite(resolvedMaxWidth) &&
          resolvedMaxWidth > 0
        ? resolvedMaxWidth
        : scaleContainer?.clientWidth ?? Number.POSITIVE_INFINITY
    this._gestureVisualScale = Number.isFinite(measuredScale) && measuredScale > 0
      ? measuredScale
      : 1
    this._startRotation = normalizeShapeRotation(this.rotation)
    this._startCenter = {
      x: rect.left + rect.width / 2,
      y: rect.top + rect.height / 2,
    }
    this._startPointerAngle = this._pointerAngle(event)
    this._startBox = {
      width:
        Number.isFinite(inlineWidth) && inlineWidth > 0
          ? inlineWidth
          : this.target.offsetWidth || rect.width,
      height:
        Number.isFinite(inlineHeight) && inlineHeight > 0
          ? inlineHeight
          : this.target.offsetHeight || rect.height,
      offsetX: 0,
      offsetY: 0,
    }
    this._previewBox = this._startBox
    this._previewRotation = this._startRotation
    this._startInlineStyle = {
      width: this.target.style.width,
      height: this.target.style.height,
      transform: this.target.style.transform,
      fontSize: this.target.style.fontSize,
    }
    const scaleProperty = this.scaleVariable
    const contentScale = scaleProperty
      ? Number.parseFloat(getComputedStyle(this.target).getPropertyValue(scaleProperty))
      : NaN
    this._startContentScale = scaleProperty && Number.isFinite(contentScale) && contentScale > 0
      ? {property: scaleProperty, inline: this.target.style.getPropertyValue(scaleProperty), value: contentScale}
      : null
    const previewMirror = this.previewMirror
    this._startMirrorInlineStyle = previewMirror
      ? {
          width: previewMirror.style.width,
          height: previewMirror.style.height,
          transform: previewMirror.style.transform,
        }
      : null

    const handleElement = event.currentTarget as HTMLElement
    handleElement.setPointerCapture?.(event.pointerId)
    if (gesture.kind === 'resize') this.resizeStart.emit(gesture.handle)
    // A resizeStart subscriber may synchronously disable/cancel this gesture.
    if (this._activePointerId === null) return

    this.ngZone.runOutsideAngular(() => {
      window.addEventListener('pointermove', this._onPointerMove, true)
      window.addEventListener('pointerup', this._onPointerUp, true)
      window.addEventListener('pointercancel', this._onPointerCancel, true)
      window.addEventListener('keydown', this._onKeyDown, true)
      window.addEventListener('blur', this._onWindowBlur, true)
    })
  }

  ngOnDestroy(): void {
    this._cancel(false)
  }

  private readonly _onPointerMove = (event: PointerEvent): void => {
    if (event.pointerId !== this._activePointerId) return
    event.preventDefault()
    this._pendingPointer = event
    if (this._raf) return
    this._raf = requestAnimationFrame(() => {
      this._raf = 0
      const pointer = this._pendingPointer
      this._pendingPointer = null
      if (!pointer) return
      this._applyPointerPreview(pointer)
    })
  }

  private readonly _onPointerUp = (event: PointerEvent): void => {
    if (event.pointerId !== this._activePointerId) return
    event.preventDefault()
    const gesture = this._activeGesture
    if (!gesture) return
    // The final pointerup can arrive before the scheduled animation frame.
    // Calculate from its coordinates so a quick drag never commits the stale
    // start/previous frame state.
    if (gesture.kind === 'resize') {
      const result = this._calculateResizePreview(event) ?? this._previewBox
      if (result) this._applyResizePreview(result)
      this._cancel(true)
      if (!result) return
      this.ngZone.run(() => {
        this.resizeCommit.emit({...result, handle: gesture.handle})
      })
      return
    }

    const rotation =
      this._calculateRotationPreview(event) ?? this._previewRotation
    if (rotation != null) this._applyRotationPreview(rotation)
    this._cancel(false)
    if (rotation == null) return
    this.ngZone.run(() => {
      this.rotateCommit.emit({rotation})
    })
  }

  private readonly _onPointerCancel = (event: PointerEvent): void => {
    if (event.pointerId !== this._activePointerId) return
    this._cancel(false)
  }

  private readonly _onKeyDown = (event: KeyboardEvent): void => {
    if (event.key !== 'Escape' || this._activePointerId == null) return
    event.preventDefault()
    event.stopPropagation()
    this._cancel(false)
  }

  private readonly _onWindowBlur = (): void => {
    if (this._activePointerId == null) return
    this._cancel(false)
  }

  private _cancel(keepResizePreview: boolean): void {
    const wasResizing = this._activeGesture?.kind === 'resize'
    window.removeEventListener('pointermove', this._onPointerMove, true)
    window.removeEventListener('pointerup', this._onPointerUp, true)
    window.removeEventListener('pointercancel', this._onPointerCancel, true)
    window.removeEventListener('keydown', this._onKeyDown, true)
    window.removeEventListener('blur', this._onWindowBlur, true)
    if (this._raf) cancelAnimationFrame(this._raf)
    this._raf = 0
    this._pendingPointer = null

    if (this.target && this._startInlineStyle) {
      if (!keepResizePreview) {
        this.target.style.width = this._startInlineStyle.width
        this.target.style.height = this._startInlineStyle.height
        this.target.style.fontSize = this._startInlineStyle.fontSize
        if (this._startContentScale) {
          const {property, inline} = this._startContentScale
          if (inline) this.target.style.setProperty(property, inline)
          else this.target.style.removeProperty(property)
        }
      }
      this.target.style.transform = this._startInlineStyle.transform
    }
    if (this.previewMirror && this._startMirrorInlineStyle) {
      if (!keepResizePreview) {
        this.previewMirror.style.width = this._startMirrorInlineStyle.width
        this.previewMirror.style.height = this._startMirrorInlineStyle.height
      }
      this.previewMirror.style.transform =
        this._startMirrorInlineStyle.transform
    }
    this._activePointerId = null
    this._activeGesture = null
    this._startBox = null
    this._startCenter = null
    this._previewBox = null
    this._previewRotation = null
    this._startInlineStyle = null
    this._startContentScale = null
    this._startMirrorInlineStyle = null
    this._gestureVisualScale = 1
    this._gestureMaxWidth = Number.POSITIVE_INFINITY
    if (wasResizing && this.resizeEnd.observed) this.ngZone.run(() => this.resizeEnd.emit())
  }

  private _applyPointerPreview(event: PointerEvent): void {
    if (this._activeGesture?.kind === 'rotate') {
      const rotation = this._calculateRotationPreview(event)
      if (rotation == null) return
      this._previewRotation = rotation
      this._applyRotationPreview(rotation)
      return
    }

    const box = this._calculateResizePreview(event)
    if (!box) return
    this._previewBox = box
    this._applyResizePreview(box)
  }

  private _applyResizePreview(box: ShapeResizeBox): void {
    const translate = `translate(${Math.round(box.offsetX)}px, ${Math.round(box.offsetY)}px)`
    const transform =
      this._startRotation === 0
        ? translate
        : `${translate} rotate(${this._startRotation}deg)`
    this._applyPreviewStyle(
      `${Math.round(box.width)}px`,
      `${Math.round(box.height)}px`,
      transform,
    )
    this._applyScalableFontPreview(box)
    if (this._startContentScale && this._startBox && this._activeGesture?.kind === 'resize') {
      const handle = this._activeGesture.handle
      const corner = (handle.includes('east') || handle.includes('west')) &&
        (handle.includes('north') || handle.includes('south'))
      this.target.style.setProperty(this._startContentScale.property, String(
        this._startContentScale.value * (corner ? box.width / this._startBox.width : 1),
      ))
    }
  }

  private _applyScalableFontPreview(box: ShapeResizeBox): void {
    if (
      !this.target.hasAttribute('data-bc-scale-font-on-corner') ||
      !this._startBox ||
      !this._startInlineStyle ||
      this._activeGesture?.kind !== 'resize'
    ) {
      return
    }
    const handle = this._activeGesture.handle
    const isCorner =
      (handle.includes('east') || handle.includes('west')) &&
      (handle.includes('north') || handle.includes('south'))
    if (!isCorner) {
      this.target.style.fontSize = this._startInlineStyle.fontSize
      return
    }
    const inlineFontSize = Number.parseFloat(this._startInlineStyle.fontSize)
    const startFontSize = Number.isFinite(inlineFontSize)
      ? inlineFontSize
      : Number.parseFloat(getComputedStyle(this.target).fontSize)
    if (!Number.isFinite(startFontSize)) return
    const scale = box.width / Math.max(1, this._startBox.width)
    this.target.style.fontSize = `${startFontSize * scale}px`
  }

  private _applyRotationPreview(rotation: number): void {
    const transform = rotation === 0 ? '' : `rotate(${rotation}deg)`
    this.target.style.transform = transform
    if (this.previewMirror && this.previewMirror !== this.target) {
      this.previewMirror.style.transform = transform
    }
  }

  private _calculateResizePreview(event: PointerEvent): ShapeResizeBox | null {
    if (!this._startBox || this._activeGesture?.kind !== 'resize') return null
    const maxWidth = this._gestureMaxWidth
    const localDelta = rotateShapeVector(
      {
        x: (event.clientX - this._startClientX) / this._gestureVisualScale,
        y: (event.clientY - this._startClientY) / this._gestureVisualScale,
      },
      -this._startRotation,
    )
    const localBox = this.resizeCalculator(
      this._activeGesture.handle,
      this._startBox,
      localDelta.x,
      localDelta.y,
      maxWidth,
    )
    const globalOffset = rotateShapeVector(
      {
        x: localBox.offsetX,
        y: localBox.offsetY,
      },
      this._startRotation,
    )
    const keepsLayoutAnchor =
      this.target.getAttribute('data-bc-resize-preview-anchor') === 'layout'
    return {
      width: localBox.width,
      height: localBox.height,
      offsetX: keepsLayoutAnchor ? 0 : globalOffset.x,
      offsetY: keepsLayoutAnchor ? 0 : globalOffset.y,
    }
  }

  private _calculateRotationPreview(event: PointerEvent): number | null {
    if (this._activeGesture?.kind !== 'rotate' || !this._startCenter) {
      return null
    }
    return calculateShapeRotation(
      this._startRotation,
      this._startPointerAngle,
      this._pointerAngle(event),
      event.shiftKey,
    )
  }

  private _pointerAngle(event: PointerEvent): number {
    if (!this._startCenter) return 0
    return (
      (Math.atan2(
        event.clientY - this._startCenter.y,
        event.clientX - this._startCenter.x,
      ) *
        180) /
      Math.PI
    )
  }

  private _applyPreviewStyle(
    width: string,
    height: string,
    transform: string,
  ): void {
    this.target.style.width = width
    this.target.style.height = height
    this.target.style.transform = transform
    if (this.previewMirror && this.previewMirror !== this.target) {
      this.previewMirror.style.width = width
      this.previewMirror.style.height = height
      this.previewMirror.style.transform = transform
    }
  }
}
