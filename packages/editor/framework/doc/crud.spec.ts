import type { Mock } from "vitest";
import { applyDocumentStructurePlan } from './structure-transform';
import { BlockMutationPolicyManager } from './block-mutation-policy';
import { BaseBlockComponent } from '../block-std/block/component/base-block';
import { TableBlockSchema, TableRowBlockSchema, TableCellBlockSchema, RenderUnitBlockSchema, PageDividerBlockSchema, RootBlockSchema, CalloutBlockSchema, ParagraphBlockSchema, ObjectGroupBlockSchema, ImageBlockSchema, CaptionBlockSchema } from "../../blocks";
import { SchemaManager } from "../block-std/schema";
import * as Y from 'yjs';
import { BehaviorSubject, Subject } from 'rxjs';
import { BlockNodeType, IBlockSnapshot, NativeBlockModel, YBlock, native2YBlock } from "../block-std";
import { BlockSelection } from '../modules/selection/blockSelection';
import { lazyBoundaryPoint, lazyPoint } from '../modules/selection/normalize';
import { DocCRUD } from "./crud";
import { BlockModelGraph } from "./model-graph";
import { RemoteSelectionReconciler } from '../modules/selection/remote-selection-reconciler';
import { DOMSelectionSurfaceAdapter } from '../modules/selection/surface-adapter';
import { BlockReadonlyError, BlockReadonlyOperation } from "./block-readonly.types";
import { ORIGIN_READONLY_VIEW_PROJECTION } from "./origins";

type MockBlockRef = {
    instance: MockBlockInstance;
    hostView: {
        destroyed: boolean;
    };
    setInput: (name: string, value: unknown) => void;
};

type MockChildrenRenderRef = {
    items: MockBlockRef[];
    readonly ids: string[];
    readonly length: number;
    containerElement: HTMLElement;
    get: (index: number) => MockBlockRef | undefined;
    splice: (index: number, deleteCount: number, ...items: MockBlockRef[]) => MockBlockRef[];
};

class MockBlockInstance {
    parentId: string | null;
    isAttached = true;
    readonly onChildrenChange = vi.fn().mockName('onChildrenChange');
    readonly onPropsChange = {
        emit: vi.fn().mockName('emit')
    };
    readonly changeDetectorRef = {
        markForCheck: vi.fn().mockName('markForCheck')
    };
    readonly hostElement = document.createElement('div');
    readonly onTextChange = {
        next: vi.fn().mockName('next')
    };
    readonly _applyDeltaToView = vi.fn().mockName('_applyDeltaToView');
    readonly rerender = vi.fn().mockName('rerender');
    readonly childrenRenderRef: MockChildrenRenderRef;
    _childrenIds: string[];
    doc: any = null;

    constructor(private readonly store: Map<string, MockBlockRef>, public readonly id: string, public readonly flavour: BlockCraft.BlockFlavour, public readonly nodeType: BlockNodeType, public readonly yBlock: YBlock, parentId: string | null) {
        this.parentId = parentId;
        this._childrenIds = nodeType === BlockNodeType.editable ? [] : (yBlock.get('children') as Y.Array<string>).toArray();
        if (nodeType === BlockNodeType.root) {
            this.hostElement.setAttribute('contenteditable', 'true');
            this.hostElement.tabIndex = 0;
        }

        const items: MockBlockRef[] = [];
        this.childrenRenderRef = {
            items,
            get ids() {
                return items.map(item => item.instance.id);
            },
            get length() {
                return items.length;
            },
            containerElement: this.hostElement,
            get: (index: number) => items[index],
            splice: (index: number, deleteCount: number, ...newItems: MockBlockRef[]) => items.splice(index, deleteCount, ...newItems)
        };
    }

    get childrenIds() {
        return Object.getOwnPropertyDescriptor(BaseBlockComponent.prototype, 'childrenIds')!.get!.call(this) as string[];
    }

    get childrenLength() {
        return this._childrenIds.length;
    }

    get yText() {
        return this.yBlock.get('children') as unknown as Y.Text;
    }

    get textLength() {
        return this.nodeType === BlockNodeType.editable ? this.yText.length : 0;
    }

    getIndexOfParent() {
        if (!this.parentId)
            return -1;
        return this.store.get(this.parentId)?.instance.childrenIds.indexOf(this.id) ?? -1;
    }

    detach() {
        this.isAttached = false;
    }

    reattach() {
        this.isAttached = true;
    }
}

const createEditableSnapshot = (id: string, text = ''): IBlockSnapshot => ({
    id,
    flavour: 'paragraph',
    nodeType: BlockNodeType.editable,
    props: { depth: 0 },
    meta: {},
    children: text ? [{ insert: text }] : []
});

const createRootSnapshot = (id: string, children: IBlockSnapshot[] = []): IBlockSnapshot => ({
    id,
    flavour: 'root',
    nodeType: BlockNodeType.root,
    props: {},
    meta: {},
    children
});

const createBlockRef = (store: Map<string, MockBlockRef>, yBlock: YBlock, parentId: string | null = null): MockBlockRef => {
    const ref: MockBlockRef = {
        instance: new MockBlockInstance(store, yBlock.get('id'), yBlock.get('flavour'), yBlock.get('nodeType'), yBlock, parentId),
        hostView: { destroyed: false },
        setInput: (name: string, value: unknown) => {
            if (name === 'yBlock') {
                ;
                (ref.instance as {
                    yBlock: YBlock;
                }).yBlock = value as YBlock;
            }
            else if (name === 'model') {
                ;
                (ref.instance as unknown as {
                    _native?: unknown;
                })._native = value;
            }
        },
    };
    store.set(ref.instance.id, ref);
    return ref;
};

const createDocHarness = (realModel = false) => {
    const yDoc = new Y.Doc();
    const yBlockMap = yDoc.getMap<YBlock>('blocks');
    const rootSnapshot = createRootSnapshot('root');
    const rootYBlock = native2YBlock({
        id: rootSnapshot.id,
        flavour: rootSnapshot.flavour,
        nodeType: rootSnapshot.nodeType,
        props: rootSnapshot.props,
        meta: rootSnapshot.meta,
        children: []
    } as NativeBlockModel);
    yBlockMap.set(rootSnapshot.id, rootYBlock);

    const store = new Map<string, MockBlockRef>();
    const rootRef = createBlockRef(store, rootYBlock);
    const createdParagraphs: IBlockSnapshot[] = [];

    const vm = {
        usesSparseRoot: false,
        _isSparsePlacementParent: () => false,
        applySparseRootChildrenDelta: vi.fn().mockName('applySparseRootChildrenDelta'),
        _reconcileSparseRootChildren: vi.fn().mockName('_reconcileSparseRootChildren').mockImplementation((ids: readonly string[]) => {
            rootRef.instance._childrenIds = [...ids];
        }),
        isMounted: (id: string) => (store.get(id)?.instance as any)?.isAttached !== false,
        retainComponentSubtree: vi.fn().mockName('retainComponentSubtree').mockImplementation((component: MockBlockRef) => {
            component.instance.detach();
        }),
        retainRootChild: vi.fn().mockName('retainRootChild').mockImplementation((id: string) => {
            const component = store.get(id);
            if (!component)
                return undefined;
            component.instance.hostElement.remove();
            component.instance.parentId = rootRef.instance.id;
            component.instance.detach();
            return component;
        }),
        ensureRootChildComponent: vi.fn().mockName('ensureRootChildComponent').mockImplementation((id: string) => {
            const existing = store.get(id);
            if (existing)
                return existing;
            const yBlock = yBlockMap.get(id);
            if (!yBlock)
                return undefined;
            const created = createBlockRef(store, yBlock, rootRef.instance.id);
            created.instance.doc = rootRef.instance.doc;
            return created;
        }),
        get: (id: string) => store.get(id),
        deleteByIds: (ids: string[]) => {
            ids.forEach(id => {
                store.delete(id);
            });
        },
        destroy: vi.fn().mockName('destroy').mockImplementation((id: string) => {
            store.get(id)?.instance.hostElement.remove();
            store.delete(id);
        }),
        insert: (parent: MockBlockRef, index: number, comps: MockBlockRef[]) => {
            const next = parent.instance.childrenRenderRef.items[index];
            if (next) {
                next.instance.hostElement.before(...comps.map(comp => comp.instance.hostElement));
            }
            else {
                parent.instance.hostElement.append(...comps.map(comp => comp.instance.hostElement));
            }
            parent.instance.childrenRenderRef.splice(index, 0, ...comps);
            comps.forEach(comp => {
                comp.instance.parentId = parent.instance.id;
                if (parent.instance.isAttached)
                    comp.instance.reattach();
                else
                    comp.instance.detach();
            });
        },
        createComponentByYBlocks: (yBlocks: Record<string, YBlock>) => {
            const created: Record<string, MockBlockRef> = {};
            Object.values(yBlocks).forEach(yBlock => {
                const existing = store.get(yBlock.get('id'));
                if (existing) {
                    created[existing.instance.id] = existing;
                    return;
                }
                const ref = createBlockRef(store, yBlock);
                ref.instance.doc = rootRef.instance.doc;
                created[ref.instance.id] = ref;
            });
            return created as unknown as Record<string, BlockCraft.BlockComponentRef>;
        }
    };

    const selectionChange$ = new BehaviorSubject<any>(null);
    const selection: any = {
        selectionChange$,
        changeObserve: () => selectionChange$.asObservable(),
        replay: vi.fn().mockName('replay').mockImplementation((value: any) => selectionChange$.next(value)),
        recalculate: vi.fn().mockName('recalculate'),
        restoreBookmark: vi.fn().mockName('restoreBookmark'),
    };
    Object.defineProperty(selection, 'value', {
        get: () => selectionChange$.value,
        set: (value: any) => selectionChange$.next(value),
    });

    const destroyCallbacks: Array<() => void> = [];

    const readonlyManager = {
        runSystemRepair: vi.fn().mockName('runSystemRepair').mockImplementation(<T>(mutation: () => T) => mutation()),
        assertTextWritable: vi.fn().mockName('assertTextWritable'),
        assertPropsWritable: vi.fn().mockName('assertPropsWritable'),
        assertInsertable: vi.fn().mockName('assertInsertable'),
        assertRemovable: vi.fn().mockName('assertRemovable'),
        assertMovable: vi.fn().mockName('assertMovable'),
        assertUndoRedoWritable: vi.fn().mockName('assertUndoRedoWritable'),
    };

    const doc = {
        yDoc,
        yBlockMap,
        readonlyManager,
        model: {
            structureChange$: new Subject<{
                affectedParentIds: string[];
            }>(),
            exists: (id: string) => yBlockMap.has(id),
            synchronizeParentBeforeView: vi.fn().mockName('synchronizeParentBeforeView'),
            getYBlock: (id: string) => yBlockMap.get(id),
            getParentId: (id: string) => {
                for (const [candidateId, candidate] of yBlockMap.entries()) {
                    const children = candidate.get('children');
                    if (children instanceof Y.Array && children.toArray().includes(id))
                        return candidateId;
                }
                return null;
            },
            indexInParent: (id: string) => {
                for (const candidate of yBlockMap.values()) {
                    const children = candidate.get('children');
                    if (!(children instanceof Y.Array))
                        continue;
                    const index = children.toArray().indexOf(id);
                    if (index >= 0)
                        return index;
                }
                return -1;
            },
            getChildrenIds: (id: string) => {
                const children = yBlockMap.get(id)?.get('children');
                return children instanceof Y.Array ? children.toArray() : [];
            },
        },
        vm,
        selection,
        root: rootRef.instance,
        rootId: rootRef.instance.id,
        isInitialized: true,
        ngZone: {
            run: (fn: () => void) => fn()
        },
        logger: {
            warn: vi.fn().mockName('warn')
        },
        event: {
            status: {
                isComposing: false,
            },
        },
        inputManger: {
            compositionSession: {
                isActive: false,
                shouldDeferPatch: vi.fn().mockName('shouldDeferPatch').mockReturnValue(false),
                deferPatch: vi.fn().mockName('deferPatch'),
                handleBlocksDeleted: vi.fn().mockName('handleBlocksDeleted'),
            },
        },
        messageService: {
            warn: vi.fn().mockName('warn')
        },
        schemas: {
            get: vi.fn().mockName('get').mockImplementation((flavour: string) => ({
                flavour,
                metadata: {
                    label: flavour,
                    renderUnit: flavour === 'root'
                }
            })),
            isValidChildren: vi.fn().mockName('isValidChildren').mockReturnValue(true),
            isValidChildrenForInstance: vi.fn().mockName('isValidChildrenForInstance').mockReturnValue(true),
            createSnapshot: vi.fn().mockName('createSnapshot').mockImplementation((flavour: string) => {
                const snapshot = createEditableSnapshot(`${flavour}-auto-${createdParagraphs.length + 1}`);
                createdParagraphs.push(snapshot);
                return snapshot;
            })
        },
        getBlockById: (id: string) => {
            const block = store.get(id)?.instance;
            if (!block)
                throw new Error(`Block not found: ${id}`);
            return block as unknown as BlockCraft.BlockComponent;
        },
        afterInit: (fn: (root: BlockCraft.IBlockComponents['root']) => void) => {
            fn(rootRef.instance as unknown as BlockCraft.IBlockComponents['root']);
        },
        isEditable: (block: {
            nodeType: BlockNodeType;
        }) => block.nodeType === BlockNodeType.editable,
        onDestroy$: new Subject<void>(),
        onDestroy: (fn: () => void) => destroyCallbacks.push(fn)
    };

    if (realModel) {
        const graph = new BlockModelGraph(doc as unknown as BlockCraft.Doc);
        doc.model = graph as unknown as typeof doc.model;
        graph.build(doc.rootId);
        destroyCallbacks.push(() => graph.destroy());
    }

    store.forEach(ref => ref.instance.doc = doc);

    const crud = new DocCRUD(doc as unknown as BlockCraft.Doc);
    (doc as any).crud = crud;
    const remoteSelectionReconciler = new RemoteSelectionReconciler(doc as unknown as BlockCraft.Doc, crud.remoteSyncLifecycle$, selectionChange$, new DOMSelectionSurfaceAdapter(doc as unknown as BlockCraft.Doc));

    const destroy = () => {
        remoteSelectionReconciler.destroy();
        doc.isInitialized = false;
        destroyCallbacks.forEach(fn => fn());
        selectionChange$.complete();
        rootRef.instance.hostElement.remove();
        yDoc.destroy();
    };

    return {
        crud,
        doc,
        rootRef,
        rootHost: rootRef.instance.hostElement,
        store,
        selection,
        selectionChange$,
        createdParagraphs,
        yDoc,
        destroy,
    };
};

