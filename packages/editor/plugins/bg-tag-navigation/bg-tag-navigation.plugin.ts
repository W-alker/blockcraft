import {
  animationFrameScheduler,
  auditTime,
  BehaviorSubject,
  fromEvent,
  skip,
  Subject,
  Subscription,
} from 'rxjs'
import {
  closetBlockId,
  DocPlugin,
  EditableBlockComponent,
  FakeRange,
  getElementVisualRect,
  getRangeVisualClientRects,
  INLINE_ELEMENT_TAG,
  INLINE_TEXT_NODE_TAG,
} from '@ccc/blockcraft'
import {
  type BgTagEntry,
  type BgTagNavigationDirection,
  type BgTagNavigationScope,
  collectBgTags,
  collectBlockBgTags,
  collectEditableBlockOrder,
  filterBgTagsByScope,
  findBgTagAtOffset,
  findBgTagIndex,
  relocateBgTagEntry,
  stepBgTagIndex,
} from './bg-tag-index'
import {createDefaultBgTagNavigationPresenter} from './default-presenter'
import type {
  BgTagClickContext,
  BgTagNavigateOptions,
  BgTagNavigationPluginOptions,
  BgTagNavigationPresenter,
  BgTagNavigationPresenterFactory,
  BgTagNavigationState,
  BgTagOpenOptions,
} from './types'

const DEFAULT_HIGHLIGHT_DURATION_MS = 1500
const ROOT_ATTR = 'data-bc-bg-tag-nav'
const HIGHLIGHT_CLASS = 'bc-bg-tag-jump-highlight'
const BG_TAG_SELECTOR = `${INLINE_ELEMENT_TAG}[bg]`

function createClosedState(scope: BgTagNavigationScope): BgTagNavigationState {
  return Object.freeze({
    open: false,
    scope,
    activeEntry: null,
    currentIndex: -1,
    total: 0,
    sameTextCount: 0,
    allCount: 0,
    entries: Object.freeze([]),
    allEntries: Object.freeze([]),
  })
}

/**
 * Headless-first navigation plugin for background-graphic inline tags (`a:bg`).
 *
 * Handles tag click detection, incremental per-block model caching, virtualization
 * reveal & view leasing, synchronous scroll centering, collapsed caret sync, and
 * temporary jump highlights. UI presentation is pluggable via `options.presenter`
 * (defaults to {@link createDefaultBgTagNavigationPresenter}; pass a custom factory
 * to replace the UI or `false` to drive `state$` / commands from a host shell).
 */
export class BgTagNavigationPlugin extends DocPlugin {
  override name = 'bg-tag-navigation'

  private readonly _defaultScope: BgTagNavigationScope
  private readonly _highlightDurationMs: number
  private readonly _syncSelectionDefault: boolean
  private readonly _presenterFactory: BgTagNavigationPresenterFactory | null
  private readonly _autoDismiss: boolean
  private readonly _onTagClick?: (context: BgTagClickContext) => boolean | void

  private readonly _stateSubject: BehaviorSubject<BgTagNavigationState>
  /** Reactive navigation state snapshot for presenters and headless hosts. */
  readonly state$
  private readonly _tagClickSubject = new Subject<BgTagClickContext>()
  /** Emits whenever a non-link background-graphic tag is clicked. */
  readonly tagClick$ = this._tagClickSubject.asObservable()

  private readonly _lifecycleSub = new Subscription()
  private _rootSub?: Subscription
  private _rootHost: HTMLElement | null = null

  private _sessionSub?: Subscription
  private _presenter: BgTagNavigationPresenter | null = null
  private _open = false

  private _leasedBlockId: string | null = null
  private _releaseBlockLease: (() => void) | null = null

  // Session-scoped incremental tag cache (cleared on close).
  private _blockOrder: string[] = []
  private _blockTags = new Map<string, BgTagEntry[]>()
  private _sameTextCounts = new Map<string, number>()
  private _dirtyBlockIds = new Set<string>()
  private _cacheDirtyAll = true

