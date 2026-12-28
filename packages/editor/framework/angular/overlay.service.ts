import { ComponentRef } from '@angular/core';
import {
  ComponentType,
  ConnectedPosition,
  FlexibleConnectedPositionStrategy,
  Overlay,
  OverlayRef,
  PositionStrategy,
} from '@angular/cdk/overlay';
import { ComponentPortal } from '@angular/cdk/portal';
import { filter, fromEvent, merge, skip, Subject, take, takeUntil } from 'rxjs';
import { throttle } from '../../global';
import {
  createLiveVisualOriginPoint,
  getElementVisualRect,
  getZoomRectCapabilities,
} from '../utils/visual-rect';

// export const DOC_OVERLAY_SERVICE_TOKEN = new InjectionToken<OverlayService>('DOC_OVERLAY_SERVICE');

export const POSITION_MAP: Record<OverlayPosition, ConnectedPosition> = {
  'top-left': {
    originX: 'start',
    originY: 'top',
    overlayX: 'start',
    overlayY: 'bottom',
  },
  'top-center': {
    originX: 'center',
    originY: 'top',
    overlayX: 'center',
    overlayY: 'bottom',
  },
  'top-right': {
    originX: 'end',
    originY: 'top',
    overlayX: 'end',
    overlayY: 'bottom',
  },
  'bottom-left': {
    originX: 'start',
    originY: 'bottom',
    overlayX: 'start',
    overlayY: 'top',
  },
  'bottom-center': {
    originX: 'center',
    originY: 'bottom',
    overlayX: 'center',
    overlayY: 'top',
  },
  'bottom-right': {
    originX: 'end',
    originY: 'bottom',
    overlayX: 'end',
    overlayY: 'top',
  },
  'left-top': {
    originX: 'start',
    originY: 'top',
    overlayX: 'end',
    overlayY: 'top',
  },
  'left-center': {
    originX: 'start',
    originY: 'center',
    overlayX: 'end',
    overlayY: 'center',
  },
  'left-bottom': {
    originX: 'start',
    originY: 'bottom',
    overlayX: 'end',
    overlayY: 'bottom',
  },
  'right-top': {
    originX: 'end',
    originY: 'top',
    overlayX: 'start',
    overlayY: 'top',
  },
  'right-center': {
    originX: 'end',
    originY: 'center',
    overlayX: 'start',
    overlayY: 'center',
  },
  'right-bottom': {
    originX: 'end',
    originY: 'bottom',
    overlayX: 'start',
    overlayY: 'bottom',
  },
};

// 根据位置和offset计算位置，确保offset合适
export const getPositionWithOffset = (
  position: OverlayPosition,
  offsetX = 0,
  offsetY = 0,
): ConnectedPosition => {
  const pos = POSITION_MAP[position];
  if (position.includes('top')) {
    offsetY = -offsetY;
  }
  if (position.includes('left')) {
    offsetX = -offsetX;
  }
  return { ...pos, offsetX, offsetY };
};

const CONNECTED_OVERLAY_MARGIN = 8;

export type OverlayPosition =
  | 'top-left'
  | 'top-center'
  | 'top-right'
  | 'bottom-left'
  | 'bottom-center'
  | 'bottom-right'
  | 'left-top'
  | 'left-center'
  | 'left-bottom'
  | 'right-top'
  | 'right-center'
  | 'right-bottom';

/**
 * Document-scoped overlay channels for mutual-exclusion coordination.
 * Opening a `'context-menu'` overlay automatically dismisses active
 * `'float-toolbar'` overlays and notifies subscribers to cancel pending opens.
 */
export type OverlayChannel = 'float-toolbar' | 'context-menu';

export interface IConnectOverlayCreateOptions {
  /**
   * Pass a BlockComponent when the overlay owns a block-level interaction: its
   * virtualized root unit stays mounted until the overlay closes or detaches.
   * HTMLElement targets keep close-on-disconnect behavior and acquire no lease.
   */
  target: HTMLElement | BlockCraft.BlockComponent;
  /** Optional visual positioning origin; target still owns lifetime and view leases. */
  origin?: HTMLElement;
  /** Live viewport geometry (e.g. a caret line). Element origin still owns scroll/lifetime tracking. */
  getOriginRect?: () => DOMRect | null;
  /** Opt-in scrollable panels: shrink on a candidate side instead of pushing across the origin. */
  fitToAvailableSpace?: boolean;
  component: ComponentType<any>;
  positions?: ConnectedPosition[];
  backdrop?: boolean;
  clampTo?: HTMLElement;
  /** Opt in only for controls whose actions remain valid in readonly mode. Defaults to false. */
  allowReadonly?: boolean;
  /** Optional document-scoped channel for overlay mutual-exclusion coordination. */
  channel?: OverlayChannel;
  /**
   * Forwarded to CDK's `withFlexibleDimensions`. Defaults to `false` so
   * fixed-size overlays stay centered on their origin after position updates.
   * Set `true` only when the overlay needs CDK's shrink-to-fit behavior (for
   * example, a long picker that must flex within the viewport).
   */
  flexibleDimensions?: boolean;
}

