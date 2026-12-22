import type {BlockSnapshot, DeltaInsert, InlineModel} from "@ccc/blockcraft/framework/model";
import {patchChildren, resolveChildContainer} from "./dom/patch-children";
import {
  invalidateParagraphSiblingSpacing,
  projectParagraphSiblingSpacing,
} from "./dom/create-block-shell";
import {alwaysPlaceholderVisible} from "./dom/always-placeholder";
import {normalizeSnapshot} from "./dom/normalize-snapshot";
import {
  createBuiltinInlineEmbedRenderers,
  renderInline,
} from "./inline/render-inline";
import {createBuiltinRendererRegistry} from "./registry";
import {
  appendCodeLineText,
  scheduleCodeBlockHighlight,
} from "./renderers/text-renderers";
import {
  MountedSnapshotNode,
  SnapshotBlockRenderer,
  SnapshotEnhancementTask,
  SnapshotRenderContext,
  SnapshotRenderer,
  SnapshotViewerOptions
} from "./types";
import {
  destroyResourcePlaceholder,
} from '@ccc/blockcraft/global/resource-placeholder';
import {
  projectAbsolutePlaneChildren,
  syncRootPlacementContainer,
} from "./renderers/structural-renderers";
import {ObjectAnimationPlayer, normalizeObjectAnimation} from '@ccc/blockcraft/framework/block-std/primitives';

export interface SnapshotRenderEngineInternalOptions {
  streamingEnhancementPolicy?: {
    codeHighlightDebounceMs?: number
    mermaidThrottleMs?: number
  }
}

const MAX_ENHANCEMENT_CACHE_ENTRIES = 256

/**
 * Builtin container flavours whose shell DOM does not depend on `snapshot.children`.
 * When only their own props/meta change, we can render a shallow shell with
 * `children: []` instead of rebuilding the entire descendant subtree DOM.
 */
const SHALLOW_BUILTIN_CONTAINER_FLAVOURS = new Set([
  "root",
  "placement-layout",
  "object-group",
  "render-unit",
  "text-box",
  "callout",
  "columns",
  "column",
  "frame",
  "table",
  "table-row",
  "table-cell",
  "image",
  "shape",
])

export class SnapshotRenderEngine implements SnapshotRenderer {
  private container: HTMLElement | null = null
  private addedViewerClass = false
  private options: SnapshotViewerOptions
  private readonly internalOptions: SnapshotRenderEngineInternalOptions
  private readonly customRendererCount: number
  private readonly renderers: SnapshotBlockRenderer[]
  private readonly enhancementCache = new Map<string, unknown>()
  private readonly enhancementTargetLastKey = new WeakMap<Element, string>()
  private readonly enhancementTargetLeadingDone = new WeakSet<Element>()
  private readonly enhancementDebounceTimers = new Map<
    Element,
    {key: string; timer: ReturnType<typeof setTimeout>; task: SnapshotEnhancementTask}
  >()
  private readonly activeEnhancements = new Map<string, {target: Element; controller: AbortController}>()
  private readonly enhancementCleanups = new Map<string, {target: Element; cleanup: () => void}>()
  private readonly changedBlockElements = new Set<Element>()
  private readonly renderDisposables = new Map<Element, () => void>()
  private readonly inlineEmbeds: SnapshotViewerOptions["inlineEmbeds"]
  private mountedRoot: MountedSnapshotNode | null = null
  private animationPlayer?: ObjectAnimationPlayer
  private animatedElements = new Map<string, HTMLElement>()
  private animationsDirty = false

  constructor(
    options: SnapshotViewerOptions = {},
    internalOptions: SnapshotRenderEngineInternalOptions = {},
  ) {
    this.options = options
    this.internalOptions = internalOptions
    const customRenderers = options.blockRenderers ?? []
    this.customRendererCount = customRenderers.length
    // Host renderers go first so they can claim custom flavours (and override
    // builtins when they choose to); the generic fallback stays last.
    this.renderers = [...customRenderers, ...createBuiltinRendererRegistry()]
    this.inlineEmbeds = {
      ...createBuiltinInlineEmbedRenderers(),
      ...(options.inlineEmbeds ?? {}),
    }
  }

  render(container: HTMLElement, snapshot: BlockSnapshot | BlockSnapshot[]): void {
    this.animationPlayer?.destroy()
    this.animationPlayer = undefined
    this.animatedElements.clear()
    this.animationsDirty = false
    const alreadyOwnedViewerClass = this.container === container && this.addedViewerClass
    if (this.container && this.container !== container && this.addedViewerClass) {
      this.container.classList.remove('bc-snapshot-viewer')
    }
    this.container = container
    this.addedViewerClass = alreadyOwnedViewerClass || !container.classList.contains('bc-snapshot-viewer')
    container.classList.add('bc-snapshot-viewer')
    this.commitRender(snapshot)
    this.syncAnimations()
  }

