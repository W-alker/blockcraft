import type { Mock } from "vitest";
import { DocDndService } from "./dnd.service";
import { BLOCK_POSITION, BlockReadonlyError, BlockReadonlyOperation } from "../../doc";

function makeBlock(id: string, parentId: string | null, flavour = 'paragraph', extra: Partial<any> = {}): any {
    const host = document.createElement('div');
    return {
        id,
        flavour,
        parentId,
        hostElement: host,
        props: { depth: 0 },
        parentBlock: null as any,
        getIndexOfParent: vi.fn().mockName(`getIndexOfParent-${id}`).mockImplementation(() => (extra as any)['__index'] ?? 0),
        updateProps: vi.fn().mockName(`updateProps-${id}`),
        ...extra,
    };
}

function makeMockDoc(blocks: Record<string, any>): any {
    const calls: {
        moveBlocks: any[][];
        transact: number;
        warn: any[];
    } = { moveBlocks: [], transact: 0, warn: [] };
    return {
        event: { add: () => { }, bindHotkey: () => { } },
        root: { hostElement: document.createElement('div') },
        isReadonly: false,
        selection: { value: null },
        viewScale: { geometryScale: 1 },
        schemas: {
            isValidChildren: vi.fn().mockName('isValidChildren').mockReturnValue(true),
            has: () => false,
            get: () => null,
            createSnapshot: () => null,
        },
        getBlockById: (id: string) => blocks[id],
        canInsertChild: vi.fn().mockName('canInsertChild').mockReturnValue(true),
        compareBlockPosition: vi.fn().mockName('compareBlockPosition').mockReturnValue(BLOCK_POSITION.AFTER),
        readonlyManager: {
            assertPropsWritable: vi.fn().mockName('assertPropsWritable'),
            assertInsertable: vi.fn().mockName('assertInsertable'),
            assertRemovable: vi.fn().mockName('assertRemovable'),
            assertMovable: vi.fn().mockName('assertMovable'),
        },
        messageService: { warn: (msg: string) => calls.warn.push(msg), success: () => { } },
        crud: {
            undoManager: { stopCapturing: vi.fn().mockName('stopCapturing') },
            transact: (fn: () => void) => { calls.transact++; fn(); },
            moveBlocks: (...args: any[]) => calls.moveBlocks.push(args),
            insertBlocks: () => { },
            deleteBlockById: () => { },
        },
        injector: { get: () => null },
        _calls: calls,
    };
}

describe('DocDndService external file drop target', () => {
    function rect(x: number, y: number, width: number, height: number): DOMRect {
        return DOMRect.fromRect({ x, y, width, height });
    }

    it('targets the first child when a file hovers over the upper blank half of a table cell', () => {
        const cell = makeBlock('cell', 'row', 'table-cell');
        const first = makeBlock('first', 'cell', 'paragraph');
        const last = makeBlock('last', 'cell', 'paragraph');
        cell.firstChildren = first;
        cell.lastChildren = last;
        first.parentBlock = cell;
        last.parentBlock = cell;
        cell.hostElement.dataset['blockId'] = cell.id;

        const cellRect = rect(20, 100, 200, 100);
        const firstRect = rect(28, 112, 184, 24);
        vi.spyOn(cell.hostElement, 'getBoundingClientRect').mockReturnValue(cellRect);
        vi.spyOn(first.hostElement, 'getBoundingClientRect').mockReturnValue(firstRect);
        vi.spyOn(document, 'elementFromPoint').mockReturnValue(cell.hostElement);

        const doc = makeMockDoc({ cell, first, last });
        doc.schemas.get = (flavour: string) => ({ metadata: { renderUnit: flavour === 'table-cell' } });
        const svc = new DocDndService(doc);
        const moveFileDropLine = vi.spyOn(svc as any, '_moveFileDropLine').mockReturnValue(undefined);
        (svc as any)._updateFileDropTarget({ clientX: 80, clientY: 120 } as DragEvent);

        expect((svc as any)._fileDropTarget).toBe(first);
        expect((svc as any)._fileDropPosition).toBe('before');
        expect(moveFileDropLine).toHaveBeenCalledTimes(1);
        expect(moveFileDropLine).toHaveBeenCalledWith(first.hostElement, 'before', firstRect);
    });

    it('targets the last child when a file hovers over the lower blank half of a table cell', () => {
        const cell = makeBlock('cell', 'row', 'table-cell');
        const first = makeBlock('first', 'cell', 'paragraph');
        const last = makeBlock('last', 'cell', 'paragraph');
        cell.firstChildren = first;
        cell.lastChildren = last;
        first.parentBlock = cell;
        last.parentBlock = cell;
        cell.hostElement.dataset['blockId'] = cell.id;

        const cellRect = rect(20, 100, 200, 100);
        const lastRect = rect(28, 164, 184, 24);
        vi.spyOn(cell.hostElement, 'getBoundingClientRect').mockReturnValue(cellRect);
        vi.spyOn(last.hostElement, 'getBoundingClientRect').mockReturnValue(lastRect);
        vi.spyOn(document, 'elementFromPoint').mockReturnValue(cell.hostElement);

        const doc = makeMockDoc({ cell, first, last });
        doc.schemas.get = (flavour: string) => ({ metadata: { renderUnit: flavour === 'table-cell' } });
        const svc = new DocDndService(doc);
        const moveFileDropLine = vi.spyOn(svc as any, '_moveFileDropLine').mockReturnValue(undefined);
        (svc as any)._updateFileDropTarget({ clientX: 80, clientY: 180 } as DragEvent);

        expect((svc as any)._fileDropTarget).toBe(last);
        expect((svc as any)._fileDropPosition).toBe('after');
        expect(moveFileDropLine).toHaveBeenCalledTimes(1);
        expect(moveFileDropLine).toHaveBeenCalledWith(last.hostElement, 'after', lastRect);
    });
});