  private _scope: BgTagNavigationScope
  private _allTags: BgTagEntry[] = []
  private _scopedTags: BgTagEntry[] = []
  private _activeEntry: BgTagEntry | null = null
  private _currentIndex = -1

  private _highlightRange: FakeRange | null = null
  private _highlightTimer: ReturnType<typeof setTimeout> | null = null
  private _postRevealFrame: number | null = null
  private _innerScrollFrame: number | null = null

  private _navRequestId = 0
  private _refreshQueued = false
  private _syncingSelection = false
  private _destroyed = false

  constructor(options: BgTagNavigationPluginOptions = {}) {
    super()
    this._defaultScope = options.defaultScope ?? 'same-text'
    this._scope = this._defaultScope
    this._highlightDurationMs = Math.max(
      0,
      options.highlightDurationMs ?? DEFAULT_HIGHLIGHT_DURATION_MS,
    )
    this._syncSelectionDefault = options.syncSelection ?? true
    this._presenterFactory =
      options.presenter === false
        ? null
        : (options.presenter ?? createDefaultBgTagNavigationPresenter)
    this._autoDismiss = options.autoDismiss ?? this._presenterFactory !== null
    this._onTagClick = options.onTagClick

    this._stateSubject = new BehaviorSubject<BgTagNavigationState>(
      createClosedState(this._defaultScope),
    )
    this.state$ = this._stateSubject.asObservable()
  }

  get state(): BgTagNavigationState {
    return this._stateSubject.value
  }

  get isOpen(): boolean {
    return this._open && this._activeEntry !== null
  }

  get scope(): BgTagNavigationScope {
    return this._scope
  }

  get activeEntry(): BgTagEntry | null {
    return this._activeEntry
  }

  getEntries(scope: BgTagNavigationScope = this._scope): readonly BgTagEntry[] {
    const all = this._open ? this._ensureFreshAllTags() : collectBgTags(this.doc)
    if (scope === 'all') return all
    if (!this._activeEntry) return []
    return filterBgTagsByScope(all, 'same-text', this._activeEntry.label)
  }

  /** Live viewport rect of the currently active tag, or `null` when unavailable. */
  getAnchorRect(): DOMRect | null {
    const entry = this._activeEntry
    if (!entry) return null
    const block = this._getLiveEditableBlock(entry.blockId)
    if (!block) return null
    return this._getTagRect(entry, block)
  }

  override init(): void {
    this._destroyed = false
    this._lifecycleSub.add(
      this.doc.afterInit$.subscribe(root => {
        this._detachRoot()
        if (!root) return
        this._attachRoot(root.hostElement)
      }),
    )
    this._lifecycleSub.add(
      this.doc.onDestroy$.subscribe(() => this.destroy()),
    )
  }

  setScope(scope: BgTagNavigationScope): void {
    if (this._destroyed || this._scope === scope) return
    this._scope = scope
    if (!this._open || !this._activeEntry) {
      if (!this._stateSubject.closed) {
        this._stateSubject.next(createClosedState(this._scope))
      }
      return
    }
    this._syncScopedState(this._ensureFreshAllTags(), this._activeEntry)
    this._publishState()
    this._presenter?.updatePosition?.()
  }

  /**
   * Programmatically open a session on a specific tag entry (for host sidebars,
   * tag outlines, or custom click triggers).
   */
  async open(entry: BgTagEntry, options: BgTagOpenOptions = {}): Promise<boolean> {
    if (this._destroyed) return false
    if (options.scope) {
      this._scope = options.scope
    } else if (!this._open) {
      this._scope = this._defaultScope
    }
    return this._jumpToEntry(entry, {
      scroll: options.scroll ?? true,
      highlight: options.highlight ?? true,
      syncSelection: options.syncSelection ?? this._syncSelectionDefault,
    })
  }

  /** Jump directly to any tag entry in the document. */
  async navigateTo(
    entry: BgTagEntry,
    options: BgTagNavigateOptions = {},
  ): Promise<boolean> {
    if (this._destroyed) return false
    return this._jumpToEntry(entry, {
      scroll: options.scroll ?? true,
      highlight: options.highlight ?? true,
      syncSelection: options.syncSelection ?? this._syncSelectionDefault,
    })
  }