export type IGlobalOverlayCreateOptions = {
  /** Keep read-only actions available, matching connected overlays. */
  allowReadonly?: boolean;
  /** Optional document-scoped channel for overlay mutual-exclusion coordination. */
  channel?: OverlayChannel;
  component: ComponentType<any>;
  backdrop?: boolean;
} & {
  // 水平居中显示覆盖层，并可选偏移量。清除之前设置的任何水平位置。
  centerHorizontally?: string;
  // 垂直居中叠加层，并可选偏移量。清除之前设置的垂直位置。
  centerVertically?: string;
  // 垂直中心偏移量。
  offset?: string;
} & {
  // 设置遮罩的左位置。清除之前设置的任何水平位置。
  left?: string;
  // 设置遮罩的顶部位置。清除之前设置的任何垂直位置。
  top?: string;
  // 设置覆盖层的右侧位置。清除之前设置的任何水平位置。
  right?: string;
  // 设置遮罩的底部位置。清除之前设置的任何垂直位置。
  bottom?: string;
  // 将覆盖层设置在视口的开始位置，具体取决于覆盖层方向。在从左到右的布局中，这将位于左侧，在从右到左的布局中，这将位于右侧。
  start?: string;
  // 根据覆盖层方向将覆盖层设置在视口的末尾。在从左到右的布局中，这将位于右侧，在从右到左的布局中，这将位于左侧。
  end?: string;
};

type ConnectedOverlayState = {
  origin: HTMLElement;
  strategy: FlexibleConnectedPositionStrategy;
  position?: ConnectedPosition;
  getOriginRect?: () => DOMRect | null;
  fitToAvailableSpace?: boolean;
  content?: HTMLElement;
  initialMaxWidth?: string;
  initialMaxHeight?: string;
  cssLimitScrollHost?: HTMLElement;
  cssContentMaxWidth?: number;
  cssContentMaxHeight?: number;
  cssScrollHostMaxWidth?: number;
  cssScrollHostMaxHeight?: number;
  cssMaxLayoutWidth?: number;
  cssMaxLayoutHeight?: number;
  cssLimitViewportWidth?: number;
  cssLimitViewportHeight?: number;
  appliedWidthCap?: boolean;
  appliedHeightCap?: boolean;
  shiftSideVertically?: boolean;
  internalScroll?: boolean;
};

type OverlayChannelEntry = {
  close$: Subject<any>;
};

const OVERLAY_CHANNEL_DISMISS_MAP: Readonly<
  Partial<Record<OverlayChannel, readonly OverlayChannel[]>>
> = {
  'context-menu': ['float-toolbar'],
};

export class DocOverlayService {
  public readonly overlay = this.doc.injector.get(Overlay);
  private readonly templateConnections = new WeakMap<OverlayRef, ConnectedOverlayState>();
  private readonly _channelEntries = new Map<OverlayChannel, Set<OverlayChannelEntry>>();
  private readonly _channelDismissed$ = new Subject<OverlayChannel>();
  /** Emits whenever a channel is dismissed so callers can cancel pending delayed opens. */
  public readonly channelDismissed$ = this._channelDismissed$.asObservable();

  constructor(private readonly doc: BlockCraft.Doc) {}

  /** Returns whether this document currently has at least one active overlay in `channel`. */
  hasActiveChannel(channel: OverlayChannel): boolean {
    return (this._channelEntries.get(channel)?.size ?? 0) > 0;
  }

  /**
   * Closes every active overlay registered under `channel` in this document
   * and emits on `channelDismissed$` even if none is currently mounted.
   */
  dismissChannel(channel: OverlayChannel): void {
    const entries = this._channelEntries.get(channel);
    if (entries?.size) {
      const active = [...entries];
      entries.clear();
      for (const entry of active) {
        entry.close$.next(true);
      }
    }
    this._channelDismissed$.next(channel);
  }

  private _acquireTargetViewLease(
    params: IGlobalOverlayCreateOptions | IConnectOverlayCreateOptions,
  ): () => void {
    if (!('target' in params) || params.target instanceof HTMLElement) {
      return () => undefined;
    }

    const release = this.doc.virtualization.acquireBlockViewLease([
      params.target.id,
    ]);
    let active = true;
    return () => {
      if (!active) return;
      active = false;
      try {
        release();
      } catch (error) {
        this.doc.logger.warn('overlayTargetViewLeaseReleaseError: ', error);
      }
    };
  }

  private _createOverlayPosition(
    params: IGlobalOverlayCreateOptions | IConnectOverlayCreateOptions,
  ): PositionStrategy {
    if ('target' in params) {
      const el = params.origin ?? (params.target instanceof HTMLElement
        ? params.target : params.target.hostElement);
      const rect = params.getOriginRect?.();
      const origin = rect
        ? {x: rect.left, y: rect.top, width: rect.width, height: rect.height}
        : getZoomRectCapabilities(el.ownerDocument).elementBcrDividedByZoom
          ? createLiveVisualOriginPoint(el)
          : el;
      return this.overlay
        .position()
        .flexibleConnectedTo(origin)
        .withFlexibleDimensions(params.flexibleDimensions ?? false)
        .withGrowAfterOpen(true)
        .withPush(!params.fitToAvailableSpace)
        .withViewportMargin(CONNECTED_OVERLAY_MARGIN)
        .withPositions(
          params.positions || [
            getPositionWithOffset('top-center', 0, 0),
            getPositionWithOffset('bottom-center', 0, 0),
          ],
        );
    }

    const positionStrategy = this.overlay.position().global();
    if (params.centerHorizontally) {
      positionStrategy
        .centerHorizontally(params.centerHorizontally)
        .centerVertically(params.centerVertically);
    }
    if (params.top) {
      positionStrategy.top(params.top);
    }
    if (params.left) {
      positionStrategy.left(params.left);
    }
    if (params.bottom) {
      positionStrategy.bottom(params.bottom);
    }
    if (params.right) {
      positionStrategy.right(params.right);
    }
    if (params.start) {
      positionStrategy.start(params.start);
    }
    if (params.end) {
      positionStrategy.end(params.end);
    }
    return positionStrategy;
  }

