import {BehaviorSubject, Subject, Subscription} from 'rxjs'
import {DocPlugin, ObjectSelectionController, isNativeInputTarget} from '../../framework'
import type {ObjectSelectionOptions, ObjectSelectionResult, SelectableObject, UIEventStateContext} from '../../framework'

export type ObjectSelectionMode = 'normal' | 'objects'
export interface ObjectSelectionRect {readonly left: number; readonly top: number; readonly right: number; readonly bottom: number}
export interface ObjectSelectionTabContext {
  readonly event: KeyboardEvent
  readonly controller: ObjectSelectionController
  readonly mode: ObjectSelectionMode
}
export interface ObjectSelectionPluginOptions extends ObjectSelectionOptions {
  /** false disables Tab; a callback replaces the default cycle and returns whether it consumed the key. */
  readonly tab?: false | ((context: ObjectSelectionTabContext) => boolean)
  /** Host-specific occlusion/modal policy, evaluated only for active-mode pointerdown. */
  readonly acceptPointer?: (event: PointerEvent) => boolean
}
interface Candidate {readonly object: SelectableObject; readonly rect: ObjectSelectionRect; readonly host: HTMLElement}
interface Gesture {
  readonly pointerId: number
  readonly x: number
  readonly y: number
  readonly candidates: readonly Candidate[]
  x2: number
  y2: number
}
const containsPoint = (rect: ObjectSelectionRect, x: number, y: number) => x >= rect.left && x <= rect.right && y >= rect.top && y <= rect.bottom
const intersects = (a: ObjectSelectionRect, b: ObjectSelectionRect) => a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top

/** Opt-in headless interaction adapter. No panel, toolbar, CSS or default-bundle registration. */
export class ObjectSelectionPlugin extends DocPlugin {
  override name = 'object-selection'
  private controller?: ObjectSelectionController
  private readonly modeState = new BehaviorSubject<ObjectSelectionMode>('normal')
  readonly modeChanges$ = this.modeState.asObservable()
  private readonly previewState = new BehaviorSubject<ObjectSelectionRect | null>(null)
  /** Viewport coordinates for a host-owned/CDK preview. Never inserted into document DOM. */
  readonly previewChanges$ = this.previewState.asObservable()
  private readonly results = new Subject<ObjectSelectionResult>()
  readonly results$ = this.results.asObservable()
  private readonly subscriptions = new Subscription()
  private root: HTMLElement | null = null
  private view: Window | null = null
  private gesture: Gesture | null = null
  private frame = 0
  private destroyed = false
  private removeTab?: () => void

  constructor(private readonly options: ObjectSelectionPluginOptions = {}) { super() }
  get objects(): ObjectSelectionController {
    if (!this.controller) throw new Error('ObjectSelectionPlugin has not been registered')
    return this.controller
  }
  get mode(): ObjectSelectionMode { return this.modeState.value }

  override init(): void {
    this.controller = new ObjectSelectionController(this.doc, this.options)
    this.subscriptions.add(this.doc.afterInit$.subscribe(root => {
      this.setMode('normal')
      this.removeTab?.()
      this.root = root?.hostElement ?? null
      this.view = this.root?.ownerDocument.defaultView ?? null
      if (root && this.options.tab !== false) this.removeTab = this.doc.event.bindHotkey(
        {key: 'Tab', shiftKey: null, ctrlKey: false, metaKey: false, altKey: false}, ctx => this.handleTab(ctx), {blockId: root.id},
      )
    }))
    this.subscriptions.add(this.doc.readonlySwitch$.subscribe(readonly => { if (readonly) this.setMode('normal') }))
    this.subscriptions.add(this.doc.onDestroy$.subscribe(() => this.destroy()))
  }

  setMode(mode: ObjectSelectionMode): boolean {
    if (this.destroyed || (mode !== 'normal' && mode !== 'objects')) return false
    if (mode === this.mode) return true
    if (mode === 'objects' && (!this.root || !this.view || this.doc.isReadonly || this.doc.event.status.isComposing ||
      this.doc.event.status.isMouseReleased === false ||
      this.doc.placement.state !== 'idle' || this.doc.dragController.state !== 'idle')) return false
    this.cancelGesture()
    this.detachModeListeners()
    if (mode === 'objects') {
      this.doc.ngZone.runOutsideAngular(() => {
        this.view!.addEventListener('pointerdown', this.onPointerDown, true)
        this.view!.addEventListener('pointermove', this.onPointerMove, true)
        this.view!.addEventListener('pointerup', this.onPointerUp, true)
        this.view!.addEventListener('pointercancel', this.onCancel, true)
        this.view!.addEventListener('blur', this.onBlur, true)
        this.view!.addEventListener('resize', this.onCancel, true)
        this.view!.addEventListener('scroll', this.onCancel, true)
        this.view!.addEventListener('keydown', this.onModeKeyDown, true)
        this.root!.addEventListener('lostpointercapture', this.onCancel)
      })
      this.root?.setAttribute('data-bc-object-selection-mode', 'objects')
    } else this.root?.removeAttribute('data-bc-object-selection-mode')
    this.modeState.next(mode)
    return true
  }