  /** Step circularly to the previous or next tag in the active scope. */
  async navigate(
    direction: BgTagNavigationDirection,
    options: BgTagNavigateOptions = {},
  ): Promise<boolean> {
    if (this._destroyed) return false

    const prevTags = this._allTags
    const allTags = this._ensureFreshAllTags()

    // Allow headless hosts to start stepping from scratch when no active entry is set yet.
    if (!this._open || !this._activeEntry) {
      if (!allTags.length) return false
      const initial = direction === 'next' ? allTags[0] : allTags[allTags.length - 1]
      return this._jumpToEntry(initial, {
        scroll: options.scroll ?? true,
        highlight: options.highlight ?? true,
        syncSelection: options.syncSelection ?? this._syncSelectionDefault,
      })
    }

    const active =
      allTags === prevTags
        ? this._activeEntry
        : relocateBgTagEntry(prevTags, allTags, this._activeEntry)

    if (!active) {
      this.close()
      return false
    }

    const scopedTags =
      allTags === prevTags && active === this._activeEntry && this._scopedTags.length
        ? this._scopedTags
        : filterBgTagsByScope(allTags, this._scope, active.label)

    if (scopedTags.length <= 1) {
      this._allTags = allTags
      this._scopedTags = scopedTags
      this._activeEntry = active
      this._currentIndex = Math.max(0, findBgTagIndex(scopedTags, active))
      this._publishState()
      return false
    }

    const currentIndex = findBgTagIndex(scopedTags, active)
    const nextIndex = stepBgTagIndex(currentIndex, scopedTags.length, direction)
    const target = scopedTags[nextIndex]
    if (!target) return false

    return this._jumpToEntry(target, {
      scroll: options.scroll ?? true,
      highlight: options.highlight ?? true,
      syncSelection: options.syncSelection ?? this._syncSelectionDefault,
    })
  }

  close(): void {
    const wasOpen = this._open || this._presenter !== null
    this._navRequestId++
    this._refreshQueued = false
    this._open = false
    this._clearHighlight()
    this._clearPostRevealFrame()
    this._clearInnerScrollFrame()
    this._detachSessionListeners()
    this._disposePresenter()
    this._releaseTargetLease()
    this._resetCache()
    this._activeEntry = null
    this._allTags = []
    this._scopedTags = []
    this._currentIndex = -1
    if (wasOpen && !this._stateSubject.closed) {
      this._stateSubject.next(createClosedState(this._scope))
    }
  }

  override destroy(): void {
    if (this._destroyed) return
    this._destroyed = true
    this.close()
    this._detachRoot()
    this._lifecycleSub.unsubscribe()
    if (!this._stateSubject.closed) this._stateSubject.complete()
    if (!this._tagClickSubject.closed) this._tagClickSubject.complete()
  }

  // ── Root & Click Handling ───────────────────────────────────

  private _attachRoot(rootHost: HTMLElement): void {
    this._rootHost = rootHost
    rootHost.setAttribute(ROOT_ATTR, 'true')
    this._rootSub = fromEvent<MouseEvent>(rootHost, 'click').subscribe(event => {
      this._onRootClick(event)
    })
  }

  private _detachRoot(): void {
    this.close()
    this._rootSub?.unsubscribe()
    this._rootSub = undefined
    if (this._rootHost) {
      this._rootHost.removeAttribute(ROOT_ATTR)
      this._rootHost = null
    }
  }