  /** Constrain a caller-owned template overlay; its caller retains lifecycle and scroll ownership. */
  constrainConnectedOverlay(
    overlayRef: OverlayRef,
    origin: HTMLElement,
    strategy: FlexibleConnectedPositionStrategy,
  ): void {
    let connection = this.templateConnections.get(overlayRef);
    if (!connection) {
      const content = overlayRef.overlayElement.firstElementChild as HTMLElement | undefined;
      connection = {origin, strategy, fitToAvailableSpace: true, content, shiftSideVertically: true,
        internalScroll: !!content?.hasAttribute('data-bc-overlay-scroll-content'),
        initialMaxWidth: content?.style.maxWidth, initialMaxHeight: content?.style.maxHeight};
      this.templateConnections.set(overlayRef, connection);
    }
    connection.origin = origin;
    connection.strategy = strategy;
    this._clampConnectedOverlay(overlayRef, undefined, connection, true);
  }

  private _readCssAxisLimit(
    styles: CSSStyleDeclaration,
    axis: 'width' | 'height',
  ): number {
    const raw = axis === 'width' ? styles.maxWidth : styles.maxHeight;
    if (!raw || raw === 'none' || !raw.endsWith('px')) return Infinity;
    const parsed = parseFloat(raw);
    if (!Number.isFinite(parsed)) return Infinity;
    if (styles.boxSizing === 'border-box') return parsed;
    const px = (value: string) => parseFloat(value) || 0;
    const extra = axis === 'width'
      ? px(styles.paddingLeft) + px(styles.paddingRight) + px(styles.borderLeftWidth) + px(styles.borderRightWidth)
      : px(styles.paddingTop) + px(styles.paddingBottom) + px(styles.borderTopWidth) + px(styles.borderBottomWidth);
    return parsed + extra;
  }

  /**
   * Computes the panel's unconstrained outer size from scroll geometry and CSS
   * computed max-size without clearing active inline max-height/max-width in
   * layout, so scrollable panels never expand and clamp scrollTop mid-frame.
   */
  private _measureNaturalOverlayRect(
    overlayElement: HTMLElement,
    connection?: ConnectedOverlayState,
  ): DOMRect {
    const currentRect = getElementVisualRect(overlayElement);
    const content = connection?.fitToAvailableSpace ? connection.content : undefined;
    if (!content?.isConnected) return currentRect;

    const view = content.ownerDocument.defaultView;
    if (!view) return currentRect;

    const scrollHost = connection!.internalScroll
      ? (content.querySelector<HTMLElement>('.bc-float-toolbar') ?? content)
      : (content.querySelector<HTMLElement>('[data-bc-overlay-scroll-host]') ?? content);

    const wrapperExtraWidth = Math.max(0, content.offsetWidth - scrollHost.offsetWidth);
    const wrapperExtraHeight = Math.max(0, content.offsetHeight - scrollHost.offsetHeight);

    const viewport = content.ownerDocument.documentElement;
    if (
      connection!.cssLimitScrollHost !== scrollHost ||
      connection!.cssScrollHostMaxWidth === undefined ||
      connection!.cssScrollHostMaxHeight === undefined ||
      connection!.cssLimitViewportWidth !== viewport.clientWidth ||
      connection!.cssLimitViewportHeight !== viewport.clientHeight
    ) {
      connection!.cssLimitScrollHost = scrollHost;
      connection!.cssLimitViewportWidth = viewport.clientWidth;
      connection!.cssLimitViewportHeight = viewport.clientHeight;
      const prevMaxWidth = content.style.maxWidth;
      const prevMaxHeight = content.style.maxHeight;
      const prevVar = connection!.internalScroll
        ? content.style.getPropertyValue('--_bc-overlay-content-max-height')
        : '';
      if (connection!.appliedWidthCap) {
        content.style.maxWidth = connection!.initialMaxWidth ?? '';
      }
      if (connection!.appliedHeightCap) {
        content.style.maxHeight = connection!.initialMaxHeight ?? '';
        if (connection!.internalScroll) {
          content.style.removeProperty('--_bc-overlay-content-max-height');
        }
      }
      // max-width/max-height resolved values are style-only computed values;
      // restoring inline caps before any layout read avoids synchronous reflow.
      const hostStyles = view.getComputedStyle(scrollHost);
      connection!.cssScrollHostMaxWidth = this._readCssAxisLimit(hostStyles, 'width');
      connection!.cssScrollHostMaxHeight = this._readCssAxisLimit(hostStyles, 'height');
      if (scrollHost !== content) {
        const contentStyles = view.getComputedStyle(content);
        connection!.cssContentMaxWidth = this._readCssAxisLimit(contentStyles, 'width');
        connection!.cssContentMaxHeight = this._readCssAxisLimit(contentStyles, 'height');
      } else {
        connection!.cssContentMaxWidth = connection!.cssScrollHostMaxWidth;
        connection!.cssContentMaxHeight = connection!.cssScrollHostMaxHeight;
      }
      if (connection!.appliedWidthCap) {
        content.style.maxWidth = prevMaxWidth;
      }
      if (connection!.appliedHeightCap) {
        content.style.maxHeight = prevMaxHeight;
        if (connection!.internalScroll && prevVar) {
          content.style.setProperty('--_bc-overlay-content-max-height', prevVar);
        }
      }
    }

    connection!.cssMaxLayoutWidth = Math.min(
      connection!.cssContentMaxWidth ?? Infinity,
      connection!.cssScrollHostMaxWidth + wrapperExtraWidth,
    );
    connection!.cssMaxLayoutHeight = Math.min(
      connection!.cssContentMaxHeight ?? Infinity,
      connection!.cssScrollHostMaxHeight + wrapperExtraHeight,
    );

    const contentRect = getElementVisualRect(content);
    const scaleX = content.offsetWidth ? contentRect.width / content.offsetWidth : 1;
    const scaleY = content.offsetHeight ? contentRect.height / content.offsetHeight : 1;
    const chromeWidth = Math.max(0, currentRect.width - contentRect.width);
    const chromeHeight = Math.max(0, currentRect.height - contentRect.height);

    const unclippedLayoutWidth = scrollHost.scrollWidth + content.offsetWidth - scrollHost.clientWidth;
    const unclippedLayoutHeight = scrollHost.scrollHeight + content.offsetHeight - scrollHost.clientHeight;

    const naturalLayoutWidth = Math.min(unclippedLayoutWidth, connection!.cssMaxLayoutWidth);
    const naturalLayoutHeight = Math.min(unclippedLayoutHeight, connection!.cssMaxLayoutHeight);

    return new DOMRect(
      currentRect.x,
      currentRect.y,
      naturalLayoutWidth * (scaleX || 1) + chromeWidth,
      naturalLayoutHeight * (scaleY || 1) + chromeHeight,
    );
  }

