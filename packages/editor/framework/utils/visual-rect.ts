/**
 * @internal
 * Normalizes DOM viewport geometry across CSS `zoom` implementations.
 *
 * Pre-17.4 WebKit (e.g. macOS 14.0–14.3 WKWebView in Tauri) divides
 * `getBoundingClientRect()` / `Range.getClientRects()` by the element's
 * effective CSS `zoom`, while overlays attached to `document.body` (`zoom: 1`)
 * position in unzoomed viewport CSS pixels. This helper lazily probes the host
 * engine once per Document and converts zoomed rects back to visual viewport
 * pixels when needed; on standard engines (Chromium, Firefox, Safari >= 17.4)
 * it is a single cached boolean check with zero extra layout/style reads.
 */

export interface ZoomRectCapabilities {
  readonly cssZoomSupported: boolean;
  readonly computedZoomInherits: boolean;
  readonly elementBcrDividedByZoom: boolean;
  readonly rangeBcrDividedByZoom: boolean;
  readonly rangeClientRectsDividedByZoom: boolean;
}

export interface LiveVisualOriginPoint {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

const DEFAULT_CAPABILITIES: ZoomRectCapabilities = {
  cssZoomSupported: false,
  computedZoomInherits: false,
  elementBcrDividedByZoom: false,
  rangeBcrDividedByZoom: false,
  rangeClientRectsDividedByZoom: false,
};

const capabilityCache = new WeakMap<Document, ZoomRectCapabilities>();

export function parseCssZoom(raw: string | null | undefined): number {
  if (!raw || raw === 'normal') return 1;
  const trimmed = raw.trim();
  if (!trimmed) return 1;
  if (trimmed.endsWith('%')) {
    const pct = Number.parseFloat(trimmed);
    return Number.isFinite(pct) && pct > 0 ? pct / 100 : 1;
  }
  const parsed = Number.parseFloat(trimmed);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : 1;
}

function probeZoomRectCapabilities(doc: Document): {
  capabilities: ZoomRectCapabilities;
  cacheable: boolean;
} {
  const view = doc.defaultView;
  if (!view || !doc.body) {
    return {capabilities: DEFAULT_CAPABILITIES, cacheable: false};
  }

  const cssZoomSupported =
    typeof view.CSS === 'undefined' || typeof view.CSS.supports !== 'function'
      ? true
      : view.CSS.supports('zoom', '2');
  if (!cssZoomSupported) {
    return {capabilities: DEFAULT_CAPABILITIES, cacheable: true};
  }

  const outer = doc.createElement('div');
  outer.style.cssText =
    'position:fixed;left:100px;top:100px;width:100px;height:100px;margin:0;padding:0;border:0;box-sizing:content-box;direction:ltr;text-align:left;text-indent:0;letter-spacing:normal;transform:none;zoom:1;visibility:hidden;pointer-events:none;';
  const zoomed = doc.createElement('div');
  zoomed.style.cssText =
    'zoom:2;width:40px;height:40px;margin:0;padding:0;border:0;box-sizing:content-box;font:20px/20px monospace;';
  const span = doc.createElement('span');
  span.style.cssText =
    'display:inline-block;width:20px;height:20px;margin:0;padding:0;border:0;box-sizing:content-box;';
  const text = doc.createTextNode('M');
  span.appendChild(text);
  zoomed.appendChild(span);
  outer.appendChild(zoomed);
  doc.body.appendChild(outer);

  try {
    const outerRect = outer.getBoundingClientRect();
    const spanRect = span.getBoundingClientRect();
    const computedSpanZoom = parseCssZoom(view.getComputedStyle(span).zoom);
    const computedZoomInherits = computedSpanZoom > 1.5;

    // Guard against zero-layout / hidden / mocked environments where fixed positioning is not laid out.
    const validOuter = outerRect.left > 50 && outerRect.width > 50;
    const elementBcrDividedByZoom =
      validOuter && spanRect.width > 0 && spanRect.left < outerRect.left * 0.75;

    let rangeBcrDividedByZoom = false;
    let rangeClientRectsDividedByZoom = false;
    if (validOuter && typeof doc.createRange === 'function') {
      const range = doc.createRange();
      range.selectNodeContents(text);
      const rangeRect = range.getBoundingClientRect();
      if (rangeRect.width > 0 && rangeRect.left < outerRect.left * 0.75) {
        rangeBcrDividedByZoom = true;
      }
      const clientRect = range.getClientRects()[0];
      if (clientRect && clientRect.width > 0 && clientRect.left < outerRect.left * 0.75) {
        rangeClientRectsDividedByZoom = true;
      }
    }

    return {
      capabilities: {
        cssZoomSupported,
        computedZoomInherits,
        elementBcrDividedByZoom,
        rangeBcrDividedByZoom,
        rangeClientRectsDividedByZoom,
      },
      cacheable: validOuter,
    };
  } finally {
    outer.remove();
  }
}

export function getZoomRectCapabilities(doc: Document | null | undefined): ZoomRectCapabilities {
  if (!doc) return DEFAULT_CAPABILITIES;
  const cached = capabilityCache.get(doc);
  if (cached) return cached;
  const probed = probeZoomRectCapabilities(doc);
  if (probed.cacheable) {
    capabilityCache.set(doc, probed.capabilities);
  }
  return probed.capabilities;
}

/** @internal Test helper to override or clear cached zoom-rect capabilities. */
export function setZoomRectCapabilitiesForTest(
  doc: Document,
  caps: ZoomRectCapabilities | null,
): void {
  if (caps === null) {
    capabilityCache.delete(doc);
  } else {
    capabilityCache.set(doc, caps);
  }
}

export function getEffectiveCssZoom(
  node: Node | null | undefined,
  caps?: ZoomRectCapabilities,
): number {
  if (!node) return 1;
  const element = node instanceof Element ? node : node.parentElement;
  const doc = element?.ownerDocument;
  const view = doc?.defaultView;
  if (!element || !doc || !view) return 1;

  const resolvedCaps = caps ?? getZoomRectCapabilities(doc);
  if (!resolvedCaps.cssZoomSupported) return 1;

  if (resolvedCaps.computedZoomInherits) {
    return parseCssZoom(view.getComputedStyle(element).zoom);
  }

  let zoom = 1;
  for (let current: Element | null = element; current; current = current.parentElement) {
    const z = parseCssZoom(view.getComputedStyle(current).zoom);
    if (z !== 1) zoom *= z;
  }
  return zoom;
}

export function scaleDomRect(rect: DOMRect, factor: number): DOMRect {
  if (!Number.isFinite(factor) || Math.abs(factor - 1) < 0.0001) return rect;
  return new DOMRect(
    rect.left * factor,
    rect.top * factor,
    rect.width * factor,
    rect.height * factor,
  );
}

export function scaleRectForNode(
  rect: DOMRect,
  node: Node | null | undefined,
  source: 'element' | 'range' | 'range-client-rects' = 'element',
  caps?: ZoomRectCapabilities,
): DOMRect {
  const doc = node?.ownerDocument ?? (node instanceof Document ? node : null);
  const resolvedCaps = caps ?? getZoomRectCapabilities(doc);
  const needsScale =
    source === 'element'
      ? resolvedCaps.elementBcrDividedByZoom
      : source === 'range'
        ? resolvedCaps.rangeBcrDividedByZoom
        : resolvedCaps.rangeClientRectsDividedByZoom;
  if (!needsScale) return rect;
  return scaleDomRect(rect, getEffectiveCssZoom(node, resolvedCaps));
}

export function getElementVisualRect(
  element: Element,
  caps?: ZoomRectCapabilities,
): DOMRect {
  const rect = element.getBoundingClientRect();
  return scaleRectForNode(rect, element, 'element', caps);
}

export function getRangeVisualRect(
  range: Range,
  caps?: ZoomRectCapabilities,
): DOMRect {
  const rect = range.getBoundingClientRect();
  const anchorNode = range.startContainer ?? range.commonAncestorContainer;
  return scaleRectForNode(rect, anchorNode, 'range', caps);
}

function createScaledRectList(rects: DOMRect[]): DOMRectList {
  const list: Record<number | string | symbol, unknown> = {
    length: rects.length,
    item(index: number) {
      return rects[index] ?? null;
    },
    [Symbol.iterator]() {
      return rects[Symbol.iterator]();
    },
  };
  for (let i = 0; i < rects.length; i++) {
    list[i] = rects[i];
  }
  return list as unknown as DOMRectList;
}

export function getRangeVisualClientRects(
  range: Range,
  caps?: ZoomRectCapabilities,
  fallbackNode?: Node | null,
): DOMRectList {
  const raw = range.getClientRects();
  if (!raw.length) return raw;
  const anchorNode = range.startContainer ?? range.commonAncestorContainer ?? fallbackNode;
  const doc = anchorNode?.ownerDocument ?? (anchorNode instanceof Document ? anchorNode : null);
  const resolvedCaps = caps ?? getZoomRectCapabilities(doc);
  if (!resolvedCaps.rangeClientRectsDividedByZoom) return raw;
  const zoom = getEffectiveCssZoom(anchorNode, resolvedCaps);
  if (Math.abs(zoom - 1) < 0.0001) return raw;
  const scaled: DOMRect[] = [];
  for (let i = 0; i < raw.length; i++) {
    scaled.push(scaleDomRect(raw[i], zoom));
  }
  return createScaledRectList(scaled);
}

/**
 * Live point-origin compatible with CDK's `FlexibleConnectedPositionStrategy`.
 * Coalesces the 4 property reads (`width`, `height`, `y`, `x`) within a single
 * `_getOriginRect()` invocation into one layout/style measurement while always
 * reading fresh geometry on subsequent positioning passes.
 */
export function createLiveVisualOriginPoint(
  element: HTMLElement,
  getOriginRect?: () => DOMRect | null,
): LiveVisualOriginPoint {
  let cached: DOMRect | null = null;
  let seenMask = 0;
  const read = (bit: number): DOMRect => {
    if (!cached || (seenMask & bit) !== 0) {
      cached = getOriginRect?.() ?? getElementVisualRect(element);
      seenMask = 0;
    }
    seenMask |= bit;
    return cached;
  };
  return {
    get x() {
      return read(1).left;
    },
    get y() {
      return read(2).top;
    },
    get width() {
      return read(4).width;
    },
    get height() {
      return read(8).height;
    },
  };
}