  private _onRootClick(event: MouseEvent): void {
    if (
      this._destroyed ||
      event.defaultPrevented ||
      event.button !== 0 ||
      event.detail > 1 ||
      !this._rootHost
    ) {
      return
    }
    if (
      this.doc.event?.status?.isComposing ||
      (this.doc.placement?.state && this.doc.placement.state !== 'idle') ||
      (this.doc.dragController?.state && this.doc.dragController.state !== 'idle')
    ) {
      return
    }

    const target = event.target
    if (!(target instanceof Element)) return

    const bgEl = this._resolveClickedBgElement(target)
    if (!bgEl) return

    // Preserve native drag-selection behavior without popping navigation UI over it.
    const nativeSelection = target.ownerDocument.getSelection()
    if (nativeSelection && !nativeSelection.isCollapsed) return

    const blockId = closetBlockId(bgEl)
    if (!blockId) return
    const block = this._getLiveEditableBlock(blockId)
    if (!block) return

    const offset = this._resolveBgElementOffset(block, bgEl)
    if (offset === null) return

    const allTags = this._ensureFreshAllTags()
    const clickedEntry = findBgTagAtOffset(allTags, blockId, offset)
    if (!clickedEntry) {
      if (this.isOpen) this.close()
      return
    }

    const clickContext: BgTagClickContext = {entry: clickedEntry, block, event}
    this._tagClickSubject.next(clickContext)
    if (this._onTagClick?.(clickContext) === true) return

    const isSameActiveTag =
      this.isOpen &&
      this._activeEntry?.blockId === clickedEntry.blockId &&
      this._activeEntry.index === clickedEntry.index &&
      this._activeEntry.length === clickedEntry.length

    this._navRequestId++
    if (!isSameActiveTag) {
      if (this._autoDismiss || !this._open) {
        this._scope = this._defaultScope
      }
      this._clearHighlight()
    }

    this._open = true
    this._acquireTargetLease(block.id)
    this._syncScopedState(allTags, clickedEntry)
    this._ensurePresenterMounted()
    this._publishState()
    this._presenter?.updatePosition?.()
    this._attachSessionListeners()
  }

  private _resolveClickedBgElement(target: Element): HTMLElement | null {
    if (!this._rootHost) return null
    const bgEl = target.closest<HTMLElement>(BG_TAG_SELECTOR)
    if (!bgEl || !this._rootHost.contains(bgEl)) return null
    // Let InlineLinkExtension own clicks on text formatted as both link and bg tag.
    if (bgEl.hasAttribute('link')) return null
    // Ignore non-text inline embeds inside a formatted c-element.
    const nonEditable = target.closest('[contenteditable="false"]')
    if (nonEditable && bgEl.contains(nonEditable)) return null
    return bgEl.querySelector(INLINE_TEXT_NODE_TAG) ? bgEl : null
  }

  private _resolveBgElementOffset(
    block: EditableBlockComponent,
    bgEl: HTMLElement,
  ): number | null {
    const container = block.containerElement
    if (!container?.isConnected || !container.contains(bgEl)) return null
    try {
      const textEl = bgEl.querySelector(INLINE_TEXT_NODE_TAG)
      const firstChild = textEl?.firstChild
      if (firstChild instanceof Text) {
        return block.runtime.mapper.domPointToModelPoint(container, firstChild, 0)
      }
      return block.runtime.mapper.domPointToModelPoint(container, bgEl, 0)
    } catch {
      return null
    }
  }

  // ── Navigation Execution ────────────────────────────────────

  private async _jumpToEntry(
    entry: BgTagEntry,
    options: Required<BgTagNavigateOptions>,
  ): Promise<boolean> {
    const allTags = this._ensureFreshAllTags()
    const resolved =
      allTags.find(
        item =>
          item.blockId === entry.blockId &&
          item.index === entry.index &&
          item.length === entry.length,
      ) ?? null
    if (!resolved) return false

    const requestId = ++this._navRequestId
    const wasOpen = this._open
    const needsVirtualReveal =
      !!this.doc.virtualization?.enabled &&
      (!this.doc.vm.isMounted(resolved.blockId) ||
        !this._isBlockVisibleInScrollContainer(resolved.blockId))

    if (needsVirtualReveal) {
      const revealed = await this.doc.virtualization.scrollToBlock(resolved.blockId)
      if (!revealed || this._destroyed || requestId !== this._navRequestId || (wasOpen && !this._open)) {
        return false
      }
    }

    const targetBlock = this._getLiveEditableBlock(resolved.blockId)
    if (!targetBlock) return false

    this._open = true
    this._acquireTargetLease(targetBlock.id)
    this._syncScopedState(allTags, resolved)

    // Scroll synchronously first so caret, highlight, and presenter all read final coordinates.
    if (options.scroll) {
      this._scrollTargetIntoViewSync(resolved, targetBlock)
    }
    if (options.syncSelection) {
      this._syncSelectionToEntry(resolved, targetBlock)
    }
    if (options.highlight) {
      this._showTemporaryHighlight(resolved)
    } else {
      this._clearHighlight()
    }

    this._ensurePresenterMounted()
    this._publishState()
    this._presenter?.updatePosition?.()
    this._attachSessionListeners()

    if (needsVirtualReveal && options.scroll) {
      this._schedulePostRevealSettle(resolved, targetBlock, requestId)
    }
    return true
  }