  update(snapshot: BlockSnapshot | BlockSnapshot[]): void {
    if (!this.container) {
      return
    }
    this.commitUpdate(snapshot)
    this.syncAnimations()
  }

  /** Immediately executes any debounced/throttled streaming enhancement tasks. */
  flushPendingEnhancements(): void {
    if (!this.container || this.enhancementDebounceTimers.size === 0) {
      return
    }
    const pending = Array.from(this.enhancementDebounceTimers.values())
    this.enhancementDebounceTimers.clear()
    for (const entry of pending) {
      clearTimeout(entry.timer)
      if (!this.container.contains(entry.task.target)) {
        continue
      }
      this.activateEnhancement(entry.task)
    }
  }

  destroy(): void {
    this.animationPlayer?.destroy()
    this.animationPlayer = undefined
    this.animatedElements.clear()
    this.animationsDirty = false
    this.cancelEnhancements()
    this.enhancementCache.clear()
    this.disposeAllRenderedResources()
    if (this.container) {
      this.container.replaceChildren()
      if (this.addedViewerClass) {
        this.container.classList.remove('bc-snapshot-viewer')
      }
    }
    this.container = null
    this.addedViewerClass = false
    this.mountedRoot = null
  }

  private syncAnimations(): void {
    if (this.options.animations === false || !this.container || !this.mountedRoot) {
      this.animationsDirty = false
      return
    }
    if (!this.animationsDirty && this.animatedElements.size === 0) {
      return
    }
    this.animationsDirty = false
    const next = new Map<string, HTMLElement>()
    const visit = (node: MountedSnapshotNode) => {
      if (normalizeObjectAnimation(node.snapshot.props?.animation)) {
        if (!this.animationPlayer) {
          this.animationPlayer = new ObjectAnimationPlayer(this.container!.ownerDocument)
          this.animationPlayer.setEnabled(true)
        }
        const previous = this.animatedElements.get(node.snapshot.id)
        if (previous && previous !== node.element) this.animationPlayer.remove(previous)
        this.animationPlayer.set(node.element, node.snapshot.id, node.snapshot.props.animation)
        next.set(node.snapshot.id, node.element)
      }
      node.children.forEach(visit)
    }
    visit(this.mountedRoot)
    for (const [id, element] of this.animatedElements) {
      if (next.has(id)) continue
      this.animationPlayer?.remove(element)
      this.animationPlayer?.forget(id)
    }
    this.animatedElements = next
  }

  private commitRender(snapshot: BlockSnapshot | BlockSnapshot[]) {
    this.cancelEnhancements()
    const normalized = normalizeSnapshot(snapshot, this.options)
    const enhancementQueue: SnapshotEnhancementTask[] = []
    const renderContext = this.createRenderContext()
    renderContext.scheduleEnhancement = (task) => {
      enhancementQueue.push(task)
    }
    const mountedRoot = this.mountNode(normalized.root, renderContext)
    this.container!.replaceChildren(mountedRoot.element)
    this.mountedRoot = mountedRoot
    this.disposeDetachedRenderedResources()
    this.flushEnhancements(enhancementQueue)
  }

  private commitUpdate(snapshot: BlockSnapshot | BlockSnapshot[]) {
    if (!this.container) {
      return
    }

    this.changedBlockElements.clear()
    const normalized = normalizeSnapshot(snapshot, this.options)
    const enhancementQueue: SnapshotEnhancementTask[] = []
    const renderContext = this.createRenderContext()
    renderContext.scheduleEnhancement = (task) => {
      enhancementQueue.push(task)
    }

    if (!this.mountedRoot || !this.canPatch(this.mountedRoot.snapshot, normalized.root)) {
      const mountedRoot = this.mountNode(normalized.root, renderContext)
      this.container.replaceChildren(mountedRoot.element)
      this.mountedRoot = mountedRoot
      this.disposeDetachedRenderedResources()
      this.flushEnhancements(enhancementQueue)
      return
    }

    this.mountedRoot = this.patchNode(this.mountedRoot, normalized.root, renderContext)
    if (this.container.firstElementChild !== this.mountedRoot.element) {
      this.container.replaceChildren(this.mountedRoot.element)
    }
    this.disposeDetachedRenderedResources()
    this.flushEnhancements(enhancementQueue)
  }

  private findRenderer(snapshot: BlockSnapshot): {renderer: SnapshotBlockRenderer; isBuiltin: boolean} {
    for (let i = 0; i < this.renderers.length; i += 1) {
      const candidate = this.renderers[i]!
      if (candidate.canRender(snapshot)) {
        return {renderer: candidate, isBuiltin: i >= this.customRendererCount}
      }
    }
    throw new Error(`No snapshot renderer found for flavour "${snapshot.flavour}"`)
  }