describe('DocDndService.onSortBlocks — same parent reorder', () => {
    it('rechecks readonly state before commit and leaves depth/structure untouched on rejection', () => {
        const parent = makeBlock('p', null, 'root', { childrenIds: ['b1', 'b2', 't'] });
        const b1 = makeBlock('b1', 'p', 'paragraph', { __index: 0 });
        const b2 = makeBlock('b2', 'p', 'paragraph', { __index: 1 });
        const target = makeBlock('t', 'p', 'paragraph', { __index: 2, props: { depth: 2 } });
        b1.parentBlock = parent;
        b2.parentBlock = parent;
        target.parentBlock = parent;

        const doc = makeMockDoc({ p: parent, b1, b2, t: target });
        doc.readonlyManager.assertMovable.mockImplementation(() => {
            throw new BlockReadonlyError({
                operation: BlockReadonlyOperation.Move,
                blockIds: ['b1'],
                source: { kind: 'self', blockId: 'b1' },
            });
        });

        const svc = new DocDndService(doc);
        expect(() => svc.onSortBlocks([b1, b2], target, 'after')).not.toThrow();

        expect(doc.readonlyManager.assertMovable).toHaveBeenCalledWith(['b1', 'b2'], 'p', BlockReadonlyOperation.Move, 'drag');
        expect(b1.updateProps).not.toHaveBeenCalled();
        expect(b2.updateProps).not.toHaveBeenCalled();
        expect(doc._calls.moveBlocks.length).toBe(0);
        expect(doc._calls.transact).toBe(0);
    });

    it('moves contiguous siblings as a single moveBlocks call', () => {
        const parent = makeBlock('p', null, 'root', { childrenIds: ['b1', 'b2', 'x2', 'x3', 'x4', 't'] });
        const b1 = makeBlock('b1', 'p', 'paragraph', { __index: 0 });
        const b2 = makeBlock('b2', 'p', 'paragraph', { __index: 1 });
        const target = makeBlock('t', 'p', 'paragraph', { __index: 5 });
        b1.parentBlock = parent;
        b2.parentBlock = parent;
        target.parentBlock = parent;

        const doc = makeMockDoc({ p: parent, b1, b2, t: target });
        const svc = new DocDndService(doc);
        svc.onSortBlocks([b1, b2], target, 'after');

        expect(doc._calls.moveBlocks.length).toBe(1);
        const [sourceParentId, firstIdx, count, targetParentId, targetIdx] = doc._calls.moveBlocks[0];
        expect(sourceParentId).toBe('p');
        expect(firstIdx).toBe(0);
        expect(count).toBe(2);
        expect(targetParentId).toBe('p');
        // Same parent, sources [0, 1] before target (idx 5), position='after':
        //   delete(0, 2) shifts target down by count(2) to idx 3; for 'after' we want
        //   sources right after target, so insert at 3 + 1 = 4.
        expect(targetIdx).toBe(4);
    });

    it('drops "before" target lands sources immediately before target (count-aware)', () => {
        // [b1, b2, c, d, e, t, ...] — drop sources [b1, b2] before t at index 5
        // After delete(0, 2), t is at index 3. To land sources just before t, insert at 3.
        const parent = makeBlock('p', null, 'root', { childrenIds: ['b1', 'b2', 'x2', 'x3', 'x4', 't'] });
        const b1 = makeBlock('b1', 'p', 'paragraph', { __index: 0 });
        const b2 = makeBlock('b2', 'p', 'paragraph', { __index: 1 });
        const target = makeBlock('t', 'p', 'paragraph', { __index: 5 });
        b1.parentBlock = parent;
        b2.parentBlock = parent;
        target.parentBlock = parent;

        const doc = makeMockDoc({ p: parent, b1, b2, t: target });
        const svc = new DocDndService(doc);
        svc.onSortBlocks([b1, b2], target, 'before');

        expect(doc._calls.moveBlocks.length).toBe(1);
        const [, firstIdx, count, , targetIdx] = doc._calls.moveBlocks[0];
        expect(firstIdx).toBe(0);
        expect(count).toBe(2);
        expect(targetIdx).toBe(3); // Was 4 in buggy code (off-by-(count-1))
    });

    it('no-ops when dropping "after" the block immediately before the source range', () => {
        const parent = makeBlock('p', null, 'root', { childrenIds: ['adj', 'b1', 'b2'] });
        const adjacentBefore = makeBlock('adj', 'p', 'paragraph', { __index: 0 });
        const b1 = makeBlock('b1', 'p', 'paragraph', { __index: 1 });
        const b2 = makeBlock('b2', 'p', 'paragraph', { __index: 2 });
        adjacentBefore.parentBlock = parent;
        b1.parentBlock = parent;
        b2.parentBlock = parent;

        const doc = makeMockDoc({ p: parent, adj: adjacentBefore, b1, b2 });
        const svc = new DocDndService(doc);
        svc.onSortBlocks([b1, b2], adjacentBefore, 'after');

        // Adjacent no-op: target at firstIdx - 1 with position 'after' → already there.
        expect(doc._calls.moveBlocks.length).toBe(0);
    });

    it('no-ops when dropping "before" the block immediately after the source range', () => {
        const parent = makeBlock('p', null, 'root', { childrenIds: ['b1', 'b2', 'adj'] });
        const b1 = makeBlock('b1', 'p', 'paragraph', { __index: 0 });
        const b2 = makeBlock('b2', 'p', 'paragraph', { __index: 1 });
        const adjacentAfter = makeBlock('adj', 'p', 'paragraph', { __index: 2 });
        b1.parentBlock = parent;
        b2.parentBlock = parent;
        adjacentAfter.parentBlock = parent;

        const doc = makeMockDoc({ p: parent, b1, b2, adj: adjacentAfter });
        const svc = new DocDndService(doc);
        svc.onSortBlocks([b1, b2], adjacentAfter, 'before');

        // Adjacent no-op: target at lastIdx + 1 with position 'before' → already there.
        expect(doc._calls.moveBlocks.length).toBe(0);
    });

    it('aborts (no-op) when a concurrent remote reorder injects a foreign block into the source span', () => {
        // Drag captured sources [A, B, C] from P = [A, B, C, X].
        // Remote swapped B and X mid-drag → P is now [A, X, C, B].
        // sources[0]=A@0, sources[2]=C@2 would fool the old span check (count 3),
        // but the run [0,3) is [A, X, C] — contains foreign X, missing B.
        const parent = makeBlock('p', null, 'root', { childrenIds: ['A', 'X', 'C', 'B'] });
        const A = makeBlock('A', 'p', 'paragraph', { __index: 0 });
        const X = makeBlock('X', 'p', 'paragraph', { __index: 1 });
        const C = makeBlock('C', 'p', 'paragraph', { __index: 2 });
        const B = makeBlock('B', 'p', 'paragraph', { __index: 3 });
        A.parentBlock = parent;
        X.parentBlock = parent;
        C.parentBlock = parent;
        B.parentBlock = parent;
        const target = makeBlock('t', 'p2', 'paragraph', { __index: 0 });
        const targetParent = makeBlock('p2', null, 'root', { childrenIds: ['t'] });
        target.parentBlock = targetParent;

        // sources in the stale drag-start order [A, B, C]
        const doc = makeMockDoc({ p: parent, p2: targetParent, A, X, C, B, t: target });
        const svc = new DocDndService(doc);
        svc.onSortBlocks([A, B, C], target, 'before');

        expect(doc._calls.moveBlocks.length).toBe(0); // must NOT move [A, X, C]
    });

    it('still moves correctly when sources array order is scrambled but blocks remain contiguous', () => {
        // P = [A, B, C] (contiguous), but sources passed in scrambled order [C, A, B]
        // (e.g. remote reordered the captured array's blocks among themselves).
        // min/max indices = [0,2] → count 3, slice [0,3) = [A,B,C] = source set → OK to move.
        const parent = makeBlock('p', null, 'root', { childrenIds: ['A', 'B', 'C'] });
        const A = makeBlock('A', 'p', 'paragraph', { __index: 0 });
        const B = makeBlock('B', 'p', 'paragraph', { __index: 1 });
        const C = makeBlock('C', 'p', 'paragraph', { __index: 2 });
        A.parentBlock = parent;
        B.parentBlock = parent;
        C.parentBlock = parent;
        const target = makeBlock('t', 'p2', 'paragraph', { __index: 0 });
        const targetParent = makeBlock('p2', null, 'root', { childrenIds: ['t'] });
        target.parentBlock = targetParent;

        const doc = makeMockDoc({ p: parent, p2: targetParent, A, B, C, t: target });
        const svc = new DocDndService(doc);
        svc.onSortBlocks([C, A, B], target, 'before'); // scrambled input order

        expect(doc._calls.moveBlocks.length).toBe(1);
        const [sourceParentId, firstIdx, count] = doc._calls.moveBlocks[0];
        expect(sourceParentId).toBe('p');
        expect(firstIdx).toBe(0); // min index, not sources[0]'s index (which is C=2)
        expect(count).toBe(3);
    });
});