  // ── Incremental Tag Cache ───────────────────────────────────

  private _resetCache(): void {
    this._blockOrder = []
    this._blockTags.clear()
    this._sameTextCounts.clear()
    this._dirtyBlockIds.clear()
    this._cacheDirtyAll = true
  }

  private _ensureFreshAllTags(): BgTagEntry[] {
    if (!this._cacheDirtyAll && this._dirtyBlockIds.size === 0) {
      return this._allTags
    }

    if (this._cacheDirtyAll) {
      this._blockOrder = collectEditableBlockOrder(this.doc)
      this._blockTags.clear()
      for (const blockId of this._blockOrder) {
        const entries = collectBlockBgTags(blockId, this.doc.model.getTextDeltas(blockId))
        if (entries.length) {
          this._blockTags.set(blockId, entries)
        }
      }
      this._cacheDirtyAll = false
      this._dirtyBlockIds.clear()
    } else {
      for (const blockId of this._dirtyBlockIds) {
        const entries = collectBlockBgTags(blockId, this.doc.model.getTextDeltas(blockId))
        if (entries.length) {
          this._blockTags.set(blockId, entries)
        } else {
          this._blockTags.delete(blockId)
        }
      }
      this._dirtyBlockIds.clear()
    }

    const flat: BgTagEntry[] = []
    const counts = new Map<string, number>()
    for (const blockId of this._blockOrder) {
      const entries = this._blockTags.get(blockId)
      if (!entries) continue
      for (const entry of entries) {
        flat.push(entry)
        counts.set(entry.label, (counts.get(entry.label) ?? 0) + 1)
      }
    }
    this._allTags = flat
    this._sameTextCounts = counts
    return flat
  }

  // ── Presenter & Virtualization Lease ────────────────────────

  private _acquireTargetLease(blockId: string): void {
    if (this._leasedBlockId === blockId) return
    const nextRelease =
      this.doc.virtualization?.acquireBlockViewLease?.([blockId]) ?? null
    this._releaseTargetLease()
    this._leasedBlockId = blockId
    this._releaseBlockLease = nextRelease
  }

  private _releaseTargetLease(): void {
    const release = this._releaseBlockLease
    this._releaseBlockLease = null
    this._leasedBlockId = null
    release?.()
  }

  private _ensurePresenterMounted(): void {
    if (this._presenter || !this._presenterFactory || !this._rootHost) return
    this._presenter = this._presenterFactory({
      doc: this.doc,
      rootHost: this._rootHost,
      state$: this.state$,
      getAnchorRect: () => this.getAnchorRect(),
      navigate: (direction, options) => this.navigate(direction, options),
      navigateTo: (entry, options) => this.navigateTo(entry, options),
      setScope: scope => this.setScope(scope),
      close: () => this.close(),
    })
  }

  private _disposePresenter(): void {
    const presenter = this._presenter
    this._presenter = null
    presenter?.dispose()
  }

  private _syncScopedState(allTags: BgTagEntry[], active: BgTagEntry): void {
    const scopedTags = filterBgTagsByScope(allTags, this._scope, active.label)
    const index = findBgTagIndex(scopedTags, active)
    this._allTags = allTags
    this._scopedTags = scopedTags
    this._activeEntry = active
    this._currentIndex = index >= 0 ? index : 0
  }