  private renderBlock(
    snapshot: BlockSnapshot,
    renderContext: SnapshotRenderContext,
    matchedRenderer?: SnapshotBlockRenderer,
  ): HTMLElement {
    const renderer = matchedRenderer ?? this.findRenderer(snapshot).renderer

    const element = renderer.render(renderContext, snapshot).element
    // Child mapping and placement projection identify block roots by these
    // attributes; stamp them so custom renderers cannot break the contract.
    // hasAttribute over dataset: this runs once per block on the mount hot
    // path, and builtin shells always carry both already.
    if (!element.hasAttribute("data-block-id")) {
      element.setAttribute("data-block-id", snapshot.id)
    }
    if (!element.hasAttribute("data-node-type")) {
      element.setAttribute("data-node-type", `${snapshot.nodeType}`)
    }
    return element
  }

  private mountNode(snapshot: BlockSnapshot, renderContext: SnapshotRenderContext): MountedSnapshotNode {
    const element = this.renderBlock(snapshot, renderContext)
    return this.createMountedNode(snapshot, element)
  }

  private createMountedNode(snapshot: BlockSnapshot, element: HTMLElement): MountedSnapshotNode {
    if (snapshot.props?.animation) {
      this.animationsDirty = true
    }
    const childContainer = resolveChildContainer(element, snapshot)
    const childSnapshots = this.getBlockChildren(snapshot)
    const childElements = childContainer
      ? Array.from(childContainer.children)
        .filter((child): child is HTMLElement => child instanceof HTMLElement && child.hasAttribute("data-block-id"))
      : []

    projectParagraphSiblingSpacing(childSnapshots, childElements)
    return {
      snapshot,
      element,
      children: childSnapshots.map((child, index) => this.createMountedNode(child, childElements[index] as HTMLElement)),
    }
  }

  private createRenderContext(): SnapshotRenderContext {
    const renderContext: SnapshotRenderContext = {
      renderBlock: (snapshot) => this.renderBlock(snapshot, renderContext),
      createInlineContent: (model: InlineModel) => {
        const fragment = renderInline(model, this.inlineEmbeds)
        fragment
          .querySelectorAll<HTMLElement>('.bc-resource-placeholder-frame')
          .forEach(frame => {
            renderContext.registerDisposable?.(
              frame,
              () => destroyResourcePlaceholder(frame),
            )
          })
        return fragment
      },
      scheduleEnhancement: () => {
      },
      registerDisposable: (target, cleanup) => {
        const previous = this.renderDisposables.get(target)
        if (previous && previous !== cleanup) previous()
        this.renderDisposables.set(target, cleanup)
      },
      options: this.options,
    }

    return renderContext
  }

  private patchNode(current: MountedSnapshotNode, next: BlockSnapshot, renderContext: SnapshotRenderContext): MountedSnapshotNode {
    if (!this.canPatch(current.snapshot, next)) {
      return this.mountNode(next, renderContext)
    }

    if (current.snapshot === next) {
      return current
    }

    // A renderer that implements `patch` owns its whole subtree: the engine
    // hands over the mounted node and stops tracking children. This keeps
    // stateful renderer DOM from being clobbered by syncElement.
    const {renderer, isBuiltin} = this.findRenderer(next)
    if (renderer.patch) {
      if (snapshotsAreEqual(current.snapshot, next)) {
        return current
      }
      this.animationPlayer?.stop(current.element)
      this.changedBlockElements.add(current.element)
      if (next.props?.animation) {
        this.animationsDirty = true
      }
      renderer.patch(renderContext, current, next)
      return {
        snapshot: next,
        element: current.element,
        children: [],
      }
    }

    if (next.nodeType === "editable" || next.nodeType === "void") {
      if (snapshotsAreEqual(current.snapshot, next)) {
        return current
      }
      // Restore transient CSS before patching authored styles. Loop playback resumes after commit.
      this.animationPlayer?.stop(current.element)
      this.changedBlockElements.add(current.element)
      if (next.props?.animation) {
        this.animationsDirty = true
      }
      if (this.tryApplyEditableDelta(current, next, renderContext)) {
        return {
          snapshot: next,
          element: current.element,
          children: [],
        }
      }
      const fresh = this.renderBlock(next, renderContext, renderer)
      this.syncElement(current.element, fresh)
      return {
        snapshot: next,
        element: current.element,
        children: [],
      }
    }

    const selfChanged =
      !propsEqual(current.snapshot.props, next.props) ||
      !metaEqual(current.snapshot.meta, next.meta)

    const currentChildContainer = resolveChildContainer(current.element, current.snapshot)
    if (!currentChildContainer) {
      if (!selfChanged && snapshotsAreEqual(current.snapshot, next)) {
        return current
      }
      this.animationPlayer?.stop(current.element)
      this.changedBlockElements.add(current.element)
      if (next.props?.animation) {
        this.animationsDirty = true
      }
      const fresh = this.renderBlock(next, renderContext, renderer)
      this.syncElement(current.element, fresh)
      return {
        snapshot: next,
        element: current.element,
        children: [],
      }
    }

    if (selfChanged) {
      this.animationPlayer?.stop(current.element)
      this.changedBlockElements.add(current.element)
      if (next.props?.animation) {
        this.animationsDirty = true
      }

      const shellSnapshot =
        isBuiltin && SHALLOW_BUILTIN_CONTAINER_FLAVOURS.has(`${next.flavour}`)
          ? ({...next, children: [] as BlockSnapshot[]} as BlockSnapshot)
          : next
      const fresh = this.renderBlock(shellSnapshot, renderContext, renderer)
      if (next.flavour === "root" || next.nodeType === "root") {
        syncRootPlacementContainer(fresh, next)
      }
      const freshChildContainer = resolveChildContainer(fresh, next)
      if (
        currentChildContainer === current.element ||
        !freshChildContainer ||
        freshChildContainer === fresh
      ) {
        this.syncElement(current.element, fresh, false)
      } else {
        currentChildContainer.setAttribute(
          'data-bc-snapshot-preserve-children',
          '',
        )
        freshChildContainer.setAttribute(
          'data-bc-snapshot-preserve-children',
          '',
        )
        this.syncElement(current.element, fresh)
        currentChildContainer.removeAttribute(
          'data-bc-snapshot-preserve-children',
        )
      }
    }

    const childContainer = selfChanged
      ? resolveChildContainer(current.element, next)
      : currentChildContainer
    if (!childContainer) {
      return this.mountNode(next, renderContext)
    }

    const nextBlockChildren = this.getBlockChildren(next)
    const children = patchChildren({
      parent: childContainer,
      currentChildren: current.children,
      nextSnapshots: nextBlockChildren,
      renderContext,
      patchNode: (mounted, snapshot) => this.patchNode(mounted, snapshot, renderContext),
      mountNode: (snapshot) => this.mountNode(snapshot, renderContext),
    })

    let childrenChanged = children.length !== current.children.length
    if (!childrenChanged) {
      for (let i = 0; i < children.length; i += 1) {
        if (children[i] !== current.children[i]) {
          childrenChanged = true
          break
        }
      }
    }

    if (!selfChanged && !childrenChanged) {
      return current
    }

    projectParagraphSiblingSpacing(
      nextBlockChildren,
      children.map(child => child.element),
    )
    if (next.flavour === "root" || next.nodeType === "root") {
      syncRootPlacementContainer(current.element, next)
    }
    if (next.flavour === "placement-layout" || next.flavour === "object-group") {
      projectAbsolutePlaneChildren(current.element, next)
    }

    return {
      snapshot: next,
      element: current.element,
      children,
    }
  }

