import {outputToObservable} from "@angular/core/rxjs-interop";
import {Subject, skip, takeUntil} from "rxjs";
import {getPositionWithOffset} from "../../../framework";
import {MentionDialog} from "./mention-dialog";
import {IMentionData, IMentionPanel, IMentionResponse, MentionPanelFactory, MentionType} from "../types";

/**
 * Configuration for the default mention panel.
 * The `request` function is the panel's own concern — it is NOT part of MentionPluginConfig.
 */
export interface DefaultMentionPanelConfig {
  /** Async search function — receives keyword and current tab type */
  request: (keyword: string, type: MentionType) => Promise<IMentionResponse>
}

/**
 * Create a MentionPanelFactory backed by the built-in MentionDialog component.
 *
 * The returned factory owns all search/display logic internally.
 * The plugin only provides keyword changes and keyboard events.
 *
 * Usage:
 * ```ts
 * new MentionPlugin({
 *   panel: createDefaultMentionPanel({
 *     request: (keyword, type) => api.searchMentions(keyword, type),
 *   }),
 * })
 * ```
 */
export function createDefaultMentionPanel(config: DefaultMentionPanelConfig): MentionPanelFactory {
  return (ctx) => {
    const destroy$ = new Subject<void>()
    let currentRect = ctx.rect
    let anchor: HTMLSpanElement | null = null

    const moveAnchor = (rect: DOMRect) => {
      currentRect = rect
      if (!anchor) return
      anchor.style.left = `${rect.left}px`
      anchor.style.top = `${rect.top}px`
      anchor.style.width = `${Math.max(rect.width, 1)}px`
      anchor.style.height = `${Math.max(rect.height, 1)}px`
    }

    if (!ctx.block) {
      anchor = document.createElement('span')
      anchor.style.position = 'fixed'
      anchor.style.display = 'block'
      anchor.style.pointerEvents = 'none'
      anchor.style.opacity = '0'
      anchor.setAttribute('aria-hidden', 'true')
      document.body.append(anchor)
      moveAnchor(ctx.rect)
    }

    const {componentRef: dialogRef, overlayRef, updatePosition: repositionOverlay} =
      ctx.doc.overlayService.createConnectedOverlay<MentionDialog>({
        target: ctx.block ?? anchor!,
        getOriginRect: () => ctx.getOriginRect?.() ?? currentRect,
        fitToAvailableSpace: true,
        component: MentionDialog,
        positions: [
          getPositionWithOffset('bottom-left', 0, 8),
          getPositionWithOffset('top-left', 0, 8),
        ],
      }, destroy$, () => {
        anchor?.remove()
      })

    const reposition = () => {
      if (repositionOverlay) {
        repositionOverlay()
      } else {
        overlayRef.updatePosition()
      }
    }

    const onConfirm = new Subject<IMentionData>()

    let lastKeyword = ''
    let hasKeyword = false
    let requestSerial = 0
    let disposed = false
    let currentType: MentionType = 'user'

    const doSearch = (keyword: string) => {
      const requestId = ++requestSerial
      const type = currentType
      // Tab can synchronously receive a fresh keyword and then change type.
      // Coalesce that turn so only the final source is queried.
      Promise.resolve().then(() => {
        if (disposed || requestId !== requestSerial) return
        return config.request(keyword, type).then(res => {
          if (disposed || requestId !== requestSerial || !overlayRef.hasAttached()) return
          dialogRef.setInput('list', res.list)
          requestAnimationFrame(() => {
            if (!disposed && requestId === requestSerial && overlayRef.hasAttached()) {
              reposition()
            }
          })
        })
      })
    }

    // Bridge Angular outputs → Observable streams
    outputToObservable(dialogRef.instance.confirm)
      .pipe(takeUntil(destroy$))
      .subscribe(item => onConfirm.next({...item, mentionType: currentType}))

    // Tab change → re-search with current keyword (skip initial ngOnInit emission)
    outputToObservable(dialogRef.instance.tabChange)
      .pipe(skip(1), takeUntil(destroy$))
      .subscribe(type => {
        currentType = type
        const keyword = ctx.getKeyword ? ctx.getKeyword() : lastKeyword
        if (keyword === null) {
          ++requestSerial
          dialogRef.setInput('list', [])
          return
        }
        lastKeyword = keyword
        hasKeyword = true
        doSearch(keyword)
      })

    const panel: IMentionPanel = {
      onKeywordChange(keyword: string) {
        if (hasKeyword && lastKeyword === keyword) return
        hasKeyword = true
        lastKeyword = keyword
        doSearch(keyword)
      },

      onKeydown(e: KeyboardEvent): boolean {
        switch (e.key) {
          case 'ArrowUp':
            dialogRef.instance.moveSelect('up')
            return true
          case 'ArrowDown':
            dialogRef.instance.moveSelect('down')
            return true
          case 'Enter':
            dialogRef.instance.onSure()
            return true
          case 'Tab':
            dialogRef.instance.moveTab(e.shiftKey ? 'prev' : 'next')
            return true
          default:
            return false
        }
      },

      updatePosition(rect: DOMRect) {
        moveAnchor(rect)
        reposition()
      },

      dispose() {
        disposed = true
        ++requestSerial
        destroy$.next()
        destroy$.complete()
        onConfirm.complete()
      },

      onConfirm: onConfirm.asObservable(),
    }

    return panel
  }
}
