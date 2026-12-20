import type { Mock } from "vitest";
import { Subject } from 'rxjs';
import * as Y from 'yjs';
import { BlockNodeType, EditableBlockComponent } from '../../block-std';
import { createBlockGapSpace } from '../../utils';
import { nextTick } from '../../../global';
import { SelectionManager } from './index';
import { BlockSelection } from './blockSelection';
import { captureRelativeSelectionBookmark } from './relative-bookmark';

describe('SelectionManager DOM selection normalization', () => {
    function createManager(options?: {
        bindEvents?: boolean;
        remoteSyncLifecycle$?: Subject<any>;
    }) {
        document.getSelection()?.removeAllRanges();

        const rootHost = document.createElement('div');
        rootHost.setAttribute('data-block-id', 'root');
        rootHost.setAttribute('data-node-type', BlockNodeType.root);
        rootHost.setAttribute('contenteditable', 'true');

        const blockHost = document.createElement('div');
        blockHost.setAttribute('data-block-id', 'block-1');
        blockHost.setAttribute('data-node-type', BlockNodeType.block);
        rootHost.appendChild(blockHost);
        document.body.appendChild(rootHost);

        const rootBlock = {
            id: 'root',
            nodeType: BlockNodeType.root,
            hostElement: rootHost,
            childrenLength: 1,
            childrenIds: ['block-1'],
        };
        const block = {
            id: 'block-1',
            nodeType: BlockNodeType.block,
            hostElement: blockHost,
            parentId: 'root',
            parentBlock: rootBlock,
            textContent: () => 'void text',
        };

        let selectionChangeHandler: ((event: Event) => void) | null = null;
        const doc = {
            root: rootBlock,
            event: {
                add() { },
                bindHotkey() { },
                status: { isComposing: false },
                customListen(_target: EventTarget, type: string) {
                    return {
                        subscribe(fn: (event: Event) => void) {
                            if (type === 'selectionchange') {
                                selectionChangeHandler = fn;
                            }
                            return { unsubscribe() { } };
                        },
                    };
                },
            },
            afterInit(fn: (root: any) => void) {
                if (options?.bindEvents)
                    fn(rootBlock);
            },
            onDestroy$: new Subject<void>(),
            crud: options?.remoteSyncLifecycle$
                ? { remoteSyncLifecycle$: options.remoteSyncLifecycle$.asObservable() }
                : undefined,
            getBlockById: (id: string) => id === 'root' ? rootBlock : block,
            compareBlockPosition: () => 0,
            queryBlocksBetween: () => [],
            logger: { warn: vi.fn().mockName('warn') },
        };

        const manager = new SelectionManager(doc as any);
        return {
            manager,
            rootHost,
            blockHost,
            block,
            doc,
            dispatchSelectionChange: () => selectionChangeHandler?.(new Event('selectionchange')),
        };
    }

    function createAbsoluteContainerManager() {
        document.getSelection()?.removeAllRanges();

        const rootHost = document.createElement('div');
        rootHost.dataset['blockId'] = 'root';
        rootHost.dataset['nodeType'] = BlockNodeType.root;
        rootHost.contentEditable = 'true';

        const outsideHost = document.createElement('p');
        outsideHost.dataset['blockId'] = 'outside';
        outsideHost.dataset['nodeType'] = BlockNodeType.editable;
        const outsideContainer = document.createElement('span');
        const outsideText = document.createTextNode('outside');
        outsideContainer.appendChild(outsideText);
        outsideHost.appendChild(outsideContainer);

        const textBoxHost = document.createElement('div');
        textBoxHost.dataset['blockId'] = 'text-box';
        textBoxHost.dataset['nodeType'] = BlockNodeType.block;
        textBoxHost.contentEditable = 'false';
        const editingHost = document.createElement('div');
        editingHost.className = 'text-box-block__content';
        editingHost.contentEditable = 'true';
        const insideHost = document.createElement('p');
        insideHost.dataset['blockId'] = 'inside';
        insideHost.dataset['nodeType'] = BlockNodeType.editable;
        const insideContainer = document.createElement('span');
        const insideText = document.createTextNode('inside');
        insideContainer.appendChild(insideText);
        insideHost.appendChild(insideContainer);
        editingHost.appendChild(insideHost);
        textBoxHost.appendChild(editingHost);
        rootHost.append(outsideHost, textBoxHost);
        document.body.appendChild(rootHost);

        const onDestroy$ = new Subject<void>();
        const rootBlock = {
            id: 'root',
            flavour: 'root',
            nodeType: BlockNodeType.root,
            hostElement: rootHost,
            childrenIds: ['outside', 'text-box'],
            childrenLength: 2,
        } as any;
        const outsideBlock = {
            id: 'outside',
            flavour: 'paragraph',
            nodeType: BlockNodeType.editable,
            hostElement: outsideHost,
            containerElement: outsideContainer,
            parentId: rootBlock.id,
            parentBlock: rootBlock,
            textLength: outsideText.length,
        } as any;
        const textBoxBlock = {
            id: 'text-box',
            flavour: 'text-box',
            nodeType: BlockNodeType.block,
            hostElement: textBoxHost,
            parentId: rootBlock.id,
            parentBlock: rootBlock,
            childrenIds: ['inside'],
            childrenLength: 1,
        } as any;
        const insideBlock = {
            id: 'inside',
            flavour: 'paragraph',
            nodeType: BlockNodeType.editable,
            hostElement: insideHost,
            containerElement: insideContainer,
            parentId: textBoxBlock.id,
            parentBlock: textBoxBlock,
            textLength: insideText.length,
            runtime: {
                mapper: {
                    modelPointToDomPoint: (_container: HTMLElement, offset: number) => ({
                        node: insideText,
                        offset,
                    }),
                    domPointToModelPoint: (_container: HTMLElement, _node: Node, offset: number) => offset,
                },
            },
        } as any;
        outsideBlock.runtime = {
            mapper: {
                modelPointToDomPoint: (_container: HTMLElement, offset: number) => ({
                    node: outsideText,
                    offset,
                }),
                domPointToModelPoint: (_container: HTMLElement, _node: Node, offset: number) => offset,
            },
        };

        const blocks = new Map([
            [rootBlock.id, rootBlock],
            [outsideBlock.id, outsideBlock],
            [textBoxBlock.id, textBoxBlock],
            [insideBlock.id, insideBlock],
        ]);
        let selectionChangeHandler: ((event: Event) => void) | null = null;
        const doc = {
            root: rootBlock,
            rootId: rootBlock.id,
            event: {
                add() { },
                bindHotkey() { },
                status: { isComposing: false },
                customListen(_target: EventTarget, type: string) {
                    return {
                        subscribe(fn: (event: Event) => void) {
                            if (type === 'selectionchange')
                                selectionChangeHandler = fn;
                            return { unsubscribe() { } };
                        },
                    };
                },
            },
            afterInit(fn: (root: any) => void) {
                fn(rootBlock);
            },
            onDestroy$,
            getBlockById: (id: string) => blocks.get(id),
            isEditable: (block: any) => block?.nodeType === BlockNodeType.editable,
            schemas: {
                get: (flavour: string) => ({
                    metadata: {
                        selectionScope: flavour === 'root'
                            ? 'document'
                            : flavour === 'text-box'
                                ? 'container'
                                : undefined,
                    },
                }),
            },
            placement: {
                isInAbsoluteLayout: (block: any) => block?.id === textBoxBlock.id,
            },
            compareBlockPosition: () => 0,
            queryBlocksBetween: () => [],
            logger: { warn: vi.fn().mockName('warn') },
        } as any;
        for (const block of blocks.values())
            block.doc = doc;

        const manager = new SelectionManager(doc);
        doc.selection = manager;
        const setNativeCursor = (node: Text, offset: number) => {
            const range = document.createRange();
            range.setStart(node, offset);
            range.collapse(true);
            const selection = document.getSelection()!;
            selection.removeAllRanges();
            selection.addRange(range);
        };
        const dispatchSelectionChange = () => selectionChangeHandler?.(new Event('selectionchange'));
        const dispatchArrow = (key: string) => {
            const event = new KeyboardEvent('keydown', {
                key,
                bubbles: true,
                cancelable: true,
            });
            insideHost.dispatchEvent(event);
            return event;
        };
        const dispatchArrowKeyup = (key: string) => {
            const event = new KeyboardEvent('keyup', {
                key,
                bubbles: true,
                cancelable: true,
            });
            insideHost.dispatchEvent(event);
            return event;
        };

        return {
            manager,
            doc,
            rootHost,
            editingHost,
            insideHost,
            insideText,
            outsideText,
            insideBlock,
            setNativeCursor,
            dispatchSelectionChange,
            dispatchArrow,
            dispatchArrowKeyup,
        };
    }

    function makeEditableObject(block: any, blockHost: HTMLElement, content = 'object text') {
        const container = document.createElement('span');
        container.className = 'edit-container';
        const text = document.createTextNode(content);
        container.append(text);
        blockHost.append(container);
        blockHost.dataset['nodeType'] = BlockNodeType.editable;
        block.nodeType = BlockNodeType.editable;
        Object.setPrototypeOf(block, EditableBlockComponent.prototype);
        Object.defineProperties(block, {
            containerElement: { value: container },
            textLength: { value: text.length },
            runtime: { value: { mapper: {
                        domPointToModelPoint: (_container: Node, _node: Node, offset: number) => offset,
                        modelPointToDomPoint: (_container: Node, offset: number) => ({ node: text, offset }),
                    } } },
        });
        return text;
    }

    afterEach(() => {
        document.getSelection()?.removeAllRanges();
        document.querySelectorAll('[data-block-id="root"]').forEach(el => el.remove());
        document.querySelectorAll('[data-selection-test-outside]').forEach(el => el.remove());
    });

    it('compares native endpoints and direction without normalizing or changing selection', () => {
        const { manager, doc, insideBlock, insideText, setNativeCursor } = createAbsoluteContainerManager();
        Object.setPrototypeOf(insideBlock, EditableBlockComponent.prototype);
        manager.setSelection({ blockId: insideBlock.id, type: 'text', offset: 1, block: insideBlock }, { blockId: insideBlock.id, type: 'text', offset: 4, block: insideBlock });
        const canonical = manager.value;
        const normalize = vi.spyOn(manager as any, '_normalizeRange');
        const publish = vi.spyOn(manager.selectionChange$, 'next');
        const native = document.getSelection()!;
        expect(manager.isNativeSelectionSynchronized(native)).toBe(true);
        native.setBaseAndExtent(insideText, 4, insideText, 1);
        expect(manager.isNativeSelectionSynchronized(native)).toBe(false);
        manager.recalculate();
        expect(manager.value!.direction).toBe('backward');
        expect(manager.isNativeSelectionSynchronized(native)).toBe(true);
        setNativeCursor(insideText, 2);
        expect(manager.isNativeSelectionSynchronized(native)).toBe(false);
        expect(manager.value).not.toBe(canonical);
        expect(normalize).toHaveBeenCalledTimes(1);
        expect(publish).toHaveBeenCalledTimes(1);
        doc.onDestroy$.next();
    });

    it('does not notify when a different native endpoint normalizes to the same model', () => {
        const { manager, doc, insideBlock, insideText, setNativeCursor } = createAbsoluteContainerManager();
        Object.setPrototypeOf(insideBlock, EditableBlockComponent.prototype);
        manager.setCursorAt(insideBlock, 0);
        const canonical = manager.value;
        const publish = vi.spyOn(manager.selectionChange$, 'next');
        const next = vi.fn().mockName('next selection');
        manager.nextChangeObserve().subscribe(next);
        document.getSelection()!.collapse(insideText.parentNode!, 0);
        expect(manager.isNativeSelectionSynchronized(document.getSelection()!)).toBe(false);

        manager.recalculate();
        manager.recalculate();

        expect(manager.value).toBe(canonical);
        expect(publish).not.toHaveBeenCalled();
        expect(next).not.toHaveBeenCalled();
        setNativeCursor(insideText, 2);
        manager.recalculate();
        expect(publish).toHaveBeenCalledTimes(1);
        expect(next).toHaveBeenCalledTimes(1);
        doc.onDestroy$.next();
    });

    it('repairs an unchanged model projection without notifying and deduplicates blur', () => {
        const { manager, doc, insideBlock, insideText } = createAbsoluteContainerManager();
        manager.setCursorAt(insideBlock, 2);
        const canonical = manager.value!;
        const publish = vi.spyOn(manager.selectionChange$, 'next');
        document.getSelection()!.removeAllRanges();

        manager.replay(canonical.toJSON());

        expect(manager.value).toBe(canonical);
        expect(document.getSelection()!.focusNode).toBe(insideText);
        expect(document.getSelection()!.focusOffset).toBe(2);
        expect(publish).not.toHaveBeenCalled();
        manager.blur();
        manager.blur();
        expect(manager.value).toBeNull();
        expect(publish).toHaveBeenCalledTimes(1);
        expect(publish).toHaveBeenCalledWith(null);
        doc.onDestroy$.next();
    });

    it('keeps a nested editing host focused throughout text cursor projection and replay', () => {
        const { manager, doc, rootHost, editingHost, insideBlock, insideText } = createAbsoluteContainerManager();
        editingHost.focus();
        const focusOut = vi.fn().mockName('focusOut');
        editingHost.addEventListener('focusout', focusOut);
        const rootFocus = vi.spyOn(rootHost, 'focus');

        manager.setCursorAt(insideBlock, 2);
        const selection = manager.value!.toJSON();
        manager.replay(selection);

        expect(focusOut).not.toHaveBeenCalled();
        expect(rootFocus).not.toHaveBeenCalled();
        expect(document.activeElement).toBe(editingHost);
        expect(document.getSelection()!.focusNode).toBe(insideText);
        expect(document.getSelection()!.focusOffset).toBe(2);
        expect(manager.value!.toJSON()).toEqual(selection);
        doc.onDestroy$.next();
    });

    it('focuses the root when a text cursor explicitly leaves a nested editing host', () => {
        const { manager, doc, rootHost, insideBlock, outsideText } = createAbsoluteContainerManager();
        manager.setCursorAt(insideBlock, 2);

        manager.setCursorAt(doc.getBlockById('outside'), 3);

        expect(document.activeElement).toBe(rootHost);
        expect(document.getSelection()!.focusNode).toBe(outsideText);
        expect(manager.value!.start.blockId).toBe('outside');
        doc.onDestroy$.next();
    });

    it('recovers a nested text projection without focusing the root after native focus drops', () => {
        const { manager, doc, rootHost, editingHost, insideBlock, insideText } = createAbsoluteContainerManager();
        manager.setCursorAt(insideBlock, 2);
        const expected = manager.value!.toJSON();
        editingHost.blur();
        document.getSelection()!.removeAllRanges();
        const surface = (manager as any)._surface;
        const rootFocus = vi.spyOn(rootHost, 'focus');
        let retry!: FrameRequestCallback;
        vi.spyOn(surface, 'requestFrame').mockImplementation(((callback: FrameRequestCallback) => {
            retry = callback;
            return 1;
        }) as any);

        (manager as any)._retryDomRangeWhenReady(expected, (manager as any)._projectionVersion);
        retry(performance.now());

        expect(rootFocus).not.toHaveBeenCalled();
        expect(document.activeElement).toBe(editingHost);
        expect(document.getSelection()!.focusNode).toBe(insideText);
        expect(document.getSelection()!.focusOffset).toBe(2);
        expect(manager.value!.toJSON()).toEqual(expected);
        doc.onDestroy$.next();
    });

    it('constructs remote reconciliation without reading a partially assigned doc.selection', () => {
        const remoteSyncLifecycle$ = new Subject<any>();

        expect(() => createManager({ remoteSyncLifecycle$ })).not.toThrow();

        remoteSyncLifecycle$.complete();
    });

    it('keeps a collapsed native range on a non-editable block host as a block selection', () => {
        const { manager, blockHost } = createManager();
        const range = document.createRange();
        range.setStart(blockHost, 0);
        range.collapse(true);

        const domSelection = document.getSelection()!;
        domSelection.removeAllRanges();
        domSelection.addRange(range);

        const result = manager.recalculate();

        expect(result.value).not.toBeNull();
        expect(result.value!.start.type).toBe('selected');
        expect(result.value!.start.blockId).toBe('block-1');
        expect(result.value!.end.type).toBe('selected');
        expect(result.value!.end.blockId).toBe('block-1');
        expect(manager.value).toBe(result.value);
        expect(blockHost.classList.contains('selected')).toBe(true);
    });

    it('keeps a non-collapsed drag when its head lands on a paginated root gap', () => {
        const { manager, rootHost, blockHost, block } = createManager();
        const editContainer = document.createElement('span');
        editContainer.className = 'edit-container';
        const text = document.createTextNode('paragraph');
        editContainer.appendChild(text);
        blockHost.setAttribute('data-node-type', BlockNodeType.editable);
        blockHost.appendChild(editContainer);
        block.nodeType = BlockNodeType.editable;
        Object.setPrototypeOf(block, EditableBlockComponent.prototype);
        Object.defineProperties(block, {
            containerElement: { value: editContainer },
            textLength: { value: text.length },
            runtime: {
                value: {
                    mapper: {
                        domPointToModelPoint: (_container: Node, _node: Node, offset: number) => offset,
                    },
                },
            },
        });
        const pageGap = document.createElement('div');
        pageGap.dataset['bcPageGapSpacer'] = 'next-page-block';
        pageGap.contentEditable = 'false';
        rootHost.appendChild(pageGap);

        const range = document.createRange();
        range.setStart(text, 3);
        range.setEnd(rootHost, 1);
        const nativeSelection = document.getSelection()!;
        nativeSelection.removeAllRanges();
        nativeSelection.addRange(range);

        const result = manager.recalculate();

        expect(result.value).not.toBeNull();
        expect(result.value!.collapsed).toBe(false);
        expect(result.value!.start.type).toBe('text');
        expect((result.value!.start as any).offset).toBe(3);
        expect(result.value!.end.type).toBe('boundary');
        expect((result.value!.end as any).index).toBe(1);
        expect(nativeSelection.getRangeAt(0).collapsed).toBe(false);
    });

    it('rejects a native range that leaks outside the editor before normalization', () => {
        const { manager, rootHost, blockHost, doc } = createManager();
        const insideText = document.createTextNode('inside');
        blockHost.appendChild(insideText);
        const outside = document.createElement('div');
        outside.setAttribute('data-selection-test-outside', 'true');
        const outsideText = document.createTextNode('outside');
        outside.appendChild(outsideText);
        document.body.appendChild(outside);
        rootHost.focus();
        const range = document.createRange();
        range.setStart(insideText, 0);
        range.setEnd(outsideText, outsideText.length);
        const nativeSelection = document.getSelection()!;
        nativeSelection.removeAllRanges();
        nativeSelection.addRange(range);
        const normalizeRange = vi.spyOn(manager as any, '_normalizeRange');

        const result = manager.recalculate();

        expect(result.value).toBeNull();
        expect(manager.value).toBeNull();
        expect(normalizeRange).not.toHaveBeenCalled();
        expect(nativeSelection.rangeCount).toBe(0);
        expect(doc.logger.warn).not.toHaveBeenCalled();
    });

    it('does not clear a native selection wholly owned by an external editor', () => {
        const { manager, doc } = createManager();
        const outside = document.createElement('div');
        outside.setAttribute('data-selection-test-outside', 'true');
        outside.setAttribute('contenteditable', 'true');
        const outsideText = document.createTextNode('outside');
        outside.appendChild(outsideText);
        document.body.appendChild(outside);
        outside.focus();
        const range = document.createRange();
        range.selectNodeContents(outside);
        const nativeSelection = document.getSelection()!;
        nativeSelection.removeAllRanges();
        nativeSelection.addRange(range);

        const result = manager.recalculate();

        expect(result.value).toBeNull();
        expect(nativeSelection.rangeCount).toBe(1);
        expect(nativeSelection.getRangeAt(0).toString()).toBe('outside');
        expect(doc.logger.warn).not.toHaveBeenCalled();
    });

    it('updates the canonical selection immediately when setting a gap cursor', () => {
        const { manager, block, blockHost } = createManager();
        const leading = createBlockGapSpace('before');
        const trailing = createBlockGapSpace('after');
        const content = document.createElement('div');
        blockHost.append(leading, content, trailing);
        const rangeCountsOnSelectionChange: number[] = [];
        const sub = manager.selectionChange$.subscribe(() => {
            rangeCountsOnSelectionChange.push(document.getSelection()?.rangeCount ?? -1);
        });

        manager.setGapCursor(block as any, 'after');
        sub.unsubscribe();

        const value = manager.value;
        expect(value).not.toBeNull();
        expect(value!.collapsed).toBe(true);
        expect(value!.start.type).toBe('gap');
        expect(value!.end.type).toBe('gap');
        if (value!.start.type === 'gap' && value!.end.type === 'gap') {
            expect(value!.start.side).toBe('after');
            expect(value!.end.side).toBe('after');
        }

        const nativeSelection = document.getSelection()!;
        expect(nativeSelection.rangeCount).toBe(1);
        const range = nativeSelection.getRangeAt(0);
        expect(range.collapsed).toBe(true);
        expect(range.startContainer).toBe(trailing.firstChild!);
        expect(range.startOffset).toBe(0);
        expect(rangeCountsOnSelectionChange[1]).toBe(0);
    });

    it('degrades a disallowed absolute-object gap cursor to block selection', () => {
        const { manager, block, blockHost, doc } = createManager();
        blockHost.append(createBlockGapSpace('before'), document.createElement('div'), createBlockGapSpace('after'));
        (doc as any).placement = {
            allowsGapCursor: vi.fn().mockName('allowsGapCursor').mockReturnValue(false),
        };

        manager.setGapCursor(block as any, 'after');

        expect(manager.value?.start.type).toBe('selected');
        expect(manager.value?.end.type).toBe('selected');
        expect(manager.value?.start.blockId).toBe(block.id);
    });

    it('coerces a stale native gap on placement-layout to block selection', () => {
        const { manager, block, blockHost, doc } = createManager();
        const leading = createBlockGapSpace('before');
        blockHost.append(leading, document.createElement('div'), createBlockGapSpace('after'));
        (block as any).flavour = 'placement-layout';
        (doc as any).placement = {
            allowsGapCursor: vi.fn().mockName('allowsGapCursor').mockImplementation((blockOrId: string | {
                flavour?: string;
            }) => typeof blockOrId === 'string'
                ? blockOrId !== block.id
                : blockOrId.flavour !== 'placement-layout'),
        };
        const range = document.createRange();
        range.setStart(leading.firstChild!, 0);
        range.collapse(true);
        const nativeSelection = document.getSelection()!;
        nativeSelection.removeAllRanges();
        nativeSelection.addRange(range);

        const result = manager.recalculate();

        expect(result.value?.start.type).toBe('selected');
        expect(result.value?.end.type).toBe('selected');
        expect(result.value?.start.blockId).toBe(block.id);
        expect((doc as any).placement.allowsGapCursor)
            .toHaveBeenCalledWith(block.id);
    });

    it('preserves an absolute object selection when a spurious non-pointer selectionchange collapses into prose', () => {
        const { manager, rootHost, doc, dispatchSelectionChange } = createManager({ bindEvents: true });
        const proseHost = document.createElement('p');
        proseHost.setAttribute('data-block-id', 'p-1');
        proseHost.setAttribute('data-node-type', BlockNodeType.editable);
        const proseText = document.createTextNode('hello');
        proseHost.appendChild(proseText);

        const layoutHost = document.createElement('div');
        layoutHost.setAttribute('data-block-id', 'layout-1');
        layoutHost.setAttribute('data-node-type', BlockNodeType.block);
        layoutHost.setAttribute('contenteditable', 'false');
        const objHost = document.createElement('div');
        objHost.setAttribute('data-block-id', 'obj-1');
        objHost.setAttribute('data-node-type', BlockNodeType.void);
        layoutHost.appendChild(objHost);
        rootHost.replaceChildren(proseHost, layoutHost);

        const proseBlock = Object.setPrototypeOf({
            id: 'p-1',
            flavour: 'paragraph',
            nodeType: BlockNodeType.editable,
            hostElement: proseHost,
            containerElement: proseHost,
            parentId: 'root',
            parentBlock: doc.root,
            textLength: 5,
            runtime: {
                mapper: {
                    modelPointToDomPoint: (_container: HTMLElement, offset: number) => ({
                        node: proseText,
                        offset,
                    }),
                    domPointToModelPoint: (_container: HTMLElement, _node: Node, offset: number) => offset,
                },
            },
        }, EditableBlockComponent.prototype) as any;
        const layoutBlock = {
            id: 'layout-1',
            flavour: 'placement-layout',
            nodeType: BlockNodeType.block,
            hostElement: layoutHost,
            parentId: 'root',
            parentBlock: doc.root,
            childrenIds: ['obj-1'],
            childrenLength: 1,
        } as any;
        const objBlock = {
            id: 'obj-1',
            flavour: 'shape',
            nodeType: BlockNodeType.void,
            hostElement: objHost,
            parentId: 'layout-1',
            parentBlock: layoutBlock,
        } as any;
        doc.root.childrenIds = ['p-1', 'layout-1'];
        doc.root.childrenLength = 2;
        const blocks: Record<string, any> = {
            root: doc.root,
            'p-1': proseBlock,
            'layout-1': layoutBlock,
            'obj-1': objBlock,
        };
        doc.getBlockById = (id: string) => blocks[id];
        (doc as any).isEditable = (b: any) => b?.nodeType === BlockNodeType.editable;
        (doc as any).placement = {
            isAbsoluteObjectSelection: (sel: any) => sel?.start?.type === 'selected' && sel?.start?.blockId === 'obj-1',
            getAbsoluteObjectSelectionIds: (sel: any) => sel?.start?.type === 'selected' && sel?.start?.blockId === 'obj-1' ? ['obj-1'] : [],
            isObjectGroup: () => false,
        };

        try {
            manager.selectBlock(objBlock);
            rootHost.focus();

            // Simulate Blink hover recalculation collapsing native selection to prose text offset 0.
            const collapsed = document.createRange();
            collapsed.setStart(proseText, 0);
            collapsed.collapse(true);
            const nativeSel = document.getSelection()!;
            nativeSel.removeAllRanges();
            nativeSel.addRange(collapsed);

            dispatchSelectionChange();

            expect(manager.value?.start.type).toBe('selected');
            expect(manager.value?.start.blockId).toBe('obj-1');
            expect(manager.recalculate().value?.start.blockId).toBe('obj-1');

            // An explicit primary pointer gesture on prose must still release the guard and focus prose.
            proseHost.dispatchEvent(new MouseEvent('mousedown', { button: 0, bubbles: true }));
            const clicked = document.createRange();
            clicked.setStart(proseText, 2);
            clicked.collapse(true);
            nativeSel.removeAllRanges();
            nativeSel.addRange(clicked);
            dispatchSelectionChange();

            expect(manager.value?.start.type).toBe('text');
            expect(manager.value?.start.blockId).toBe('p-1');
        }
        finally {
            doc.onDestroy$.next();
            rootHost.remove();
        }
    });

    it('updates the canonical selection immediately when selecting a container block', () => {
        const { manager, block, blockHost } = createManager();
        const leading = createBlockGapSpace('before');
        const trailing = createBlockGapSpace('after');
        const content = document.createElement('div');
        blockHost.append(leading, content, trailing);

        manager.selectBlock(block as any);

        const value = manager.value;
        expect(value).not.toBeNull();
        expect(value!.isAllSelected).toBe(true);
        expect(value!.start.type).toBe('selected');
        expect(value!.start.blockId).toBe('block-1');
        expect(value!.end.type).toBe('selected');
        expect(value!.end.blockId).toBe('block-1');

        const nativeSelection = document.getSelection()!;
        expect(nativeSelection.rangeCount).toBe(1);
        const range = nativeSelection.getRangeAt(0);
        expect(range.startContainer).toBe(leading.firstChild!);
        expect(range.endContainer).toBe(trailing.firstChild!);
    });

    it('includes content after comment anchors and trailing text in a whole-block range without gaps', () => {
        const { manager, block, blockHost } = createManager();
        const handle = document.createElement('button');
        handle.contentEditable = 'false';
        const content = document.createElement('div');
        content.textContent = '完整正文';
        blockHost.append(handle, document.createComment('container'), content, document.createTextNode('尾部文本'));

        manager.selectBlock(block as any);

        const selection = document.getSelection()!;
        const range = selection.getRangeAt(0);
        expect(manager.value?.isAllSelected).toBe(true);
        expect(range.startContainer).toBe(blockHost);
        expect(range.startOffset).toBe(0);
        expect(range.endContainer).toBe(blockHost);
        expect(range.endOffset).toBe(4);
        expect(range.toString()).toBe('完整正文尾部文本');
        expect(selection.toString()).toContain('完整正文');
        expect(selection.toString()).toContain('尾部文本');
    });

    it('defers whole-block DOM range projection while block-gap mount is pending and projects gap anchors once ready', () => {
        const { manager, block, blockHost, doc } = createManager();
        const content = document.createElement('div');
        content.textContent = 'image';
        blockHost.appendChild(content);
        (block as any)._blockGapFrame = 1;
        const surface = (manager as any)._surface;
        const frames: FrameRequestCallback[] = [];
        vi.spyOn(surface, 'requestFrame').mockImplementation(((callback: FrameRequestCallback) => {
            frames.push(callback);
            return frames.length;
        }) as any);

        try {
            manager.selectBlock(block as any);

            expect(manager.value?.isAllSelected).toBe(true);
            expect(blockHost.classList.contains('selected')).toBe(true);
            expect(document.getSelection()!.rangeCount).toBe(0);
            expect(frames.length).toBe(1);

            // Simulate BaseBlockComponent._syncBlockGapSpaces() finishing on the next animation frame.
            const leading = createBlockGapSpace('before');
            const trailing = createBlockGapSpace('after');
            blockHost.prepend(leading);
            blockHost.appendChild(trailing);
            (block as any)._blockGapFrame = null;

            frames.shift()!(performance.now());

            const nativeSelection = document.getSelection()!;
            expect(nativeSelection.rangeCount).toBe(1);
            const range = nativeSelection.getRangeAt(0);
            expect(range.startContainer).toBe(leading.firstChild!);
            expect(range.startOffset).toBe(0);
            expect(range.endContainer).toBe(trailing.firstChild!);
            expect(range.endOffset).toBe(1);
        }
        finally {
            doc.onDestroy$.next();
            blockHost.parentElement?.remove();
        }
    });

    it('does not defer whole-block DOM range projection when placement disallows gap cursors', () => {
        const { manager, block, blockHost, doc } = createManager();
        blockHost.appendChild(document.createElement('div'));
        (block as any)._blockGapFrame = 1;
        (doc as any).placement = {
            allowsGapCursor: vi.fn().mockName('allowsGapCursor').mockReturnValue(false),
        };

        try {
            manager.selectBlock(block as any);

            const nativeSelection = document.getSelection()!;
            expect(nativeSelection.rangeCount).toBe(1);
            const range = nativeSelection.getRangeAt(0);
            expect(range.startContainer).toBe(blockHost);
            expect(range.startOffset).toBe(0);
            expect(range.endContainer).toBe(blockHost);
            expect(range.endOffset).toBe(1);
        }
        finally {
            doc.onDestroy$.next();
            blockHost.parentElement?.remove();
        }
    });

    it('materializes a virtual string target before selecting its block view', () => {
        const { manager, block, blockHost, doc } = createManager();
        const leading = createBlockGapSpace('before');
        const trailing = createBlockGapSpace('after');
        blockHost.append(leading, document.createElement('div'), trailing);
        let mounted = false;
        const ensureViewMounted = vi.fn().mockName('ensureViewMounted').mockImplementation(() => {
            mounted = true;
        });
        (doc as any).virtualization = { ensureViewMounted };
        (doc as any).getBlockById = vi.fn().mockName('getBlockById').mockImplementation((id: string) => {
            if (id === 'block-1' && !mounted)
                throw new Error('view is not mounted');
            return id === 'root' ? doc.root : block;
        });

        manager.selectBlock('block-1');

        expect(ensureViewMounted).toHaveBeenCalledTimes(1);

        expect(ensureViewMounted).toHaveBeenCalledWith(['block-1']);
        expect(manager.value?.start.blockId).toBe('block-1');
        expect(manager.value?.isAllSelected).toBe(true);
    });

    it('keeps a programmatic block selection when the native selectionchange is delayed', () => {
        const { manager, block, blockHost, dispatchSelectionChange } = createManager({ bindEvents: true });
        const leading = createBlockGapSpace('before');
        const trailing = createBlockGapSpace('after');
        const content = document.createElement('div');
        blockHost.append(leading, content, trailing);
        const recalculateSpy = vi.spyOn(manager, 'recalculate');

        manager.selectBlock(block as any);
        const value = manager.value;
        dispatchSelectionChange();

        expect(recalculateSpy).not.toHaveBeenCalled();
        expect(manager.value).toBe(value);
        expect(manager.value?.isAllSelected).toBe(true);
    });

    it('keeps an editable whole-block projection after suppression expires and on explicit readback', () => {
        const { manager, block, blockHost, doc, dispatchSelectionChange } = createManager({ bindEvents: true });
        makeEditableObject(block, blockHost);
        manager.selectBlock(block as any);
        const selected = manager.value;

        dispatchSelectionChange();

        expect(manager.value).toBe(selected);
        expect(manager.recalculate(false).value).toBe(selected);
        expect(manager.recalculate().value?.start.type).toBe('selected');
        expect(document.getSelection()!.getRangeAt(0).startContainer).toBe(blockHost);
        doc.onDestroy$.next();
    });

    for (const fullText of [false, true]) {
        it(`reads a new native ${fullText ? 'full-text range' : 'text caret'} after whole-block selection`, () => {
            const { manager, block, blockHost, doc } = createManager();
            const text = makeEditableObject(block, blockHost);
            manager.selectBlock(block as any);
            const range = document.createRange();
            range.setStart(text, fullText ? 0 : 2);
            range.setEnd(text, fullText ? text.length : 2);
            document.getSelection()!.removeAllRanges();
            document.getSelection()!.addRange(range);

            const value = manager.recalculate().value;

            expect(value?.start.type).toBe('text');
            expect(value?.end.type).toBe('text');
            expect((value?.start as any).offset).toBe(fullText ? 0 : 2);
            expect((value?.end as any).offset).toBe(fullText ? text.length : 2);
            doc.onDestroy$.next();
        });
    }

    it('lets a primary text gesture replace an identical whole-block host projection', () => {
        const { manager, block, blockHost, doc, dispatchSelectionChange } = createManager({ bindEvents: true });
        const text = makeEditableObject(block, blockHost);
        manager.selectBlock(block as any);

        text.parentElement!.dispatchEvent(new PointerEvent('pointerdown', {
            bubbles: true, button: 0, isPrimary: true,
        }));
        dispatchSelectionChange();

        expect(manager.value?.start.type).toBe('text');
        expect((manager.value?.start as any).offset).toBe(0);
        expect((manager.value?.end as any).offset).toBe(text.length);
        window.dispatchEvent(new PointerEvent('pointerup', { isPrimary: true }));
        doc.onDestroy$.next();
    });

    it('continues normalizing native endpoints for a cross-block whole selection', () => {
        const { manager, block, blockHost, rootHost, doc } = createManager();
        makeEditableObject(block, blockHost);
        const secondHost = document.createElement('div');
        secondHost.dataset['blockId'] = 'block-2';
        rootHost.append(secondHost);
        const second = {
            id: 'block-2', hostElement: secondHost, parentId: 'root', parentBlock: doc.root,
            textContent: () => 'object text',
        };
        const secondText = makeEditableObject(second, secondHost);
        doc.root.childrenIds.push(second.id);
        doc.root.childrenLength = 2;
        doc.getBlockById = (id: string) => id === 'root' ? doc.root : id === block.id ? block : second as any;
        manager.replay({
            anchor: { blockId: block.id, type: 'selected' },
            head: { blockId: second.id, type: 'selected' },
            commonParent: 'root',
        });

        const value = manager.recalculate().value;

        expect(value?.start.type).toBe('text');
        expect(value?.start.blockId).toBe(block.id);
        expect((value?.start as any).offset).toBe(0);
        expect(value?.end.type).toBe('text');
        expect(value?.end.blockId).toBe(second.id);
        expect((value?.end as any).offset).toBe(secondText.length);
        doc.onDestroy$.next();
    });

    it('lets a new primary mousedown end the previous programmatic suppression window', () => {
        const { manager, rootHost, block, blockHost, dispatchSelectionChange } = createManager({ bindEvents: true });
        const leading = createBlockGapSpace('before');
        const trailing = createBlockGapSpace('after');
        blockHost.append(leading, document.createElement('div'), trailing);
        const recalculateSpy = vi.spyOn(manager, 'recalculate');

        manager.selectBlock(block as any);
        rootHost.dispatchEvent(new MouseEvent('mousedown', {
            bubbles: true,
            cancelable: true,
            button: 0,
        }));
        dispatchSelectionChange();

        expect(recalculateSpy).toHaveBeenCalledTimes(1);
    });

    it('holds the pointer target inline layout while native selection may be dragging', () => {
        const { manager, rootHost, block } = createManager({ bindEvents: true });
        const release = vi.fn().mockName('releaseFloatLayoutFreeze');
        (block as any).runtime = {
            acquireFloatLayoutFreeze: vi.fn().mockName('acquireFloatLayoutFreeze').mockReturnValue(release),
        };

        rootHost.querySelector('[data-block-id="block-1"]')!.dispatchEvent(new PointerEvent('pointerdown', {
            bubbles: true,
            button: 0,
            isPrimary: true,
            pointerId: 7,
        }));
        expect((block as any).runtime.acquireFloatLayoutFreeze)
            .toHaveBeenCalledTimes(1);
        expect(release).not.toHaveBeenCalled();

        window.dispatchEvent(new PointerEvent('pointerup', {
            bubbles: true,
            isPrimary: true,
            pointerId: 7,
        }));

        expect(release).toHaveBeenCalledTimes(1);
        void manager;
    });

    for (const eventType of ['pointerdown', 'mousedown']) {
        it(`preserves object projection on ignored chrome ${eventType} but still yields to a text pointer`, () => {
            const { manager, rootHost, block, blockHost, dispatchSelectionChange, doc } = createManager({ bindEvents: true });
            const chrome = document.createElement('div');
            chrome.setAttribute('data-bc-selection-interaction-ignore', '');
            const handle = document.createElement('button');
            chrome.append(handle);
            blockHost.append(createBlockGapSpace('before'), chrome, createBlockGapSpace('after'));
            const recalculate = vi.spyOn(manager, 'recalculate');
            const down = () => eventType === 'pointerdown'
                ? new PointerEvent(eventType, { bubbles: true, button: 0, isPrimary: true })
                : new MouseEvent(eventType, { bubbles: true, button: 0 });

            manager.selectBlock(block as any);
            const selected = manager.value;
            handle.dispatchEvent(down());
            dispatchSelectionChange();
            expect(recalculate).not.toHaveBeenCalled();
            expect(manager.value).toBe(selected);
            expect(blockHost.classList.contains('selected')).toBe(true);

            // Ignored controls must also leave an outstanding projection intact.
            (manager as any)._projectedNativeSelection = null;
            (manager as any)._projectionFrame = 987654;
            handle.dispatchEvent(down());
            dispatchSelectionChange();
            expect((manager as any)._projectionFrame).toBe(987654);
            expect(recalculate).not.toHaveBeenCalled();

            rootHost.dispatchEvent(down());
            dispatchSelectionChange();
            expect((manager as any)._projectionFrame).toBeNull();
            expect(recalculate).toHaveBeenCalledTimes(1);
            doc.onDestroy$.next();
        });
    }

    it('toggles data-bc-pointer-selecting on rootHost during primary pointer gestures and self-heals on blur or buttons === 0', () => {
        const { manager, rootHost, doc } = createManager({ bindEvents: true });
        const ignored = document.createElement('button');
        ignored.setAttribute('data-bc-selection-interaction-ignore', '');
        rootHost.append(ignored);

        ignored.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, button: 0, isPrimary: true }));
        expect(rootHost.hasAttribute('data-bc-pointer-selecting')).toBe(false);
        expect((manager as any)._primaryPointerDown).toBe(false);

        rootHost.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, button: 0, isPrimary: true }));
        // Non-bubbling child element blur must NOT prematurely clear primary pointer state.
        ignored.dispatchEvent(new FocusEvent('blur', { bubbles: false }));
        expect(rootHost.hasAttribute('data-bc-pointer-selecting')).toBe(true);
        expect((manager as any)._primaryPointerDown).toBe(true);

        window.dispatchEvent(new PointerEvent('pointerup'));
        expect(rootHost.hasAttribute('data-bc-pointer-selecting')).toBe(false);
        expect((manager as any)._primaryPointerDown).toBe(false);

        rootHost.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, button: 0, isPrimary: true }));
        expect(rootHost.hasAttribute('data-bc-pointer-selecting')).toBe(true);
        window.dispatchEvent(new Event('blur'));
        expect(rootHost.hasAttribute('data-bc-pointer-selecting')).toBe(false);
        expect((manager as any)._primaryPointerDown).toBe(false);

        rootHost.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, button: 0, isPrimary: true }));
        window.dispatchEvent(new PointerEvent('pointermove', { pointerType: 'mouse', buttons: 1 }));
        window.dispatchEvent(new PointerEvent('pointermove', { pointerType: 'touch', buttons: 0 }));
        expect(rootHost.hasAttribute('data-bc-pointer-selecting')).toBe(true);
        window.dispatchEvent(new PointerEvent('pointermove', { pointerType: 'mouse', buttons: 0 }));
        expect(rootHost.hasAttribute('data-bc-pointer-selecting')).toBe(false);
        expect((manager as any)._primaryPointerDown).toBe(false);

        rootHost.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, button: 0, isPrimary: true }));
        expect(rootHost.hasAttribute('data-bc-pointer-selecting')).toBe(true);
        doc.onDestroy$.next();
        expect(rootHost.hasAttribute('data-bc-pointer-selecting')).toBe(false);
        expect((manager as any)._primaryPointerDown).toBe(false);
    });

    it('keeps a pending DOM projection authoritative until a new pointer intent cancels it', () => {
        const { manager, rootHost, block, blockHost, dispatchSelectionChange } = createManager({ bindEvents: true });
        const leading = createBlockGapSpace('before');
        const trailing = createBlockGapSpace('after');
        blockHost.append(leading, document.createElement('div'), trailing);
        const recalculateSpy = vi.spyOn(manager, 'recalculate');

        manager.selectBlock(block as any);
        (manager as any)._projectedNativeSelection = null;
        (manager as any)._projectionFrame = 987654;
        dispatchSelectionChange();

        expect(recalculateSpy).not.toHaveBeenCalled();

        rootHost.dispatchEvent(new MouseEvent('mousedown', {
            bubbles: true,
            cancelable: true,
            button: 0,
        }));
        dispatchSelectionChange();

        expect((manager as any)._projectionFrame).toBeNull();
        expect(recalculateSpy).toHaveBeenCalledTimes(1);
    });

    it('keeps explicit recalculate suppression across a primary mousedown', () => {
        const { manager, rootHost, block, blockHost, dispatchSelectionChange } = createManager({ bindEvents: true });
        const leading = createBlockGapSpace('before');
        const trailing = createBlockGapSpace('after');
        blockHost.append(leading, document.createElement('div'), trailing);
        const recalculateSpy = vi.spyOn(manager, 'recalculate');

        manager.selectBlock(block as any);
        manager.setSuppressRecalculate(true);
        rootHost.dispatchEvent(new MouseEvent('mousedown', {
            bubbles: true,
            cancelable: true,
            button: 0,
        }));
        dispatchSelectionChange();
        manager.setSuppressRecalculate(false);

        expect(recalculateSpy).not.toHaveBeenCalled();
    });

    it('suppresses native recalculation during an inline layout projection lease', () => {
        const { manager, dispatchSelectionChange } = createManager({ bindEvents: true });
        const recalculateSpy = vi.spyOn(manager, 'recalculate').mockReturnValue({ value: null });

        const release = manager.acquireInlineLayoutProjectionGuard();
        dispatchSelectionChange();
        release();
        release();
        dispatchSelectionChange();

        expect(recalculateSpy).toHaveBeenCalledTimes(1);
    });

    it('preserves an explicit suppression state changed inside the layout guard', () => {
        const { manager, dispatchSelectionChange } = createManager({ bindEvents: true });
        const recalculateSpy = vi.spyOn(manager, 'recalculate').mockReturnValue({ value: null });

        const release = manager.acquireInlineLayoutProjectionGuard();
        manager.setSuppressRecalculate(true);
        release();
        dispatchSelectionChange();
        manager.setSuppressRecalculate(false);
        dispatchSelectionChange();

        expect(recalculateSpy).toHaveBeenCalledTimes(1);
    });

    it('rechecks a selectionchange after the same event releases a stale composition gate', async () => {
        const { manager, doc, dispatchSelectionChange } = createManager({ bindEvents: true });
        const recalculateSpy = vi.spyOn(manager, 'recalculate').mockReturnValue({ value: null });

        doc.event.status.isComposing = true;
        dispatchSelectionChange();
        // CompositionControl can run later than SelectionManager for the same
        // native event, depending on afterInit listener registration order.
        doc.event.status.isComposing = false;
        await Promise.resolve();

        expect(recalculateSpy).toHaveBeenCalledTimes(1);
    });

    it('rechecks when a later selectionchange listener releases the composition gate in a microtask', async () => {
        const { manager, doc, dispatchSelectionChange } = createManager({ bindEvents: true });
        const recalculateSpy = vi.spyOn(manager, 'recalculate').mockReturnValue({ value: null });

        doc.event.status.isComposing = true;
        dispatchSelectionChange();
        queueMicrotask(() => {
            doc.event.status.isComposing = false;
        });
        await new Promise(resolve => setTimeout(resolve, 20));

        expect(recalculateSpy).toHaveBeenCalledTimes(1);
    });

    it('stops bounded composition rechecks while a real composition remains active', async () => {
        const { manager, doc, dispatchSelectionChange } = createManager({ bindEvents: true });
        const recalculateSpy = vi.spyOn(manager, 'recalculate').mockReturnValue({ value: null });

        doc.event.status.isComposing = true;
        dispatchSelectionChange();
        await new Promise(resolve => setTimeout(resolve, 20));

        expect(recalculateSpy).not.toHaveBeenCalled();
        expect((manager as any)._compositionSelectionRecheckTimer).toBeNull();
    });

    it('rechecks immediately after a stale composition recovers when native selection moved away from projection', async () => {
        const { manager, block, blockHost, doc, dispatchSelectionChange } = createManager({ bindEvents: true });
        const text = makeEditableObject(block, blockHost);
        manager.setCursorAt(block as any, 2);
        const recalculateSpy = vi.spyOn(manager, 'recalculate');

        // Echo matching the projected caret stays ignored even after stale composition recovery.
        doc.event.status.isComposing = true;
        dispatchSelectionChange();
        doc.event.status.isComposing = false;
        await Promise.resolve();
        expect(recalculateSpy).not.toHaveBeenCalled();

        // Moving the native caret away from the projected offset syncs immediately without any timer wait.
        const moved = document.createRange();
        moved.setStart(text, 1);
        moved.collapse(true);
        const native = document.getSelection()!;
        native.removeAllRanges();
        native.addRange(moved);

        doc.event.status.isComposing = true;
        dispatchSelectionChange();
        doc.event.status.isComposing = false;
        await Promise.resolve();

        expect(recalculateSpy).toHaveBeenCalledTimes(1);
        expect(manager.value?.start.type === 'text' ? manager.value.start.offset : null).toBe(1);
        doc.onDestroy$.next();
    });

    it('syncs a native caret move immediately after programmatic setCursorAt while still suppressing its echo', () => {
        const { manager, block, blockHost, doc, dispatchSelectionChange } = createManager({ bindEvents: true });
        const text = makeEditableObject(block, blockHost, '（）');

        manager.setCursorAt(block as any, 2);
        const recalculateSpy = vi.spyOn(manager, 'recalculate');

        // Echo selectionchange matching the projected caret is skipped in O(1).
        dispatchSelectionChange();
        expect(recalculateSpy).not.toHaveBeenCalled();
        expect(manager.value?.start.type === 'text' ? manager.value.start.offset : null).toBe(2);

        // IME auto-pair moves the native caret left into the middle of the brackets immediately (<80ms).
        const middle = document.createRange();
        middle.setStart(text, 1);
        middle.collapse(true);
        const native = document.getSelection()!;
        native.removeAllRanges();
        native.addRange(middle);
        dispatchSelectionChange();

        expect(recalculateSpy).toHaveBeenCalledTimes(1);
        expect(manager.value?.start.type === 'text' ? manager.value.start.offset : null).toBe(1);
        doc.onDestroy$.next();
    });

    it('flushes a pending native text caret move via syncPendingNativeSelection before selectionchange fires', () => {
        const { manager, block, blockHost, doc } = createManager({ bindEvents: true });
        const text = makeEditableObject(block, blockHost, '（）');

        manager.setCursorAt(block as any, 2);
        const recalculateSpy = vi.spyOn(manager, 'recalculate');

        // Unchanged native caret hits the O(1) snapshot fast path.
        expect(manager.syncPendingNativeSelection()?.start).toEqual(expect.objectContaining({ type: 'text', offset: 2 }));
        expect(recalculateSpy).not.toHaveBeenCalled();

        // IME moves native caret to offset 1 before async selectionchange runs.
        const middle = document.createRange();
        middle.setStart(text, 1);
        middle.collapse(true);
        const native = document.getSelection()!;
        native.removeAllRanges();
        native.addRange(middle);

        const synced = manager.syncPendingNativeSelection({ isComposing: true });
        expect(recalculateSpy).toHaveBeenCalledTimes(1);
        expect(synced?.start).toEqual(expect.objectContaining({ type: 'text', offset: 1 }));
        expect(manager.value?.start).toEqual(expect.objectContaining({ type: 'text', offset: 1 }));
        doc.onDestroy$.next();
    });

    it('ignores synchronous re-entrant selectionchange fired by focus() during programmatic commit', () => {
        const { manager, block, blockHost, rootHost, doc, dispatchSelectionChange } = createManager({ bindEvents: true });
        const text = makeEditableObject(block, blockHost, '（）');
        const recalculateSpy = vi.spyOn(manager, 'recalculate');
        const originalFocus = rootHost.focus.bind(rootHost);
        vi.spyOn(rootHost, 'focus').mockImplementation((options?: FocusOptions) => {
            originalFocus(options);
            // Simulate WebKit synchronously firing selectionchange during focus() before addRange().
            const stale = document.createRange();
            stale.setStart(text, 0);
            stale.collapse(true);
            const native = document.getSelection()!;
            native.removeAllRanges();
            native.addRange(stale);
            dispatchSelectionChange();
        });

        manager.setCursorAt(block as any, 2);

        expect(recalculateSpy).not.toHaveBeenCalled();
        expect(manager.value?.start).toEqual(expect.objectContaining({ type: 'text', offset: 2 }));
        expect(document.getSelection()!.anchorOffset).toBe(2);
        doc.onDestroy$.next();
    });

    it('repairs a plain-arrow native caret that escapes an absolute container', () => {
        const h = createAbsoluteContainerManager();
        h.manager.setCursorAt(h.insideBlock, 3);
        const recalculate = vi.spyOn(h.manager, 'recalculate');

        const keydown = h.dispatchArrow('ArrowUp');
        h.setNativeCursor(h.outsideText, 2);
        h.rootHost.focus();
        h.dispatchSelectionChange();

        expect(keydown.defaultPrevented).toBe(false);
        expect(recalculate).not.toHaveBeenCalled();
        expect(h.manager.value?.start.type).toBe('text');
        expect(h.manager.value?.start.blockId).toBe(h.insideBlock.id);
        expect(h.manager.value?.start.type === 'text'
            ? h.manager.value.start.offset
            : null).toBe(3);
        expect(h.insideHost.contains(document.getSelection()?.anchorNode ?? null)).toBe(true);
        expect(document.activeElement).toBe(h.editingHost);
        expect((h.manager as any)._navigationFence).toBeNull();
    });

    it('keeps a group object selected when the browser revives an old prose caret', () => {
        const h = createAbsoluteContainerManager();
        h.doc.placement.isObjectGroup = (id: string) => id === 'text-box';
        h.doc.placement.getAbsoluteObjectSelectionIds = () => null;
        h.manager.selectBlock('text-box');
        const selected = h.manager.value;
        expect(document.getSelection()!.rangeCount).toBe(0);

        h.setNativeCursor(h.outsideText, 2);
        h.dispatchSelectionChange();

        expect(h.manager.value).toBe(selected);
        expect(document.getSelection()!.rangeCount).toBe(0);
        expect(h.manager.recalculate().value).toBe(selected);
        h.doc.onDestroy$.next();
    });

    it('hands a group object selection back to a new member text pointer gesture', () => {
        const h = createAbsoluteContainerManager();
        Object.setPrototypeOf(h.insideBlock, EditableBlockComponent.prototype);
        h.doc.placement.isObjectGroup = (id: string) => id === 'text-box';
        h.doc.placement.getAbsoluteObjectSelectionIds = () => null;
        h.manager.selectBlock('text-box');

        h.insideHost.dispatchEvent(new PointerEvent('pointerdown', {
            button: 0, isPrimary: true, bubbles: true, cancelable: true,
        }));
        h.setNativeCursor(h.insideText, 2);
        h.dispatchSelectionChange();
        window.dispatchEvent(new PointerEvent('pointerup', { isPrimary: true }));

        expect(h.manager.value?.anchor.type).toBe('text');
        expect(h.manager.value?.anchor.blockId).toBe('inside');
        expect(document.getSelection()!.anchorNode).toBe(h.insideText);
        expect(document.getSelection()!.anchorOffset).toBe(2);
        h.doc.onDestroy$.next();
    });

    it('accepts a plain-arrow caret move that stays in the absolute container', () => {
        const h = createAbsoluteContainerManager();
        h.manager.setCursorAt(h.insideBlock, 3);
        const recalculate = vi.spyOn(h.manager, 'recalculate').mockReturnValue({
            value: h.manager.value,
        });

        h.dispatchArrow('ArrowUp');
        h.setNativeCursor(h.insideText, 1);
        h.dispatchSelectionChange();

        expect(recalculate).toHaveBeenCalledTimes(1);
        expect(document.getSelection()?.anchorOffset).toBe(1);
        expect((h.manager as any)._navigationFence).toBeNull();
    });

    it('repairs an escaped caret synchronously on keyup before selectionchange', () => {
        const h = createAbsoluteContainerManager();
        h.manager.setCursorAt(h.insideBlock, 3);

        h.dispatchArrow('ArrowUp');
        h.setNativeCursor(h.outsideText, 2);
        h.dispatchArrowKeyup('ArrowUp');

        expect(h.manager.value?.start.blockId).toBe(h.insideBlock.id);
        expect(h.insideHost.contains(document.getSelection()?.anchorNode ?? null)).toBe(true);
        expect((h.manager as any)._navigationFence).toBeNull();
    });

    it('repairs a pending escape before arming a repeated arrow intent', () => {
        const h = createAbsoluteContainerManager();
        h.manager.setCursorAt(h.insideBlock, 3);

        h.dispatchArrow('ArrowUp');
        h.setNativeCursor(h.outsideText, 2);
        h.dispatchArrow('ArrowUp');

        expect(h.manager.value?.start.blockId).toBe(h.insideBlock.id);
        expect(h.insideHost.contains(document.getSelection()?.anchorNode ?? null)).toBe(true);
        expect((h.manager as any)._navigationFence).not.toBeNull();
    });

    it('falls back to canonical projection when the captured source range rebases', () => {
        const h = createAbsoluteContainerManager();
        h.manager.setCursorAt(h.insideBlock, 3);
        h.dispatchArrow('ArrowUp');
        const fence = (h.manager as any)._navigationFence;
        const rebased = document.createRange();
        rebased.setStart(h.editingHost, 0);
        rebased.collapse(true);
        fence.sourceRange = rebased;
        const project = vi.spyOn(h.manager as any, '_applyDomRangeForSelection');

        h.setNativeCursor(h.outsideText, 2);
        h.dispatchSelectionChange();

        expect(project).toHaveBeenCalled();
        expect(h.manager.value?.start.blockId).toBe(h.insideBlock.id);
        expect(h.insideHost.contains(document.getSelection()?.anchorNode ?? null)).toBe(true);
    });

    it('repairs a composing caret escape without consuming the candidate arrow', () => {
        const h = createAbsoluteContainerManager();
        h.manager.setCursorAt(h.insideBlock, 4);
        h.doc.event.status.isComposing = true;
        const recalculate = vi.spyOn(h.manager, 'recalculate');

        const keydown = h.dispatchArrow('ArrowUp');
        h.setNativeCursor(h.outsideText, 2);
        h.dispatchSelectionChange();

        expect(keydown.defaultPrevented).toBe(false);
        expect(recalculate).not.toHaveBeenCalled();
        expect(h.manager.value?.start.blockId).toBe(h.insideBlock.id);
        expect(document.getSelection()?.anchorOffset).toBe(4);
        expect(h.insideHost.contains(document.getSelection()?.anchorNode ?? null)).toBe(true);
    });

    it('does not fence the same container while it participates in normal flow', () => {
        const h = createAbsoluteContainerManager();
        h.doc.placement.isInAbsoluteLayout = () => false;
        h.manager.setCursorAt(h.insideBlock, 3);

        h.dispatchArrow('ArrowUp');

        expect((h.manager as any)._navigationFence).toBeNull();
    });

    it('selects editable children through the canonical model immediately', () => {
        const rootHost = document.createElement('div');
        rootHost.setAttribute('data-block-id', 'root');
        rootHost.setAttribute('contenteditable', 'true');
        const paragraphHost = document.createElement('p');
        paragraphHost.setAttribute('data-block-id', 'p1');
        const container = document.createElement('span');
        const text = document.createTextNode('hello');
        container.appendChild(text);
        paragraphHost.appendChild(container);
        rootHost.appendChild(paragraphHost);
        document.body.appendChild(rootHost);

        const rootBlock = { id: 'root', nodeType: BlockNodeType.root, hostElement: rootHost, childrenLength: 1 } as any;
        const paragraph = {
            id: 'p1',
            nodeType: BlockNodeType.editable,
            hostElement: paragraphHost,
            containerElement: container,
            parentId: 'root',
            parentBlock: rootBlock,
            textLength: 5,
            textContent: () => 'hello',
            runtime: {
                mapper: {
                    modelPointToDomPoint: (_container: HTMLElement, offset: number) => ({ node: text, offset }),
                },
            },
        } as any;
        const doc = {
            root: rootBlock,
            event: { add() { }, bindHotkey() { } },
            afterInit() { },
            onDestroy$: new Subject<void>(),
            isEditable: (block: any) => block?.nodeType === BlockNodeType.editable,
            getBlockById: (id: string) => id === 'root' ? rootBlock : paragraph,
            compareBlockPosition: () => 0,
            queryBlocksBetween: () => [],
            logger: { warn: vi.fn().mockName('warn') },
        };
        const manager = new SelectionManager(doc as any);

        manager.selectAllChildren(paragraph);

        const value = manager.value;
        expect(value?.start.type).toBe('text');
        expect(value?.end.type).toBe('text');
        if (value?.start.type === 'text' && value.end.type === 'text') {
            expect(value.start.offset).toBe(0);
            expect(value.end.offset).toBe(5);
        }
        const range = document.getSelection()!.getRangeAt(0);
        expect(range.startContainer).toBe(text);
        expect(range.startOffset).toBe(0);
        expect(range.endContainer).toBe(text);
        expect(range.endOffset).toBe(5);
    });

    it('clears selected block classes when selection is cleared', () => {
        const { manager, block, blockHost, doc } = createManager();
        const blockSelection = new BlockSelection({ blockId: block.id, type: 'selected', block } as any, { blockId: block.id, type: 'selected', block } as any, 'root', id => id === 'root' ? doc.root as any : block as any, () => 0);

        (manager as any)._applyState(blockSelection);
        expect(blockHost.classList.contains('selected')).toBe(true);

        manager.replay(null);

        expect(blockHost.classList.contains('selected')).toBe(false);
    });

    it('measures a gap cursor from the filler span instead of the zero-width text range', () => {
        const { manager, block, blockHost } = createManager();
        const leading = createBlockGapSpace('before');
        const trailing = createBlockGapSpace('after');
        const content = document.createElement('div');
        const expectedRect = new DOMRect(10, 20, 1, 24);
        blockHost.append(leading, content, trailing);
        vi.spyOn(trailing, 'getBoundingClientRect').mockReturnValue(expectedRect);

        manager.setGapCursor(block as any, 'after');

        expect(manager.getSelectionRect()).toBe(expectedRect);
    });

    it('delegates virtualized history placement to block navigation', async () => {
        const { manager, blockHost, doc } = createManager();
        const leading = createBlockGapSpace('before');
        const trailing = createBlockGapSpace('after');
        blockHost.append(leading, document.createElement('div'), trailing);
        const source = {
            anchor: { blockId: 'block-1', type: 'gap' as const, side: 'after' as const },
            head: { blockId: 'block-1', type: 'gap' as const, side: 'after' as const },
            commonParent: 'block-1',
        };
        const scrollIntoView = vi.spyOn(manager, 'scrollSelectionIntoView').mockReturnValue(undefined);
        const scrollToBlock = vi.fn().mockName('scrollToBlock').mockResolvedValue(true);
        let mounted = false;
        const ensureViewMounted = vi.fn().mockName('ensureViewMounted').mockImplementation(() => {
            mounted = true;
        });
        (doc as any).virtualization = { enabled: true, ensureViewMounted, scrollToBlock };
        (doc as any).getBlockById = (id: string) => {
            if (id === 'root')
                return doc.root;
            if (!mounted)
                throw new Error('view is not mounted');
            return {
                id: 'block-1',
                nodeType: BlockNodeType.block,
                hostElement: blockHost,
                parentId: 'root',
                parentBlock: doc.root,
                textContent: () => 'void text',
            };
        };

        manager.restoreBookmark({
            anchor: { type: 'gap', blockId: 'block-1', side: 'after' },
            head: { type: 'gap', blockId: 'block-1', side: 'after' },
            source,
            dependencyBlockIds: new Set(['root', 'block-1']),
            structuralPositions: [],
        });
        await nextTick();

        expect(ensureViewMounted).toHaveBeenCalledTimes(1);

        expect(ensureViewMounted).toHaveBeenCalledWith(['block-1']);
        expect(scrollToBlock).toHaveBeenCalledTimes(1);
        expect(scrollToBlock).toHaveBeenCalledWith('block-1');
        expect(scrollIntoView).not.toHaveBeenCalled();
        doc.onDestroy$.next();
    });

    it('keeps the viewport stable when a restored virtualized selection is already visible', async () => {
        const { manager, blockHost, rootHost, doc } = createManager();
        const leading = createBlockGapSpace('before');
        const trailing = createBlockGapSpace('after');
        blockHost.append(leading, document.createElement('div'), trailing);
        const source = {
            anchor: { blockId: 'block-1', type: 'gap' as const, side: 'after' as const },
            head: { blockId: 'block-1', type: 'gap' as const, side: 'after' as const },
            commonParent: 'block-1',
        };
        Object.defineProperty(rootHost, 'scrollTop', { value: 80, writable: true });
        vi.spyOn(rootHost, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 100, 300, 200));
        vi.spyOn(trailing, 'getBoundingClientRect').mockReturnValue(new DOMRect(20, 160, 1, 24));
        const scrollToBlock = vi.fn().mockName('scrollToBlock').mockResolvedValue(true);
        (doc as any).scrollContainer = rootHost;
        (doc as any).virtualization = {
            enabled: true,
            ensureViewMounted: vi.fn().mockName('ensureViewMounted'),
            scrollToBlock,
        };

        manager.restoreBookmark({
            anchor: { type: 'gap', blockId: 'block-1', side: 'after' },
            head: { type: 'gap', blockId: 'block-1', side: 'after' },
            source,
            dependencyBlockIds: new Set(['root', 'block-1']),
            structuralPositions: [],
        });
        await nextTick();

        expect(scrollToBlock).not.toHaveBeenCalled();
        expect(rootHost.scrollTop).toBe(80);
        doc.onDestroy$.next();
    });

    it('keeps the viewport stable on undo when a multi-block selection overlaps the viewport even if head is offscreen', async () => {
        const { manager, blockHost, rootHost, doc } = createManager();
        const leading1 = createBlockGapSpace('before');
        const trailing1 = createBlockGapSpace('after');
        blockHost.append(leading1, document.createElement('div'), trailing1);

        const block2Host = document.createElement('div');
        block2Host.setAttribute('data-block-id', 'block-2');
        const leading2 = createBlockGapSpace('before');
        const trailing2 = createBlockGapSpace('after');
        block2Host.append(leading2, document.createElement('div'), trailing2);
        rootHost.appendChild(block2Host);

        ;
        (doc.root as any).childrenIds = ['block-1', 'block-2'];
        const baseGetBlock = doc.getBlockById.bind(doc);
        ;
        (doc as any).getBlockById = (id: string) => {
            if (id === 'block-2') {
                return {
                    id: 'block-2',
                    nodeType: BlockNodeType.block,
                    hostElement: block2Host,
                    parentId: 'root',
                    parentBlock: doc.root,
                    getIndexOfParent: () => 1,
                    textContent: () => 'second block',
                };
            }
            return baseGetBlock(id);
        };

        Object.defineProperty(rootHost, 'scrollTop', { value: 120, writable: true });
        vi.spyOn(rootHost, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 100, 300, 200));
        // anchor (block-1) is visible inside [100, 300]; head (block-2) is offscreen at y=460 (> 300).
        vi.spyOn(leading1, 'getBoundingClientRect').mockReturnValue(new DOMRect(20, 140, 1, 24));
        vi.spyOn(trailing2, 'getBoundingClientRect').mockReturnValue(new DOMRect(20, 460, 1, 24));

        const scrollToBlock = vi.fn().mockName('scrollToBlock').mockResolvedValue(true);
        ;
        (doc as any).scrollContainer = rootHost;
        ;
        (doc as any).virtualization = {
            enabled: true,
            ensureViewMounted: vi.fn().mockName('ensureViewMounted'),
            scrollToBlock,
        };

        const source = {
            anchor: { blockId: 'block-1', type: 'gap' as const, side: 'before' as const },
            head: { blockId: 'block-2', type: 'gap' as const, side: 'after' as const },
            commonParent: 'root',
        };
        manager.restoreBookmark({
            anchor: { type: 'gap', blockId: 'block-1', side: 'before' },
            head: { type: 'gap', blockId: 'block-2', side: 'after' },
            source,
            dependencyBlockIds: new Set(['root', 'block-1', 'block-2']),
            structuralPositions: [],
        });
        await nextTick();

        expect(scrollToBlock).not.toHaveBeenCalled();
        expect(rootHost.scrollTop).toBe(120);
        document.getSelection()?.removeAllRanges();
        block2Host.remove();
        doc.onDestroy$.next();
    });

    it('scrolls toward the active head instead of the ordered range start', () => {
        const { manager, blockHost, rootHost, doc } = createManager();
        const leading = createBlockGapSpace('before');
        const trailing = createBlockGapSpace('after');
        blockHost.append(leading, document.createElement('div'), trailing);
        Object.defineProperty(rootHost, 'scrollTop', { value: 0, writable: true });
        vi.spyOn(rootHost, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 300, 100));
        vi.spyOn(leading, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 8, 1, 24));
        vi.spyOn(trailing, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 180, 1, 24));
        (doc as any).scrollContainer = rootHost;

        manager.replay({
            anchor: { blockId: 'block-1', type: 'gap', side: 'before' },
            head: { blockId: 'block-1', type: 'gap', side: 'after' },
            commonParent: 'block-1',
        });
        manager.scrollSelectionIntoView();

        expect(rootHost.scrollTop).toBe(128);
    });

    for (const offscreen of [true, false]) {
        it(`keeps a new empty paragraph visible when it is ${offscreen ? 'below' : 'inside'} the viewport`, () => {
            const { manager, block, blockHost, rootHost, doc } = createManager();
            rootHost.style.cssText = 'height: 100px; overflow-y: auto; width: 300px;';
            const spacer = document.createElement('div');
            spacer.style.height = offscreen ? '200px' : '20px';
            rootHost.insertBefore(spacer, blockHost);
            blockHost.style.cssText = 'height: 24px; line-height: 24px;';
            const content = document.createElement('span');
            content.style.display = 'block';
            content.appendChild(document.createElement('br'));
            blockHost.appendChild(content);
            Object.assign(block, {
                nodeType: BlockNodeType.editable,
                textLength: 0,
                containerElement: content,
                runtime: { mapper: { modelPointToDomPoint: () => ({ node: content, offset: 0 }) } },
            });
            (doc as any).isEditable = (value: any) => value.nodeType === BlockNodeType.editable;
            (doc as any).scrollContainer = rootHost;

            try {
                manager.setCursorAt(block as any, 0);
                rootHost.scrollTop = 0;
                // A BR-only paragraph has a line box, but its collapsed element Range does not.
                expect(manager.getSelectionRect()?.height).toBe(0);
                manager.scrollSelectionIntoView();

                expect(content.getBoundingClientRect().bottom)
                    .toBeLessThanOrEqual(rootHost.getBoundingClientRect().bottom);
                expect(rootHost.scrollTop > 0).toBe(offscreen);
                expect(manager.value?.head.blockId).toBe(block.id);
            }
            finally {
                doc.onDestroy$.next();
                rootHost.remove();
            }
        });
    }

    it('measures an adjacent glyph when the browser gives a nonempty caret no geometry', () => {
        const { manager, block, blockHost, rootHost, doc } = createManager();
        const text = document.createTextNode('abc');
        blockHost.append(text);
        Object.assign(block, {
            nodeType: BlockNodeType.editable,
            textLength: 3,
            containerElement: blockHost,
            runtime: { mapper: { modelPointToDomPoint: (_container: HTMLElement, offset: number) => ({ node: text, offset }) } },
        });
        (doc as any).isEditable = (value: any) => value.nodeType === BlockNodeType.editable;
        vi.spyOn((manager as any)._surface, 'getRangeRect').mockImplementation(((range: any) => range.collapsed ? new DOMRect() : range.getBoundingClientRect()) as any);
        try {
            manager.setCursorAt(block as any, 0);
            const rect = (manager as any)._getSelectionHeadRect();
            expect(rect.width).toBeGreaterThan(0);
            expect(rect.height).toBeGreaterThan(0);
            expect(blockHost.textContent).toBe('abc');
            expect(document.getSelection()?.isCollapsed).toBe(true);
            expect(document.getSelection()?.anchorOffset).toBe(0);
        }
        finally {
            doc.onDestroy$.next();
            rootHost.remove();
        }
    });

    it('does not report block text for a collapsed gap cursor', () => {
        const { manager } = createManager();
        const gapSelection = manager.createSelection({
            anchor: { blockId: 'block-1', type: 'gap', side: 'before' },
            head: { blockId: 'block-1', type: 'gap', side: 'before' },
            commonParent: 'block-1',
        });

        expect(gapSelection).not.toBeNull();
        manager.selectionChange$.next(gapSelection);

        expect(manager.getSelectedText()).toBe('');
    });

    it('replays gap JSON into the canonical selection synchronously', () => {
        const { manager, blockHost } = createManager();
        const leading = createBlockGapSpace('before');
        const trailing = createBlockGapSpace('after');
        const content = document.createElement('div');
        blockHost.append(leading, content, trailing);

        manager.replay({
            anchor: { blockId: 'block-1', type: 'gap', side: 'after' },
            head: { blockId: 'block-1', type: 'gap', side: 'after' },
            commonParent: 'block-1',
        });

        expect(manager.value?.start.type).toBe('gap');
        if (manager.value?.start.type === 'gap') {
            expect(manager.value.start.side).toBe('after');
        }
        const range = document.getSelection()!.getRangeAt(0);
        expect(range.collapsed).toBe(true);
        expect(range.startContainer).toBe(trailing.firstChild!);
    });

    it('retries replaying a gap cursor when the gap filler mounts after replay', () => {
        const { manager, blockHost } = createManager();
        let scheduled: FrameRequestCallback | null = null;
        const rafSpy = (window.requestAnimationFrame as any).and
            ? window.requestAnimationFrame as Mock
            : vi.spyOn(window, 'requestAnimationFrame').mockReturnValue(undefined as any);
        rafSpy.mockImplementation((callback: FrameRequestCallback) => {
            scheduled = callback;
            return 1;
        });

        manager.replay({
            anchor: { blockId: 'block-1', type: 'gap', side: 'after' },
            head: { blockId: 'block-1', type: 'gap', side: 'after' },
            commonParent: 'block-1',
        });

        expect(manager.value?.start.type).toBe('gap');
        expect(document.getSelection()?.rangeCount).toBe(0);
        expect(scheduled).not.toBeNull();

        const leading = createBlockGapSpace('before');
        const trailing = createBlockGapSpace('after');
        const content = document.createElement('div');
        blockHost.append(leading, content, trailing);
        scheduled!(performance.now());

        const range = document.getSelection()!.getRangeAt(0);
        expect(range.collapsed).toBe(true);
        expect(range.startContainer).toBe(trailing.firstChild!);
    });

    it('clears selection instead of throwing when replay JSON points at a missing block', () => {
        const { manager, doc } = createManager();
        (doc as any).getBlockById = (id: string) => {
            if (id === 'missing')
                throw new Error('block not found');
            return id === 'root' ? doc.root : null;
        };

        expect(() => manager.replay({
            anchor: { blockId: 'missing', type: 'selected' },
            head: { blockId: 'missing', type: 'selected' },
            commonParent: 'missing',
        })).not.toThrow();

        expect(manager.value).toBeNull();
        expect(document.getSelection()?.rangeCount).toBe(0);
    });

    it('creates an empty fake range instead of throwing for stale selection JSON', () => {
        const { manager, doc } = createManager();
        (doc as any).getBlockById = (id: string) => {
            if (id === 'missing')
                throw new Error('block not found');
            return id === 'root' ? doc.root : null;
        };

        const fakeRange = manager.createFakeRange({
            anchor: { blockId: 'missing', type: 'selected' },
            head: { blockId: 'missing', type: 'selected' },
            commonParent: 'missing',
        });

        expect(fakeRange.fakeSpans).toEqual([]);
        expect(() => fakeRange.destroy()).not.toThrow();
    });

    it('does not broadcast a selection whose lazy content block no longer exists', () => {
        const rootHost = document.createElement('div');
        rootHost.setAttribute('data-block-id', 'root');
        rootHost.setAttribute('contenteditable', 'true');
        document.body.appendChild(rootHost);

        const rootBlock = { id: 'root', nodeType: BlockNodeType.root, hostElement: rootHost } as any;
        const callout = {
            id: 'callout-1',
            nodeType: BlockNodeType.block,
            hostElement: rootHost,
            parentId: 'root',
            parentBlock: rootBlock,
            childrenLength: 2,
            childrenIds: ['p1', 'p2'],
        } as any;
        const p1 = { id: 'p1', nodeType: BlockNodeType.editable, hostElement: rootHost } as any;
        const blocks: Record<string, any> = { root: rootBlock, 'callout-1': callout, p1 };
        const doc = {
            root: rootBlock,
            event: { add() { }, bindHotkey() { } },
            afterInit() { },
            onDestroy$: new Subject<void>(),
            getBlockById: (id: string) => {
                const block = blocks[id];
                if (!block)
                    throw new Error(`block not found: ${id}`);
                return block;
            },
            compareBlockPosition: () => Node.DOCUMENT_POSITION_FOLLOWING,
            queryBlocksBetween: () => [],
            logger: { warn: vi.fn().mockName('warn') },
        };
        const manager = new SelectionManager(doc as any);
        const staleSelection = new BlockSelection({ blockId: 'callout-1', type: 'boundary', index: 0, block: callout } as any, { blockId: 'callout-1', type: 'boundary', index: 2, block: callout } as any, 'callout-1', id => doc.getBlockById(id) as any, () => Node.DOCUMENT_POSITION_FOLLOWING);
        const emitted: Array<BlockSelection | null> = [];
        const sub = manager.selectionChange$.subscribe(selection => emitted.push(selection));

        expect(() => (manager as any)._applyState(staleSelection)).not.toThrow();

        sub.unsubscribe();
        expect(manager.value).toBeNull();
        expect(emitted[emitted.length - 1]).toBeNull();
    });

    it('does not expose a stale selection through value reads', () => {
        const rootHost = document.createElement('div');
        rootHost.setAttribute('data-block-id', 'root');
        rootHost.setAttribute('contenteditable', 'true');
        document.body.appendChild(rootHost);

        const rootBlock = { id: 'root', nodeType: BlockNodeType.root, hostElement: rootHost } as any;
        const deletedBlock = {
            id: 'deleted',
            nodeType: BlockNodeType.block,
            hostElement: document.createElement('div'),
            parentId: 'root',
            parentBlock: rootBlock,
        } as any;
        const blocks: Record<string, any> = { root: rootBlock };
        const doc = {
            root: rootBlock,
            event: { add() { }, bindHotkey() { } },
            afterInit() { },
            onDestroy$: new Subject<void>(),
            getBlockById: (id: string) => {
                const block = blocks[id];
                if (!block)
                    throw new Error(`block not found: ${id}`);
                return block;
            },
            compareBlockPosition: () => 0,
            queryBlocksBetween: () => [],
            logger: { warn: vi.fn().mockName('warn') },
        };
        const manager = new SelectionManager(doc as any);
        const staleSelection = new BlockSelection({ blockId: 'deleted', type: 'selected', block: deletedBlock } as any, { blockId: 'deleted', type: 'selected', block: deletedBlock } as any, 'deleted', id => doc.getBlockById(id) as any, () => 0);
        const emitted: Array<BlockSelection | null> = [];
        const sub = manager.selectionChange$.subscribe(selection => emitted.push(selection));

        manager.selectionChange$.next(staleSelection);

        expect(() => manager.value?.firstBlock).not.toThrow();
        expect(manager.value).toBeNull();

        sub.unsubscribe();
        expect(emitted[emitted.length - 1]).toBeNull();
    });

    it('builds a DOM range from boundary points inside a children container', () => {
        const rootHost = document.createElement('div');
        rootHost.setAttribute('data-block-id', 'root');
        rootHost.setAttribute('contenteditable', 'true');
        const calloutHost = document.createElement('div');
        calloutHost.setAttribute('data-block-id', 'callout-1');
        const content = document.createElement('div');
        content.className = 'children-render-container';
        const p1Host = document.createElement('p');
        p1Host.setAttribute('data-block-id', 'p1');
        const p2Host = document.createElement('p');
        p2Host.setAttribute('data-block-id', 'p2');
        content.append(p1Host, p2Host);
        calloutHost.appendChild(content);
        rootHost.appendChild(calloutHost);
        document.body.appendChild(rootHost);

        const rootBlock = { id: 'root', nodeType: BlockNodeType.root, hostElement: rootHost, childrenLength: 1 } as any;
        const callout = {
            id: 'callout-1',
            nodeType: BlockNodeType.block,
            hostElement: calloutHost,
            parentId: 'root',
            parentBlock: rootBlock,
            childrenLength: 2,
            childrenIds: ['p1', 'p2'],
            childrenRenderRef: { containerElement: content },
            textContent: () => 'one\ntwo',
        } as any;
        const p1 = {
            id: 'p1',
            nodeType: BlockNodeType.editable,
            hostElement: p1Host,
            parentId: 'callout-1',
            parentBlock: callout,
            textContent: () => 'one',
            getIndexOfParent: () => 0,
        } as any;
        const p2 = {
            id: 'p2',
            nodeType: BlockNodeType.editable,
            hostElement: p2Host,
            parentId: 'callout-1',
            parentBlock: callout,
            textContent: () => 'two',
            getIndexOfParent: () => 1,
        } as any;
        const blocks: Record<string, any> = { root: rootBlock, 'callout-1': callout, p1, p2 };
        const doc = {
            root: rootBlock,
            event: { add() { }, bindHotkey() { } },
            afterInit() { },
            onDestroy$: new Subject<void>(),
            getBlockById: (id: string) => blocks[id],
            compareBlockPosition: () => Node.DOCUMENT_POSITION_FOLLOWING,
            queryBlocksBetween: () => [],
            logger: { warn: vi.fn().mockName('warn') },
        };
        const manager = new SelectionManager(doc as any);

        manager.setSelection({ blockId: 'callout-1', type: 'boundary', index: 0 } as any, { blockId: 'callout-1', type: 'boundary', index: 2 } as any);

        const nativeSelection = document.getSelection()!;
        const range = nativeSelection.getRangeAt(0);
        expect(range.startContainer).toBe(p1Host);
        expect(range.startOffset).toBe(0);
        expect(range.endContainer).toBe(p2Host);
        expect(range.endOffset).toBe(0);
    });

    it('maps boundary points around a gap block to its gap text anchors', () => {
        const rootHost = document.createElement('div');
        rootHost.setAttribute('data-block-id', 'root');
        rootHost.setAttribute('contenteditable', 'true');
        const calloutHost = document.createElement('div');
        calloutHost.setAttribute('data-block-id', 'callout-1');
        const leading = createBlockGapSpace('before');
        const content = document.createElement('div');
        const trailing = createBlockGapSpace('after');
        calloutHost.append(leading, content, trailing);
        rootHost.appendChild(calloutHost);
        document.body.appendChild(rootHost);

        const rootBlock = {
            id: 'root',
            nodeType: BlockNodeType.root,
            hostElement: rootHost,
            childrenLength: 1,
            childrenIds: ['callout-1'],
        } as any;
        const callout = {
            id: 'callout-1',
            nodeType: BlockNodeType.block,
            hostElement: calloutHost,
            parentId: 'root',
            parentBlock: rootBlock,
            childrenLength: 0,
            childrenIds: [],
            textContent: () => '',
            getIndexOfParent: () => 0,
        } as any;
        const blocks: Record<string, any> = { root: rootBlock, 'callout-1': callout };
        const doc = {
            root: rootBlock,
            event: { add() { }, bindHotkey() { } },
            afterInit() { },
            onDestroy$: new Subject<void>(),
            getBlockById: (id: string) => blocks[id],
            compareBlockPosition: () => Node.DOCUMENT_POSITION_FOLLOWING,
            queryBlocksBetween: () => [],
            logger: { warn: vi.fn().mockName('warn') },
        };
        const manager = new SelectionManager(doc as any);

        manager.setSelection({ blockId: 'root', type: 'boundary', index: 0 } as any, { blockId: 'root', type: 'boundary', index: 1 } as any);

        const range = document.getSelection()!.getRangeAt(0);
        expect(range.startContainer).toBe(leading.firstChild!);
        expect(range.startOffset).toBe(0);
        expect(range.endContainer).toBe(trailing.firstChild!);
        expect(range.endOffset).toBe((trailing.firstChild as Text).length);
    });

    function createBoundaryBridgeManager(options?: {
        bindEvents?: boolean;
    }) {
        const rootHost = document.createElement('div');
        rootHost.setAttribute('data-block-id', 'root');
        rootHost.setAttribute('contenteditable', 'true');
        const calloutHost = document.createElement('div');
        calloutHost.setAttribute('data-block-id', 'callout-1');
        const content = document.createElement('div');
        content.className = 'children-render-container';
        const p1Host = document.createElement('p');
        p1Host.setAttribute('data-block-id', 'p1');
        const p2Host = document.createElement('p');
        p2Host.setAttribute('data-block-id', 'p2');
        content.append(p1Host, p2Host);
        calloutHost.appendChild(content);
        rootHost.appendChild(calloutHost);
        document.body.appendChild(rootHost);

        const rootBlock = { id: 'root', nodeType: BlockNodeType.root, hostElement: rootHost, childrenLength: 1 } as any;
        const callout = {
            id: 'callout-1',
            nodeType: BlockNodeType.block,
            hostElement: calloutHost,
            parentId: 'root',
            parentBlock: rootBlock,
            childrenLength: 2,
            childrenIds: ['p1', 'p2'],
            childrenRenderRef: { containerElement: content },
            textContent: () => 'one\ntwo',
        } as any;
        const p1 = {
            id: 'p1',
            nodeType: BlockNodeType.editable,
            hostElement: p1Host,
            parentId: 'callout-1',
            parentBlock: callout,
            textContent: () => 'one',
            getIndexOfParent: () => 0,
        } as any;
        const p2 = {
            id: 'p2',
            nodeType: BlockNodeType.editable,
            hostElement: p2Host,
            parentId: 'callout-1',
            parentBlock: callout,
            textContent: () => 'two',
            getIndexOfParent: () => 1,
        } as any;
        const blocks: Record<string, any> = { root: rootBlock, 'callout-1': callout, p1, p2 };
        let selectionChangeHandler: ((event: Event) => void) | null = null;
        const doc = {
            root: rootBlock,
            event: {
                add() { },
                bindHotkey() { },
                status: { isComposing: false },
                customListen(_target: EventTarget, type: string) {
                    return {
                        subscribe(fn: (event: Event) => void) {
                            if (type === 'selectionchange') {
                                selectionChangeHandler = fn;
                            }
                            return { unsubscribe() { } };
                        },
                    };
                },
            },
            afterInit(fn: (root: any) => void) {
                if (options?.bindEvents)
                    fn(rootBlock);
            },
            onDestroy$: new Subject<void>(),
            getBlockById: (id: string) => blocks[id],
            compareBlockPosition: () => Node.DOCUMENT_POSITION_FOLLOWING,
            queryBlocksBetween: () => [],
            logger: { warn: vi.fn().mockName('warn') },
        };
        const manager = new SelectionManager(doc as any);

        return {
            manager,
            content,
            p1Host,
            p2Host,
            dispatchSelectionChange: () => selectionChangeHandler?.(new Event('selectionchange')),
        };
    }

    function createMixedBoundaryBridgeManager() {
        const rootHost = document.createElement('div');
        rootHost.setAttribute('data-block-id', 'root');
        rootHost.setAttribute('contenteditable', 'true');
        const p0Host = document.createElement('p');
        p0Host.setAttribute('data-block-id', 'p0');
        p0Host.textContent = 'before';
        const calloutHost = document.createElement('div');
        calloutHost.setAttribute('data-block-id', 'callout-1');
        const leading = createBlockGapSpace('before');
        const calloutContent = document.createElement('div');
        const trailing = createBlockGapSpace('after');
        calloutHost.append(leading, calloutContent, trailing);
        const p1Host = document.createElement('p');
        p1Host.setAttribute('data-block-id', 'p1');
        const p1Text = document.createTextNode('after');
        p1Host.appendChild(p1Text);
        rootHost.append(p0Host, calloutHost, p1Host);
        document.body.appendChild(rootHost);

        const rootBlock = {
            id: 'root',
            nodeType: BlockNodeType.root,
            hostElement: rootHost,
            childrenLength: 3,
            childrenIds: ['p0', 'callout-1', 'p1'],
        } as any;
        const p0 = {
            id: 'p0',
            nodeType: BlockNodeType.editable,
            hostElement: p0Host,
            parentId: 'root',
            parentBlock: rootBlock,
            getIndexOfParent: () => 0,
        } as any;
        const callout = {
            id: 'callout-1',
            nodeType: BlockNodeType.block,
            hostElement: calloutHost,
            parentId: 'root',
            parentBlock: rootBlock,
            childrenLength: 0,
            childrenIds: [],
            textContent: () => 'callout',
            getIndexOfParent: () => 1,
        } as any;
        const p1 = {
            id: 'p1',
            nodeType: BlockNodeType.editable,
            hostElement: p1Host,
            containerElement: p1Host,
            parentId: 'root',
            parentBlock: rootBlock,
            textLength: p1Text.length,
            textContent: () => 'after',
            getIndexOfParent: () => 2,
            runtime: {
                mapper: {
                    modelPointToDomPoint: (_container: HTMLElement, offset: number) => ({ node: p1Text, offset }),
                },
            },
        } as any;
        const blocks: Record<string, any> = { root: rootBlock, p0, 'callout-1': callout, p1 };
        const doc = {
            root: rootBlock,
            event: { add() { }, bindHotkey() { } },
            afterInit() { },
            onDestroy$: new Subject<void>(),
            getBlockById: (id: string) => blocks[id],
            compareBlockPosition: (a: string, b: string) => blocks[a].hostElement.compareDocumentPosition(blocks[b].hostElement),
            queryBlocksBetween: () => [],
            logger: { warn: vi.fn().mockName('warn') },
        };
        const manager = new SelectionManager(doc as any);

        return { manager, leading, p1Text };
    }

    it('replays boundary JSON into the canonical selection synchronously', () => {
        const rootHost = document.createElement('div');
        rootHost.setAttribute('data-block-id', 'root');
        rootHost.setAttribute('contenteditable', 'true');
        const calloutHost = document.createElement('div');
        calloutHost.setAttribute('data-block-id', 'callout-1');
        const content = document.createElement('div');
        content.className = 'children-render-container';
        const p1Host = document.createElement('p');
        p1Host.setAttribute('data-block-id', 'p1');
        const p2Host = document.createElement('p');
        p2Host.setAttribute('data-block-id', 'p2');
        content.append(p1Host, p2Host);
        calloutHost.appendChild(content);
        rootHost.appendChild(calloutHost);
        document.body.appendChild(rootHost);

        const rootBlock = { id: 'root', nodeType: BlockNodeType.root, hostElement: rootHost, childrenLength: 1 } as any;
        const callout = {
            id: 'callout-1',
            nodeType: BlockNodeType.block,
            hostElement: calloutHost,
            parentId: 'root',
            parentBlock: rootBlock,
            childrenLength: 2,
            childrenIds: ['p1', 'p2'],
            childrenRenderRef: { containerElement: content },
            textContent: () => 'one\ntwo',
        } as any;
        const p1 = {
            id: 'p1',
            nodeType: BlockNodeType.editable,
            hostElement: p1Host,
            parentId: 'callout-1',
            parentBlock: callout,
            textContent: () => 'one',
            getIndexOfParent: () => 0,
        } as any;
        const p2 = {
            id: 'p2',
            nodeType: BlockNodeType.editable,
            hostElement: p2Host,
            parentId: 'callout-1',
            parentBlock: callout,
            textContent: () => 'two',
            getIndexOfParent: () => 1,
        } as any;
        const blocks: Record<string, any> = { root: rootBlock, 'callout-1': callout, p1, p2 };
        const doc = {
            root: rootBlock,
            event: { add() { }, bindHotkey() { } },
            afterInit() { },
            onDestroy$: new Subject<void>(),
            getBlockById: (id: string) => blocks[id],
            compareBlockPosition: () => Node.DOCUMENT_POSITION_FOLLOWING,
            queryBlocksBetween: () => [],
            logger: { warn: vi.fn().mockName('warn') },
        };
        const manager = new SelectionManager(doc as any);

        manager.replay({
            anchor: { blockId: 'callout-1', type: 'boundary', index: 0 },
            head: { blockId: 'callout-1', type: 'boundary', index: 2 },
            commonParent: 'callout-1',
        });

        expect(manager.value?.getBoundarySelectedChildIds()).toEqual(['p1', 'p2']);
        const range = document.getSelection()!.getRangeAt(0);
        expect(range.startContainer).toBe(p1Host);
        expect(range.endContainer).toBe(p2Host);

        const modelSelection = manager.value?.toJSON();
        manager.recalculate();
        expect(manager.value?.toJSON()).toEqual(modelSelection);
    });

    it('projects and recovers a full-root range between the outer flow block edges', async () => {
        const rootHost = document.createElement('div');
        rootHost.setAttribute('data-block-id', 'root');
        rootHost.setAttribute('contenteditable', 'true');
        const flow1Host = document.createElement('p');
        flow1Host.setAttribute('data-block-id', 'flow-1');
        const flow1Text = document.createTextNode('flow one');
        flow1Host.appendChild(flow1Text);
        const layoutHost = document.createElement('div');
        layoutHost.setAttribute('data-block-id', 'layout');
        layoutHost.setAttribute('data-bc-placement-layout', '');
        const absoluteHost = document.createElement('div');
        absoluteHost.textContent = 'absolute object';
        layoutHost.appendChild(absoluteHost);
        const flow2Host = document.createElement('div');
        flow2Host.setAttribute('data-block-id', 'flow-2');
        const flow2Leading = createBlockGapSpace('before');
        const flow2Trailing = createBlockGapSpace('after');
        flow2Host.append(flow2Leading, document.createElement('div'), flow2Trailing);
        rootHost.append(flow1Host, flow2Host, layoutHost);
        document.body.appendChild(rootHost);

        const rootBlock = {
            id: 'root',
            nodeType: BlockNodeType.root,
            hostElement: rootHost,
            childrenLength: 3,
            childrenIds: ['flow-1', 'flow-2', 'layout'],
        } as any;
        const blocks: Record<string, any> = {
            root: rootBlock,
            'flow-1': {
                id: 'flow-1',
                flavour: 'paragraph',
                nodeType: BlockNodeType.editable,
                hostElement: flow1Host,
                containerElement: flow1Host,
                parentId: 'root',
                parentBlock: rootBlock,
                textLength: flow1Text.length,
                runtime: {
                    mapper: {
                        modelPointToDomPoint: (_container: HTMLElement, offset: number) => ({
                            node: flow1Text,
                            offset,
                        }),
                    },
                },
            },
            layout: {
                id: 'layout',
                flavour: 'placement-layout',
                nodeType: BlockNodeType.block,
                hostElement: layoutHost,
                parentId: 'root',
                parentBlock: rootBlock,
            },
            'flow-2': {
                id: 'flow-2',
                nodeType: BlockNodeType.block,
                hostElement: flow2Host,
                parentId: 'root',
                parentBlock: rootBlock,
            },
        };
        const doc = {
            root: rootBlock,
            event: { add() { }, bindHotkey() { } },
            afterInit() { },
            onDestroy$: new Subject<void>(),
            placement: {
                getRootFlowChildIds: () => ['flow-1', 'flow-2'],
            },
            getBlockById: (id: string) => blocks[id],
            compareBlockPosition: () => Node.DOCUMENT_POSITION_FOLLOWING,
            queryBlocksBetween: () => [],
            logger: { warn: vi.fn().mockName('warn') },
        };
        const manager = new SelectionManager(doc as any);

        manager.replay({
            anchor: { blockId: 'root', type: 'boundary', index: 0 },
            head: { blockId: 'root', type: 'boundary', index: 3 },
            commonParent: 'root',
        });

        expect(manager.value?.getBoundarySelectedChildIds()).toEqual([
            'flow-1',
            'flow-2',
            'layout',
        ]);

        const range = document.getSelection()!.getRangeAt(0);
        expect(range.startContainer).toBe(flow1Text);
        expect(range.startOffset).toBe(0);
        expect(range.endContainer).toBe(flow2Trailing.firstChild!);
        expect(range.endOffset).toBe(flow2Trailing.firstChild!.textContent!.length);
        expect(range.toString()).not.toContain('absolute object');

        const modelSelection = manager.value;
        manager.recalculate();
        expect(manager.value?.toJSON()).toEqual(modelSelection?.toJSON());
        const roundTrippedRange = document.getSelection()!.getRangeAt(0);
        expect(roundTrippedRange.startContainer).toBe(flow1Text);
        expect(roundTrippedRange.startOffset).toBe(0);
        expect(roundTrippedRange.endContainer).toBe(flow2Trailing.firstChild!);
        expect(roundTrippedRange.endOffset)
            .toBe(flow2Trailing.firstChild!.textContent!.length);

        document.getSelection()!.removeAllRanges();
        const recovered = manager.recalculate();

        expect(recovered.value?.toJSON()).toEqual(modelSelection?.toJSON());
        expect(manager.value?.toJSON()).toEqual(modelSelection?.toJSON());

        await new Promise<void>(resolve => requestAnimationFrame(() => resolve()));

        const recoveredRange = document.getSelection()!.getRangeAt(0);
        expect(recoveredRange.startContainer).toBe(flow1Text);
        expect(recoveredRange.startOffset).toBe(0);
        expect(recoveredRange.endContainer).toBe(flow2Trailing.firstChild!);
        expect(recoveredRange.endOffset)
            .toBe(flow2Trailing.firstChild!.textContent!.length);

        // A new text click is allowed to replace the recovered Ctrl+A projection.
        // Browsers can publish an empty Selection between pointerdown and the new
        // caret; that transient state must not resurrect the full-root range.
        (manager as any)._beginPrimaryPointerIntent(flow1Text);
        document.getSelection()!.removeAllRanges();
        expect(manager.recalculate().value).toBeNull();
        expect(manager.value).toBeNull();
        (manager as any)._primaryPointerDown = false;

        const outsideButton = document.createElement('button');
        outsideButton.setAttribute('data-selection-test-outside', 'true');
        document.body.appendChild(outsideButton);
        outsideButton.focus();
        document.getSelection()!.removeAllRanges();

        expect(manager.recalculate().value).toBeNull();
        expect(manager.value).toBeNull();
        doc.onDestroy$.next();
    });

    it('replays reversed boundary JSON without normalizing canonical anchor/head', () => {
        const { manager, p1Host, p2Host } = createBoundaryBridgeManager();

        manager.replay({
            anchor: { blockId: 'callout-1', type: 'boundary', index: 2 },
            head: { blockId: 'callout-1', type: 'boundary', index: 0 },
            commonParent: 'callout-1',
        });

        const value = manager.value;
        expect(value?.direction).toBe('backward');
        expect(value?.toJSON()).toEqual({
            anchor: { blockId: 'callout-1', type: 'boundary', index: 2 },
            head: { blockId: 'callout-1', type: 'boundary', index: 0 },
            commonParent: 'callout-1',
        });
        expect(value?.getBoundarySelectedChildIds()).toEqual(['p1', 'p2']);
        const range = document.getSelection()!.getRangeAt(0);
        expect(range.startContainer).toBe(p1Host);
        expect(range.startOffset).toBe(0);
        expect(range.endContainer).toBe(p2Host);
        expect(range.endOffset).toBe(0);
    });

    it('derives text and rects from a reversed boundary model without changing anchor/head', () => {
        const { manager } = createBoundaryBridgeManager();

        manager.replay({
            anchor: { blockId: 'callout-1', type: 'boundary', index: 2 },
            head: { blockId: 'callout-1', type: 'boundary', index: 0 },
            commonParent: 'callout-1',
        });
        const json = manager.value!.toJSON();

        expect(manager.getSelectedText()).toBe('one\ntwo');
        expect(manager.getSelectionRects()).not.toBeNull();
        expect(manager.value?.toJSON()).toEqual(json);
    });

    it('keeps reversed boundary replay when the native selectionchange is delayed', () => {
        const { manager, dispatchSelectionChange } = createBoundaryBridgeManager({ bindEvents: true });
        const recalculateSpy = vi.spyOn(manager, 'recalculate');

        manager.replay({
            anchor: { blockId: 'callout-1', type: 'boundary', index: 2 },
            head: { blockId: 'callout-1', type: 'boundary', index: 0 },
            commonParent: 'callout-1',
        });
        const value = manager.value;
        dispatchSelectionChange();

        expect(recalculateSpy).not.toHaveBeenCalled();
        expect(manager.value).toBe(value);
        expect(manager.value?.toJSON()).toEqual({
            anchor: { blockId: 'callout-1', type: 'boundary', index: 2 },
            head: { blockId: 'callout-1', type: 'boundary', index: 0 },
            commonParent: 'callout-1',
        });
    });

    it('replays reversed mixed text-to-boundary JSON while building a forward DOM range', () => {
        const { manager, leading, p1Text } = createMixedBoundaryBridgeManager();

        manager.replay({
            anchor: { blockId: 'p1', type: 'text', offset: 3 },
            head: { blockId: 'root', type: 'boundary', index: 1 },
            commonParent: 'root',
        });

        const value = manager.value;
        expect(value?.direction).toBe('backward');
        expect(value?.toJSON()).toEqual({
            anchor: { blockId: 'p1', type: 'text', offset: 3 },
            head: { blockId: 'root', type: 'boundary', index: 1 },
            commonParent: 'root',
        });
        expect(value?.start.type).toBe('boundary');
        expect(value?.end.type).toBe('text');
        const range = document.getSelection()!.getRangeAt(0);
        expect(range.startContainer).toBe(leading.firstChild!);
        expect(range.startOffset).toBe(0);
        expect(range.endContainer).toBe(p1Text);
        expect(range.endOffset).toBe(3);
    });

    it('derives text and rects from a reversed mixed text-to-boundary model', () => {
        const { manager } = createMixedBoundaryBridgeManager();

        manager.replay({
            anchor: { blockId: 'p1', type: 'text', offset: 3 },
            head: { blockId: 'root', type: 'boundary', index: 1 },
            commonParent: 'root',
        });
        const json = manager.value!.toJSON();

        expect(manager.getSelectedText()).toBe('callout\naft');
        expect(manager.getSelectionRects()).not.toBeNull();
        expect(manager.value?.toJSON()).toEqual(json);
    });

    it('selects container children as a boundary range instead of selecting the container block', () => {
        const rootHost = document.createElement('div');
        rootHost.setAttribute('data-block-id', 'root');
        rootHost.setAttribute('contenteditable', 'true');
        const calloutHost = document.createElement('div');
        calloutHost.setAttribute('data-block-id', 'callout-1');
        const content = document.createElement('div');
        content.className = 'children-render-container';
        const p1Host = document.createElement('p');
        p1Host.setAttribute('data-block-id', 'p1');
        const p2Host = document.createElement('p');
        p2Host.setAttribute('data-block-id', 'p2');
        content.append(p1Host, p2Host);
        calloutHost.appendChild(content);
        rootHost.appendChild(calloutHost);
        document.body.appendChild(rootHost);

        const rootBlock = { id: 'root', nodeType: BlockNodeType.root, hostElement: rootHost, childrenLength: 1 } as any;
        const callout = {
            id: 'callout-1',
            nodeType: BlockNodeType.block,
            hostElement: calloutHost,
            parentId: 'root',
            parentBlock: rootBlock,
            childrenLength: 2,
            childrenIds: ['p1', 'p2'],
            childrenRenderRef: { containerElement: content },
            textContent: () => 'one\ntwo',
        } as any;
        const p1 = {
            id: 'p1',
            nodeType: BlockNodeType.editable,
            hostElement: p1Host,
            parentId: 'callout-1',
            parentBlock: callout,
            textContent: () => 'one',
            getIndexOfParent: () => 0,
        } as any;
        const p2 = {
            id: 'p2',
            nodeType: BlockNodeType.editable,
            hostElement: p2Host,
            parentId: 'callout-1',
            parentBlock: callout,
            textContent: () => 'two',
            getIndexOfParent: () => 1,
        } as any;
        const blocks: Record<string, any> = { root: rootBlock, 'callout-1': callout, p1, p2 };
        const doc = {
            root: rootBlock,
            event: { add() { }, bindHotkey() { } },
            afterInit() { },
            onDestroy$: new Subject<void>(),
            isEditable: (block: any) => block?.nodeType === BlockNodeType.editable,
            getBlockById: (id: string) => blocks[id],
            compareBlockPosition: () => Node.DOCUMENT_POSITION_FOLLOWING,
            queryBlocksBetween: () => [],
            logger: { warn: vi.fn().mockName('warn') },
        };
        const manager = new SelectionManager(doc as any);

        manager.selectAllChildren(callout);

        const value = manager.value;
        expect(value?.isAllSelected).toBe(false);
        expect(value?.getBoundarySelectedChildIds()).toEqual(['p1', 'p2']);
        const range = document.getSelection()!.getRangeAt(0);
        expect(range.startContainer).toBe(p1Host);
        expect(range.startOffset).toBe(0);
        expect(range.endContainer).toBe(p2Host);
        expect(range.endOffset).toBe(0);
    });

    function createTableManager() {
        const rootHost = document.createElement('div');
        rootHost.setAttribute('data-block-id', 'root');
        rootHost.setAttribute('contenteditable', 'true');

        const tableHost = document.createElement('table');
        tableHost.setAttribute('data-block-id', 'table-1');
        tableHost.className = 'table-block';
        const row1Host = document.createElement('tr');
        row1Host.setAttribute('data-block-id', 'row-1');
        const row2Host = document.createElement('tr');
        row2Host.setAttribute('data-block-id', 'row-2');
        tableHost.append(row1Host, row2Host);
        rootHost.appendChild(tableHost);

        const makeCellHost = (id: string, text: string) => {
            const host = document.createElement('td');
            host.setAttribute('data-block-id', id);
            host.textContent = text;
            return host;
        };
        const c1Host = makeCellHost('cell-1', 'A');
        const c2Host = makeCellHost('cell-2', 'B');
        const c3Host = makeCellHost('cell-3', 'C');
        const c4Host = makeCellHost('cell-4', 'D');
        row1Host.append(c1Host, c2Host);
        row2Host.append(c3Host, c4Host);
        document.body.appendChild(rootHost);

        const rootBlock = { id: 'root', nodeType: BlockNodeType.root, hostElement: rootHost, childrenIds: ['table-1'], childrenLength: 1 } as any;
        const table = {
            id: 'table-1',
            flavour: 'table',
            nodeType: BlockNodeType.block,
            hostElement: tableHost,
            parentId: 'root',
            parentBlock: rootBlock,
            childrenIds: ['row-1', 'row-2'],
            childrenLength: 2,
            props: { colWidths: [100, 100] },
            confirmSelection: vi.fn().mockName('confirmSelection').mockImplementation((start: number[], end: number[]) => ({ start, end })),
            getCellsMatrixByCoordinates: vi.fn().mockName('getCellsMatrixByCoordinates').mockImplementation((start: number[], end: number[]) => {
                const rows = [row1, row2];
                return rows.slice(start[0], end[0] + 1)
                    .map(row => row.children.slice(start[1], end[1] + 1));
            }),
            textContent: () => 'A\tB\nC\tD',
        } as any;
        const row1 = {
            id: 'row-1',
            nodeType: BlockNodeType.block,
            hostElement: row1Host,
            parentId: 'table-1',
            parentBlock: table,
            childrenIds: ['cell-1', 'cell-2'],
            children: [] as any[],
        } as any;
        const row2 = {
            id: 'row-2',
            nodeType: BlockNodeType.block,
            hostElement: row2Host,
            parentId: 'table-1',
            parentBlock: table,
            childrenIds: ['cell-3', 'cell-4'],
            children: [] as any[],
        } as any;
        const makeCell = (id: string, hostElement: HTMLElement, parentBlock: any, index: number, text: string) => ({
            id,
            flavour: 'table-cell',
            nodeType: BlockNodeType.block,
            hostElement,
            parentId: parentBlock.id,
            parentBlock,
            childrenIds: [],
            childrenLength: 0,
            getIndexOfParent: () => index,
            textContent: () => text,
        }) as any;
        const c1 = makeCell('cell-1', c1Host, row1, 0, 'A');
        const c2 = makeCell('cell-2', c2Host, row1, 1, 'B');
        const c3 = makeCell('cell-3', c3Host, row2, 0, 'C');
        const c4 = makeCell('cell-4', c4Host, row2, 1, 'D');
        row1.children = [c1, c2];
        row2.children = [c3, c4];
        const blocks: Record<string, any> = { root: rootBlock, 'table-1': table, 'row-1': row1, 'row-2': row2, 'cell-1': c1, 'cell-2': c2, 'cell-3': c3, 'cell-4': c4 };
        const modelChildren: Record<string, string[]> = {
            root: ['table-1'],
            'table-1': ['row-1', 'row-2'],
            'row-1': ['cell-1', 'cell-2'],
            'row-2': ['cell-3', 'cell-4'],
            'cell-1': ['paragraph-1'],
            'cell-2': ['paragraph-2'],
            'cell-3': ['paragraph-3'],
            'cell-4': ['paragraph-4'],
            'paragraph-1': [],
            'paragraph-2': [],
            'paragraph-3': [],
            'paragraph-4': [],
        };
        const modelParent: Record<string, string | null> = {
            root: null,
            'table-1': 'root',
            'row-1': 'table-1',
            'row-2': 'table-1',
            'cell-1': 'row-1',
            'cell-2': 'row-1',
            'cell-3': 'row-2',
            'cell-4': 'row-2',
            'paragraph-1': 'cell-1',
            'paragraph-2': 'cell-2',
            'paragraph-3': 'cell-3',
            'paragraph-4': 'cell-4',
        };
        const modelText: Record<string, string> = {
            'paragraph-1': 'A',
            'paragraph-2': 'B',
            'paragraph-3': 'C',
            'paragraph-4': 'D',
        };
        const modelFlavour = (id: string) => {
            if (id === 'root')
                return 'root';
            if (id === 'table-1')
                return 'table';
            if (id.startsWith('row-'))
                return 'table-row';
            if (id.startsWith('cell-'))
                return 'table-cell';
            if (id.startsWith('paragraph-'))
                return 'paragraph';
            return undefined;
        };
        const doc = {
            root: rootBlock,
            event: { add() { }, bindHotkey() { } },
            afterInit() { },
            onDestroy$: new Subject<void>(),
            getBlockById: vi.fn().mockName('getBlockById').mockImplementation((id: string) => id === 'cell-2' || id === 'cell-3' ? undefined : blocks[id]),
            model: {
                exists: (id: string) => id in modelChildren,
                getParentId: (id: string) => modelParent[id] ?? null,
                getChildrenIds: (id: string) => [...(modelChildren[id] ?? [])],
                getTextLength: (id: string) => modelText[id]?.length ?? 0,
                getFlavour: modelFlavour,
                getProps: (id: string) => id === 'table-1' ? { colWidths: [100, 100] } : {},
                getNodeType: (id: string) => id.startsWith('paragraph-')
                    ? BlockNodeType.editable
                    : BlockNodeType.block,
                getTextDeltas: (id: string) => id in modelText ? [{ insert: modelText[id] }] : undefined,
            },
            compareBlockPosition: (a: string, b: string) => blocks[a].hostElement.compareDocumentPosition(blocks[b].hostElement),
            queryBlocksBetween: () => [],
            logger: { warn: vi.fn().mockName('warn') },
        };
        const manager = new SelectionManager(doc as any);
        return { manager, table, c1, c4, c1Host, rootHost, tableHost, doc };
    }

    it('sets a model-only table-cell selection synchronously', () => {
        const { manager, table, c1, c4 } = createTableManager();

        manager.setTableCellSelection(table, c1, c4);

        expect(manager.value?.getTableCellSelection()).toEqual({
            tableId: 'table-1',
            anchorCellId: 'cell-1',
            headCellId: 'cell-4',
        });
        expect(document.getSelection()?.rangeCount).toBe(0);
    });

    it('does not expose DOM rects for model-only table-cell selections', () => {
        const { manager, table, c1, c4 } = createTableManager();

        manager.setTableCellSelection(table, c1, c4);

        expect(manager.getSelectionRect()).toBeNull();
        expect(manager.getSelectionRects()).toBeNull();
    });

    it('keeps model-only table-cell selection when native selection is empty', () => {
        const { manager, table, c1, c4 } = createTableManager();

        manager.setTableCellSelection(table, c1, c4);
        document.getSelection()?.removeAllRanges();
        const result = manager.recalculate();

        expect(result.value?.getTableCellSelection()).toEqual({
            tableId: 'table-1',
            anchorCellId: 'cell-1',
            headCellId: 'cell-4',
        });
        expect(manager.value?.getTableCellSelection()?.headCellId).toBe('cell-4');
    });

    it('keeps a table rectangle when toolbar hover revives its stale gap caret', () => {
        const { manager, table, c1, c4, tableHost } = createTableManager();
        const gap = document.createElement('span');
        gap.setAttribute('data-block-gap-side', 'before');
        gap.setAttribute('data-block-zero-space', 'true');
        gap.textContent = '\u200b';
        tableHost.prepend(gap);
        manager.setTableCellSelection(table, c1, c4);

        const nativeSelection = document.getSelection()!;
        const range = document.createRange();
        range.setStart(gap.firstChild!, 1);
        range.collapse(true);
        nativeSelection.addRange(range);

        expect(manager.recalculate().value?.getTableCellSelection()?.headCellId).toBe('cell-4');
        expect(nativeSelection.rangeCount).toBe(0);

        nativeSelection.addRange(range);
        (manager as any)._primaryPointerDown = true;
        expect(manager.recalculate().value?.getTableCellSelection()).toBeNull();
    });

    it('keeps a model-only table-cell selection when Safari leaks a range outside root', () => {
        const { manager, table, c1, c4, c1Host, rootHost, doc } = createTableManager();
        const outside = document.createElement('div');
        outside.setAttribute('data-selection-test-outside', 'true');
        const outsideText = document.createTextNode('outside');
        outside.appendChild(outsideText);
        document.body.appendChild(outside);
        manager.setTableCellSelection(table, c1, c4);
        rootHost.focus();
        const range = document.createRange();
        range.setStart(c1Host.firstChild!, 0);
        range.setEnd(outsideText, outsideText.length);
        const nativeSelection = document.getSelection()!;
        nativeSelection.removeAllRanges();
        nativeSelection.addRange(range);
        const normalizeRange = vi.spyOn(manager as any, '_normalizeRange');

        const result = manager.recalculate();

        expect(result.value?.getTableCellSelection()).toEqual({
            tableId: 'table-1',
            anchorCellId: 'cell-1',
            headCellId: 'cell-4',
        });
        expect(manager.value?.getTableCellSelection()?.headCellId).toBe('cell-4');
        expect(normalizeRange).not.toHaveBeenCalled();
        expect(nativeSelection.rangeCount).toBe(0);
        expect(doc.logger.warn).not.toHaveBeenCalled();
    });

    it('clears model-only table-cell selection when focus leaves the editor', () => {
        const { manager, table, c1, c4 } = createTableManager();
        const outsideButton = document.createElement('button');
        outsideButton.setAttribute('data-selection-test-outside', 'true');
        document.body.appendChild(outsideButton);

        manager.setTableCellSelection(table, c1, c4);
        outsideButton.focus();
        document.getSelection()?.removeAllRanges();
        const result = manager.recalculate();

        expect(result.value).toBeNull();
        expect(manager.value).toBeNull();
    });

    it('replays table-cell JSON as a model selection', () => {
        const { manager, table } = createTableManager();

        manager.replay({
            anchor: { blockId: 'cell-1', type: 'table-cell', tableId: 'table-1' },
            head: { blockId: 'cell-4', type: 'table-cell', tableId: 'table-1' },
            commonParent: 'table-1',
        });

        expect(manager.value?.getTableCellSelection()?.headCellId).toBe('cell-4');
        expect(document.getSelection()?.rangeCount).toBe(0);
        expect(manager.getSelectionRects()).toBeNull();
        expect(manager.getSelectedText()).toBe('A\tB\nC\tD');
        expect(table.confirmSelection).not.toHaveBeenCalled();
        expect(table.getCellsMatrixByCoordinates).not.toHaveBeenCalled();
        expect(manager.doc.getBlockById).not.toHaveBeenCalledWith('cell-2');
        expect(manager.doc.getBlockById).not.toHaveBeenCalledWith('cell-3');
    });

    it('clears a replayed table-cell selection when replaying null', () => {
        const { manager } = createTableManager();

        manager.replay({
            anchor: { blockId: 'cell-1', type: 'table-cell', tableId: 'table-1' },
            head: { blockId: 'cell-4', type: 'table-cell', tableId: 'table-1' },
            commonParent: 'table-1',
        });
        manager.replay(null);

        expect(manager.value).toBeNull();
        expect(document.getSelection()?.rangeCount).toBe(0);
    });
});

