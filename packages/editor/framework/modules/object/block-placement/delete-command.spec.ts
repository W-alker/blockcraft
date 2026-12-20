import { BehaviorSubject, Subject } from 'rxjs';
import { BlockNodeType } from '../../../block-std';
import { BlockReadonlyError, BlockReadonlyOperation, } from '../../../doc/block-readonly.types';
import { BlockPlacementManager } from '../block-placement.manager';
import { deleteAbsolutePlacementObject, deleteAbsolutePlacementObjects, } from './delete-command';

function makeDeleteHarness(options: {
    inLayout?: boolean;
    inGroup?: boolean;
    readonly?: boolean;
} = {}) {
    const inLayout = options.inLayout ?? true;
    const inGroup = options.inGroup ?? false;
    const selection = {
        isInSameBlock: true,
        anchor: { blockId: 'shape-1', type: 'selected' },
        head: { blockId: 'shape-1', type: 'selected' },
    };
    const assertRemovable = vi.fn().mockName('assertRemovable');
    if (options.readonly) {
        assertRemovable.mockImplementation(() => {
            throw new BlockReadonlyError({
                operation: BlockReadonlyOperation.Delete,
                blockIds: ['shape-1'],
                source: { kind: 'self', blockId: 'shape-1' },
            });
        });
    }
    const captureSelectionBeforeChange = vi.fn().mockName('captureSelectionBeforeChange');
    const deleteBlocks = vi.fn().mockName('deleteBlocks').mockReturnValue([{ index: 0, length: 1 }]);
    const blur = vi.fn().mockName('blur');
    const model = {
        exists: (id: string) => ['layout', 'group', 'shape-1'].includes(id),
        getParentId: (id: string) => id === 'shape-1'
            ? inGroup ? 'group' : inLayout ? 'layout' : 'root'
            : 'root',
        getFlavour: (id: string) => id === 'layout'
            ? 'placement-layout'
            : id === 'group'
                ? 'object-group'
                : 'shape',
        getProps: (id: string) => id === 'shape-1' ? { position: "12 24" } : {},
        indexInParent: (id: string) => id === 'shape-1' ? 0 : -1,
        getYBlock: () => undefined,
    };
    const doc = {
        model,
        schemas: {
            get: (flavour: string) => ({
                metadata: flavour === 'placement-layout'
                    ? {}
                    : { placement: { modes: ['relative', 'absolute'] } },
            }),
            isValidChildrenForInstance: () => true,
        },
        readonlyManager: { assertRemovable },
        selection: { value: selection, blur },
        crud: {
            undoManager: { captureSelectionBeforeChange },
            deleteBlocks,
        },
    } as any;

    return {
        doc,
        selection,
        assertRemovable,
        captureSelectionBeforeChange,
        deleteBlocks,
        blur,
    };
}