/**
 * Replay a mutation as a *remote* transaction: clone current state into a
 * second Y.Doc, mutate it there, then apply the resulting update back. The
 * observer on the original doc sees `tr.local === false`, exercising the
 * collaboration path.
 */
const applyRemoteUpdate = (yDoc: Y.Doc, mutate: (blocks: Y.Map<YBlock>) => void) => {
    const remote = new Y.Doc();
    Y.applyUpdate(remote, Y.encodeStateAsUpdate(yDoc));
    let update: Uint8Array | null = null;
    const handler = (u: Uint8Array) => { update = u; };
    remote.on('update', handler);
    remote.transact(() => mutate(remote.getMap<YBlock>('blocks')));
    remote.off('update', handler);
    if (update)
        Y.applyUpdate(yDoc, update);
};

const nextFrame = () => new Promise<void>(resolve => requestAnimationFrame(() => resolve()));

const createTextSelection = (doc: any, blockId: string, offset: number) => {
    const point = lazyPoint({ blockId, type: 'text', offset }, doc.getBlockById);
    return new BlockSelection(point, point, blockId, doc.getBlockById, () => 0);
};

const createBoundarySelection = (doc: any, blockId: string, index: number) => {
    const point = lazyBoundaryPoint(blockId, index, doc.getBlockById);
    return new BlockSelection(point, point, blockId, doc.getBlockById, () => 0);
};

