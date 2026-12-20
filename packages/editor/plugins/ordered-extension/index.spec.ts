import type { Mock } from "vitest";
import { BehaviorSubject, Subject } from "rxjs";
import * as Y from "yjs";
import { BlockNodeType, IBlockProps, ORIGIN_SYSTEM_REPAIR } from "../../framework";
import { OrderedBlockPlugin } from "./index";

type MockBlock = {
    id: string;
    flavour: string;
    nodeType: BlockNodeType;
    props: IBlockProps;
    parentBlock: MockParent | null;
    updateProps: Mock;
    onDestroy$: Subject<void>;
};

type MockParent = {
    id: string;
    flavour: string;
    props: IBlockProps;
    childrenLength: number;
    getChildrenBlocks: () => MockBlock[];
    getChildrenByIndex: (index: number) => MockBlock;
};

const waitForAutoOrder = async () => {
    await new Promise(resolve => setTimeout(resolve, 0));
    await new Promise(resolve => setTimeout(resolve, 0));
};

const createBlock = (id: string, flavour = 'paragraph', props: IBlockProps = {}): MockBlock => {
    const block = {
        id,
        flavour,
        nodeType: BlockNodeType.editable,
        props: { depth: 0, ...props },
        parentBlock: null,
        updateProps: vi.fn().mockName(`updateProps:${id}`),
        onDestroy$: new Subject<void>()
    } as MockBlock;

    block.updateProps.mockImplementation((patch: IBlockProps) => {
        Object.assign(block.props, patch);
    });

    return block;
};

const createOrderedBlock = (id: string, props: IBlockProps = {}): MockBlock => {
    return createBlock(id, 'ordered', { order: 0, ...props });
};

const createPluginHarness = () => {
    const onChildrenUpdate$ = new Subject<any>();
    const onPropsUpdate$ = new Subject<any>();
    const contentChange$ = new Subject<any>();
    const structureChange$ = new Subject<any>();
    const undoRedoing$ = new BehaviorSubject(false);
    const plugin = new OrderedBlockPlugin();
    const blocksById = new Map<string, MockBlock>();
    const mountedIds = new Set<string>();
    const parentByBlockId = new Map<string, string>();
    const childrenByParentId = new Map<string, string[]>();
    const pluginWithDoc = plugin as any;
    const updateBlockProps = vi.fn().mockName('updateBlockProps').mockImplementation((blockId: string, patch: IBlockProps) => blocksById.get(blockId)?.updateProps(patch));

    pluginWithDoc.doc = {
        isReadonly: false,
        onChildrenUpdate$,
        onPropsUpdate$,
        vm: {
            get: (blockId: string) => mountedIds.has(blockId) ? { instance: blocksById.get(blockId) } : undefined,
        },
        model: {
            contentChange$,
            structureChange$,
            getParentId: (blockId: string) => parentByBlockId.get(blockId) ?? null,
            getChildrenIds: (parentId: string) => childrenByParentId.get(parentId) ?? [],
            getFlavour: (blockId: string) => blocksById.get(blockId)?.flavour,
            getProps: (blockId: string) => blocksById.get(blockId)?.props,
        },
        crud: {
            undoManager: {
                undoRedoing$,
            },
            transact: (fn: () => void) => fn(),
            updateBlockProps,
        }
    };

    plugin.init();

    return {
        onChildrenUpdate$,
        onPropsUpdate$,
        contentChange$,
        structureChange$,
        undoRedoing$,
        mountedIds,
        plugin,
        updateBlockProps,
        registerParent: (parent: MockParent, blocks: MockBlock[]) => {
            childrenByParentId.set(parent.id, blocks.map(block => block.id));
            mountedIds.add(parent.id);
            blocks.forEach(block => {
                blocksById.set(block.id, block);
                mountedIds.add(block.id);
                parentByBlockId.set(block.id, parent.id);
            });
        },
    };
};

const attachToParent = (blocks: MockBlock[]) => {
    const parent: MockParent = {
        id: 'parent',
        flavour: 'root',
        props: {},
        get childrenLength() {
            return blocks.length;
        },
        getChildrenBlocks: () => blocks,
        getChildrenByIndex: (index: number) => blocks[index]
    };

    blocks.forEach(block => {
        block.parentBlock = parent;
    });

    return parent;
};

const triggerChildrenChanged = (onChildrenUpdate$: Subject<any>, parent: MockParent, patch: any, options: {
    isUndoRedo?: boolean;
    local?: boolean;
} = {}) => {
    onChildrenUpdate$.next({
        isUndoRedo: options.isUndoRedo ?? false,
        local: options.local ?? true,
        transactions: [{
                block: parent,
                ...patch
            }]
    });
};

const triggerInserted = (onChildrenUpdate$: Subject<any>, parent: MockParent, block: MockBlock, options?: {
    isUndoRedo?: boolean;
    local?: boolean;
}) => {
    triggerChildrenChanged(onChildrenUpdate$, parent, { inserted: [block] }, options);
};

const triggerDeleted = (onChildrenUpdate$: Subject<any>, parent: MockParent, index: number, length = 1, options?: {
    isUndoRedo?: boolean;
    local?: boolean;
}) => {
    triggerChildrenChanged(onChildrenUpdate$, parent, { deleted: [{ index, length }] }, options);
};