  setScope(scopeId: string): boolean {
    if (!this.controller?.setScope(scopeId)) return false
    this.cancelGesture()
    return true
  }

  override destroy(): void {
    if (this.destroyed) return
    this.setMode('normal')
    this.destroyed = true
    this.removeTab?.()
    this.subscriptions.unsubscribe()
    this.controller?.destroy()
    this.modeState.complete()
    this.previewState.complete()
    this.results.complete()
    this.root = null
    this.view = null
  }

  private handleTab(ctx: UIEventStateContext): true | undefined {
    const event = ctx.get('keyboardState').raw
    if (!this.root || !this.ownsTarget(event.target) || isNativeInputTarget(event.target) || event.isComposing ||
      this.doc.event.status.isComposing || this.gesture || this.doc.placement.state !== 'idle' || this.doc.dragController.state !== 'idle') return
    if (this.mode !== 'objects' && !this.objects.selectedIds.length) return
    const topLayer = this.topLayerFor(event.target as Element)
    if (topLayer) {
      const scopeId = this.objects.scopeId
      if (!this.doc.vm.isMounted(scopeId) || !topLayer.contains(this.doc.getBlockById(scopeId).hostElement)) return
    }
    const consumed = typeof this.options.tab === 'function'
      ? this.options.tab({event, controller: this.objects, mode: this.mode})
      : this.objects.navigate(event.shiftKey ? 'previous' : 'next').ok
    if (consumed) { ctx.preventDefault(); return true }
    return
  }

  private ownsTarget(target: EventTarget | null): target is Element {
    return !!target && (target as Node).nodeType === 1 && !!this.root?.contains(target as Node)
  }

  private readonly onModeKeyDown = (event: KeyboardEvent): void => {
    if (event.key !== 'Escape' || !this.ownsTarget(event.target) || isNativeInputTarget(event.target) || event.isComposing || this.doc.event.status.isComposing) return
    event.preventDefault()
    event.stopImmediatePropagation()
    this.setMode('normal')
  }
  private readonly onBlur = (event: FocusEvent): void => {
    if (event.target === this.view) this.setMode('normal')
  }
  private readonly onCancel = (): void => { this.cancelGesture() }

  private readonly onPointerDown = (event: PointerEvent): void => {
    if (this.mode !== 'objects' || this.gesture || event.button !== 0 || event.isPrimary === false || event.defaultPrevented ||
      !this.ownsTarget(event.target) || isNativeInputTarget(event.target) || this.doc.event.status.isComposing ||
      this.doc.placement.state !== 'idle' || this.doc.dragController.state !== 'idle' || this.options.acceptPointer?.(event) === false) return
    if (event.target.closest('[data-bc-object-drag-handle], shape-resizer, block-resizer, mtl-scale-resizer, [data-bc-placement-pick-ignore]')) return
    const candidates = this.measureCandidates(event.target)
    event.preventDefault()
    event.stopImmediatePropagation()
    this.gesture = {pointerId: event.pointerId, x: event.clientX, y: event.clientY, x2: event.clientX, y2: event.clientY, candidates}
    this.root!.setPointerCapture(event.pointerId)
  }

  private readonly onPointerMove = (event: PointerEvent): void => {
    if (this.gesture?.pointerId !== event.pointerId) return
    event.preventDefault()
    event.stopImmediatePropagation()
    this.gesture.x2 = event.clientX
    this.gesture.y2 = event.clientY
    if (!this.frame) this.frame = this.view!.requestAnimationFrame(() => {
      this.frame = 0
      const gesture = this.gesture
      if (gesture && Math.hypot(gesture.x2 - gesture.x, gesture.y2 - gesture.y) >= 4) this.previewState.next(this.gestureRect(gesture))
    })
  }