describe('DocCRUD', () => {
    it('原子结构变换经真实 CRUD 观察器更新保留子树的 DOM 父级，并单步撤销重做', async () => {
        const h = createDocHarness(true);
        const doc = h.doc as any;
        doc.schemas = new SchemaManager([RootBlockSchema, ParagraphBlockSchema, RenderUnitBlockSchema]);
        doc.config = { authorizeStructureTransform: () => true };
        doc.mutationPolicy = new BlockMutationPolicyManager(doc);
        doc.exportSnapshot = () => doc.model.toSnapshot(doc.rootId);
        // 这个轻量 VM 的默认桩只创建扁平节点；本例补齐真实 DocVM 的递归挂载合同。
        const create = doc.vm.createComponentByYBlocks;
        doc.vm.createComponentByYBlocks = (blocks: Record<string, YBlock>) => {
            const refs = create(blocks);
            const mount = (ref: MockBlockRef) => {
                if (ref.instance.nodeType === BlockNodeType.editable)
                    return;
                const children = doc.model.getChildrenIds(ref.instance.id).map((id: string) => {
                    const existing = h.store.get(id);
                    const child = existing ?? create({ [id]: doc.yBlockMap.get(id) })[id];
                    if (!existing)
                        mount(child);
                    return child;
                });
                if (children.length && !ref.instance.childrenRenderRef.length)
                    doc.vm.insert(ref, 0, children);
            };
            Object.values(refs).forEach(ref => mount(ref as MockBlockRef));
            return refs;
        };
        const old = RenderUnitBlockSchema.createSnapshot();
        old.children = [ParagraphBlockSchema.createSnapshot('保留')];
        const next = RenderUnitBlockSchema.createSnapshot();
        h.crud.insertBlockSnapshots(doc.rootId, 0, [old]);
        await nextFrame();
        h.crud.undoManager.clearHistory();
        const childId = old.children[0].id;
        const yText = doc.yBlockMap.get(childId).get('children');
        const updates = vi.fn().mockName('updates');
        h.yDoc.on('update', updates);
        applyDocumentStructurePlan(doc, { purpose: 'test', children: [next], retainedChildren: [{ sourceId: old.id, targetId: next.id }] });
        await nextFrame();
        expect(updates).toHaveBeenCalledTimes(1);
        expect(doc.yBlockMap.get(childId).get('children')).toBe(yText);
        expect(h.store.get(childId)?.instance.parentId).toBe(next.id);
        expect(h.store.get(next.id)?.instance.hostElement.contains(h.store.get(childId)!.instance.hostElement)).toBe(true);
        h.crud.undoManager.undo();
        await nextFrame();
        expect(h.store.get(childId)?.instance.parentId).toBe(old.id);
        h.crud.undoManager.redo();
        await nextFrame();
        expect(h.store.get(childId)?.instance.parentId).toBe(next.id);
        h.destroy();
    });

    it('填写区段落转换是单个事务，撤销和重做恢复提示与富文本', async () => {
        const h = createDocHarness();
        const region = RenderUnitBlockSchema.createSnapshot();
        region.meta['tplRegion'] = true;
        const paragraph = createEditableSnapshot('placeholder-source', '保留内容');
        paragraph.meta = { plh: '请填写', plhMode: 'always' };
        h.crud.insertBlockSnapshots('root', 0, [region]);
        h.crud.insertBlockSnapshots(region.id, 0, [paragraph]);
        await nextFrame();
        h.crud.undoManager.clearHistory();
        const updates = vi.fn().mockName('updates');
        h.yDoc.on('update', updates);
        const replacement = { ...createEditableSnapshot('converted-bullet', '保留内容'), flavour: 'bullet' as const,
            meta: { plh: '请填写', plhMode: 'always' as const } };
        h.crud.replaceWithSnapshots(paragraph.id, [replacement]);
        expect(updates).toHaveBeenCalledTimes(1);
        await nextFrame();
        expect(h.doc.model.getChildrenIds(region.id)).toEqual([replacement.id]);
        h.crud.undoManager.undo();
        await nextFrame();
        expect(h.doc.model.getChildrenIds(region.id)).toEqual([paragraph.id]);
        expect(h.doc.model.getYBlock(paragraph.id)!.get('meta').get('plh')).toBe('请填写');
        h.crud.undoManager.redo();
        await nextFrame();
        expect(h.doc.model.getChildrenIds(region.id)).toEqual([replacement.id]);
        expect(h.doc.model.getYBlock(replacement.id)!.get('meta').get('plhMode')).toBe('always');
        expect((h.doc.model.getYBlock(replacement.id)!.get('children') as unknown as Y.Text).toString()).toBe('保留内容');
        h.destroy();
    });

    for (const schema of [PageDividerBlockSchema]) {
        it(`${schema.flavour} 只允许写入 root，拒绝嵌套快照和移动且不产生残留数据`, () => {
            const { crud, doc, destroy } = createDocHarness();
            const schemas = new SchemaManager([PageDividerBlockSchema, TableBlockSchema, TableRowBlockSchema, TableCellBlockSchema, RenderUnitBlockSchema, RootBlockSchema, CalloutBlockSchema, ParagraphBlockSchema]);
            (doc as any).schemas = schemas;
            const container: IBlockSnapshot = {
                id: 'container', flavour: 'callout', nodeType: BlockNodeType.block,
                props: {}, meta: {}, children: [],
            };
            crud.insertBlockSnapshots('root', 0, [container]);
            const divider = schema.createSnapshot();
            expect(() => crud.insertBlockSnapshots('container', 0, [divider])).toThrow();
            expect(doc.yBlockMap.has(divider.id)).toBe(false);
            const nested = { ...container, id: 'nested', children: [divider] };
            expect(() => crud.insertBlockSnapshots('root', 0, [nested])).toThrow();
            expect(doc.yBlockMap.has('nested')).toBe(false);
            expect(doc.yBlockMap.has(divider.id)).toBe(false);
            expect(crud.insertBlockSnapshots('root', 1, [divider])).toEqual([divider.id]);
            expect(() => crud.moveBlocks('root', 1, 1, 'container', 0)).toThrow();
            expect(doc.model.getChildrenIds('root')).toEqual(['container', divider.id]);
            expect(crud.insertBlockSnapshots('container', 0, [createEditableSnapshot('ordinary')])).toEqual(['ordinary']);
            destroy();
        });
    }

    it('组合拒绝普通块和嵌套组合写入，保留浮动对象的插入和移动', () => {
        const { crud, doc, destroy } = createDocHarness();
        (doc as any).schemas = new SchemaManager([
            RootBlockSchema, ParagraphBlockSchema, ObjectGroupBlockSchema, ImageBlockSchema, CaptionBlockSchema,
        ]);
        const group = ObjectGroupBlockSchema.createSnapshot({ width: 200, height: 100 });
        crud.insertBlockSnapshots('root', 0, [group]);
        const paragraph = createEditableSnapshot('ordinary');
        const nestedGroup = ObjectGroupBlockSchema.createSnapshot();
        for (const snapshot of [paragraph, nestedGroup]) {
            expect(() => crud.insertBlockSnapshots(group.id, 0, [snapshot])).toThrow();
            expect(doc.yBlockMap.has(snapshot.id)).toBe(false);
        }
        expect(doc.model.getChildrenIds(group.id)).toEqual([]);

        crud.insertBlockSnapshots('root', 1, [paragraph, nestedGroup]);
        for (const index of [1, 2]) {
            expect(() => crud.moveBlocks('root', index, 1, group.id, 0)).toThrow();
        }
        expect(doc.model.getChildrenIds('root')).toEqual([group.id, paragraph.id, nestedGroup.id]);
        expect(doc.model.getChildrenIds(group.id)).toEqual([]);

        const image = ImageBlockSchema.createSnapshot('image.png', undefined, undefined, '图片说明');
        expect(crud.insertBlockSnapshots(group.id, 0, [image])).toEqual([image.id]);
        const captionIds = doc.model.getChildrenIds(image.id);
        expect(captionIds.length).toBe(1);
        expect(doc.yBlockMap.get(captionIds[0])!.get('flavour')).toBe('caption');
        const movingImage = ImageBlockSchema.createSnapshot('moving.png');
        crud.insertBlockSnapshots('root', 3, [movingImage]);
        crud.moveBlocks('root', 3, 1, group.id, 1);
        expect(doc.model.getChildrenIds(group.id)).toEqual([image.id, movingImage.id]);
        expect(doc.model.getChildrenIds('root')).toEqual([group.id, paragraph.id, nestedGroup.id]);
        destroy();
    });

    it('组合允许插入和移入填写区，完整保留填写区内部内容', () => {
        const { crud, doc, destroy } = createDocHarness();
        (doc as any).schemas = new SchemaManager([
            RootBlockSchema, ParagraphBlockSchema, ObjectGroupBlockSchema, RenderUnitBlockSchema,
        ]);
        const group = ObjectGroupBlockSchema.createSnapshot({ width: 400, height: 200 });
        crud.insertBlockSnapshots('root', 0, [group]);
        const insertedRegion = RenderUnitBlockSchema.createSnapshot({ incl: ['paragraph'] });
        const insertedParagraph = createEditableSnapshot('inserted-content', '插入填写区内容');
        insertedRegion.children = [insertedParagraph];
        expect(crud.insertBlockSnapshots(group.id, 0, [insertedRegion])).toEqual([insertedRegion.id]);
        expect(doc.model.getChildrenIds(insertedRegion.id)).toEqual([insertedParagraph.id]);

        const movingRegion = RenderUnitBlockSchema.createSnapshot({ incl: ['paragraph'] });
        const movingParagraph = createEditableSnapshot('moving-content', '移动填写区内容');
        movingRegion.children = [movingParagraph];
        crud.insertBlockSnapshots('root', 1, [movingRegion]);
        const yText = doc.yBlockMap.get(movingParagraph.id)!.get('children');
        crud.moveBlocks('root', 1, 1, group.id, 1);
        expect(doc.model.getChildrenIds('root')).toEqual([group.id]);
        expect(doc.model.getChildrenIds(group.id)).toEqual([insertedRegion.id, movingRegion.id]);
        expect(doc.model.getChildrenIds(movingRegion.id)).toEqual([movingParagraph.id]);
        expect(doc.yBlockMap.get(movingParagraph.id)!.get('children')).toBe(yText);
        expect(yText).toEqual(expect.any(Y.Text));
        expect(yText.toString()).toBe('移动填写区内容');
        destroy();
    });

    it('恢复内容区域内的表格写入、嵌套快照和移动，保留表格单元格原有规则', () => {
        const { crud, doc, destroy } = createDocHarness();
        (doc as any).schemas = new SchemaManager([PageDividerBlockSchema, TableBlockSchema, TableRowBlockSchema, TableCellBlockSchema, RenderUnitBlockSchema, RootBlockSchema, ParagraphBlockSchema]);
        const region = RenderUnitBlockSchema.createSnapshot();
        const table = TableBlockSchema.createSnapshot(1, 1);
        region.children = [table];
        expect(crud.insertBlockSnapshots('root', 0, [region])).toEqual([region.id]);
        const table2 = TableBlockSchema.createSnapshot(1, 1);
        expect(crud.insertBlockSnapshots(region.id, 1, [table2])).toEqual([table2.id]);
        crud.moveBlocks(region.id, 1, 1, 'root', 1);
        crud.moveBlocks('root', 1, 1, region.id, 1);
        expect(doc.model.getChildrenIds(region.id)).toEqual([table.id, table2.id]);
        const rowId = doc.model.getChildrenIds(table.id)[0];
        const cellId = doc.model.getChildrenIds(rowId)[0];
        const nestedRegion = RenderUnitBlockSchema.createSnapshot();
        expect(crud.insertBlockSnapshots(cellId, 0, [nestedRegion])).toEqual([nestedRegion.id]);
        expect(() => crud.insertBlockSnapshots(cellId, 0, [TableBlockSchema.createSnapshot(1, 1)])).toThrow();
        destroy();
    });

    it('scopes readonly-view projection transactions without affecting normal transactions', () => {
        const { crud, doc } = createDocHarness();
        const calls: string[] = [];
        doc.readonlyManager.runSystemRepair.mockImplementation((mutation: () => void) => {
            calls.push('scope:start');
            try {
                mutation();
            }
            finally {
                calls.push('scope:end');
            }
        });

        crud.transact(() => calls.push('projection'), ORIGIN_READONLY_VIEW_PROJECTION);
        crud.transact(() => calls.push('normal'));

        expect(calls).toEqual([
            'scope:start',
            'projection',
            'scope:end',
            'normal',
        ]);
        expect(doc.readonlyManager.runSystemRepair).toHaveBeenCalledTimes(1);
    });

    it('writes untracked block props by model id while revision tracking is active', () => {
        const { crud, doc, store } = createDocHarness();
        const yBlock = native2YBlock({
            id: 'offscreen-props',
            flavour: 'ordered',
            nodeType: BlockNodeType.editable,
            props: { depth: 0, marker: 'remove-me' },
            meta: {},
            children: [],
        } as unknown as NativeBlockModel);
        doc.yBlockMap.set('offscreen-props', yBlock);
        (doc as any).revisions = { isTracking: true };

        crud.updateBlockProps('offscreen-props', {
            depth: 2,
            order: 4,
            marker: null,
        });

        expect(store.has('offscreen-props')).toBe(false);
        expect((yBlock.get('props') as Y.Map<unknown>).toJSON()).toEqual({
            depth: 2,
            order: 4,
        });
        expect(doc.readonlyManager.assertPropsWritable).toHaveBeenCalledTimes(1);
        expect(doc.readonlyManager.assertPropsWritable).toHaveBeenCalledWith('offscreen-props', BlockReadonlyOperation.Props);
    });

    it('writes editable text by model id without a mounted component', () => {
        const { crud, doc, store } = createDocHarness();
        const yBlock = native2YBlock({
            id: 'offscreen',
            flavour: 'paragraph',
            nodeType: BlockNodeType.editable,
            props: { depth: 0 },
            meta: {},
            children: [{ insert: 'abcd' }],
        } as unknown as NativeBlockModel);
        doc.yBlockMap.set('offscreen', yBlock);

        crud.replaceText('offscreen', 1, 2, 'XY');
        crud.applyTextDelta('offscreen', [{ retain: 4 }, { insert: '!' }]);

        expect(store.has('offscreen')).toBe(false);
        expect((yBlock.get('children') as unknown as Y.Text).toString()).toBe('aXYd!');
        expect(vi.mocked(doc.readonlyManager.assertTextWritable).mock.calls).toEqual([
            ['offscreen', BlockReadonlyOperation.Replace],
            ['offscreen', BlockReadonlyOperation.Text],
        ]);
    });

    it('formats editable text by model id without a mounted component', () => {
        const { crud, doc, store } = createDocHarness();
        const yBlock = native2YBlock({
            id: 'offscreen-format',
            flavour: 'paragraph',
            nodeType: BlockNodeType.editable,
            props: { depth: 0 },
            meta: {},
            children: [{ insert: 'abcd' }],
        } as unknown as NativeBlockModel);
        doc.yBlockMap.set('offscreen-format', yBlock);

        crud.formatText('offscreen-format', 1, 2, { 'a:bold': true });

        expect(store.has('offscreen-format')).toBe(false);
        expect((yBlock.get('children') as unknown as Y.Text).toDelta()).toEqual([
            { insert: 'a' },
            { insert: 'bc', attributes: { 'a:bold': true } },
            { insert: 'd' },
        ]);
        expect(doc.readonlyManager.assertTextWritable).toHaveBeenCalledTimes(1);
        expect(doc.readonlyManager.assertTextWritable).toHaveBeenCalledWith('offscreen-format', BlockReadonlyOperation.Format);
    });

    it('routes model-only formatting through Revision while tracking is active', () => {
        const { crud, doc, store } = createDocHarness();
        const yBlock = native2YBlock({
            id: 'offscreen-revision-format',
            flavour: 'paragraph',
            nodeType: BlockNodeType.editable,
            props: { depth: 0 },
            meta: {},
            children: [{ insert: 'abcd' }],
        } as unknown as NativeBlockModel);
        doc.yBlockMap.set('offscreen-revision-format', yBlock);
        const applyDelta = vi.fn().mockName('applyDelta');
        (doc as any).revisions = { isTracking: true, applyDelta };

        crud.formatText('offscreen-revision-format', 1, 2, { width: 120 });

        expect(store.has('offscreen-revision-format')).toBe(false);
        expect(applyDelta).toHaveBeenCalledTimes(1);
        expect(applyDelta).toHaveBeenCalledWith('offscreen-revision-format', [
            { retain: 1 },
            { retain: 2, attributes: { width: 120 } },
        ]);
        expect((yBlock.get('children') as unknown as Y.Text).toString()).toBe('abcd');
    });

    it('emits meta changes by block id when no component is mounted', () => {
        const { crud, doc } = createDocHarness();
        const yBlock = native2YBlock({
            id: 'offscreen',
            flavour: 'paragraph',
            nodeType: BlockNodeType.editable,
            props: { depth: 0 },
            meta: {},
            children: [],
        } as unknown as NativeBlockModel);
        doc.yBlockMap.set('offscreen', yBlock);
        let received: any = null;
        crud.onMetaUpdate$.subscribe(event => received = event);
        (yBlock.get('meta') as Y.Map<unknown>).set('lock', 'user-1');

        expect(received?.transactions).toEqual([expect.objectContaining({
                blockId: 'offscreen',
            })]);
        expect(doc.logger.warn).not.toHaveBeenCalled();
    });

    it('skips uncreated view patches without interrupting mounted updates in the same remote transaction', () => {
        const { crud, doc, rootRef, yDoc, store } = createDocHarness();
        crud.insertBlocks(rootRef.instance.id, 0, [createEditableSnapshot('mounted', 'a')]);
        const offscreen = native2YBlock({
            id: 'offscreen',
            flavour: 'paragraph',
            nodeType: BlockNodeType.editable,
            props: { depth: 0 },
            meta: {},
            children: [{ insert: 'x' }],
        } as unknown as NativeBlockModel);
        doc.yBlockMap.set('offscreen', offscreen);
        doc.logger.warn.mockClear();
        const mounted = store.get('mounted')!.instance;
        mounted._applyDeltaToView.mockClear();
        const metaIds: string[] = [];
        crud.onMetaUpdate$.subscribe(event => {
            metaIds.push(...event.transactions.map(transaction => transaction.blockId));
        });

        applyRemoteUpdate(yDoc, blocks => {
            ;
            (blocks.get('offscreen')!.get('children') as unknown as Y.Text).insert(1, 'y');
            (blocks.get('offscreen')!.get('props') as Y.Map<unknown>).set('depth', 1);
            (blocks.get('offscreen')!.get('meta') as Y.Map<unknown>).set('lock', 'user-1');
            (blocks.get('mounted')!.get('children') as unknown as Y.Text).insert(1, 'b');
        });

        expect(mounted._applyDeltaToView).toHaveBeenCalled();
        expect(metaIds).toContain('offscreen');
        expect(doc.logger.warn).not.toHaveBeenCalled();
    });

    it('does not initialize structural ownership tracking for remote text-only updates', () => {
        const { crud, doc, rootRef, yDoc } = createDocHarness();
        crud.insertBlocks(rootRef.instance.id, 0, [createEditableSnapshot('remote-text-only', 'a')]);

        applyRemoteUpdate(yDoc, blocks => {
            ;
            (blocks.get('remote-text-only')!.get('children') as unknown as Y.Text).insert(1, 'b');
        });

        expect((crud as any)._childrenRepairer._ownershipIndexReady).toBe(false);
    });

    it('reconciles sparse root structure without creating remote inserted components', () => {
        const { crud, doc, rootRef, yDoc, store } = createDocHarness();
        doc.vm.usesSparseRoot = true;

        applyRemoteUpdate(yDoc, blocks => {
            const cBlock = native2YBlock({
                id: 'c',
                flavour: 'paragraph',
                nodeType: BlockNodeType.editable,
                props: { depth: 0 },
                meta: {},
                children: [],
            } as unknown as NativeBlockModel);
            blocks.set('c', cBlock);
            (blocks.get('root')!.get('children') as Y.Array<string>).insert(0, ['c']);
        });

        expect(doc.vm.applySparseRootChildrenDelta).toHaveBeenCalled();
        expect(rootRef.instance.childrenIds).toEqual(['c']);
        expect(store.has('c')).toBe(false);
    });

    it('keeps remote placement insertions model-only while synchronizing the sparse parent', () => {
        const { crud, doc, yDoc, store } = createDocHarness(true);
        const container = RenderUnitBlockSchema.createSnapshot();
        crud.insertBlocks('root', 0, [container]);
        doc.vm.usesSparseRoot = true;
        (doc.vm as any)._isSparsePlacementParent = (id: string) => id === container.id;
        const reconcile = vi.fn().mockName('reconcilePlacement').mockImplementation((id: string, ids: string[]) => {
            store.get(id)!.instance._childrenIds = [...ids];
        });
        (doc.vm as any)._reconcileSparsePlacementChildren = reconcile;
        applyRemoteUpdate(yDoc, blocks => {
            blocks.set('remote-placement-child', native2YBlock({
                ...createEditableSnapshot('remote-placement-child'), children: [],
            } as unknown as NativeBlockModel));
            (blocks.get(container.id)!.get('children') as Y.Array<string>).insert(0, ['remote-placement-child']);
        });
        expect(reconcile).toHaveBeenCalledWith(container.id, ['remote-placement-child']);
        expect(doc.model.exists('remote-placement-child')).toBe(true);
        expect(store.has('remote-placement-child')).toBe(false);
    });

    it('synchronizes nested placement insertion before returning the requested component', () => {
        const { crud, doc, store } = createDocHarness(true);
        const container = RenderUnitBlockSchema.createSnapshot();
        crud.insertBlocks('root', 0, [container]);
        doc.vm.usesSparseRoot = true;
        (doc.vm as any)._isSparsePlacementParent = (id: string) => id === container.id;
        (doc.vm as any)._retainPlacementChild = () => undefined;
        (doc.vm as any)._reconcileSparsePlacementChildren = (id: string, ids: string[]) => {
            store.get(id)!.instance._childrenIds = [...ids];
        };
        (doc.vm as any)._ensurePlacementChildComponent = (parentId: string, id: string) => {
            expect(doc.model.exists(id)).toBe(true);
            expect(doc.model.getChildrenIds(parentId)).toContain(id);
            return createBlockRef(store, doc.yBlockMap.get(id)!, parentId);
        };
        crud.transact(() => {
            const result = crud.insertBlocks(container.id, 0, [createEditableSnapshot('local-placement-child')]);
            expect(result.map(block => block.id)).toEqual(['local-placement-child']);
        });
    });

    it('preserves a composing sparse-root move only while native composition owns the DOM', () => {
        const { crud, doc } = createDocHarness();
        doc.inputManger.compositionSession.isActive = true;
        (doc.inputManger.compositionSession as any).activeBlockId = 'a-text';
        (doc.model as any).getPath = (id: string) => id === 'a-text' ? ['root', 'a', 'a-text'] : null;
        doc.event.status.isComposing = true;

        expect([...(crud as any)._composingSparseRootMoveIds(['a', 'b'], ['b', 'a'])])
            .toEqual(['a']);

        doc.event.status.isComposing = false;

        expect([...(crud as any)._composingSparseRootMoveIds(['a', 'b'], ['b', 'a'])])
            .toEqual([]);
    });

    it('keeps an actively composing block mounted when a cross-parent move promotes it into sparse root', () => {
        const { crud, doc, store } = createDocHarness();
        doc.vm.usesSparseRoot = true;
        const mountRootChild = vi.fn().mockName('mountRootChild');
        const retainRootChild = vi.fn().mockName('retainRootChild');
        (doc.vm as any).mountRootChild = mountRootChild;
        (doc.vm as any).retainRootChild = retainRootChild;
        (doc.vm as any).isDeferredSparseRootChild = () => false;
        store.set('p-composing', { instance: { id: 'p-composing' } } as any);
        store.set('p-other', { instance: { id: 'p-other' } } as any);
        doc.inputManger.compositionSession.isActive = true;
        (doc.inputManger.compositionSession as any).activeBlockId = 'p-composing';
        (doc.model as any).getPath = (id: string) => id === 'p-composing' ? ['root', 'p-composing'] : null;
        doc.event.status.isComposing = true;
        (crud as any)._settleInsertedComponentOwnership(new Map([
            ['p-composing', 'root'],
            ['p-other', 'root'],
        ]));

        expect(mountRootChild).toHaveBeenCalledTimes(1);

        expect(mountRootChild).toHaveBeenCalledWith('p-composing');
        expect(retainRootChild).toHaveBeenCalledTimes(1);
        expect(retainRootChild).toHaveBeenCalledWith('p-other');
    });

    it('ensures local sparse-root inserts so the command still returns components', () => {
        const { crud, doc, rootRef } = createDocHarness();
        doc.vm.usesSparseRoot = true;

        const inserted = crud.insertBlocks('root', 0, [createEditableSnapshot('local')]);

        expect(doc.vm.ensureRootChildComponent).toHaveBeenCalledTimes(1);

        expect(doc.vm.ensureRootChildComponent).toHaveBeenCalledWith('local');
        expect(inserted.map(block => block.id)).toEqual(['local']);
        expect(rootRef.instance.childrenIds).toEqual(['local']);
    });

    it('synchronizes a nested sparse-root insert before materializing its component', () => {
        const { crud, doc, rootRef, store } = createDocHarness();
        doc.vm.usesSparseRoot = true;
        const indexedIds = new Set(['root']);
        const order: string[] = [];
        doc.model.exists = (id: string) => indexedIds.has(id);
        doc.model.synchronizeParentBeforeView.mockImplementation((parentId: string) => {
            order.push(`sync:${parentId}`);
            (rootRef.instance.yBlock.get('children') as Y.Array<string>)
                .toArray()
                .forEach(id => indexedIds.add(id));
        });
        doc.vm.ensureRootChildComponent.mockImplementation((id: string) => {
            order.push(`ensure:${id}`);
            if (!doc.model.exists(id))
                throw new Error(`model not synchronized: ${id}`);
            const existing = store.get(id);
            if (existing)
                return existing;
            const created = createBlockRef(store, doc.yBlockMap.get(id)!, rootRef.instance.id);
            created.instance.doc = doc;
            return created;
        });

        expect(() => crud.transact(() => {
            crud.insertBlocks('root', 0, [createEditableSnapshot('nested-local')]);
        })).not.toThrow();

        expect(order).toEqual(['sync:root', 'ensure:nested-local']);
    });

    it('inserts sparse-root snapshots without creating components through the model-first API', () => {
        const { crud, doc, rootRef, store } = createDocHarness();
        doc.vm.usesSparseRoot = true;

        const insertedIds = crud.insertBlockSnapshots('root', 0, [createEditableSnapshot('model-only')]);

        expect(insertedIds).toEqual(['model-only']);
        expect(doc.vm.ensureRootChildComponent).not.toHaveBeenCalled();
        expect(store.has('model-only')).toBe(false);
        expect(doc.yBlockMap.has('model-only')).toBe(true);
        expect(rootRef.instance.childrenIds).toEqual(['model-only']);
    });

    it('keeps an existing parent view synchronized for model-first inserts', () => {
        const { crud, rootRef, store } = createDocHarness();

        const insertedIds = crud.insertBlockSnapshots('root', 0, [createEditableSnapshot('visible-model')]);

        expect(insertedIds).toEqual(['visible-model']);
        expect(store.has('visible-model')).toBe(true);
        expect(rootRef.instance.childrenIds).toEqual(['visible-model']);
    });

    it('filters inserts through opt-in instance child constraints', () => {
        const { crud, doc, rootRef } = createDocHarness();
        (doc.schemas.isValidChildrenForInstance as Mock).mockImplementation((flavour: string, _schema: unknown, meta: Record<string, unknown>) => !Array.isArray(meta['incl']) ||
            (meta['incl'] as string[]).includes(flavour));
        (rootRef.instance.yBlock.get('meta') as Y.Map<unknown>)
            .set('incl', ['paragraph']);

        const insertedIds = crud.insertBlockSnapshots('root', 0, [
            createEditableSnapshot('allowed'),
            {
                ...createEditableSnapshot('rejected'),
                flavour: 'todo',
            },
        ]);

        expect(insertedIds).toEqual(['allowed']);
        expect(doc.yBlockMap.has('allowed')).toBe(true);
        expect(doc.yBlockMap.has('rejected')).toBe(false);
    });

    it('inserts snapshots into an unmounted model parent', () => {
        const { crud, doc, rootRef, store } = createDocHarness();
        doc.vm.usesSparseRoot = true;
        const parent = native2YBlock({
            id: 'offscreen-parent',
            flavour: 'callout',
            nodeType: BlockNodeType.block,
            props: {},
            meta: {},
            children: [],
        } as NativeBlockModel);
        doc.yDoc.transact(() => {
            doc.yBlockMap.set('offscreen-parent', parent);
            (rootRef.instance.yBlock.get('children') as Y.Array<string>).insert(0, ['offscreen-parent']);
        });
        expect(store.has('offscreen-parent')).toBe(false);

        const insertedIds = crud.insertBlockSnapshots('offscreen-parent', 0, [createEditableSnapshot('nested-model-only')]);

        expect(insertedIds).toEqual(['nested-model-only']);
        expect((parent.get('children') as Y.Array<string>).toArray()).toEqual(['nested-model-only']);
        expect(store.has('nested-model-only')).toBe(false);
    });

    it('replaces an unmounted sparse-root block through the model layer', () => {
        const { crud, doc, rootRef, store } = createDocHarness();
        doc.vm.usesSparseRoot = true;
        const oldSnapshot = createEditableSnapshot('offscreen-old', 'old');
        crud.insertBlockSnapshots('root', 0, [oldSnapshot]);
        expect(store.has(oldSnapshot.id)).toBe(false);

        const replacement = createEditableSnapshot('offscreen-replacement', 'new');
        const insertedIds = crud.replaceBlockSnapshots(oldSnapshot.id, [replacement]);

        expect(insertedIds).toEqual([replacement.id]);
        expect(rootRef.instance.childrenIds).toEqual([replacement.id]);
        expect(doc.yBlockMap.has(oldSnapshot.id)).toBe(false);
        expect(doc.yBlockMap.has(replacement.id)).toBe(true);
        expect(store.has(replacement.id)).toBe(false);
        expect(doc.readonlyManager.assertRemovable).toHaveBeenCalledWith([oldSnapshot.id], BlockReadonlyOperation.Replace);
        expect(doc.readonlyManager.assertInsertable).toHaveBeenCalledWith(rootRef.instance.id, BlockReadonlyOperation.Replace);
    });

    it('rejects a non-container model parent before writing snapshot data', () => {
        const { crud, doc, rootRef } = createDocHarness();
        doc.vm.usesSparseRoot = true;
        const parent = native2YBlock({
            id: 'editable-parent',
            flavour: 'paragraph',
            nodeType: BlockNodeType.editable,
            props: { depth: 0 },
            meta: {},
            children: [],
        } as NativeBlockModel);
        doc.yDoc.transact(() => {
            doc.yBlockMap.set('editable-parent', parent);
            (rootRef.instance.yBlock.get('children') as Y.Array<string>).insert(0, ['editable-parent']);
        });

        expect(() => crud.insertBlockSnapshots('editable-parent', 0, [createEditableSnapshot('must-not-be-written')])).toThrowError(/cannot contain block children/);
        expect(doc.yBlockMap.has('must-not-be-written')).toBe(false);
    });

    it('deletes children from an unmounted model parent', () => {
        const { crud, doc, rootRef, store } = createDocHarness();
        doc.vm.usesSparseRoot = true;
        const parentSnapshot: IBlockSnapshot = {
            id: 'offscreen-delete-parent',
            flavour: 'callout',
            nodeType: BlockNodeType.block,
            props: {},
            meta: {},
            children: [
                createEditableSnapshot('delete-a'),
                createEditableSnapshot('delete-b'),
            ],
        };
        const parent = native2YBlock({
            ...parentSnapshot,
            children: parentSnapshot.children.map(child => child.id),
        } as NativeBlockModel);
        doc.yDoc.transact(() => {
            doc.yBlockMap.set(parentSnapshot.id, parent);
            parentSnapshot.children.forEach(snapshot => {
                doc.yBlockMap.set(snapshot.id, native2YBlock({
                    ...snapshot,
                    children: snapshot.children,
                } as unknown as NativeBlockModel));
            });
            (rootRef.instance.yBlock.get('children') as Y.Array<string>).insert(0, [parentSnapshot.id]);
        });
        expect(store.has(parentSnapshot.id)).toBe(false);

        const deleted = crud.deleteBlocks(parentSnapshot.id, 0, 1, true);

        expect(deleted).toEqual([{ index: 0, length: 1 }]);
        expect((parent.get('children') as Y.Array<string>).toArray()).toEqual(['delete-b']);
        expect(doc.yBlockMap.has('delete-a')).toBe(false);
        expect(doc.yBlockMap.has('delete-b')).toBe(true);
    });

    it('deletes an unmounted block by model id', () => {
        const { crud, doc, rootRef, store } = createDocHarness();
        doc.vm.usesSparseRoot = true;
        const snapshot = createEditableSnapshot('offscreen-delete-by-id');
        doc.yDoc.transact(() => {
            doc.yBlockMap.set(snapshot.id, native2YBlock({
                ...snapshot,
                children: snapshot.children,
            } as unknown as NativeBlockModel));
            (rootRef.instance.yBlock.get('children') as Y.Array<string>).insert(0, [snapshot.id]);
        });
        expect(store.has(snapshot.id)).toBe(false);

        crud.deleteBlockById(snapshot.id);

        expect(rootRef.instance.childrenIds).toEqual(['paragraph-auto-1']);
        expect(doc.yBlockMap.has(snapshot.id)).toBe(false);
        expect(doc.yBlockMap.has('paragraph-auto-1')).toBe(true);
    });

    for (const sparse of [false, true]) {
        it(`deletes the requested id after sibling deletion in one transaction (sparse: ${sparse})`, () => {
            const { crud, doc, rootRef, destroy } = createDocHarness(true);
            try {
                const ids = ['start', 'middle', 'end', 'after'];
                crud.insertBlockSnapshots('root', 0, ids.map(id => createEditableSnapshot(id)));
                doc.vm.usesSparseRoot = sparse;
                crud.undoManager.clearHistory();
                doc.readonlyManager.assertRemovable.mockClear();

                crud.transact(() => {
                    crud.deleteBlocks('root', 1, 1);
                    crud.deleteBlockById('end');
                });

                expect(rootRef.instance.childrenIds).toEqual(['start', 'after']);
                expect(vi.mocked(doc.readonlyManager.assertRemovable).mock.calls).toEqual([
                    [['middle'], BlockReadonlyOperation.Delete],
                    [['end'], BlockReadonlyOperation.Delete],
                ]);
                expect(doc.yBlockMap.has('end')).toBe(false);
                expect(doc.yBlockMap.has('after')).toBe(true);
                crud.undoManager.undo();
                expect(rootRef.instance.childrenIds).toEqual(ids);
                crud.undoManager.redo();
                expect(rootRef.instance.childrenIds).toEqual(['start', 'after']);
            }
            finally {
                destroy();
            }
        });
    }

    it('moves blocks between unmounted model parents', () => {
        const { crud, doc, rootRef, store } = createDocHarness();
        doc.vm.usesSparseRoot = true;
        const child = createEditableSnapshot('offscreen-move-child');
        const createParent = (id: string, children: string[]) => native2YBlock({
            id,
            flavour: 'callout',
            nodeType: BlockNodeType.block,
            props: {},
            meta: {},
            children,
        } as NativeBlockModel);
        const source = createParent('offscreen-source', [child.id]);
        const target = createParent('offscreen-target', []);
        doc.yDoc.transact(() => {
            doc.yBlockMap.set(child.id, native2YBlock({
                ...child,
                children: child.children,
            } as unknown as NativeBlockModel));
            doc.yBlockMap.set('offscreen-source', source);
            doc.yBlockMap.set('offscreen-target', target);
            (rootRef.instance.yBlock.get('children') as Y.Array<string>).insert(0, ['offscreen-source', 'offscreen-target']);
        });
        expect(store.has('offscreen-source')).toBe(false);
        expect(store.has('offscreen-target')).toBe(false);

        crud.moveBlocks('offscreen-source', 0, 1, 'offscreen-target', 0);

        expect((source.get('children') as Y.Array<string>).toArray()).toEqual([]);
        expect((target.get('children') as Y.Array<string>).toArray()).toEqual([child.id]);
        expect(doc.yBlockMap.has(child.id)).toBe(true);
    });

    it('moves blocks normally without a Diff while revision tracking is active', () => {
        const { crud, doc, rootRef, store } = createDocHarness();
        crud.insertBlocks(rootRef.instance.id, 0, [
            createEditableSnapshot('move-a'),
            createEditableSnapshot('move-b'),
            createEditableSnapshot('move-c'),
        ]);
        const movedRef = store.get('move-a');
        const recordBlockInsertion = vi.fn().mockName('recordBlockInsertion');
        const recordBlockDeletion = vi.fn().mockName('recordBlockDeletion');
        (doc as any).revisions = {
            isTracking: true,
            recordBlockInsertion,
            recordBlockDeletion,
        };

        crud.moveBlocks(rootRef.instance.id, 0, 1, rootRef.instance.id, 2);

        expect(rootRef.instance.childrenIds).toEqual(['move-b', 'move-c', 'move-a']);
        expect(rootRef.instance.childrenRenderRef.items.map(ref => ref.instance.id)).toEqual([
            'move-b',
            'move-c',
            'move-a',
        ]);
        expect(store.get('move-a')).toBe(movedRef);
        expect(recordBlockInsertion).not.toHaveBeenCalled();
        expect(recordBlockDeletion).not.toHaveBeenCalled();
    });

    it('mounts a sparse-root replacement after moving it out of a container in the same transaction', () => {
        const { crud, doc, rootRef, store } = createDocHarness();
        doc.vm.usesSparseRoot = true;
        const image = createEditableSnapshot('absolute-image');
        const layout = native2YBlock({
            id: 'placement-layout',
            flavour: 'callout',
            nodeType: BlockNodeType.block,
            props: {},
            meta: {},
            children: [image.id],
        } as NativeBlockModel);
        doc.yDoc.transact(() => {
            doc.yBlockMap.set(image.id, native2YBlock({
                ...image,
                children: image.children,
            } as unknown as NativeBlockModel));
            doc.yBlockMap.set('placement-layout', layout);
            (rootRef.instance.yBlock.get('children') as Y.Array<string>)
                .insert(0, ['placement-layout']);
        });
        expect(store.has(image.id)).toBe(false);

        // ModelGraph still reports the pre-move parent until the outer transaction
        // commits, matching absolute image -> inline image conversion.
        const getParentId = doc.model.getParentId;
        vi.spyOn(doc.model, 'getParentId').mockImplementation((id: string) => id === image.id ? 'placement-layout' : getParentId(id));
        doc.vm.ensureRootChildComponent.mockClear();
        const replacement = createEditableSnapshot('inline-image-paragraph');

        crud.transact(() => {
            crud.moveBlocks('placement-layout', 0, 1, rootRef.instance.id, 1);
            crud.replaceWithSnapshots(image.id, [replacement]);
        });

        expect((layout.get('children') as Y.Array<string>).toArray()).toEqual([]);
        expect(rootRef.instance.childrenIds).toEqual([
            'placement-layout',
            replacement.id,
        ]);
        expect(doc.vm.ensureRootChildComponent).toHaveBeenCalledWith(replacement.id);
        expect(store.has(replacement.id)).toBe(true);
    });

    it('settles a moved component into sparse-root retention before view observers run', () => {
        const { crud, doc, rootRef, store } = createDocHarness();
        doc.vm.usesSparseRoot = true;
        const child = createEditableSnapshot('nested-to-root', 'hello');
        const childYBlock = native2YBlock({
            ...child,
            children: child.children,
        } as unknown as NativeBlockModel);
        const targetYBlock = native2YBlock({
            id: 'target-container',
            flavour: 'callout',
            nodeType: BlockNodeType.block,
            props: {},
            meta: {},
            children: [child.id],
        } as NativeBlockModel);
        doc.yDoc.transact(() => {
            doc.yBlockMap.set(child.id, childYBlock);
            doc.yBlockMap.set('target-container', targetYBlock);
            (rootRef.instance.yBlock.get('children') as Y.Array<string>)
                .insert(0, ['target-container']);
        });
        const targetRef = createBlockRef(store, targetYBlock, rootRef.instance.id);
        const childRef = createBlockRef(store, childYBlock, targetRef.instance.id);
        targetRef.instance.doc = doc;
        childRef.instance.doc = doc;
        targetRef.instance.childrenRenderRef.splice(0, 0, childRef);
        doc.vm.retainRootChild.mockClear();
        let retainedBeforeBroadcast = false;
        crud.onChildrenUpdate$.subscribe(() => {
            retainedBeforeBroadcast = vi.mocked(doc.vm.retainRootChild).mock.calls.some(args => args[0] === child.id);
        });

        crud.moveBlocks('target-container', 0, 1, rootRef.instance.id, 1);

        expect(doc.vm.retainRootChild).toHaveBeenCalledWith(child.id);
        expect(retainedBeforeBroadcast).toBe(true);
        expect((targetYBlock.get('children') as Y.Array<string>).toArray()).toEqual([]);
        expect(rootRef.instance.childrenIds).toEqual(['target-container', child.id]);
    });

    it('skips a deleted parent children event when undo returns its child to root', () => {
        const { doc, rootRef, store, yDoc } = createDocHarness();
        const child = createEditableSnapshot('undo-column-child', 'hello');
        const childYBlock = native2YBlock({
            ...child,
            children: child.children,
        } as unknown as NativeBlockModel);
        const containerYBlock = native2YBlock({
            id: 'undo-columns',
            flavour: 'callout',
            nodeType: BlockNodeType.block,
            props: {},
            meta: {},
            children: [child.id],
        } as NativeBlockModel);
        doc.yDoc.transact(() => {
            doc.yBlockMap.set(child.id, childYBlock);
            doc.yBlockMap.set('undo-columns', containerYBlock);
            (rootRef.instance.yBlock.get('children') as Y.Array<string>).insert(0, ['undo-columns']);
        });
        const containerRef = store.get('undo-columns') ?? createBlockRef(store, containerYBlock, rootRef.instance.id);
        const childRef = store.get(child.id) ?? createBlockRef(store, childYBlock, containerRef.instance.id);
        containerRef.instance.doc = doc;
        childRef.instance.doc = doc;
        containerRef.instance.childrenRenderRef.splice(0, 0, childRef);
        containerRef.instance.hostElement.append(childRef.instance.hostElement);
        containerRef.instance.onChildrenChange.mockClear();

        yDoc.transact(() => {
            const rootChildren = rootRef.instance.yBlock.get('children') as Y.Array<string>;
            const containerChildren = containerYBlock.get('children') as Y.Array<string>;
            containerChildren.delete(0, 1);
            rootChildren.delete(0, 1);
            rootChildren.insert(0, [child.id]);
            doc.yBlockMap.delete('undo-columns');
        });

        expect(containerRef.instance.onChildrenChange).not.toHaveBeenCalled();
        expect(store.has('undo-columns')).toBe(false);
        expect(store.has(child.id)).toBe(true);
        expect(rootRef.instance.childrenIds).toEqual([child.id]);
    });

    it('releases and evicts a stale source view when its move target has no component', async () => {
        const { crud, doc, rootRef, store } = createDocHarness();
        doc.vm.usesSparseRoot = true;
        const child = createEditableSnapshot('move-to-offscreen', 'hello');
        const childYBlock = native2YBlock({
            ...child,
            children: child.children,
        } as unknown as NativeBlockModel);
        const sourceYBlock = native2YBlock({
            id: 'mounted-source',
            flavour: 'callout',
            nodeType: BlockNodeType.block,
            props: {},
            meta: {},
            children: [child.id],
        } as NativeBlockModel);
        const targetYBlock = native2YBlock({
            id: 'offscreen-target',
            flavour: 'callout',
            nodeType: BlockNodeType.block,
            props: {},
            meta: {},
            children: [],
        } as NativeBlockModel);
        doc.yDoc.transact(() => {
            doc.yBlockMap.set(child.id, childYBlock);
            doc.yBlockMap.set('mounted-source', sourceYBlock);
            doc.yBlockMap.set('offscreen-target', targetYBlock);
            (rootRef.instance.yBlock.get('children') as Y.Array<string>)
                .insert(0, ['mounted-source', 'offscreen-target']);
        });
        const sourceRef = createBlockRef(store, sourceYBlock, rootRef.instance.id);
        const childRef = createBlockRef(store, childYBlock, sourceRef.instance.id);
        sourceRef.instance.doc = doc;
        childRef.instance.doc = doc;
        sourceRef.instance.childrenRenderRef.splice(0, 0, childRef);
        sourceRef.instance.hostElement.append(childRef.instance.hostElement);
        doc.vm.destroy.mockClear();
        let releasedBeforeBroadcast = false;
        crud.onChildrenUpdate$.subscribe(() => {
            releasedBeforeBroadcast = !sourceRef.instance.hostElement.contains(childRef.instance.hostElement);
        });

        crud.moveBlocks(sourceRef.instance.id, 0, 1, 'offscreen-target', 0);

        expect(releasedBeforeBroadcast).toBe(true);
        expect(store.has(child.id)).toBe(true);
        await Promise.resolve();

        expect(doc.vm.destroy).toHaveBeenCalledWith(child.id);
        expect(store.has(child.id)).toBe(false);
        expect(sourceRef.instance.hostElement.contains(childRef.instance.hostElement)).toBe(false);
        expect(sourceRef.instance.childrenRenderRef.items).toEqual([]);
        expect((targetYBlock.get('children') as Y.Array<string>).toArray()).toEqual([child.id]);
    });

    it('repairs concurrent cross-parent moves when every parent view is offscreen', async () => {
        const { crud, doc, rootRef, store, yDoc, destroy } = createDocHarness();
        doc.vm.usesSparseRoot = true;
        const child = createEditableSnapshot('concurrent-offscreen-child', 'hello');
        const childYBlock = native2YBlock({
            ...child,
            children: child.children,
        } as unknown as NativeBlockModel);
        const createParent = (id: string, children: string[]) => native2YBlock({
            id,
            flavour: 'callout',
            nodeType: BlockNodeType.block,
            props: {},
            meta: {},
            children,
        } as NativeBlockModel);
        doc.yDoc.transact(() => {
            doc.yBlockMap.set(child.id, childYBlock);
            doc.yBlockMap.set('offscreen-a', createParent('offscreen-a', [child.id]));
            doc.yBlockMap.set('offscreen-b', createParent('offscreen-b', []));
            doc.yBlockMap.set('offscreen-c', createParent('offscreen-c', []));
            (rootRef.instance.yBlock.get('children') as Y.Array<string>).insert(0, ['offscreen-a', 'offscreen-b', 'offscreen-c']);
        });
        expect(store.has('offscreen-a')).toBe(false);
        expect(store.has('offscreen-b')).toBe(false);
        expect(store.has('offscreen-c')).toBe(false);

        const remote = new Y.Doc();
        Y.applyUpdate(remote, Y.encodeStateAsUpdate(yDoc));
        const remoteBlocks = remote.getMap<YBlock>('blocks');

        crud.moveBlocks('offscreen-a', 0, 1, 'offscreen-b', 0);
        remote.transact(() => {
            ;
            (remoteBlocks.get('offscreen-a')!.get('children') as Y.Array<string>).delete(0, 1);
            (remoteBlocks.get('offscreen-c')!.get('children') as Y.Array<string>).insert(0, [child.id]);
        });
        Y.applyUpdate(yDoc, Y.encodeStateAsUpdate(remote, Y.encodeStateVector(yDoc)));

        await Promise.resolve();
        await Promise.resolve();

        const owners = ['offscreen-a', 'offscreen-b', 'offscreen-c'].filter(parentId => (doc.yBlockMap.get(parentId)!.get('children') as Y.Array<string>)
            .toArray()
            .includes(child.id));
        expect(owners).toEqual(['offscreen-b']);
        expect(store.has(child.id)).toBe(false);

        Y.applyUpdate(remote, Y.encodeStateAsUpdate(yDoc, Y.encodeStateVector(remote)));
        const remoteOwners = ['offscreen-a', 'offscreen-b', 'offscreen-c'].filter(parentId => (remoteBlocks.get(parentId)!.get('children') as Y.Array<string>)
            .toArray()
            .includes(child.id));
        expect(remoteOwners).toEqual(owners);

        remote.destroy();
        destroy();
    });

    it('does not materialize a raw duplicate edge before ownership repair settles', async () => {
        const { doc, rootRef, store, yDoc, destroy } = createDocHarness();
        const child = createEditableSnapshot('projected-conflict-child', 'hello');
        const createParent = (id: string, children: string[]) => native2YBlock({
            id,
            flavour: 'callout',
            nodeType: BlockNodeType.block,
            props: {},
            meta: {},
            children,
        } as NativeBlockModel);

        doc.yDoc.transact(() => {
            doc.yBlockMap.set(child.id, native2YBlock({
                ...child,
                children: child.children,
            } as unknown as NativeBlockModel));
            doc.yBlockMap.set('z-source', createParent('z-source', [child.id]));
            doc.yBlockMap.set('a-winner', createParent('a-winner', []));
            (rootRef.instance.yBlock.get('children') as Y.Array<string>)
                .insert(0, ['z-source', 'a-winner']);
        });

        const sourceRef = store.get('z-source')!;
        const winnerRef = store.get('a-winner')!;
        const childRef = createBlockRef(store, doc.yBlockMap.get(child.id)!, sourceRef.instance.id);
        childRef.instance.doc = doc;
        sourceRef.instance.childrenRenderRef.splice(0, 0, childRef);
        sourceRef.instance.hostElement.append(childRef.instance.hostElement);
        let winnerSynchronized = false;
        doc.model.synchronizeParentBeforeView = vi.fn().mockName('synchronizeParentBeforeView').mockImplementation((parentId: string) => {
            if (parentId === 'a-winner')
                winnerSynchronized = true;
        });
        doc.model.getChildrenIds = (parentId: string) => {
            const children = doc.yBlockMap.get(parentId)?.get('children');
            const raw = children instanceof Y.Array ? children.toArray() : [];
            return parentId === 'a-winner' && !winnerSynchronized ? [] : raw;
        };
        doc.model.getParentId = (id: string) => {
            if (id === child.id)
                return winnerSynchronized ? 'a-winner' : 'z-source';
            return rootRef.instance.childrenIds.includes(id) ? rootRef.instance.id : null;
        };

        applyRemoteUpdate(yDoc, blocks => {
            ;
            (blocks.get('a-winner')!.get('children') as Y.Array<string>)
                .insert(0, [child.id]);
        });

        // The raw CRDT edge is ambiguous until the repair microtask chooses one
        // owner. The mounted projection must keep showing the current model owner.
        expect(sourceRef.instance.childrenRenderRef.items).toEqual([childRef]);
        expect(winnerRef.instance.childrenRenderRef.items).toEqual([]);

        await Promise.resolve();
        await Promise.resolve();
        await Promise.resolve();

        expect(doc.model.synchronizeParentBeforeView).toHaveBeenCalledWith('a-winner');
        expect(sourceRef.instance.childrenRenderRef.items).toEqual([]);
        expect(winnerRef.instance.childrenRenderRef.items).toEqual([childRef]);
        expect(childRef.instance.parentId).toBe('a-winner');
        expect(winnerRef.instance.hostElement.contains(childRef.instance.hostElement)).toBe(true);

        destroy();
    });

    it('prunes a remote dangling child ref and releases its cached component', async () => {
        const { doc, rootRef, store, yDoc, destroy } = createDocHarness();
        const child = createEditableSnapshot('remote-dangling-child', 'hello');
        doc.yDoc.transact(() => {
            doc.yBlockMap.set(child.id, native2YBlock({
                ...child,
                children: child.children,
            } as unknown as NativeBlockModel));
            (rootRef.instance.yBlock.get('children') as Y.Array<string>)
                .insert(0, [child.id]);
        });
        expect(store.has(child.id)).toBe(true);

        applyRemoteUpdate(yDoc, blocks => blocks.delete(child.id));
        await Promise.resolve();
        await Promise.resolve();
        await Promise.resolve();

        expect((rootRef.instance.yBlock.get('children') as Y.Array<string>).toArray()).toEqual([]);
        expect(rootRef.instance.childrenRenderRef.items).toEqual([]);
        expect(store.has(child.id)).toBe(false);
        const deletedArg = vi.mocked(doc.inputManger.compositionSession.handleBlocksDeleted).mock.lastCall?.[0];
        expect(deletedArg).toBeInstanceOf(Set);
        expect((deletedArg as Set<string>).has(child.id)).toBe(true);

        destroy();
    });

    it('prunes a dangling child ref created by undoing a late YBlock arrival', async () => {
        const { crud, doc, rootRef, destroy } = createDocHarness();
        const child = createEditableSnapshot('undo-dangling-child', 'hello');
        const rootChildren = rootRef.instance.yBlock.get('children') as Y.Array<string>;

        // Model a previously merged dangling edge, then a later block arrival. The
        // UndoManager reverses only that arrival and must not leave the edge live.
        rootChildren.insert(0, [child.id]);
        crud.undoManager.clearHistory();
        crud.undoManager.stopCapturing();
        crud.transact(() => {
            doc.yBlockMap.set(child.id, native2YBlock({
                ...child,
                children: child.children,
            } as unknown as NativeBlockModel));
        });

        crud.undoManager.undo();
        await Promise.resolve();
        await Promise.resolve();
        await Promise.resolve();

        expect(doc.yBlockMap.has(child.id)).toBe(false);
        expect(rootChildren.toArray()).toEqual([]);
        expect(rootRef.instance.childrenRenderRef.items).toEqual([]);

        destroy();
    });

    it('repairs a same-parent duplicate without materializing its offscreen view', async () => {
        const { doc, rootRef, store, yDoc, destroy } = createDocHarness();
        doc.vm.usesSparseRoot = true;
        const child = createEditableSnapshot('same-parent-offscreen-child', 'hello');
        doc.yDoc.transact(() => {
            doc.yBlockMap.set(child.id, native2YBlock({
                ...child,
                children: child.children,
            } as unknown as NativeBlockModel));
            doc.yBlockMap.set('same-parent-offscreen', native2YBlock({
                id: 'same-parent-offscreen',
                flavour: 'callout',
                nodeType: BlockNodeType.block,
                props: {},
                meta: {},
                children: [child.id],
            } as NativeBlockModel));
            (rootRef.instance.yBlock.get('children') as Y.Array<string>)
                .insert(0, ['same-parent-offscreen']);
        });

        applyRemoteUpdate(yDoc, blocks => {
            ;
            (blocks.get('same-parent-offscreen')!.get('children') as Y.Array<string>)
                .insert(1, [child.id]);
        });
        await Promise.resolve();
        await Promise.resolve();

        expect((doc.yBlockMap.get('same-parent-offscreen')!.get('children') as Y.Array<string>).toArray()).toEqual([child.id]);
        expect(store.has('same-parent-offscreen')).toBe(false);
        expect(store.has(child.id)).toBe(false);

        destroy();
    });
    [
        {
            name: 'keeps the visible winner mounted',
            visibleId: 'a-visible',
            offscreenId: 'z-offscreen',
            expectedOwner: 'visible',
        },
        {
            name: 'releases the visible loser when the winner is offscreen',
            visibleId: 'z-visible',
            offscreenId: 'a-offscreen',
            expectedOwner: 'offscreen',
        },
    ].forEach(({ name, visibleId, offscreenId, expectedOwner }) => {
        it(`settles concurrent view ownership and ${name}`, async () => {
            const { crud, doc, rootRef, store, yDoc, destroy } = createDocHarness();
            doc.vm.usesSparseRoot = true;
            const child = createEditableSnapshot(`conflict-child-${expectedOwner}`, 'kept');
            const childYBlock = native2YBlock({
                ...child,
                children: child.children,
            } as unknown as NativeBlockModel);
            const createParent = (id: string, children: string[]) => native2YBlock({
                id,
                flavour: 'callout',
                nodeType: BlockNodeType.block,
                props: {},
                meta: {},
                children,
            } as NativeBlockModel);
            const sourceYBlock = createParent('m-source', [child.id]);
            const visibleYBlock = createParent(visibleId, []);
            doc.yDoc.transact(() => {
                doc.yBlockMap.set(child.id, childYBlock);
                doc.yBlockMap.set('m-source', sourceYBlock);
                doc.yBlockMap.set(visibleId, visibleYBlock);
                doc.yBlockMap.set(offscreenId, createParent(offscreenId, []));
                (rootRef.instance.yBlock.get('children') as Y.Array<string>).insert(0, ['m-source', visibleId, offscreenId]);
            });
            const sourceRef = createBlockRef(store, sourceYBlock, rootRef.instance.id);
            const visibleRef = createBlockRef(store, visibleYBlock, rootRef.instance.id);
            const childRef = createBlockRef(store, childYBlock, sourceRef.instance.id);
            sourceRef.instance.doc = doc;
            visibleRef.instance.doc = doc;
            childRef.instance.doc = doc;
            sourceRef.instance.childrenRenderRef.splice(0, 0, childRef);
            sourceRef.instance.hostElement.append(childRef.instance.hostElement);

            const remote = new Y.Doc();
            Y.applyUpdate(remote, Y.encodeStateAsUpdate(yDoc));
            const remoteBlocks = remote.getMap<YBlock>('blocks');

            crud.moveBlocks('m-source', 0, 1, visibleId, 0);
            remote.transact(() => {
                ;
                (remoteBlocks.get('m-source')!.get('children') as Y.Array<string>).delete(0, 1);
                (remoteBlocks.get(offscreenId)!.get('children') as Y.Array<string>).insert(0, [child.id]);
            });
            Y.applyUpdate(yDoc, Y.encodeStateAsUpdate(remote, Y.encodeStateVector(yDoc)));

            await Promise.resolve();
            await Promise.resolve();
            await Promise.resolve();

            const expectedParentId = expectedOwner === 'visible' ? visibleId : offscreenId;
            expect([visibleId, offscreenId].filter(parentId => (doc.yBlockMap.get(parentId)!.get('children') as Y.Array<string>)
                .toArray()
                .includes(child.id))).toEqual([expectedParentId]);
            expect(sourceRef.instance.childrenRenderRef.items).toEqual([]);
            if (expectedOwner === 'visible') {
                expect(visibleRef.instance.childrenRenderRef.items).toEqual([childRef]);
                expect(store.get(child.id)).toBe(childRef);
                expect(childRef.instance.parentId).toBe(visibleId);
                expect(visibleRef.instance.hostElement.contains(childRef.instance.hostElement)).toBe(true);
            }
            else {
                expect(visibleRef.instance.childrenRenderRef.items).toEqual([]);
                expect(store.has(child.id)).toBe(false);
                expect(visibleRef.instance.hostElement.contains(childRef.instance.hostElement)).toBe(false);
            }

            Y.applyUpdate(remote, Y.encodeStateAsUpdate(yDoc, Y.encodeStateVector(remote)));
            expect([visibleId, offscreenId].filter(parentId => (remoteBlocks.get(parentId)!.get('children') as Y.Array<string>)
                .toArray()
                .includes(child.id))).toEqual([expectedParentId]);

            remote.destroy();
            destroy();
        });
    });

    it('stays convergent through alternating virtual moves and undo-redo pressure', async () => {
        const { crud, doc, rootRef, store, yDoc, destroy } = createDocHarness();
        doc.vm.usesSparseRoot = true;
        const parentIds = ['visible-parent', 'offscreen-b', 'offscreen-c', 'root'];
        const childIds = Array.from({ length: 6 }, (_, index) => `stress-child-${index}`);
        const createParent = (id: string, children: string[]) => native2YBlock({
            id,
            flavour: 'callout',
            nodeType: BlockNodeType.block,
            props: {},
            meta: {},
            children,
        } as NativeBlockModel);
        const visibleYBlock = createParent('visible-parent', childIds);
        doc.yDoc.transact(() => {
            childIds.forEach((id, index) => {
                const snapshot = createEditableSnapshot(id, `text-${index}`);
                doc.yBlockMap.set(id, native2YBlock({
                    ...snapshot,
                    children: snapshot.children,
                } as unknown as NativeBlockModel));
            });
            doc.yBlockMap.set('visible-parent', visibleYBlock);
            doc.yBlockMap.set('offscreen-b', createParent('offscreen-b', []));
            doc.yBlockMap.set('offscreen-c', createParent('offscreen-c', []));
            (rootRef.instance.yBlock.get('children') as Y.Array<string>).insert(0, ['visible-parent', 'offscreen-b', 'offscreen-c']);
        });
        const visibleRef = createBlockRef(store, visibleYBlock, rootRef.instance.id);
        visibleRef.instance.doc = doc;
        childIds.forEach(id => {
            const childRef = createBlockRef(store, doc.yBlockMap.get(id)!, visibleRef.instance.id);
            childRef.instance.doc = doc;
            visibleRef.instance.childrenRenderRef.splice(visibleRef.instance.childrenRenderRef.items.length, 0, childRef);
            visibleRef.instance.hostElement.append(childRef.instance.hostElement);
        });
        crud.undoManager.clearHistory();

        const remote = new Y.Doc();
        Y.applyUpdate(remote, Y.encodeStateAsUpdate(yDoc));
        const remoteBlocks = remote.getMap<YBlock>('blocks');
        const remoteUndo = new Y.UndoManager(remoteBlocks, { captureTimeout: 0 });
        const childrenOf = (blocks: Y.Map<YBlock>, parentId: string) => blocks.get(parentId)!.get('children') as Y.Array<string>;
        const ownerOf = (blocks: Y.Map<YBlock>, childId: string) => parentIds.find(parentId => childrenOf(blocks, parentId).toArray().includes(childId)) ?? null;
        const moveIn = (targetDoc: Y.Doc, blocks: Y.Map<YBlock>, childId: string, targetId: string) => {
            const sourceId = ownerOf(blocks, childId);
            if (!sourceId || sourceId === targetId)
                return;
            targetDoc.transact(() => {
                const source = childrenOf(blocks, sourceId);
                const target = childrenOf(blocks, targetId);
                source.delete(source.toArray().indexOf(childId), 1);
                target.insert(target.length, [childId]);
            });
        };
        const sync = (source: Y.Doc, target: Y.Doc) => {
            Y.applyUpdate(target, Y.encodeStateAsUpdate(source, Y.encodeStateVector(target)));
        };
        const settle = async () => {
            await Promise.resolve();
            await Promise.resolve();
            sync(yDoc, remote);
            sync(remote, yDoc);
            await Promise.resolve();
        };
        const assertStable = () => {
            childIds.forEach(childId => {
                const localOwners = parentIds.filter(parentId => childrenOf(doc.yBlockMap, parentId).toArray().includes(childId));
                const remoteOwners = parentIds.filter(parentId => childrenOf(remoteBlocks, parentId).toArray().includes(childId));
                expect(localOwners.length, `${childId} local owner count`).toBe(1);
                expect(remoteOwners, `${childId} peer ownership`).toEqual(localOwners);
                expect((doc.yBlockMap.get(childId)!.get('children') as unknown as Y.Text).toString())
                    .toBe(`text-${childIds.indexOf(childId)}`);
            });

            const visibleChildren = childrenOf(doc.yBlockMap, 'visible-parent').toArray();
            expect(visibleRef.instance.childrenRenderRef.items.map(ref => ref.instance.id))
                .toEqual(visibleChildren);
            childIds.forEach(childId => {
                const owner = ownerOf(doc.yBlockMap, childId);
                if (owner === 'visible-parent') {
                    expect(store.get(childId)?.instance.parentId).toBe('visible-parent');
                }
                else if (owner === 'offscreen-b' || owner === 'offscreen-c') {
                    expect(store.has(childId), `${childId} offscreen view released`).toBe(false);
                }
            });
        };

        for (let index = 0; index < 48; index++) {
            const childId = childIds[(index * 5) % childIds.length];
            const currentOwner = ownerOf(doc.yBlockMap, childId)!;
            let targetId = parentIds[(index * 3 + 1) % parentIds.length];
            if (targetId === currentOwner) {
                targetId = parentIds[(parentIds.indexOf(targetId) + 1) % parentIds.length];
            }

            if (index % 2 === 0) {
                crud.undoManager.stopCapturing();
                const sourceId = ownerOf(doc.yBlockMap, childId)!;
                const source = childrenOf(doc.yBlockMap, sourceId);
                crud.moveBlocks(sourceId, source.toArray().indexOf(childId), 1, targetId, childrenOf(doc.yBlockMap, targetId).length);
                sync(yDoc, remote);
                if (index % 12 === 0) {
                    crud.undoManager.undo();
                    sync(yDoc, remote);
                    crud.undoManager.redo();
                    sync(yDoc, remote);
                }
            }
            else {
                remoteUndo.stopCapturing();
                moveIn(remote, remoteBlocks, childId, targetId);
                sync(remote, yDoc);
                if (index % 13 === 0) {
                    remoteUndo.undo();
                    sync(remote, yDoc);
                    remoteUndo.redo();
                    sync(remote, yDoc);
                }
            }

            await settle();
            assertStable();
        }

        remoteUndo.destroy();
        remote.destroy();
        destroy();
    });

    it('emits children updates synchronously for insert operations', () => {
        const { crud, rootRef } = createDocHarness();
        const snapshot = createEditableSnapshot('paragraph-1');
        let phase: 'before' | 'during' | 'after' = 'before';
        let insertedIds: string[] = [];

        crud.onChildrenUpdate$.subscribe(event => {
            expect(phase).toBe('during');
            insertedIds = event.transactions[0]?.inserted?.map(block => block.id) ?? [];
        });

        phase = 'during';
        const inserted = crud.insertBlocks(rootRef.instance.id, 0, [snapshot]);
        phase = 'after';

        expect(inserted.map(block => block.id)).toEqual(['paragraph-1']);
        expect(insertedIds).toEqual(['paragraph-1']);
        expect(rootRef.instance.childrenIds).toEqual(['paragraph-1']);
    });

    it('preflights insert, delete, replace and move before starting a transaction', () => {
        const { crud, doc, rootRef } = createDocHarness();
        crud.insertBlocks(rootRef.instance.id, 0, [
            createEditableSnapshot('a'),
            createEditableSnapshot('b'),
        ]);
        const rootChildren = rootRef.instance.childrenIds.slice();
        const error = new BlockReadonlyError({
            operation: BlockReadonlyOperation.Delete,
            blockIds: ['a'],
            source: { kind: 'self', blockId: 'a' },
        });

        doc.readonlyManager.assertRemovable.mockImplementation(() => {
            throw error;
        });
        expect(() => crud.deleteBlocks('root', 0, 2)).toThrowError(BlockReadonlyError);
        expect(rootRef.instance.childrenIds).toEqual(rootChildren);
        expect(doc.readonlyManager.assertRemovable).toHaveBeenCalledWith(['a', 'b'], BlockReadonlyOperation.Delete);

        doc.readonlyManager.assertRemovable.mockClear();
        expect(() => crud.replaceWithSnapshots('a', [createEditableSnapshot('replacement')]))
            .toThrowError(BlockReadonlyError);
        expect(doc.yBlockMap.has('replacement')).toBe(false);

        doc.readonlyManager.assertRemovable.mockImplementation(() => {
        });
        doc.readonlyManager.assertMovable.mockImplementation(() => {
            throw new BlockReadonlyError({
                operation: BlockReadonlyOperation.Move,
                blockIds: ['a'],
                source: { kind: 'self', blockId: 'a' },
            });
        });
        expect(() => crud.moveBlocks('root', 0, 1, 'root', 2))
            .toThrowError(BlockReadonlyError);
        expect(rootRef.instance.childrenIds).toEqual(rootChildren);
        expect(doc.readonlyManager.assertMovable).toHaveBeenCalledWith(['a'], 'root', BlockReadonlyOperation.Move);

        doc.readonlyManager.assertMovable.mockImplementation(() => {
        });
        doc.readonlyManager.assertInsertable.mockImplementation(() => {
            throw new BlockReadonlyError({
                operation: BlockReadonlyOperation.Insert,
                blockIds: ['root'],
                source: { kind: 'document' },
            });
        });
        expect(() => crud.insertBlocks('root', 0, [createEditableSnapshot('blocked-insert')]))
            .toThrowError(BlockReadonlyError);
        expect(doc.yBlockMap.has('blocked-insert')).toBe(false);
    });

    it('preflights the current delete range when the model index still contains a removed sibling', () => {
        const { crud, doc, rootRef } = createDocHarness();
        crud.insertBlocks(rootRef.instance.id, 0, [
            createEditableSnapshot('a'),
            createEditableSnapshot('b'),
        ]);
        doc.readonlyManager.assertRemovable.mockClear();
        vi.spyOn(doc.model, 'getChildrenIds').mockReturnValue(['already-removed', 'a', 'b']);

        crud.deleteBlocks(rootRef.instance.id, 0, 1);

        expect(doc.readonlyManager.assertRemovable).toHaveBeenCalledTimes(1);

        expect(doc.readonlyManager.assertRemovable).toHaveBeenCalledWith(['a'], BlockReadonlyOperation.Delete);
        expect(rootRef.instance.childrenIds).toEqual(['b']);
    });

    it('replaces the last render-unit child without sampling DOM selection', () => {
        const { crud, rootRef, selection, createdParagraphs } = createDocHarness();
        crud.insertBlocks(rootRef.instance.id, 0, [createEditableSnapshot('paragraph-1')]);

        let phase: 'before' | 'during' | 'after' = 'before';
        let transaction = crud.onChildrenUpdate$.subscribe(event => {
            expect(phase).toBe('during');
            expect(event.transactions[0]?.deleted?.[0]?.length).toBe(1);
            expect(event.transactions[0]?.inserted?.map(block => block.id)).toEqual(['paragraph-auto-1']);
        });

        phase = 'during';
        const deleted = crud.deleteBlocks(rootRef.instance.id, 0, 1);
        phase = 'after';

        transaction.unsubscribe();

        expect(deleted).toEqual([{ index: 0, length: 1 }]);
        expect(selection.recalculate).not.toHaveBeenCalled();
        expect(createdParagraphs.map(snapshot => snapshot.id)).toEqual(['paragraph-auto-1']);
        expect(rootRef.instance.childrenIds).toEqual(['paragraph-auto-1']);
    });

    it('keeps a flow paragraph when deleting the last ordinary root child beside absolute objects', () => {
        const { crud, rootRef, createdParagraphs } = createDocHarness();
        const layout: IBlockSnapshot = {
            id: 'placement-layout-1',
            flavour: 'placement-layout',
            nodeType: BlockNodeType.block,
            props: {},
            meta: {},
            children: [],
        };
        crud.insertBlocks(rootRef.instance.id, 0, [
            createEditableSnapshot('only-flow-paragraph'),
            layout,
        ]);

        crud.deleteBlockById('only-flow-paragraph');

        expect(createdParagraphs.map(snapshot => snapshot.id)).toEqual([
            'paragraph-auto-1',
        ]);
        expect(rootRef.instance.childrenIds).toEqual([
            'paragraph-auto-1',
            layout.id,
        ]);
    });

    it('preserves an allow-empty container after deleting its last child', () => {
        const { crud, doc, rootRef, createdParagraphs } = createDocHarness();
        (doc.schemas.get as Mock).mockImplementation((flavour: string) => ({
            flavour,
            metadata: {
                label: flavour,
                renderUnit: flavour === 'root',
                allowEmptyChildren: flavour === 'root',
            },
        }));
        crud.insertBlocks(rootRef.instance.id, 0, [
            createEditableSnapshot('only-child'),
        ]);

        crud.deleteBlocks(rootRef.instance.id, 0, 1);

        expect(rootRef.instance.childrenIds).toEqual([]);
        expect(createdParagraphs).toEqual([]);
    });

    it('does NOT recalculate selection when a remote change misses the selection blocks', async () => {
        const { crud, doc, rootRef, selection, yDoc } = createDocHarness();
        crud.insertBlocks(rootRef.instance.id, 0, [createEditableSnapshot('a'), createEditableSnapshot('b')]);

        selection.value = createTextSelection(doc, 'a', 0);
        selection.recalculate.mockClear();
        selection.replay.mockClear();

        // A collaborator inserts a brand-new block "c" elsewhere — never touches "a".
        applyRemoteUpdate(yDoc, blocks => {
            const cBlock = native2YBlock({
                id: 'c',
                flavour: 'paragraph',
                nodeType: BlockNodeType.editable,
                props: { depth: 0 },
                meta: {},
                children: []
            } as unknown as NativeBlockModel);
            blocks.set('c', cBlock);
            (blocks.get('root')!.get('children') as Y.Array<string>).insert(2, ['c']);
        });

        await nextFrame();
        await Promise.resolve();

        expect(selection.recalculate).not.toHaveBeenCalled();
        expect(selection.replay).not.toHaveBeenCalled();
        expect(rootRef.instance.childrenIds).toEqual(['a', 'b', 'c']);
    });

    it('maps a caret through remote text insertion without DOM recalculation', async () => {
        const { crud, doc, rootRef, rootHost, selection, yDoc } = createDocHarness();
        crud.insertBlocks(rootRef.instance.id, 0, [createEditableSnapshot('a', 'ab')]);
        document.body.appendChild(rootHost);
        rootHost.focus();
        selection.value = createTextSelection(doc, 'a', 1);
        selection.recalculate.mockClear();
        selection.replay.mockClear();

        applyRemoteUpdate(yDoc, blocks => {
            ;
            (blocks.get('a')!.get('children') as unknown as Y.Text).insert(0, 'X');
        });

        await nextFrame();

        expect(selection.replay).toHaveBeenCalledWith({
            anchor: { blockId: 'a', type: 'text', offset: 2 },
            head: { blockId: 'a', type: 'text', offset: 2 },
            commonParent: 'a',
        });
        expect(selection.recalculate).not.toHaveBeenCalled();
        rootHost.remove();
    });

    it('leaves the composing selection under CompositionSession ownership during remote text insertion', async () => {
        const { crud, doc, rootRef, rootHost, selection, yDoc } = createDocHarness();
        crud.insertBlocks(rootRef.instance.id, 0, [createEditableSnapshot('a', 'ab')]);
        document.body.appendChild(rootHost);
        rootHost.focus();
        selection.value = createTextSelection(doc, 'a', 1);
        doc.event.status.isComposing = true;
        doc.inputManger.compositionSession.isActive = true;
        selection.recalculate.mockClear();
        selection.replay.mockClear();

        applyRemoteUpdate(yDoc, blocks => {
            ;
            (blocks.get('a')!.get('children') as unknown as Y.Text).insert(0, 'X');
        });

        await nextFrame();

        expect(selection.value.toJSON()).toEqual({
            anchor: { blockId: 'a', type: 'text', offset: 1 },
            head: { blockId: 'a', type: 'text', offset: 1 },
            commonParent: 'a',
        });
        expect(selection.replay).not.toHaveBeenCalled();
        expect(selection.recalculate).not.toHaveBeenCalled();
        rootHost.remove();
    });

    it('maps a container boundary through a remote children insertion', async () => {
        const { crud, doc, rootRef, rootHost, selection, yDoc } = createDocHarness();
        crud.insertBlocks(rootRef.instance.id, 0, [createEditableSnapshot('a'), createEditableSnapshot('b')]);
        document.body.appendChild(rootHost);
        rootHost.focus();
        selection.value = createBoundarySelection(doc, 'root', 1);
        selection.recalculate.mockClear();
        selection.replay.mockClear();

        applyRemoteUpdate(yDoc, blocks => {
            const cBlock = native2YBlock({
                id: 'c',
                flavour: 'paragraph',
                nodeType: BlockNodeType.editable,
                props: { depth: 0 },
                meta: {},
                children: [],
            } as unknown as NativeBlockModel);
            blocks.set('c', cBlock);
            (blocks.get('root')!.get('children') as Y.Array<string>).insert(0, ['c']);
        });

        await nextFrame();

        expect(selection.replay).toHaveBeenCalledWith({
            anchor: { blockId: 'root', type: 'boundary', index: 2 },
            head: { blockId: 'root', type: 'boundary', index: 2 },
            commonParent: 'root',
        });
        expect(selection.recalculate).not.toHaveBeenCalled();
        rootHost.remove();
    });

    it('fails closed when a remote change deletes a selection endpoint block', async () => {
        const { crud, doc, rootRef, rootHost, selection, yDoc } = createDocHarness();
        crud.insertBlocks(rootRef.instance.id, 0, [createEditableSnapshot('a'), createEditableSnapshot('b')]);
        document.body.appendChild(rootHost);
        rootHost.focus();
        document.getSelection()?.removeAllRanges();

        selection.value = createTextSelection(doc, 'a', 0);
        selection.recalculate.mockClear();
        selection.replay.mockClear();

        applyRemoteUpdate(yDoc, blocks => {
            blocks.delete('a');
            (blocks.get('root')!.get('children') as Y.Array<string>).delete(0, 1);
        });

        await nextFrame();

        expect(selection.replay).toHaveBeenCalledWith(null);
        expect(selection.recalculate).not.toHaveBeenCalled();
        rootHost.remove();
    });

    it('does not steal focus back when the user leaves before remote reconciliation', async () => {
        const { crud, doc, rootRef, rootHost, selection, yDoc } = createDocHarness();
        const outside = document.createElement('button');
        crud.insertBlocks(rootRef.instance.id, 0, [createEditableSnapshot('a', 'ab')]);
        document.body.append(rootHost, outside);
        rootHost.focus();
        selection.value = createTextSelection(doc, 'a', 1);
        selection.recalculate.mockClear();
        selection.replay.mockClear();

        applyRemoteUpdate(yDoc, blocks => {
            ;
            (blocks.get('a')!.get('children') as unknown as Y.Text).insert(0, 'X');
        });
        outside.focus();
        await nextFrame();

        expect(selection.replay).not.toHaveBeenCalled();
        expect(selection.recalculate).not.toHaveBeenCalled();
        expect(document.activeElement).toBe(outside);
        rootHost.remove();
        outside.remove();
    });

    it('cancels a stale remote task after the local selection changes', async () => {
        const { crud, doc, rootRef, rootHost, selection, yDoc } = createDocHarness();
        crud.insertBlocks(rootRef.instance.id, 0, [createEditableSnapshot('a', 'ab')]);
        document.body.appendChild(rootHost);
        rootHost.focus();
        selection.value = createTextSelection(doc, 'a', 1);
        selection.recalculate.mockClear();
        selection.replay.mockClear();

        applyRemoteUpdate(yDoc, blocks => {
            ;
            (blocks.get('a')!.get('children') as unknown as Y.Text).insert(0, 'X');
        });
        selection.value = createTextSelection(doc, 'a', 0);
        await nextFrame();

        expect(selection.replay).not.toHaveBeenCalled();
        expect(selection.recalculate).not.toHaveBeenCalled();
        rootHost.remove();
    });

    it('coalesces multiple relevant remote transactions into one frame replay', async () => {
        const { crud, doc, rootRef, rootHost, selection, yDoc } = createDocHarness();
        crud.insertBlocks(rootRef.instance.id, 0, [createEditableSnapshot('a', 'ab')]);
        document.body.appendChild(rootHost);
        rootHost.focus();
        selection.value = createTextSelection(doc, 'a', 1);
        selection.recalculate.mockClear();
        selection.replay.mockClear();

        applyRemoteUpdate(yDoc, blocks => {
            ;
            (blocks.get('a')!.get('children') as unknown as Y.Text).insert(0, 'X');
        });
        applyRemoteUpdate(yDoc, blocks => {
            ;
            (blocks.get('a')!.get('children') as unknown as Y.Text).insert(0, 'Y');
        });

        await nextFrame();

        expect(selection.replay).toHaveBeenCalledTimes(1);
        expect(selection.replay).toHaveBeenCalledWith({
            anchor: { blockId: 'a', type: 'text', offset: 3 },
            head: { blockId: 'a', type: 'text', offset: 3 },
            commonParent: 'a',
        });
        expect(selection.recalculate).not.toHaveBeenCalled();
        rootHost.remove();
    });

    it('cancels pending remote reconciliation when the document is destroyed', async () => {
        const { crud, doc, rootRef, rootHost, selection, yDoc, destroy } = createDocHarness();
        crud.insertBlocks(rootRef.instance.id, 0, [createEditableSnapshot('a', 'ab')]);
        document.body.appendChild(rootHost);
        rootHost.focus();
        selection.value = createTextSelection(doc, 'a', 1);
        selection.recalculate.mockClear();
        selection.replay.mockClear();

        applyRemoteUpdate(yDoc, blocks => {
            ;
            (blocks.get('a')!.get('children') as unknown as Y.Text).insert(0, 'X');
        });
        destroy();
        await nextFrame();

        expect(selection.replay).not.toHaveBeenCalled();
        expect(selection.recalculate).not.toHaveBeenCalled();
    });
});

