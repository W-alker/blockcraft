import { Awareness } from 'y-protocols/awareness';
import { skip, Subject, takeUntil } from 'rxjs';
import {debounce, getScrollContainer} from "../global";
import {
  BlockSelection,
  EditableBlockComponent,
  FakeRange,
  ISelectionJSON,
  ISelectionPointJSON,
} from "../framework";
import {
  getEffectiveCssZoom,
  getElementVisualRect,
  getZoomRectCapabilities,
  scaleDomRect,
  type ZoomRectCapabilities,
} from "../framework/utils/visual-rect";
import {
  resolveCollaborationCursorColor,
} from "./collaboration-cursor-color";
import type {
  CollaborationCursorColors,
  CollaborationUser,
} from "./collaboration-cursor-color";

export {resolveCollaborationCursorColor} from "./collaboration-cursor-color";
export type {CollaborationUser} from "./collaboration-cursor-color";

export interface BlockCraftAwarenessConfig {
  throttleTime?: number;
  shouldRenderRemoteCursor?: (state: Readonly<Record<string, unknown>>) => boolean;
  /**
   * 远端协作者姓名标签在展示后自动隐藏的时长（毫秒）。
   * - 缺省：3000ms（进入、虚拟滚动重新挂载或远端光标移动后显示 3 秒自动隐藏，鼠标移到伪光标上时再次显示）。
   * - 传 `false` 或 `<= 0`：关闭自动隐藏，标签始终常驻显示。
   */
  labelAutoHideMs?: number | false;
}

const DEFAULT_LABEL_AUTO_HIDE_MS = 3000;
const LABEL_FADE_OUT_MS = 180;
const THIN_CARET_MAX_WIDTH = 8;
const CARET_HIT_SLOP_X = 8;
const CARET_HIT_SLOP_Y = 3;
const RANGE_HIT_SLOP_X = 2;
const RANGE_HIT_SLOP_Y = 2;

type RenderTrigger = 'redraw' | 'remote-move';

interface LabelEntry {
  anchor: HTMLElement;
  visible: boolean;
  fadeUntil: number;
}

interface VisualRectContext {
  caps: ZoomRectCapabilities;
  zoom: number | null;
}

interface HitBox {
  readonly left: number;
  readonly right: number;
  readonly top: number;
  readonly bottom: number;
}

interface LabelVisibilityBatchItem {
  label: HTMLElement;
  visible: boolean;
  hovered: boolean;
  precomputedAnchorRect?: DOMRect | null;
}

interface MeasuredViewportBounds {
  viewportLeft: number;
  viewportTop: number;
  viewportWidth: number;
  viewportHeight: number;
  nextLeft: number;
  nextTop: number;
}

function createVisualRectContext(ownerDocument: Document): VisualRectContext {
  return {
    caps: getZoomRectCapabilities(ownerDocument),
    zoom: null,
  };
}

function readElementVisualRectWithContext(
  element: Element,
  ctx: VisualRectContext,
): DOMRect {
  const rect = element.getBoundingClientRect();
  if (!ctx.caps.elementBcrDividedByZoom) return rect;
  if (ctx.zoom === null) {
    ctx.zoom = getEffectiveCssZoom(element, ctx.caps);
  }
  return scaleDomRect(rect, ctx.zoom);
}

function isSameStringArray(
  a: readonly string[] | null,
  b: readonly string[] | null,
): boolean {
  if (a === b) return true;
  if (!a || !b || a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) {
    if (a[i] !== b[i]) return false;
  }
  return true;
}

function resolveLabelAutoHideMs(value: number | false | undefined): number | null {
  if (value === undefined) return DEFAULT_LABEL_AUTO_HIDE_MS;
  if (value === false) return null;
  return Number.isFinite(value) && value > 0 ? value : null;
}

function isSameSelectionPoint(
  a: ISelectionPointJSON | null | undefined,
  b: ISelectionPointJSON | null | undefined,
): boolean {
  if (a === b) return true;
  if (!a || !b) return false;
  return (
    a.blockId === b.blockId &&
    a.type === b.type &&
    a.offset === b.offset &&
    a.side === b.side &&
    a.index === b.index &&
    a.tableId === b.tableId
  );
}

function isSameSelectionJSON(
  a: ISelectionJSON | null,
  b: ISelectionJSON | null,
): boolean {
  if (a === b) return true;
  if (!a || !b) return false;
  return (
    a.commonParent === b.commonParent &&
    isSameSelectionPoint(a.anchor, b.anchor) &&
    isSameSelectionPoint(a.head, b.head)
  );
}

interface IAwarenessState {
  cursor: ISelectionJSON | null;
  user: CollaborationUser;

  [key: string]: any
}

type clientId = number;

class CursorLabelLayer {
  private readonly entries = new Map<HTMLElement, LabelEntry>();
  private readonly hostElement: HTMLElement;
  private viewportBoundsDirty = true;
  private hasMeasuredBounds = false;
  private containerZoom: number | null = null;
  private viewportLeft = 0;
  private viewportTop = 0;
  private viewportWidth = 0;
  private viewportHeight = 0;
  private appliedLeft = 0;
  private appliedTop = 0;
  private appliedWidth = -1;
  private appliedHeight = -1;

  constructor(private readonly scrollContainer: HTMLElement | null) {
    const ownerDocument = scrollContainer?.ownerDocument ?? document;
    const host = ownerDocument.createElement('div');
    host.classList.add('blockcraft-cursor-label-layer');
    host.setAttribute('data-blockcraft-cursor-label-layer', 'true');
    host.setAttribute('contenteditable', 'false');
    host.setAttribute('aria-hidden', 'true');
    host.style.left = '0px';
    host.style.top = '0px';
    this._resolveMountContainer(ownerDocument).appendChild(host);
    this.hostElement = host;
  }

  attach(label: HTMLElement, anchor: HTMLElement, visible = true) {
    if (!anchor.isConnected) {
      this.detach(label);
      return;
    }
    this._ensureMounted();
    if (this.viewportBoundsDirty) this.refreshViewportBounds();
    const now = this._now();
    const prev = this.entries.get(label);
    const fadeUntil = visible
      ? 0
      : (prev?.visible ? now + LABEL_FADE_OUT_MS : (prev?.fadeUntil ?? 0));
    this.entries.set(label, {anchor, visible, fadeUntil});
    label.setAttribute('data-visible', visible ? 'true' : 'false');
    if (label.parentElement !== this.hostElement) {
      this.hostElement.appendChild(label);
    }
    if (visible || fadeUntil > now) {
      this._updatePosition(label, anchor);
    }
  }

