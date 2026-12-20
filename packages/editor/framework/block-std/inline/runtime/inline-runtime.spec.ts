import type { Mock } from "vitest";
import { createInlineImageDelta, withDefaultEmbedConverters, } from '../../../../embeds';
import type { EmbedConverter } from '../index';
import { InlineRuntime } from './inline-runtime';
import { INLINE_PAGINATION_GAP_ATTRIBUTE } from './inline-pagination-projection';
import { applyInlinePaginationGaps, clearInlinePaginationGaps, isInlinePaginationProjectionWritable, measureInlinePaginationLineStarts, subscribeInlinePaginationProjectionInvalidated, whenInlinePaginationProjectionWritable, } from './inline-pagination-access';
import { createInlineShapeDelta, createInlineShapeEmbedConverter, } from '../../../../embeds/shape';

const TEST_IMAGE_URL = 'data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///ywAAAAAAQABAAACAUwAOw==';

function createConnectedInlineRuntime(width = 600, options?: ConstructorParameters<typeof InlineRuntime>[2], configuredEmbeds: [
    string,
    EmbedConverter
][] = []): {
    host: HTMLElement;
    container: HTMLElement;
    runtime: InlineRuntime;
} {
    const host = document.createElement('div');
    const container = document.createElement('div');
    host.dataset['inlineRuntimeTestHost'] = 'true';
    host.style.width = `${width}px`;
    container.className = 'edit-container';
    container.style.cssText = [
        `width:${width}px`,
        'font:16px/20px monospace',
        'white-space:break-spaces',
        'word-break:break-all',
    ].join(';');
    host.appendChild(container);
    document.body.appendChild(host);

    const runtime = new InlineRuntime(container, new Map(withDefaultEmbedConverters([
        ['shape', createInlineShapeEmbedConverter()] as const,
        ...configuredEmbeds,
    ])), options);
    return { host, container, runtime };
}

function refreshInlineFloatLayout(runtime: InlineRuntime): void {
    ;
    (runtime as unknown as {
        _inlineFloatLayout: {
            refresh(): void;
        };
    })._inlineFloatLayout.refresh();
}

function runtimeModelOrder(runtime: InlineRuntime): string {
    return runtime.scrollBlot.leaves
        .map(leaf => leaf.domNode.textContent ?? '')
        .join('');
}

function relativeBand(container: HTMLElement, element: HTMLElement): {
    top: number;
    bottom: number;
} {
    const containerRect = container.getBoundingClientRect();
    const rect = element.getBoundingClientRect();
    return {
        top: rect.top - containerRect.top,
        bottom: rect.bottom - containerRect.top,
    };
}

