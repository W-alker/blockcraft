import { InlineRuntime } from './inline-runtime';
import { applyInlinePaginationGaps, clearInlinePaginationGaps, withPreparedInlinePaginationLayouts, } from './inline-pagination-access';

describe('inline pagination layout batches', () => {
    const runtimes: InlineRuntime[] = [];
    const gap = { offset: 10, height: 120, backdropOffset: 80, backdropHeight: 20 };

    function createRuntime(width = 160.4): InlineRuntime {
        const container = document.createElement('div');
        container.style.cssText = `width:${width}px;padding-bottom:5.25px;font:16px/24px monospace;white-space:break-spaces;word-break:break-all`;
        document.body.appendChild(container);
        const runtime = new InlineRuntime(container, new Map());
        runtime.render([{ insert: 'abcdefghijklmnopqrstuvwx'.repeat(30) }]);
        runtimes.push(runtime);
        return runtime;
    }

    afterEach(() => {
        for (const runtime of runtimes.splice(0)) {
            runtime.destroy();
            runtime.container.remove();
        }
    });

    it('uses numeric width and terminal padding snapshots without style reads during writes', () => {
        const first = createRuntime();
        const second = createRuntime(180.4);
        const widths = runtimes.map(runtime => runtime.container.getBoundingClientRect().width);
        const reads = vi.spyOn(window, 'getComputedStyle');

        withPreparedInlinePaginationLayouts(runtimes, () => {
            const preparedReads = vi.mocked(reads).mock.calls.length;
            expect(preparedReads).toBe(2);
            expect(applyInlinePaginationGaps(first, [gap])).toBe(true);
            expect(applyInlinePaginationGaps(second, [{ ...gap, offset: second.textLength }])).toBe(true);
            expect(vi.mocked(reads).mock.calls.length).toBe(preparedReads);
        });

        runtimes.forEach((runtime, index) => {
            expect(runtime.container.getBoundingClientRect().width).toBeCloseTo(widths[index], 2);
            expect(runtime.container.style.paddingBottom).toBe(index === 0 ? '5.25px' : '125.25px');
            expect(runtime.textLength).toBe(720);
        });
    });

    it('remeasures changed width and padding after a batch finishes', () => {
        const runtime = createRuntime();
        withPreparedInlinePaginationLayouts([runtime], () => applyInlinePaginationGaps(runtime, [gap]));
        clearInlinePaginationGaps(runtime);
        runtime.container.style.width = '120.4px';
        runtime.container.style.paddingBottom = '7.5px';
        const width = runtime.container.getBoundingClientRect().width;

        expect(applyInlinePaginationGaps(runtime, [gap])).toBe(true);

        expect(runtime.container.getBoundingClientRect().width).toBeCloseTo(width, 2);
        expect(runtime.container.style.paddingBottom).toBe('7.5px');
        clearInlinePaginationGaps(runtime);
        expect(runtime.container.style.width).toBe('120.4px');
        expect(runtime.container.style.paddingBottom).toBe('7.5px');
    });

    it('discards prepared metrics if the write batch throws', () => {
        const runtime = createRuntime();
        expect(() => withPreparedInlinePaginationLayouts([runtime], () => {
            throw new Error('interrupted projection');
        })).toThrowError('interrupted projection');
        runtime.container.style.width = '140.4px';
        runtime.container.style.paddingBottom = '9px';
        const width = runtime.container.getBoundingClientRect().width;

        expect(applyInlinePaginationGaps(runtime, [gap])).toBe(true);

        expect(runtime.container.getBoundingClientRect().width).toBeCloseTo(width, 2);
        expect(runtime.container.style.paddingBottom).toBe('9px');
    });

    it('does not prepare padding that already contains a terminal page gap', () => {
        const runtime = createRuntime();
        const terminalGap = { ...gap, offset: runtime.textLength };
        applyInlinePaginationGaps(runtime, [terminalGap]);
        withPreparedInlinePaginationLayouts([runtime], () => {
            expect(applyInlinePaginationGaps(runtime, [{ ...terminalGap, height: 180 }])).toBe(true);
        });

        expect(runtime.container.style.paddingBottom).toBe('185.25px');
        clearInlinePaginationGaps(runtime);
        expect(runtime.container.style.paddingBottom).toBe('5.25px');
    });
});