  setVisible(label: HTMLElement, visible: boolean, precomputedAnchorRect?: DOMRect | null) {
    const entry = this.entries.get(label);
    if (!entry) return;
    if (!entry.anchor.isConnected) {
      this.detach(label);
      return;
    }
    if (entry.visible === visible) return;
    if (visible) {
      this._ensureMounted();
      // Re-sync scroll container viewport bounds on reveal in case an outer
      // banner/sidebar shifted the editor without firing window.resize or scroll.
      const measuredBounds = this._measureViewportBounds();
      const anchorRect = precomputedAnchorRect ?? getElementVisualRect(entry.anchor);
      this._commitViewportBounds(measuredBounds);
      entry.visible = true;
      entry.fadeUntil = 0;
      label.style.left = `${anchorRect.left - this.viewportLeft}px`;
      label.style.top = `${anchorRect.top - this.viewportTop}px`;
      label.setAttribute('data-visible', 'true');
    } else {
      entry.visible = false;
      entry.fadeUntil = this._now() + LABEL_FADE_OUT_MS;
      label.setAttribute('data-visible', 'false');
    }
  }

  /**
   * 批量提交多个标签的悬停/显隐变更：严格遵循先读后写，避免多光标同时显现时发生同步回流。
   */
  applyHoverVisibilityBatch(
    items: readonly LabelVisibilityBatchItem[],
    ctx?: VisualRectContext,
  ) {
    if (items.length === 0) return;
    const now = this._now();
    let needsBoundsMeasure = false;
    for (let i = 0; i < items.length; i++) {
      const item = items[i];
      const entry = this.entries.get(item.label);
      if (entry && entry.anchor.isConnected && !entry.visible && item.visible) {
        needsBoundsMeasure = true;
        break;
      }
    }

    let measuredBounds: MeasuredViewportBounds | null = null;
    if (needsBoundsMeasure) {
      this._ensureMounted();
      measuredBounds = this._measureViewportBounds();
    }
    const vLeft = measuredBounds ? measuredBounds.viewportLeft : this.viewportLeft;
    const vTop = measuredBounds ? measuredBounds.viewportTop : this.viewportTop;
    const readCtx = ctx ?? createVisualRectContext(this.hostElement.ownerDocument);

    // Phase 1: Read-only geometry collection.
    const planned: Array<{
      item: LabelVisibilityBatchItem;
      entry: LabelEntry | null;
      detached: boolean;
      visibilityChanged: boolean;
      left?: number;
      top?: number;
    }> = [];
    for (let i = 0; i < items.length; i++) {
      const item = items[i];
      const entry = this.entries.get(item.label) ?? null;
      if (!entry) {
        planned.push({item, entry: null, detached: false, visibilityChanged: false});
        continue;
      }
      if (!entry.anchor.isConnected) {
        planned.push({item, entry, detached: true, visibilityChanged: false});
        continue;
      }
      const visibilityChanged = entry.visible !== item.visible;
      if (visibilityChanged && item.visible) {
        const anchorRect =
          item.precomputedAnchorRect ??
          readElementVisualRectWithContext(entry.anchor, readCtx);
        planned.push({
          item,
          entry,
          detached: false,
          visibilityChanged: true,
          left: anchorRect.left - vLeft,
          top: anchorRect.top - vTop,
        });
      } else {
        planned.push({item, entry, detached: false, visibilityChanged});
      }
    }

    // Phase 2: Write-only DOM updates.
    if (measuredBounds) {
      this._commitViewportBounds(measuredBounds);
    }
    for (let i = 0; i < planned.length; i++) {
      const step = planned[i];
      const {label, visible, hovered} = step.item;
      if (hovered) {
        label.setAttribute('data-hovered', 'true');
      } else {
        label.removeAttribute('data-hovered');
      }
      if (step.detached) {
        this.detach(label);
        continue;
      }
      if (!step.entry || !step.visibilityChanged) continue;
      step.entry.visible = visible;
      if (visible) {
        step.entry.fadeUntil = 0;
        if (step.left !== undefined && step.top !== undefined) {
          label.style.left = `${step.left}px`;
          label.style.top = `${step.top}px`;
        }
        label.setAttribute('data-visible', 'true');
      } else {
        step.entry.fadeUntil = now + LABEL_FADE_OUT_MS;
        label.setAttribute('data-visible', 'false');
      }
    }
  }

  hasRefreshableLabels(): boolean {
    const now = this._now();
    for (const entry of this.entries.values()) {
      if (entry.visible || entry.fadeUntil > now) return true;
    }
    return false;
  }

  containsViewportPoint(clientX: number, clientY: number): boolean {
    if (this.viewportBoundsDirty) this.refreshViewportBounds();
    if (this.viewportWidth <= 0 || this.viewportHeight <= 0) return true;
    return (
      clientX >= this.viewportLeft &&
      clientX <= this.viewportLeft + this.viewportWidth &&
      clientY >= this.viewportTop &&
      clientY <= this.viewportTop + this.viewportHeight
    );
  }

  detach(label: HTMLElement) {
    this.entries.delete(label);
    label.remove();
  }

  refresh(ctx?: VisualRectContext) {
    const now = this._now();
    const readCtx = ctx ?? createVisualRectContext(this.hostElement.ownerDocument);
    const positions: Array<{label: HTMLElement, left: number, top: number}> = [];
    this.entries.forEach((entry, label) => {
      if (!entry.anchor.isConnected) {
        this.detach(label);
        return;
      }
      if (!entry.visible && now >= entry.fadeUntil) {
        return;
      }
      const anchorRect = readElementVisualRectWithContext(entry.anchor, readCtx);
      positions.push({
        label,
        left: anchorRect.left - this.viewportLeft,
        top: anchorRect.top - this.viewportTop,
      });
    });
    positions.forEach(({label, left, top}) => {
      label.style.left = `${left}px`;
      label.style.top = `${top}px`;
    });
  }

  markViewportBoundsDirty() {
    this.viewportBoundsDirty = true;
    this.containerZoom = null;
  }

  refreshViewportBoundsIfDirty() {
    if (this.viewportBoundsDirty) {
      this.refreshViewportBounds();
    }
  }

  refreshViewportBounds() {
    this._ensureMounted();
    this._commitViewportBounds(this._measureViewportBounds());
  }

  destroy() {
    this.entries.forEach((_entry, label) => label.remove());
    this.entries.clear();
    this.hostElement.remove();
  }

  private _now(): number {
    return Date.now();
  }

