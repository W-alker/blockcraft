import { ScrollBlot } from '../blot';
import { InlinePositionMapper } from '../position/inline-position-mapper';
import { InlinePaginationProjection, type InlinePaginationGap, } from './inline-pagination-projection';

describe('inline pagination layout width', () => {
    for (const presentation of [
        { name: 'plain', style: '', boxWidth: 0, scale: 1 },
        { name: 'content box with zoom', style: 'padding:2px 3px;border:1px solid;zoom:1.25', boxWidth: 8, scale: 1.25 },
        { name: 'border box with transform', style: 'box-sizing:border-box;padding:2px 3px;border:1px solid;transform:scale(0.8);transform-origin:top left', boxWidth: 8, scale: 0.8 },
    ]) {
        it(`preserves fractional ${presentation.name} width for inline pagination`, () => {
            const host = document.createElement('div');
            const container = document.createElement('div');
            container.style.cssText = [
                'width:800px',
                'font:17.13px/24px monospace',
                'white-space:break-spaces',
                'word-break:break-all',
                presentation.style,
            ].join(';');
            host.appendChild(container);
            document.body.appendChild(host);
            const scroll = new ScrollBlot(container, new Map());
            const text = 'W'.repeat(1000);
            scroll.build([{ insert: text }]);
            const mapper = new InlinePositionMapper();
            mapper.setScrollBlot(scroll);
            const rectAt = (offset: number): DOMRect => mapper
                .modelRangeToClientRects(container, offset, offset + 1)
                .filter(rect => rect.width > 0.01)
                .pop()!;
            const projection = new InlinePaginationProjection(scroll);

            try {
                // Put a full line just above an integer pixel boundary. Rounding its
                // width down would push the final glyph onto the following line.
                const lineWidth = Array.from({ length: 24 }, (_, index) => mapper.modelRangeToDomRange(container, 0, index + 8)
                    .getBoundingClientRect().width / presentation.scale).find(width => width % 1 > 0.05 && width % 1 < 0.35)!;
                expect(lineWidth).toBeDefined();
                const cssWidth = lineWidth + 0.05
                    + (presentation.style.includes('border-box') ? presentation.boxWidth : 0);
                container.style.setProperty('width', `${cssWidth}px`, 'important');
                const originalWidth = container.style.width;
                const naturalWidth = container.getBoundingClientRect().width;
                const firstTop = rectAt(0).top;
                const offset = Array.from({ length: 40 }, (_, index) => index + 1)
                    .find(index => rectAt(index).top > firstTop + 1)!;
                expect(offset).toBeDefined();
                const before = rectAt(offset - 1);
                const continuation = rectAt(offset);
                const gaps: InlinePaginationGap[] = [{
                        offset,
                        height: 120,
                        backdropOffset: 80,
                        backdropHeight: 20,
                    }];

                const applied = projection.apply(gaps);

                expect(applied).toBe(true);
                expect(container.getBoundingClientRect().width).toBeCloseTo(naturalWidth, 2);
                expect(rectAt(offset - 1).top).toBeCloseTo(before.top, 1);
                expect(rectAt(offset - 1).left).toBeCloseTo(before.left, 1);
                expect(rectAt(offset).left).toBeCloseTo(continuation.left, 1);
                expect(rectAt(offset).top).toBeGreaterThan(continuation.top + 100 * presentation.scale);
                expect(scroll.textLength).toBe(text.length);
                expect(scroll.leaves.map(leaf => leaf.domNode.textContent).join('')).toBe(text);

                projection.revoke();
                expect(container.style.width).toBe(originalWidth);
                expect(container.style.getPropertyPriority('width')).toBe('important');
                expect(container.getBoundingClientRect().width).toBeCloseTo(naturalWidth, 2);
                expect(rectAt(offset).top).toBeCloseTo(continuation.top, 1);
                expect(scroll.leaves.length).toBe(1);
            }
            finally {
                projection.revoke();
                host.remove();
            }
        });
    }
});

