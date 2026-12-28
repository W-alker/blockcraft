import {ComponentRef} from '@angular/core'
import {outputToObservable} from '@angular/core/rxjs-interop'
import {OverlayRef} from '@angular/cdk/overlay'
import {Subject, takeUntil} from 'rxjs'
import {getPositionWithOffset} from '@ccc/blockcraft'
import type {
  BgTagNavigationPresenter,
  BgTagNavigationPresenterContext,
  BgTagNavigationState,
} from './types'
import {BgTagNavigationToolbarComponent} from './widgets/bg-tag-navigation-toolbar.component'

const OVERLAY_POSITIONS = [
  getPositionWithOffset('top-center', 0, 8),
  getPositionWithOffset('bottom-center', 0, 8),
  getPositionWithOffset('top-left', 0, 8),
  getPositionWithOffset('bottom-left', 0, 8),
]

/**
 * Default floating toolbar presenter backed by CDK Connected Overlay and
 * {@link BgTagNavigationToolbarComponent}. Mounted once per active session and
 * repositioned in place across cross-block jumps.
 */
export function createDefaultBgTagNavigationPresenter(
  context: BgTagNavigationPresenterContext,
): BgTagNavigationPresenter {
  const close$ = new Subject<void>()
  let disposed = false
  let overlayRef: OverlayRef | null = null
  let componentRef: ComponentRef<BgTagNavigationToolbarComponent> | null = null
  let updateOverlayPosition: (() => void) | null = null

  const target = context.doc.root ?? context.rootHost
  const created =
    context.doc.overlayService.createConnectedOverlay<BgTagNavigationToolbarComponent>(
      {
        target,
        origin: context.rootHost,
        getOriginRect: () => context.getAnchorRect(),
        component: BgTagNavigationToolbarComponent,
        positions: OVERLAY_POSITIONS,
        backdrop: false,
        allowReadonly: true,
        channel: 'float-toolbar',
      },
      close$,
      () => {
        if (disposed) return
        disposed = true
        overlayRef = null
        componentRef = null
        updateOverlayPosition = null
        // Notify plugin when DocOverlayService closes the overlay externally (e.g. root detached).
        context.close()
      },
    )

  overlayRef = created.overlayRef
  componentRef = created.componentRef
  updateOverlayPosition = created.updatePosition

  outputToObservable(componentRef.instance.scopeChange)
    .pipe(takeUntil(close$))
    .subscribe(scope => context.setScope(scope))

  outputToObservable(componentRef.instance.navigate)
    .pipe(takeUntil(close$))
    .subscribe(direction => {
      void context.navigate(direction)
    })

  return {
    update(state: BgTagNavigationState): void {
      if (disposed || !componentRef || !state.activeEntry) return
      componentRef.setInput('scope', state.scope)
      componentRef.setInput('label', state.activeEntry.label)
      componentRef.setInput('currentIndex', state.currentIndex)
      componentRef.setInput('total', state.total)
      componentRef.setInput('sameTextCount', state.sameTextCount)
      componentRef.setInput('allCount', state.allCount)
    },

    updatePosition(): void {
      if (disposed) return
      updateOverlayPosition?.()
    },

    containsTarget(node: Node): boolean {
      return !!overlayRef?.overlayElement?.contains(node)
    },

    dispose(): void {
      if (disposed) return
      disposed = true
      overlayRef = null
      componentRef = null
      updateOverlayPosition = null
      close$.next()
      close$.complete()
    },
  }
}