  private _publishState(): void {
    const active = this._activeEntry
    const snapshot: BgTagNavigationState = Object.freeze({
      open: this._open && active !== null,
      scope: this._scope,
      activeEntry: active,
      currentIndex: active ? this._currentIndex : -1,
      total: active ? this._scopedTags.length : 0,
      sameTextCount: active ? (this._sameTextCounts.get(active.label) ?? 0) : 0,
      allCount: this._allTags.length,
      entries: Object.freeze([...this._scopedTags]),
      allEntries: Object.freeze([...this._allTags]),
    })
    if (!this._stateSubject.closed) {
      this._stateSubject.next(snapshot)
    }
    this._presenter?.update(snapshot)
  }

  // ── Session Listeners (Active Only While Open) ──────────────

  private _attachSessionListeners(): void {
    if (this._sessionSub || !this._rootHost) return
    const sub = new Subscription()
    const ownerDoc = this._rootHost.ownerDocument

    if (this._autoDismiss) {
      sub.add(
        fromEvent<PointerEvent>(ownerDoc, 'pointerdown', {capture: true}).subscribe(event => {
          const target = event.target
          if (!(target instanceof Node)) {
            this.close()
            return
          }
          if (this._presenter?.containsTarget?.(target)) return
          if (target instanceof Element && this._resolveClickedBgElement(target)) return
          this.close()
        }),
      )

      sub.add(
        fromEvent<KeyboardEvent>(ownerDoc, 'keydown', {capture: true}).subscribe(event => {
          if (event.key !== 'Escape') return
          event.preventDefault()
          event.stopPropagation()
          this.close()
        }),
      )

      sub.add(fromEvent(this._rootHost, 'beforeinput').subscribe(() => this.close()))
      sub.add(fromEvent(this._rootHost, 'compositionstart').subscribe(() => this.close()))

      if (this.doc.selection?.selectionChange$) {
        // selectionChange$ is a BehaviorSubject; ignore initial replay and react only to changes.
        sub.add(
          this.doc.selection.selectionChange$.pipe(skip(1)).subscribe(selection => {
            if (this._syncingSelection || !this.isOpen || !selection) return
            if (!selection.collapsed) {
              this.close()
              return
            }
            const active = this._activeEntry
            if (!active) return
            if (
              selection.start.type !== 'text' ||
              selection.start.blockId !== active.blockId ||
              selection.start.offset < active.index ||
              selection.start.offset > active.index + active.length
            ) {
              this.close()
            }
          }),
        )
      }
    }

    // Reposition smoothly when an inner scrollable container (e.g. wide table) scrolls.
    if (this._presenter?.updatePosition) {
      sub.add(
        fromEvent<Event>(this._rootHost, 'scroll', {capture: true, passive: true}).subscribe(
          event => {
            if (event.target === this.doc.scrollContainer) return
            const view = this._rootHost?.ownerDocument.defaultView
            if (!view || this._innerScrollFrame !== null) return
            this._innerScrollFrame = view.requestAnimationFrame(() => {
              this._innerScrollFrame = null
              if (!this._destroyed && this.isOpen) {
                this._presenter?.updatePosition?.()
              }
            })
          },
        ),
      )
    }

    if (this.doc.model?.textChange$) {
      sub.add(
        this.doc.model.textChange$.subscribe(evt => {
          if (!this._cacheDirtyAll && evt?.blockIds?.length) {
            for (const blockId of evt.blockIds) {
              this._dirtyBlockIds.add(blockId)
            }
          } else {
            this._cacheDirtyAll = true
          }
          this._queueModelRefresh()
        }),
      )
    }
    if (this.doc.model?.structureChange$) {
      sub.add(
        this.doc.model.structureChange$.subscribe(() => {
          this._cacheDirtyAll = true
          this._queueModelRefresh()
        }),
      )
    }
    if (this.doc.viewScale?.change$) {
      sub.add(
        this.doc.viewScale.change$
          .pipe(skip(1), auditTime(0, animationFrameScheduler))
          .subscribe(() => {
            this._rebuildActiveHighlight()
            this._presenter?.updatePosition?.()
          }),
      )
    }

    this._sessionSub = sub
  }