describe('inline pagination flow geometry', () => {
    for (const scenario of [
        { name: 'soft wrap', height: 120 },
        { name: 'short gap', height: 10 },
        { name: 'hard break', height: 120 },
        { name: 'paragraph start', height: 120 },
        { name: 'paragraph end', height: 120 },
        { name: 'justified wrap', height: 120 },
    ]) {
        it(`keeps canonical line geometry for ${scenario.name}`, () => {
            const container = document.createElement('div');
            container.style.cssText = 'width:180px;font:16px/24px monospace;white-space:break-spaces;word-break:break-all';
            if (scenario.name === 'justified wrap')
                container.style.textAlign = 'justify';
            if (scenario.name === 'paragraph start')
                container.style.textIndent = '32px';
            document.body.appendChild(container);
            const scroll = new ScrollBlot(container, new Map());
            const text = scenario.name === 'hard break' ? 'abcd\nefghijklmnopqrstuv' : 'alpha beta gamma delta epsilon zeta eta theta'.repeat(4);
            scroll.build([{ insert: text }]);
            const mapper = new InlinePositionMapper();
            mapper.setScrollBlot(scroll);
            const rectAt = (offset: number) => mapper.modelRangeToClientRects(container, offset, offset + 1)
                .filter(rect => rect.width > 0.01).pop()!;
            const firstTop = rectAt(0).top;
            const offset = scenario.name === 'paragraph start' ? 0
                : scenario.name === 'paragraph end' ? text.length
                    : scenario.name === 'hard break' ? 5
                        : Array.from({ length: text.length - 1 }, (_, index) => index + 1)
                            .find(index => rectAt(index).top > firstTop + 1)!;
            const previous = offset > 0 ? rectAt(offset - 1) : undefined;
            const next = offset < text.length ? rectAt(offset) : undefined;
            const height = container.getBoundingClientRect().height;
            const projection = new InlinePaginationProjection(scroll);
            try {
                expect(projection.apply([{ offset, height: scenario.height, backdropOffset: 0, backdropHeight: 0 }])).toBe(true);
                if (previous) {
                    expect(rectAt(offset - 1).top).toBeCloseTo(previous.top, 1);
                    expect(rectAt(offset - 1).right).toBeCloseTo(previous.right, 1);
                }
                if (next) {
                    expect(rectAt(offset).top).toBeCloseTo(next.top + scenario.height, 1);
                    expect(rectAt(offset).left).toBeCloseTo(next.left, 1);
                }
                expect(container.getBoundingClientRect().height).toBeCloseTo(height + scenario.height, 1);
            }
            finally {
                projection.revoke();
                container.remove();
            }
        });
    }

    it('resets continuation slice text-indent while keeping first-slice indent', () => {
        const container = document.createElement('div');
        container.style.cssText = 'width:180px;font:16px/24px monospace;white-space:break-spaces;word-break:break-all;text-indent:32px';
        document.body.appendChild(container);
        const scroll = new ScrollBlot(container, new Map());
        const text = 'alpha beta gamma delta epsilon zeta eta theta'.repeat(3);
        scroll.build([{ insert: text }]);
        const mapper = new InlinePositionMapper();
        mapper.setScrollBlot(scroll);
        const rectAt = (offset: number) => mapper.modelRangeToClientRects(container, offset, offset + 1)
            .filter(rect => rect.width > 0.01).pop()!;
        const firstTop = rectAt(0).top;
        const cut = Array.from({ length: text.length - 1 }, (_, index) => index + 1)
            .find(index => rectAt(index).top > firstTop + 1)!;
        const naturalFirstLeft = rectAt(0).left;
        const naturalSecondLineLeft = rectAt(cut).left;
        const projection = new InlinePaginationProjection(scroll);
        try {
            expect(projection.apply([{ offset: cut, height: 120, backdropOffset: 80, backdropHeight: 20 }])).toBe(true);
            expect(rectAt(0).left).toBeCloseTo(naturalFirstLeft, 1);
            expect(rectAt(cut).left).toBeCloseTo(naturalSecondLineLeft, 1);
        }
        finally {
            projection.revoke();
            container.remove();
        }
    });

    it('preserves hanging indent geometry across paginated first and continuation slices', () => {
        const container = document.createElement('div');
        container.style.cssText = 'width:180px;font:16px/24px monospace;white-space:break-spaces;word-break:break-all;padding-inline-start:32px;text-indent:-32px';
        document.body.appendChild(container);
        const scroll = new ScrollBlot(container, new Map());
        const text = 'alpha beta gamma delta epsilon zeta eta theta'.repeat(3);
        scroll.build([{ insert: text }]);
        const mapper = new InlinePositionMapper();
        mapper.setScrollBlot(scroll);
        const rectAt = (offset: number) => mapper.modelRangeToClientRects(container, offset, offset + 1)
            .filter(rect => rect.width > 0.01).pop()!;
        const firstTop = rectAt(0).top;
        const cut = Array.from({ length: text.length - 1 }, (_, index) => index + 1)
            .find(index => rectAt(index).top > firstTop + 1)!;
        const naturalFirstLeft = rectAt(0).left;
        const naturalHangingLeft = rectAt(cut).left;
        expect(naturalHangingLeft - naturalFirstLeft).toBeCloseTo(32, 1);
        const projection = new InlinePaginationProjection(scroll);
        try {
            expect(projection.apply([{ offset: cut, height: 120, backdropOffset: 80, backdropHeight: 20 }])).toBe(true);
            expect(rectAt(0).left).toBeCloseTo(naturalFirstLeft, 1);
            expect(rectAt(cut).left).toBeCloseTo(naturalHangingLeft, 1);
        }
        finally {
            projection.revoke();
            container.remove();
        }
    });

    it('justifies soft-wrapped cut lines without justifying earlier hard-break lines', () => {
        const container = document.createElement('div');
        container.style.cssText = 'width:220px;font:16px/24px monospace;white-space:break-spaces;word-break:break-all;text-align:justify';
        document.body.appendChild(container);
        const scroll = new ScrollBlot(container, new Map());
        const prefix = 'hi ok\n';
        const body = 'alpha beta gamma delta epsilon zeta eta theta iota kappa';
        scroll.build([{ insert: prefix + body }]);
        const mapper = new InlinePositionMapper();
        mapper.setScrollBlot(scroll);
        const rectAt = (offset: number) => mapper.modelRangeToClientRects(container, offset, offset + 1)
            .filter(rect => rect.width > 0.01).pop()!;
        const secondLineTop = rectAt(prefix.length).top;
        const cut = Array.from({ length: body.length - 1 }, (_, index) => prefix.length + index + 1)
            .find(index => rectAt(index).top > secondLineTop + 1)!;
        const hardBreakEndRight = rectAt(prefix.length - 2).right;
        const softWrapEndRight = rectAt(cut - 1).right;
        const projection = new InlinePaginationProjection(scroll);
        try {
            expect(projection.apply([{ offset: cut, height: 120, backdropOffset: 80, backdropHeight: 20 }])).toBe(true);
            expect(rectAt(prefix.length - 2).right).toBeCloseTo(hardBreakEndRight, 1);
            expect(rectAt(cut - 1).right).toBeCloseTo(softWrapEndRight, 1);
        }
        finally {
            projection.revoke();
            container.remove();
        }
    });

    it('suspends clip-path on root-dispatched IME and absorbs slice height growth in the adjacent gap', () => {
        const root = document.createElement('div');
        root.setAttribute('data-blockcraft-root', 'true');
        root.contentEditable = 'true';
        const container = document.createElement('div');
        const otherContainer = document.createElement('div');
        for (const el of [container, otherContainer]) {
            el.style.cssText = 'width:180px;font:16px/24px monospace;white-space:break-spaces;word-break:break-all';
            root.appendChild(el);
        }
        document.body.appendChild(root);
        const scroll = new ScrollBlot(container, new Map());
        const otherScroll = new ScrollBlot(otherContainer, new Map());
        const text = 'alpha beta gamma delta epsilon zeta eta theta';
        scroll.build([{ insert: text }]);
        otherScroll.build([{ insert: text }]);
        const mapper = new InlinePositionMapper();
        mapper.setScrollBlot(scroll);
        const rectAt = (offset: number) => mapper.modelRangeToClientRects(container, offset, offset + 1)
            .filter(rect => rect.width > 0.01).pop()!;
        const firstTop = rectAt(0).top;
        const cut = Array.from({ length: text.length - 1 }, (_, index) => index + 1)
            .find(index => rectAt(index).top > firstTop + 1)!;
        const projection = new InlinePaginationProjection(scroll);
        const otherProjection = new InlinePaginationProjection(otherScroll);
        try {
            expect(projection.apply([{ offset: cut, height: 120, backdropOffset: 80, backdropHeight: 20 }])).toBe(true);
            expect(otherProjection.apply([{ offset: cut, height: 120, backdropOffset: 80, backdropHeight: 20 }])).toBe(true);
            const slices = Array.from(container.querySelectorAll<HTMLElement>('[data-bc-inline-page-slice]'));
            const marker = container.querySelector<HTMLElement>('[data-bc-inline-pagination-gap]')!;
            expect(marker.style.cssFloat).toBe('');
            expect(slices.length).toBe(2);
            expect(container.style.clipPath).toContain('polygon(evenodd');
            expect(otherContainer.style.clipPath).toContain('polygon(evenodd');

            const firstLeaf = scroll.leaves[0];
            const initialSlice0Height = slices[0].getBoundingClientRect().height;
            const initialSlice1Top = slices[1].getBoundingClientRect().top;
            const caretRange = document.createRange();
            caretRange.setStart((firstLeaf as any).textNode, firstLeaf.length);
            caretRange.collapse(true);
            window.getSelection()!.removeAllRanges();
            window.getSelection()!.addRange(caretRange);

            // Real browsers dispatch composition events on the focused root editing host.
            root.dispatchEvent(new CompositionEvent('compositionstart', { bubbles: true }));
            expect(container.style.clipPath).toBe('');
            expect(otherContainer.style.clipPath).toContain('polygon(evenodd');

            const originalFirstText = (firstLeaf as any).textNode.data;
            (firstLeaf as any).textNode.data = originalFirstText + 'asdasdasdasdasdasdasdasdasdasd';
            root.dispatchEvent(new InputEvent('input', { bubbles: true, isComposing: true }));
            const grownDelta = slices[0].getBoundingClientRect().height - initialSlice0Height;
            expect(grownDelta).toBeGreaterThan(20);
            expect(Number.parseFloat(marker.style.height)).toBeCloseTo(120 - grownDelta, 1);
            expect(slices[1].getBoundingClientRect().top).toBeCloseTo(initialSlice1Top, 1);
            (firstLeaf as any).textNode.data = originalFirstText;
            root.dispatchEvent(new CompositionEvent('compositionend', { bubbles: true }));
            expect(Number.parseFloat(marker.style.height)).toBeCloseTo(120, 1);
            expect(container.style.clipPath).toContain('polygon(evenodd');

            projection.revoke();
            expect(container.style.clipPath).toBe('');
            expect(container.style.display).toBe('');
            expect(container.querySelectorAll('[data-bc-inline-page-slice]').length).toBe(0);
        }
        finally {
            window.getSelection()?.removeAllRanges();
            projection.revoke();
            otherProjection.revoke();
            root.remove();
        }
    });
});