  /**
   * 优先挂到 scrollContainer 所在的同级非缩放容器中，使人员标签留在文档所属的
   * 层叠上下文内（不会逃逸到 body 盖过宿主的局部抽屉/侧栏），同时避开滚动内容
   * 区的 CSS zoom 缩放。
   */
  private _resolveMountContainer(ownerDocument: Document): HTMLElement {
    const container = this.scrollContainer;
    if (
      !container?.isConnected ||
      container === ownerDocument.body ||
      container === ownerDocument.documentElement
    ) {
      return ownerDocument.body;
    }
    let candidate = container.parentElement;
    while (
      candidate &&
      candidate !== ownerDocument.body &&
      candidate !== ownerDocument.documentElement
    ) {
      if (Math.abs(getEffectiveCssZoom(candidate) - 1) < 0.0001) {
        return candidate;
      }
      candidate = candidate.parentElement;
    }
    return ownerDocument.body;
  }

  private _ensureMounted() {
    if (this.hostElement.isConnected) return;
    const ownerDocument = this.scrollContainer?.ownerDocument ?? this.hostElement.ownerDocument;
    this._resolveMountContainer(ownerDocument).appendChild(this.hostElement);
    this.hasMeasuredBounds = false;
    this.containerZoom = null;
    this.appliedLeft = 0;
    this.appliedTop = 0;
    this.appliedWidth = -1;
    this.appliedHeight = -1;
    this.hostElement.style.left = '0px';
    this.hostElement.style.top = '0px';
  }

  private _updatePosition(label: HTMLElement, anchor: HTMLElement) {
    const anchorRect = getElementVisualRect(anchor);
    label.style.left = `${anchorRect.left - this.viewportLeft}px`;
    label.style.top = `${anchorRect.top - this.viewportTop}px`;
  }

  private _measureViewportBounds(): MeasuredViewportBounds | null {
    const container = this.scrollContainer;
    const ownerDocument = container?.ownerDocument ?? this.hostElement.ownerDocument;
    let left: number;
    let top: number;
    let width: number;
    let height: number;
    if (
      !container?.isConnected ||
      container === ownerDocument.body ||
      container === ownerDocument.documentElement
    ) {
      left = 0;
      top = 0;
      width = ownerDocument.documentElement.clientWidth;
      height = ownerDocument.documentElement.clientHeight;
    } else {
      const caps = getZoomRectCapabilities(ownerDocument);
      const zoom = this.containerZoom ?? (this.containerZoom = getEffectiveCssZoom(container, caps));
      const rawRect = container.getBoundingClientRect();
      const rect = caps.elementBcrDividedByZoom ? scaleDomRect(rawRect, zoom) : rawRect;
      left = rect.left + container.clientLeft * zoom;
      top = rect.top + container.clientTop * zoom;
      width = container.clientWidth * zoom;
      height = container.clientHeight * zoom;
    }

    // Fast path: when viewport bounds are clean and the scroll container has not
    // shifted or resized, skip fixed-origin getComputedStyle & host BCR reads.
    if (
      !this.viewportBoundsDirty &&
      this.hasMeasuredBounds &&
      this.viewportLeft === left &&
      this.viewportTop === top &&
      this.viewportWidth === width &&
      this.viewportHeight === height
    ) {
      return null;
    }

    let fixedOriginLeft = 0;
    let fixedOriginTop = 0;
    const view = this.hostElement.ownerDocument.defaultView;
    if (
      view &&
      this.hostElement.isConnected &&
      this.hostElement.getClientRects().length > 0 &&
      view.getComputedStyle(this.hostElement).position === 'fixed'
    ) {
      const hostRect = getElementVisualRect(this.hostElement);
      fixedOriginLeft = hostRect.left - this.appliedLeft;
      fixedOriginTop = hostRect.top - this.appliedTop;
    }
    return {
      viewportLeft: left,
      viewportTop: top,
      viewportWidth: width,
      viewportHeight: height,
      nextLeft: left - fixedOriginLeft,
      nextTop: top - fixedOriginTop,
    };
  }

  private _commitViewportBounds(bounds: MeasuredViewportBounds | null) {
    this.viewportBoundsDirty = false;
    if (!bounds) return;
    this.hasMeasuredBounds = true;
    this.viewportLeft = bounds.viewportLeft;
    this.viewportTop = bounds.viewportTop;
    this.viewportWidth = bounds.viewportWidth;
    this.viewportHeight = bounds.viewportHeight;
    if (this.appliedLeft !== bounds.nextLeft) {
      this.appliedLeft = bounds.nextLeft;
      this.hostElement.style.left = `${bounds.nextLeft}px`;
    }
    if (this.appliedTop !== bounds.nextTop) {
      this.appliedTop = bounds.nextTop;
      this.hostElement.style.top = `${bounds.nextTop}px`;
    }
    if (this.appliedWidth !== bounds.viewportWidth) {
      this.appliedWidth = bounds.viewportWidth;
      this.hostElement.style.width = `${bounds.viewportWidth}px`;
    }
    if (this.appliedHeight !== bounds.viewportHeight) {
      this.appliedHeight = bounds.viewportHeight;
      this.hostElement.style.height = `${bounds.viewportHeight}px`;
    }
  }
}

class Cursor {

  private _nameSpan: HTMLElement;
  private _user: CollaborationUser;
  private _colors: CollaborationCursorColors;
  private _fakeCursor: FakeRange | null = null;
  private _selection: ISelectionJSON | null = null;
  private _normalizedSelection: BlockSelection | null = null;
  private _coveredBlockIds = new Set<string>();
  private _labelAnchor: HTMLElement | null = null;
  private _mountedRootIds: readonly string[] | null = null;
  private _projectionKey: string | null = null;
  private _projectionDeferredForView = false;
  private _autoVisible = false;
  private _hovered = false;
  private _autoHideTimer: ReturnType<typeof setTimeout> | null = null;
  private _hitBoxes: HitBox[] | null = null;
  private _hitMinX = 0;
  private _hitMaxX = 0;
  private _hitMinY = 0;
  private _hitMaxY = 0;
  private _hitCacheEpoch = -1;
  private _cachedAnchorRect: DOMRect | null = null;

  constructor(
    private readonly doc: BlockCraft.Doc,
    user: CollaborationUser,
    private readonly getLabelLayer: () => CursorLabelLayer | null,
    private readonly autoHideMs: number | null,
    private readonly runOutsideAngular: <T>(fn: () => T) => T,
  ) {
    this._user = {...user};
    this._colors = resolveCollaborationCursorColor(user);
    const nameSpan = document.createElement('span');
    nameSpan.innerText = user.name;
    nameSpan.classList.add('blockcraft-cursor-tag');
    nameSpan.style.backgroundColor = this._colors.solid;
    nameSpan.style.color = '#fff';
    this._nameSpan = nameSpan;
  }

  get hasRenderedSpans(): boolean {
    return !!this._labelAnchor && !!this._fakeCursor && this._fakeCursor.fakeSpans.length > 0;
  }

  get isHovered(): boolean {
    return this._hovered;
  }