  private _clampConnectedOverlay(
    overlayRef: OverlayRef,
    clampTo?: HTMLElement,
    connection?: ConnectedOverlayState,
    intersectViewport = false,
  ) {
    const scrollContainer = this.doc.scrollContainer;
    if (!scrollContainer?.isConnected || !overlayRef.hasAttached()) return;

    const overlayElement = overlayRef.overlayElement;
    const hostElement = overlayRef.hostElement;
    if (!overlayElement?.isConnected || !hostElement?.isConnected) return;

    const scrollRect = getElementVisualRect(scrollContainer);
    const clampRect = clampTo?.isConnected
      ? getElementVisualRect(clampTo)
      : null;
    // An explicit clamp owner is authoritative. This matters for in-place
    // fullscreen blocks: their controls live in viewport coordinates while the
    // locked document scroller remains at its normal-flow geometry underneath.
    // Intersecting both rectangles would push an otherwise correctly connected
    // overlay back into the hidden document page.
    const ownerRect = clampRect ?? scrollRect;
    const viewport = overlayElement.ownerDocument.documentElement;
    const containerRect = intersectViewport ? {
      left: Math.max(ownerRect.left, 0), top: Math.max(ownerRect.top, 0),
      right: Math.min(ownerRect.right, viewport.clientWidth), bottom: Math.min(ownerRect.bottom, viewport.clientHeight),
      width: Math.min(ownerRect.right, viewport.clientWidth) - Math.max(ownerRect.left, 0),
      height: Math.min(ownerRect.bottom, viewport.clientHeight) - Math.max(ownerRect.top, 0),
    } : ownerRect;
    if (containerRect.width <= 0 || containerRect.height <= 0) return;

    const maxWidth = Math.max(
      containerRect.width - CONNECTED_OVERLAY_MARGIN * 2,
      0,
    );
    const maxHeight = Math.max(
      containerRect.height - CONNECTED_OVERLAY_MARGIN * 2,
      0,
    );

    hostElement.style.transform = '';

    const minLeft = containerRect.left + CONNECTED_OVERLAY_MARGIN;
    const maxRight = containerRect.right - CONNECTED_OVERLAY_MARGIN;
    const minTop = containerRect.top + CONNECTED_OVERLAY_MARGIN;
    const maxBottom = containerRect.bottom - CONNECTED_OVERLAY_MARGIN;

    // CDK 按浏览器视口选择候选位置；编辑器可视区可能更小。先尝试能完整
    // 放入该边界的候选，再做平移兜底，避免把上方工具条直接压回目标块上。
    const origin = connection?.origin;
    let overlayRect: DOMRect;
    let fitted = false;
    let fittedTargetRect: DOMRect | null = null;
    const fitBounds = origin?.isConnected ? {
      left: Math.max(minLeft, CONNECTED_OVERLAY_MARGIN),
      top: Math.max(minTop, CONNECTED_OVERLAY_MARGIN),
      right: Math.min(maxRight, origin.ownerDocument.documentElement.clientWidth - CONNECTED_OVERLAY_MARGIN),
      bottom: Math.min(maxBottom, origin.ownerDocument.documentElement.clientHeight - CONNECTED_OVERLAY_MARGIN),
    } : null;
    if (connection?.fitToAvailableSpace && origin?.isConnected && fitBounds) {
      const naturalRect = this._measureNaturalOverlayRect(overlayElement, connection);
      fittedTargetRect = connection.getOriginRect?.() ?? getElementVisualRect(origin);
      fitted = this._fitConnectedOverlay(overlayRef, connection, fittedTargetRect, naturalRect, fitBounds);
    }

    if (!fitted) {
      overlayRef.updateSize({
        maxWidth: `${maxWidth}px`,
        maxHeight: `${maxHeight}px`,
      });
      overlayElement.style.overflowX =
        overlayElement.scrollWidth > maxWidth ? 'auto' : '';
      overlayElement.style.overflowY =
        overlayElement.scrollHeight > maxHeight ? 'auto' : '';
    }

    overlayRect = getElementVisualRect(overlayElement);
    if (!fitted && connection && origin?.isConnected && (overlayRect.left < minLeft || overlayRect.right > maxRight ||
      overlayRect.top < minTop || overlayRect.bottom > maxBottom)) {
      const strategy = connection.strategy;
      const positions = strategy.positions;
      const targetRect = connection.getOriginRect?.() ?? getElementVisualRect(origin);
      const viewport = origin.ownerDocument.documentElement;
      const rtl = overlayRef.getDirection() === 'rtl';
      const xRatio = (alignment: 'start' | 'center' | 'end') =>
        alignment === 'center' ? 0.5 : (alignment === 'start') === rtl ? 1 : 0;
      const yRatio = (alignment: 'top' | 'center' | 'bottom') =>
        alignment === 'center' ? 0.5 : alignment === 'top' ? 0 : 1;
      const fitting = positions.find(position => {
        const left = targetRect.left + targetRect.width * xRatio(position.originX) -
          overlayRect.width * xRatio(position.overlayX) + (position.offsetX ?? 0);
        const top = targetRect.top + targetRect.height * yRatio(position.originY) -
          overlayRect.height * yRatio(position.overlayY) + (position.offsetY ?? 0);
        return left >= Math.max(minLeft, CONNECTED_OVERLAY_MARGIN) &&
          left + overlayRect.width <= Math.min(maxRight, viewport.clientWidth - CONNECTED_OVERLAY_MARGIN) &&
          top >= Math.max(minTop, CONNECTED_OVERLAY_MARGIN) &&
          top + overlayRect.height <= Math.min(maxBottom, viewport.clientHeight - CONNECTED_OVERLAY_MARGIN);
      });
      if (fitting && fitting !== connection.position) {
        connection.position = fitting;
        try {
          strategy.withPositions([fitting]);
          overlayRef.updatePosition();
        } finally {
          // 保留调用方的优先顺序，滚回或再次更新时仍可恢复首选位置。
          strategy.withPositions([...positions]);
        }
        overlayRect = getElementVisualRect(overlayElement);
      }
    }

    const clampMinLeft = fitted && fitBounds ? fitBounds.left : minLeft;
    const clampMaxRight = fitted && fitBounds ? fitBounds.right : maxRight;
    const clampMinTop = fitted && fitBounds ? fitBounds.top : minTop;
    const clampMaxBottom = fitted && fitBounds ? fitBounds.bottom : maxBottom;

    let translateX = 0;
    let translateY = 0;

    if (overlayRect.left < clampMinLeft) {
      translateX = clampMinLeft - overlayRect.left;
    } else if (overlayRect.right > clampMaxRight) {
      translateX = clampMaxRight - overlayRect.right;
    }

    if (overlayRect.top < clampMinTop) {
      translateY = clampMinTop - overlayRect.top;
    } else if (overlayRect.bottom > clampMaxBottom) {
      translateY = clampMaxBottom - overlayRect.bottom;
    }

    // fitToAvailableSpace overlays reserve their selected side's origin
    // clearance; never translate them back across the anchor (e.g. when a
    // child's min-height or subpixel rounding slightly exceeds best.height).
    if (fitted && connection?.position && fittedTargetRect) {
      const pos = connection.position;
      const dx = pos.offsetX ?? 0;
      const dy = pos.offsetY ?? 0;
      const rtl = overlayRef.getDirection() === 'rtl';
      const physicalX = (value: 'start' | 'center' | 'end') =>
        value === 'center' ? 'center' : (value === 'start') === rtl ? 'right' : 'left';
      const physOriginX = physicalX(pos.originX);
      const physOverlayX = physicalX(pos.overlayX);

      if (pos.originY === 'bottom' && pos.overlayY === 'top' && translateY < 0) {
        const minAllowedTop = fittedTargetRect.bottom + dy;
        translateY = Math.max(translateY, Math.min(0, minAllowedTop - overlayRect.top));
      } else if (pos.originY === 'top' && pos.overlayY === 'bottom' && translateY > 0) {
        const maxAllowedBottom = fittedTargetRect.top + dy;
        translateY = Math.min(translateY, Math.max(0, maxAllowedBottom - overlayRect.bottom));
      }

      if (physOriginX === 'right' && physOverlayX === 'left' && translateX < 0) {
        const minAllowedLeft = fittedTargetRect.right + dx;
        translateX = Math.max(translateX, Math.min(0, minAllowedLeft - overlayRect.left));
      } else if (physOriginX === 'left' && physOverlayX === 'right' && translateX > 0) {
        const maxAllowedRight = fittedTargetRect.left + dx;
        translateX = Math.min(translateX, Math.max(0, maxAllowedRight - overlayRect.right));
      }
    }

    hostElement.style.transform =
      translateX || translateY
        ? `translate(${translateX}px, ${translateY}px)`
        : '';
  }