  private flushEnhancements(tasks: SnapshotEnhancementTask[]) {
    // Container patching also renders temporary shells. Only mounted targets
    // own work; unchanged blocks retain their pending render across updates.
    const queuedMap = new Map<string, SnapshotEnhancementTask>()
    for (const task of tasks) {
      if (this.container?.contains(task.target)) {
        queuedMap.set(task.key, task)
      }
    }
    const queuedTasks = Array.from(queuedMap.values())
    const nextKeys = new Map<Element, Set<string>>()
    queuedTasks.forEach(task => {
      const keys = nextKeys.get(task.target) ?? new Set<string>()
      keys.add(task.key)
      nextKeys.set(task.target, keys)
    })
    const isStale = (key: string, target: Element) =>
      !this.container?.contains(target) ||
      (nextKeys.has(target) && !nextKeys.get(target)!.has(key)) ||
      (this.changedBlockElements.has(target.closest('[data-block-id]')!) && !nextKeys.has(target))

    this.activeEnhancements.forEach(({target, controller}, key) => {
      if (!isStale(key, target)) return
      controller.abort()
      this.activeEnhancements.delete(key)
    })
    this.enhancementCleanups.forEach(({target, cleanup}, key) => {
      if (!isStale(key, target)) return
      cleanup()
      this.enhancementCleanups.delete(key)
    })
    this.enhancementDebounceTimers.forEach((entry, target) => {
      if (!isStale(entry.key, target)) return
      clearTimeout(entry.timer)
      this.enhancementDebounceTimers.delete(target)
    })
    this.changedBlockElements.clear()

    const defaultPolicy = this.options.resourcePolicy ?? "eager"
    if (defaultPolicy === "off") {
      return
    }

    queuedTasks.forEach((task) => {
      const active = this.activeEnhancements.get(task.key)
      const waiting = this.enhancementCleanups.get(task.key)
      const debounced = this.enhancementDebounceTimers.get(task.target)
      if (
        active?.target === task.target ||
        waiting?.target === task.target ||
        debounced?.key === task.key
      ) {
        return
      }
      if (debounced) {
        clearTimeout(debounced.timer)
        this.enhancementDebounceTimers.delete(task.target)
      }
      active?.controller.abort()
      this.activeEnhancements.delete(task.key)
      waiting?.cleanup()
      this.enhancementCleanups.delete(task.key)
      const policy = task.policy ?? defaultPolicy
      if (policy === "visible" && typeof IntersectionObserver !== "undefined") {
        const observer = new IntersectionObserver((entries) => {
          if (!entries.some((entry) => entry.isIntersecting || entry.intersectionRatio > 0)) {
            return
          }

          observer.disconnect()
          this.enhancementCleanups.delete(task.key)
          if (!this.container?.contains(task.target)) return
          this.scheduleOrActivateEnhancement(task)
        }, {
          rootMargin: "300px 0px 300px 0px",
          threshold: 0,
        })

        const cleanup = () => observer.disconnect()
        this.enhancementCleanups.set(task.key, {target: task.target, cleanup})
        observer.observe(task.target)
        return
      }

      this.scheduleOrActivateEnhancement(task)
    })
  }