describe('DocDndService.onSortBlocks — cross parent', () => {
    for (const crossParent of [false, true]) {
        it(`preserves each source depth during ${crossParent ? 'cross-parent' : 'same-parent'} reorder`, () => {
            const parent = makeBlock('p', null, 'root', { childrenIds: ['a', 'b', 'c', 'gap', 't'] });
            const destination = crossParent
                ? makeBlock('destination', null, 'column', { childrenIds: ['t'] }) : parent;
            const sources = [0, 1, 3].map((depth, index) => makeBlock(['a', 'b', 'c'][index], 'p', 'paragraph', {
                __index: index, props: { depth }, parentBlock: parent,
            }));
            const target = makeBlock('t', destination.id, 'paragraph', {
                __index: crossParent ? 0 : 4, props: { depth: 2 }, parentBlock: destination,
            });
            const doc = makeMockDoc({ p: parent, destination, t: target });

            new DocDndService(doc).onSortBlocks(sources, target, 'after');

            expect(doc._calls.moveBlocks.length).toBe(1);
            sources.forEach(source => expect(source.updateProps).not.toHaveBeenCalled());
        });
    }

    it('rejects when any source is invalid child of target parent', () => {
        const parentA = makeBlock('pa', null, 'root', { childrenIds: ['b1', 'b2'] });
        const parentB = makeBlock('pb', null, 'column');
        const b1 = makeBlock('b1', 'pa', 'paragraph', { __index: 0 });
        const b2 = makeBlock('b2', 'pa', 'image', { __index: 1 });
        const target = makeBlock('t', 'pb', 'paragraph', { __index: 0 });
        b1.parentBlock = parentA;
        b2.parentBlock = parentA;
        target.parentBlock = parentB;

        const doc = makeMockDoc({ pa: parentA, pb: parentB, b1, b2, t: target });
        (doc.canInsertChild as Mock).mockImplementation((_parentId: string, flavour: string) => flavour !== 'image');

        const svc = new DocDndService(doc);
        svc.onSortBlocks([b1, b2], target, 'before');

        expect(doc._calls.moveBlocks.length).toBe(0);
        expect(doc._calls.warn).toEqual(['不允许的移动']);
    });

    it('moves valid blocks across parents in one moveBlocks call', () => {
        const parentA = makeBlock('pa', null, 'root', { childrenIds: ['b1', 'b2'] });
        const parentB = makeBlock('pb', null);
        const b1 = makeBlock('b1', 'pa', 'paragraph', { __index: 0 });
        const b2 = makeBlock('b2', 'pa', 'paragraph', { __index: 1 });
        const target = makeBlock('t', 'pb', 'paragraph', { __index: 3 });
        b1.parentBlock = parentA;
        b2.parentBlock = parentA;
        target.parentBlock = parentB;

        const doc = makeMockDoc({ pa: parentA, pb: parentB, b1, b2, t: target });
        // Cross-parent move: delete from source parent doesn't affect target parent
        // indices, so insert at target's original index (3) for 'before' drop.
        const svc = new DocDndService(doc);
        svc.onSortBlocks([b1, b2], target, 'before');

        expect(doc._calls.moveBlocks.length).toBe(1);
        const [, firstIdx, count, targetParentId, targetIdx] = doc._calls.moveBlocks[0];
        expect(firstIdx).toBe(0);
        expect(count).toBe(2);
        expect(targetParentId).toBe('pb');
        expect(targetIdx).toBe(3);
    });

    it('returns silently when target is descendant of any source', () => {
        const parent = makeBlock('p', null);
        const b1 = makeBlock('b1', 'p', 'paragraph', { __index: 0 });
        const b2 = makeBlock('b2', 'p', 'paragraph', { __index: 1 });
        const target = makeBlock('t', 'p', 'paragraph', { __index: 5 });
        b1.parentBlock = parent;
        b2.parentBlock = parent;
        target.parentBlock = parent;
        b1.hostElement.appendChild(target.hostElement); // target is inside b1

        const doc = makeMockDoc({ p: parent, b1, b2, t: target });
        const svc = new DocDndService(doc);
        svc.onSortBlocks([b1, b2], target, 'before');

        expect(doc._calls.moveBlocks.length).toBe(0);
        expect(doc._calls.warn.length).toBe(0);
    });

    it('forwards to onSortBlock when sources.length === 1', () => {
        const parent = makeBlock('p', null);
        const b1 = makeBlock('b1', 'p', 'paragraph', { __index: 0 });
        const target = makeBlock('t', 'p', 'paragraph', { __index: 2 });
        b1.parentBlock = parent;
        target.parentBlock = parent;

        const doc = makeMockDoc({ p: parent, b1, t: target });
        const svc = new DocDndService(doc);
        vi.spyOn(svc, 'onSortBlock').mockReturnValue(undefined);
        svc.onSortBlocks([b1], target, 'after');

        expect(svc.onSortBlock).toHaveBeenCalledWith(b1, target, 'after');
    });
});