  updateUser(user: CollaborationUser): boolean {
    const nameChanged = user.name !== this._user.name;
    const colorChanged =
      user.id !== this._user.id ||
      user.color !== this._user.color;
    if (!nameChanged && !colorChanged) return false;

    this._user = {...user};
    if (nameChanged) this._nameSpan.innerText = user.name;
    if (!colorChanged) return false;

    this._colors = resolveCollaborationCursorColor(user);
    this._nameSpan.style.backgroundColor = this._colors.solid;
    this._fakeCursor?.setColor({bgColor: this._getRangeColor()});
    return true;
  }

  updatePosition(
    selection: ISelectionJSON | null,
    mountedRootIds: readonly string[] | null = null,
    forceRender = false,
  ): boolean {
    const nextSelection = this._clampSelectionToModel(selection);
    const selectionChanged = !isSameSelectionJSON(this._selection, nextSelection);
    const mountedChanged = !isSameStringArray(this._mountedRootIds, mountedRootIds);
    if (!forceRender && !selectionChanged && !mountedChanged) {
      if (!nextSelection && !this._fakeCursor) return false;
      if (nextSelection && this._fakeCursor && !this._fakeCursor.hasLostRenderedSpans) {
        return false;
      }
    }
    this._selection = nextSelection;
    this._mountedRootIds = mountedRootIds;
    this._normalizedSelection = this._normalizeSelection(this._selection);
    this._coveredBlockIds = this._collectCoveredBlockIds(this._selection);
    if (selectionChanged && this._hovered) {
      this._setHoveredState(false);
    }
    this._render(true, selectionChanged ? 'remote-move' : 'redraw');
    return selectionChanged;
  }

  setHovered(hovered: boolean, epoch?: number) {
    if (!this._labelAnchor) hovered = false;
    if (this._hovered === hovered) return;
    this._setHoveredState(hovered);
    const precomputed =
      epoch !== undefined && this._hitCacheEpoch === epoch ? this._cachedAnchorRect : null;
    this._syncLabelVisibility(precomputed);
  }

  /**
   * 更新内部悬停状态并生成批量提交项，交由 CursorLabelLayer.applyHoverVisibilityBatch 统一先读后写。
   */
  prepareHoverVisibilityChange(
    hovered: boolean,
    epoch: number,
  ): LabelVisibilityBatchItem | null {
    if (!this._labelAnchor) hovered = false;
    if (this._hovered === hovered) return null;
    this._hovered = hovered;
    if (!this._labelAnchor) {
      if (hovered) {
        this._nameSpan.setAttribute('data-hovered', 'true');
      } else {
        this._nameSpan.removeAttribute('data-hovered');
      }
      return null;
    }
    return {
      label: this._nameSpan,
      visible: this._isLabelVisible(),
      hovered: this._hovered,
      precomputedAnchorRect:
        this._hitCacheEpoch === epoch ? this._cachedAnchorRect : null,
    };
  }

  hitTest(clientX: number, clientY: number, epoch: number, ctx?: VisualRectContext): boolean {
    if (!this._labelAnchor || !this._fakeCursor) return false;
    if (this._hitCacheEpoch !== epoch || this._hitBoxes === null) {
      this._rebuildHitBoxes(epoch, ctx);
    }
    const boxes = this._hitBoxes;
    if (!boxes || boxes.length === 0) return false;
    if (
      clientX < this._hitMinX ||
      clientX > this._hitMaxX ||
      clientY < this._hitMinY ||
      clientY > this._hitMaxY
    ) {
      return false;
    }
    for (let i = 0; i < boxes.length; i++) {
      const b = boxes[i];
      if (
        clientX >= b.left &&
        clientX <= b.right &&
        clientY >= b.top &&
        clientY <= b.bottom
      ) {
        return true;
      }
    }
    return false;
  }

  refreshAfterTextViewChange(affectedBlockIds: ReadonlySet<string>) {
    if (!this._selection) return;
    for (const id of affectedBlockIds) {
      if (!this._coveredBlockIds.has(id)) continue;
      const projectionNeedsRetry = this._projectionDeferredForView;
      this._selection = this._clampSelectionToModel(this._selection);
      this._normalizedSelection = this._normalizeSelection(this._selection);
      this._coveredBlockIds = this._collectCoveredBlockIds(this._selection);
      if (
        projectionNeedsRetry ||
        !this._fakeCursor ||
        this._fakeCursor.hasLostRenderedSpans
      ) {
        this._render(true, 'redraw');
      }
      return;
    }
  }

  refreshAfterViewChange(mountedRootIds: readonly string[]) {
    this._mountedRootIds = mountedRootIds;
    this._render(false, 'redraw');
  }

  refreshAfterStructureChange() {
    if (!this._selection) return;
    this._selection = this._clampSelectionToModel(this._selection);
    this._normalizedSelection = this._normalizeSelection(this._selection);
    this._coveredBlockIds = this._collectCoveredBlockIds(this._selection);
    this._render(true, 'redraw');
  }

  private _render(force: boolean, trigger: RenderTrigger = 'redraw') {
    const hadLabelAnchor = this._labelAnchor !== null;
    const projectionKey = this._projectionSignature();
    if (!force && projectionKey === this._projectionKey) {
      if (this._fakeCursor && !this._fakeCursor.hasLostRenderedSpans) return;
      if (!this._fakeCursor && !projectionKey) return;
    }
    this._projectionKey = projectionKey;
    this._invalidateHitCache();

    this.getLabelLayer()?.detach(this._nameSpan);
    this._labelAnchor = null;
    if (this._fakeCursor) {
      this._fakeCursor.destroy();
      this._fakeCursor = null;
    }
    this._projectionDeferredForView = false;
    if (!this._selection || (this._isSparseView() && !projectionKey)) {
      this._resetLabelVisibilityState();
      return;
    }
    try {
      const projectionSelection = this._normalizedSelection;
      if (!projectionSelection || !this._canProjectSelection(projectionSelection)) {
        this._projectionDeferredForView = !!projectionSelection;
        this._resetLabelVisibilityState();
        return;
      }
      this._fakeCursor = this.doc.selection.createFakeRange(projectionSelection, {
        bgColor: this._getRangeColor(),
        minCursorWidth: 2
      });
      const labelHost = this._fakeCursor.fakeSpans[0]?.firstElementChild;
      if (labelHost instanceof HTMLElement) {
        this._labelAnchor = labelHost;
        if (!hadLabelAnchor || trigger === 'remote-move') {
          this._startAutoShowTimer();
        }
        this.refreshLabelPosition();
      } else {
        this._resetLabelVisibilityState();
      }
    } catch (e) {
      this._resetLabelVisibilityState();
      this.doc.logger.warn(`update cursor error: ${e}`);
    }
  }

  private _isLabelVisible(): boolean {
    if (this.autoHideMs === null) return true;
    return this._autoVisible || this._hovered;
  }

