import {
  closetBlockId,
  DocPlugin,
  EventListen, getPositionWithOffset,
  resolveBlockGapSide,
} from "../../framework";
import { outputToObservable } from '@angular/core/rxjs-interop';
import { fromEvent, Subject, Subscription, takeUntil } from "rxjs";
import type {ComponentRef} from '@angular/core';
import { OverlayRef } from "@angular/cdk/overlay";
import { DividerStylePopupComponent } from "./widgets/divider-style-popup.component";
import {isSelectionAlive} from "../../framework/modules/selection/liveness";
import {getElementVisualRect} from "../../framework/utils/visual-rect";
import {DIVIDER_TOOLBAR_INTERACTION} from './interaction-config';
import {DividerToolbarComponent} from './widgets/divider-toolbar.component';
export {DIVIDER_TOOLBAR_INTERACTION} from './interaction-config';

export class DividerExtensionPlugin extends DocPlugin {
  override readonly interactionConfigs = [DIVIDER_TOOLBAR_INTERACTION]
  override name = "divider-extension";

  private _sub = new Subscription()
  private _timer: number | null = null
  private _toolbarRef?: OverlayRef
  private _toolbarComponent?: ComponentRef<DividerToolbarComponent>
  private _settingsRef?: OverlayRef
  private readonly _closeSettings$ = new Subject<void>()
  private _autoOpen = false

  private _closeToolbar$ = new Subject<void>()

  private _activeBlock: BlockCraft.IBlockComponents['divider'] | null = null

  private get _toolbarEnabled(): boolean {
    return !this.doc.isReadonly && this.doc.interaction.get(DIVIDER_TOOLBAR_INTERACTION).enabled
  }

  @EventListen('mouseDown', {flavour: 'divider'})
  private _handleDividerMouseDown(context: BlockCraft.EventStateContext) {
    const event = context.getDefaultEvent<MouseEvent>()
    if (event.defaultPrevented || event.button !== 0) return

    const target = event.target
    if (!(target instanceof Node)) return
    if (resolveBlockGapSide(target)) return

    const blockId = closetBlockId(target)
    if (!blockId) return

    let block: BlockCraft.BlockComponent | null = null
    try {
      block = this.doc.getBlockById(blockId)
    } catch {
      return
    }
    if (!block || block.flavour !== 'divider') return

    event.preventDefault()
    this.doc.selection.selectBlock(block)
  }

  init() {
    this._autoOpen = this.doc.interaction.get(DIVIDER_TOOLBAR_INTERACTION).autoOpen
    let previouslyEnabled = this._toolbarEnabled
    const syncPolicy = () => {
      const autoOpen = this.doc.interaction.get(DIVIDER_TOOLBAR_INTERACTION).autoOpen
      const changed = autoOpen !== this._autoOpen
      this._autoOpen = autoOpen
      const enabled = this._toolbarEnabled
      const becameEnabled = enabled && !previouslyEnabled
      previouslyEnabled = enabled
      if (!enabled) {
        this.closeToolbar()
      } else if (changed && this._toolbarRef) {
        if (autoOpen) this.openSettings()
        else this.closeSettings(this._toolbarOwnsFocus())
      } else if (becameEnabled) {
        this.syncSelection(this.doc.selection.value)
      }
    }
    this._sub.add(this.doc.interaction.policyChanges$.subscribe(syncPolicy))
    this._sub.add(this.doc.subscribeReadonlyChange(syncPolicy))
    this._sub.add(this.doc.selection.selectionChange$.subscribe(selection => this.syncSelection(selection)))
  }

