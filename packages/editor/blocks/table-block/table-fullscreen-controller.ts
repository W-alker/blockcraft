import type {NgZone} from '@angular/core'
import {BehaviorSubject, Subscription} from 'rxjs'
import {BlockFullscreenController} from '../../framework/doc/view/block-fullscreen-controller'
import type {BlockExpansionController} from '../../framework/doc/view/block-expansion-host'

export {
  BlockFullscreenController,
  BlockFullscreenController as TableFullscreenController,
} from '../../framework/doc/view/block-fullscreen-controller'

/** 内部适配：宿主拥有展开投影，表格只保留自己的缩放能力。 */
export class HostedTableExpansionController {
  readonly zoom$ = new BehaviorSubject(1)
  readonly state$
  private readonly stateSubscription: Subscription
  private readonly wheel = (event: WheelEvent) => {
    if (!(event.ctrlKey || event.metaKey) || !this.host.contains(event.target as Node)) return
    event.preventDefault()
    event.stopImmediatePropagation()
    this.setZoom(this.zoom$.value + (event.deltaY < 0 ? 1 : -1) * BlockFullscreenController.ZOOM_STEP)
  }

  constructor(private readonly host: HTMLElement, private readonly delegate: BlockExpansionController, zone: NgZone) {
    this.state$ = delegate.state$
    this.stateSubscription = this.state$.subscribe(expanded => {
      zone.runOutsideAngular(() => {
        this.host.ownerDocument.removeEventListener('wheel', this.wheel, true)
        if (expanded) this.host.ownerDocument.addEventListener('wheel', this.wheel, {capture: true, passive: false})
      })
      if (!expanded) this.resetZoom()
    })
  }

  get isFullscreen() { return this.delegate.isExpanded }
  toggle() { this.delegate.toggle() }
  set(value: boolean) { this.delegate.set(value) }
  setZoom(value: number) {
    if (!Number.isFinite(value)) return
    const zoom = Math.max(BlockFullscreenController.ZOOM_MIN, Math.min(BlockFullscreenController.ZOOM_MAX, value))
    if (Math.abs(this.zoom$.value - zoom) >= 0.001) this.zoom$.next(zoom)
  }
  zoomIn() { this.setZoom(this.zoom$.value + BlockFullscreenController.ZOOM_STEP) }
  zoomOut() { this.setZoom(this.zoom$.value - BlockFullscreenController.ZOOM_STEP) }
  resetZoom() { this.setZoom(1) }
  destroy() {
    this.delegate.destroy()
    this.stateSubscription.unsubscribe()
    this.host.ownerDocument.removeEventListener('wheel', this.wheel, true)
    this.zoom$.complete()
  }
}