describe('DocCRUD dense parent reconciliation DOM ownership', () => {
    for (const flavour of ['render-unit', 'callout'] as const) {
        for (const sourceAfterContainer of [false, true]) {
            it(`keeps ${flavour} cross-parent moves visible through undo-redo (source after: ${sourceAfterContainer})`, () => {
                const { crud, doc, rootRef, rootHost, store, destroy } = createDocHarness();
                document.body.append(rootHost);
                try {
                    const region: IBlockSnapshot = {
                        id: 'region', flavour, nodeType: BlockNodeType.block,
                        props: {}, meta: {}, children: [],
                    };
                    const moving = createEditableSnapshot('moving', 'move sentinel');
                    crud.insertBlockSnapshots('root', 0, [
                        ...(sourceAfterContainer ? [region, moving] : [moving, region]),
                        createEditableSnapshot('after', 'untouched sentinel'),
                    ]);
                    crud.insertBlockSnapshots('region', 0, [createEditableSnapshot('inside', 'inside sentinel')]);
                    crud.undoManager.clearHistory();
                    const recovery = vi.spyOn(crud as any, '_reconcileParentViewsFromModel');
                    const mutations = new MutationObserver(() => { });
                    mutations.observe(rootHost, { childList: true, subtree: true });
                    const originalRootOrder = doc.model.getChildrenIds('root');
                    const movingRef = store.get('moving')!;
                    const assertOwner = (parentId: string) => {
                        expect(doc.model.getParentId('moving')).toBe(parentId);
                        expect(store.get('moving')).toBe(movingRef);
                        expect(movingRef.instance.parentId).toBe(parentId);
                        expect(movingRef.instance.hostElement.isConnected).toBe(true);
                        expect(movingRef.instance.hostElement.parentElement)
                            .toBe(store.get(parentId)!.instance.childrenRenderRef.containerElement);
                        expect(movingRef.instance.yText.toString()).toBe('move sentinel');
                        expect(store.get('inside')!.instance.hostElement.isConnected).toBe(true);
                        expect(store.get('after')!.instance.hostElement.isConnected).toBe(true);
                        expect(recovery).not.toHaveBeenCalled();
                        const removed = mutations.takeRecords().flatMap(record => Array.from(record.removedNodes));
                        expect(removed.some(node => node === store.get('inside')!.instance.hostElement)).toBe(false);
                        expect(removed.some(node => node === store.get('after')!.instance.hostElement)).toBe(false);
                    };
                    crud.moveBlocks('root', sourceAfterContainer ? 1 : 0, 1, 'region', 1);
                    assertOwner('region');
                    for (let cycle = 0; cycle < 3; cycle++) {
                        crud.undoManager.undo();
                        assertOwner('root');
                        expect(rootRef.instance.childrenRenderRef.ids).toEqual(originalRootOrder);
                        expect(store.get('region')!.instance.childrenRenderRef.ids).toEqual(['inside']);
                        crud.undoManager.redo();
                        assertOwner('region');
                        expect(store.get('region')!.instance.childrenRenderRef.ids).toEqual(['inside', 'moving']);
                    }
                    mutations.disconnect();
                }
                finally {
                    destroy();
                }
            });
        }
    }
});