  private scheduleOrActivateEnhancement(task: SnapshotEnhancementTask) {
    if (this.enhancementCache.has(task.key)) {
      const cached = this.enhancementCache.get(task.key)
      this.enhancementCache.delete(task.key)
      this.enhancementCache.set(task.key, cached)
      task.apply(cached)
      return
    }

    const delayMs = this.resolveEnhancementDelayMs(task)
    if (delayMs > 0) {
      const existing = this.enhancementDebounceTimers.get(task.target)
      if (existing) {
        clearTimeout(existing.timer)
      }
      const timer = setTimeout(() => {
        if (this.enhancementDebounceTimers.get(task.target)?.timer === timer) {
          this.enhancementDebounceTimers.delete(task.target)
        }
        if (!this.container?.contains(task.target)) {
          return
        }
        this.activateEnhancement(task)
      }, delayMs)
      this.enhancementDebounceTimers.set(task.target, {
        key: task.key,
        timer,
        task,
      })
      return
    }

    this.activateEnhancement(task)
  }

  private resolveEnhancementDelayMs(task: SnapshotEnhancementTask): number {
    const policy = this.internalOptions.streamingEnhancementPolicy
    if (!policy) {
      return 0
    }
    if (task.key.startsWith("code-highlight:")) {
      return policy.codeHighlightDebounceMs ?? 0
    }
    if (task.key.startsWith("mermaid:")) {
      if (!this.enhancementTargetLeadingDone.has(task.target)) {
        this.enhancementTargetLeadingDone.add(task.target)
        return 0
      }
      return policy.mermaidThrottleMs ?? 0
    }
    return 0
  }

  private activateEnhancement(task: SnapshotEnhancementTask) {
    if (this.enhancementCache.has(task.key)) {
      const cached = this.enhancementCache.get(task.key)
      this.enhancementCache.delete(task.key)
      this.enhancementCache.set(task.key, cached)
      task.apply(cached)
      return
    }

    this.runEnhancement(task)
  }

  private runEnhancement(task: SnapshotEnhancementTask) {
    const controller = new AbortController()
    this.activeEnhancements.set(task.key, {target: task.target, controller})

    Promise.resolve(task.load(controller.signal))
      .then((value) => {
        if (controller.signal.aborted || !this.container?.contains(task.target)) {
          return
        }
        this.setEnhancementCache(task, value)
        task.apply(value)
      })
      .catch(() => {
      })
      .finally(() => {
        if (this.activeEnhancements.get(task.key)?.controller === controller) {
          this.activeEnhancements.delete(task.key)
        }
      })
  }

  private setEnhancementCache(task: SnapshotEnhancementTask, value: unknown): void {
    const previousKey = this.enhancementTargetLastKey.get(task.target)
    if (previousKey && previousKey !== task.key) {
      this.enhancementCache.delete(previousKey)
    }
    this.enhancementTargetLastKey.set(task.target, task.key)
    if (this.enhancementCache.has(task.key)) {
      this.enhancementCache.delete(task.key)
    }
    this.enhancementCache.set(task.key, value)
    while (this.enhancementCache.size > MAX_ENHANCEMENT_CACHE_ENTRIES) {
      const oldestKey = this.enhancementCache.keys().next().value
      if (oldestKey === undefined) break
      this.enhancementCache.delete(oldestKey)
    }
  }

  private cancelEnhancements() {
    this.enhancementDebounceTimers.forEach(({timer}) => clearTimeout(timer))
    this.enhancementDebounceTimers.clear()
    this.activeEnhancements.forEach(({controller}) => controller.abort())
    this.activeEnhancements.clear()
    this.enhancementCleanups.forEach(({cleanup}) => cleanup())
    this.enhancementCleanups.clear()
    this.changedBlockElements.clear()
  }

  private disposeDetachedRenderedResources(): void {
    if (this.renderDisposables.size === 0) {
      return
    }
    const container = this.container
    this.renderDisposables.forEach((cleanup, target) => {
      if (container?.contains(target)) return
      cleanup()
      this.renderDisposables.delete(target)
    })
  }

  private disposeAllRenderedResources(): void {
    this.renderDisposables.forEach(cleanup => cleanup())
    this.renderDisposables.clear()
  }

  private getBlockChildren(snapshot: BlockSnapshot): BlockSnapshot[] {
    return Array.isArray(snapshot.children) ? snapshot.children as BlockSnapshot[] : []
  }