describe('deleteAbsolutePlacementObject', () => {
    it('force-deletes the last absolute object and blurs its stale selection', () => {
        const h = makeDeleteHarness();

        expect(deleteAbsolutePlacementObject(h.doc, 'shape-1', 'input')).toBe(true);

        expect(h.assertRemovable).toHaveBeenCalledTimes(1);

        expect(h.assertRemovable).toHaveBeenCalledWith(['shape-1'], BlockReadonlyOperation.Delete, 'input');
        expect(h.captureSelectionBeforeChange).toHaveBeenCalledTimes(1);
        expect(h.deleteBlocks).toHaveBeenCalledTimes(1);
        expect(h.deleteBlocks).toHaveBeenCalledWith('layout', 0, 1, true);
        expect(h.blur).toHaveBeenCalledTimes(1);
    });

    it('leaves relative blocks on the ordinary deletion path', () => {
        const h = makeDeleteHarness({ inLayout: false });

        expect(deleteAbsolutePlacementObject(h.doc, 'shape-1', 'menu')).toBe(false);

        expect(h.assertRemovable).not.toHaveBeenCalled();
        expect(h.captureSelectionBeforeChange).not.toHaveBeenCalled();
        expect(h.deleteBlocks).not.toHaveBeenCalled();
        expect(h.blur).not.toHaveBeenCalled();
    });

    it('deletes a group member through the same absolute-object command', () => {
        const h = makeDeleteHarness({ inGroup: true });

        expect(deleteAbsolutePlacementObject(h.doc, 'shape-1', 'input')).toBe(true);

        expect(h.deleteBlocks).toHaveBeenCalledTimes(1);

        expect(h.deleteBlocks).toHaveBeenCalledWith('group', 0, 1, true);
        expect(h.blur).toHaveBeenCalledTimes(1);
    });

    it('deletes a contiguous multi-object selection in one undo step', () => {
        const h = makeDeleteHarness();
        const ids = ['shape-1', 'word-art-2'];
        h.doc.model.exists = (id: string) => ['layout', ...ids].includes(id);
        h.doc.model.getParentId = (id: string) => ids.includes(id)
            ? 'layout'
            : 'root';
        h.doc.model.getFlavour = (id: string) => id === 'layout'
            ? 'placement-layout'
            : id === 'shape-1'
                ? 'shape'
                : 'word-art';
        h.doc.model.indexInParent = (id: string) => ids.indexOf(id);
        h.doc.selection.value = {
            anchor: { blockId: 'layout', type: 'boundary', index: 0 },
            head: { blockId: 'layout', type: 'boundary', index: 2 },
            getBoundarySelectedChildIds: () => ids,
        };

        expect(deleteAbsolutePlacementObjects(h.doc, ids, 'input')).toBe(true);

        expect(h.assertRemovable).toHaveBeenCalledTimes(1);

        expect(h.assertRemovable).toHaveBeenCalledWith(ids, BlockReadonlyOperation.Delete, 'input');
        expect(h.captureSelectionBeforeChange).toHaveBeenCalledTimes(1);
        expect(h.deleteBlocks).toHaveBeenCalledTimes(1);
        expect(h.deleteBlocks).toHaveBeenCalledWith('layout', 0, 2, true);
        expect(h.blur).toHaveBeenCalledTimes(1);
    });

    it('rejects readonly deletion before capturing an undo selection', () => {
        const h = makeDeleteHarness({ readonly: true });

        expect(() => deleteAbsolutePlacementObject(h.doc, 'shape-1', 'input')).toThrowError(BlockReadonlyError);

        expect(h.captureSelectionBeforeChange).not.toHaveBeenCalled();
        expect(h.deleteBlocks).not.toHaveBeenCalled();
        expect(h.blur).not.toHaveBeenCalled();
    });
});

