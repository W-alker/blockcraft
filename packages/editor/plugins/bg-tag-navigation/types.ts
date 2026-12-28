import type {Observable} from 'rxjs'
import type {EditableBlockComponent} from '@ccc/blockcraft'
import type {
  BgTagEntry,
  BgTagNavigationDirection,
  BgTagNavigationScope,
} from './bg-tag-index'

/** Immutable snapshot published via `BgTagNavigationPlugin.state$`. */
export interface BgTagNavigationState {
  readonly open: boolean
  readonly scope: BgTagNavigationScope
  readonly activeEntry: BgTagEntry | null
  readonly currentIndex: number
  readonly total: number
  readonly sameTextCount: number
  readonly allCount: number
  /** Entries matching the active `scope` in document order. */
  readonly entries: readonly BgTagEntry[]
  /** All background-graphic tags in document order. */
  readonly allEntries: readonly BgTagEntry[]
}

export interface BgTagNavigateOptions {
  /** Override whether to scroll the target tag into view. Defaults to `true`. */
  readonly scroll?: boolean
  /** Override whether to display the temporary jump highlight. Defaults to `true`. */
  readonly highlight?: boolean
  /** Override whether to place a collapsed caret at the target tag in edit mode. */
  readonly syncSelection?: boolean
}

export interface BgTagOpenOptions extends BgTagNavigateOptions {
  /** Override the scope when opening programmatically. */
  readonly scope?: BgTagNavigationScope
}

export interface BgTagClickContext {
  readonly entry: BgTagEntry
  readonly block: EditableBlockComponent
  readonly event: MouseEvent
}

/**
 * Context passed to a host-supplied or built-in presenter when a navigation
 * session opens. The presenter owns only visual rendering and user controls;
 * the plugin continues to own model indexing, virtualization reveal, scroll,
 * selection sync, highlight, and lifecycle cleanup.
 */
export interface BgTagNavigationPresenterContext {
  readonly doc: BlockCraft.Doc
  readonly rootHost: HTMLElement
  /** Live reactive state stream for the active session. */
  readonly state$: Observable<BgTagNavigationState>
  /** Read the current viewport rect of the active tag (for anchored overlays/popovers). */
  getAnchorRect(): DOMRect | null
  navigate(direction: BgTagNavigationDirection, options?: BgTagNavigateOptions): Promise<boolean>
  navigateTo(entry: BgTagEntry, options?: BgTagNavigateOptions): Promise<boolean>
  setScope(scope: BgTagNavigationScope): void
  close(): void
}

/**
 * Minimal UI presentation contract for `BgTagNavigationPlugin`.
 *
 * Hosts can replace the built-in floating toolbar by providing a
 * {@link BgTagNavigationPresenterFactory} via `options.presenter`, or pass
 * `presenter: false` to run completely headless and drive `plugin.state$`.
 */
export interface BgTagNavigationPresenter {
  /** Called whenever navigation state changes (active tag, scope, counts, or model updates). */
  update(state: BgTagNavigationState): void
  /** Called when scroll, zoom, or target geometry changes and an anchored UI should reposition. */
  updatePosition?(): void
  /** Return true if a pointer target belongs to this presenter's UI (prevents outside-click dismissal). */
  containsTarget?(target: Node): boolean
  /** Tear down all DOM/overlays/subscriptions owned by this presenter. */
  dispose(): void
}

export type BgTagNavigationPresenterFactory = (
  context: BgTagNavigationPresenterContext,
) => BgTagNavigationPresenter

export interface BgTagNavigationPluginOptions {
  /** Initial matching scope when opening from a clicked tag. Defaults to `'same-text'`. */
  defaultScope?: BgTagNavigationScope
  /** Duration (ms) for temporary target highlight after jumping. Defaults to `1500`; `0` disables it. */
  highlightDurationMs?: number
  /**
   * UI presentation adapter:
   * - omitted (`undefined`): uses {@link createDefaultBgTagNavigationPresenter} (built-in floating toolbar).
   * - function: mounts a host-provided custom presenter.
   * - `false`: headless mode (no built-in UI; subscribe to `state$` / `tagClick$` and drive commands).
   */
  presenter?: BgTagNavigationPresenterFactory | false
  /**
   * Move a collapsed caret to the target tag on jump in edit mode.
   * Defaults to `true`. Selection is never mutated in readonly mode.
   */
  syncSelection?: boolean
  /**
   * Automatically dismiss an active session on outside click, Escape, typing, IME,
   * or selection moving away from the active tag.
   * Defaults to `true` when a presenter is mounted, and `false` in headless (`presenter: false`) mode.
   */
  autoDismiss?: boolean
  /**
   * Intercept a tag click before default session opening. Return `true` to claim
   * the click and skip the plugin's default open behavior.
   */
  onTagClick?: (context: BgTagClickContext) => boolean | void
}