  private _fitConnectedOverlay(
    overlayRef: OverlayRef,
    connection: ConnectedOverlayState,
    target: DOMRect,
    panel: DOMRect,
    bounds: {left: number; top: number; right: number; bottom: number},
  ): boolean {
    const positions = connection.strategy.positions;
    const rtl = overlayRef.getDirection() === 'rtl';
    const physicalX = (value: 'start' | 'center' | 'end') =>
      value === 'center' ? 'center' : (value === 'start') === rtl ? 'right' : 'left';
    const candidates = positions.map(position => {
      const originX = physicalX(position.originX);
      const overlayX = physicalX(position.overlayX);
      const dx = position.offsetX ?? 0;
      const dy = position.offsetY ?? 0;
      let width = bounds.right - bounds.left;
      let height = bounds.bottom - bounds.top;
      const lateral = originX === 'left' && overlayX === 'right' || originX === 'right' && overlayX === 'left';
      let candidatePosition = position;
      if (connection.shiftSideVertically && lateral) {
        const yRatio = (value: 'top' | 'center' | 'bottom') => value === 'top' ? 0 : value === 'center' ? 0.5 : 1;
        const panelHeight = Math.min(panel.height, height);
        const top = target.top + target.height * yRatio(position.originY) - panelHeight * yRatio(position.overlayY) + dy;
        const shiftedTop = Math.max(bounds.top, Math.min(top, bounds.bottom - panelHeight));
        candidatePosition = {...position, offsetY: dy + shiftedTop - top};
      }
      if (originX === 'left' && overlayX === 'right') width = target.left + dx - bounds.left;
      if (originX === 'right' && overlayX === 'left') width = bounds.right - target.right - dx;
      if (position.originY === 'top' && position.overlayY === 'bottom') height = target.top + dy - bounds.top;
      if (position.originY === 'bottom' && position.overlayY === 'top') height = bounds.bottom - target.bottom - dy;
      // 顶部对齐的侧栏只使用锚点下方空间；不能把整个视口高度当作预算，
      // 否则面板变高后 CDK 会向上推移整个浮层，连顶部入口也一起跳动。
      if (position.originY === 'top' && position.overlayY === 'top' && !(connection.shiftSideVertically && lateral)) {
        height = bounds.bottom - Math.max(bounds.top, target.top + dy);
      }
      width = Math.max(0, Math.min(width, bounds.right - bounds.left));
      height = Math.max(0, Math.min(height, bounds.bottom - bounds.top));
      return {position: candidatePosition, width, height, area: Math.min(width, panel.width) * Math.min(height, panel.height)};
    });
    // Preserve caller priority for a complete fit; otherwise maximize the
    // visible panel area while retaining the selected side's origin clearance.
    const fullWidth = connection.shiftSideVertically
      ? candidates.filter(candidate => candidate.width >= Math.min(panel.width, bounds.right - bounds.left)) : [];
    const best = candidates.find(candidate => candidate.width >= panel.width && candidate.height >= panel.height)
      ?? (fullWidth.length ? fullWidth : candidates).reduce<typeof candidates[number] | undefined>((best, candidate) =>
        !best || candidate.area > best.area ? candidate : best, undefined);
    if (!best) return false;

    const content = connection.content;
    if (content) {
      const rect = getElementVisualRect(content);
      const scaleX = content.offsetWidth ? rect.width / content.offsetWidth : 1;
      const scaleY = content.offsetHeight ? rect.height / content.offsetHeight : 1;
      const styles = content.ownerDocument.defaultView!.getComputedStyle(content);
      const pixels = (value: string) => parseFloat(value) || 0;
      const extraWidth = styles.boxSizing === 'border-box' ? 0 :
        pixels(styles.paddingLeft) + pixels(styles.paddingRight) + pixels(styles.borderLeftWidth) + pixels(styles.borderRightWidth);
      const extraHeight = styles.boxSizing === 'border-box' ? 0 :
        pixels(styles.paddingTop) + pixels(styles.paddingBottom) + pixels(styles.borderTopWidth) + pixels(styles.borderBottomWidth);

      const maxNaturalWidth = connection.cssMaxLayoutWidth !== undefined
        ? connection.cssMaxLayoutWidth * (scaleX || 1)
        : panel.width;
      const maxNaturalHeight = connection.cssMaxLayoutHeight !== undefined
        ? connection.cssMaxLayoutHeight * (scaleY || 1)
        : panel.height;

      if (best.width < maxNaturalWidth) {
        content.style.maxWidth = `${Math.max(0, best.width / (scaleX || 1) - extraWidth)}px`;
        connection.appliedWidthCap = true;
      } else if (connection.appliedWidthCap) {
        content.style.maxWidth = connection.initialMaxWidth ?? '';
        connection.appliedWidthCap = false;
      }

      if (best.height < maxNaturalHeight) {
        const maxHeight = `${Math.max(0, best.height / (scaleY || 1) - extraHeight)}px`;
        content.style.maxHeight = maxHeight;
        if (connection.internalScroll) content.style.setProperty('--_bc-overlay-content-max-height', maxHeight);
        connection.appliedHeightCap = true;
      } else if (connection.appliedHeightCap) {
        content.style.maxHeight = connection.initialMaxHeight ?? '';
        if (connection.internalScroll) content.style.removeProperty('--_bc-overlay-content-max-height');
        connection.appliedHeightCap = false;
      }
    }
    overlayRef.updateSize({maxWidth: `${best.width}px`, maxHeight: `${best.height}px`});
    // Panels with their own scrolling retain it. Apply pane overflow before
    // CDK's position pass so any scrollbar and clamped height are reflected in
    // the measured pane box.
    const pane = overlayRef.overlayElement;
    const syncPaneOverflow = () => {
      pane.style.overflowX = connection.internalScroll ? 'visible' : pane.scrollWidth > pane.clientWidth ? 'auto' : '';
      pane.style.overflowY = connection.internalScroll ? 'visible' : pane.scrollHeight > pane.clientHeight ? 'auto' : '';
    };
    syncPaneOverflow();
    connection.position = best.position;
    try {
      connection.strategy.withPositions([best.position]);
      overlayRef.updatePosition();
    } finally {
      connection.strategy.withPositions([...positions]);
    }
    syncPaneOverflow();
    return true;
  }