  private _startAutoShowTimer() {
    if (this.autoHideMs === null) return;
    this._clearAutoHideTimer();
    this._autoVisible = true;
    this._autoHideTimer = this.runOutsideAngular(() =>
      setTimeout(() => {
        this._autoHideTimer = null;
        this._autoVisible = false;
        this._syncLabelVisibility();
      }, this.autoHideMs!),
    );
  }

  private _clearAutoHideTimer() {
    if (this._autoHideTimer !== null) {
      clearTimeout(this._autoHideTimer);
      this._autoHideTimer = null;
    }
  }

  private _resetLabelVisibilityState() {
    this._clearAutoHideTimer();
    this._autoVisible = false;
    this._setHoveredState(false);
  }

  private _setHoveredState(hovered: boolean) {
    this._hovered = hovered;
    if (hovered) {
      this._nameSpan.setAttribute('data-hovered', 'true');
    } else {
      this._nameSpan.removeAttribute('data-hovered');
    }
  }

  private _syncLabelVisibility(precomputedAnchorRect?: DOMRect | null) {
    if (!this._labelAnchor) return;
    this.getLabelLayer()?.setVisible(this._nameSpan, this._isLabelVisible(), precomputedAnchorRect);
  }

  private _invalidateHitCache() {
    this._hitBoxes = null;
    this._hitCacheEpoch = -1;
    this._cachedAnchorRect = null;
  }

  private _rebuildHitBoxes(epoch: number, ctx?: VisualRectContext) {
    const boxes: HitBox[] = [];
    let minX = Infinity;
    let maxX = -Infinity;
    let minY = Infinity;
    let maxY = -Infinity;
    let anchorRect: DOMRect | null = null;
    const spans = this._fakeCursor?.fakeSpans;
    const ownerDocument = this._labelAnchor?.ownerDocument ?? document;
    const readCtx = ctx ?? createVisualRectContext(ownerDocument);

    const pushElement = (el: HTMLElement) => {
      const rect = readElementVisualRectWithContext(el, readCtx);
      if (el === this._labelAnchor) {
        anchorRect = rect;
      }
      if (rect.width <= 0 && rect.height <= 0) return;
      const isThinCaret = rect.width <= THIN_CARET_MAX_WIDTH;
      const slopX = isThinCaret ? CARET_HIT_SLOP_X : RANGE_HIT_SLOP_X;
      const slopY = isThinCaret ? CARET_HIT_SLOP_Y : RANGE_HIT_SLOP_Y;
      const left = rect.left - slopX;
      const right = rect.right + slopX;
      const top = rect.top - slopY;
      const bottom = rect.bottom + slopY;
      boxes.push({left, right, top, bottom});
      if (left < minX) minX = left;
      if (right > maxX) maxX = right;
      if (top < minY) minY = top;
      if (bottom > maxY) maxY = bottom;
    };

    if (spans) {
      for (let i = 0; i < spans.length; i++) {
        const span = spans[i];
        if (!span.isConnected) continue;
        const children = span.children;
        if (children.length === 0) {
          pushElement(span);
          continue;
        }
        for (let j = 0; j < children.length; j++) {
          const part = children[j];
          if (part instanceof HTMLElement && part.isConnected) {
            pushElement(part);
          }
        }
      }
    }

    this._hitBoxes = boxes;
    this._hitMinX = minX;
    this._hitMaxX = maxX;
    this._hitMinY = minY;
    this._hitMaxY = maxY;
    this._cachedAnchorRect = anchorRect;
    this._hitCacheEpoch = epoch;
  }

  private _isSparseView() {
    return this.doc.virtualization?.enabled === true;
  }

  private _getRangeColor() {
    return this._normalizedSelection?.collapsed
      ? this._colors.solid
      : this._colors.selection;
  }

  private _normalizeSelection(selection: ISelectionJSON | null) {
    if (!selection) return null;
    try {
      return this.doc.selection.createSelection(selection);
    } catch {
      return null;
    }
  }

  private _clampSelectionToModel(
    selection: ISelectionJSON | null,
  ): ISelectionJSON | null {
    if (!selection) return null;
    const anchor = this._clampPointToModel(selection.anchor);
    const head = this._clampPointToModel(selection.head);
    if (anchor === selection.anchor && head === selection.head) return selection;
    return {...selection, anchor, head};
  }

  private _clampPointToModel(point: ISelectionPointJSON): ISelectionPointJSON {
    try {
      if (point.type === 'text') {
        const length = this.doc.model?.getTextLength?.(point.blockId);
        if (!Number.isFinite(length)) return point;
        const offset = Math.max(0, Math.min(point.offset ?? 0, length));
        return offset === point.offset ? point : {...point, offset};
      }
      if (point.type === 'boundary') {
        const children = this.doc.model?.getChildrenIds?.(point.blockId);
        if (!children) return point;
        const index = Math.max(0, Math.min(point.index ?? 0, children.length));
        return index === point.index ? point : {...point, index};
      }
    } catch {
      // A concurrent deletion can invalidate the endpoint between awareness
      // delivery and projection. Existing liveness checks will hide it.
    }
    return point;
  }

  private _canProjectTextThrough(blockId: string, requiredOffset: number): boolean {
    try {
      if (this._isSparseView() && !this.doc.vm.isMounted(blockId)) return true;
      const block = this.doc.getBlockById(blockId);
      if (!this.doc.isEditable(block)) return true;
      const length = (block as EditableBlockComponent).runtime?.textLength;
      return Number.isFinite(length) && requiredOffset <= length;
    } catch {
      return false;
    }
  }

  private _canProjectSelection(selection: BlockSelection): boolean {
    try {
      const start = selection.start;
      const end = selection.end;
      const firstBlockId = selection.firstBlockId;
      const lastBlockId = selection.lastBlockId;

      if (start.type === 'text') {
        const requiredOffset = selection.isInSameBlock && end.type === 'text'
          ? end.offset
          : start.block.textLength;
        if (!this._canProjectTextThrough(firstBlockId, requiredOffset)) return false;
      }
      if (
        !selection.isInSameBlock &&
        end.type === 'text' &&
        !this._canProjectTextThrough(lastBlockId, end.offset)
      ) {
        return false;
      }

      for (const blockId of this._coveredBlockIds) {
        if (blockId === firstBlockId || blockId === lastBlockId) continue;
        if (this._isSparseView() && !this.doc.vm.isMounted(blockId)) continue;
        const block = this.doc.getBlockById(blockId);
        if (
          this.doc.isEditable(block) &&
          !this._canProjectTextThrough(blockId, block.textLength)
        ) {
          return false;
        }
      }
      return true;
    } catch {
      return false;
    }
  }