  private canPatch(current: BlockSnapshot, next: BlockSnapshot): boolean {
    return current.id === next.id && current.flavour === next.flavour && current.nodeType === next.nodeType
  }

  private tryApplyEditableDelta(
    current: MountedSnapshotNode,
    next: BlockSnapshot,
    renderContext: SnapshotRenderContext,
  ): boolean {
    if (next.nodeType !== "editable" || current.snapshot.nodeType !== "editable") {
      return false
    }
    if (!propsEqual(current.snapshot.props, next.props)) {
      return false
    }
    // Meta drives render-time projection too (the always-placeholder contract
    // today, anything else tomorrow), and the delta-level patch below never
    // looks at it — a meta-only change (e.g. the plh hint text) would report
    // success while the DOM keeps the stale projection. Bail to a full
    // re-render on any meta difference.
    if (!metaEqual(current.snapshot.meta, next.meta)) {
      return false
    }
    // Placeholder visibility also flips on DELTA changes (empty ↔ filled) with
    // identical meta — the delta patch would append text next to a stale hint.
    if (alwaysPlaceholderVisible(current.snapshot) !== alwaysPlaceholderVisible(next)) {
      return false
    }
    const oldDelta = current.snapshot.children as unknown as DeltaInsert[]
    const newDelta = next.children as unknown as DeltaInsert[]
    if (!Array.isArray(oldDelta) || !Array.isArray(newDelta)) {
      return false
    }
    const editContainer = current.element.querySelector(".edit-container") as HTMLElement | null
    if (!editContainer) {
      return false
    }
    // 0) Code-block line-aware pure-append fast path — keeps existing <c-line>
    //    rows intact while splitting appended newlines into canonical <c-line>
    //    elements and rescheduling syntax highlighting (debounced during streaming).
    if (next.flavour === "code") {
      const appendedCode = tryAppendCodeDelta(editContainer, oldDelta, newDelta)
      if (appendedCode) {
        scheduleCodeBlockHighlight(editContainer, next, renderContext)
        return true
      }
      if (tryAppendOnlyDelta(editContainer, oldDelta, newDelta, this.inlineEmbeds)) {
        scheduleCodeBlockHighlight(editContainer, next, renderContext)
        return true
      }
      return false
    }
    // 1) Pure-append fast path — works even when the container has been restructured
    //    (e.g. shiki tokenized a code block into many <c-element>s). We only need to
    //    locate the trailing text node and appendData the new tail.
    if (tryAppendOnlyDelta(editContainer, oldDelta, newDelta, this.inlineEmbeds)) {
      return true
    }
    // 2) Structural c-element-level diff — requires the container children still map
    //    1:1 to the old delta.
    if (editContainer.childNodes.length === oldDelta.length) {
      return applyInlineDelta(editContainer, oldDelta, newDelta, this.inlineEmbeds)
    }
    return false
  }

  private syncElement(target: HTMLElement, source: HTMLElement, replaceChildren = true) {
    if (target.tagName !== source.tagName) {
      return
    }

    syncAttributes(target, source)

    if (replaceChildren) {
      syncChildNodes(target, source)
    }
  }
}

function syncAttributes(target: Element, source: Element) {
  const sourceAttrNames = source.getAttributeNames()
  const sourceAttrSet = new Set(sourceAttrNames)
  target.getAttributeNames().forEach((name) => {
    if (!sourceAttrSet.has(name)) {
      target.removeAttribute(name)
    }
  })
  sourceAttrNames.forEach((name) => {
    const value = source.getAttribute(name)
    if (value === null) return
    if (target.getAttribute(name) !== value) {
      target.setAttribute(name, value)
    }
  })
  invalidateParagraphSiblingSpacing(target)
}

function syncChildNodes(target: Node, source: Node) {
  const sourceChildren = Array.from(source.childNodes)

  for (let index = 0; index < sourceChildren.length; index += 1) {
    const sourceChild = sourceChildren[index]!
    const targetChild = target.childNodes[index]

    if (!targetChild) {
      target.appendChild(sourceChild.cloneNode(true))
      continue
    }

    if (sourceChild.nodeType !== targetChild.nodeType) {
      target.replaceChild(sourceChild.cloneNode(true), targetChild)
      continue
    }

    if (sourceChild.nodeType === Node.TEXT_NODE || sourceChild.nodeType === Node.COMMENT_NODE) {
      if (targetChild.nodeValue !== sourceChild.nodeValue) {
        targetChild.nodeValue = sourceChild.nodeValue
      }
      continue
    }

    if (sourceChild.nodeType === Node.ELEMENT_NODE) {
      const sourceEl = sourceChild as Element
      const targetEl = targetChild as Element
      if (sourceEl.tagName !== targetEl.tagName) {
        target.replaceChild(sourceChild.cloneNode(true), targetChild)
        continue
      }
      // Resource frames own live listeners, retry controls, and controller
      // cleanup. Treat them as atomic nodes so patching moves the prepared
      // frame into the live tree instead of cloning inert markup.
      if (sourceEl.classList.contains('bc-resource-placeholder-frame')) {
        target.replaceChild(sourceEl, targetEl)
        continue
      }
      if (
        sourceEl.hasAttribute('data-bc-snapshot-preserve-children') &&
        targetEl.hasAttribute('data-bc-snapshot-preserve-children')
      ) {
        syncAttributes(targetEl, sourceEl)
        continue
      }
      syncAttributes(targetEl, sourceEl)
      syncChildNodes(targetEl, sourceEl)
      continue
    }

    target.replaceChild(sourceChild.cloneNode(true), targetChild)
  }

  while (target.childNodes.length > sourceChildren.length) {
    target.removeChild(target.childNodes[target.childNodes.length - 1]!)
  }
}