describe('DocCRUD synchronized children snapshots', () => {
    for (const sparse of [false, true]) {
        it(`keeps the previous snapshot when live children are read inside a transaction (sparse: ${sparse})`, () => {
            const { crud, doc, rootRef, destroy } = createDocHarness();
            try {
                crud.insertBlockSnapshots('root', 0, [createEditableSnapshot('a'), createEditableSnapshot('b')]);
                doc.vm.usesSparseRoot = sparse;
                const recovery = vi.spyOn(crud as any, '_reconcileParentViewsFromModel');
                crud.transact(() => {
                    crud.moveBlocks('root', 0, 1, 'root', 1);
                    expect(rootRef.instance.childrenIds).toEqual(['b', 'a']);
                    expect(rootRef.instance._childrenIds).toEqual(['a', 'b']);
                });
                expect(rootRef.instance._childrenIds).toEqual(['b', 'a']);
                expect(recovery).not.toHaveBeenCalled();
                if (sparse)
                    expect(doc.vm.applySparseRootChildrenDelta).toHaveBeenCalled();
                else
                    expect(rootRef.instance.childrenRenderRef.ids).toEqual(['b', 'a']);
            }
            finally {
                destroy();
            }
        });
    }

    for (const destinationFirst of [false, true]) {
        it(`settles all damaged parent projections before notifying children observers (destination first: ${destinationFirst})`, () => {
            const { crud, doc, rootRef, rootHost, store, destroy } = createDocHarness();
            document.body.append(rootHost);
            try {
                crud.insertBlockSnapshots('root', 0, [createEditableSnapshot('moving'), {
                        id: 'region', flavour: 'render-unit', nodeType: BlockNodeType.block,
                        props: {}, meta: {}, children: [],
                    }]);
                const region = store.get('region')!;
                // Simulate stale view snapshots so both parents require canonical recovery.
                rootRef.instance._childrenIds = ['stale-root'];
                region.instance._childrenIds = ['stale-region'];
                let notifications = 0;
                const assertSettled = () => {
                    notifications++;
                    expect(rootRef.instance.childrenRenderRef.ids).toEqual(['region']);
                    expect(region.instance.childrenRenderRef.ids).toEqual(['moving']);
                    expect(store.get('moving')!.instance.hostElement.parentElement).toBe(region.instance.hostElement);
                    expect(store.get('moving')!.instance.hostElement.isConnected).toBe(true);
                };
                rootRef.instance.onChildrenChange.mockImplementation(assertSettled);
                region.instance.onChildrenChange.mockImplementation(assertSettled);
                crud.transact(() => {
                    const source = rootRef.instance.yBlock.get('children') as Y.Array<string>;
                    const target = region.instance.yBlock.get('children') as Y.Array<string>;
                    if (destinationFirst) {
                        target.insert(0, ['moving']);
                        source.delete(0, 1);
                    }
                    else {
                        source.delete(0, 1);
                        target.insert(0, ['moving']);
                    }
                });
                expect(notifications).toBe(2);
                expect(doc.model.getParentId('moving')).toBe('region');
            }
            finally {
                destroy();
            }
        });
    }
});