  private _projectionSignature(): string | null {
    if (!this._isSparseView()) return null;
    const selection = this._normalizedSelection;
    if (!selection || !this._mountedRootIds?.length) return '';

    let startRootId: string | null;
    let endRootId: string | null;
    try {
      startRootId = this._rootUnitId(selection.firstBlockId);
      endRootId = this._rootUnitId(selection.lastBlockId);
    } catch {
      return '';
    }
    if (!startRootId || !endRootId) return '';

    const relevant: string[] = [];
    for (const rootId of this._mountedRootIds) {
      if (rootId === startRootId || rootId === endRootId) {
        relevant.push(rootId);
        continue;
      }
      if (startRootId === endRootId) continue;
      try {
        if (selection.contains(rootId)) relevant.push(rootId);
      } catch {
        // A concurrent structure change can invalidate one remote endpoint.
      }
    }
    return relevant.join('\u0000');
  }

  private _rootUnitId(blockId: string): string | null {
    const path = this.doc.model.getPath(blockId);
    if (!path || path[0] !== this.doc.rootId) return null;
    return path[1] ?? (blockId === this.doc.rootId ? this.doc.rootId : null);
  }

  refreshLabelPosition() {
    if (!this._labelAnchor) return;
    this.getLabelLayer()?.attach(this._nameSpan, this._labelAnchor, this._isLabelVisible());
  }

  private _collectCoveredBlockIds(selection: ISelectionJSON | null) {
    const ids = new Set<string>();
    if (!selection) return ids;
    ids.add(selection.anchor.blockId);
    ids.add(selection.head.blockId);
    if (selection.anchor.tableId) ids.add(selection.anchor.tableId);
    if (selection.head.tableId) ids.add(selection.head.tableId);
    if (selection.anchor.blockId === selection.head.blockId) return ids;
    try {
      this.doc.queryBlocksBetween(
        selection.anchor.blockId,
        selection.head.blockId,
        true,
      ).forEach(id => ids.add(id));
    } catch {
      // Endpoint IDs are sufficient for stale/deleted cross-block selections.
    }
    return ids;
  }

  destroy() {
    this._invalidateHitCache();
    this._resetLabelVisibilityState();
    this._selection = null;
    this._normalizedSelection = null;
    this._coveredBlockIds.clear();
    this._labelAnchor = null;
    this._mountedRootIds = null;
    this._projectionKey = null;
    this._projectionDeferredForView = false;
    this.getLabelLayer()?.detach(this._nameSpan);
    this._fakeCursor?.destroy();
    this._fakeCursor = null;
  }

}

export class BlockCraftAwareness {
  private cursors = new Map<clientId, Cursor>();
  private _states!: Map<clientId, IAwarenessState>
  private readonly _destroy$ = new Subject<void>();
  private _destroyed = false;
  private _awarenessChangeHandler!: (changes: any, origin: any) => void;
  private _pendingTextViewChanges = new Set<string>();
  private _textViewRefreshScheduled = false;
  private _labelLayer: CursorLabelLayer | null = null;
  private _labelRefreshFrame: number | null = null;
  private _mountedRootIds: readonly string[] | null = null;
  private _localCursorEnabled = true;
  private readonly _labelAutoHideMs: number | null;
  private _pointerTarget: HTMLElement | null = null;
  private _rootHost: HTMLElement | null = null;
  private _lastPointer: {x: number; y: number} | null = null;
  private _hoverCheckFrame: number | null = null;
  private _resizeObserver: ResizeObserver | null = null;
  private _observedContainerSizes = new Map<Element, {width: number; height: number}>();
  private _geometryEpoch = 0;

  private _localUser?: IAwarenessState['user'];

  get localUser() {
    return this._localUser;
  }

  public readonly onUserChange$ = new Subject<IAwarenessState['user'][]>();

  constructor(private readonly doc: BlockCraft.Doc,
              private readonly awareness: Awareness,
              private readonly config: BlockCraftAwarenessConfig = {}) {
    this._labelAutoHideMs = resolveLabelAutoHideMs(config.labelAutoHideMs);

    this.doc.selection.selectionChange$.pipe(
      takeUntil(this._destroy$),
      takeUntil(this.doc.onDestroy$),
    ).subscribe(debounce(selection => {
      this.awareness.setLocalStateField(
        'cursor',
        this._localCursorEnabled ? selection?.toJSON() : null,
      );
    }, config.throttleTime ?? 100));

    this.doc.crud.onTextUpdate$.pipe(
      takeUntil(this._destroy$),
      takeUntil(this.doc.onDestroy$),
    ).subscribe(event => {
      if (this.cursors.size === 0) return;
      this._geometryEpoch++;
      event.transactions.forEach(transaction => {
        this._pendingTextViewChanges.add(transaction.block.id);
      });
      this._scheduleTextViewRefresh();
    });

    this.doc.afterInit(root => {
      if (this._destroyed) return;
      this._rootHost = root.hostElement;
      if (this.doc.virtualization?.enabled) {
        this._mountedRootIds = this.doc.vm.getMountedRootChildIds();
      }
      const scrollContainer = this.doc.scrollContainer ??
        this.doc.config?.scrollContainer ??
        getScrollContainer(root.hostElement);
      this._labelLayer ??= new CursorLabelLayer(scrollContainer);
      const ownerDocument = root.hostElement.ownerDocument;
      const isDedicatedScrollContainer =
        !!scrollContainer?.isConnected &&
        scrollContainer !== ownerDocument.body &&
        scrollContainer !== ownerDocument.documentElement;
      this._observeLayoutResize(
        isDedicatedScrollContainer ? scrollContainer : null,
        root.hostElement,
      );
      if (this._labelAutoHideMs !== null) {
        const pointerTarget = isDedicatedScrollContainer
          ? scrollContainer
          : root.hostElement;
        this._attachPointerListeners(pointerTarget);
      }
      this.cursors.forEach(cursor => cursor.refreshLabelPosition());
    });
    this._runOutsideAngular(() => {
      document.addEventListener('scroll', this._handleScroll, true);
      window.addEventListener('resize', this._handleResize, {passive: true});
    });
    this.doc.viewScale?.change$?.pipe(
      skip(1),
      takeUntil(this._destroy$),
      takeUntil(this.doc.onDestroy$),
    ).subscribe(() => {
      this._geometryEpoch++;
      this._labelLayer?.markViewportBoundsDirty();
      this._scheduleLabelRefresh();
    });
    this.doc.onDestroy$.pipe(takeUntil(this._destroy$)).subscribe(() => this.destroy());

    if (this.doc.virtualization?.enabled) {
      if (this.doc.isInitialized) {
        this._mountedRootIds = this.doc.vm.getMountedRootChildIds();
      }
      this.doc.virtualization.viewChange$.pipe(
        takeUntil(this._destroy$),
        takeUntil(this.doc.onDestroy$),
      ).subscribe(({mountedRootIds}) => {
        this._geometryEpoch++;
        this._mountedRootIds = mountedRootIds;
        this.cursors.forEach(cursor => cursor.refreshAfterViewChange(mountedRootIds));
      });
      this.doc.model.structureChange$.pipe(
        takeUntil(this._destroy$),
        takeUntil(this.doc.onDestroy$),
      ).subscribe(() => {
        this._geometryEpoch++;
        this.cursors.forEach(cursor => cursor.refreshAfterStructureChange());
      });
    }

    this._states = this.awareness.getStates() as Map<clientId, IAwarenessState>;

    this._awarenessChangeHandler = (changes: any, origin: any) => {
        if (changes.added.length) {
          changes.added.forEach((id: number) => {
            const state = this._states.get(id)!;
            this.addCursor(id);

            if ('cursor' in state) {
              this.doc.afterInit(() => {
                this.cursors.get(id)?.updatePosition(state['cursor'], this._mountedRootIds);
              });
            }
          });

          this.onUserChange$.next(this.getUsers());
        }

        if (changes.updated.length && origin !== 'local') {
          changes.updated.forEach((id: number) => {
            const state = this._states.get(id);
            if (!state || !state.user) return;
            if (this._localUser?.id === state.user.id) {
              this.removeCursor(id);
              return;
            }
            if (!this._shouldRenderRemoteCursor(state)) {
              this.removeCursor(id);
              return;
            }
            if (!this.cursors.has(id)) {
              this.addCursor(id);
            }
            const cursor = this.cursors.get(id);
            if (!cursor) return;
            const wasHovered = cursor.isHovered;
            const colorChanged = cursor.updateUser(state.user);
            const selectionChanged = cursor.updatePosition(
              state['cursor'],
              this._mountedRootIds,
              colorChanged,
            );
            if (
              selectionChanged &&
              wasHovered &&
              this._lastPointer &&
              cursor.hasRenderedSpans &&
              (!this._labelLayer || this._labelLayer.containsViewportPoint(this._lastPointer.x, this._lastPointer.y))
            ) {
              cursor.setHovered(
                cursor.hitTest(this._lastPointer.x, this._lastPointer.y, this._geometryEpoch),
                this._geometryEpoch,
              );
            }
          });
        }

        if (changes.removed.length) {
          changes.removed.forEach((id: number) => {
            this.removeCursor(id);
          });
          this.onUserChange$.next(this.getUsers());
        }
      };
    this.awareness.on('change', this._awarenessChangeHandler);

  }