  createConnectedOverlay<T>(
    params: IConnectOverlayCreateOptions,
    close$: Subject<any>,
    onDestroy?: () => void,
  ) {
    if (params.target instanceof HTMLElement) {
      const observer = new MutationObserver((mutationsList) => {
        if (
          !(params.target as HTMLElement).isConnected ||
          !document.contains(params.target as HTMLElement)
        ) {
          close$.next(true);
        }
      });
      observer.observe(document.body, { subtree: true, childList: true });
      close$.pipe(take(1)).subscribe(() => {
        observer.disconnect();
      });
    } else {
      params.target.onDestroy$.pipe(takeUntil(close$)).subscribe(() => {
        close$.next(true);
      });
    }

    return this._createOverlay<T>(params, close$, onDestroy);
  }

  createGlobalOverlay<T>(
    params: IGlobalOverlayCreateOptions,
    close$: Subject<any>,
    onDestroy?: () => void,
  ) {
    return this._createOverlay<T>(params, close$, onDestroy);
  }

  private _createOverlay<T>(
    params: IGlobalOverlayCreateOptions | IConnectOverlayCreateOptions,
    close$: Subject<any>,
    onDestroy?: () => void,
  ) {
    const channelsToDismiss = params.channel
      ? OVERLAY_CHANNEL_DISMISS_MAP[params.channel]
      : undefined;
    if (channelsToDismiss) {
      for (const targetChannel of channelsToDismiss) {
        this.dismissChannel(targetChannel);
      }
    }

    const releaseTargetView = this._acquireTargetViewLease(params);
    const {overlayRef, componentRef, positionStrategy} = (() => {
      let partialOverlayRef: OverlayRef | undefined;
      try {
        const portal = new ComponentPortal(
          params.component,
          null,
          this.doc.injector,
        );
        const positionStrategy = this._createOverlayPosition(params);
        partialOverlayRef = this.overlay.create({
          positionStrategy,
          hasBackdrop: params.backdrop,
          backdropClass: 'cdk-overlay-transparent-backdrop',
        });
        const componentRef: ComponentRef<T> = partialOverlayRef.attach(portal);
        return {
          overlayRef: partialOverlayRef,
          componentRef,
          positionStrategy,
        };
      } catch (error) {
        partialOverlayRef?.dispose();
        releaseTargetView();
        throw error;
      }
    })();

    let releaseChannel: (() => void) | undefined;
    if (params.channel) {
      const channel = params.channel;
      const entry: OverlayChannelEntry = { close$ };
      let entries = this._channelEntries.get(channel);
      if (!entries) {
        entries = new Set();
        this._channelEntries.set(channel, entries);
      }
      entries.add(entry);
      releaseChannel = () => {
        entries.delete(entry);
      };
    }

    merge(close$, overlayRef.detachments())
      .pipe(take(1))
      .subscribe(() => {
        releaseChannel?.();
        releaseTargetView();
      });

    let closed = false;
    close$.pipe(take(1)).subscribe(() => {
      closed = true;
      releaseChannel?.();
      onDestroy?.();
      overlayRef.dispose();
      releaseTargetView();
    });

    const content = componentRef.location?.nativeElement as HTMLElement | undefined;
    const connection: ConnectedOverlayState | undefined = 'target' in params ? {
      origin: params.origin ?? (params.target instanceof HTMLElement ? params.target : params.target.hostElement),
      strategy: positionStrategy as FlexibleConnectedPositionStrategy,
      position: undefined as ConnectedPosition | undefined,
      getOriginRect: params.getOriginRect,
      fitToAvailableSpace: params.fitToAvailableSpace,
      content,
      internalScroll: !!content?.hasAttribute('data-bc-overlay-scroll-content'),
      initialMaxWidth: content?.style.maxWidth,
      initialMaxHeight: content?.style.maxHeight,
    } : undefined;
    if (connection) {
      let clampFrame: number | null = null;
      let pendingReposition = false;
      const scheduleClamp = (reposition = false) => {
        if (reposition) pendingReposition = true;
        if (clampFrame !== null || !overlayRef.hasAttached()) return;
        clampFrame = requestAnimationFrame(() => {
          const shouldReposition = pendingReposition;
          pendingReposition = false;
          clampFrame = null;
          if (shouldReposition || connection.getOriginRect) {
            updatePosition();
            return;
          }
          this._clampConnectedOverlay(
            overlayRef,
            'target' in params ? params.clampTo : undefined,
            connection,
          );
        });
      };

      let resizeObserver: ResizeObserver | undefined;
      // Defer reading overlay geometry until CDK's initial positioning or the
      // first ResizeObserver delivery; a synchronous offsetWidth/offsetHeight
      // read right after attach() forces style resolution before the portal
      // component's first change detection pass, causing CSS transitions (e.g.
      // cs-button transitioning from UA gray to cs-btn-text transparent).
      let lastOverlayWidth: number | null = null;
      let lastOverlayHeight: number | null = null;

      connection.strategy.positionChanges
        .pipe(takeUntil(close$))
        .subscribe(change => {
          if (lastOverlayWidth === null || lastOverlayHeight === null) {
            lastOverlayWidth = overlayRef.overlayElement?.offsetWidth ?? 0;
            lastOverlayHeight = overlayRef.overlayElement?.offsetHeight ?? 0;
          }
          if (change.connectionPair === connection.position) return;
          connection.position = change.connectionPair;
          scheduleClamp();
        });

      if (typeof ResizeObserver !== 'undefined' && this.doc.scrollContainer) {
        resizeObserver = new ResizeObserver((entries) => {
          let overlayResized = false;
          for (const entry of entries) {
            if (entry.target === overlayRef.overlayElement) {
              const nextWidth = overlayRef.overlayElement.offsetWidth;
              const nextHeight = overlayRef.overlayElement.offsetHeight;
              if (lastOverlayWidth === null || lastOverlayHeight === null) {
                lastOverlayWidth = nextWidth;
                lastOverlayHeight = nextHeight;
              } else if (nextWidth !== lastOverlayWidth || nextHeight !== lastOverlayHeight) {
                lastOverlayWidth = nextWidth;
                lastOverlayHeight = nextHeight;
                overlayResized = true;
              }
            }
          }
          scheduleClamp(overlayResized);
        });
        resizeObserver.observe(this.doc.scrollContainer);
        resizeObserver.observe(overlayRef.overlayElement);
        if (connection.fitToAvailableSpace || connection.getOriginRect) {
          resizeObserver.observe(connection.origin);
        }
      }
      if ((connection.fitToAvailableSpace || connection.getOriginRect) && connection.origin.ownerDocument.defaultView) {
        fromEvent(connection.origin.ownerDocument.defaultView, 'resize')
          .pipe(takeUntil(close$)).subscribe(() => scheduleClamp());
      }
      if (this.doc.viewScale?.change$) {
        // CSS zoom 不一定触发 ResizeObserver；视图缩放变化后在下一帧重新定位并校验边界。
        this.doc.viewScale.change$
          .pipe(skip(1), takeUntil(close$))
          .subscribe(() => scheduleClamp(true));
      }

      close$.pipe(take(1)).subscribe(() => {
        if (clampFrame !== null) cancelAnimationFrame(clampFrame);
        clampFrame = null;
        pendingReposition = false;
        resizeObserver?.disconnect();
      });

      scheduleClamp();
    }

    params.backdrop &&
      overlayRef
        .backdropClick()
        .pipe(takeUntil(close$))
        .subscribe(() => {
          close$.next(true);
        });

    // CDK may keep the same connection pair without emitting positionChanges.
    // Geometry commits must still re-check the editor's visible boundary.
    const updatePosition = () => {
      if (!overlayRef.hasAttached()) return;
      if (connection?.getOriginRect) {
        const rect = connection.getOriginRect() ?? getElementVisualRect(connection.origin);
        connection.strategy.setOrigin({x: rect.left, y: rect.top, width: rect.width, height: rect.height});
      }
      if (
        connection?.fitToAvailableSpace &&
        this.doc.scrollContainer?.isConnected &&
        connection.origin.isConnected &&
        overlayRef.overlayElement?.isConnected &&
        overlayRef.hostElement?.isConnected
      ) {
        this._clampConnectedOverlay(overlayRef, 'target' in params ? params.clampTo : undefined, connection);
        return;
      }
      if (overlayRef.hostElement) {
        overlayRef.hostElement.style.transform = '';
      }
      overlayRef.updatePosition();
      if (connection) {
        this._clampConnectedOverlay(overlayRef, 'target' in params ? params.clampTo : undefined, connection);
      }
    };

    // Connected overlay 同时跟随文档和内层祖先滚动。CDK 在候选位置未变时
    // 不一定发 positionChanges，因此每次滚动定位后仍需校验实际可视边界。
    fromEvent(connection?.origin.ownerDocument ?? this.doc.scrollContainer!, 'scroll', {capture: true})
      .pipe(filter(event => event.target === this.doc.scrollContainer ||
        !!connection && event.target instanceof Node && event.target.contains(connection.origin)), takeUntil(close$))
      .subscribe(
        throttle(updatePosition, 200),
      );

    merge(this.doc.readonlySwitch$.pipe(filter(v => v && !('allowReadonly' in params && params.allowReadonly))), this.doc.onDestroy$)
      .pipe(takeUntil(close$))
      .subscribe(() => {
        close$.next(true);
      });

    // root 节点被临时从 DOM 移除（如宿主路由切换/隐藏）时，关闭 overlay。
    // 复用 createConnectedOverlay 中 MutationObserver 的同款机制，但以 doc.root 为基准，
    // 覆盖 BlockComponent target、global overlay 等所有路径。
    if (this.doc.isInitialized && !closed) {
      const rootHost = this.doc.root.hostElement;
      if (!rootHost.isConnected) {
        close$.next(true);
      } else {
        const rootObserver = new MutationObserver(() => {
          if (!rootHost.isConnected) {
            close$.next(true);
          }
        });
        rootObserver.observe(document.body, { subtree: true, childList: true });
        close$.pipe(take(1)).subscribe(() => {
          rootObserver.disconnect();
        });
      }
    }

    return {
      overlayRef,
      componentRef,
      updatePosition,
    };
  }
}