describe('SelectionManager placement-aware frame interaction', () => {
    function createHarness(absolute = false) {
        const rootHost = document.createElement('div');
        rootHost.dataset['blockId'] = 'root';
        const frameHost = document.createElement('div');
        frameHost.dataset['blockId'] = 'frame';
        const childHost = document.createElement('p');
        childHost.dataset['blockId'] = 'child';
        frameHost.appendChild(childHost);
        rootHost.appendChild(frameHost);
        document.body.appendChild(rootHost);

        const root = {
            id: 'root',
            flavour: 'root',
            nodeType: BlockNodeType.root,
            hostElement: rootHost,
        } as any;
        const frame = {
            id: 'frame',
            flavour: 'text-box',
            nodeType: BlockNodeType.block,
            hostElement: frameHost,
            parentBlock: root,
            parentId: root.id,
        } as any;
        const child = {
            id: 'child',
            flavour: 'paragraph',
            nodeType: BlockNodeType.editable,
            hostElement: childHost,
            parentBlock: frame,
            parentId: frame.id,
        } as any;
        const blocks = new Map([
            [root.id, root],
            [frame.id, frame],
            [child.id, child],
        ]);
        const doc = {
            root,
            event: { add() { }, bindHotkey() { } },
            afterInit() { },
            onDestroy$: new Subject<void>(),
            getBlockById: (id: string) => blocks.get(id),
            schemas: {
                get: (flavour: string) => ({
                    metadata: {
                        selectionInteraction: flavour === 'text-box'
                            ? { frame: 'selectable', editingBoundary: 'absolute' }
                            : undefined,
                    },
                }),
            },
            readonlyManager: { isReadonly: () => false },
            placement: { isInAbsoluteLayout: () => absolute },
            compareBlockPosition: () => 0,
            queryBlocksBetween: () => [],
            logger: { warn: vi.fn().mockName('warn') },
        } as any;
        const manager = new SelectionManager(doc);
        doc.selection = manager;

        return { manager, rootHost, frameHost, childHost, frame };
    }

    function pointerDown(target: Element): PointerEvent {
        const event = new PointerEvent('pointerdown', {
            button: 0,
            isPrimary: true,
            cancelable: true,
        });
        Object.defineProperty(event, 'target', { value: target });
        return event;
    }

    it('selects only the declared container frame, leaving descendant text native', () => {
        const h = createHarness();
        const selectBlock = vi.spyOn(h.manager, 'selectBlock').mockReturnValue(undefined);
        const frameEvent = pointerDown(h.frameHost);
        const childEvent = pointerDown(h.childHost);
        const frameHitTarget = document.createElement('span');
        frameHitTarget.setAttribute('data-bc-selection-interaction-frame', '');
        h.frameHost.appendChild(frameHitTarget);
        const frameHitEvent = pointerDown(frameHitTarget);
        const undecoratedWrapper = document.createElement('span');
        h.frameHost.appendChild(undecoratedWrapper);
        const wrapperEvent = pointerDown(undecoratedWrapper);
        const resizeHandle = document.createElement('button');
        resizeHandle.setAttribute('data-bc-selection-interaction-ignore', '');
        h.frameHost.appendChild(resizeHandle);
        const resizeEvent = pointerDown(resizeHandle);

        (h.manager as any)._handleSelectableFramePointerDown(frameEvent);
        (h.manager as any)._handleSelectableFramePointerDown(childEvent);
        (h.manager as any)._handleSelectableFramePointerDown(frameHitEvent);
        (h.manager as any)._handleSelectableFramePointerDown(wrapperEvent);
        (h.manager as any)._handleSelectableFramePointerDown(resizeEvent);

        expect(frameEvent.defaultPrevented).toBe(true);
        expect(childEvent.defaultPrevented).toBe(false);
        expect(frameHitEvent.defaultPrevented).toBe(true);
        expect(wrapperEvent.defaultPrevented).toBe(false);
        expect(resizeEvent.defaultPrevented).toBe(false);
        expect(selectBlock).toHaveBeenCalledTimes(2);
        expect(selectBlock).toHaveBeenCalledWith(h.frame);
        h.rootHost.remove();
    });

    it('projects whole-frame selection into the selected presentation class', () => {
        const h = createHarness();

        h.manager.selectBlock(h.frame);

        expect(h.manager.value?.isAllSelected).toBe(true);
        expect(h.frameHost.classList.contains('selected')).toBe(true);
        h.rootHost.remove();
    });

    it('enters editing from a direct frame double-click only while absolute', () => {
        const h = createHarness(true);
        const setCursorAtBlock = vi.spyOn(h.manager, 'setCursorAtBlock').mockReturnValue(undefined);
        const frameEvent = new MouseEvent('dblclick', {
            button: 0,
            cancelable: true,
        });
        Object.defineProperty(frameEvent, 'target', { value: h.frameHost });
        const childEvent = new MouseEvent('dblclick', {
            button: 0,
            cancelable: true,
        });
        Object.defineProperty(childEvent, 'target', { value: h.childHost });

        (h.manager as any)._handleClosedContainerDoubleClick(frameEvent);
        (h.manager as any)._handleClosedContainerDoubleClick(childEvent);

        expect(frameEvent.defaultPrevented).toBe(true);
        expect(childEvent.defaultPrevented).toBe(false);
        expect(setCursorAtBlock).toHaveBeenCalledTimes(1);
        expect(setCursorAtBlock).toHaveBeenCalledWith(h.frame, true);
        h.rootHost.remove();
    });

    it('keeps a relative frame double-click Mermaid-like', () => {
        const h = createHarness();
        const setCursorAtBlock = vi.spyOn(h.manager, 'setCursorAtBlock').mockReturnValue(undefined);
        const event = new MouseEvent('dblclick', {
            button: 0,
            cancelable: true,
        });
        Object.defineProperty(event, 'target', { value: h.frameHost });

        (h.manager as any)._handleClosedContainerDoubleClick(event);

        expect(event.defaultPrevented).toBe(false);
        expect(setCursorAtBlock).not.toHaveBeenCalled();
        h.rootHost.remove();
    });
});