function deepEqual(a: unknown, b: unknown): boolean {
  if (Object.is(a, b)) return true
  if (typeof a !== "object" || a === null || typeof b !== "object" || b === null) {
    return false
  }
  const aIsArray = Array.isArray(a)
  if (aIsArray !== Array.isArray(b)) {
    return false
  }
  if (aIsArray) {
    const arrA = a as unknown[]
    const arrB = b as unknown[]
    if (arrA.length !== arrB.length) return false
    for (let i = 0; i < arrA.length; i += 1) {
      if (!deepEqual(arrA[i], arrB[i])) return false
    }
    return true
  }
  const objA = a as Record<string, unknown>
  const objB = b as Record<string, unknown>
  const keysA = Object.keys(objA)
  const keysB = Object.keys(objB)
  let countA = 0
  for (let i = 0; i < keysA.length; i += 1) {
    const key = keysA[i]!
    const valueA = objA[key]
    if (valueA === undefined) continue
    countA += 1
    if (!deepEqual(valueA, objB[key])) return false
  }
  let countB = 0
  for (let i = 0; i < keysB.length; i += 1) {
    if (objB[keysB[i]!] !== undefined) countB += 1
  }
  return countA === countB
}

function snapshotsAreEqual(a: BlockSnapshot, b: BlockSnapshot): boolean {
  if (a === b) return true
  if (a.id !== b.id || a.flavour !== b.flavour || a.nodeType !== b.nodeType) return false
  if (!propsEqual(a.props, b.props)) return false
  if (!metaEqual(a.meta, b.meta)) return false
  return deepEqual(a.children, b.children)
}

function propsEqual(a: BlockSnapshot["props"], b: BlockSnapshot["props"]): boolean {
  if (a === b) return true
  return deepEqual(a ?? {}, b ?? {})
}

function metaEqual(a: BlockSnapshot["meta"], b: BlockSnapshot["meta"]): boolean {
  if (a === b) return true
  return deepEqual(a ?? {}, b ?? {})
}

function deltaAttributesEqual(
  a?: DeltaInsert["attributes"],
  b?: DeltaInsert["attributes"],
): boolean {
  if (a === b) return true
  return deepEqual(a ?? {}, b ?? {})
}

function deltaUnitEqual(a: DeltaInsert, b: DeltaInsert): boolean {
  if (a === b) return true
  if (!deltaAttributesEqual(a.attributes, b.attributes)) return false
  if (typeof a.insert === "string" && typeof b.insert === "string") {
    return a.insert === b.insert
  }
  if (typeof a.insert !== "object" || typeof b.insert !== "object") return false
  return deepEqual(a.insert, b.insert)
}

function tryAppendCodeDelta(
  container: HTMLElement,
  oldDelta: DeltaInsert[],
  newDelta: DeltaInsert[],
): boolean {
  if (container.lastElementChild?.localName !== "c-line") {
    return false
  }
  let oldText = ""
  for (const item of oldDelta) {
    if (typeof item.insert !== "string") return false
    if (item.attributes && Object.keys(item.attributes).length > 0) return false
    oldText += item.insert
  }
  let newText = ""
  for (const item of newDelta) {
    if (typeof item.insert !== "string") return false
    if (item.attributes && Object.keys(item.attributes).length > 0) return false
    newText += item.insert
  }
  if (!newText.startsWith(oldText)) {
    return false
  }
  const extra = newText.slice(oldText.length)
  if (!extra) {
    return true
  }
  return appendCodeLineText(container, extra)
}