const triggerPropsChanged = (onPropsUpdate$: Subject<any>, block: MockBlock, changedKeys: string[], options: {
    isUndoRedo?: boolean;
    local?: boolean;
} = {}) => {
    onPropsUpdate$.next({
        isUndoRedo: options.isUndoRedo ?? false,
        local: options.local ?? true,
        transactions: [{
                block,
                changes: new Map(changedKeys.map(key => [key, { oldValue: undefined, action: 'update' }]))
            }]
    });
};

const createPrefixMouseDownContext = (blockId: string) => {
    const host = document.createElement('ordered-block');
    host.setAttribute('data-block-id', blockId);
    const button = document.createElement('button');
    button.classList.add('ordered-block-prefix');
    const text = document.createElement('span');
    text.classList.add('ordered-block-prefix__text');
    button.appendChild(text);
    host.appendChild(button);
    const event = {
        button: 0,
        target: text,
    } as unknown as MouseEvent;

    return {
        ctx: {
            getDefaultEvent: () => event,
        },
        host,
    };
};

describe('OrderedBlockPlugin', () => {
    it('continues by default across prose and follows insertions, deletions and upstream start changes', async () => {
        const { onChildrenUpdate$, onPropsUpdate$, plugin, registerParent } = createPluginHarness();
        const blocks = [createOrderedBlock('a'), createOrderedBlock('b'), createBlock('gap'),
            createOrderedBlock('c'), createOrderedBlock('d')];
        const parent = attachToParent(blocks);
        const recalculate = async () => {
            registerParent(parent, blocks);
            triggerInserted(onChildrenUpdate$, parent, blocks[0]);
            await waitForAutoOrder();
        };
        const orders = () => blocks.filter(b => b.flavour === 'ordered').map(b => b.props['order']);
        await recalculate();
        expect(orders()).toEqual([0, 1, 2, 3]);
        blocks.splice(1, 0, createOrderedBlock('inserted'));
        await recalculate();
        expect(orders()).toEqual([0, 1, 2, 3, 4]);
        blocks.splice(1, 1);
        await recalculate();
        expect(orders()).toEqual([0, 1, 2, 3]);
        blocks[0].props['start'] = 5;
        triggerPropsChanged(onPropsUpdate$, blocks[0], ['start']);
        await waitForAutoOrder();
        expect(orders()).toEqual([4, 5, 6, 7]);
        blocks[3].props['start'] = 1;
        blocks[3].props['continuePrevious'] = false;
        triggerPropsChanged(onPropsUpdate$, blocks[3], ['start', 'continuePrevious']);
        await waitForAutoOrder();
        expect(orders()).toEqual([4, 5, 0, 1]);
        plugin.destroy();
    });

    it('reacts to an explicit continuation prop change without a toolbar callback', async () => {
        const { onPropsUpdate$, plugin, registerParent } = createPluginHarness();
        const blocks = [createOrderedBlock('a'), createBlock('gap'), createOrderedBlock('b')];
        registerParent(attachToParent(blocks), blocks);
        blocks[2].props['continuePrevious'] = true;
        triggerPropsChanged(onPropsUpdate$, blocks[2], ['continuePrevious']);
        await waitForAutoOrder();
        expect(blocks[2].props['order']).toBe(1);
        plugin.destroy();
    });

    for (const boundary of [createBlock('shallower', 'paragraph', { depth: 0 }),
        createOrderedBlock('heading', { depth: 1, heading: 1 })]) {
        it(`does not continue across the ${boundary.id} boundary`, async () => {
            const { onChildrenUpdate$, plugin, registerParent } = createPluginHarness();
            const blocks = [createOrderedBlock('a', { depth: 1 }), boundary,
                createOrderedBlock('b', { depth: 1, continuePrevious: true })];
            const parent = attachToParent(blocks);
            registerParent(parent, blocks);
            triggerInserted(onChildrenUpdate$, parent, blocks[2]);
            await waitForAutoOrder();
            expect(blocks[2].props['order']).toBe(0);
            plugin.destroy();
        });
    }

    it('continues explicitly across non-ordered headings', async () => {
        const { onChildrenUpdate$, plugin, registerParent } = createPluginHarness();
        const blocks = [createOrderedBlock('a', { depth: 1 }),
            createBlock('heading', 'paragraph', { depth: 1, heading: 1 }),
            createOrderedBlock('b', { depth: 1, continuePrevious: true })];
        const parent = attachToParent(blocks);
        registerParent(parent, blocks);
        triggerInserted(onChildrenUpdate$, parent, blocks[2]);
        await waitForAutoOrder();
        expect(blocks[2].props['order']).toBe(1);
        plugin.destroy();
    });

    it('keeps ordered headings and marker inheritance across non-ordered headings', async () => {
        const { onChildrenUpdate$, plugin, registerParent } = createPluginHarness();
        const blocks = [createOrderedBlock('a', { heading: 2, ms: 'a2' }),
            createBlock('heading', 'paragraph', { heading: 1 }),
            createOrderedBlock('b', { heading: 2 }),
            createOrderedBlock('boundary', { heading: 1 }),
            createOrderedBlock('c', { heading: 2, order: 9 })];
        const parent = attachToParent(blocks);
        registerParent(parent, blocks);
        triggerInserted(onChildrenUpdate$, parent, blocks[2]);
        await waitForAutoOrder();
        expect([blocks[0], blocks[2], blocks[4]].map(block => block.props['order'])).toEqual([0, 1, 0]);
        expect(blocks[2].props['ms']).toBe('a2');
        plugin.destroy();
    });

    it('scans past non-ordered headings in both directions for start-only changes', async () => {
        const { onPropsUpdate$, plugin, registerParent } = createPluginHarness();
        const blocks = [createOrderedBlock('a', { heading: 2, order: 0 }),
            createBlock('heading-before', 'paragraph', { heading: 1 }),
            createOrderedBlock('b', { heading: 2, order: 4 }),
            createBlock('heading-after', 'paragraph', { heading: 1 }),
            createOrderedBlock('c', { heading: 2, order: 5 }),
            createOrderedBlock('boundary', { heading: 1 }),
            createOrderedBlock('d', { heading: 2, order: 0 })];
        registerParent(attachToParent(blocks), blocks);
        triggerPropsChanged(onPropsUpdate$, blocks[2], ['start']);
        await waitForAutoOrder();
        expect([blocks[0], blocks[2], blocks[4], blocks[6]].map(block => block.props['order']))
            .toEqual([0, 1, 2, 0]);
        expect(blocks[6].updateProps).not.toHaveBeenCalled();
        plugin.destroy();
    });

    it('uses the nearest preceding segment and gives explicit start precedence', async () => {
        const { onChildrenUpdate$, plugin, registerParent } = createPluginHarness();
        const blocks = [createOrderedBlock('a', { start: 8 }), createBlock('gap1'),
            createOrderedBlock('b'), createBlock('gap2'),
            createOrderedBlock('c', { continuePrevious: true }), createBlock('gap3'),
            createOrderedBlock('d', { continuePrevious: true, start: 10 })];
        const parent = attachToParent(blocks);
        registerParent(parent, blocks);
        triggerInserted(onChildrenUpdate$, parent, blocks[0]);
        await waitForAutoOrder();
        expect([blocks[0], blocks[2], blocks[4], blocks[6]].map(b => b.props['order']))
            .toEqual([7, 8, 9, 9]);
        plugin.destroy();
    });

    it('renumbers virtual root siblings from the model without traversing child components', async () => {
        const { onChildrenUpdate$, plugin, registerParent, updateBlockProps } = createPluginHarness();
        const blocks = [
            createOrderedBlock('ordered-1', { heading: 1, order: 0 }),
            createBlock('offscreen-paragraph'),
            createOrderedBlock('offscreen-ordered-2', { heading: 1, order: 9 }),
        ];
        const parent = attachToParent(blocks);
        parent.getChildrenBlocks = vi.fn().mockName('getChildrenBlocks').mockImplementation(() => {
            throw new Error('offscreen child component is not mounted');
        });
        registerParent(parent, blocks);

        triggerInserted(onChildrenUpdate$, parent, blocks[2]);
        await waitForAutoOrder();

        expect(parent.getChildrenBlocks).not.toHaveBeenCalled();
        expect(blocks[2].props['order']).toBe(1);
        expect(updateBlockProps).toHaveBeenCalledWith('offscreen-ordered-2', { order: 1 });
        plugin.destroy();
    });

    it('renumbers sibling ordered heading blocks with the same heading level', async () => {
        const { onChildrenUpdate$, plugin, registerParent } = createPluginHarness();
        const blocks = [
            createOrderedBlock('ordered-1', { heading: 1 }),
            createOrderedBlock('ordered-2', { heading: 1 }),
            createOrderedBlock('ordered-3', { heading: 1 })
        ];
        const parent = attachToParent(blocks);
        registerParent(parent, blocks);

        triggerInserted(onChildrenUpdate$, parent, blocks[2]);

        await waitForAutoOrder();

        expect(blocks.map(block => block.props['order'])).toEqual([0, 1, 2]);
        plugin.destroy();
    });

    it('does not let lower-level ordered headings split higher-level numbering', async () => {
        const { onChildrenUpdate$, plugin, registerParent } = createPluginHarness();
        const blocks = [
            createOrderedBlock('ordered-1', { heading: 1 }),
            createOrderedBlock('ordered-2', { heading: 2 }),
            createOrderedBlock('ordered-3', { heading: 1 })
        ];
        const parent = attachToParent(blocks);
        registerParent(parent, blocks);

        triggerInserted(onChildrenUpdate$, parent, blocks[2]);

        await waitForAutoOrder();

        expect(blocks.map(block => block.props['order'])).toEqual([0, 0, 1]);
        plugin.destroy();
    });

    it('renumbers following ordered blocks when one ordered heading changes', async () => {
        const { onPropsUpdate$, plugin, registerParent } = createPluginHarness();
        const blocks = [
            createOrderedBlock('ordered-1', { heading: 1, order: 0 }),
            createOrderedBlock('ordered-2', { heading: 2, order: 1 }),
            createOrderedBlock('ordered-3', { heading: 1, order: 2 })
        ];
        const parent = attachToParent(blocks);
        registerParent(parent, blocks);

        triggerPropsChanged(onPropsUpdate$, blocks[1], ['heading']);

        await waitForAutoOrder();

        expect(blocks.map(block => block.props['order'])).toEqual([0, 0, 1]);
        plugin.destroy();
    });

    it('continues plain numbering and marker inheritance across a same-depth non-ordered sibling', async () => {
        const { onChildrenUpdate$, plugin, registerParent } = createPluginHarness();
        const blocks = [
            createOrderedBlock('ordered-1', { order: 0, ms: 'a2' }),
            createBlock('paragraph-1'),
            createOrderedBlock('ordered-2', { order: 0 })
        ];
        const parent = attachToParent(blocks);
        registerParent(parent, blocks);

        triggerInserted(onChildrenUpdate$, parent, blocks[2]);

        await waitForAutoOrder();

        expect([blocks[0].props['order'], blocks[2].props['order']]).toEqual([0, 1]);
        expect(blocks[2].props['ms']).toBe('a2');
        plugin.destroy();
    });

    it('continues plain ordered numbering across a deeper non-ordered sibling', async () => {
        const { onChildrenUpdate$, plugin, registerParent } = createPluginHarness();
        const blocks = [
            createOrderedBlock('ordered-1', { depth: 1, order: 0 }),
            createBlock('paragraph-1', 'paragraph', { depth: 2 }),
            createOrderedBlock('ordered-2', { depth: 1, order: 8 })
        ];
        const parent = attachToParent(blocks);
        registerParent(parent, blocks);

        triggerInserted(onChildrenUpdate$, parent, blocks[2]);

        await waitForAutoOrder();

        expect([blocks[0].props['order'], blocks[2].props['order']]).toEqual([0, 1]);
        plugin.destroy();
    });

    it('continues heading ordered numbering across deeper non-ordered siblings', async () => {
        const { onChildrenUpdate$, plugin, registerParent } = createPluginHarness();
        const blocks = [
            createOrderedBlock('ordered-1', { depth: 1, heading: 1, order: 0 }),
            createBlock('paragraph-1', 'paragraph', { depth: 2 }),
            createOrderedBlock('ordered-2', { depth: 1, heading: 1, order: 8 })
        ];
        const parent = attachToParent(blocks);
        registerParent(parent, blocks);

        triggerInserted(onChildrenUpdate$, parent, blocks[2]);

        await waitForAutoOrder();

        expect([blocks[0].props['order'], blocks[2].props['order']]).toEqual([0, 1]);
        plugin.destroy();
    });

    it('inherits a heading numbered-group marker style across a non-ordered sibling', async () => {
        const { onChildrenUpdate$, plugin, registerParent, updateBlockProps } = createPluginHarness();
        const blocks = [
            createOrderedBlock('ordered-1', { heading: 1, order: 0, ms: 'a2' }),
            createBlock('paragraph-1'),
            createOrderedBlock('ordered-2', { heading: 1, order: 0 }),
        ];
        const parent = attachToParent(blocks);
        registerParent(parent, blocks);

        triggerInserted(onChildrenUpdate$, parent, blocks[2]);
        await waitForAutoOrder();

        expect(blocks[2].props['order']).toBe(1);
        expect(blocks[2].props['ms']).toBe('a2');
        expect(updateBlockProps).toHaveBeenCalledWith('ordered-2', {
            order: 1,
            ms: 'a2',
        });
        plugin.destroy();
    });

    it('does not inherit marker style across an explicit restart boundary', async () => {
        const { onChildrenUpdate$, plugin, registerParent } = createPluginHarness();
        const blocks = [
            createOrderedBlock('ordered-1', { order: 0, ms: 'a2' }),
            createBlock('paragraph-1'),
            createOrderedBlock('ordered-restart', { order: 0, start: 5 }),
        ];
        const parent = attachToParent(blocks);
        registerParent(parent, blocks);

        triggerInserted(onChildrenUpdate$, parent, blocks[2]);
        await waitForAutoOrder();

        expect(blocks[2].props['order']).toBe(4);
        expect(blocks[2].props['ms']).toBeUndefined();
        plugin.destroy();
    });

    it('preserves an explicitly supplied marker style in a heading group', async () => {
        const { onChildrenUpdate$, plugin, registerParent } = createPluginHarness();
        const blocks = [
            createOrderedBlock('ordered-1', { heading: 1, order: 0, ms: 'a2' }),
            createBlock('paragraph-1'),
            createOrderedBlock('ordered-2', { heading: 1, order: 0, ms: 'r1' }),
        ];
        const parent = attachToParent(blocks);
        registerParent(parent, blocks);

        triggerInserted(onChildrenUpdate$, parent, blocks[2]);
        await waitForAutoOrder();

        expect(blocks[2].props['order']).toBe(1);
        expect(blocks[2].props['ms']).toBe('r1');
        plugin.destroy();
    });

    it('does not schedule or write automatic order when only ms changes', async () => {
        const { onPropsUpdate$, plugin, registerParent, updateBlockProps } = createPluginHarness();
        const blocks = [
            createOrderedBlock('ordered-1', { order: 0 }),
            createBlock('paragraph-1'),
            createOrderedBlock('ordered-2', { order: 1 }),
        ];
        const parent = attachToParent(blocks);
        registerParent(parent, blocks);

        blocks[0].props['ms'] = 'a2';
        triggerPropsChanged(onPropsUpdate$, blocks[0], ['ms']);
        await waitForAutoOrder();

        expect(updateBlockProps).not.toHaveBeenCalled();
        expect([blocks[0].props['order'], blocks[2].props['order']]).toEqual([0, 1]);
        plugin.destroy();
    });

    it('restarts nested ordered numbering after returning to a shallower depth', async () => {
        const { onChildrenUpdate$, plugin, registerParent } = createPluginHarness();
        const blocks = [
            createOrderedBlock('ordered-1', { depth: 0, order: 0 }),
            createOrderedBlock('ordered-1-1', { depth: 1, order: 0 }),
            createOrderedBlock('ordered-1-2', { depth: 1, order: 0 }),
            createOrderedBlock('ordered-2', { depth: 0, order: 0 }),
            createOrderedBlock('ordered-2-1', { depth: 1, order: 9 })
        ];
        const parent = attachToParent(blocks);
        registerParent(parent, blocks);

        triggerInserted(onChildrenUpdate$, parent, blocks[4]);

        await waitForAutoOrder();

        expect(blocks.map(block => block.props['order'])).toEqual([0, 0, 1, 1, 0]);
        plugin.destroy();
    });

    it('honors explicit start numbers and continues from them', async () => {
        const { onChildrenUpdate$, plugin, registerParent } = createPluginHarness();
        const blocks = [
            createOrderedBlock('ordered-1', { order: 0 }),
            createOrderedBlock('ordered-2', { start: 3, order: 0 }),
            createOrderedBlock('ordered-3', { order: 0 })
        ];
        const parent = attachToParent(blocks);
        registerParent(parent, blocks);

        triggerInserted(onChildrenUpdate$, parent, blocks[2]);

        await waitForAutoOrder();

        expect(blocks.map(block => block.props['order'])).toEqual([0, 2, 3]);
        plugin.destroy();
    });

    it('uses an explicit following start as a boundary for start-only changes', async () => {
        const { onPropsUpdate$, plugin, registerParent } = createPluginHarness();
        const blocks = [
            createOrderedBlock('ordered-1', { order: 0 }),
            createOrderedBlock('ordered-2', { start: 5, order: 4 }),
            createOrderedBlock('ordered-3', { order: 5 }),
            createOrderedBlock('ordered-4', { start: 20, order: 19 }),
            createOrderedBlock('ordered-5', { order: 20 })
        ];
        const parent = attachToParent(blocks);
        registerParent(parent, blocks);

        blocks.forEach(block => block.updateProps.mockClear());
        blocks[1].props['start'] = 8;
        triggerPropsChanged(onPropsUpdate$, blocks[1], ['start']);

        await waitForAutoOrder();

        expect(blocks.map(block => block.props['order'])).toEqual([0, 7, 8, 19, 20]);
        expect(blocks[0].updateProps).not.toHaveBeenCalled();
        expect(blocks[3].updateProps).not.toHaveBeenCalled();
        expect(blocks[4].updateProps).not.toHaveBeenCalled();
        plugin.destroy();
    });

    it('continues a start-only recalculation across non-ordered siblings', async () => {
        const { onPropsUpdate$, plugin, registerParent } = createPluginHarness();
        const blocks = [
            createOrderedBlock('ordered-1', { order: 0 }),
            createBlock('paragraph-1'),
            createOrderedBlock('ordered-2', { start: 5, order: 4 }),
            createOrderedBlock('ordered-3', { order: 5 })
        ];
        const parent = attachToParent(blocks);
        registerParent(parent, blocks);

        delete blocks[2].props['start'];
        triggerPropsChanged(onPropsUpdate$, blocks[2], ['start']);

        await waitForAutoOrder();

        expect([blocks[0].props['order'], blocks[2].props['order'], blocks[3].props['order']])
            .toEqual([0, 1, 2]);
        plugin.destroy();
    });

    it('renumbers remaining ordered siblings after deletion', async () => {
        const { onChildrenUpdate$, plugin, registerParent } = createPluginHarness();
        const blocks = [
            createOrderedBlock('ordered-1', { order: 0 }),
            createOrderedBlock('ordered-3', { order: 2 })
        ];
        const parent = attachToParent(blocks);
        registerParent(parent, blocks);

        triggerDeleted(onChildrenUpdate$, parent, 1);

        await waitForAutoOrder();

        expect(blocks.map(block => block.props['order'])).toEqual([0, 1]);
        plugin.destroy();
    });

    it('does not open prefix toolbar when the ordered block is stale', () => {
        const plugin = new OrderedBlockPlugin();
        const overlayService = {
            createConnectedOverlay: vi.fn().mockName('createConnectedOverlay')
        };
        (plugin as any).doc = {
            isReadonly: false,
            getBlockById: vi.fn().mockName('getBlockById').mockImplementation(() => {
                throw new Error('missing');
            }),
            overlayService,
        };
        const { ctx, host } = createPrefixMouseDownContext('ordered-1');
        (plugin as any).onMouseDown(ctx);

        expect(overlayService.createConnectedOverlay).not.toHaveBeenCalled();
        host.remove();
    });

    it('does not schedule prefix toolbar updates after the block becomes stale', () => {
        const plugin = new OrderedBlockPlugin();
        const block = createOrderedBlock('ordered-1');
        attachToParent([block]);
        const onPropsChanged$ = new Subject<void>();
        const closeToolbar$ = new Subject<boolean>();
        const setInput = vi.fn().mockName('setInput');
        const scheduleParentOf = vi.spyOn(plugin as any, '_scheduleParentOf').mockReturnValue(undefined);
        const getBlockById = vi.fn().mockName('getBlockById').mockReturnValueOnce(block).mockReturnValueOnce(block);
        const overlayService = {
            createConnectedOverlay: vi.fn().mockName('createConnectedOverlay').mockReturnValue({
                componentRef: {
                    setInput,
                    instance: {
                        onPropsChanged$,
                    },
                },
            }),
        };
        (plugin as any).doc = {
            isReadonly: false,
            getBlockById,
            overlayService,
        };
        (plugin as any)._closeToolbar$ = closeToolbar$;
        const { ctx, host } = createPrefixMouseDownContext('ordered-1');
        (plugin as any).onMouseDown(ctx);
        getBlockById.mockImplementation(() => {
            throw new Error('missing');
        });
        onPropsChanged$.next();

        expect(setInput).toHaveBeenCalledWith('orderedBlock', block);
        expect(scheduleParentOf).not.toHaveBeenCalled();
        host.remove();
    });

    it('restores ordered numbering when undoing and redoing a depth change on an ordered sibling', async () => {
        const { onPropsUpdate$, plugin, registerParent } = createPluginHarness();
        const blocks = [
            createOrderedBlock('ordered-1', { depth: 0, order: 0 }),
            createOrderedBlock('ordered-2', { depth: 0, order: 1 }),
            createOrderedBlock('ordered-3', { depth: 0, order: 2 }),
        ];
        const parent = attachToParent(blocks);
        registerParent(parent, blocks);

        // Tab indent on ordered-2
        blocks[1].props['depth'] = 1;
        triggerPropsChanged(onPropsUpdate$, blocks[1], ['depth']);
        await waitForAutoOrder();
        expect(blocks.map(block => block.props['order'])).toEqual([0, 0, 1]);

        // Undo reverts depth only; order must be repaired back to [0, 1, 2]
        blocks[1].props['depth'] = 0;
        triggerPropsChanged(onPropsUpdate$, blocks[1], ['depth'], { isUndoRedo: true });
        await waitForAutoOrder();
        expect(blocks.map(block => block.props['order'])).toEqual([0, 1, 2]);

        // Redo reapplies depth only; order must be repaired back to [0, 0, 1]
        blocks[1].props['depth'] = 1;
        triggerPropsChanged(onPropsUpdate$, blocks[1], ['depth'], { isUndoRedo: true });
        await waitForAutoOrder();
        expect(blocks.map(block => block.props['order'])).toEqual([0, 0, 1]);

        plugin.destroy();
    });

    it('restores ordered numbering on undo for non-ordered depth, heading, start and continuePrevious changes', async () => {
        const { onPropsUpdate$, plugin, registerParent } = createPluginHarness();
        const blocks = [
            createOrderedBlock('ordered-1', { depth: 1, order: 0 }),
            createBlock('para-1', 'paragraph', { depth: 1 }),
            createOrderedBlock('ordered-2', { depth: 1, order: 1 }),
            createOrderedBlock('ordered-3', { depth: 1, order: 2 }),
        ];
        const parent = attachToParent(blocks);
        registerParent(parent, blocks);

        // Outdenting a separating paragraph prunes the depth-1 counter
        blocks[1].props['depth'] = 0;
        triggerPropsChanged(onPropsUpdate$, blocks[1], ['depth']);
        await waitForAutoOrder();
        expect([blocks[0].props['order'], blocks[2].props['order'], blocks[3].props['order']])
            .toEqual([0, 0, 1]);

        // Undoing paragraph depth restores continuous numbering
        blocks[1].props['depth'] = 1;
        triggerPropsChanged(onPropsUpdate$, blocks[1], ['depth'], { isUndoRedo: true });
        await waitForAutoOrder();
        expect([blocks[0].props['order'], blocks[2].props['order'], blocks[3].props['order']])
            .toEqual([0, 1, 2]);

        // Explicit start change followed by undo restores continuous numbering
        blocks[2].props['start'] = 5;
        triggerPropsChanged(onPropsUpdate$, blocks[2], ['start']);
        await waitForAutoOrder();
        expect([blocks[0].props['order'], blocks[2].props['order'], blocks[3].props['order']])
            .toEqual([0, 4, 5]);

        delete blocks[2].props['start'];
        triggerPropsChanged(onPropsUpdate$, blocks[2], ['start'], { isUndoRedo: true });
        await waitForAutoOrder();
        expect([blocks[0].props['order'], blocks[2].props['order'], blocks[3].props['order']])
            .toEqual([0, 1, 2]);

        // Heading change followed by undo restores numbering
        blocks[2].props['heading'] = 1;
        triggerPropsChanged(onPropsUpdate$, blocks[2], ['heading']);
        await waitForAutoOrder();
        expect([blocks[0].props['order'], blocks[2].props['order'], blocks[3].props['order']])
            .toEqual([0, 0, 0]);

        delete blocks[2].props['heading'];
        triggerPropsChanged(onPropsUpdate$, blocks[2], ['heading'], { isUndoRedo: true });
        await waitForAutoOrder();
        expect([blocks[0].props['order'], blocks[2].props['order'], blocks[3].props['order']])
            .toEqual([0, 1, 2]);

        plugin.destroy();
    });

    it('still skips order recalculation when undoing a marker-style-only change on a mounted block', async () => {
        const { onPropsUpdate$, contentChange$, plugin, registerParent, updateBlockProps } = createPluginHarness();
        const blocks = [
            createOrderedBlock('ordered-1', { order: 0 }),
            createOrderedBlock('ordered-2', { order: 5 }),
        ];
        const parent = attachToParent(blocks);
        registerParent(parent, blocks);

        triggerPropsChanged(onPropsUpdate$, blocks[0], ['ms'], { isUndoRedo: true });
        contentChange$.next({
            blockIds: ['ordered-1'],
            kinds: ['props'],
            origin: 'undo',
            local: true,
            isUndoRedo: true,
        });
        await waitForAutoOrder();

        expect(updateBlockProps).not.toHaveBeenCalled();
        expect(blocks[1].props['order']).toBe(5);
        plugin.destroy();
    });

    it('restores numbering on child undo without backfilling marker style and keeps remote children ignored', async () => {
        const { onChildrenUpdate$, plugin, registerParent, updateBlockProps } = createPluginHarness();
        const first = createOrderedBlock('ordered-1', { order: 0, ms: 'a2' });
        const restored = createOrderedBlock('ordered-2', { order: 1 });
        const third = createOrderedBlock('ordered-3', { order: 1 });
        const blocks = [first, restored, third];
        const parent = attachToParent(blocks);
        registerParent(parent, blocks);

        // Remote children update remains ignored
        triggerInserted(onChildrenUpdate$, parent, restored, { local: false });
        await waitForAutoOrder();
        expect(updateBlockProps).not.toHaveBeenCalled();

        // Local undo restoring ordered-2 repairs third's order without mutating restored's ms
        triggerInserted(onChildrenUpdate$, parent, restored, { isUndoRedo: true, local: true });
        await waitForAutoOrder();

        expect(blocks.map(block => block.props['order'])).toEqual([0, 1, 2]);
        expect(restored.props['ms']).toBeUndefined();
        expect(updateBlockProps).toHaveBeenCalledTimes(1);
        expect(updateBlockProps).toHaveBeenCalledWith('ordered-3', { order: 2 });
        plugin.destroy();
    });

    it('repairs numbering on undo/redo when the changed block or container is virtualized offscreen', async () => {
        const { contentChange$, structureChange$, undoRedoing$, mountedIds, plugin, registerParent } = createPluginHarness();
        const blocks = [
            createOrderedBlock('ordered-1', { depth: 0, order: 0 }),
            createOrderedBlock('ordered-2', { depth: 0, order: 0 }),
            createOrderedBlock('ordered-3', { depth: 0, order: 1 }),
        ];
        const parent = attachToParent(blocks);
        registerParent(parent, blocks);
        // Simulate ordered-2 scrolled offscreen (DocCRUD skips onPropsUpdate$)
        mountedIds.delete('ordered-2');

        contentChange$.next({
            blockIds: ['ordered-2'],
            kinds: ['props'],
            origin: 'undo',
            local: true,
            isUndoRedo: true,
        });
        await waitForAutoOrder();
        expect(blocks.map(block => block.props['order'])).toEqual([0, 1, 2]);

        // Simulate unmounted parent container during undo structural restore
        blocks[2].props['order'] = 1;
        mountedIds.delete(parent.id);
        undoRedoing$.next(true);
        structureChange$.next({
            revision: 1,
            reachableAddedIds: ['ordered-2'],
            reachableRemovedIds: [],
            affectedParentIds: [parent.id],
        });
        undoRedoing$.next(false);
        await waitForAutoOrder();
        expect(blocks.map(block => block.props['order'])).toEqual([0, 1, 2]);

        plugin.destroy();
    });

    it('restores numbering across real Yjs UndoManager undo and redo without polluting history stacks', async () => {
        const yDoc = new Y.Doc();
        const yBlockMap = yDoc.getMap<Y.Map<any>>('blocks');
        const yUndoManager = new Y.UndoManager(yBlockMap, {
            captureTimeout: 500,
            trackedOrigins: new Set([null]),
        });
        const onChildrenUpdate$ = new Subject<any>();
        const onPropsUpdate$ = new Subject<any>();
        const rootChildren = new Y.Array<string>();

        const makeYBlock = (id: string, flavour: string, props: Record<string, any>) => {
            const yBlock = new Y.Map<any>();
            yBlock.set('id', id);
            yBlock.set('flavour', flavour);
            const yProps = new Y.Map<any>();
            Object.entries(props).forEach(([k, v]) => yProps.set(k, v));
            yBlock.set('props', yProps);
            return yBlock;
        };

        yDoc.transact(() => {
            const root = makeYBlock('root', 'root', {});
            root.set('children', rootChildren);
            yBlockMap.set('root', root);
            const b1 = makeYBlock('o1', 'ordered', { depth: 0, order: 0 });
            const b2 = makeYBlock('o2', 'ordered', { depth: 0, order: 1 });
            const b3 = makeYBlock('o3', 'ordered', { depth: 0, order: 2 });
            yBlockMap.set('o1', b1);
            yBlockMap.set('o2', b2);
            yBlockMap.set('o3', b3);
            rootChildren.push(['o1', 'o2', 'o3']);
        }, 'init');

        const readProps = (id: string) => (yBlockMap.get(id)?.get('props') as Y.Map<any>)?.toJSON();
        const readOrders = () => ['o1', 'o2', 'o3'].map(id => readProps(id)?.['order']);
        const readDepths = () => ['o1', 'o2', 'o3'].map(id => readProps(id)?.['depth']);

        const observer = (events: Y.YEvent<any>[], tr: Y.Transaction) => {
            const propsTransactions: any[] = [];
            events.forEach(ev => {
                if (ev.path.length === 2 && ev.path[1] === 'props') {
                    const blockId = ev.path[0] as string;
                    const yBlock = yBlockMap.get(blockId);
                    if (!yBlock)
                        return;
                    propsTransactions.push({
                        block: { id: blockId, flavour: yBlock.get('flavour'), props: readProps(blockId) },
                        changes: ev.changes.keys,
                    });
                }
            });
            if (propsTransactions.length) {
                onPropsUpdate$.next({
                    isUndoRedo: tr.origin instanceof Y.UndoManager,
                    origin: tr.origin,
                    local: tr.local,
                    transactions: propsTransactions,
                });
            }
        };
        yBlockMap.observeDeep(observer);

        const plugin = new OrderedBlockPlugin();
        (plugin as any).doc = {
            isReadonly: false,
            onChildrenUpdate$,
            onPropsUpdate$,
            model: {
                getParentId: (id: string) => (id === 'root' ? null : 'root'),
                getChildrenIds: (id: string) => (id === 'root' ? rootChildren.toArray() : []),
                getFlavour: (id: string) => yBlockMap.get(id)?.get('flavour'),
                getProps: (id: string) => readProps(id),
            },
            crud: {
                transact: (fn: () => void, origin: any = null) => yDoc.transact(fn, origin),
                updateBlockProps: (id: string, patch: IBlockProps) => {
                    const yProps = yBlockMap.get(id)?.get('props') as Y.Map<any>;
                    yDoc.transact(() => {
                        Object.entries(patch).forEach(([k, v]) => {
                            if (v === null)
                                yProps.delete(k);
                            else
                                yProps.set(k, v);
                        });
                    }, null);
                },
            },
        };
        plugin.init();

        // 1. User presses Tab on o2 (normal tracked transaction, origin = null)
        yDoc.transact(() => {
            ;
            (yBlockMap.get('o2')!.get('props') as Y.Map<any>).set('depth', 1);
        }, null);
        await waitForAutoOrder();
        expect(readDepths()).toEqual([0, 1, 0]);
        expect(readOrders()).toEqual([0, 0, 1]);
        expect(yUndoManager.undoStack.length).toBe(1);
        expect(yUndoManager.redoStack.length).toBe(0);

        // 2. User presses Undo -> depth & orders both recover, redoStack stays intact
        yUndoManager.undo();
        await waitForAutoOrder();
        expect(readDepths()).toEqual([0, 0, 0]);
        expect(readOrders()).toEqual([0, 1, 2]);
        expect(yUndoManager.canUndo()).toBe(false);
        expect(yUndoManager.canRedo()).toBe(true);

        // 3. User presses Redo -> depth & orders both reapply, undoStack stays clean
        yUndoManager.redo();
        await waitForAutoOrder();
        expect(readDepths()).toEqual([0, 1, 0]);
        expect(readOrders()).toEqual([0, 0, 1]);
        expect(yUndoManager.canUndo()).toBe(true);
        expect(yUndoManager.canRedo()).toBe(false);

        // 4. Undo once more -> back to [0, 1, 2]
        yUndoManager.undo();
        await waitForAutoOrder();
        expect(readDepths()).toEqual([0, 0, 0]);
        expect(readOrders()).toEqual([0, 1, 2]);

        // Verify ORIGIN_SYSTEM_REPAIR remained untracked
        expect(yUndoManager.trackedOrigins.has(ORIGIN_SYSTEM_REPAIR)).toBe(false);

        plugin.destroy();
        yBlockMap.unobserveDeep(observer);
        yUndoManager.destroy();
        yDoc.destroy();
    });
});