describe('SelectionManager programmatic model-first writes', () => {
    function createProgrammaticManager(options?: {
        brokenMapperBlockId?: string;
        projectionFailures?: number;
    }) {
        document.getSelection()?.removeAllRanges();

        const rootHost = document.createElement('div');
        rootHost.setAttribute('data-block-id', 'model-root');
        rootHost.setAttribute('data-model-first-test', 'true');
        rootHost.setAttribute('contenteditable', 'true');
        const p1Host = document.createElement('p');
        const p2Host = document.createElement('p');
        p1Host.setAttribute('data-block-id', 'model-p1');
        p2Host.setAttribute('data-block-id', 'model-p2');
        const p1Text = document.createTextNode('hello');
        const p2Text = document.createTextNode('world');
        p1Host.appendChild(p1Text);
        p2Host.appendChild(p2Text);
        rootHost.append(p1Host, p2Host);
        document.body.appendChild(rootHost);

        let rootChildrenIds = ['model-p1', 'model-p2'];
        const childrenIdsRead = vi.fn().mockName('childrenIdsRead');
        const root = {
            id: 'model-root',
            nodeType: BlockNodeType.root,
            hostElement: rootHost,
            parentId: null,
            parentBlock: null,
            get childrenIds() {
                childrenIdsRead();
                return rootChildrenIds;
            },
            set childrenIds(value: string[]) {
                rootChildrenIds = value;
            },
            childrenLength: 2,
        } as any;
        let projectionFailures = options?.projectionFailures ?? Number.POSITIVE_INFINITY;
        const makeEditable = (id: string, hostElement: HTMLElement, textNode: Text, index: number) => ({
            id,
            flavour: 'paragraph',
            nodeType: BlockNodeType.editable,
            hostElement,
            containerElement: hostElement,
            parentId: root.id,
            parentBlock: root,
            childrenIds: [],
            childrenLength: 0,
            textLength: textNode.length,
            textContent: () => textNode.data,
            getIndexOfParent: () => index,
            runtime: {
                mapper: {
                    modelPointToDomPoint: (_container: HTMLElement, offset: number) => {
                        if (options?.brokenMapperBlockId === id && projectionFailures > 0) {
                            projectionFailures -= 1;
                            throw new Error(`mapper failed: ${id}`);
                        }
                        return { node: textNode, offset };
                    },
                },
            },
        });
        const p1 = makeEditable('model-p1', p1Host, p1Text, 0) as any;
        const p2 = makeEditable('model-p2', p2Host, p2Text, 1) as any;
        const blocks: Record<string, any> = {
            [root.id]: root,
            [p1.id]: p1,
            [p2.id]: p2,
        };
        const compareBlockPosition = vi.fn().mockName('compareBlockPosition').mockImplementation(() => {
            throw new Error('DOM block ordering must not be used');
        });
        const logger = { warn: vi.fn().mockName('warn') };
        const queryBlocksBetween = vi.fn().mockName('queryBlocksBetween').mockReturnValue([]);
        const doc = {
            root,
            event: { add() { }, bindHotkey() { } },
            afterInit() { },
            onDestroy$: new Subject<void>(),
            isEditable: (block: any) => block?.nodeType === BlockNodeType.editable,
            getBlockById: (id: string) => {
                const block = blocks[id];
                if (!block)
                    throw new Error(`missing block: ${id}`);
                return block;
            },
            compareBlockPosition,
            queryBlocksBetween,
            queryBlocksThroughPathDeeply: () => [],
            logger,
        };

        return {
            manager: new SelectionManager(doc as any),
            doc,
            root,
            p1,
            p2,
            p1Text,
            p2Text,
            logger,
            compareBlockPosition,
            childrenIdsRead,
            queryBlocksBetween,
        };
    }

    afterEach(() => {
        document.getSelection()?.removeAllRanges();
        document.querySelectorAll('[data-model-first-test]').forEach(element => element.remove());
        document.querySelectorAll('[data-projection-outside]').forEach(element => element.remove());
    });

    it('publishes a collapsed text model synchronously from setCursorAt', () => {
        const { manager, p1, p1Text } = createProgrammaticManager();

        manager.setCursorAt(p1, 2);

        expect(manager.value?.toJSON()).toEqual({
            anchor: { blockId: p1.id, type: 'text', offset: 2 },
            head: { blockId: p1.id, type: 'text', offset: 2 },
            commonParent: p1.id,
        });
        const range = document.getSelection()!.getRangeAt(0);
        expect(range.startContainer).toBe(p1Text);
        expect(range.startOffset).toBe(2);
    });

    it('creates and derives a selection from the model graph while endpoint components are unmounted', () => {
        const parentById: Record<string, string | null> = {
            'virtual-root': null,
            'virtual-p1': 'virtual-root',
            'virtual-p2': 'virtual-root',
        };
        const childrenById: Record<string, readonly string[]> = {
            'virtual-root': ['virtual-p1', 'virtual-p2'],
            'virtual-p1': [],
            'virtual-p2': [],
        };
        const getBlockById = vi.fn().mockName('getBlockById').mockImplementation(() => {
            throw new Error('component is unmounted');
        });
        const doc = {
            root: { id: 'virtual-root', hostElement: document.createElement('div') },
            event: { add() { }, bindHotkey() { } },
            afterInit() { },
            onDestroy$: new Subject<void>(),
            getBlockById,
            model: {
                exists: (blockId: string) => blockId in parentById,
                getParentId: (blockId: string) => parentById[blockId],
                getChildrenIds: (blockId: string) => childrenById[blockId] ?? [],
                getTextLength: (blockId: string) => blockId === 'virtual-p2' ? 5 : 4,
                queryBetween: () => [],
            },
            logger: { warn: vi.fn().mockName('warn') },
        };
        const manager = new SelectionManager(doc as any);

        const selection = manager.createSelection({
            anchor: { blockId: 'virtual-p1', type: 'text', offset: 1 },
            head: { blockId: 'virtual-p2', type: 'text', offset: 5 },
            commonParent: 'virtual-root',
        });

        expect(selection?.direction).toBe('forward');
        expect(selection?.firstBlockId).toBe('virtual-p1');
        expect(selection?.lastBlockId).toBe('virtual-p2');
        expect(selection?.isEndOfBlock).toBe(true);
        expect(getBlockById).not.toHaveBeenCalled();
    });

    it('canonicalizes a single legacy text range without losing its length', () => {
        const { manager, p1 } = createProgrammaticManager();

        const range = manager.setSelection({
            blockId: p1.id,
            type: 'text',
            index: 1,
            length: 3,
        });

        expect(manager.value?.toJSON()).toEqual({
            anchor: { blockId: p1.id, type: 'text', offset: 1 },
            head: { blockId: p1.id, type: 'text', offset: 4 },
            commonParent: p1.id,
        });
        expect(range).toBe(document.getSelection()!.getRangeAt(0));
    });

    it('canonicalizes cross-block legacy end length and orders from the model tree', () => {
        const { manager, p1, p2, compareBlockPosition } = createProgrammaticManager();

        manager.setSelection({ blockId: p1.id, type: 'text', index: 2, length: 0 }, { blockId: p2.id, type: 'text', index: 1, length: 2 });

        expect(manager.value?.direction).toBe('forward');
        expect(manager.value?.toJSON()).toEqual({
            anchor: { blockId: p1.id, type: 'text', offset: 2 },
            head: { blockId: p2.id, type: 'text', offset: 3 },
            commonParent: 'model-root',
        });
        expect(compareBlockPosition).not.toHaveBeenCalled();
    });

    it('resolves and validates one cross-block commit only once', () => {
        const { manager, p1, p2, childrenIdsRead, queryBlocksBetween } = createProgrammaticManager();

        manager.setSelection({ blockId: p1.id, type: 'text', offset: 1, block: p1 }, { blockId: p2.id, type: 'text', offset: 2, block: p2 });

        expect(childrenIdsRead).toHaveBeenCalledTimes(1);
        expect(queryBlocksBetween).toHaveBeenCalledTimes(1);

        childrenIdsRead.mockClear();
        queryBlocksBetween.mockClear();
        expect(manager.value?.start.blockId).toBe(p1.id);
        expect(manager.value?.end.blockId).toBe(p2.id);
        expect(manager.value?.direction).toBe('forward');
        expect(childrenIdsRead).not.toHaveBeenCalled();
        expect(queryBlocksBetween).not.toHaveBeenCalled();
    });

    it('normalizes reversed legacy ranges to forward anchor and head', () => {
        const { manager, p1, p2 } = createProgrammaticManager();

        manager.setSelection({ blockId: p2.id, type: 'text', index: 2, length: 1 }, { blockId: p1.id, type: 'text', index: 1, length: 2 });

        expect(manager.value?.direction).toBe('forward');
        expect(manager.value?.toJSON()).toEqual({
            anchor: { blockId: p1.id, type: 'text', offset: 3 },
            head: { blockId: p2.id, type: 'text', offset: 2 },
            commonParent: 'model-root',
        });
    });

    it('preserves reversed intent for current selection points', () => {
        const { manager, p1, p2 } = createProgrammaticManager();

        manager.setSelection({ blockId: p2.id, type: 'text', offset: 2, block: p2 }, { blockId: p1.id, type: 'text', offset: 3, block: p1 });

        expect(manager.value?.direction).toBe('backward');
        expect(manager.value?.toJSON()).toEqual({
            anchor: { blockId: p2.id, type: 'text', offset: 2 },
            head: { blockId: p1.id, type: 'text', offset: 3 },
            commonParent: 'model-root',
        });
    });

    it('extends from the canonical anchor and replaces only the head', () => {
        const { manager, p1, p2 } = createProgrammaticManager();
        manager.setCursorAt(p1, 3);

        manager.extendTo(p2, 2);

        expect(manager.value?.toJSON()).toEqual({
            anchor: { blockId: p1.id, type: 'text', offset: 3 },
            head: { blockId: p2.id, type: 'text', offset: 2 },
            commonParent: 'model-root',
        });
    });

    it('uses the model-first cursor path for editable setCursorAtBlock', () => {
        const { manager, p1 } = createProgrammaticManager();

        manager.setCursorAtBlock(p1, false, false);

        expect(manager.value?.toJSON()).toEqual({
            anchor: { blockId: p1.id, type: 'text', offset: p1.textLength },
            head: { blockId: p1.id, type: 'text', offset: p1.textLength },
            commonParent: p1.id,
        });
    });

    it('publishes the model before applying the derived native range', () => {
        const { manager, p1 } = createProgrammaticManager();
        const nativeSelection = document.getSelection()!;
        const originalAddRange = nativeSelection.addRange.bind(nativeSelection);
        const valuesDuringAddRange: Array<BlockSelection | null> = [];
        vi.spyOn(nativeSelection, 'addRange').mockImplementation((range: Range) => {
            valuesDuringAddRange.push(manager.value);
            originalAddRange(range);
        });

        manager.setCursorAt(p1, 1);

        expect(valuesDuringAddRange[0]?.toJSON()).toEqual({
            anchor: { blockId: p1.id, type: 'text', offset: 1 },
            head: { blockId: p1.id, type: 'text', offset: 1 },
            commonParent: p1.id,
        });
    });

    it('keeps the canonical state and retries when DOM projection fails transiently', () => {
        const callbacks: FrameRequestCallback[] = [];
        const rafSpy = (window.requestAnimationFrame as any).and
            ? window.requestAnimationFrame as Mock
            : vi.spyOn(window, 'requestAnimationFrame').mockReturnValue(undefined as any);
        rafSpy.mockImplementation((callback: FrameRequestCallback) => {
            callbacks.push(callback);
            return callbacks.length;
        });
        const { manager, root, p1, p1Text, logger } = createProgrammaticManager({
            brokenMapperBlockId: 'model-p1',
            projectionFailures: 1,
        });

        expect(() => manager.setCursorAt(p1, 1)).not.toThrow();

        expect(manager.value?.toJSON()).toEqual({
            anchor: { blockId: p1.id, type: 'text', offset: 1 },
            head: { blockId: p1.id, type: 'text', offset: 1 },
            commonParent: p1.id,
        });
        expect(document.activeElement).toBe(root.hostElement);
        expect(document.getSelection()?.rangeCount).toBe(0);
        expect(callbacks.length).toBe(1);
        expect(logger.warn).not.toHaveBeenCalled();

        callbacks.shift()!(performance.now());

        const range = document.getSelection()!.getRangeAt(0);
        expect(range.startContainer).toBe(p1Text);
        expect(range.startOffset).toBe(1);
        expect(manager.value?.start.blockId).toBe(p1.id);
    });

    it('keeps an undo-style replay snapshot while its DOM projection is pending', () => {
        const callbacks: FrameRequestCallback[] = [];
        const rafSpy = (window.requestAnimationFrame as any).and
            ? window.requestAnimationFrame as Mock
            : vi.spyOn(window, 'requestAnimationFrame').mockReturnValue(undefined as any);
        rafSpy.mockImplementation((callback: FrameRequestCallback) => {
            callbacks.push(callback);
            return callbacks.length;
        });
        const { manager, p1, p1Text } = createProgrammaticManager({
            brokenMapperBlockId: 'model-p1',
            projectionFailures: 1,
        });
        const snapshot = {
            anchor: { blockId: p1.id, type: 'text' as const, offset: 3 },
            head: { blockId: p1.id, type: 'text' as const, offset: 3 },
            commonParent: p1.id,
        };

        manager.replay(snapshot);

        expect(manager.value?.toJSON()).toEqual(snapshot);
        expect(document.getSelection()?.rangeCount).toBe(0);

        callbacks.shift()!(performance.now());

        expect(manager.value?.toJSON()).toEqual(snapshot);
        const range = document.getSelection()!.getRangeAt(0);
        expect(range.startContainer).toBe(p1Text);
        expect(range.startOffset).toBe(3);
    });

    it('cancels a stale projection retry after a newer selection is committed', () => {
        const callbacks = new Map<number, FrameRequestCallback>();
        let nextFrame = 0;
        const rafSpy = (window.requestAnimationFrame as any).and
            ? window.requestAnimationFrame as Mock
            : vi.spyOn(window, 'requestAnimationFrame').mockReturnValue(undefined as any);
        rafSpy.mockImplementation((callback: FrameRequestCallback) => {
            const frame = ++nextFrame;
            callbacks.set(frame, callback);
            return frame;
        });
        const cancelRafSpy = (window.cancelAnimationFrame as any).and
            ? window.cancelAnimationFrame as Mock
            : vi.spyOn(window, 'cancelAnimationFrame').mockReturnValue(undefined);
        cancelRafSpy.mockImplementation((frame: number) => callbacks.delete(frame));
        const { manager, p1, p2, p2Text } = createProgrammaticManager({
            brokenMapperBlockId: 'model-p1',
            projectionFailures: 1,
        });

        manager.setCursorAt(p1, 1);
        expect(callbacks.size).toBe(1);

        manager.setCursorAt(p2, 2);

        expect(cancelRafSpy).toHaveBeenCalledTimes(1);

        expect(cancelRafSpy).toHaveBeenCalledWith(1);
        expect(callbacks.size).toBe(0);
        expect(manager.value?.toJSON()).toEqual({
            anchor: { blockId: p2.id, type: 'text', offset: 2 },
            head: { blockId: p2.id, type: 'text', offset: 2 },
            commonParent: p2.id,
        });
        const range = document.getSelection()!.getRangeAt(0);
        expect(range.startContainer).toBe(p2Text);
        expect(range.startOffset).toBe(2);
    });

    it('does not steal focus back when the user focuses outside before a retry', () => {
        const callbacks: FrameRequestCallback[] = [];
        const rafSpy = (window.requestAnimationFrame as any).and
            ? window.requestAnimationFrame as Mock
            : vi.spyOn(window, 'requestAnimationFrame').mockReturnValue(undefined as any);
        rafSpy.mockImplementation((callback: FrameRequestCallback) => {
            callbacks.push(callback);
            return callbacks.length;
        });
        const { manager, p1 } = createProgrammaticManager({
            brokenMapperBlockId: 'model-p1',
            projectionFailures: 1,
        });
        const outside = document.createElement('button');
        outside.setAttribute('data-projection-outside', 'true');
        document.body.appendChild(outside);

        manager.setCursorAt(p1, 1);
        outside.focus();
        callbacks.shift()!(performance.now());

        expect(document.activeElement).toBe(outside);
        expect(document.getSelection()?.rangeCount).toBe(0);
        expect(manager.value?.start.blockId).toBe(p1.id);
    });

    it('keeps the model and focus when projection retries are exhausted', () => {
        const callbacks: FrameRequestCallback[] = [];
        const rafSpy = (window.requestAnimationFrame as any).and
            ? window.requestAnimationFrame as Mock
            : vi.spyOn(window, 'requestAnimationFrame').mockReturnValue(undefined as any);
        rafSpy.mockImplementation((callback: FrameRequestCallback) => {
            callbacks.push(callback);
            return callbacks.length;
        });
        const { manager, root, p1, logger } = createProgrammaticManager({ brokenMapperBlockId: 'model-p1' });

        manager.setCursorAt(p1, 1);
        while (callbacks.length) {
            callbacks.shift()!(performance.now());
        }

        expect(manager.value?.toJSON()).toEqual({
            anchor: { blockId: p1.id, type: 'text', offset: 1 },
            head: { blockId: p1.id, type: 'text', offset: 1 },
            commonParent: p1.id,
        });
        expect(document.activeElement).toBe(root.hostElement);
        expect(document.getSelection()?.rangeCount).toBe(0);
        expect(logger.warn).toHaveBeenCalledTimes(1);
        expect(logger.warn).toHaveBeenCalledWith('selectionProjectionRetryError: ', expect.any(Error));
    });

    it('rejects replay endpoints that are live but disconnected in the model tree', () => {
        const { manager, root, p1, p2 } = createProgrammaticManager();
        root.childrenIds = [p1.id];
        root.childrenLength = 1;

        manager.replay({
            anchor: { blockId: p1.id, type: 'text', offset: 1 },
            head: { blockId: p2.id, type: 'text', offset: 2 },
            commonParent: root.id,
        });

        expect(manager.value).toBeNull();
        expect(document.getSelection()?.rangeCount).toBe(0);
    });
});