  private _detachSessionListeners(): void {
    this._sessionSub?.unsubscribe()
    this._sessionSub = undefined
  }

  private _queueModelRefresh(): void {
    if (this._destroyed || !this.isOpen || this._refreshQueued) return
    this._refreshQueued = true
    queueMicrotask(() => {
      this._refreshQueued = false
      if (this._destroyed || !this.isOpen || !this._activeEntry) return
      const prevTags = this._allTags
      const nextTags = this._ensureFreshAllTags()
      const relocated = relocateBgTagEntry(prevTags, nextTags, this._activeEntry)
      if (!relocated) {
        this.close()
        return
      }
      this._syncScopedState(nextTags, relocated)
      this._publishState()
      this._presenter?.updatePosition?.()
    })
  }

  // ── Selection Sync, Geometry, Scroll & Highlight ────────────

  private _syncSelectionToEntry(
    entry: BgTagEntry,
    block: EditableBlockComponent,
  ): void {
    if (this.doc.isReadonly) return
    if (this.doc.readonlyManager?.isReadonly(block)) return
    if (typeof this.doc.selection?.setCursorAt !== 'function') return

    this._syncingSelection = true
    try {
      this.doc.selection.setCursorAt(block, entry.index + entry.length)
    } catch {
      // Ignore if the block view cannot accept native selection (e.g. detached).
    } finally {
      this._syncingSelection = false
    }
  }

  private _getTagRect(
    entry: BgTagEntry,
    block: EditableBlockComponent,
  ): DOMRect | null {
    const container = block.containerElement
    if (!container?.isConnected) return null

    try {
      const range = block.runtime.mapper.modelRangeToDomRange(
        container,
        entry.index,
        entry.index + entry.length,
      )
      const rects = Array.from(
        getRangeVisualClientRects(range, undefined, container),
      ).filter(
        rect =>
          rect.height > 0 &&
          rect.width > 0 &&
          Number.isFinite(rect.left) &&
          Number.isFinite(rect.top) &&
          Number.isFinite(rect.right) &&
          Number.isFinite(rect.bottom),
      )
      if (!rects.length) return null
      let left = rects[0].left
      let top = rects[0].top
      let right = rects[0].right
      let bottom = rects[0].bottom
      for (const rect of rects) {
        if (rect.left < left) left = rect.left
        if (rect.top < top) top = rect.top
        if (rect.right > right) right = rect.right
        if (rect.bottom > bottom) bottom = rect.bottom
      }
      return new DOMRect(left, top, right - left, bottom - top)
    } catch {
      return null
    }
  }

  private _isBlockVisibleInScrollContainer(blockId: string): boolean {
    const scroller = this.doc.scrollContainer
    const block = this._getLiveEditableBlock(blockId)
    if (!scroller?.isConnected || !block?.hostElement?.isConnected) return false
    const scrollerRect = getElementVisualRect(scroller)
    if (scrollerRect.height <= 0) return true
    const blockRect = getElementVisualRect(block.hostElement)
    return (
      blockRect.bottom > scrollerRect.top &&
      blockRect.top < scrollerRect.bottom
    )
  }

  private _scrollTargetIntoViewSync(
    entry: BgTagEntry,
    block: EditableBlockComponent,
  ): void {
    const scroller = this.doc.scrollContainer
    const tagRect = this._getTagRect(entry, block)

    if (scroller?.isConnected && tagRect) {
      const scrollerRect = getElementVisualRect(scroller)
      const desiredCenterY = scrollerRect.top + scrollerRect.height / 2
      const tagCenterY = tagRect.top + tagRect.height / 2
      const deltaY = tagCenterY - desiredCenterY
      if (Math.abs(deltaY) > 1) {
        scroller.scrollTop += deltaY
      }
      const afterRect = this._getTagRect(entry, block)
      if (
        afterRect &&
        (afterRect.left < scrollerRect.left || afterRect.right > scrollerRect.right)
      ) {
        this._scrollElementCenterInstant(entry, block)
      }
      return
    }

    this._scrollElementCenterInstant(entry, block)
  }

