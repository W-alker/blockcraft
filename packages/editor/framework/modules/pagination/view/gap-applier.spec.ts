import { GapApplier } from './gap-applier';

describe('GapApplier', () => {
    it('applies desired gaps only to mounted roots and replays them after remount', () => {
        const root = document.createElement('div');
        const first = document.createElement('div');
        const second = document.createElement('div');
        root.append(first, second);
        let blocks = new Map<string, {
            hostElement: HTMLElement;
        }>([
            ['first', { hostElement: first }],
            ['second', { hostElement: second }],
        ]);
        const doc = {
            getBlockById: (id: string, onError?: () => void) => {
                const block = blocks.get(id);
                if (block)
                    return block;
                onError?.();
                throw new Error(`Block not found: ${id}`);
            },
        } as unknown as BlockCraft.Doc;
        const applier = new GapApplier(doc);

        applier.syncMounted(['first']);
        applier.apply(new Map([
            ['first', 40],
            ['second', 80],
        ]));

        expect(gapBefore(first)?.style.height).toBe('40px');
        expect(gapBefore(first)?.dataset['bcPageGapSpacer']).toBe('first');
        expect(gapBefore(second)).toBeNull();

        applier.syncMounted(['second']);
        expect(gapBefore(first)).toBeNull();
        expect(gapBefore(second)?.style.height).toBe('80px');

        const replacement = document.createElement('div');
        second.replaceWith(replacement);
        blocks = new Map([['second', { hostElement: replacement }]]);
        applier.syncMounted([]);
        applier.syncMounted(['second']);
        expect(gapBefore(second)).toBeNull();
        expect(gapBefore(replacement)?.style.height).toBe('80px');

        applier.destroy();
        expect(gapBefore(replacement)).toBeNull();
    });

    it('does not query an unmounted or deleted desired block', () => {
        const getBlockById = vi.fn().mockName('getBlockById').mockImplementation(() => {
            throw new Error('missing');
        });
        const applier = new GapApplier({ getBlockById } as unknown as BlockCraft.Doc);

        applier.syncMounted([]);
        expect(() => applier.apply(new Map([['offscreen', 40]]))).not.toThrow();
        expect(getBlockById).not.toHaveBeenCalled();
    });

    it('keeps the page gap separate from the previous block bottom margin', () => {
        const root = document.createElement('div');
        const previous = document.createElement('div');
        const pageFirst = document.createElement('div');
        previous.style.height = '10px';
        previous.style.marginBottom = '12px';
        pageFirst.style.height = '10px';
        root.append(previous, pageFirst);
        document.body.append(root);
        const applier = new GapApplier({
            getBlockById: () => ({ hostElement: pageFirst }),
        } as unknown as BlockCraft.Doc);

        try {
            applier.apply(new Map([['page-first', 40]]));

            expect(gapBefore(pageFirst)?.style.height).toBe('40px');
            expect(pageFirst.style.marginTop).toBe('');
            expect(pageFirst.getBoundingClientRect().top - previous.getBoundingClientRect().bottom)
                .toBeCloseTo(52, 0);
        }
        finally {
            applier.destroy();
            root.remove();
        }
    });

    it('remaps a page-first block gap across in-place root replacement until recompute', () => {
        const root = document.createElement('div');
        const first = document.createElement('div');
        const pageSecond = document.createElement('div');
        const pageSecondTodo = document.createElement('div');
        root.append(first, pageSecond);
        const blocks = new Map<string, {
            hostElement: HTMLElement;
        }>([
            ['p1', { hostElement: first }],
            ['p2', { hostElement: pageSecond }],
            ['p2-todo', { hostElement: pageSecondTodo }],
        ]);
        const doc = {
            getBlockById: (id: string, onError?: () => void) => {
                const block = blocks.get(id);
                if (block)
                    return block;
                onError?.();
                throw new Error(`Block not found: ${id}`);
            },
        } as unknown as BlockCraft.Doc;
        const applier = new GapApplier(doc);

        applier.syncMounted(['p1', 'p2']);
        applier.apply(new Map([['p2', 220]]));
        expect(gapBefore(pageSecond)?.style.height).toBe('220px');

        pageSecond.replaceWith(pageSecondTodo);
        applier.remapReplacedRoots(['p1', 'p2'], ['p1', 'p2-todo']);
        applier.syncMounted(['p1', 'p2-todo']);

        expect(gapBefore(pageSecondTodo)?.style.height).toBe('220px');
        expect(gapBefore(pageSecondTodo)?.dataset['bcPageGapSpacer']).toBe('p2-todo');

        applier.destroy();
    });
});

function gapBefore(host: HTMLElement): HTMLElement | null {
    const previous = host.previousElementSibling as HTMLElement | null;
    return previous?.dataset['bcPageGapSpacer'] ? previous : null;
}