describe('DocDndService.onSortBlocks — column path', () => {
    function makeColumnMockDoc(blocks: Record<string, any>) {
        const doc = makeMockDoc(blocks);
        const newColumnSnapshot = { id: 'new-col', flavour: 'column', props: {}, children: [], meta: {} };
        const columnsSnapshot = { id: 'new-cols', flavour: 'columns', props: {}, children: [], meta: {} };
        doc.schemas.has = (flavour: string) => flavour === 'column' || flavour === 'columns';
        doc.schemas.get = (flavour: string) => flavour === 'column' || flavour === 'columns'
            ? { metadata: {}, flavour }
            : null;
        doc.schemas.createSnapshot = (flavour: string) => flavour === 'column' ? { ...newColumnSnapshot } :
            flavour === 'columns' ? { ...columnsSnapshot, children: [{ ...newColumnSnapshot, id: 'c1' }, { ...newColumnSnapshot, id: 'c2' }] } :
                null;
        doc.crud.insertBlocks = vi.fn().mockName('insertBlocks');
        return doc;
    }

    it('drops multi-block into a new column to the right of an existing column member', () => {
        const root = makeBlock('root', null, 'root', { childrenLength: 3 });
        const columnsBlock = makeBlock('cols', 'root', 'columns', { __index: 0, childrenLength: 2 });
        const existingCol = makeBlock('col1', 'cols', 'column', { __index: 0, childrenLength: 2 });
        const b1 = makeBlock('b1', 'pa', 'paragraph', { __index: 0 });
        const b2 = makeBlock('b2', 'pa', 'paragraph', { __index: 1 });
        const parentA = makeBlock('pa', 'root', 'section', { __index: 1 });
        const targetInCol = makeBlock('t', 'col1', 'paragraph', { __index: 0 });
        b1.parentBlock = parentA;
        b2.parentBlock = parentA;
        parentA.parentBlock = root;
        targetInCol.parentBlock = existingCol;
        existingCol.parentBlock = columnsBlock;
        columnsBlock.parentBlock = root;

        const doc = makeColumnMockDoc({ root, cols: columnsBlock, col1: existingCol, pa: parentA, b1, b2, t: targetInCol });
        const svc = new DocDndService(doc);
        svc.onSortBlocks([b1, b2], targetInCol, 'right');

        // Expect: new column inserted next to existingCol, then both b1 and b2 moved into it.
        expect((doc.crud.insertBlocks as Mock)).toHaveBeenCalled();
        expect(doc._calls.moveBlocks.length).toBe(1);
        const [sourceParentId, firstIdx, count] = doc._calls.moveBlocks[0];
        expect(sourceParentId).toBe('pa');
        expect(firstIdx).toBe(0);
        expect(count).toBe(2);
    });

    it('does not insert a column wrapper when readonly preflight rejects the source range', () => {
        const root = makeBlock('root', null, 'root', { childrenLength: 3 });
        const columnsBlock = makeBlock('cols', 'root', 'columns', { __index: 0, childrenLength: 2 });
        const existingCol = makeBlock('col1', 'cols', 'column', { __index: 0, childrenLength: 2 });
        const parentA = makeBlock('pa', 'root', 'section', { __index: 1 });
        const b1 = makeBlock('b1', 'pa', 'paragraph', { __index: 0 });
        const b2 = makeBlock('b2', 'pa', 'paragraph', { __index: 1 });
        const targetInCol = makeBlock('t', 'col1', 'paragraph', { __index: 0 });
        b1.parentBlock = parentA;
        b2.parentBlock = parentA;
        parentA.parentBlock = root;
        targetInCol.parentBlock = existingCol;
        existingCol.parentBlock = columnsBlock;
        columnsBlock.parentBlock = root;

        const doc = makeColumnMockDoc({ root, cols: columnsBlock, col1: existingCol, pa: parentA, b1, b2, t: targetInCol });
        doc.readonlyManager.assertMovable.mockImplementation(() => {
            throw new BlockReadonlyError({
                operation: BlockReadonlyOperation.Move,
                blockIds: ['b1'],
                source: { kind: 'self', blockId: 'b1' },
            });
        });

        const svc = new DocDndService(doc);
        expect(() => svc.onSortBlocks([b1, b2], targetInCol, 'right')).not.toThrow();

        expect(doc.crud.insertBlocks).not.toHaveBeenCalled();
        expect(doc._calls.moveBlocks.length).toBe(0);
        expect(doc._calls.transact).toBe(0);
    });

    it('rejects column drop when existing parent already has 8 columns', () => {
        const root = makeBlock('root', null, 'root');
        const columnsBlock = makeBlock('cols', 'root', 'columns', { childrenLength: 8 });
        const existingCol = makeBlock('col1', 'cols', 'column', { __index: 0 });
        const parentA = makeBlock('pa', 'root', 'section');
        const b1 = makeBlock('b1', 'pa', 'paragraph', { __index: 0 });
        const b2 = makeBlock('b2', 'pa', 'paragraph', { __index: 1 });
        const targetInCol = makeBlock('t', 'col1', 'paragraph', { __index: 0 });
        b1.parentBlock = parentA;
        b2.parentBlock = parentA;
        parentA.parentBlock = root;
        targetInCol.parentBlock = existingCol;
        existingCol.parentBlock = columnsBlock;
        columnsBlock.parentBlock = root;

        const doc = makeColumnMockDoc({ root, cols: columnsBlock, col1: existingCol, pa: parentA, b1, b2, t: targetInCol });
        const svc = new DocDndService(doc);
        svc.onSortBlocks([b1, b2], targetInCol, 'right');

        expect(doc._calls.warn).toEqual(['分栏最多支持8列']);
        expect(doc._calls.moveBlocks.length).toBe(0);
    });
});