  setLocalUser(user: IAwarenessState['user']) {
    this.awareness.setLocalStateField('user', this._localUser = user);
  }

  /**
   * Enables or suppresses this client's collaboration cursor without
   * disabling remote cursor rendering or tearing down Awareness.
   *
   * Host presence layers can use this for viewing/readonly states. Re-enabling
   * publishes the current canonical BlockCraft selection immediately.
   */
  setLocalCursorEnabled(enabled: boolean) {
    if (this._destroyed || this._localCursorEnabled === enabled) return;
    this._localCursorEnabled = enabled;
    this.awareness.setLocalStateField(
      'cursor',
      enabled ? this.doc.selection.value?.toJSON() ?? null : null,
    );
  }

  get localCursorEnabled() {
    return this._localCursorEnabled;
  }

  getUsers() {
    return Array.from(this._states.values()).map(state => state.user);
  }

  protected addCursor(clientId: number) {
    const state = this._states.get(clientId)
    if (
      !state ||
      !state.user ||
      !this._shouldRenderRemoteCursor(state) ||
      this._localUser?.id === state.user.id ||
      this.cursors.has(clientId)
    ) return;
    this.cursors.set(clientId, new Cursor(
      this.doc,
      state.user,
      () => this._labelLayer,
      this._labelAutoHideMs,
      this._runOutsideAngular,
    ));
  }

  protected removeCursor(clientId: number) {
    this.cursors.get(clientId)?.destroy();
    this.cursors.delete(clientId);
  }

  private _shouldRenderRemoteCursor(state: IAwarenessState) {
    return this.config.shouldRenderRemoteCursor?.(state) ?? true;
  }

  private readonly _runOutsideAngular = <T>(fn: () => T): T => {
    return this.doc.ngZone ? this.doc.ngZone.runOutsideAngular(fn) : fn();
  };

  private _observeLayoutResize(
    scrollContainer: HTMLElement | null,
    rootHost: HTMLElement,
  ) {
    if (this._resizeObserver || typeof ResizeObserver === 'undefined') return;
    this._observedContainerSizes.clear();
    const ownerDocument = rootHost.ownerDocument;
    const parent = scrollContainer?.parentElement ?? null;
    const observeParent =
      !!parent &&
      parent !== ownerDocument.body &&
      parent !== ownerDocument.documentElement;
    const observeRootHost =
      rootHost.isConnected &&
      rootHost !== scrollContainer &&
      rootHost !== parent;
    if (!scrollContainer && !observeRootHost) return;
    this._runOutsideAngular(() => {
      const observer = new ResizeObserver(entries => {
        if (this._destroyed) return;
        let viewportChanged = false;
        let contentChanged = false;
        for (let i = 0; i < entries.length; i++) {
          const entry = entries[i];
          const rect = entry.contentRect;
          const prev = this._observedContainerSizes.get(entry.target);
          this._observedContainerSizes.set(entry.target, {width: rect.width, height: rect.height});
          if (
            prev &&
            (Math.abs(prev.width - rect.width) >= 0.5 || Math.abs(prev.height - rect.height) >= 0.5)
          ) {
            if (entry.target === rootHost) {
              contentChanged = true;
            } else {
              viewportChanged = true;
            }
          }
        }
        if (viewportChanged || contentChanged) {
          this._geometryEpoch++;
        }
        if (!viewportChanged) return;
        this._labelLayer?.markViewportBoundsDirty();
        this._scheduleLabelRefresh();
      });
      if (scrollContainer) {
        observer.observe(scrollContainer);
      }
      if (observeParent) {
        observer.observe(parent);
      }
      if (observeRootHost) {
        observer.observe(rootHost);
      }
      this._resizeObserver = observer;
    });
  }

  private _attachPointerListeners(target: HTMLElement) {
    if (this._pointerTarget === target) return;
    this._detachPointerListeners();
    this._pointerTarget = target;
    this._runOutsideAngular(() => {
      target.addEventListener('pointermove', this._handlePointerMove, {passive: true});
      target.addEventListener('pointerleave', this._handlePointerLeave, {passive: true});
      target.addEventListener('pointercancel', this._handlePointerLeave, {passive: true});
      window.addEventListener('blur', this._handlePointerLeave);
    });
  }