  private readonly onPointerUp = (event: PointerEvent): void => {
    const gesture = this.gesture
    if (!gesture || gesture.pointerId !== event.pointerId) return
    event.preventDefault()
    event.stopImmediatePropagation()
    gesture.x2 = event.clientX; gesture.y2 = event.clientY
    const moved = Math.hypot(gesture.x2 - gesture.x, gesture.y2 - gesture.y) >= 4
    let ids: string[]
    if (moved) {
      const rect = this.gestureRect(gesture)
      const enclosed = gesture.candidates.filter(c => c.rect.left >= rect.left && c.rect.top >= rect.top && c.rect.right <= rect.right && c.rect.bottom <= rect.bottom)
      const set = new Set(enclosed.map(c => c.object.id))
      ids = enclosed.filter(c => !c.object.parentObjectId || !set.has(c.object.parentObjectId)).map(c => c.object.id)
    } else {
      const candidates = gesture.candidates.filter(c => containsPoint(c.rect, event.clientX, event.clientY))
      // Paint order is used only for this explicit gesture. Native underlay targets
      // can be absent from elementsFromPoint, so frozen model-order boxes remain available.
      const paint = this.root!.ownerDocument.elementsFromPoint(event.clientX, event.clientY)
      const native = paint.flatMap(element => candidates.filter(c => c.host === element || c.host.contains(element)).reverse())
      // Only the root underlay plane needs recovery from a covering prose hit.
      // Other objects must have a native painted descendant, preserving clipping.
      const underlay = candidates.filter(c => c.object.layer === 'under' && c.object.placement === 'absolute' &&
        !!c.object.parentId && this.doc.model.getFlavour(c.object.parentId) === 'placement-layout')
      const candidate = native[0] ?? underlay.at(-1)
      let object: SelectableObject | undefined = candidate?.object
      while (object?.parentObjectId) object = this.objects.objects.find(item => item.id === object!.parentObjectId)
      ids = object ? [object.id] : []
    }
    this.cancelGesture()
    if (!ids.length) this.objects.clear()
    const result = this.objects.selectMany(ids)
    this.results.next(result)
  }

  private gestureRect(gesture: Gesture): ObjectSelectionRect {
    return Object.freeze({left: Math.min(gesture.x, gesture.x2), top: Math.min(gesture.y, gesture.y2), right: Math.max(gesture.x, gesture.x2), bottom: Math.max(gesture.y, gesture.y2)})
  }

  private measureCandidates(target: Element): Candidate[] {
    const view = this.view!, root = this.root!
    const scroll = this.doc.config.scrollContainer ?? root
    const scrollRect = scroll.getBoundingClientRect()
    const viewport: ObjectSelectionRect = {left: Math.max(0, scrollRect.left), top: Math.max(0, scrollRect.top), right: Math.min(view.innerWidth, scrollRect.right), bottom: Math.min(view.innerHeight, scrollRect.bottom)}
    // Native top-layer ancestors are actual event ownership boundaries, even when
    // their DOM remains inside the original editor (e.g. host-expanded tables).
    const topLayer = this.topLayerFor(target)
    const candidates: Candidate[] = []
    for (const object of this.objects.objects) {
      if (!this.doc.vm.isMounted(object.id)) continue
      const host = this.doc.getBlockById(object.id).hostElement
      if (!root.contains(host) || (topLayer && !topLayer.contains(host))) continue
      const rect = host.getBoundingClientRect()
      if (rect.width > 0 && rect.height > 0 && intersects(rect, viewport)) candidates.push({object, host, rect: {left: rect.left, top: rect.top, right: rect.right, bottom: rect.bottom}})
    }
    return candidates
  }

  private topLayerFor(target: Element): Element | null {
    const root = this.root!
    let topLayer: Element | null = root.ownerDocument.fullscreenElement
    for (let node: Element | null = target; node && root.contains(node); node = node.parentElement) {
      if (node.tagName === 'DIALOG' && node.hasAttribute('open')) { topLayer = node; break }
      if (node.hasAttribute('popover')) {
        try { if (node.matches(':popover-open')) { topLayer = node; break } } catch { /* Older engines have no native popover. */ }
      }
    }
    return topLayer
  }

  private cancelGesture(): void {
    if (this.frame) this.view?.cancelAnimationFrame(this.frame)
    this.frame = 0
    const gesture = this.gesture
    this.gesture = null
    if (gesture && this.root?.hasPointerCapture(gesture.pointerId)) this.root.releasePointerCapture(gesture.pointerId)
    if (this.previewState.value) this.previewState.next(null)
  }

  private detachModeListeners(): void {
    const view = this.view
    view?.removeEventListener('pointerdown', this.onPointerDown, true)
    view?.removeEventListener('pointermove', this.onPointerMove, true)
    view?.removeEventListener('pointerup', this.onPointerUp, true)
    view?.removeEventListener('pointercancel', this.onCancel, true)
    view?.removeEventListener('blur', this.onBlur, true)
    view?.removeEventListener('resize', this.onCancel, true)
    view?.removeEventListener('scroll', this.onCancel, true)
    view?.removeEventListener('keydown', this.onModeKeyDown, true)
    this.root?.removeEventListener('lostpointercapture', this.onCancel)
  }
}