  private _scrollElementCenterInstant(
    entry: BgTagEntry,
    block: EditableBlockComponent,
  ): void {
    let target: Element | null = null
    try {
      const range = block.runtime.mapper.modelRangeToDomRange(
        block.containerElement,
        entry.index,
        entry.index + entry.length,
      )
      const startNode = range.startContainer
      target = startNode instanceof Element ? startNode : startNode.parentElement
    } catch {
      target = null
    }
    const scrollTarget = target?.isConnected ? target : block.hostElement
    scrollTarget.scrollIntoView({
      behavior: 'auto',
      block: 'center',
      inline: 'nearest',
    })
  }

  private _schedulePostRevealSettle(
    entry: BgTagEntry,
    block: EditableBlockComponent,
    requestId: number,
  ): void {
    this._clearPostRevealFrame()
    const view = this._rootHost?.ownerDocument.defaultView
    if (!view) return
    this._postRevealFrame = view.requestAnimationFrame(() => {
      this._postRevealFrame = null
      if (
        this._destroyed ||
        !this.isOpen ||
        requestId !== this._navRequestId ||
        this._activeEntry !== entry
      ) {
        return
      }
      const scroller = this.doc.scrollContainer
      const tagRect = this._getTagRect(entry, block)
      if (scroller?.isConnected && tagRect) {
        const scrollerRect = getElementVisualRect(scroller)
        if (tagRect.top < scrollerRect.top + 44 || tagRect.bottom > scrollerRect.bottom - 16) {
          this._scrollTargetIntoViewSync(entry, block)
        }
      }
      this._rebuildActiveHighlight()
      this._presenter?.updatePosition?.()
    })
  }

  private _clearPostRevealFrame(): void {
    if (this._postRevealFrame !== null) {
      this._rootHost?.ownerDocument.defaultView?.cancelAnimationFrame(this._postRevealFrame)
      this._postRevealFrame = null
    }
  }

  private _clearInnerScrollFrame(): void {
    if (this._innerScrollFrame !== null) {
      this._rootHost?.ownerDocument.defaultView?.cancelAnimationFrame(this._innerScrollFrame)
      this._innerScrollFrame = null
    }
  }

  private _showTemporaryHighlight(entry: BgTagEntry): void {
    this._clearHighlight()
    if (this._highlightDurationMs <= 0) return
    this._createHighlightRange(entry)
    this._highlightTimer = setTimeout(() => {
      this._highlightTimer = null
      this._destroyHighlightRange()
    }, this._highlightDurationMs)
  }

  private _createHighlightRange(entry: BgTagEntry): void {
    try {
      const fakeRange = this.doc.selection.createFakeRange(
        {
          from: {
            blockId: entry.blockId,
            index: entry.index,
            length: entry.length,
            type: 'text',
          },
          to: null,
        },
        {bgColor: 'transparent'},
      )
      for (const span of fakeRange.fakeSpans) {
        span.classList.add(HIGHLIGHT_CLASS)
      }
      this._highlightRange = fakeRange
    } catch {
      this._highlightRange = null
    }
  }

  private _rebuildActiveHighlight(): void {
    if (!this._highlightRange || !this._activeEntry) return
    this._destroyHighlightRange()
    this._createHighlightRange(this._activeEntry)
  }

  private _destroyHighlightRange(): void {
    this._highlightRange?.destroy()
    this._highlightRange = null
  }

  private _clearHighlight(): void {
    if (this._highlightTimer !== null) {
      clearTimeout(this._highlightTimer)
      this._highlightTimer = null
    }
    this._destroyHighlightRange()
  }

  private _getLiveEditableBlock(blockId: string): EditableBlockComponent | null {
    if (this.doc.virtualization?.enabled && !this.doc.vm.isMounted(blockId)) {
      return null
    }
    try {
      const block = this.doc.getBlockById(blockId)
      if (!block || !this.doc.isEditable(block)) return null
      return block as EditableBlockComponent
    } catch {
      return null
    }
  }
}
