import { TableCoordinateSpace } from './table-coordinate-space';

describe('TableCoordinateSpace', () => {
    function createHarness() {
        const values = { documentZoom: 2, fullscreenZoom: 1.5, isFullscreen: false };
        const capabilities = { css: true, bcr: true, position: true, size: true };
        const reads: string[] = [];
        const context = {
            get documentZoom() { reads.push('documentZoom'); return values.documentZoom; },
            get fullscreenZoom() { reads.push('fullscreenZoom'); return values.fullscreenZoom; },
            get isFullscreen() { reads.push('isFullscreen'); return values.isFullscreen; },
        };
        const behavior = {
            cssZoomDeclarationSupported: vi.fn().mockName('cssZoom').mockImplementation(() => capabilities.css),
            bcrScalesWithZoomInZoomedParent: vi.fn().mockName('bcr').mockImplementation(() => capabilities.bcr),
            styleTopAppliesZoomInZoomedParent: vi.fn().mockName('position').mockImplementation(() => capabilities.position),
            styleSizeAppliesZoomInZoomedParent: vi.fn().mockName('size').mockImplementation(() => capabilities.size),
        };
        return { space: new TableCoordinateSpace(context, behavior), values, capabilities, reads, behavior };
    }

    it('does not probe the browser or read zoom sources during construction', () => {
        const h = createHarness();
        expect(h.reads).toEqual([]);
        for (const probe of Object.values(h.behavior))
            expect(probe).not.toHaveBeenCalled();
    });

    it('reads live zoom sources in the original order and switches between document and fullscreen zoom', () => {
        const h = createHarness();
        expect(h.space.actualCssZoom()).toBe(2);
        expect(h.reads).toEqual(['fullscreenZoom', 'documentZoom', 'isFullscreen']);
        h.values.documentZoom = 0.75;
        expect(h.space.actualCssZoom()).toBe(0.75);
        h.values.isFullscreen = true;
        expect(h.space.actualCssZoom()).toBe(1.5);
        h.values.documentZoom = 0.5;
        h.values.fullscreenZoom = 1.25;
        expect(h.space.actualCssZoom()).toBe(1.25);
        h.values.isFullscreen = false;
        expect(h.space.actualCssZoom()).toBe(0.5);
    });

    it('keeps conversions at unit scale without reading zoom sources when CSS zoom is unsupported', () => {
        const h = createHarness();
        Object.assign(h.capabilities, { css: false, bcr: false, position: false, size: false });
        expect(h.space.actualCssZoom()).toBe(1);
        expect(h.space.stylePositionFromBcrDistance(37)).toBe(37);
        expect(h.space.styleSizeFromBcrDistance(29)).toBe(29);
        expect(h.space.stylePositionFromVisualDistance(37)).toBe(37);
        expect(h.space.styleSizeFromVisualDistance(29)).toBe(29);
        expect(h.space.visualDistanceFromBcr(37)).toBe(37);
        expect(h.space.layoutDistanceFromBcr(29)).toBe(29);
        expect(h.reads).toEqual([]);
    });

    it('preserves the zero-zoom guards for BCR position and size conversion', () => {
        const h = createHarness();
        h.values.documentZoom = 0;
        expect(h.space.actualCssZoom()).toBe(0);
        expect(h.space.zoomFactorForBcr()).toBe(1);
        expect(h.space.zoomFactorForBcrSize()).toBe(1);
        expect(h.space.stylePositionFromBcrDistance(37)).toBe(37);
        expect(h.space.styleSizeFromBcrDistance(29)).toBe(29);
    });

    // Each input represents the same 40 layout px / 80 visual px under zoom=2.
    // Browser measurements and style position/size may scale independently.
    const cases = [
        { bcr: true, position: true, size: true, input: 80, expectedPosition: 40, expectedSize: 40 },
        { bcr: true, position: true, size: false, input: 80, expectedPosition: 40, expectedSize: 80 },
        { bcr: true, position: false, size: true, input: 80, expectedPosition: 80, expectedSize: 40 },
        { bcr: true, position: false, size: false, input: 80, expectedPosition: 80, expectedSize: 80 },
        { bcr: false, position: true, size: true, input: 40, expectedPosition: 40, expectedSize: 40 },
        { bcr: false, position: true, size: false, input: 40, expectedPosition: 40, expectedSize: 80 },
        { bcr: false, position: false, size: true, input: 40, expectedPosition: 80, expectedSize: 40 },
        { bcr: false, position: false, size: false, input: 40, expectedPosition: 80, expectedSize: 80 },
    ];
    for (const scenario of cases) {
        it(`keeps coordinate spaces distinct for BCR=${scenario.bcr}, position=${scenario.position}, size=${scenario.size}`, () => {
            const h = createHarness();
            Object.assign(h.capabilities, scenario);
            expect(h.space.stylePositionFromBcrDistance(scenario.input)).toBe(scenario.expectedPosition);
            expect(h.space.styleSizeFromBcrDistance(scenario.input)).toBe(scenario.expectedSize);
            expect(h.space.stylePositionFromVisualDistance(80)).toBe(scenario.expectedPosition);
            expect(h.space.styleSizeFromVisualDistance(80)).toBe(scenario.expectedSize);
            expect(h.space.visualDistanceFromBcr(scenario.input)).toBe(80);
            expect(h.space.layoutDistanceFromBcr(scenario.input)).toBe(40);
        });
    }

    it('shares the warmed browser probes across table instances without adding DOM probes', () => {
        const first = new TableCoordinateSpace({ documentZoom: 0.75, fullscreenZoom: 1, isFullscreen: false });
        first.zoomFactorForBcrMeasure();
        first.zoomFactorForVisualPosition();
        first.zoomFactorForVisualSize();
        const createElement = vi.spyOn(document, 'createElement');
        const second = new TableCoordinateSpace({ documentZoom: 0.75, fullscreenZoom: 2, isFullscreen: true });
        for (let i = 0; i < 10; i++) {
            second.stylePositionFromBcrDistance(40);
            second.styleSizeFromVisualDistance(40);
        }
        expect(second.actualCssZoom()).toBe(2);
        expect(createElement).not.toHaveBeenCalled();
    });

    for (const scenario of [
        { documentZoom: 0.75, fullscreenZoom: 1, isFullscreen: false, actualZoom: 0.75 },
        { documentZoom: 1.5, fullscreenZoom: 1, isFullscreen: false, actualZoom: 1.5 },
        { documentZoom: 0.5, fullscreenZoom: 1.25, isFullscreen: true, actualZoom: 1.25 },
    ]) {
        it(`projects real DOM positions and dimensions at zoom=${scenario.actualZoom}, fullscreen=${scenario.isFullscreen}`, () => {
            const space = new TableCoordinateSpace(scenario);
            const parent = document.createElement('div');
            const child = document.createElement('div');
            parent.style.cssText = 'position:fixed;left:80px;top:80px;width:400px;height:240px;margin:0;padding:0;border:0;visibility:hidden;';
            parent.style.zoom = String(scenario.actualZoom);
            child.style.cssText = 'position:absolute;margin:0;padding:0;border:0;box-sizing:border-box;';
            child.style.left = `${space.stylePositionFromVisualDistance(90)}px`;
            child.style.top = `${space.stylePositionFromVisualDistance(120)}px`;
            child.style.width = `${space.styleSizeFromVisualDistance(64)}px`;
            child.style.height = `${space.styleSizeFromVisualDistance(48)}px`;
            parent.appendChild(child);
            document.body.appendChild(parent);
            try {
                const parentRect = parent.getBoundingClientRect();
                const rect = child.getBoundingClientRect();
                expect(space.visualDistanceFromBcr(rect.left - parentRect.left)).toBeCloseTo(90, 0);
                expect(space.visualDistanceFromBcr(rect.top - parentRect.top)).toBeCloseTo(120, 0);
                expect(space.visualDistanceFromBcr(rect.width)).toBeCloseTo(64, 0);
                expect(space.visualDistanceFromBcr(rect.height)).toBeCloseTo(48, 0);
                expect(space.stylePositionFromBcrDistance(rect.top - parentRect.top)).toBeCloseTo(parseFloat(child.style.top), 1);
                expect(space.styleSizeFromBcrDistance(rect.height)).toBeCloseTo(parseFloat(child.style.height), 1);
            }
            finally {
                parent.remove();
            }
        });
    }

    describe('transform document scale mode', () => {
        it('uses exact transform scale regardless of CSS zoom browser probes and switches back to zoom in fullscreen', () => {
            const values = { documentZoom: 0.75, fullscreenZoom: 1.5, isFullscreen: false };
            const behavior = {
                cssZoomDeclarationSupported: vi.fn().mockName('cssZoom').mockReturnValue(false),
                bcrScalesWithZoomInZoomedParent: vi.fn().mockName('bcr').mockReturnValue(false),
                styleTopAppliesZoomInZoomedParent: vi.fn().mockName('position').mockReturnValue(false),
                styleSizeAppliesZoomInZoomedParent: vi.fn().mockName('size').mockReturnValue(false),
            };
            const space = new TableCoordinateSpace({
                get documentZoom() { return values.documentZoom; },
                get fullscreenZoom() { return values.fullscreenZoom; },
                get isFullscreen() { return values.isFullscreen; },
                documentScaleMode: 'transform',
            }, behavior);

            // 40 layout px projects to 30 visual/BCR px under transform: scale(0.75).
            expect(space.actualCssZoom()).toBe(0.75);
            expect(space.layoutDistanceFromBcr(30)).toBeCloseTo(40, 6);
            expect(space.visualDistanceFromBcr(30)).toBeCloseTo(30, 6);
            expect(space.stylePositionFromBcrDistance(30)).toBeCloseTo(40, 6);
            expect(space.styleSizeFromBcrDistance(30)).toBeCloseTo(40, 6);
            expect(space.stylePositionFromVisualDistance(30)).toBeCloseTo(40, 6);
            expect(space.styleSizeFromVisualDistance(30)).toBeCloseTo(40, 6);
            for (const probe of Object.values(behavior))
                expect(probe).not.toHaveBeenCalled();

            values.documentZoom = 0;
            expect(space.actualCssZoom()).toBe(0);
            expect(space.layoutDistanceFromBcr(30)).toBe(30);
            expect(space.stylePositionFromBcrDistance(30)).toBe(30);

            // Fullscreen still uses local CSS zoom on .table-wrapper.
            values.isFullscreen = true;
            behavior.cssZoomDeclarationSupported.mockReturnValue(true);
            behavior.bcrScalesWithZoomInZoomedParent.mockReturnValue(true);
            behavior.styleTopAppliesZoomInZoomedParent.mockReturnValue(true);
            behavior.styleSizeAppliesZoomInZoomedParent.mockReturnValue(true);
            expect(space.actualCssZoom()).toBe(1.5);
            expect(space.layoutDistanceFromBcr(60)).toBeCloseTo(40, 6);
        });

        for (const scale of [0.5, 0.7, 1.5, 2]) {
            it(`projects real DOM positions and dimensions under transform: scale(${scale})`, () => {
                const space = new TableCoordinateSpace({
                    documentZoom: scale,
                    fullscreenZoom: 1,
                    isFullscreen: false,
                    documentScaleMode: 'transform',
                });
                const parent = document.createElement('div');
                const child = document.createElement('div');
                parent.style.cssText = 'position:fixed;left:80px;top:80px;width:400px;height:240px;margin:0;padding:0;border:0;visibility:hidden;transform-origin:top left;';
                parent.style.transform = `scale(${scale})`;
                child.style.cssText = 'position:absolute;margin:0;padding:0;border:0;box-sizing:border-box;';
                child.style.left = `${space.stylePositionFromVisualDistance(90)}px`;
                child.style.top = `${space.stylePositionFromVisualDistance(120)}px`;
                child.style.width = `${space.styleSizeFromVisualDistance(64)}px`;
                child.style.height = `${space.styleSizeFromVisualDistance(48)}px`;
                parent.appendChild(child);
                document.body.appendChild(parent);
                try {
                    const parentRect = parent.getBoundingClientRect();
                    const rect = child.getBoundingClientRect();
                    expect(space.visualDistanceFromBcr(rect.left - parentRect.left)).toBeCloseTo(90, 0);
                    expect(space.visualDistanceFromBcr(rect.top - parentRect.top)).toBeCloseTo(120, 0);
                    expect(space.visualDistanceFromBcr(rect.width)).toBeCloseTo(64, 0);
                    expect(space.visualDistanceFromBcr(rect.height)).toBeCloseTo(48, 0);
                    expect(space.layoutDistanceFromBcr(rect.width)).toBeCloseTo(64 / scale, 1);
                    expect(space.stylePositionFromBcrDistance(rect.top - parentRect.top)).toBeCloseTo(parseFloat(child.style.top), 1);
                    expect(space.styleSizeFromBcrDistance(rect.height)).toBeCloseTo(parseFloat(child.style.height), 1);
                }
                finally {
                    parent.remove();
                }
            });
        }
    });
});