  private _detachPointerListeners() {
    if (!this._pointerTarget) return;
    this._pointerTarget.removeEventListener('pointermove', this._handlePointerMove);
    this._pointerTarget.removeEventListener('pointerleave', this._handlePointerLeave);
    this._pointerTarget.removeEventListener('pointercancel', this._handlePointerLeave);
    window.removeEventListener('blur', this._handlePointerLeave);
    this._pointerTarget = null;
  }

  private readonly _handlePointerMove = (event: PointerEvent) => {
    if (this._destroyed || this._labelAutoHideMs === null || this.cursors.size === 0) return;
    if (event.pointerType === 'touch') return;
    if (event.buttons !== 0) {
      this._lastPointer = null;
      this._cancelHoverCheck();
      this._clearAllHover();
      return;
    }
    this._lastPointer = {x: event.clientX, y: event.clientY};
    this._scheduleHoverCheck();
  };

  private readonly _handlePointerLeave = () => {
    this._lastPointer = null;
    this._cancelHoverCheck();
    this._clearAllHover();
  };

  private _scheduleHoverCheck() {
    if (this._destroyed || this._hoverCheckFrame !== null) return;
    this._hoverCheckFrame = this._runOutsideAngular(() =>
      requestAnimationFrame(() => {
        this._hoverCheckFrame = null;
        if (this._destroyed || !this._lastPointer) return;
        this._evaluateHoverAt(this._lastPointer.x, this._lastPointer.y);
      }),
    );
  }

  private _cancelHoverCheck() {
    if (this._hoverCheckFrame !== null) {
      cancelAnimationFrame(this._hoverCheckFrame);
      this._hoverCheckFrame = null;
    }
  }

  private _hasHoveredCursor(): boolean {
    for (const cursor of this.cursors.values()) {
      if (cursor.isHovered) return true;
    }
    return false;
  }

  private _clearAllHover() {
    if (this.cursors.size === 0) return;
    const batch: LabelVisibilityBatchItem[] = [];
    this.cursors.forEach(cursor => {
      if (!cursor.isHovered) return;
      const item = cursor.prepareHoverVisibilityChange(false, this._geometryEpoch);
      if (item) batch.push(item);
    });
    if (batch.length > 0) {
      this._labelLayer?.applyHoverVisibilityBatch(batch);
    }
  }

  private _evaluateHoverAt(clientX: number, clientY: number, sharedCtx?: VisualRectContext) {
    if (this._labelLayer && !this._labelLayer.containsViewportPoint(clientX, clientY)) {
      this._clearAllHover();
      return;
    }
    const ownerDocument = this._pointerTarget?.ownerDocument ?? this._rootHost?.ownerDocument ?? document;
    const ctx = sharedCtx ?? createVisualRectContext(ownerDocument);
    const epoch = this._geometryEpoch;
    const batch: LabelVisibilityBatchItem[] = [];
    this.cursors.forEach(cursor => {
      if (!cursor.hasRenderedSpans) {
        if (cursor.isHovered) {
          const item = cursor.prepareHoverVisibilityChange(false, epoch);
          if (item) batch.push(item);
        }
        return;
      }
      const hit = cursor.hitTest(clientX, clientY, epoch, ctx);
      if (hit !== cursor.isHovered) {
        const item = cursor.prepareHoverVisibilityChange(hit, epoch);
        if (item) batch.push(item);
      }
    });
    if (batch.length > 0) {
      this._labelLayer?.applyHoverVisibilityBatch(batch, ctx);
    }
  }

  private _scheduleTextViewRefresh() {
    if (this._destroyed || this._textViewRefreshScheduled) return;
    this._textViewRefreshScheduled = true;
    queueMicrotask(() => {
      this._textViewRefreshScheduled = false;
      if (this._destroyed) return;
      const affected = this._pendingTextViewChanges;
      this._pendingTextViewChanges = new Set<string>();
      this.cursors.forEach(cursor => cursor.refreshAfterTextViewChange(affected));
    });
  }

  private readonly _scheduleLabelRefresh = () => {
    if (
      this._destroyed ||
      !this._labelLayer ||
      this.cursors.size === 0 ||
      this._labelRefreshFrame !== null ||
      !this._labelLayer.hasRefreshableLabels()
    ) return;
    this._labelRefreshFrame = this._runOutsideAngular(() =>
      requestAnimationFrame(() => {
        this._labelRefreshFrame = null;
        if (this._destroyed) return;
        const ownerDocument = this._pointerTarget?.ownerDocument ?? this._rootHost?.ownerDocument ?? document;
        const ctx = createVisualRectContext(ownerDocument);
        this._labelLayer?.refreshViewportBoundsIfDirty();
        if (this._lastPointer && this._hasHoveredCursor()) {
          this._evaluateHoverAt(this._lastPointer.x, this._lastPointer.y, ctx);
        }
        this._labelLayer?.refresh(ctx);
      }),
    );
  };

  private readonly _handleScroll = (event: Event) => {
    this._geometryEpoch++;
    const target = event.target;
    const scrollContainer = this.doc.scrollContainer;
    if (
      target === document ||
      (target instanceof Node && target !== scrollContainer && target.contains(scrollContainer))
    ) {
      this._labelLayer?.markViewportBoundsDirty();
    }
    this._scheduleLabelRefresh();
  };

  private readonly _handleResize = () => {
    this._geometryEpoch++;
    this._labelLayer?.markViewportBoundsDirty();
    this._scheduleLabelRefresh();
  };

  on(eventName: 'userChange', callback: (users: IAwarenessState['user'][]) => void) {
    switch (eventName) {
      case 'userChange':
        this.onUserChange$.pipe(
          takeUntil(this._destroy$),
          takeUntil(this.doc.onDestroy$),
        ).subscribe(callback);
        break;
    }
  }

  destroy() {
    if (this._destroyed) return;
    this._destroyed = true;
    this._destroy$.next();
    this._destroy$.complete();
    this.awareness.off('change', this._awarenessChangeHandler);
    document.removeEventListener('scroll', this._handleScroll, true);
    window.removeEventListener('resize', this._handleResize);
    this._detachPointerListeners();
    this._resizeObserver?.disconnect();
    this._resizeObserver = null;
    this._observedContainerSizes.clear();
    this._rootHost = null;
    this._lastPointer = null;
    this._cancelHoverCheck();
    if (this._labelRefreshFrame !== null) {
      cancelAnimationFrame(this._labelRefreshFrame);
      this._labelRefreshFrame = null;
    }
    this._pendingTextViewChanges.clear();
    this._mountedRootIds = null;
    this.cursors.forEach(cursor => cursor.destroy());
    this.cursors.clear();
    this._labelLayer?.destroy();
    this._labelLayer = null;
    this.onUserChange$.complete();
  }


}