function applyInlineDelta(
  container: HTMLElement,
  oldDelta: DeltaInsert[],
  newDelta: DeltaInsert[],
  inlineEmbeds?: SnapshotViewerOptions["inlineEmbeds"],
): boolean {
  const commonLen = Math.min(oldDelta.length, newDelta.length)

  for (let i = 0; i < commonLen; i += 1) {
    const oldItem = oldDelta[i]!
    const newItem = newDelta[i]!
    const child = container.childNodes[i]
    if (!child || child.nodeType !== Node.ELEMENT_NODE) {
      return false
    }
    const cElement = child as HTMLElement
    if (cElement.tagName !== "C-ELEMENT") {
      return false
    }

    if (deltaUnitEqual(oldItem, newItem)) {
      continue
    }

    if (
      typeof oldItem.insert === "string" &&
      typeof newItem.insert === "string" &&
      deltaAttributesEqual(oldItem.attributes, newItem.attributes)
    ) {
      // Same attribute run, only text changed → surgical CharacterData ops.
      if (!patchTextInCElement(cElement, oldItem.insert, newItem.insert)) {
        return false
      }
      continue
    }

    // Attributes, embed type or text-vs-embed changed → replace just this c-element.
    const replacement = renderInline([newItem], inlineEmbeds).firstElementChild as HTMLElement | null
    if (!replacement) {
      return false
    }
    container.replaceChild(replacement, cElement)
  }

  if (newDelta.length > oldDelta.length) {
    const extras = renderInline(newDelta.slice(oldDelta.length), inlineEmbeds)
    container.appendChild(extras)
  } else if (oldDelta.length > newDelta.length) {
    while (container.childNodes.length > newDelta.length) {
      container.removeChild(container.lastChild!)
    }
  }

  return true
}

function patchTextInCElement(cElement: HTMLElement, oldText: string, newText: string): boolean {
  if (oldText === newText) return true
  const textNode = findFirstTextNode(cElement)
  if (!textNode) {
    cElement.textContent = newText
    return true
  }

  const minLen = Math.min(oldText.length, newText.length)
  let prefix = 0
  while (prefix < minLen && oldText.charCodeAt(prefix) === newText.charCodeAt(prefix)) {
    prefix += 1
  }
  let suffix = 0
  while (
    suffix < minLen - prefix &&
    oldText.charCodeAt(oldText.length - 1 - suffix) === newText.charCodeAt(newText.length - 1 - suffix)
  ) {
    suffix += 1
  }

  const deleteCount = oldText.length - prefix - suffix
  const insertText = newText.slice(prefix, newText.length - suffix)

  // Bail out if the text node content got out of sync somehow (e.g. modified by enhancements).
  if (textNode.data !== oldText) {
    textNode.data = newText
    return true
  }

  if (deleteCount > 0) {
    textNode.deleteData(prefix, deleteCount)
  }
  if (insertText.length > 0) {
    textNode.insertData(prefix, insertText)
  }
  return true
}

function findFirstTextNode(node: Node): Text | null {
  if (node.nodeType === Node.TEXT_NODE) return node as Text
  for (let i = 0; i < node.childNodes.length; i += 1) {
    const found = findFirstTextNode(node.childNodes[i]!)
    if (found) return found
  }
  return null
}

function findLastTextNode(node: Node): Text | null {
  if (node.nodeType === Node.TEXT_NODE) return node as Text
  for (let i = node.childNodes.length - 1; i >= 0; i -= 1) {
    const found = findLastTextNode(node.childNodes[i]!)
    if (found) return found
  }
  return null
}

function tryAppendOnlyDelta(
  container: HTMLElement,
  oldDelta: DeltaInsert[],
  newDelta: DeltaInsert[],
  inlineEmbeds?: SnapshotViewerOptions["inlineEmbeds"],
): boolean {
  // Only handle pure-text deltas; embeds change structure and need real diffing.
  for (const item of oldDelta) {
    if (typeof item.insert !== "string") return false
  }
  for (const item of newDelta) {
    if (typeof item.insert !== "string") return false
  }

  // All leading items must match exactly (same text, same attrs).
  if (newDelta.length < oldDelta.length) return false
  const leading = oldDelta.length - 1
  for (let i = 0; i < leading; i += 1) {
    if (!deltaUnitEqual(oldDelta[i]!, newDelta[i]!)) return false
  }

  // The last old delta item must be a text prefix of the corresponding new item,
  // with identical attributes. Items beyond old.length are appended as new c-elements.
  let tailOldText = ""
  let tailNewText = ""
  if (oldDelta.length > 0) {
    const oldLast = oldDelta[oldDelta.length - 1]!
    const newAtLast = newDelta[oldDelta.length - 1]!
    if (!deltaAttributesEqual(oldLast.attributes, newAtLast.attributes)) return false
    const oldText = oldLast.insert as string
    const newText = newAtLast.insert as string
    if (!newText.startsWith(oldText)) return false
    tailOldText = oldText
    tailNewText = newText
  }

  // Compute append tail to the existing last text node (if any).
  const extraInLastItem = tailNewText.slice(tailOldText.length)
  if (extraInLastItem.length > 0) {
    const lastText = findLastTextNode(container)
    if (!lastText) return false
    lastText.appendData(extraInLastItem)
  }

  // Append entirely new delta items as fresh c-elements.
  if (newDelta.length > oldDelta.length) {
    const extras = renderInline(newDelta.slice(oldDelta.length), inlineEmbeds)
    container.appendChild(extras)
  }

  return true
}