describe('SelectionManager projection mount coordination', () => {
    function deferred<T = void>() {
        let resolve!: (value: T | PromiseLike<T>) => void;
        let reject!: (reason?: unknown) => void;
        const promise = new Promise<T>((resolvePromise, rejectPromise) => {
            resolve = resolvePromise;
            reject = rejectPromise;
        });
        return { promise, resolve, reject };
    }

    function createProjectionMountManager(needsVirtualSelectionPaintReset = false) {
        document.getSelection()?.removeAllRanges();

        const rootHost = document.createElement('div');
        rootHost.setAttribute('data-block-id', 'virtual-root');
        rootHost.setAttribute('data-projection-mount-test', 'true');
        rootHost.setAttribute('contenteditable', 'true');
        document.body.appendChild(rootHost);

        const childrenById: Record<string, readonly string[]> = {
            'virtual-root': ['virtual-p0', 'virtual-callout', 'virtual-p1', 'virtual-p2'],
            'virtual-p0': [],
            'virtual-callout': [],
            'virtual-p1': [],
            'virtual-p2': [],
        };
        const parentById: Record<string, string | null> = {
            'virtual-root': null,
            'virtual-p0': 'virtual-root',
            'virtual-callout': 'virtual-root',
            'virtual-p1': 'virtual-root',
            'virtual-p2': 'virtual-root',
        };
        const root = {
            id: 'virtual-root',
            nodeType: BlockNodeType.root,
            hostElement: rootHost,
            parentId: null,
            parentBlock: null,
            childrenIds: childrenById['virtual-root'],
            childrenLength: childrenById['virtual-root'].length,
        } as any;
        const mountedBlocks = new Map<string, any>();
        const mountedTextNodes = new Map<string, Text>();
        const eventStreams = new Map<string, Subject<Event>>();
        const frames = new Map<number, FrameRequestCallback>();
        let nextFrame = 0;
        const surface = {
            needsVirtualSelectionPaintReset,
            ownerDocument: document,
            getActiveElement: (): Element | null => rootHost,
            getNativeSelection: () => document.getSelection(),
            clearNativeSelection: () => document.getSelection()?.removeAllRanges(),
            createRange: () => document.createRange(),
            focusRoot: vi.fn().mockName('focusRoot'),
            focusEditingHost: vi.fn().mockName('focusEditingHost'),
            hasEditorFocus: () => true,
            isFocusDropped: () => false,
            isRootConnected: () => true,
            ownsNativeSelection: () => false,
            requestFrame: (callback: FrameRequestCallback) => {
                const frame = ++nextFrame;
                frames.set(frame, callback);
                return frame;
            },
            cancelFrame: (frame: number) => {
                frames.delete(frame);
            },
            getElementRect: (element: Element) => element.getBoundingClientRect(),
            getRangeRect: (range: Range) => range.getBoundingClientRect(),
            getRangeRects: (range: Range) => range.getClientRects(),
        };
        const onDestroy$ = new Subject<void>();
        const onTextUpdate$ = new Subject<any>();
        const onChildrenUpdate$ = new Subject<any>();
        const logger = { warn: vi.fn().mockName('warn') };
        const doc = {
            root,
            crud: {
                onTextUpdate$,
                onChildrenUpdate$,
            },
            event: {
                add() { },
                bindHotkey() { },
                status: { isComposing: false, isSelecting: false },
                customListen(_target: EventTarget, eventName: string) {
                    let stream = eventStreams.get(eventName);
                    if (!stream) {
                        stream = new Subject<Event>();
                        eventStreams.set(eventName, stream);
                    }
                    return stream;
                },
            },
            afterInit() { },
            onDestroy$,
            model: {
                exists: (blockId: string) => blockId in parentById,
                getParentId: (blockId: string) => parentById[blockId] ?? null,
                getChildrenIds: (blockId: string) => childrenById[blockId] ?? [],
                getPath: (blockId: string) => blockId === root.id
                    ? [root.id]
                    : blockId in parentById ? [root.id, blockId] : null,
                getTextLength: (blockId: string) => blockId.startsWith('virtual-p') ? 8 : 0,
                queryBetween: () => [],
            },
            vm: {
                isMounted: (blockId: string) => blockId === root.id ||
                    !!mountedBlocks.get(blockId)?.hostElement.isConnected,
            },
            getBlockById: (blockId: string) => {
                if (blockId === root.id)
                    return root;
                const mounted = mountedBlocks.get(blockId);
                if (mounted)
                    return mounted;
                throw new Error(`component is unmounted: ${blockId}`);
            },
            queryBlocksBetween: () => [],
            queryBlocksThroughPathDeeply: () => [],
            logger,
        };

        const mountEditable = (blockId: string) => {
            const hostElement = document.createElement('p');
            hostElement.setAttribute('data-block-id', blockId);
            const textNode = document.createTextNode('mounted text');
            hostElement.appendChild(textNode);
            rootHost.appendChild(hostElement);
            const block = {
                id: blockId,
                flavour: 'paragraph',
                nodeType: BlockNodeType.editable,
                hostElement,
                containerElement: hostElement,
                parentId: root.id,
                parentBlock: root,
                childrenIds: [],
                childrenLength: 0,
                textLength: textNode.length,
                textContent: () => textNode.data,
                runtime: {
                    mapper: {
                        modelPointToDomPoint: (_container: HTMLElement, offset: number) => ({
                            node: textNode,
                            offset,
                        }),
                    },
                },
            };
            mountedBlocks.set(blockId, block);
            mountedTextNodes.set(blockId, textNode);
            return block;
        };

        return {
            manager: new SelectionManager(doc as any, surface as any),
            frames,
            onDestroy$,
            onTextUpdate$,
            onChildrenUpdate$,
            logger,
            mountEditable,
            mountedTextNodes,
            rootHost,
            doc,
            surface,
            dispatchSelectionChange: () => {
                eventStreams.get('selectionchange')?.next(new Event('selectionchange'));
            },
        };
    }

    function registerMountAdapter(manager: SelectionManager, adapter: {
        ensureMounted(blockIds: readonly string[], signal: AbortSignal): void | Promise<void>;
    }): () => void {
        const register = (manager as any).registerProjectionMountAdapter;
        expect(typeof register).toBe('function');
        return typeof register === 'function'
            ? register.call(manager, adapter)
            : () => { };
    }

    afterEach(() => {
        document.getSelection()?.removeAllRanges();
        document.querySelectorAll('[data-projection-mount-test]').forEach(element => element.remove());
    });

    for (const superseded of [false, true]) {
        it(`restores a resolvable history bookmark through delayed inline projection (superseded=${superseded})`, () => {
            const { manager, mountEditable, mountedTextNodes, doc, frames, onDestroy$, logger } = createProjectionMountManager();
            const block = mountEditable('virtual-p1');
            const textNode = mountedTextNodes.get(block.id)!;
            const yDoc = new Y.Doc();
            const yText = yDoc.getText(block.id);
            yText.insert(0, textNode.data);
            Object.assign(doc, { yDoc, isEditable: (candidate: any) => candidate?.nodeType === BlockNodeType.editable });
            Object.defineProperty(block, 'yText', { value: yText });
            // Reuse the mounted-view fixture while retaining real DOM normalization
            // and a real Y.RelativePosition for the history resolver.
            Object.setPrototypeOf(block, EditableBlockComponent.prototype);
            Object.assign(block.runtime.mapper, {
                domPointToModelPoint: (_container: HTMLElement, node: Node, offset: number) => {
                    if (node !== textNode)
                        throw new Error('unexpected native history endpoint');
                    return offset;
                },
            });
            const snapshot = {
                anchor: { blockId: block.id, type: 'text' as const, offset: 3 },
                head: { blockId: block.id, type: 'text' as const, offset: 3 },
                commonParent: block.id,
            };
            const bookmark = captureRelativeSelectionBookmark(manager.createSelection(snapshot), doc as any);
            expect(bookmark).not.toBeNull();
            const mapper = block.runtime.mapper;
            const original = mapper.modelPointToDomPoint;
            let ready = false;
            vi.spyOn(mapper, 'modelPointToDomPoint').mockImplementation((container, offset) => {
                if (!ready)
                    throw new Error('inline view is not ready');
                return original(container, offset);
            });
            try {
                manager.restoreBookmark(bookmark);

                expect(manager.value?.toJSON()).toEqual(snapshot);
                expect((manager as any)._isDomProjectionPending(snapshot)).toBe(true);
                expect(document.getSelection()?.rangeCount).toBe(0);
                expect(frames.size).toBeGreaterThan(0);

                let expected = snapshot;
                let expectedTextNode = textNode;
                if (superseded) {
                    const newer = mountEditable('virtual-p2');
                    manager.setCursorAt(newer as any, 2);
                    expected = {
                        anchor: { blockId: newer.id, type: 'text', offset: 2 },
                        head: { blockId: newer.id, type: 'text', offset: 2 },
                        commonParent: newer.id,
                    };
                    expectedTextNode = mountedTextNodes.get(newer.id)!;
                }
                ready = true;
                for (const [id, callback] of [...frames]) {
                    if (frames.delete(id))
                        callback(0);
                }

                expect(manager.value?.toJSON()).toEqual(expected);
                expect((manager as any)._isDomProjectionPending(snapshot)).toBe(false);
                const native = document.getSelection()!;
                expect(native.isCollapsed).toBe(true);
                expect(native.anchorNode).toBe(expectedTextNode);
                expect(native.focusNode).toBe(expectedTextNode);
                expect(native.anchorOffset).toBe(expected.anchor.offset);
                expect(native.focusOffset).toBe(expected.head.offset);
                expect(frames.size).toBe(0);
                expect(logger.warn).not.toHaveBeenCalled();
            }
            finally {
                onDestroy$.next();
                yDoc.destroy();
            }
        });
    }

    for (const reveal of [true, false]) {
        it(`preserves reveal=${reveal} when a new paragraph DOM projection is delayed`, () => {
            const { manager, mountEditable, doc, frames, onDestroy$ } = createProjectionMountManager();
            const block = mountEditable('virtual-p1');
            (doc as any).isEditable = () => true;
            const mapper = block.runtime.mapper;
            const original = mapper.modelPointToDomPoint;
            let ready = false;
            vi.spyOn(mapper, 'modelPointToDomPoint').mockImplementation((container, offset) => {
                if (!ready)
                    throw new Error('inline view is not ready');
                return original(container, offset);
            });
            const scroll = vi.spyOn(manager, 'scrollSelectionIntoView').mockReturnValue(undefined);
            try {
                manager.setCursorAtBlock(block as any, true, reveal);
                expect(scroll).not.toHaveBeenCalled();
                expect(manager.value?.head.blockId).toBe(block.id);
                ready = true;
                const pending = [...frames.values()];
                frames.clear();
                pending.forEach(callback => callback(0));
                expect(document.getSelection()?.rangeCount).toBe(1);
                expect(vi.mocked(scroll).mock.calls.length).toBe(reveal ? 1 : 0);
            }
            finally {
                onDestroy$.next();
            }
        });
    }

    it('mounts the endpoint neighborhood before broadcasting an offscreen boundary selection', () => {
        const { manager, mountEditable, mountedTextNodes } = createProjectionMountManager();
        const ensureViewMounted = vi.fn().mockName('ensureViewMounted').mockImplementation((blockIds: readonly string[]) => {
            blockIds.forEach(blockId => {
                if (blockId.startsWith('virtual-p') && !mountedTextNodes.has(blockId)) {
                    mountEditable(blockId);
                }
            });
        });
        (manager as any).doc.virtualization = { ensureViewMounted };
        let firstEndpointMountedWhenPublished = false;
        manager.changeObserve().subscribe(selection => {
            if (!selection)
                return;
            const firstSelectedId = selection.getBoundarySelectedChildIds()?.[0];
            firstEndpointMountedWhenPublished = !!firstSelectedId && mountedTextNodes.has(firstSelectedId);
        });

        manager.replay({
            anchor: { blockId: 'virtual-root', type: 'boundary', index: 2 },
            head: { blockId: 'virtual-root', type: 'boundary', index: 3 },
            commonParent: 'virtual-root',
        });

        expect(ensureViewMounted).toHaveBeenCalledTimes(1);

        expect(ensureViewMounted).toHaveBeenCalledWith([
            'virtual-root',
            'virtual-p1',
            'virtual-callout',
            'virtual-p2',
        ]);
        expect(firstEndpointMountedWhenPublished).toBe(true);
        expect(manager.value?.firstBlock.id).toBe('virtual-p1');
    });

    it('requests only boundary neighbours when the parent is a sparse placement layer', () => {
        const { manager, doc } = createProjectionMountManager();
        (doc.model as any).getFlavour = () => 'placement-layout';
        const ids = (manager as any)._projectionMountTargetIds({
            start: { blockId: 'virtual-root', type: 'boundary', index: 2 },
            end: { blockId: 'virtual-root', type: 'boundary', index: 3 },
        });
        expect(ids).toEqual(['virtual-p1', 'virtual-callout', 'virtual-p2']);
    });

    it('projects a full-document boundary range identically on the first and second replay', () => {
        const { manager, mountEditable, mountedTextNodes, rootHost } = createProjectionMountManager();
        const ensureViewMounted = vi.fn().mockName('ensureViewMounted').mockImplementation((blockIds: readonly string[]) => {
            blockIds.forEach(blockId => {
                if (blockId.startsWith('virtual-p') && !mountedTextNodes.has(blockId)) {
                    mountEditable(blockId);
                }
            });
        });
        (manager as any).doc.virtualization = { enabled: true, ensureViewMounted };
        const fullSelection = {
            anchor: { blockId: 'virtual-root', type: 'boundary' as const, index: 0 },
            head: { blockId: 'virtual-root', type: 'boundary' as const, index: 4 },
            commonParent: 'virtual-root',
        };

        manager.replay(fullSelection);
        const first = document.getSelection()!.getRangeAt(0).cloneRange();
        manager.replay(fullSelection);
        const second = document.getSelection()!.getRangeAt(0);

        expect(ensureViewMounted).toHaveBeenCalledTimes(1);
        expect(ensureViewMounted).toHaveBeenCalledWith([
            'virtual-root',
            'virtual-p0',
            'virtual-p2',
        ]);
        const firstText = mountedTextNodes.get('virtual-p0')!;
        const lastText = mountedTextNodes.get('virtual-p2')!;
        expect(first.startContainer).toBe(firstText);
        expect(first.startOffset).toBe(0);
        expect(first.endContainer).toBe(lastText);
        expect(first.endOffset).toBe(lastText.length);
        expect(second.startContainer).toBe(first.startContainer);
        expect(second.startOffset).toBe(first.startOffset);
        expect(second.endContainer).toBe(first.endContainer);
        expect(second.endOffset).toBe(first.endOffset);

        const transientMiddle = document.createElement('div');
        rootHost.insertBefore(transientMiddle, lastText.parentElement);
        const liveRange = document.getSelection()!.getRangeAt(0);
        expect(liveRange.startContainer).toBe(firstText);
        expect(liveRange.startOffset).toBe(0);
        expect(liveRange.endContainer).toBe(lastText);
        expect(liveRange.endOffset).toBe(lastText.length);
        transientMiddle.remove();
        expect(liveRange.startContainer).toBe(firstText);
        expect(liveRange.endContainer).toBe(lastText);
    });

    it('reprojects a full-document boundary range after the mounted window changes', () => {
        const { manager, mountEditable, mountedTextNodes, rootHost, doc } = createProjectionMountManager();
        const viewChange$ = new Subject<{
            mountedRootIds: readonly string[];
        }>();
        const ensureViewMounted = vi.fn().mockName('ensureViewMounted').mockImplementation((blockIds: readonly string[]) => {
            blockIds.forEach(blockId => {
                if (blockId.startsWith('virtual-p') && !mountedTextNodes.has(blockId)) {
                    mountEditable(blockId);
                }
            });
        });
        (doc as any).virtualization = { enabled: true, ensureViewMounted, viewChange$ };
        (manager as any)._bindEvents(doc.root);

        const fullSelection = {
            anchor: { blockId: 'virtual-root', type: 'boundary' as const, index: 0 },
            head: { blockId: 'virtual-root', type: 'boundary' as const, index: 4 },
            commonParent: 'virtual-root',
        };
        manager.replay(fullSelection);

        const nativeSelection = document.getSelection()!;
        const wrongRange = document.createRange();
        const lastText = mountedTextNodes.get('virtual-p2')!;
        wrongRange.setStart(lastText, 1);
        wrongRange.collapse(true);
        nativeSelection.removeAllRanges();
        nativeSelection.addRange(wrongRange);
        const applyDomRange = vi.spyOn(manager as any, '_applyDomRange');
        doc.event.status.isSelecting = true;

        viewChange$.next({ mountedRootIds: ['virtual-p0', 'virtual-p2'] });

        expect(applyDomRange).toHaveBeenCalledTimes(1);
        const repaired = nativeSelection.getRangeAt(0);
        expect(repaired.startContainer).toBe(mountedTextNodes.get('virtual-p0')!);
        expect(repaired.startOffset).toBe(0);
        expect(repaired.endContainer).toBe(lastText);
        expect(repaired.endOffset).toBe(lastText.length);
        expect(manager.value?.toJSON()).toEqual(fullSelection);
        doc.onDestroy$.next();
    });

    function createVirtualPaintManager(backward = false) {
        const fixture = createProjectionMountManager(true);
        const { manager, doc, frames, mountEditable } = fixture;
        const viewChange$ = new Subject<{
            mountedRootIds: readonly string[];
        }>();
        mountEditable('virtual-p0');
        mountEditable('virtual-p2');
        (doc as any).virtualization = {
            enabled: true, ensureViewMounted() { }, viewChange$,
        };
        (manager as any)._bindEvents(doc.root);
        const start = { blockId: 'virtual-p0', type: 'text' as const, offset: 2 };
        const end = { blockId: 'virtual-p2', type: 'text' as const, offset: 7 };
        const selection = {
            anchor: backward ? end : start,
            head: backward ? start : end,
            commonParent: 'virtual-root',
        };
        manager.replay(selection);
        const changeView = () => viewChange$.next({ mountedRootIds: ['virtual-p0', 'virtual-p2'] });
        const paint = () => {
            const callbacks = [...frames.values()];
            frames.clear();
            callbacks.forEach(callback => callback(performance.now()));
        };
        return { ...fixture, selection, changeView, paint };
    }

    for (const backward of [false, true]) {
        it(`refreshes virtual native paint without publishing or reversing the ${backward ? 'backward' : 'forward'} model range`, () => {
            const { manager, doc, frames, selection, changeView, paint, dispatchSelectionChange, mountedTextNodes } = createVirtualPaintManager(backward);
            const publish = vi.spyOn(manager.selectionChange$, 'next');
            changeView();
            changeView();
            expect(frames.size).toBe(1);
            paint();
            expect(document.getSelection()!.rangeCount).toBe(0);
            dispatchSelectionChange();
            expect(manager.value!.toJSON()).toEqual(selection);
            paint();
            const native = document.getSelection()!;
            expect(native.anchorNode).toBe(mountedTextNodes.get(selection.anchor.blockId)!);
            expect(native.anchorOffset).toBe(selection.anchor.offset);
            expect(native.focusNode).toBe(mountedTextNodes.get(selection.head.blockId)!);
            expect(native.focusOffset).toBe(selection.head.offset);
            expect(publish).not.toHaveBeenCalled();
            expect(frames.size).toBe(0);
            doc.onDestroy$.next();
        });
    }

    it('cancels the old paint repair when a new caret replaces the model range', () => {
        const { manager, doc, frames, changeView, paint, mountedTextNodes } = createVirtualPaintManager();
        changeView();
        paint();
        manager.replay({
            anchor: { blockId: 'virtual-p0', type: 'text', offset: 1 },
            head: { blockId: 'virtual-p0', type: 'text', offset: 1 },
            commonParent: 'virtual-p0',
        });
        paint();
        expect(frames.size).toBe(0);
        expect(document.getSelection()!.isCollapsed).toBe(true);
        expect(document.getSelection()!.anchorNode).toBe(mountedTextNodes.get('virtual-p0')!);
        expect(document.getSelection()!.anchorOffset).toBe(1);
        changeView();
        expect(frames.size).toBe(0);
        doc.onDestroy$.next();
    });

    for (const eventName of ['keydown', 'beforeinput', 'compositionstart', 'mousedown']) {
        for (const alreadyCleared of [false, true]) {
            it(`restores native endpoints before ${eventName} (cleared=${alreadyCleared})`, () => {
                const { doc, manager, rootHost, frames, selection, changeView, paint } = createVirtualPaintManager();
                changeView();
                if (alreadyCleared)
                    paint();
                expect(document.getSelection()!.rangeCount).toBe(alreadyCleared ? 0 : 1);
                const event = eventName === 'mousedown'
                    ? new MouseEvent(eventName, { bubbles: true, button: 0 })
                    : new Event(eventName, { bubbles: true });
                rootHost.dispatchEvent(event);
                expect(document.getSelection()!.rangeCount).toBe(1);
                expect(manager.value!.toJSON()).toEqual(selection);
                expect(frames.size).toBe(0);
                doc.onDestroy$.next();
            });
        }
    }

    it('does not reset paint during composition or restore over external focus', () => {
        const { doc, surface, frames, changeView, paint } = createVirtualPaintManager();
        doc.event.status.isComposing = true;
        changeView();
        expect(frames.size).toBe(0);
        doc.event.status.isComposing = false;
        changeView();
        paint();
        surface.hasEditorFocus = () => false;
        surface.getActiveElement = () => document.body;
        paint();
        expect(document.getSelection()!.rangeCount).toBe(0);
        expect(frames.size).toBe(0);
        doc.onDestroy$.next();
    });

    it('restores readonly native selection while the unfocusable root keeps focus on body', () => {
        const { doc, surface, selection, manager, changeView, paint } = createVirtualPaintManager();
        surface.getActiveElement = () => document.body;
        surface.hasEditorFocus = () => false;
        surface.ownsNativeSelection = () => !!document.getSelection()?.rangeCount;
        changeView();
        paint();
        expect(document.getSelection()!.rangeCount).toBe(0);
        paint();
        expect(document.getSelection()!.rangeCount).toBe(1);
        expect(manager.value!.toJSON()).toEqual(selection);
        doc.onDestroy$.next();
    });

    it('does not overwrite a new native selection even if focus has not changed', () => {
        const { doc, changeView, paint, mountedTextNodes } = createVirtualPaintManager();
        changeView();
        paint();
        const native = document.getSelection()!;
        const range = document.createRange();
        range.setStart(mountedTextNodes.get('virtual-p0')!, 1);
        range.collapse(true);
        native.addRange(range);
        paint();
        expect(native.isCollapsed).toBe(true);
        expect(native.anchorOffset).toBe(1);
        doc.onDestroy$.next();
    });

    it('cancels pending virtual paint work on destruction', () => {
        const { doc, frames, changeView, paint } = createVirtualPaintManager();
        changeView();
        paint();
        doc.onDestroy$.next();
        expect(frames.size).toBe(0);
        paint();
        expect(document.getSelection()!.rangeCount).toBe(0);
    });

    it('retries when Chrome silently rejects a range during virtual reprojection', () => {
        const { manager, mountEditable, mountedTextNodes, frames, doc, } = createProjectionMountManager();
        const viewChange$ = new Subject<{
            mountedRootIds: readonly string[];
        }>();
        const ensureViewMounted = vi.fn().mockName('ensureViewMounted').mockImplementation((blockIds: readonly string[]) => {
            blockIds.forEach(blockId => {
                if (blockId.startsWith('virtual-p') && !mountedTextNodes.has(blockId)) {
                    mountEditable(blockId);
                }
            });
        });
        (doc as any).virtualization = { enabled: true, ensureViewMounted, viewChange$ };
        (manager as any)._bindEvents(doc.root);

        const fullSelection = {
            anchor: { blockId: 'virtual-root', type: 'boundary' as const, index: 0 },
            head: { blockId: 'virtual-root', type: 'boundary' as const, index: 4 },
            commonParent: 'virtual-root',
        };
        manager.replay(fullSelection);

        const nativeSelection = document.getSelection()!;
        const originalAddRange = nativeSelection.addRange.bind(nativeSelection);
        let rejectNextRange = true;
        vi.spyOn(nativeSelection, 'addRange').mockImplementation((range: Range) => {
            if (rejectNextRange) {
                rejectNextRange = false;
                return;
            }
            originalAddRange(range);
        });

        viewChange$.next({ mountedRootIds: ['virtual-p0', 'virtual-p2'] });

        expect(manager.value?.toJSON()).toEqual(fullSelection);
        expect(nativeSelection.rangeCount).toBe(0);
        expect(frames.size).toBe(1);

        const [retry] = frames.values();
        retry(performance.now());

        expect(manager.value?.toJSON()).toEqual(fullSelection);
        const repaired = nativeSelection.getRangeAt(0);
        expect(repaired.startContainer).toBe(mountedTextNodes.get('virtual-p0')!);
        expect(repaired.startOffset).toBe(0);
        expect(repaired.endContainer).toBe(mountedTextNodes.get('virtual-p2')!);
        expect(repaired.endOffset).toBe(mountedTextNodes.get('virtual-p2')!.length);
        doc.onDestroy$.next();
    });

    it('restores a full-document range when a virtual rewrite drops focus and native selection', () => {
        const { manager, mountEditable, mountedTextNodes, doc, surface, } = createProjectionMountManager();
        const viewChange$ = new Subject<{
            mountedRootIds: readonly string[];
        }>();
        const ensureViewMounted = vi.fn().mockName('ensureViewMounted').mockImplementation((blockIds: readonly string[]) => {
            blockIds.forEach(blockId => {
                if (blockId.startsWith('virtual-p') && !mountedTextNodes.has(blockId)) {
                    mountEditable(blockId);
                }
            });
        });
        (doc as any).virtualization = { enabled: true, ensureViewMounted, viewChange$ };
        (manager as any)._bindEvents(doc.root);

        const fullSelection = {
            anchor: { blockId: 'virtual-root', type: 'boundary' as const, index: 0 },
            head: { blockId: 'virtual-root', type: 'boundary' as const, index: 4 },
            commonParent: 'virtual-root',
        };
        manager.replay(fullSelection);

        document.getSelection()!.removeAllRanges();
        surface.focusRoot.mockClear();
        surface.hasEditorFocus = () => false;
        surface.ownsNativeSelection = () => false;
        surface.isFocusDropped = () => true;

        viewChange$.next({ mountedRootIds: ['virtual-p0', 'virtual-p2'] });

        expect(surface.focusRoot).toHaveBeenCalledTimes(1);
        expect(manager.value?.toJSON()).toEqual(fullSelection);
        const restored = document.getSelection()!.getRangeAt(0);
        expect(restored.startContainer).toBe(mountedTextNodes.get('virtual-p0')!);
        expect(restored.startOffset).toBe(0);
        expect(restored.endContainer).toBe(mountedTextNodes.get('virtual-p2')!);
        expect(restored.endOffset).toBe(mountedTextNodes.get('virtual-p2')!.length);
        doc.onDestroy$.next();
    });

    it('keeps a full-document model range while its initial virtual endpoints are still mounting', async () => {
        const { manager, mountEditable, frames, rootHost, doc, dispatchSelectionChange, } = createProjectionMountManager();
        const viewChange$ = new Subject<{
            mountedRootIds: readonly string[];
        }>();
        const endpointMount = deferred<void>();
        const ensureMounted = vi.fn().mockName('ensureMounted').mockReturnValue(endpointMount.promise);
        (doc as any).virtualization = {
            enabled: true,
            ensureViewMounted: vi.fn().mockName('ensureViewMounted'),
            viewChange$,
        };
        registerMountAdapter(manager, { ensureMounted });
        (manager as any)._bindEvents(doc.root);

        const fullSelection = {
            anchor: { blockId: 'virtual-root', type: 'boundary' as const, index: 0 },
            head: { blockId: 'virtual-root', type: 'boundary' as const, index: 4 },
            commonParent: 'virtual-root',
        };
        manager.replay(fullSelection);

        const publishTransientCollapsedRange = () => {
            const transient = document.createRange();
            transient.setStart(rootHost, 0);
            transient.collapse(true);
            const nativeSelection = document.getSelection()!;
            nativeSelection.removeAllRanges();
            nativeSelection.addRange(transient);
            dispatchSelectionChange();
        };

        publishTransientCollapsedRange();
        viewChange$.next({ mountedRootIds: [] });
        publishTransientCollapsedRange();

        expect(manager.value?.toJSON()).toEqual(fullSelection);
        expect(ensureMounted).toHaveBeenCalledTimes(2);

        mountEditable('virtual-p0');
        mountEditable('virtual-p2');
        endpointMount.resolve();
        await endpointMount.promise;
        await Promise.resolve();
        expect(frames.size).toBe(1);
        const [frame] = frames.values();
        frame(performance.now());

        expect(manager.value?.toJSON()).toEqual(fullSelection);
        const repaired = document.getSelection()!.getRangeAt(0);
        expect(repaired.startContainer).toBe(rootHost.firstChild!.firstChild!);
        expect(repaired.startOffset).toBe(0);
        expect(repaired.endContainer).toBe(rootHost.lastChild!.firstChild!);
        expect(repaired.endOffset).toBe(rootHost.lastChild!.firstChild!.textContent!.length);
        doc.onDestroy$.next();
    });

    it('mounts a retained endpoint component before projecting an empty text cursor', () => {
        const { manager, mountEditable, mountedTextNodes } = createProjectionMountManager();
        const retained = mountEditable('virtual-p1');
        retained.hostElement.remove();
        const ensureViewMounted = vi.fn().mockName('ensureViewMounted').mockImplementation(() => {
            (manager as any).doc.root.hostElement.appendChild(retained.hostElement);
        });
        (manager as any).doc.virtualization = { ensureViewMounted };

        manager.replay({
            anchor: { blockId: 'virtual-p1', type: 'text', offset: 0 },
            head: { blockId: 'virtual-p1', type: 'text', offset: 0 },
            commonParent: 'virtual-p1',
        });

        expect(ensureViewMounted).toHaveBeenCalledTimes(1);

        expect(ensureViewMounted).toHaveBeenCalledWith(['virtual-p1']);
        const range = document.getSelection()!.getRangeAt(0);
        expect(range.startContainer).toBe(mountedTextNodes.get('virtual-p1')!);
        expect(range.startOffset).toBe(0);
    });

    it('requests only unmounted text endpoint blocks before retrying DOM projection', () => {
        const { manager, frames } = createProjectionMountManager();
        const ensureMounted = vi.fn().mockName('ensureMounted').mockReturnValue(new Promise<void>(() => { }));
        registerMountAdapter(manager, { ensureMounted });

        manager.replay({
            anchor: { blockId: 'virtual-p1', type: 'text', offset: 1 },
            head: { blockId: 'virtual-p2', type: 'text', offset: 2 },
            commonParent: 'virtual-root',
        });

        expect(ensureMounted).toHaveBeenCalledTimes(1);
        const [blockIds, signal] = vi.mocked(ensureMounted).mock.lastCall as [
            readonly string[],
            AbortSignal
        ];
        expect(blockIds).toEqual(['virtual-p1', 'virtual-p2']);
        expect(signal.aborted).toBe(false);
        expect(frames.size).toBe(0);
        expect(manager.value?.toJSON()).toEqual({
            anchor: { blockId: 'virtual-p1', type: 'text', offset: 1 },
            head: { blockId: 'virtual-p2', type: 'text', offset: 2 },
            commonParent: 'virtual-root',
        });
    });

    it('requests boundary containers and only their adjacent children without duplicates', () => {
        const { manager, frames } = createProjectionMountManager();
        const ensureMounted = vi.fn().mockName('ensureMounted').mockReturnValue(new Promise<void>(() => { }));
        registerMountAdapter(manager, { ensureMounted });

        manager.replay({
            anchor: { blockId: 'virtual-root', type: 'boundary', index: 1 },
            head: { blockId: 'virtual-root', type: 'boundary', index: 3 },
            commonParent: 'virtual-root',
        });

        expect(ensureMounted).toHaveBeenCalledTimes(1);
        const [blockIds] = vi.mocked(ensureMounted).mock.lastCall as [
            readonly string[],
            AbortSignal
        ];
        expect([...blockIds].sort()).toEqual([
            'virtual-callout',
            'virtual-p0',
            'virtual-p1',
            'virtual-p2',
            'virtual-root',
        ]);
        expect(new Set(blockIds).size).toBe(blockIds.length);
        expect(frames.size).toBe(0);
    });

    it('aborts a stale request and ignores its late resolution after a newer selection', async () => {
        const { manager, frames } = createProjectionMountManager();
        const first = deferred();
        const second = deferred();
        const ensureMounted = vi.fn().mockName('ensureMounted').mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise);
        registerMountAdapter(manager, { ensureMounted });

        manager.replay({
            anchor: { blockId: 'virtual-p1', type: 'text', offset: 1 },
            head: { blockId: 'virtual-p2', type: 'text', offset: 2 },
            commonParent: 'virtual-root',
        });
        const firstSignal = vi.mocked(ensureMounted).mock.calls[0][1] as AbortSignal;

        manager.replay({
            anchor: { blockId: 'virtual-p2', type: 'text', offset: 3 },
            head: { blockId: 'virtual-p2', type: 'text', offset: 3 },
            commonParent: 'virtual-p2',
        });
        const secondSignal = vi.mocked(ensureMounted).mock.calls[1][1] as AbortSignal;

        expect(firstSignal.aborted).toBe(true);
        expect(secondSignal.aborted).toBe(false);
        expect(frames.size).toBe(0);

        first.resolve();
        await Promise.resolve();
        expect(frames.size).toBe(0);

        second.resolve();
        await Promise.resolve();
        expect(frames.size).toBe(1);
        expect(manager.value?.start.blockId).toBe('virtual-p2');
    });

    it('retries DOM projection after the requested endpoint mounts', async () => {
        const { manager, frames, mountEditable, mountedTextNodes } = createProjectionMountManager();
        const pending = deferred();
        const ensureMounted = vi.fn().mockName('ensureMounted').mockReturnValue(pending.promise);
        registerMountAdapter(manager, { ensureMounted });

        manager.replay({
            anchor: { blockId: 'virtual-p1', type: 'text', offset: 2 },
            head: { blockId: 'virtual-p1', type: 'text', offset: 2 },
            commonParent: 'virtual-p1',
        });
        mountEditable('virtual-p1');
        pending.resolve();
        await Promise.resolve();

        expect(frames.size).toBe(1);
        const callback = [...frames.values()][0];
        callback(performance.now());

        const range = document.getSelection()!.getRangeAt(0);
        expect(range.startContainer).toBe(mountedTextNodes.get('virtual-p1')!);
        expect(range.startOffset).toBe(2);
        expect(manager.value?.start.blockId).toBe('virtual-p1');
    });

    it('aborts an in-flight request when its registration is disposed', async () => {
        const { manager, frames } = createProjectionMountManager();
        const pending = deferred();
        const ensureMounted = vi.fn().mockName('ensureMounted').mockReturnValue(pending.promise);
        const dispose = registerMountAdapter(manager, { ensureMounted });
        manager.replay({
            anchor: { blockId: 'virtual-p1', type: 'text', offset: 1 },
            head: { blockId: 'virtual-p1', type: 'text', offset: 1 },
            commonParent: 'virtual-p1',
        });
        const signal = vi.mocked(ensureMounted).mock.lastCall![1] as AbortSignal;

        dispose();
        expect(frames.size).toBe(1);
        pending.resolve();
        await Promise.resolve();

        expect(signal.aborted).toBe(true);
        expect(frames.size).toBe(1);
    });

    it('hands an in-flight projection request to a replacement adapter', () => {
        const { manager, frames } = createProjectionMountManager();
        const firstPending = deferred();
        const secondPending = deferred();
        const firstEnsureMounted = vi.fn().mockName('firstEnsureMounted').mockReturnValue(firstPending.promise);
        const secondEnsureMounted = vi.fn().mockName('secondEnsureMounted').mockReturnValue(secondPending.promise);
        registerMountAdapter(manager, { ensureMounted: firstEnsureMounted });
        manager.replay({
            anchor: { blockId: 'virtual-p1', type: 'text', offset: 1 },
            head: { blockId: 'virtual-p1', type: 'text', offset: 1 },
            commonParent: 'virtual-p1',
        });
        const firstSignal = vi.mocked(firstEnsureMounted).mock.lastCall![1] as AbortSignal;

        registerMountAdapter(manager, { ensureMounted: secondEnsureMounted });

        expect(firstSignal.aborted).toBe(true);
        expect(secondEnsureMounted).toHaveBeenCalledTimes(1);
        expect(vi.mocked(secondEnsureMounted).mock.lastCall![0]).toEqual(['virtual-p1']);
        expect(frames.size).toBe(0);
    });

    it('does not let a stale disposer unregister a newer registration of the same adapter', () => {
        const { manager } = createProjectionMountManager();
        const ensureMounted = vi.fn().mockName('ensureMounted').mockReturnValue(new Promise<void>(() => { }));
        const adapter = { ensureMounted };
        const disposeFirst = registerMountAdapter(manager, adapter);
        const disposeSecond = registerMountAdapter(manager, adapter);

        disposeFirst();
        manager.replay({
            anchor: { blockId: 'virtual-p1', type: 'text', offset: 1 },
            head: { blockId: 'virtual-p1', type: 'text', offset: 1 },
            commonParent: 'virtual-p1',
        });

        expect(ensureMounted).toHaveBeenCalledTimes(1);
        disposeSecond();
    });

    it('aborts an in-flight request when the document is destroyed', async () => {
        const { manager, frames, onDestroy$ } = createProjectionMountManager();
        const pending = deferred();
        const ensureMounted = vi.fn().mockName('ensureMounted').mockReturnValue(pending.promise);
        registerMountAdapter(manager, { ensureMounted });
        manager.replay({
            anchor: { blockId: 'virtual-p1', type: 'text', offset: 1 },
            head: { blockId: 'virtual-p1', type: 'text', offset: 1 },
            commonParent: 'virtual-p1',
        });
        const signal = vi.mocked(ensureMounted).mock.lastCall![1] as AbortSignal;

        onDestroy$.next();
        pending.resolve();
        await Promise.resolve();

        expect(signal.aborted).toBe(true);
        expect(frames.size).toBe(0);
    });

    it('falls back to the bounded frame retry when mounting rejects', async () => {
        const { manager, frames, logger } = createProjectionMountManager();
        const pending = deferred();
        const ensureMounted = vi.fn().mockName('ensureMounted').mockReturnValue(pending.promise);
        registerMountAdapter(manager, { ensureMounted });
        manager.replay({
            anchor: { blockId: 'virtual-p1', type: 'text', offset: 1 },
            head: { blockId: 'virtual-p1', type: 'text', offset: 1 },
            commonParent: 'virtual-p1',
        });

        pending.reject(new Error('renderer declined mount'));
        await Promise.resolve();

        expect(frames.size).toBe(1);
        expect(logger.warn).not.toHaveBeenCalled();
    });

    it('skips virtual reprojection when changedRootIds lie outside the synchronized selection span', () => {
        const { manager, mountEditable, doc, frames } = createProjectionMountManager(true);
        const viewChange$ = new Subject<{
            mountedRootIds: readonly string[];
            changedRootIds?: readonly string[];
        }>();
        mountEditable('virtual-p0');
        mountEditable('virtual-p1');
        (doc as any).virtualization = {
            enabled: true,
            ensureViewMounted() { },
            viewChange$,
        };
        (manager as any)._bindEvents(doc.root);

        manager.replay({
            anchor: { blockId: 'virtual-p0', type: 'text', offset: 1 },
            head: { blockId: 'virtual-p1', type: 'text', offset: 4 },
            commonParent: 'virtual-root',
        });

        const applyDomRange = vi.spyOn(manager as any, '_applyDomRange');

        // Offscreen block outside [virtual-p0 .. virtual-p1] mounts/evicts while native Range is intact.
        viewChange$.next({
            mountedRootIds: ['virtual-p0', 'virtual-p1', 'virtual-p2'],
            changedRootIds: ['virtual-p2'],
        });
        expect(applyDomRange).not.toHaveBeenCalled();
        expect(frames.size).toBe(0);

        // Intermediate block inside [virtual-p0 .. virtual-p1] changes -> must reproject.
        viewChange$.next({
            mountedRootIds: ['virtual-p0', 'virtual-callout', 'virtual-p1'],
            changedRootIds: ['virtual-callout'],
        });
        expect(applyDomRange).toHaveBeenCalledTimes(1);
        expect(frames.size).toBe(1);

        // Offscreen block changes after native Range was dropped -> must still repair.
        frames.clear();
        applyDomRange.mockClear();
        document.getSelection()!.removeAllRanges();
        viewChange$.next({
            mountedRootIds: ['virtual-p0', 'virtual-callout', 'virtual-p1', 'virtual-p2'],
            changedRootIds: ['virtual-p2'],
        });
        expect(applyDomRange).toHaveBeenCalledTimes(1);
        doc.onDestroy$.next();
    });

    it('ignores stray selectionchange while an async history restore is pending and lets pointerdown cancel it', async () => {
        const { manager, mountEditable, doc, rootHost, dispatchSelectionChange } = createProjectionMountManager();
        const p0 = mountEditable('virtual-p0');
        const yDoc = new Y.Doc();
        const yText0 = yDoc.getText('virtual-p0');
        yText0.insert(0, 'mounted text');
        const yText1 = yDoc.getText('virtual-p1');
        yText1.insert(0, 'mounted text');
        Object.assign(doc, { yDoc, isEditable: (b: any) => b?.nodeType === BlockNodeType.editable });
        Object.defineProperty(p0, 'yText', { value: yText0 });
        Object.setPrototypeOf(p0, EditableBlockComponent.prototype);

        const p1 = mountEditable('virtual-p1');
        Object.defineProperty(p1, 'yText', { value: yText1 });
        Object.setPrototypeOf(p1, EditableBlockComponent.prototype);
        const bookmark = captureRelativeSelectionBookmark(manager.createSelection({
            anchor: { blockId: 'virtual-p0', type: 'text', offset: 2 },
            head: { blockId: 'virtual-p1', type: 'text', offset: 5 },
            commonParent: 'virtual-root',
        }), doc as any)!;
        // Simulate p1 unmounted during sparse undo before ensureViewMounted runs.
        const originalGetBlockById = doc.getBlockById;
        let p1Mounted = false;
        doc.getBlockById = (id: string) => {
            if (id === 'virtual-p1' && !p1Mounted)
                throw new Error('unmounted');
            return originalGetBlockById(id);
        };
        (doc as any).virtualization = {
            enabled: true,
            ensureViewMounted: (ids: readonly string[]) => {
                if (ids.includes('virtual-p1'))
                    p1Mounted = true;
            },
        };
        (manager as any)._bindEvents(doc.root);
        manager.blur();

        try {
            manager.restoreBookmark(bookmark);
            expect(manager.isHistoryRestorePending()).toBe(true);

            const strayRange = document.createRange();
            strayRange.setStart(p0.hostElement.firstChild!, 0);
            strayRange.collapse(true);
            const native = document.getSelection()!;
            native.removeAllRanges();
            native.addRange(strayRange);
            dispatchSelectionChange();
            expect(manager.value).toBeNull();

            await nextTick();
            expect(manager.isHistoryRestorePending()).toBe(false);
            expect(manager.value?.toJSON()).toEqual({
                anchor: { blockId: 'virtual-p0', type: 'text', offset: 2 },
                head: { blockId: 'virtual-p1', type: 'text', offset: 5 },
                commonParent: 'virtual-root',
            });

            // Pointerdown must cancel an in-flight async restore so user clicks always win.
            p1Mounted = false;
            manager.blur();
            manager.restoreBookmark(bookmark);
            expect(manager.isHistoryRestorePending()).toBe(true);
            rootHost.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, button: 0 }));
            expect(manager.isHistoryRestorePending()).toBe(false);
        }
        finally {
            doc.onDestroy$.next();
            yDoc.destroy();
        }
    });

    it('skips redundant native range rewrites on idempotent replay and offscreen viewChange$', () => {
        const { manager, doc, frames, selection, mountEditable, mountedTextNodes } = createVirtualPaintManager();
        let mounted = ['virtual-p0', 'virtual-p2'];
        (doc as any).vm = { ...doc.vm, getMountedRootChildIds: () => mounted };
        // Re-replay the already synchronized selection while focused: seeds settled state and skips range rewrite.
        const applyDomRangeSpy = vi.spyOn(manager as any, '_applyDomRange');
        manager.replay(selection);
        expect(applyDomRangeSpy).not.toHaveBeenCalled();

        // Offscreen prefetch mounts virtual-p3 outside [virtual-p0..virtual-p2]: no virtual paint reset blank frame.
        mountEditable('virtual-p3');
        mounted = ['virtual-p0', 'virtual-p2', 'virtual-p3'];
        (doc as any).virtualization.viewChange$.next({ mountedRootIds: mounted });
        expect(applyDomRangeSpy).not.toHaveBeenCalled();
        expect(frames.size).toBe(0);

        // When an intermediate covered root mounts inside [virtual-p0..virtual-p2], reprojection still runs.
        mountEditable('virtual-p1');
        mounted = ['virtual-p0', 'virtual-p1', 'virtual-p2', 'virtual-p3'];
        (doc as any).virtualization.viewChange$.next({ mountedRootIds: mounted });
        expect(applyDomRangeSpy).toHaveBeenCalledTimes(1);
        expect(frames.size).toBe(1);
        expect(mountedTextNodes.has('virtual-p1')).toBe(true);
        doc.onDestroy$.next();
    });

    it('reapplies native range after onTextUpdate$ or onChildrenUpdate$ even when endpoints stay synchronized', () => {
        const { manager, doc, selection, onTextUpdate$, onChildrenUpdate$, mountedTextNodes } = createVirtualPaintManager();
        const applyDomRangeSpy = vi.spyOn(manager as any, '_applyDomRange');

        // Baseline: idempotent replay skips native range rewrite when DOM is untouched.
        manager.replay(selection);
        expect(applyDomRangeSpy).not.toHaveBeenCalled();

        // Simulate ScrollBlot._formatRange splitting the start text node in place
        // (deleteData keeps anchorNode/anchorOffset identical while inserting a bold sibling).
        const startText = mountedTextNodes.get('virtual-p0')!;
        startText.deleteData(2, startText.length - 2);
        const boldSibling = document.createElement('span');
        boldSibling.textContent = 'unted text';
        startText.parentElement!.appendChild(boldSibling);
        onTextUpdate$.next({ isUndoRedo: false, origin: null, local: true, transactions: [] });

        manager.replay(selection);
        expect(applyDomRangeSpy).toHaveBeenCalledTimes(1);

        // Subsequent idempotent replay without new mutations returns to the fast path.
        manager.replay(selection);
        expect(applyDomRangeSpy).toHaveBeenCalledTimes(1);

        // Structural children mutations during a non-collapsed selection also mark paint dirty.
        onChildrenUpdate$.next({ isUndoRedo: false, origin: null, local: true, transactions: [] });
        manager.replay(selection);
        expect(applyDomRangeSpy).toHaveBeenCalledTimes(2);

        // Collapsed caret mutations do not force redundant fast-path bypasses.
        const collapsed = {
            anchor: { blockId: 'virtual-p0', type: 'text' as const, offset: 1 },
            head: { blockId: 'virtual-p0', type: 'text' as const, offset: 1 },
            commonParent: 'virtual-p0',
        };
        manager.replay(collapsed);
        applyDomRangeSpy.mockClear();
        onTextUpdate$.next({ isUndoRedo: false, origin: null, local: true, transactions: [] });
        manager.replay(collapsed);
        expect(applyDomRangeSpy).not.toHaveBeenCalled();
        doc.onDestroy$.next();
    });

    it('clears native range before backward setBaseAndExtent when repainting a dirty range', () => {
        const { manager, doc, selection, onTextUpdate$ } = createVirtualPaintManager(true);
        const native = document.getSelection()!;
        const removeSpy = vi.spyOn(native, 'removeAllRanges');
        const setBaseAndExtentSpy = vi.spyOn(native, 'setBaseAndExtent');

        onTextUpdate$.next({ isUndoRedo: false, origin: null, local: true, transactions: [] });
        manager.replay(selection);

        expect(removeSpy).toHaveBeenCalledTimes(1);
        expect(setBaseAndExtentSpy).toHaveBeenCalledTimes(1);
        expect(native.anchorNode).toBeTruthy();
        expect(native.focusNode).toBeTruthy();
        doc.onDestroy$.next();
    });

    it('protects model selection when virtual paint reset clears native selection with synchronous selectionchange', () => {
        const { manager, doc, surface, selection, changeView, paint, dispatchSelectionChange } = createVirtualPaintManager();
        const baseClear = surface.clearNativeSelection.bind(surface);
        surface.clearNativeSelection = () => {
            baseClear();
            // Simulate a synchronous selectionchange during the clear frame before the restore frame is queued.
            dispatchSelectionChange();
        };
        const recalculateSpy = vi.spyOn(manager, 'recalculate');

        changeView();
        paint();
        expect(document.getSelection()!.rangeCount).toBe(0);
        expect(manager.value?.toJSON()).toEqual(selection);
        expect(recalculateSpy).not.toHaveBeenCalled();

        // Async empty selectionchange while clear is recorded also preserves model selection.
        dispatchSelectionChange();
        expect(manager.value?.toJSON()).toEqual(selection);
        expect(recalculateSpy).not.toHaveBeenCalled();

        paint();
        expect(document.getSelection()!.rangeCount).toBe(1);
        expect(manager.value?.toJSON()).toEqual(selection);
        doc.onDestroy$.next();
    });

    it('protects synchronous selectionchange and empty fallback during inline layout projection guard release', () => {
        const { manager, doc, surface, selection, dispatchSelectionChange } = createVirtualPaintManager();
        const native = document.getSelection()!;
        const baseAddRange = native.addRange.bind(native);
        const addRangeSpy = vi.spyOn(native, 'addRange').mockImplementation((range: Range) => {
            baseAddRange(range);
            dispatchSelectionChange();
        });
        const recalculateSpy = vi.spyOn(manager, 'recalculate');

        const releaseOk = manager.acquireInlineLayoutProjectionGuard();
        releaseOk();
        expect(addRangeSpy).toHaveBeenCalled();
        expect(recalculateSpy).not.toHaveBeenCalled();
        expect(manager.value?.toJSON()).toEqual(selection);

        // If reprojection throws and clears native selection, an async empty selectionchange must not clear model state.
        const baseClear = surface.clearNativeSelection.bind(surface);
        surface.clearNativeSelection = () => {
            baseClear();
            dispatchSelectionChange();
        };
        vi.spyOn(manager as any, '_applyDomRangeForSelection').mockImplementation(() => {
            throw new Error('layout not ready');
        });
        const releaseFail = manager.acquireInlineLayoutProjectionGuard();
        releaseFail();
        expect(document.getSelection()!.rangeCount).toBe(0);
        expect(recalculateSpy).not.toHaveBeenCalled();
        expect(manager.value?.toJSON()).toEqual(selection);
        doc.onDestroy$.next();
    });
});