describe('DocCRUD deferred canonical ownership', () => {
    for (const flavour of ['render-unit', 'callout']) {
        it(`mounts a deferred ${flavour} edge when only the old parent receives a remote deletion`, () => {
            const { crud, doc, rootRef, rootHost, store, yDoc, destroy } = createDocHarness(true);
            document.body.append(rootHost);
            try {
                crud.insertBlockSnapshots('root', 0, [createEditableSnapshot('moving'), {
                        id: 'region', flavour, nodeType: BlockNodeType.block,
                        props: {}, meta: {}, children: [],
                    } as IBlockSnapshot]);
                const region = store.get('region')!;
                const moving = store.get('moving')!;
                applyRemoteUpdate(yDoc, blocks => {
                    ;
                    (blocks.get('region')!.get('children') as Y.Array<string>).insert(0, ['moving']);
                });
                // Real BlockModelGraph defers this duplicate edge while root owns it.
                expect(doc.model.getChildrenIds('region')).toEqual([]);
                expect(region.instance.childrenRenderRef.ids).toEqual([]);
                const targetYEvents = vi.fn().mockName('targetYEvents');
                (region.instance.yBlock.get('children') as Y.Array<string>).observe(targetYEvents);
                const notify = vi.fn().mockName('childrenUpdate');
                crud.onChildrenUpdate$.subscribe(notify);

                // No microtask repair is needed: removing the old edge makes the graph
                // re-project region even though region has no Y.Array event this time.
                applyRemoteUpdate(yDoc, blocks => {
                    ;
                    (blocks.get('root')!.get('children') as Y.Array<string>).delete(0, 1);
                });
                expect(targetYEvents).not.toHaveBeenCalled();
                expect(doc.model.getParentId('moving')).toBe('region');
                expect(rootRef.instance.childrenRenderRef.ids).toEqual(['region']);
                expect(region.instance.childrenRenderRef.ids).toEqual(['moving']);
                expect(store.get('moving')).toBe(moving);
                expect(moving.instance.hostElement.parentElement).toBe(region.instance.hostElement);
                expect(moving.instance.hostElement.isConnected).toBe(true);
                expect(vi.mocked(notify).mock.lastCall![0].transactions.map((entry: any) => entry.block.id))
                    .toEqual(['root', 'region']);
            }
            finally {
                destroy();
            }
            expect(doc.model.structureChange$.observed).toBe(false);
        });
    }

    it('deletes an empty root placement-layout in the same tracked transaction so Undo/Redo restores the last absolute block', () => {
        const { crud, doc, rootRef } = createDocHarness();
        const history = new Y.UndoManager(doc.yBlockMap, { trackedOrigins: new Set([null]) });
        const layoutId = 'placement-layout-undo';
        const groupId = 'object-group-undo';
        const childId = 'shape-undo';
        const layout: IBlockSnapshot = {
            id: layoutId,
            flavour: 'placement-layout',
            nodeType: BlockNodeType.block,
            props: {},
            meta: {},
            children: [
                {
                    id: groupId,
                    flavour: 'object-group',
                    nodeType: BlockNodeType.block,
                    props: { position: '80 120', width: 200, height: 100 },
                    meta: {},
                    children: [
                        {
                            id: childId,
                            flavour: 'shape',
                            nodeType: BlockNodeType.void,
                            props: { position: '0 0', width: 100, height: 80 },
                            meta: {},
                            children: [],
                        },
                    ],
                },
            ],
        };
        (doc.schemas.get as Mock).mockImplementation((flavour: string) => ({
            flavour,
            metadata: {
                label: flavour,
                renderUnit: flavour === 'root' || flavour === 'placement-layout',
                allowEmptyChildren: flavour === 'object-group',
            },
        }));
        crud.insertBlocks(rootRef.instance.id, 0, [
            createEditableSnapshot('flow-p'),
            layout,
        ]);
        history.clear();

        crud.deleteBlockById(groupId);
        expect(doc.yBlockMap.has(groupId)).toBe(false);
        expect(doc.yBlockMap.has(childId)).toBe(false);
        expect(doc.yBlockMap.has(layoutId)).toBe(false);
        expect(rootRef.instance.childrenIds).toEqual(['flow-p']);
        expect(history.undoStack.length).toBe(1);

        history.undo();
        expect(doc.yBlockMap.has(layoutId)).toBe(true);
        expect(doc.yBlockMap.has(groupId)).toBe(true);
        expect(doc.yBlockMap.has(childId)).toBe(true);
        expect(rootRef.instance.childrenIds).toEqual(['flow-p', layoutId]);
        expect(history.redoStack.length).toBe(1);

        history.redo();
        expect(doc.yBlockMap.has(layoutId)).toBe(false);
        expect(doc.yBlockMap.has(groupId)).toBe(false);
        expect(rootRef.instance.childrenIds).toEqual(['flow-p']);
        history.destroy();
    });
});