describe('BlockPlacementManager absolute object deletion hotkeys', () => {
    it('binds Delete and Backspace to placement-layout and consumes deletion', () => {
        const h = makeDeleteHarness();
        const readonlySwitch$ = new BehaviorSubject(false);
        const onDestroy$ = new Subject<void>();
        const registrations: Array<{
            binding: Record<string, unknown>;
            handler: BlockCraft.EventHandler;
            options: {
                flavour?: string;
            };
        }> = [];
        h.doc.event = {
            bindHotkey: (binding: Record<string, unknown>, handler: BlockCraft.EventHandler, options: {
                flavour?: string;
            }) => {
                registrations.push({ binding, handler, options });
                return () => { };
            },
        };
        h.doc.readonlySwitch$ = readonlySwitch$;
        h.doc.onDestroy$ = onDestroy$;
        h.doc.afterInit = () => { };
        h.doc.onChildrenUpdate$ = undefined;
        h.doc.onPropsUpdate$ = undefined;
        h.doc.ngZone = { runOutsideAngular: (fn: () => void) => fn() };

        const manager = new BlockPlacementManager(h.doc);

        expect(registrations.length).toBe(5);
        expect(registrations.map(item => item.binding['key']))
            .toEqual([
            ['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'],
            ['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'],
            'Backspace',
            'Delete',
            'd',
        ]);
        const deleteRegistration = registrations.find(item => item.binding['key'] === 'Delete')!;
        const backspaceRegistration = registrations.find(item => item.binding['key'] === 'Backspace')!;
        expect(backspaceRegistration.options.flavour).toBe('placement-layout');
        expect(deleteRegistration.options.flavour).toBe('placement-layout');

        const preventDefault = vi.fn().mockName('preventDefault');
        const result = deleteRegistration.handler({
            get: () => ({ selection: h.selection }),
            preventDefault,
        } as any);

        expect(result).toBe(true);
        expect(preventDefault).toHaveBeenCalledTimes(1);
        expect(h.deleteBlocks).toHaveBeenCalledTimes(1);
        expect(h.deleteBlocks).toHaveBeenCalledWith('layout', 0, 1, true);
        expect(h.blur).toHaveBeenCalledTimes(1);

        manager.destroy();
        readonlySwitch$.complete();
        onDestroy$.complete();
    });

    it('binds Ctrl/Cmd+D above the global strikethrough shortcut', () => {
        const h = makeDeleteHarness();
        const readonlySwitch$ = new BehaviorSubject(false);
        const onDestroy$ = new Subject<void>();
        const registrations: Array<{
            binding: Record<string, unknown>;
            handler: BlockCraft.EventHandler;
        }> = [];
        h.doc.event = {
            bindHotkey: (binding: Record<string, unknown>, handler: BlockCraft.EventHandler) => {
                registrations.push({ binding, handler });
                return () => { };
            },
        };
        h.doc.readonlySwitch$ = readonlySwitch$;
        h.doc.onDestroy$ = onDestroy$;
        h.doc.afterInit = () => { };
        h.doc.onChildrenUpdate$ = undefined;
        h.doc.onPropsUpdate$ = undefined;
        h.doc.ngZone = { runOutsideAngular: (fn: () => void) => fn() };
        h.doc.model.toSnapshot = () => ({
            id: 'shape-1',
            flavour: 'shape',
            nodeType: BlockNodeType.block,
            props: { position: "12 24" },
            meta: {},
            children: [],
        });
        h.doc.readonlyManager.assertInsertable = vi.fn().mockName('assertInsertable');
        h.doc.crud.insertBlockSnapshots = vi.fn().mockName('insertBlockSnapshots').mockImplementation((_parentId: string, _index: number, snapshots: any[]) => snapshots.map(snapshot => snapshot.id));
        h.doc.selection.replay = vi.fn().mockName('replay');
        h.doc.placement = {
            isAbsoluteObjectSelection: () => true,
        };

        const manager = new BlockPlacementManager(h.doc);
        const preventDefault = vi.fn().mockName('preventDefault');
        const duplicate = registrations.find(item => item.binding['key'] === 'd')!;

        expect(duplicate.handler({
            get: () => ({ selection: h.selection }),
            preventDefault,
        } as any)).toBe(true);
        expect(preventDefault).toHaveBeenCalledTimes(1);
        expect(h.doc.crud.insertBlockSnapshots).toHaveBeenCalled();
        expect(h.doc.selection.replay).toHaveBeenCalled();

        manager.destroy();
        readonlySwitch$.complete();
        onDestroy$.complete();
    });

    it('consumes readonly Delete without mutating the document', () => {
        const h = makeDeleteHarness({ readonly: true });
        const readonlySwitch$ = new BehaviorSubject(false);
        const onDestroy$ = new Subject<void>();
        const registrations: Array<{
            binding: Record<string, unknown>;
            handler: BlockCraft.EventHandler;
        }> = [];
        h.doc.event = {
            bindHotkey: (binding: Record<string, unknown>, handler: BlockCraft.EventHandler) => {
                registrations.push({ binding, handler });
                return () => { };
            },
        };
        h.doc.readonlySwitch$ = readonlySwitch$;
        h.doc.onDestroy$ = onDestroy$;
        h.doc.afterInit = () => { };
        h.doc.ngZone = { runOutsideAngular: (fn: () => void) => fn() };

        const manager = new BlockPlacementManager(h.doc);
        const preventDefault = vi.fn().mockName('preventDefault');
        const deleteHandler = registrations.find(item => item.binding['key'] === 'Delete')!.handler;

        expect(deleteHandler({
            get: () => ({ selection: h.selection }),
            preventDefault,
        } as any)).toBe(true);
        expect(preventDefault).toHaveBeenCalledTimes(1);
        expect(h.captureSelectionBeforeChange).not.toHaveBeenCalled();
        expect(h.deleteBlocks).not.toHaveBeenCalled();

        manager.destroy();
        readonlySwitch$.complete();
        onDestroy$.complete();
    });
});
