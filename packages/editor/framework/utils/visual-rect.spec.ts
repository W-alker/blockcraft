import type { Mock } from "vitest";
import { createLiveVisualOriginPoint, getEffectiveCssZoom, getElementVisualRect, getRangeVisualClientRects, getRangeVisualRect, getZoomRectCapabilities, parseCssZoom, setZoomRectCapabilitiesForTest, type ZoomRectCapabilities, } from './visual-rect';

const LEGACY_WEBKIT_CAPS: ZoomRectCapabilities = {
    cssZoomSupported: true,
    computedZoomInherits: false,
    elementBcrDividedByZoom: true,
    rangeBcrDividedByZoom: true,
    rangeClientRectsDividedByZoom: true,
};

const STANDARD_CAPS: ZoomRectCapabilities = {
    cssZoomSupported: true,
    computedZoomInherits: false,
    elementBcrDividedByZoom: false,
    rangeBcrDividedByZoom: false,
    rangeClientRectsDividedByZoom: false,
};

describe('visual-rect', () => {
    afterEach(() => {
        setZoomRectCapabilitiesForTest(document, null);
    });

    it('parses numeric, percentage, normal and invalid CSS zoom values', () => {
        expect(parseCssZoom('1.5')).toBe(1.5);
        expect(parseCssZoom('150%')).toBe(1.5);
        expect(parseCssZoom('75%')).toBe(0.75);
        expect(parseCssZoom('normal')).toBe(1);
        expect(parseCssZoom('')).toBe(1);
        expect(parseCssZoom('0')).toBe(1);
        expect(parseCssZoom('-2')).toBe(1);
        expect(parseCssZoom(undefined)).toBe(1);
    });

    it('caches browser capabilities per document without leaking probe nodes', () => {
        const initialChildren = document.body.children.length;
        const first = getZoomRectCapabilities(document);
        const createElement = vi.spyOn(document, 'createElement');
        const second = getZoomRectCapabilities(document);

        expect(second).toBe(first);
        expect(createElement).not.toHaveBeenCalled();
        expect(document.body.children.length).toBe(initialChildren);
    });

    it('does not poison capability cache when probed before layout completes', () => {
        const iframe = document.createElement('iframe');
        iframe.style.display = 'none';
        document.body.appendChild(iframe);

        try {
            const hiddenDoc = iframe.contentDocument!;
            const hiddenCaps = getZoomRectCapabilities(hiddenDoc);
            expect(hiddenCaps.elementBcrDividedByZoom).toBe(false);

            // Once layout becomes available, a subsequent call re-probes instead of reusing the hidden probe.
            const probeCreate = vi.spyOn(hiddenDoc, 'createElement');
            iframe.style.display = 'block';
            iframe.style.width = '400px';
            iframe.style.height = '300px';
            const liveCaps = getZoomRectCapabilities(hiddenDoc);
            expect(probeCreate).toHaveBeenCalled();
            expect(getZoomRectCapabilities(hiddenDoc)).toBe(liveCaps);
        }
        finally {
            iframe.remove();
        }
    });

    it('multiplies nested ancestor zoom unless computed zoom already inherits', () => {
        const outer = document.createElement('div');
        const inner = document.createElement('div');
        const leaf = document.createElement('span');
        outer.style.zoom = '1.5';
        inner.style.zoom = '0.8';
        outer.appendChild(inner);
        inner.appendChild(leaf);
        document.body.appendChild(outer);

        try {
            expect(getEffectiveCssZoom(leaf, LEGACY_WEBKIT_CAPS)).toBeCloseTo(1.2, 4);

            const inheritedCaps: ZoomRectCapabilities = {
                ...LEGACY_WEBKIT_CAPS,
                computedZoomInherits: true,
            };
            vi.spyOn(window, 'getComputedStyle').mockReturnValue({ zoom: '150%' } as CSSStyleDeclaration);
            expect(getEffectiveCssZoom(leaf, inheritedCaps)).toBe(1.5);
        }
        finally {
            outer.remove();
        }
    });

    it('scales element and range rects back to visual viewport pixels under pre-17.4 WebKit zoom', () => {
        const surface = document.createElement('div');
        const target = document.createElement('span');
        const text = document.createTextNode('Hello');
        surface.style.zoom = '1.5';
        target.appendChild(text);
        surface.appendChild(target);
        document.body.appendChild(surface);

        try {
            setZoomRectCapabilitiesForTest(document, LEGACY_WEBKIT_CAPS);
            vi.spyOn(target, 'getBoundingClientRect').mockReturnValue(new DOMRect(200, 120, 80, 20));

            const visualEl = getElementVisualRect(target);
            expect(visualEl.left).toBeCloseTo(300, 4);
            expect(visualEl.top).toBeCloseTo(180, 4);
            expect(visualEl.width).toBeCloseTo(120, 4);
            expect(visualEl.height).toBeCloseTo(30, 4);

            const range = document.createRange();
            range.selectNodeContents(text);
            vi.spyOn(range, 'getBoundingClientRect').mockReturnValue(new DOMRect(210, 124, 40, 16));
            vi.spyOn(range, 'getClientRects').mockReturnValue([
                new DOMRect(210, 124, 40, 16),
            ] as unknown as DOMRectList);

            const visualRange = getRangeVisualRect(range);
            expect(visualRange.left).toBeCloseTo(315, 4);
            expect(visualRange.top).toBeCloseTo(186, 4);
            expect(visualRange.width).toBeCloseTo(60, 4);
            expect(visualRange.height).toBeCloseTo(24, 4);

            const visualList = getRangeVisualClientRects(range);
            expect(visualList.length).toBe(1);
            expect(visualList.item(0)?.left).toBeCloseTo(315, 4);
            expect(Array.from(visualList)[0].top).toBeCloseTo(186, 4);

            // Standard engines return original rects without extra allocation.
            setZoomRectCapabilitiesForTest(document, STANDARD_CAPS);
            const rawRect = new DOMRect(300, 180, 120, 30);
            (target.getBoundingClientRect as Mock).mockReturnValue(rawRect);
            expect(getElementVisualRect(target)).toBe(rawRect);
        }
        finally {
            surface.remove();
        }
    });

    it('coalesces 4-axis reads per positioning pass in createLiveVisualOriginPoint and refreshes next pass', () => {
        const surface = document.createElement('div');
        const target = document.createElement('div');
        surface.style.zoom = '1.5';
        surface.appendChild(target);
        document.body.appendChild(surface);

        try {
            setZoomRectCapabilitiesForTest(document, LEGACY_WEBKIT_CAPS);
            let current = new DOMRect(100, 200, 40, 20);
            const bcr = vi.spyOn(target, 'getBoundingClientRect').mockImplementation(() => current);
            const origin = createLiveVisualOriginPoint(target);

            // First pass mirrors CDK _getOriginRect() reading width, height, y, x.
            expect([origin.width, origin.height, origin.y, origin.x]).toEqual([60, 30, 300, 150]);
            expect(bcr).toHaveBeenCalledTimes(1);

            // Second pass reads fresh geometry.
            current = new DOMRect(120, 240, 40, 20);
            expect([origin.width, origin.height, origin.y, origin.x]).toEqual([60, 30, 360, 180]);
            expect(bcr).toHaveBeenCalledTimes(2);
        }
        finally {
            surface.remove();
        }
    });
});