describe('DocDndService readonly insertion preflight', () => {
    it('inserts an image preview synchronously without waiting for intrinsic metadata', () => {
        const parent = makeBlock('p', null, 'root');
        const target = makeBlock('t', 'p', 'paragraph', { __index: 0 });
        target.parentBlock = parent;
        const doc = makeMockDoc({ p: parent, t: target });
        const snapshot = { id: 'image-1', flavour: 'image', props: {} };
        doc.selection.setGapCursor = vi.fn().mockName('setGapCursor');
        doc.schemas.createSnapshot = vi.fn().mockName('createSnapshot').mockReturnValue(snapshot);
        doc.crud.insertBlocks = vi.fn().mockName('insertBlocks');
        const fileService = {
            isOverMaxSize: vi.fn().mockName('isOverMaxSize').mockReturnValue(false),
            createObjectURL: vi.fn().mockName('createObjectURL').mockReturnValue('local://image'),
            removeObjectURL: vi.fn().mockName('removeObjectURL'),
        };
        doc.injector.get = () => fileService;
        const file = new File(['x'], 'x.png', { type: 'image/png' });
        const files = { length: 1, 0: file } as unknown as FileList;

        const svc = new DocDndService(doc);
        svc.onInsertFiles(files, target, 'after');

        expect(fileService.createObjectURL).toHaveBeenCalledWith(file);
        expect(doc.schemas.createSnapshot).toHaveBeenCalledWith('image', [{
                src: 'local://image',
            }]);
        expect(doc.crud.insertBlocks).toHaveBeenCalledWith('p', 1, [snapshot]);
        expect(doc.selection.setGapCursor).toHaveBeenCalledTimes(1);
        expect(doc.selection.setGapCursor).toHaveBeenCalledWith('image-1', 'after', true);
    });

    it('does not create a file object URL when the target parent is readonly', () => {
        const parent = makeBlock('p', null, 'root');
        const target = makeBlock('t', 'p', 'paragraph', { __index: 0 });
        target.parentBlock = parent;
        const doc = makeMockDoc({ p: parent, t: target });
        const fileService = { createObjectURL: vi.fn().mockName('createObjectURL') };
        doc.injector.get = () => fileService;
        doc.readonlyManager.assertInsertable.mockImplementation(() => {
            throw new BlockReadonlyError({
                operation: BlockReadonlyOperation.Insert,
                blockIds: ['p'],
                source: { kind: 'self', blockId: 'p' },
            });
        });
        const files = { length: 1, 0: new File(['x'], 'x.png', { type: 'image/png' }) } as unknown as FileList;

        const svc = new DocDndService(doc);
        expect(() => svc.onInsertFiles(files, target, 'after')).not.toThrow();

        expect(doc.readonlyManager.assertInsertable).toHaveBeenCalledWith('p', BlockReadonlyOperation.Insert, 'drag');
        expect(fileService.createObjectURL).not.toHaveBeenCalled();
    });

    it('rechecks an async new-block insertion after creator parameters resolve', async () => {
        const parent = makeBlock('p', null, 'root');
        const target = makeBlock('t', 'p', 'paragraph', { __index: 0 });
        target.parentBlock = parent;
        const doc = makeMockDoc({ p: parent, t: target });
        doc.schemas.has = () => true;
        doc.schemas.get = () => ({ metadata: { label: '测试块' } });
        let resolveParams!: (value: unknown[]) => void;
        const blockCreator = {
            getParamsByScheme: () => new Promise<unknown[]>(resolve => { resolveParams = resolve; }),
        };
        doc.injector.get = () => blockCreator;
        doc.chain = vi.fn().mockName('chain');

        const svc = new DocDndService(doc);
        svc.onInsertNewBlock('paragraph', {}, target, 'after');
        expect(doc.readonlyManager.assertInsertable).toHaveBeenCalledTimes(1);

        doc.readonlyManager.assertInsertable.mockImplementation(() => {
            throw new BlockReadonlyError({
                operation: BlockReadonlyOperation.Insert,
                blockIds: ['p'],
                source: { kind: 'self', blockId: 'p' },
            });
        });
        resolveParams([]);
        await Promise.resolve();
        await Promise.resolve();

        expect(doc.readonlyManager.assertInsertable).toHaveBeenCalledTimes(2);
        expect(doc.chain).not.toHaveBeenCalled();
    });
});