describe('InlineRuntime inline float lifecycle', () => {
    afterEach(() => {
        document.body
            .querySelectorAll('[data-inline-runtime-test-host]')
            .forEach(element => element.remove());
    });

    it('syncs owner state after full and incremental renders', () => {
        const container = document.createElement('div');
        Object.defineProperty(container, 'clientWidth', {
            configurable: true,
            value: 600,
        });
        const runtime = new InlineRuntime(container, new Map(withDefaultEmbedConverters()));
        const wrapped = createInlineImageDelta('https://cdn.example.com/a.png', 180, 108, { wrap: true, side: 'auto', x: 0.1, gap: 12 })!;

        runtime.render([wrapped]);
        expect(container.hasAttribute('data-bc-inline-float-owner')).toBe(true);
        expect(container.querySelector('[data-bc-inline-float]')).not.toBeNull();

        runtime.applyDelta([
            { retain: 1, attributes: { wrap: null, side: null, x: null, gap: null } },
        ]);
        expect(container.hasAttribute('data-bc-inline-float-owner')).toBe(false);

        runtime.destroy();
        expect(container.hasAttribute('data-bc-inline-float-owner')).toBe(false);
    });

    it('does not mark an owner for ordinary inline images', () => {
        const container = document.createElement('div');
        const runtime = new InlineRuntime(container, new Map(withDefaultEmbedConverters()));

        runtime.render([
            createInlineImageDelta('https://cdn.example.com/a.png', 120, 60)!,
        ]);

        expect(container.hasAttribute('data-bc-inline-float-owner')).toBe(false);
        runtime.destroy();
    });

    it('parks the DOM caret after the trailing embed marker', () => {
        const container = document.createElement('div');
        const runtime = new InlineRuntime(container, new Map(withDefaultEmbedConverters()));
        runtime.render([{ insert: { icon: 'csicon csicon-add' } }]);

        const point = runtime.modelPointToDom(1);

        expect(point.node.parentElement?.dataset['zeroSpace']).toBe('true');
        expect(point.offset).toBe(point.node.textContent?.length ?? 0);
        expect(runtime.domPointToModel(point.node, point.offset)).toBe(1);
        runtime.destroy();
    });

    it('projects and revokes zero-model-length pagination gaps without changing offsets', () => {
        const container = document.createElement('div');
        const runtime = new InlineRuntime(container, new Map());
        runtime.render([{ insert: 'abcdef' }]);

        expect(applyInlinePaginationGaps(runtime, [{
                offset: 3,
                height: 140,
                backdropOffset: 80,
                backdropHeight: 20,
            }])).toBe(true);
        const marker = container.querySelector<HTMLElement>(`[${INLINE_PAGINATION_GAP_ATTRIBUTE}]`);
        expect(marker).not.toBeNull();
        expect(marker!.style.height).toBe('140px');
        expect(marker!.style.background).toBe('transparent');
        expect(runtime.textLength).toBe(6);
        expect(runtime.scrollBlot.leaves.length).toBe(2);
        expect(runtime.modelPointToDom(3).node.textContent).toBe('def');
        expect(runtime.modelPointToDom(3, 'before').node.textContent).toBe('abc');

        // Boundary lies after slice 0 + pagination marker, and the marker
        // contributes zero model characters.
        const markerIndex = Array.from(container.childNodes).indexOf(marker!);
        expect(runtime.domPointToModel(container, markerIndex + 1)).toBe(3);

        clearInlinePaginationGaps(runtime);
        expect(container.querySelector(`[${INLINE_PAGINATION_GAP_ATTRIBUTE}]`)).toBeNull();
        expect(container.querySelector('[data-bc-inline-page-slice]')).toBeNull();
        expect(runtime.scrollBlot.leaves.length).toBe(1);
        expect(runtime.textLength).toBe(6);
        runtime.destroy();
    });

    it('keeps fit-content line wrapping stable while a pagination gap splits text', () => {
        const host = document.createElement('div');
        const prefix = document.createElement('span');
        const container = document.createElement('div');
        host.dataset['inlineRuntimeTestHost'] = 'true';
        host.style.cssText = 'display:flex;width:200px;';
        prefix.style.cssText = 'flex:0 0 30px;';
        container.style.cssText = [
            'width:fit-content',
            'max-width:170px',
            'font:16px/20px monospace',
            'white-space:break-spaces',
            'word-break:break-all',
        ].join(';');
        host.append(prefix, container);
        document.body.appendChild(host);
        const runtime = new InlineRuntime(container, new Map());
        runtime.render([{ insert: 'abcdefghijklmnopqrstuvwx012345' }]);
        const naturalWidth = container.getBoundingClientRect().width;

        applyInlinePaginationGaps(runtime, [{
                offset: 15,
                height: 100,
                backdropOffset: 70,
                backdropHeight: 20,
            }]);

        expect(container.getBoundingClientRect().width).toBeCloseTo(naturalWidth, 1);
        expect(container.style.width).toBe(`${container.clientWidth}px`);
        clearInlinePaginationGaps(runtime);
        expect(container.style.width).toBe('fit-content');
        runtime.destroy();
    });

    it('keeps auto table pagination responsive without changing its natural line width', () => {
        const host = document.createElement('div');
        host.dataset['inlineRuntimeTestHost'] = 'true';
        host.className = 'table-block is-auto-column-width';
        host.style.width = '640px';
        host.innerHTML = `
      <table style="table-layout:auto;width:100%;border-collapse:collapse">
        <tbody><tr>
          <td style="padding:12px 8px;border:1px solid">
            <div style="display:flex">
              <span style="flex:0 0 30px">1.</span>
              <div class="edit-container" style="width:fit-content;max-width:100%;font:16px/20px monospace;white-space:break-spaces;word-break:break-all"></div>
            </div>
          </td>
          <td style="padding:12px 8px;border:1px solid;min-width:50px">编号</td>
        </tr></tbody>
      </table>`;
        document.body.appendChild(host);
        const container = host.querySelector<HTMLElement>('.edit-container')!;
        const table = host.querySelector('table')!;
        const runtime = new InlineRuntime(container, new Map());
        const text = 'abcdefghijklmnopqrstuvwx012345 '.repeat(30);
        runtime.render([{ insert: text }]);
        const naturalWidth = container.getBoundingClientRect().width;
        const naturalHeight = container.getBoundingClientRect().height;

        expect(applyInlinePaginationGaps(runtime, [{
                offset: 15,
                height: 100,
                backdropOffset: 70,
                backdropHeight: 20,
            }])).toBe(true);

        expect(container.style.width).toBe('fit-content');
        expect(container.getBoundingClientRect().width).toBeCloseTo(naturalWidth, 1);
        expect(container.getBoundingClientRect().height).toBeCloseTo(naturalHeight + 100, 1);
        host.style.width = '320px';
        expect(table.getBoundingClientRect().width).toBeLessThanOrEqual(321);
        expect(container.getBoundingClientRect().width).toBeLessThan(naturalWidth);
        expect(runtime.textLength).toBe(text.length);
        clearInlinePaginationGaps(runtime);
        expect(container.style.width).toBe('fit-content');
        expect(runtime.scrollBlot.leaves.length).toBe(1);
        runtime.destroy();
    });

    it('tracks the nearest table mode when replaying unchanged pagination gaps', () => {
        const host = document.createElement('div');
        host.dataset['inlineRuntimeTestHost'] = 'true';
        host.className = 'table-block is-auto-column-width';
        const innerTable = document.createElement('div');
        innerTable.className = 'table-block';
        const container = document.createElement('div');
        container.style.cssText = 'width:fit-content;max-width:120px;font:16px/20px monospace;white-space:break-spaces;word-break:break-all;';
        innerTable.appendChild(container);
        host.appendChild(innerTable);
        document.body.appendChild(host);
        const runtime = new InlineRuntime(container, new Map());
        runtime.render([{ insert: 'abcdefghijklmnopqrstuvwx012345' }]);
        const naturalWidth = container.clientWidth;

        const gaps = [{ offset: 15, height: 100, backdropOffset: 70, backdropHeight: 20 }];
        applyInlinePaginationGaps(runtime, gaps);

        // 外层自动模式不会改变内部手动表格的宽度保护。
        expect(container.style.width).toBe(`${naturalWidth}px`);
        innerTable.classList.add('is-auto-column-width');
        applyInlinePaginationGaps(runtime, gaps);
        expect(container.style.width).toBe('fit-content');
        innerTable.classList.remove('is-auto-column-width');
        applyInlinePaginationGaps(runtime, gaps);
        expect(container.style.width).toBe(`${container.clientWidth}px`);
        expect(runtime.textLength).toBe(30);
        clearInlinePaginationGaps(runtime);
        expect(container.style.width).toBe('fit-content');
        runtime.destroy();
    });

    it('clears a pagination projection before an incremental model patch', () => {
        const container = document.createElement('div');
        const runtime = new InlineRuntime(container, new Map());
        runtime.render([{ insert: 'abcdef' }]);
        applyInlinePaginationGaps(runtime, [{
                offset: 3,
                height: 100,
                backdropOffset: 70,
                backdropHeight: 20,
            }]);

        runtime.applyDelta([{ retain: 6 }, { insert: '!' }]);

        expect(container.querySelector(`[${INLINE_PAGINATION_GAP_ATTRIBUTE}]`)).toBeNull();
        expect(runtime.textLength).toBe(7);
        expect(runtime.scrollBlot.leaves.map(leaf => leaf.domNode.textContent).join('')).toBe('abcdef!');
        runtime.destroy();
    });

    it('notifies pagination when a canonical mutation revokes its live projection', () => {
        const container = document.createElement('div');
        const runtime = new InlineRuntime(container, new Map());
        const invalidated = vi.fn().mockName('invalidated');
        const unsubscribe = subscribeInlinePaginationProjectionInvalidated(runtime, invalidated);
        runtime.render([{ insert: 'abcdef' }]);
        applyInlinePaginationGaps(runtime, [{
                offset: 3,
                height: 100,
                backdropOffset: 70,
                backdropHeight: 20,
            }]);

        runtime.render([{ insert: 'abcdef' }]);
        runtime.render([{ insert: 'abcdef' }]);

        expect(invalidated).toHaveBeenCalledTimes(1);
        unsubscribe();
        runtime.destroy();
    });

    it('measures safe model offsets at visual line starts', () => {
        const host = document.createElement('div');
        const container = document.createElement('div');
        host.dataset['inlineRuntimeTestHost'] = 'true';
        host.style.width = '100px';
        container.style.cssText = [
            'width:100px',
            'font:16px/20px monospace',
            'white-space:pre-wrap',
            'word-break:break-all',
        ].join(';');
        host.appendChild(container);
        document.body.appendChild(host);
        const runtime = new InlineRuntime(container, new Map());
        runtime.render([{ insert: 'abcdefghijklmnopqrstuvwx' }]);

        const points = measureInlinePaginationLineStarts(runtime, 2);

        expect(points.length).toBeGreaterThan(1);
        expect(points.length).toBeLessThanOrEqual(2);
        expect(points.every((point, index) => point.offset > (points[index - 1]?.offset ?? 0)
            && point.top > (points[index - 1]?.top ?? -1))).toBe(true);
        expect(points.every(point => point.offset > 0 && point.offset < runtime.textLength)).toBe(true);
        runtime.destroy();
    });

    it('inserts many pagination gaps in model order without changing text', () => {
        const container = document.createElement('div');
        const runtime = new InlineRuntime(container, new Map());
        runtime.render([{ insert: 'abcdefghijkl' }]);

        expect(applyInlinePaginationGaps(runtime, [3, 6, 9].map(offset => ({
            offset,
            height: 100,
            backdropOffset: 70,
            backdropHeight: 20,
        })))).toBe(true);

        const markers = Array.from(container.querySelectorAll(`[${INLINE_PAGINATION_GAP_ATTRIBUTE}]`));
        expect(markers.length).toBe(3);
        expect(runtime.scrollBlot.leaves.map(leaf => leaf.domNode.textContent).join(''))
            .toBe('abcdefghijkl');
        expect(runtime.textLength).toBe(12);
        runtime.destroy();
    });

    it('rebuilds the same pagination projection after a marker is detached', () => {
        const container = document.createElement('div');
        const runtime = new InlineRuntime(container, new Map());
        runtime.render([{ insert: 'abcdefghijkl' }]);
        const gaps = [{
                offset: 6,
                height: 100,
                backdropOffset: 70,
                backdropHeight: 20,
            }];

        expect(applyInlinePaginationGaps(runtime, gaps)).toBe(true);
        const firstMarker = container.querySelector<HTMLElement>(`[${INLINE_PAGINATION_GAP_ATTRIBUTE}]`)!;
        firstMarker.remove();

        expect(applyInlinePaginationGaps(runtime, gaps)).toBe(true);
        const replayedMarker = container.querySelector<HTMLElement>(`[${INLINE_PAGINATION_GAP_ATTRIBUTE}]`);
        expect(replayedMarker).not.toBeNull();
        expect(replayedMarker).not.toBe(firstMarker);
        expect(replayedMarker!.parentElement).toBe(container);
        expect(runtime.scrollBlot.leaves.length).toBe(2);
        expect(runtime.textLength).toBe(12);
        runtime.destroy();
    });

    it('restores a detached model-owned break before an unprojected mutation', () => {
        const container = document.createElement('div');
        const runtime = new InlineRuntime(container, new Map());
        runtime.render([{ insert: 'abcdef' }]);
        const breakBlot = runtime.scrollBlot.children.find(child => child.type === 'break')!;
        breakBlot.domNode.parentNode?.removeChild(breakBlot.domNode);

        runtime.applyDelta([{ retain: 6 }, { insert: '!' }]);

        expect(breakBlot.domNode.parentNode).toBe(container);
        expect(runtime.textLength).toBe(7);
        runtime.destroy();
    });

    it('does not enumerate every native line rect for a very long paragraph', () => {
        const host = document.createElement('div');
        const container = document.createElement('div');
        host.dataset['inlineRuntimeTestHost'] = 'true';
        host.style.width = '100px';
        container.style.cssText = [
            'width:100px',
            'font:16px/20px monospace',
            'white-space:pre-wrap',
            'word-break:break-all',
        ].join(';');
        host.appendChild(container);
        document.body.appendChild(host);
        const runtime = new InlineRuntime(container, new Map());
        runtime.render([{ insert: 'abcdefghij'.repeat(500) }]);
        const rectReads = vi.spyOn(runtime, 'modelRangeToClientRects');

        const points = measureInlinePaginationLineStarts(runtime, 4);

        expect(points.length).toBeLessThanOrEqual(4);
        expect(vi.mocked(rectReads).mock.calls.some(([start, end]) => start === 0 && end === runtime.textLength)).toBe(false);
        runtime.destroy();
    });

    it('keeps every line anchor for an ordinary multiline rich cell', () => {
        const host = document.createElement('div');
        const container = document.createElement('div');
        host.dataset['inlineRuntimeTestHost'] = 'true';
        container.style.cssText = [
            'width:240px',
            'font:24px/40px sans-serif',
            'white-space:pre-wrap',
        ].join(';');
        host.appendChild(container);
        document.body.appendChild(host);
        const runtime = new InlineRuntime(container, new Map());
        runtime.render([{ insert: Array.from({ length: 10 }, (_, index) => `第 ${index + 1} 行 ⭐`).join('\n') }]);

        const points = measureInlinePaginationLineStarts(runtime, 64);
        const secondLineInkTop = runtime
            .modelRangeToClientRects(points[0].offset, points[0].offset + 1)[0]
            .top - container.getBoundingClientRect().top;

        expect(points.length).toBe(9);
        expect(points[0].top).toBeLessThan(secondLineInkTop - 2);
        expect(points.every((point, index) => point.offset > (points[index - 1]?.offset ?? 0)
            && point.top > (points[index - 1]?.top ?? -1))).toBe(true);
        runtime.destroy();
    });

    it('keeps heading line-box anchors in visual coordinates under CSS zoom', () => {
        const host = document.createElement('div');
        const container = document.createElement('div');
        host.dataset['inlineRuntimeTestHost'] = 'true';
        host.style.zoom = '1.25';
        container.style.cssText = [
            'width:360px',
            'font:700 28px/42px sans-serif',
            'white-space:pre-wrap',
        ].join(';');
        host.appendChild(container);
        document.body.appendChild(host);
        const runtime = new InlineRuntime(container, new Map());
        runtime.render([{ insert: 'MVP workflow 标题\n第二行标题\n第三行标题' }]);

        const points = measureInlinePaginationLineStarts(runtime, 64);
        const containerRect = container.getBoundingClientRect();
        const nextInkRect = runtime.modelRangeToClientRects(points[0].offset, points[0].offset + 1)[0];
        const layoutLineHeight = Number.parseFloat(getComputedStyle(container).lineHeight);
        const visualScale = containerRect.height / container.offsetHeight;
        const expectedLineBoxTop = nextInkRect.top
            - Math.max(0, (layoutLineHeight * visualScale - nextInkRect.height) / 2)
            - containerRect.top;

        expect(visualScale).toBeCloseTo(1.25, 1);
        expect(points.length).toBe(2);
        expect(points[0].top).toBeCloseTo(expectedLineBoxTop, 1);
        expect(points[0].visualGuardHeight).toBeCloseTo(Math.max(layoutLineHeight * visualScale, nextInkRect.height)
            + 0.75, 1);
        runtime.destroy();
    });

    it('keeps a normal line-height guard in visual pixels without double-applying CSS zoom', () => {
        const host = document.createElement('div');
        const container = document.createElement('div');
        host.dataset['inlineRuntimeTestHost'] = 'true';
        host.style.zoom = '1.25';
        container.style.cssText = [
            'width:360px',
            'font:700 28px sans-serif',
            'line-height:normal',
            'white-space:pre-wrap',
        ].join(';');
        host.appendChild(container);
        document.body.appendChild(host);
        const runtime = new InlineRuntime(container, new Map());
        runtime.render([{ insert: 'normal first line\nnormal second line\nnormal third line' }]);

        const points = measureInlinePaginationLineStarts(runtime, 64);
        const containerRect = container.getBoundingClientRect();
        const visualScale = containerRect.height / container.offsetHeight;
        const nextInkRect = runtime.modelRangeToClientRects(points[0].offset, points[0].offset + 1)[0];

        expect(getComputedStyle(container).lineHeight).toBe('normal');
        expect(visualScale).toBeCloseTo(1.25, 1);
        expect(points.length).toBe(2);
        // InlineRangeMeasurer's normal fallback is already a Range BCR height.
        // Multiplying it by visualScale again would make this 1.25x too large.
        expect(points[0].visualGuardHeight).toBeCloseTo(nextInkRect.height + 0.75, 1);
        runtime.destroy();
    });

    it('does not reserve a guard when a visual line already starts at a Blot boundary', () => {
        const host = document.createElement('div');
        const container = document.createElement('div');
        host.dataset['inlineRuntimeTestHost'] = 'true';
        container.style.cssText = [
            'width:420px',
            'font:24px/40px sans-serif',
            'white-space:pre-wrap',
        ].join(';');
        host.appendChild(container);
        document.body.appendChild(host);
        const runtime = new InlineRuntime(container, new Map());
        const firstLine = '第一行\n';
        runtime.render([
            { insert: firstLine, attributes: { bold: true } },
            { insert: '第二行\n第三行' },
        ]);

        const points = measureInlinePaginationLineStarts(runtime, 64);

        expect(points.length).toBe(2);
        expect(points[0].offset).toBe(firstLine.length);
        expect(points[0].visualGuardHeight).toBe(0);
        expect(points[1].visualGuardHeight).toBeGreaterThan(0);
        runtime.destroy();
    });

    it('does not treat mixed-format and emoji ink tops as extra visual lines', () => {
        const host = document.createElement('div');
        const container = document.createElement('div');
        host.dataset['inlineRuntimeTestHost'] = 'true';
        container.style.cssText = [
            'width:420px',
            'font:24px/40px sans-serif',
            'white-space:pre-wrap',
        ].join(';');
        host.appendChild(container);
        document.body.appendChild(host);
        const runtime = new InlineRuntime(container, new Map());
        runtime.render([
            { insert: '普通文字 ' },
            { insert: '强调', attributes: { bold: true } },
            { insert: ' ⭐\n第二行 ' },
            { insert: '斜体', attributes: { italic: true } },
            { insert: ' ⭐\n第三行' },
        ]);

        const points = measureInlinePaginationLineStarts(runtime, 64);

        expect(points.length).toBe(2);
        expect(points.map(point => point.offset)).toEqual([
            '普通文字 强调 ⭐\n'.length,
            '普通文字 强调 ⭐\n第二行 斜体 ⭐\n'.length,
        ]);
        runtime.destroy();
    });

    for (const repeats of [5, 250]) {
        it(`keeps the first linked glyph at the line anchor with ${repeats} rich-text repeats`, () => {
            const { container, runtime } = createConnectedInlineRuntime(800);
            const prefix = 'W'.repeat(20);
            runtime.render([
                { insert: prefix },
                { insert: '产品文档', attributes: { 'a:link': 'https://example.com/docs' } },
                { insert: '后续中文'.repeat(repeats) },
            ]);
            const prefixWidth = runtime.modelRangeToDomRange(0, prefix.length)
                .getBoundingClientRect().width;
            container.style.width = `${prefixWidth + 0.05}px`;
            const glyphRect = (offset: number) => runtime
                .modelRangeToClientRects(offset, offset + 1)
                .find(rect => rect.width > 0.01)!;
            const previous = glyphRect(prefix.length - 1);
            const firstLinkedGlyph = glyphRect(prefix.length);
            expect(firstLinkedGlyph.top).toBeGreaterThan(previous.top + 1);

            const points = measureInlinePaginationLineStarts(runtime, 256);

            expect(points[0].offset).toBe(prefix.length);
            expect(applyInlinePaginationGaps(runtime, [{
                    offset: points[0].offset,
                    height: 120,
                    backdropOffset: 80,
                    backdropHeight: 20,
                }])).toBe(true);
            expect(glyphRect(prefix.length).left).toBeCloseTo(firstLinkedGlyph.left, 1);
            expect(glyphRect(prefix.length).top).toBeCloseTo(firstLinkedGlyph.top + 120, 1);
            expect(glyphRect(prefix.length - 1).top).toBeCloseTo(previous.top, 1);
            runtime.destroy();
        });
    }

    it('does not cut through the final visual line of a wrapping embed', () => {
        const { container, runtime } = createConnectedInlineRuntime(100, undefined, [
            ['mention', {
                    toView: () => {
                        const label = document.createElement('span');
                        label.textContent = 'Alice Chen Alice Chen';
                        return label;
                    },
                    toDelta: () => ({ insert: { mention: 'Alice Chen Alice Chen' } }),
                }],
        ]);
        runtime.render([
            { insert: { mention: 'Alice Chen Alice Chen' } },
            { insert: '后续中文'.repeat(250) },
        ]);
        const embedRects = Array.from((runtime.scrollBlot.leaves[0].domNode as HTMLElement).getClientRects())
            .filter(rect => rect.width > 0.01);
        const following = runtime.modelRangeToClientRects(1, 2)
            .find(rect => rect.width > 0.01)!;
        expect(embedRects[embedRects.length - 1].top).toBeGreaterThan(embedRects[0].top + 1);
        expect(following.top).toBeCloseTo(embedRects[embedRects.length - 1].top, 1);

        const points = measureInlinePaginationLineStarts(runtime, 256);

        expect(points.length).toBeGreaterThan(0);
        expect(points.some(point => point.offset === 1)).toBe(false);
        expect(container.querySelector('[data-bc-inline-pagination-gap]')).toBeNull();
        runtime.destroy();
    });

    it('measures pagination anchors only outside a legacy auto wrapped shape band', () => {
        const { container, runtime } = createConnectedInlineRuntime();
        const before = '环绕对象之前的普通段落文本。'.repeat(8);
        const after = '环绕对象之后继续形成足够多的视觉行用于分页。'.repeat(45);
        runtime.render([
            { insert: before },
            createInlineShapeDelta({ shapeType: 'ellipse', width: 180, height: 100 }, [{ insert: '环绕形状' }], { wrap: true, x: 0.35, gap: 12 }),
            { insert: after },
        ]);
        refreshInlineFloatLayout(runtime);

        const shell = container.querySelector<HTMLElement>('[data-bc-inline-object="shape"]')!;
        expect(shell).not.toBeNull();
        expect(shell.style.cssFloat).toBe('left');
        const band = relativeBand(container, shell);
        expect(band.bottom - band.top).toBeCloseTo(100, 1);

        const points = measureInlinePaginationLineStarts(runtime, 256);

        expect(points.length).toBeGreaterThan(2);
        expect(points.some(point => point.top <= band.top + 0.75)).toBe(true);
        expect(points.some(point => point.top >= band.bottom - 0.75)).toBe(true);
        expect(points.filter(point => point.top > band.top + 0.75
            && point.top < band.bottom - 0.75)).toEqual([]);
        expect(points.every((point, index) => point.offset > (points[index - 1]?.offset ?? 0)
            && point.top > (points[index - 1]?.top ?? -1))).toBe(true);
        runtime.destroy();
    });

    it('composes legacy auto wrapping with page-slice gaps without changing model offsets', () => {
        const releases: Mock[] = [];
        const beginSelectionProjection = vi.fn().mockName('beginSelectionProjection').mockImplementation(() => {
            const release = vi.fn().mockName('releaseSelectionProjection');
            releases.push(release);
            return release;
        });
        const { container, runtime } = createConnectedInlineRuntime(600, {
            beginSelectionProjection,
        });
        const before = '图片之前的文字用于建立稳定锚点。'.repeat(6);
        const after = '图片之后的长文本继续跨越多个页面视觉行。'.repeat(50);
        runtime.render([
            { insert: before },
            createInlineImageDelta(TEST_IMAGE_URL, 180, 100, {
                wrap: true,
                side: 'auto',
                x: 0.35,
                gap: 12,
            })!,
            { insert: after },
        ]);
        refreshInlineFloatLayout(runtime);
        beginSelectionProjection.mockClear();
        releases.length = 0;

        const shell = container.querySelector<HTMLElement>('.bc-inline-image-shell')!;
        expect(shell.style.cssFloat).toBe('left');
        const band = relativeBand(container, shell);
        const point = measureInlinePaginationLineStarts(runtime, 256).find(candidate => candidate.top >= band.bottom - 0.75)!;
        expect(point).toBeDefined();
        const originalLength = runtime.textLength;
        const originalOrder = runtimeModelOrder(runtime);
        const mappedOffset = Math.min(originalLength - 1, point.offset + 3);

        const gap = {
            offset: point.offset,
            height: 140,
            backdropOffset: 100,
            backdropHeight: 20,
        };
        expect(applyInlinePaginationGaps(runtime, [gap])).toBe(true);

        const marker = container.querySelector<HTMLElement>(`[${INLINE_PAGINATION_GAP_ATTRIBUTE}]`)!;
        const frame = container.querySelector<HTMLElement>('.bc-inline-image-frame');
        expect(marker).not.toBeNull();
        expect(marker.parentElement).toBe(container);
        expect(frame).not.toBeNull();
        expect(frame!.isConnected).toBe(true);
        expect(applyInlinePaginationGaps(runtime, [gap])).toBe(true);
        expect(container.querySelector(`[${INLINE_PAGINATION_GAP_ATTRIBUTE}]`)).toBe(marker);
        expect(runtime.textLength).toBe(originalLength);
        expect(runtimeModelOrder(runtime)).toBe(originalOrder);
        let domPoint = runtime.modelPointToDom(mappedOffset);
        expect(runtime.domPointToModel(domPoint.node, domPoint.offset))
            .toBe(mappedOffset);

        clearInlinePaginationGaps(runtime);

        expect(container.querySelector(`[${INLINE_PAGINATION_GAP_ATTRIBUTE}]`)).toBeNull();
        expect(container.querySelector('.bc-inline-image-frame')).not.toBeNull();
        expect(runtime.textLength).toBe(originalLength);
        expect(runtimeModelOrder(runtime)).toBe(originalOrder);
        domPoint = runtime.modelPointToDom(mappedOffset);
        expect(runtime.domPointToModel(domPoint.node, domPoint.offset))
            .toBe(mappedOffset);
        expect(beginSelectionProjection).toHaveBeenCalled();
        expect(releases.length).toBe(vi.mocked(beginSelectionProjection).mock.calls.length);
        expect(releases.every(release => vi.mocked(release).mock.calls.length === 1)).toBe(true);
        runtime.destroy();
    });

    it('ignores legacy shape-side metadata when paginating its wrap band', () => {
        const { container, runtime } = createConnectedInlineRuntime();
        const after = '单侧环绕形状后的长文本继续形成安全视觉行。'.repeat(55);
        const shape = createInlineShapeDelta({ shapeType: 'ellipse', width: 160, height: 80 }, [{ insert: '环绕形状' }], { wrap: true, x: 0.1, gap: 12 });
        shape.attributes = { ...shape.attributes, side: 'left' };
        runtime.render([
            shape,
            { insert: after },
        ]);
        refreshInlineFloatLayout(runtime);

        const shell = container.querySelector<HTMLElement>('[data-bc-inline-object="shape"]')!;
        expect(shell).not.toBeNull();
        expect(shell.style.cssFloat).toBe('left');
        const band = relativeBand(container, shell);
        const points = measureInlinePaginationLineStarts(runtime, 256);
        expect(points.length).toBeGreaterThan(0);
        expect(points.every(point => point.top >= band.bottom - 0.75)).toBe(true);
        const point = points[0];
        const originalLength = runtime.textLength;
        const originalOrder = runtimeModelOrder(runtime);

        expect(applyInlinePaginationGaps(runtime, [{
                offset: point.offset,
                height: 140,
                backdropOffset: 100,
                backdropHeight: 20,
            }])).toBe(true);

        const marker = container.querySelector<HTMLElement>(`[${INLINE_PAGINATION_GAP_ATTRIBUTE}]`)!;
        expect(marker).not.toBeNull();
        expect(marker.parentElement).toBe(container);
        expect(shell.isConnected).toBe(true);
        expect(shell.style.cssFloat).toBe('left');
        expect(container.querySelector('.bc-inline-shape-frame')).not.toBeNull();
        expect(runtime.textLength).toBe(originalLength);
        expect(runtimeModelOrder(runtime)).toBe(originalOrder);

        clearInlinePaginationGaps(runtime);
        expect(container.querySelector(`[${INLINE_PAGINATION_GAP_ATTRIBUTE}]`)).toBeNull();
        expect(shell.style.cssFloat).toBe('left');
        expect(runtime.textLength).toBe(originalLength);
        expect(runtimeModelOrder(runtime)).toBe(originalOrder);
        runtime.destroy();
    });

    it('maps legacy auto wrap data to static left and right CSS floats without fragment cloning', () => {
        const { container, runtime } = createConnectedInlineRuntime(600);
        runtime.render([
            createInlineImageDelta('https://cdn.example.com/left-auto.png', 160, 80, {
                wrap: true,
                side: 'auto',
                x: 0.35,
                gap: 12,
            })!,
            { insert: '左侧兜底环绕文本。'.repeat(6) },
            createInlineImageDelta('https://cdn.example.com/right-auto.png', 160, 80, {
                wrap: true,
                side: 'auto',
                x: 0.65,
                gap: 14,
            })!,
            { insert: '右侧兜底环绕文本。'.repeat(6) },
        ]);

        const shells = container.querySelectorAll<HTMLElement>('.bc-inline-image-shell');
        expect(shells.length).toBe(2);
        expect(shells[0].style.cssFloat).toBe('left');
        expect(shells[0].style.marginRight).toBe('12px');
        expect(shells[0].style.marginBottom).toBe('0px');
        expect(shells[1].style.cssFloat).toBe('right');
        expect(shells[1].style.marginLeft).toBe('14px');
        expect(shells[1].style.marginBottom).toBe('0px');

        runtime.destroy();
    });

    it('keeps heading Mention, link and formula geometry out of a wrapped image', () => {
        const mentionConverter: EmbedConverter = {
            toView: delta => {
                const span = document.createElement('span');
                span.dataset['richMention'] = 'true';
                span.style.display = 'inline-block';
                span.style.whiteSpace = 'nowrap';
                span.textContent = `@${String(delta.insert['mention'] ?? '')}`;
                return span;
            },
            toDelta: element => ({
                insert: { mention: (element.textContent ?? '').replace(/^@/, '') },
            }),
        };
        const latexConverter: EmbedConverter = {
            toView: delta => {
                const span = document.createElement('span');
                span.dataset['richLatex'] = 'true';
                span.style.display = 'inline-block';
                span.style.whiteSpace = 'nowrap';
                span.textContent = String(delta.insert['latex'] ?? '');
                return span;
            },
            toDelta: element => ({
                insert: { latex: element.textContent ?? '' },
            }),
        };
        const { container, runtime } = createConnectedInlineRuntime(682, undefined, [
            ['mention', mentionConverter],
            ['latex', latexConverter],
        ]);
        container.style.fontFamily = 'Arial';
        container.style.fontSize = '32px';
        container.style.fontWeight = '700';
        container.style.lineHeight = '48px';
        container.style.fontVariantNumeric = 'tabular-nums';
        container.style.whiteSpace = 'pre-wrap';

        const prefix = 'Blockcraft 2.0 Playground：';
        const bold = '用真实 block 组合';
        const beforeMention = ' 展示正式编辑器需要覆盖的内容结构，包括 ';
        const punctuation = '、';
        const linked = '产品文档';
        const beforeFormula = ' 和行内公式 ';
        const suffix = '。';
        const image = createInlineImageDelta(TEST_IMAGE_URL, 180, 108, {
            wrap: true,
            side: 'auto',
            x: 0.32,
            gap: 12,
        })!;
        runtime.render([
            { insert: prefix },
            image,
            { insert: bold, attributes: { 'a:bold': true } },
            { insert: beforeMention },
            {
                insert: { mention: 'Alice Chen' },
                attributes: { mentionId: 'user_alice', mentionType: 'user' },
            },
            { insert: punctuation },
            { insert: linked, attributes: { 'a:link': 'https://blockcraft.dev/docs' } },
            { insert: beforeFormula },
            { insert: { latex: 'E = mc²' } },
            { insert: suffix },
        ]);
        const shell = container.querySelector<HTMLElement>('.bc-inline-image-shell')!;
        const pendingFrame = container.querySelector<HTMLElement>('.bc-inline-image-frame')!;
        pendingFrame.style.display = 'block';
        refreshInlineFloatLayout(runtime);

        const expectedLength = prefix.length + 1 + bold.length + beforeMention.length + 1 +
            punctuation.length + linked.length + beforeFormula.length + 1 +
            suffix.length;
        const mentionOffset = prefix.length + 1 + bold.length + beforeMention.length;
        const formulaOffset = mentionOffset + 1 + punctuation.length + linked.length +
            beforeFormula.length;

        const expectRichLayout = () => {
            const mention = container.querySelector<HTMLElement>('[data-rich-mention]')!.closest<HTMLElement>('c-element')!;
            const link = container.querySelector<HTMLElement>('c-element[link="https://blockcraft.dev/docs"]')!;
            const formula = container.querySelector<HTMLElement>('[data-rich-latex]')!.closest<HTMLElement>('c-element')!;

            expect(shell.style.cssFloat).toBe('left');
            expect(mention.isConnected).toBe(true);
            expect(link.isConnected).toBe(true);
            expect(formula.isConnected).toBe(true);

            const shellRect = shell.getBoundingClientRect();
            const overlapsShell = (rect: DOMRect) => rect.left < shellRect.right - 0.75 &&
                rect.right > shellRect.left + 0.75 &&
                rect.top < shellRect.bottom - 0.75 &&
                rect.bottom > shellRect.top + 0.75;

            for (const richNode of [mention, link, formula]) {
                expect(overlapsShell(richNode.getBoundingClientRect())).toBe(false);
            }
        };
        const expectRichOffsets = () => {
            for (const offset of [
                mentionOffset,
                mentionOffset + 1,
                formulaOffset,
                formulaOffset + 1,
            ]) {
                const point = runtime.modelPointToDom(offset);
                expect(runtime.domPointToModel(point.node, point.offset)).toBe(offset);
            }
        };

        expect(runtime.textLength).toBe(expectedLength);
        expectRichLayout();
        expectRichOffsets();

        runtime.applyDelta([{ retain: expectedLength }, { insert: '增量' }]);
        refreshInlineFloatLayout(runtime);
        expect(runtime.textLength).toBe(expectedLength + 2);
        expectRichLayout();
        expectRichOffsets();

        runtime.destroy();
    });

    it('defers a dirty refresh while a layout freeze lease is held and flushes synchronously on release', () => {
        const container = document.createElement('div');
        Object.defineProperty(container, 'clientWidth', {
            configurable: true,
            value: 500,
        });
        const runtime = new InlineRuntime(container, new Map(withDefaultEmbedConverters()));
        runtime.render([
            createInlineImageDelta('https://cdn.example.com/freeze.png', 120, 60, {
                wrap: true,
                side: 'right',
                x: 0,
                gap: 12,
            })!,
        ]);
        const shell = container.querySelector<HTMLElement>('[data-bc-inline-float]')!;
        expect(shell.style.cssFloat).toBe('left');
        const release = runtime.acquireFloatLayoutFreeze();
        const projectionReady = vi.fn().mockName('projectionReady');
        whenInlinePaginationProjectionWritable(runtime, projectionReady);
        expect(isInlinePaginationProjectionWritable(runtime)).toBe(false);
        shell.dataset['bcInlineImageWrapSide'] = 'left';
        shell.dataset['bcInlineImageWrapX'] = '1';
        (runtime as any)._inlineFloatLayout.refresh();
        expect(shell.style.cssFloat).toBe('left');

        release();
        expect(isInlinePaginationProjectionWritable(runtime)).toBe(true);
        expect(projectionReady).toHaveBeenCalledTimes(1);
        expect(shell.style.cssFloat).toBe('right');
        runtime.destroy();
    });

    it('rewinds pagination line-start offsets before a mid-paragraph single-side float so the float never orphans onto the previous page', () => {
        const host = document.createElement('div');
        const container = document.createElement('div');
        host.dataset['blockcraftRoot'] = 'true';
        host.dataset['inlineRuntimeTestHost'] = 'true';
        host.style.width = '400px';
        container.className = 'edit-container';
        container.style.cssText = [
            'width:400px',
            'font:16px/24px monospace',
            'white-space:pre-wrap',
            'word-break:break-all',
        ].join(';');
        host.appendChild(container);
        document.body.appendChild(host);
        const runtime = new InlineRuntime(container, new Map(withDefaultEmbedConverters()));
        const lead = '甲'.repeat(60);
        const wrapped = '乙'.repeat(120);

        runtime.render([
            { insert: lead },
            createInlineImageDelta('https://cdn.example.com/right-float.png', 180, 96, { wrap: true, side: 'left', x: 1, gap: 12 })!,
            { insert: wrapped },
        ]);

        const shell = container.querySelector<HTMLElement>('.bc-inline-image-shell')!;
        const band = relativeBand(container, shell);
        const anchorOffset = lead.length;
        const points = measureInlinePaginationLineStarts(runtime, 128);

        expect(points.some(point => point.offset > anchorOffset && point.top < band.bottom - 0.75)).toBe(false);
        expect(points.some(point => point.offset <= anchorOffset && Math.abs(point.top - band.top) <= 24)).toBe(true);

        runtime.destroy();
    });
});
