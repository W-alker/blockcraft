import { Subject } from 'rxjs';
import { BlockNodeType } from '../../block-std';
import { InlineRuntime } from '../../block-std/inline/runtime/inline-runtime';
import { SelectionManager } from './index';

describe('SelectionManager range geometry', () => {
    let root: HTMLElement;
    let onDestroy$: Subject<void>;
    let runtimes: InlineRuntime[];

    function setup(contents = ['first', 'middle', 'unselected']) {
        document.getSelection()?.removeAllRanges();
        root = document.createElement('div');
        root.contentEditable = 'true';
        document.body.appendChild(root);
        onDestroy$ = new Subject<void>();
        runtimes = [];
        const rootBlock = {
            id: 'root', nodeType: BlockNodeType.root, hostElement: root,
            childrenIds: contents.map((_, i) => `p${i}`), childrenLength: contents.length,
        };
        const blocks = contents.map((text, i) => {
            const hostElement = document.createElement('p');
            hostElement.dataset['blockId'] = `p${i}`;
            hostElement.dataset['nodeType'] = BlockNodeType.editable;
            hostElement.style.cssText = `margin: 0; font-size: ${i === 2 ? 40 : 16}px; line-height: 1.5`;
            if (i === 2) {
                // 代码块标题、列表控件等前置 UI 也不能作为未选中末段的几何。
                const label = document.createElement('span');
                label.textContent = 'prefix';
                hostElement.appendChild(label);
            }
            const containerElement = document.createElement('span');
            hostElement.appendChild(containerElement);
            root.appendChild(hostElement);
            const runtime = new InlineRuntime(containerElement, new Map());
            runtime.render(text ? [{ insert: text }] : []);
            runtimes.push(runtime);
            return {
                id: `p${i}`, flavour: 'paragraph', nodeType: BlockNodeType.editable,
                parentId: rootBlock.id, parentBlock: rootBlock, hostElement, containerElement,
                textLength: text.length, textContent: () => text, runtime,
            };
        });
        const doc = {
            root: rootBlock, onDestroy$, afterInit() { },
            event: { add() { }, bindHotkey() { }, status: { isComposing: false } },
            getBlockById: (id: string) => id === 'root' ? rootBlock : blocks.find(block => block.id === id),
            isEditable: (block: any) => block.nodeType === BlockNodeType.editable,
            compareBlockPosition: (a: string, b: string) => a < b ? Node.DOCUMENT_POSITION_FOLLOWING : Node.DOCUMENT_POSITION_PRECEDING,
            queryBlocksBetween: () => ['p1'],
            logger: { warn: vi.fn().mockName('warn') },
        };
        return { manager: new SelectionManager(doc as any), blocks };
    }

    afterEach(() => {
        onDestroy$?.next();
        runtimes?.forEach(runtime => runtime.destroy());
        document.getSelection()?.removeAllRanges();
        root?.remove();
    });

    for (const backward of [false, true]) {
        it(`excludes the trailing zero-length text fragment in ${backward ? 'backward' : 'forward'} range measurements`, () => {
            const { manager, blocks } = setup();
            const start = { blockId: 'p0', type: 'text' as const, offset: 0 };
            const end = { blockId: 'p2', type: 'text' as const, offset: 0 };
            const source = { anchor: backward ? end : start, head: backward ? start : end, commonParent: 'root' };
            manager.replay(source);
            const native = document.getSelection()!.getRangeAt(0);
            const nativeEnd = native.endContainer;
            const measure = vi.spyOn((manager as any)._surface, 'getRangeRects');

            const rects = manager.getSelectionRects()!;
            const measured = vi.mocked(measure).mock.lastCall![0] as Range;

            expect(measured.endContainer).toBe(root);
            expect(measured.endOffset).toBe(2);
            expect(Array.from(rects).every(rect => rect.top < blocks[2].hostElement.getBoundingClientRect().top)).toBe(true);
            expect(manager.value?.toJSON()).toEqual(source);
            expect(document.getSelection()!.getRangeAt(0).endContainer).toBe(nativeEnd);
            expect(nativeEnd).toBe(blocks[2].runtime.scrollBlot.leadingGapNode!.firstChild!);
        });
    }

    it('includes a real character selected in the trailing block', () => {
        const { manager, blocks } = setup();
        manager.replay({ anchor: { blockId: 'p0', type: 'text', offset: 0 }, head: { blockId: 'p2', type: 'text', offset: 1 }, commonParent: 'root' });
        const rects = manager.getSelectionRects()!;
        expect(Array.from(rects).some(rect => rect.width > 0 && rect.top >= blocks[2].hostElement.getBoundingClientRect().top)).toBe(true);
    });

    it('keeps the native leading-gap geometry for a collapsed paragraph-start caret', () => {
        const { manager, blocks } = setup();
        manager.setCursorAt(blocks[2] as any, 0);
        const measure = vi.spyOn((manager as any)._surface, 'getRangeRects');
        manager.getSelectionRects();
        const range = vi.mocked(measure).mock.lastCall![0] as Range;
        expect(range.collapsed).toBe(true);
        expect(range.endContainer).toBe(blocks[2].runtime.scrollBlot.leadingGapNode!.firstChild!);
    });

    it('preserves selected empty-line geometry instead of filtering zero-width rectangles', () => {
        const { manager, blocks } = setup(['', '', 'unselected']);
        manager.replay({ anchor: { blockId: 'p0', type: 'text', offset: 0 }, head: { blockId: 'p2', type: 'text', offset: 0 }, commonParent: 'root' });
        const rects = manager.getSelectionRects()!;
        const middle = blocks[1].hostElement.getBoundingClientRect();
        expect(Array.from(rects).some(rect => rect.height > 0 && rect.top >= middle.top && rect.top < middle.bottom)).toBe(true);
    });
});