describe('DocDndService external file blank area & leave cleanup', () => {
    function rect(x: number, y: number, width: number, height: number): DOMRect {
        return DOMRect.fromRect({ x, y, width, height });
    }

    function createFileDragEvent(type: string, init: {
        clientX?: number;
        clientY?: number;
        relatedTarget?: EventTarget | null;
        files?: File[];
    } = {}): DragEvent {
        const evt = new Event(type, { bubbles: true, cancelable: true }) as DragEvent;
        const fileList = init.files ?? [];
        Object.defineProperty(evt, 'clientX', { value: init.clientX ?? 200 });
        Object.defineProperty(evt, 'clientY', { value: init.clientY ?? 200 });
        Object.defineProperty(evt, 'relatedTarget', { value: init.relatedTarget ?? null });
        Object.defineProperty(evt, 'dataTransfer', {
            value: {
                types: ['Files'],
                items: fileList.length
                    ? fileList.map(f => ({ kind: 'file', type: f.type }))
                    : [{ kind: 'file', type: 'application/pdf' }],
                files: Object.assign(fileList.slice(), { length: fileList.length }),
                dropEffect: 'none',
            },
        });
        return evt;
    }

    it('resolves paper top/bottom/margin blank areas to nearest mounted flow block and ignores placement-layout', () => {
        const workspace = document.createElement('div');
        const paper = document.createElement('div');
        const flowHeader = document.createElement('div');
        const editorHost = document.createElement('div');
        const paginatedHeader = document.createElement('div');
        paginatedHeader.className = 'bc-page-header';
        const topSpacer = document.createElement('div');
        const rootHost = document.createElement('div');
        rootHost.setAttribute('data-blockcraft-root', 'true');
        const bottomSpacer = document.createElement('div');
        const sidebar = document.createElement('div');

        const b1 = makeBlock('b1', 'root', 'paragraph', { __index: 0 });
        const b2 = makeBlock('b2', 'root', 'paragraph', { __index: 1 });
        const placementLayout = makeBlock('pl', 'root', 'placement-layout', { __index: 2 });
        b1.hostElement.dataset['blockId'] = 'b1';
        b2.hostElement.dataset['blockId'] = 'b2';
        placementLayout.hostElement.dataset['blockId'] = 'pl';
        rootHost.append(b1.hostElement, b2.hostElement, placementLayout.hostElement);
        editorHost.append(paginatedHeader, topSpacer, rootHost, bottomSpacer);
        paper.append(flowHeader, editorHost);
        workspace.append(sidebar, paper);
        document.body.appendChild(workspace);

        try {
            vi.spyOn(flowHeader, 'getBoundingClientRect').mockReturnValue(rect(100, 40, 800, 80));
            vi.spyOn(editorHost, 'getBoundingClientRect').mockReturnValue(rect(100, 120, 800, 620));
            vi.spyOn(paginatedHeader, 'getBoundingClientRect').mockReturnValue(rect(100, 120, 800, 30));
            vi.spyOn(topSpacer, 'getBoundingClientRect').mockReturnValue(rect(100, 150, 800, 30));
            vi.spyOn(rootHost, 'getBoundingClientRect').mockReturnValue(rect(100, 180, 800, 470));
            vi.spyOn(b1.hostElement, 'getBoundingClientRect').mockReturnValue(rect(172, 190, 656, 30));
            vi.spyOn(b2.hostElement, 'getBoundingClientRect').mockReturnValue(rect(172, 250, 656, 30));
            vi.spyOn(placementLayout.hostElement, 'getBoundingClientRect').mockReturnValue(rect(100, 180, 800, 470));
            vi.spyOn(bottomSpacer, 'getBoundingClientRect').mockReturnValue(rect(100, 650, 800, 90));

            const rootBlock = makeBlock('root', null, 'root', {
                hostElement: rootHost,
                childrenIds: ['b1', 'b2', 'pl'],
            });
            b1.parentBlock = rootBlock;
            b2.parentBlock = rootBlock;
            placementLayout.parentBlock = rootBlock;

            let afterInitCb: (() => void) | undefined;
            const doc = makeMockDoc({ root: rootBlock, b1, b2, pl: placementLayout });
            doc.root = rootBlock;
            doc.rootId = 'root';
            doc.config = { fileDropHost: editorHost };
            doc.vm = {
                getMountedRootChildIds: () => ['b1', 'b2', 'pl'],
                get: (id: string) => ({ instance: ({ b1, b2, pl: placementLayout } as any)[id] }),
            };
            doc.afterInit = (cb: () => void) => { afterInitCb = cb; };

            const svc = new DocDndService(doc);
            afterInitCb?.();

            const hitSpy = vi.spyOn(document, 'elementFromPoint').mockReturnValue(undefined as any);

            // 1) 拖入底部空白热区（bottomSpacer，不在 rootHost 内）：应启动会话并落点到 b2 after（忽略 placement-layout）
            hitSpy.mockReturnValue(bottomSpacer);
            bottomSpacer.dispatchEvent(createFileDragEvent('dragenter', { clientX: 300, clientY: 680 }));
            const overBottom = createFileDragEvent('dragover', { clientX: 300, clientY: 680 });
            bottomSpacer.dispatchEvent(overBottom);

            expect(overBottom.defaultPrevented).toBe(true);
            expect((svc as any)._fileDropTarget).toBe(b2);
            expect((svc as any)._fileDropPosition).toBe('after');
            expect(rootHost.querySelector('[data-bc-file-drop-line]')).not.toBeNull();

            // 2) 移到顶部空白间隔条（topSpacer）：落点切到 b1 before
            hitSpy.mockReturnValue(topSpacer);
            topSpacer.dispatchEvent(createFileDragEvent('dragover', { clientX: 300, clientY: 160 }));
            expect((svc as any)._fileDropTarget).toBe(b1);
            expect((svc as any)._fileDropPosition).toBe('before');

            // 3) 移到正文左侧 72px 页边距留白（与 b2 同行）：落点到 b2
            hitSpy.mockReturnValue(rootHost);
            rootHost.dispatchEvent(createFileDragEvent('dragover', { clientX: 120, clientY: 270 }));
            expect((svc as any)._fileDropTarget).toBe(b2);
            expect((svc as any)._fileDropPosition).toBe('after');

            // 4) 移入分页态标题头部（.bc-page-header）或宿主外标题头部（flowHeader）：立即清理蓝线与落点，不拦截事件
            hitSpy.mockReturnValue(paginatedHeader);
            const overPaginatedHeader = createFileDragEvent('dragover', { clientX: 300, clientY: 130 });
            paginatedHeader.dispatchEvent(overPaginatedHeader);
            expect(overPaginatedHeader.defaultPrevented).toBe(false);
            expect((svc as any)._fileDropTarget).toBeNull();
            expect(rootHost.querySelector('[data-bc-file-drop-line]')).toBeNull();

            hitSpy.mockReturnValue(flowHeader);
            const overFlowHeader = createFileDragEvent('dragover', { clientX: 300, clientY: 60 });
            flowHeader.dispatchEvent(overFlowHeader);
            expect(overFlowHeader.defaultPrevented).toBe(false);
            expect((svc as any)._fileDropTarget).toBeNull();

            svc.destroy();
        }
        finally {
            workspace.remove();
        }
    });

    it('cleans up stuck drop line when dragging out to sidebar or fast-exiting window with relatedTarget=null', () => {
        const workspace = document.createElement('div');
        const sidebar = document.createElement('div');
        const paper = document.createElement('div');
        const rootHost = document.createElement('div');
        rootHost.setAttribute('data-blockcraft-root', 'true');
        const b1 = makeBlock('b1', 'root', 'paragraph', { __index: 0 });
        b1.hostElement.dataset['blockId'] = 'b1';
        rootHost.appendChild(b1.hostElement);
        paper.appendChild(rootHost);
        workspace.append(sidebar, paper);
        document.body.appendChild(workspace);

        try {
            vi.spyOn(paper, 'getBoundingClientRect').mockReturnValue(rect(240, 0, 800, 600));
            vi.spyOn(rootHost, 'getBoundingClientRect').mockReturnValue(rect(240, 0, 800, 600));
            vi.spyOn(b1.hostElement, 'getBoundingClientRect').mockReturnValue(rect(312, 40, 656, 30));

            const rootBlock = makeBlock('root', null, 'root', {
                hostElement: rootHost,
                childrenIds: ['b1'],
            });
            b1.parentBlock = rootBlock;

            let afterInitCb: (() => void) | undefined;
            const doc = makeMockDoc({ root: rootBlock, b1 });
            doc.root = rootBlock;
            doc.rootId = 'root';
            doc.config = { fileDropHost: paper };
            doc.afterInit = (cb: () => void) => { afterInitCb = cb; };

            const svc = new DocDndService(doc);
            afterInitCb?.();
            const onInsertSpy = vi.spyOn(svc, 'onInsertFiles').mockReturnValue(undefined);
            const hitSpy = vi.spyOn(document, 'elementFromPoint').mockReturnValue(b1.hostElement);

            // 进入文档产生蓝线
            b1.hostElement.dispatchEvent(createFileDragEvent('dragenter', { clientX: 400, clientY: 50 }));
            b1.hostElement.dispatchEvent(createFileDragEvent('dragover', { clientX: 400, clientY: 50 }));
            expect(rootHost.querySelector('[data-bc-file-drop-line]')).not.toBeNull();

            // 情况 A：不松手移向同窗口左侧边栏（坐标仍在窗口内，relatedTarget 为 sidebar）
            paper.dispatchEvent(createFileDragEvent('dragleave', {
                clientX: 80,
                clientY: 50,
                relatedTarget: sidebar,
            }));
            expect(rootHost.querySelector('[data-bc-file-drop-line]')).toBeNull();
            expect((svc as any)._fileDropTarget).toBeNull();

            // 在侧边栏松手不应误插文档
            hitSpy.mockReturnValue(sidebar);
            const sidebarDrop = createFileDragEvent('drop', {
                clientX: 80,
                clientY: 50,
                files: [new File(['a'], 'a.pdf', { type: 'application/pdf' })],
            });
            sidebar.dispatchEvent(sidebarDrop);
            expect(onInsertSpy).not.toHaveBeenCalled();

            // 情况 B：再次拖入文档后，快速甩出 WebView 窗口（clientX/Y 仍为窗口内正值，但 relatedTarget === null）
            hitSpy.mockReturnValue(b1.hostElement);
            b1.hostElement.dispatchEvent(createFileDragEvent('dragenter', { clientX: 400, clientY: 50 }));
            b1.hostElement.dispatchEvent(createFileDragEvent('dragover', { clientX: 400, clientY: 50 }));
            expect(rootHost.querySelector('[data-bc-file-drop-line]')).not.toBeNull();

            b1.hostElement.dispatchEvent(createFileDragEvent('dragleave', {
                clientX: 260,
                clientY: 50,
                relatedTarget: null,
            }));
            expect(rootHost.querySelector('[data-bc-file-drop-line]')).toBeNull();
            expect((svc as any)._fileDropTarget).toBeNull();

            svc.destroy();
        }
        finally {
            workspace.remove();
        }
    });
});