  private syncSelection(selection: BlockCraft.Selection | null): void {
    this.clearTimer()
    if (!this._toolbarEnabled) {
      this.closeToolbar()
      return
    }

    // Focusing an overlay input can temporarily clear the editor selection.
    // Retain the toolbar only for that null-selection transition. A concrete
    // new editor selection always wins, even if focus has not left the overlay yet.
    if (!selection) {
      const overlayOwnsFocus = this._toolbarOwnsFocus()
      if (overlayOwnsFocus) return
      this._toolbarRef && this.closeToolbar()
      return
    }

    if (
      !isSelectionAlive(selection as any, this.doc) ||
      !selection.isInSameBlock ||
      selection.firstBlock?.flavour !== 'divider' ||
      selection.anchor.type !== 'selected' ||
      selection.head.type !== 'selected'
    ) {
      this._toolbarRef && this.closeToolbar()
      return
    }

    const dividerBlock = selection.firstBlock as BlockCraft.IBlockComponents['divider']
    if (this._toolbarRef && this._activeBlock === dividerBlock) return;
    this.closeToolbar()

    this._timer = setTimeout(() => {
      this._timer = null
      if (this._toolbarRef && this._activeBlock === dividerBlock) return;
      const currentSelection = this.doc.selection.value
      if (
        !this._toolbarEnabled ||
        !currentSelection ||
        !isSelectionAlive(currentSelection as any, this.doc) ||
        !currentSelection.isInSameBlock ||
        currentSelection.firstBlock?.id !== dividerBlock.id ||
        currentSelection.anchor.type !== 'selected' ||
        currentSelection.head.type !== 'selected' ||
        !this._isBlockAlive(dividerBlock)
      ) {
        return
      }

      this._activeBlock = dividerBlock as any
      // Keep the divider visually "selected" while its label is edited in the toolbar:
      // focusing the toolbar input clears the editor selection (which removes `.selected`).
      dividerBlock.hostElement.classList.add('divider-toolbar-active')

      const { componentRef, overlayRef } = this.doc.overlayService.createConnectedOverlay<DividerToolbarComponent>({
        target: dividerBlock,
        component: DividerToolbarComponent,
        positions: [
          getPositionWithOffset("top-left", 0, 8),
          getPositionWithOffset("bottom-left", 0, 8),
        ]
      }, this._closeToolbar$, this.closeToolbar)

      this._toolbarRef = overlayRef
      this._toolbarComponent = componentRef
      outputToObservable(componentRef.instance.toggle).pipe(takeUntil(this._closeToolbar$)).subscribe(() => {
        if (this._settingsRef) this.closeSettings(true)
        else this.openSettings()
      })
      fromEvent<KeyboardEvent>(overlayRef.overlayElement.ownerDocument, 'keydown')
        .pipe(takeUntil(this._closeToolbar$)).subscribe(event => {
          if (event.key !== 'Escape' || event.defaultPrevented || !this._settingsRef || !this._toolbarOwnsFocus()) return
          this.closeSettings(true)
          event.preventDefault()
          event.stopPropagation()
        })
      if (this.doc.interaction.get(DIVIDER_TOOLBAR_INTERACTION).autoOpen) this.openSettings()

      dividerBlock.onDestroy$?.pipe(takeUntil(this._closeToolbar$)).subscribe(() => {
        this.closeToolbar()
      })
    }, 200)

  }

  clearTimer() {
    if (this._timer) {
      clearTimeout(this._timer)
      this._timer = null
    }
  }

  closeToolbar = () => {
    this.closeSettings()
    const toolbar = this._toolbarRef
    this._toolbarRef = undefined
    this._toolbarComponent = undefined
    this._activeBlock?.hostElement.classList.remove('divider-toolbar-active')
    this._activeBlock = null
    this.clearTimer()
    if (toolbar) {
      this._closeToolbar$.next()
      toolbar.dispose()
    }
  }

  private openSettings(): void {
    const block = this._activeBlock
    const origin = this._toolbarRef?.overlayElement.querySelector<HTMLElement>('bc-divider-toolbar')
    if (!origin || !block || this._settingsRef || !this._toolbarEnabled || !this._isBlockAlive(block)) return
    const {componentRef, overlayRef} = this.doc.overlayService.createConnectedOverlay<DividerStylePopupComponent>({
      target: block,
      origin,
      component: DividerStylePopupComponent,
      getOriginRect: () => getElementVisualRect(origin),
      positions: [
        getPositionWithOffset('bottom-left', 0, 8),
        getPositionWithOffset('top-left', 0, 8),
        getPositionWithOffset('right-top', 8, 0),
        getPositionWithOffset('left-top', 8, 0),
      ],
    }, this._closeSettings$, () => this.closeSettings())
    this._settingsRef = overlayRef
    componentRef.setInput('dividerBlock', block)
    this._toolbarComponent?.setInput('expanded', true)
  }

  private closeSettings(restoreFocus = false): void {
    const settings = this._settingsRef
    if (!settings) return
    if (restoreFocus) this._toolbarRef?.overlayElement.querySelector<HTMLButtonElement>('button')?.focus({preventScroll: true})
    this._settingsRef = undefined
    this._closeSettings$.next()
    settings.dispose()
    this._toolbarComponent?.setInput('expanded', false)
  }

  destroy() {
    this._sub?.unsubscribe()
    this.closeToolbar()
  }

  private _isBlockAlive(block: BlockCraft.BlockComponent): boolean {
    try {
      return this.doc.getBlockById(block.id) === block
    } catch {
      return false
    }
  }

  private _toolbarOwnsFocus(): boolean {
    const toolbarElement = this._toolbarRef?.overlayElement
    const settingsElement = this._settingsRef?.overlayElement
    const activeElement = toolbarElement?.ownerDocument.activeElement
    if (!toolbarElement || !(activeElement instanceof Element)) return false
    if (toolbarElement.contains(activeElement)) return true
    if (settingsElement?.contains(activeElement)) return true

    // CSES ColorPicker renders its palette in a sibling CDK overlay and moves
    // focus to the active swatch. Treat only a palette opened by this divider
    // toolbar as part of the same interaction; unrelated page palettes must not
    // keep a stale divider toolbar alive.
    const ownsOpenColorPicker = !!(settingsElement ?? toolbarElement).querySelector(
      'cs-color-picker.cs-color-picker-open',
    )
    const paletteOwnsFocus = !!activeElement.closest(
      '.cs-color-picker-overlay-pane .cs-color-picker-panel',
    )
    return ownsOpenColorPicker && paletteOwnsFocus
  }

}
