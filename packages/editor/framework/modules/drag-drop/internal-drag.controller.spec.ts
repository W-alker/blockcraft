import type { Mock } from "vitest";
import { DocInternalDragController, InternalDragState, InternalDragData } from "./internal-drag.controller";
import { BlockReadonlyError, BlockReadonlyOperation } from "../../doc";

function makeMockDoc(): any {
    const releaseBlockViewLease = vi.fn().mockName('releaseBlockViewLease');
    return {
        isReadonly: false,
        viewScale: { geometryScale: 1 },
        onDestroy$: { subscribe: () => ({ unsubscribe: () => { } }) },
        root: { hostElement: document.createElement('div') },
        getBlockById: () => null,
        schemas: { has: () => false, get: () => null },
        readonlyManager: {
            assertRemovable: vi.fn().mockName('assertRemovable'),
        },
        selection: {
            setSuppressRecalculate: vi.fn().mockName('setSuppressRecalculate'),
            blur: vi.fn().mockName('blur'),
        },
        crud: { undoManager: {
                captureUndoItem: vi.fn().mockName('captureUndoItem').mockImplementation((callback: () => void) => callback()),
            } },
        virtualization: {
            acquireBlockViewLease: vi.fn().mockName('acquireBlockViewLease').mockReturnValue(releaseBlockViewLease),
        },
        logger: { warn: vi.fn().mockName('warn') },
        releaseBlockViewLease,
        dndService: {
            dragStatus$: { next: vi.fn().mockName('next'), value: 'end' },
            onSortBlock: vi.fn().mockName('onSortBlock'),
            onSortBlocks: vi.fn().mockName('onSortBlocks'),
            onInsertNewBlock: vi.fn().mockName('onInsertNewBlock'),
        },
    };
}

function makePointerEvent(type: string, opts: Partial<PointerEventInit> = {}): PointerEvent {
    return new PointerEvent(type, { pointerId: 1, clientX: 0, clientY: 0, button: 0, ...opts });
}

function makeBlock(id: string, host: HTMLElement): any {
    return { id, hostElement: host, flavour: 'paragraph' };
}

describe('DocInternalDragController multi-selection lifecycle', () => {
    let doc: any;
    let ctrl: DocInternalDragController;
    let blocks: Record<string, any>;
    const selection = {
        anchor: { type: 'selected', blockId: 'a' },
        head: { type: 'selected', blockId: 'b' },
        commonParent: 'root',
    };

    beforeEach(() => {
        doc = makeMockDoc();
        const root = { id: 'root', childrenIds: ['a', 'b', 'target'] };
        blocks = { root };
        for (const id of root.childrenIds) {
            const host = document.createElement('div');
            doc.root.hostElement.appendChild(host);
            blocks[id] = { ...makeBlock(id, host), parentId: 'root', parentBlock: root };
        }
        document.body.appendChild(doc.root.hostElement);
        doc.getBlockById = (id: string) => blocks[id];
        const model = (json: any) => json && ({ ...json, direction: 'forward', toJSON: () => json });
        doc.selection.value = model(selection);
        doc.selection.createSelection = model;
        doc.selection.replay = vi.fn().mockName('replay').mockImplementation((json: any) => {
            doc.selection.value = model(json);
        });
        doc.selection.blur.mockImplementation(() => { doc.selection.value = null; });
        ctrl = new DocInternalDragController(doc);
    });

    afterEach(() => {
        ctrl.destroy();
        doc.root.hostElement.remove();
    });

    function start() {
        const evt = makePointerEvent('pointerdown');
        Object.defineProperty(evt, 'target', { value: blocks['a'].hostElement });
        ctrl.startDrag(evt, { kind: 'origin-blocks', blockIds: ['a', 'b'] });
        window.dispatchEvent(makePointerEvent('pointermove', { clientX: 20, clientY: 20 }));
        expect(doc.selection.value).toBeNull();
    }

    it('captures the original selection at commit and restores it after drop', () => {
        start();
        (ctrl as any)._prevBlock = blocks['target'];
        (ctrl as any)._prevDragPosition = 'after';
        doc.dndService.onSortBlocks.mockImplementation(() => {
            expect(doc.selection.value.toJSON()).toEqual(selection);
            doc.selection.blur();
        });
        window.dispatchEvent(makePointerEvent('pointerup'));
        expect(doc.crud.undoManager.captureUndoItem).toHaveBeenCalledTimes(1);
        expect(doc.selection.value.toJSON()).toEqual(selection);
        expect(ctrl.state).toBe('idle');
    });

    it('restores cancelled selection without capturing history', () => {
        start();
        window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
        expect(doc.selection.value.toJSON()).toEqual(selection);
        expect(doc.crud.undoManager.captureUndoItem).not.toHaveBeenCalled();
    });

    for (const finish of ['blur', 'destroy', 'deleted'] as const) {
        it(`does not restore a multi-selection on ${finish}`, () => {
            start();
            if (finish === 'blur')
                window.dispatchEvent(new Event('blur'));
            else if (finish === 'destroy')
                ctrl.destroy();
            else {
                delete blocks['b'];
                ctrl.cancel();
            }
            expect(doc.selection.replay).not.toHaveBeenCalled();
            expect(doc.crud.undoManager.captureUndoItem).not.toHaveBeenCalled();
        });
    }
});

describe('DocInternalDragController source subtree exclusion', () => {
    let doc: ReturnType<typeof makeMockDoc>;
    let ctrl: DocInternalDragController;
    let source: any;
    let child: any;
    let nested: any;
    let sibling: any;
    let hit: Mock;

    beforeEach(() => {
        doc = makeMockDoc();
        document.body.appendChild(doc.root.hostElement);
        const add = (id: string, parent?: any, renderUnit = false) => {
            const host = document.createElement('div');
            host.setAttribute('data-block-id', id);
            vi.spyOn(host, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 100, 20));
            (parent?.hostElement ?? doc.root.hostElement).appendChild(host);
            return { ...makeBlock(id, host), parentBlock: parent, flavour: renderUnit ? 'callout' : 'paragraph' };
        };
        source = add('source', undefined, true);
        child = add('child', source, true);
        nested = add('nested', child);
        sibling = add('sibling');
        source.firstChildren = source.lastChildren = child;
        child.firstChildren = child.lastChildren = nested;
        const blocks = [source, child, nested, sibling];
        doc.getBlockById = (id: string) => blocks.find(block => block.id === id);
        doc.schemas.get = (flavour: string) => ({ metadata: { renderUnit: flavour === 'callout' } });
        hit = vi.spyOn(document, 'elementFromPoint').mockReturnValue(sibling.hostElement);
        ctrl = new DocInternalDragController(doc);
    });

    afterEach(() => {
        ctrl.destroy();
        doc.root.hostElement.remove();
    });

    function start(data: InternalDragData = { kind: 'origin-block', blockId: 'source' }) {
        const evt = makePointerEvent('pointerdown');
        Object.defineProperty(evt, 'target', { value: source.hostElement });
        ctrl.startDrag(evt, data);
        move(sibling, 20);
    }

    function move(block: any, x: number) {
        hit.mockReturnValue(block.hostElement);
        window.dispatchEvent(makePointerEvent('pointermove', { clientX: x, clientY: 20 }));
    }

    for (const targetName of ['source', 'child', 'nested']) {
        it(`clears the line and stale drop when entering ${targetName}, even within 4px`, () => {
            start();
            const line = (ctrl as any)._dropLine as HTMLElement;
            expect(getComputedStyle(line).display).not.toBe('none');
            expect(sibling.hostElement.classList.contains('drag-over')).toBe(true);

            move({ source, child, nested }[targetName], 21);

            expect(getComputedStyle(line).display).toBe('none');
            expect(doc.root.hostElement.querySelector('.drag-over')).toBeNull();
            window.dispatchEvent(makePointerEvent('pointerup'));
            expect(doc.dndService.onSortBlock).not.toHaveBeenCalled();
        });
    }

    it('restores a valid sibling drop after leaving the source subtree', () => {
        start();
        move(nested, 21);
        move(sibling, 22);
        expect(getComputedStyle((ctrl as any)._dropLine).display).not.toBe('none');
        window.dispatchEvent(makePointerEvent('pointerup'));
        expect(doc.dndService.onSortBlock).toHaveBeenCalledWith(source, sibling, 'after');
    });

    it('excludes descendants of every source in a multi-block drag', () => {
        start({ kind: 'origin-blocks', blockIds: ['sibling', 'source'] });
        move(nested, 30);
        expect(getComputedStyle((ctrl as any)._dropLine).display).toBe('none');
        window.dispatchEvent(makePointerEvent('pointerup'));
        expect(doc.dndService.onSortBlocks).not.toHaveBeenCalled();
    });

    it('preserves dragging an outside block into another render unit', () => {
        start({ kind: 'origin-block', blockId: 'sibling' });
        move(child, 30);
        expect(getComputedStyle((ctrl as any)._dropLine).display).not.toBe('none');
        window.dispatchEvent(makePointerEvent('pointerup'));
        expect(doc.dndService.onSortBlock).toHaveBeenCalledWith(sibling, nested, 'after');
    });

    it('preserves new-block insertion into containers', () => {
        start({ kind: 'new-block', flavour: 'paragraph' });
        move(child, 30);
        window.dispatchEvent(makePointerEvent('pointerup'));
        expect(doc.dndService.onInsertNewBlock).toHaveBeenCalledWith('paragraph', {}, nested, 'after', {});
    });

    it('rejects render-unit padding when its resolved child is the drag source', () => {
        start({ kind: 'origin-block', blockId: 'nested' });
        move(child, 30);
        expect(getComputedStyle((ctrl as any)._dropLine).display).toBe('none');
        expect(doc.root.hostElement.querySelector('.drag-over')).toBeNull();
        window.dispatchEvent(makePointerEvent('pointerup'));
        expect(doc.dndService.onSortBlock).not.toHaveBeenCalled();
    });

    it('clears a cached preview after its target is reparented into the source', () => {
        start();
        sibling.parentBlock = child;
        move(sibling, 21);
        expect(getComputedStyle((ctrl as any)._dropLine).display).toBe('none');
        expect(doc.root.hostElement.querySelector('.drag-over')).toBeNull();
    });

    it('rejects a cached target reparented into the source before pointerup', () => {
        start();
        sibling.parentBlock = child;
        window.dispatchEvent(makePointerEvent('pointerup'));
        expect(doc.dndService.onSortBlock).not.toHaveBeenCalled();
    });
});

describe('DocInternalDragController state machine', () => {
    let ctrl: DocInternalDragController;
    let target: HTMLElement;
    let doc: ReturnType<typeof makeMockDoc>;

    beforeEach(() => {
        doc = makeMockDoc();
        ctrl = new DocInternalDragController(doc);
        target = document.createElement('div');
        document.body.appendChild(target);
        document.body.appendChild(doc.root.hostElement);
    });

    afterEach(() => {
        doc.root.hostElement.remove();
        target.remove();
        ctrl.destroy();
    });

    it('starts in idle', () => {
        expect(ctrl.state).toBe('idle');
    });

    it('startDrag transitions idle → armed', () => {
        const evt = makePointerEvent('pointerdown');
        Object.defineProperty(evt, 'target', { value: target });
        ctrl.startDrag(evt, { kind: 'origin-block', blockId: 'b1' });
        expect(ctrl.state).toBe('armed');
        expect(doc.virtualization.acquireBlockViewLease).not.toHaveBeenCalled();
    });

    it('does not arm an origin block when readonly protection rejects moving it', () => {
        doc.readonlyManager.assertRemovable.mockImplementation(() => {
            throw new BlockReadonlyError({
                operation: BlockReadonlyOperation.Move,
                blockIds: ['b1'],
                source: { kind: 'self', blockId: 'b1' },
            });
        });
        const evt = makePointerEvent('pointerdown');
        Object.defineProperty(evt, 'target', { value: target });

        ctrl.startDrag(evt, { kind: 'origin-block', blockId: 'b1' });

        expect(ctrl.state).toBe('idle');
        expect(doc.readonlyManager.assertRemovable).toHaveBeenCalledWith(['b1'], BlockReadonlyOperation.Move, 'drag');
        expect(doc.selection.setSuppressRecalculate).not.toHaveBeenCalled();
    });

    it('cancel from armed returns to idle', () => {
        const evt = makePointerEvent('pointerdown');
        Object.defineProperty(evt, 'target', { value: target });
        ctrl.startDrag(evt, { kind: 'origin-block', blockId: 'b1' });
        ctrl.cancel();
        expect(ctrl.state).toBe('idle');
        expect(doc.virtualization.acquireBlockViewLease).not.toHaveBeenCalled();
        expect(doc.releaseBlockViewLease).not.toHaveBeenCalled();
    });

    it('ignores second startDrag while not idle', () => {
        const evt1 = makePointerEvent('pointerdown', { pointerId: 1 });
        const evt2 = makePointerEvent('pointerdown', { pointerId: 2 });
        Object.defineProperty(evt1, 'target', { value: target });
        Object.defineProperty(evt2, 'target', { value: target });
        ctrl.startDrag(evt1, { kind: 'origin-block', blockId: 'b1' });
        ctrl.startDrag(evt2, { kind: 'origin-block', blockId: 'b2' });
        expect(ctrl.state).toBe('armed');
        // second startDrag should not overwrite activePointerId (still 1 from first call)
    });

    it('releases an orphaned drag when a new primary pointer starts', () => {
        const evt = makePointerEvent('pointerdown', { pointerId: 1, isPrimary: true });
        Object.defineProperty(evt, 'target', { value: target });
        ctrl.startDrag(evt, { kind: 'origin-block', blockId: 'b1' });

        window.dispatchEvent(makePointerEvent('pointerdown', {
            pointerId: 2,
            isPrimary: true,
        }));

        expect(ctrl.state).toBe('idle');
        expect(vi.mocked(doc.selection.setSuppressRecalculate).mock.calls).toEqual([
            [true],
            [false],
        ]);
    });

    it('startDrag accepts origin-blocks variant with >= 2 ids', () => {
        const evt = makePointerEvent('pointerdown');
        Object.defineProperty(evt, 'target', { value: target });
        ctrl.startDrag(evt, { kind: 'origin-blocks', blockIds: ['b1', 'b2', 'b3'] });
        expect(ctrl.state).toBe('armed');
    });

    it('startDrag downgrades origin-blocks with single id to origin-block', () => {
        const sourceHost = document.createElement('div');
        const targetHost = document.createElement('div');
        document.body.appendChild(sourceHost);
        document.body.appendChild(targetHost);
        const sourceBlock = { id: 'b1', hostElement: sourceHost, flavour: 'paragraph' };
        const targetBlock = { id: 'target', hostElement: targetHost, flavour: 'paragraph' };
        doc.getBlockById = (id: string) => id === 'b1' ? sourceBlock :
            id === 'target' ? targetBlock : null;

        const evt = makePointerEvent('pointerdown', { clientX: 100, clientY: 100 });
        Object.defineProperty(evt, 'target', { value: target });
        ctrl.startDrag(evt, { kind: 'origin-blocks', blockIds: ['b1'] });
        expect(ctrl.state).toBe('armed');

        dispatchPointerMove(target, 110, 110);
        expect(ctrl.state).toBe('dragging');
        (ctrl as any)._prevBlock = targetBlock;
        (ctrl as any)._prevDragPosition = 'after';

        dispatchPointerUp(target);

        // Downgrade verified: onSortBlock was called (not onSortBlocks, not onInsertNewBlock).
        expect(doc.dndService.onSortBlock).toHaveBeenCalledTimes(1);
        const [src, tgt, pos] = vi.mocked((doc.dndService.onSortBlock as Mock)).mock.lastCall!;
        expect(src).toBe(sourceBlock);
        expect(tgt).toBe(targetBlock);
        expect(pos).toBe('after');

        sourceHost.remove();
        targetHost.remove();
    });

    it('startDrag downgrades empty origin-blocks to no-op', () => {
        const evt = makePointerEvent('pointerdown');
        Object.defineProperty(evt, 'target', { value: target });
        ctrl.startDrag(evt, { kind: 'origin-blocks', blockIds: [] });
        expect(ctrl.state).toBe('idle');
    });

    function dispatchPointerMove(el: HTMLElement, clientX: number, clientY: number, pointerId = 1, pointerType = 'mouse') {
        const evt = new PointerEvent('pointermove', { pointerId, clientX, clientY, pointerType, bubbles: true });
        el.dispatchEvent(evt);
    }

    it('armed → dragging when movement exceeds default mouse threshold (4px)', () => {
        const evt = makePointerEvent('pointerdown', { clientX: 100, clientY: 100, pointerType: 'mouse' });
        Object.defineProperty(evt, 'target', { value: target });
        ctrl.startDrag(evt, { kind: 'origin-block', blockId: 'b1' });

        dispatchPointerMove(target, 102, 102);
        expect(ctrl.state).toBe('armed');

        dispatchPointerMove(target, 104, 104);
        expect(ctrl.state).toBe('dragging');
    });

    it('entering dragging clears framework BlockSelection via selection.blur (symmetric with native clear)', () => {
        // Otherwise SelectionSelectedManager's .selected/.focused classes stay
        // applied on the pre-drag cross-block range — because setSuppressRecalculate
        // suppresses the selectionchange → recalculate → _applyState path. Calling
        // selection.blur() bypasses the suppression to clear both halves.
        const evt = makePointerEvent('pointerdown', { clientX: 100, clientY: 100, pointerType: 'mouse' });
        Object.defineProperty(evt, 'target', { value: target });
        ctrl.startDrag(evt, { kind: 'origin-block', blockId: 'b1' });

        // armed: not yet committed to drag, framework selection must NOT be blurred yet
        expect(doc.selection.blur).not.toHaveBeenCalled();

        dispatchPointerMove(target, 110, 110);
        expect(ctrl.state).toBe('dragging');
        expect(doc.selection.blur).toHaveBeenCalledTimes(1);
    });

    it('acquires one source view lease before clearing Selection and releases it on teardown', () => {
        const order: string[] = [];
        const release = vi.fn().mockName('release').mockImplementation(() => order.push('release'));
        doc.virtualization.acquireBlockViewLease.mockImplementation((ids: readonly string[]) => {
            order.push(`acquire:${ids.join(',')}`);
            return release;
        });
        doc.selection.blur.mockImplementation(() => order.push('blur'));

        const evt = makePointerEvent('pointerdown', { clientX: 100, clientY: 100 });
        Object.defineProperty(evt, 'target', { value: target });
        ctrl.startDrag(evt, { kind: 'origin-blocks', blockIds: ['a', 'b'] });
        dispatchPointerMove(target, 110, 110);

        expect(order).toEqual(['acquire:a,b', 'blur']);
        expect(doc.virtualization.acquireBlockViewLease).toHaveBeenCalledTimes(1);
        expect(doc.virtualization.acquireBlockViewLease).toHaveBeenCalledWith(['a', 'b']);

        dispatchPointerCancel(target);
        ctrl.destroy();
        expect(release).toHaveBeenCalledTimes(1);
        expect(order).toEqual(['acquire:a,b', 'blur', 'release']);
    });

    it('releases the source lease when entering drag mode fails', () => {
        vi.spyOn(ctrl as any, '_createGhost').mockImplementation(() => {
            throw new Error('ghost failed');
        });
        const evt = makePointerEvent('pointerdown', { clientX: 100, clientY: 100 });
        Object.defineProperty(evt, 'target', { value: target });
        ctrl.startDrag(evt, { kind: 'origin-block', blockId: 'b1' });

        expect(() => (ctrl as any)._enterDragging(makePointerEvent('pointermove', { clientX: 110, clientY: 110 }))).toThrowError('ghost failed');

        expect(doc.releaseBlockViewLease).toHaveBeenCalledTimes(1);
        expect(doc.selection.setSuppressRecalculate).toHaveBeenCalledWith(false);
        expect(ctrl.state).toBe('idle');
    });

    it('releases the source lease when the drop callback fails', () => {
        const sourceElement = document.createElement('div');
        document.body.appendChild(sourceElement);
        const source = makeBlock('b1', sourceElement);
        const destination = makeBlock('b2', target);
        doc.getBlockById = () => source;
        doc.dndService.onSortBlock.mockImplementation(() => {
            throw new Error('drop failed');
        });
        const evt = makePointerEvent('pointerdown', { clientX: 100, clientY: 100 });
        Object.defineProperty(evt, 'target', { value: target });
        ctrl.startDrag(evt, { kind: 'origin-block', blockId: 'b1' });
        (ctrl as any)._enterDragging(makePointerEvent('pointermove', { clientX: 110, clientY: 110 }));
        (ctrl as any)._prevBlock = destination;
        (ctrl as any)._prevDragPosition = 'after';

        expect(() => (ctrl as any)._onWindowPointerUp(makePointerEvent('pointerup', { pointerId: 1 }))).toThrowError('drop failed');

        expect(doc.releaseBlockViewLease).toHaveBeenCalledTimes(1);
        expect(ctrl.state).toBe('idle');
        sourceElement.remove();
    });

    it('does not acquire a block view lease for a new-block drag', () => {
        const evt = makePointerEvent('pointerdown', { clientX: 100, clientY: 100 });
        Object.defineProperty(evt, 'target', { value: target });
        ctrl.startDrag(evt, { kind: 'new-block', flavour: 'paragraph' });

        dispatchPointerMove(target, 110, 110);

        expect(ctrl.state).toBe('dragging');
        expect(doc.virtualization.acquireBlockViewLease).not.toHaveBeenCalled();
        dispatchPointerCancel(target);
    });

    it('forwards initial metadata when a new block is dropped', () => {
        const destination = makeBlock('destination', target);
        const evt = makePointerEvent('pointerdown', { clientX: 100, clientY: 100 });
        Object.defineProperty(evt, 'target', { value: target });
        ctrl.startDrag(evt, {
            kind: 'new-block',
            flavour: 'paragraph',
            initProps: { depth: 1 },
            initMeta: { 'draft:style': 'calendar' },
        });
        (ctrl as any)._enterDragging(makePointerEvent('pointermove', { clientX: 110, clientY: 110 }));
        (ctrl as any)._prevBlock = destination;
        (ctrl as any)._prevDragPosition = 'after';
        (ctrl as any)._onWindowPointerUp(makePointerEvent('pointerup', { pointerId: 1 }));

        expect(doc.dndService.onInsertNewBlock).toHaveBeenCalledWith('paragraph', { depth: 1 }, destination, 'after', { 'draft:style': 'calendar' });
    });

    it('uses 8px threshold for touch input', () => {
        const evt = makePointerEvent('pointerdown', { clientX: 100, clientY: 100, pointerType: 'touch' });
        Object.defineProperty(evt, 'target', { value: target });
        ctrl.startDrag(evt, { kind: 'origin-block', blockId: 'b1' });

        dispatchPointerMove(target, 105, 105, 1, 'touch');
        expect(ctrl.state).toBe('armed');

        dispatchPointerMove(target, 108, 108, 1, 'touch');
        expect(ctrl.state).toBe('dragging');
    });

    it('explicit movementThreshold overrides per-pointerType default', () => {
        const evt = makePointerEvent('pointerdown', { clientX: 100, clientY: 100, pointerType: 'mouse' });
        Object.defineProperty(evt, 'target', { value: target });
        ctrl.startDrag(evt, { kind: 'origin-block', blockId: 'b1' }, { movementThreshold: 20 });

        dispatchPointerMove(target, 110, 110);
        expect(ctrl.state).toBe('armed');

        dispatchPointerMove(target, 120, 120);
        expect(ctrl.state).toBe('dragging');
    });

    function dispatchPointerUp(el: HTMLElement, pointerId = 1) {
        el.dispatchEvent(new PointerEvent('pointerup', { pointerId, bubbles: true }));
    }

    function dispatchPointerCancel(el: HTMLElement, pointerId = 1) {
        el.dispatchEvent(new PointerEvent('pointercancel', { pointerId, bubbles: true }));
    }

    it('pointerup from armed returns to idle without commit', () => {
        const evt = makePointerEvent('pointerdown', { clientX: 100, clientY: 100 });
        Object.defineProperty(evt, 'target', { value: target });
        ctrl.startDrag(evt, { kind: 'origin-block', blockId: 'b1' });
        dispatchPointerUp(target);
        expect(ctrl.state).toBe('idle');
    });

    it('pointercancel from dragging returns to idle', () => {
        const evt = makePointerEvent('pointerdown', { clientX: 100, clientY: 100 });
        Object.defineProperty(evt, 'target', { value: target });
        ctrl.startDrag(evt, { kind: 'origin-block', blockId: 'b1' });
        dispatchPointerMove(target, 110, 110);
        expect(ctrl.state).toBe('dragging');
        dispatchPointerCancel(target);
        expect(ctrl.state).toBe('idle');
        expect(doc.releaseBlockViewLease).toHaveBeenCalledTimes(1);
    });

    it('dropping state transitions to idle after pointerup', () => {
        const evt = makePointerEvent('pointerdown', { clientX: 100, clientY: 100 });
        Object.defineProperty(evt, 'target', { value: target });
        ctrl.startDrag(evt, { kind: 'origin-block', blockId: 'b1' });
        dispatchPointerMove(target, 110, 110);
        expect(ctrl.state).toBe('dragging');
        dispatchPointerUp(target);
        expect(ctrl.state).toBe('idle');
        expect(doc.releaseBlockViewLease).toHaveBeenCalledTimes(1);
    });

    it('ESC keydown during dragging cancels', () => {
        const evt = makePointerEvent('pointerdown', { clientX: 100, clientY: 100 });
        Object.defineProperty(evt, 'target', { value: target });
        ctrl.startDrag(evt, { kind: 'origin-block', blockId: 'b1' });
        dispatchPointerMove(target, 110, 110);
        expect(ctrl.state).toBe('dragging');
        window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
        expect(ctrl.state).toBe('idle');
    });

    it('window blur during dragging cancels', () => {
        const evt = makePointerEvent('pointerdown', { clientX: 100, clientY: 100 });
        Object.defineProperty(evt, 'target', { value: target });
        ctrl.startDrag(evt, { kind: 'origin-block', blockId: 'b1' });
        dispatchPointerMove(target, 110, 110);
        expect(ctrl.state).toBe('dragging');
        window.dispatchEvent(new Event('blur'));
        expect(ctrl.state).toBe('idle');
    });

    it('origin-blocks marks every source host with bc-drag-source on dragging entry', () => {
        const hostA = document.createElement('div');
        const hostB = document.createElement('div');
        document.body.appendChild(hostA);
        document.body.appendChild(hostB);
        doc.getBlockById = (id: string) => id === 'a' ? makeBlock('a', hostA) :
            id === 'b' ? makeBlock('b', hostB) : null;

        const evt = makePointerEvent('pointerdown', { clientX: 100, clientY: 100 });
        Object.defineProperty(evt, 'target', { value: target });
        ctrl.startDrag(evt, { kind: 'origin-blocks', blockIds: ['a', 'b'] });
        dispatchPointerMove(target, 110, 110);
        expect(ctrl.state).toBe('dragging');
        expect(hostA.classList.contains('bc-drag-source')).toBe(true);
        expect(hostB.classList.contains('bc-drag-source')).toBe(true);

        dispatchPointerCancel(target);
        expect(hostA.classList.contains('bc-drag-source')).toBe(false);
        expect(hostB.classList.contains('bc-drag-source')).toBe(false);

        hostA.remove();
        hostB.remove();
    });

    it('origin-blocks ghost label uses "<first text> +N" format', () => {
        const hostA = document.createElement('div');
        hostA.textContent = '  Hello   world  ';
        const hostB = document.createElement('div');
        hostB.textContent = 'irrelevant';
        document.body.appendChild(hostA);
        document.body.appendChild(hostB);
        doc.getBlockById = (id: string) => id === 'a' ? makeBlock('a', hostA) :
            id === 'b' ? makeBlock('b', hostB) : null;

        const evt = makePointerEvent('pointerdown', { clientX: 100, clientY: 100 });
        Object.defineProperty(evt, 'target', { value: target });
        ctrl.startDrag(evt, { kind: 'origin-blocks', blockIds: ['a', 'b'] });
        dispatchPointerMove(target, 110, 110);

        const ghost = document.body.querySelector<HTMLElement>('div[aria-hidden="true"]')!;
        expect(ghost.textContent).toBe('Hello world +1');

        dispatchPointerCancel(target);
        hostA.remove();
        hostB.remove();
    });

    it('origin-blocks pointerup commits via dndService.onSortBlocks', () => {
        const hostA = document.createElement('div');
        const hostB = document.createElement('div');
        const hostTarget = document.createElement('div');
        document.body.appendChild(hostA);
        document.body.appendChild(hostB);
        document.body.appendChild(hostTarget);
        const blockA = makeBlock('a', hostA);
        const blockB = makeBlock('b', hostB);
        const blockTarget = makeBlock('target', hostTarget);
        doc.getBlockById = (id: string) => id === 'a' ? blockA : id === 'b' ? blockB : id === 'target' ? blockTarget : null;

        const evt = makePointerEvent('pointerdown', { clientX: 100, clientY: 100 });
        Object.defineProperty(evt, 'target', { value: target });
        ctrl.startDrag(evt, { kind: 'origin-blocks', blockIds: ['a', 'b'] });
        dispatchPointerMove(target, 110, 110);
        expect(ctrl.state).toBe('dragging');
        (ctrl as any)._prevBlock = blockTarget;
        (ctrl as any)._prevDragPosition = 'after';

        dispatchPointerUp(target);

        expect(doc.dndService.onSortBlocks).toHaveBeenCalledTimes(1);
        const [sources, dropTarget, position] = vi.mocked((doc.dndService.onSortBlocks as Mock)).mock.lastCall!;
        expect(sources.map((b: any) => b.id)).toEqual(['a', 'b']);
        expect(dropTarget).toBe(blockTarget);
        expect(position).toBe('after');

        hostA.remove();
        hostB.remove();
        hostTarget.remove();
    });

    it('origin-blocks skips commit when target is inside source set', () => {
        const hostA = document.createElement('div');
        const hostB = document.createElement('div');
        document.body.appendChild(hostA);
        document.body.appendChild(hostB);
        const blockA = makeBlock('a', hostA);
        const blockB = makeBlock('b', hostB);
        doc.getBlockById = (id: string) => id === 'a' ? blockA : id === 'b' ? blockB : null;

        const evt = makePointerEvent('pointerdown', { clientX: 100, clientY: 100 });
        Object.defineProperty(evt, 'target', { value: target });
        ctrl.startDrag(evt, { kind: 'origin-blocks', blockIds: ['a', 'b'] });
        dispatchPointerMove(target, 110, 110);
        (ctrl as any)._prevBlock = blockA // target is one of the sources
        ;
        (ctrl as any)._prevDragPosition = 'after';

        dispatchPointerUp(target);

        expect(doc.dndService.onSortBlocks).not.toHaveBeenCalled();

        hostA.remove();
        hostB.remove();
    });

    it('origin-blocks skips commit when remote collab deletes leave < 2 valid sources', () => {
        const hostA = document.createElement('div');
        const hostTarget = document.createElement('div');
        document.body.appendChild(hostA);
        document.body.appendChild(hostTarget);
        const blockA = makeBlock('a', hostA);
        const blockTarget = makeBlock('target', hostTarget);
        // 'b' and 'c' will return null from getBlockById — simulating remote-collab deletion mid-drag.
        doc.getBlockById = (id: string) => id === 'a' ? blockA :
            id === 'target' ? blockTarget : null;

        const evt = makePointerEvent('pointerdown', { clientX: 100, clientY: 100 });
        Object.defineProperty(evt, 'target', { value: target });
        ctrl.startDrag(evt, { kind: 'origin-blocks', blockIds: ['a', 'b', 'c'] });
        dispatchPointerMove(target, 110, 110);
        expect(ctrl.state).toBe('dragging');
        (ctrl as any)._prevBlock = blockTarget;
        (ctrl as any)._prevDragPosition = 'after';

        dispatchPointerUp(target);

        // Only 'a' resolves; sources.length is 1, guard rejects.
        expect(doc.dndService.onSortBlocks).not.toHaveBeenCalled();
        expect(ctrl.state).toBe('idle');

        hostA.remove();
        hostTarget.remove();
    });

    it('separates flow media drag from moveExistingBlocks policy', () => {
        const imageHost = document.createElement('div');
        const paraHost = document.createElement('div');
        document.body.appendChild(imageHost);
        document.body.appendChild(paraHost);
        const flowImage = { id: 'img-flow', hostElement: imageHost, flavour: 'image' };
        const flowVideo = { id: 'vid-flow', hostElement: imageHost, flavour: 'video' };
        const flowEmbed = { id: 'emb-flow', hostElement: imageHost, flavour: 'embed' };
        const floatingImage = { id: 'img-abs', hostElement: imageHost, flavour: 'image' };
        const groupedImage = { id: 'img-grp', hostElement: imageHost, flavour: 'image' };
        const paragraph = makeBlock('para-1', paraHost);
        const byId: Record<string, any> = {
            'img-flow': flowImage,
            'vid-flow': flowVideo,
            'emb-flow': flowEmbed,
            'img-abs': floatingImage,
            'img-grp': groupedImage,
            'para-1': paragraph,
        };
        doc.getBlockById = (id: string) => byId[id] ?? null;
        doc.schemas.get = (flavour: string) => ['image', 'video', 'embed'].includes(flavour)
            ? { metadata: { flowMediaInteraction: true } }
            : { metadata: {} };
        doc.placement = {
            getState: (block: any) => ({ mode: block.id === 'img-abs' ? 'absolute' : 'relative' }),
            isInObjectGroup: (id: string) => id === 'img-grp',
        };
        const pointer = () => {
            const evt = makePointerEvent('pointerdown', { clientX: 10, clientY: 10 });
            Object.defineProperty(evt, 'target', { value: imageHost });
            return evt;
        };

        // Focus mode: moveExistingBlocks=false, flowMediaControls=true
        doc.interaction = { policy: { native: { moveExistingBlocks: false, flowMediaControls: true } } };
        for (const id of ['img-flow', 'vid-flow', 'emb-flow']) {
            ctrl.startDrag(pointer(), { kind: 'origin-block', blockId: id });
            expect(ctrl.state).toBe('armed');
            ctrl.cancel();
        }

        ctrl.startDrag(pointer(), { kind: 'origin-block', blockId: 'para-1' });
        expect(ctrl.state).toBe('idle');

        ctrl.startDrag(pointer(), { kind: 'origin-block', blockId: 'img-abs' });
        expect(ctrl.state).toBe('idle');

        ctrl.startDrag(pointer(), { kind: 'origin-block', blockId: 'img-grp' });
        expect(ctrl.state).toBe('idle');

        ctrl.startDrag(pointer(), { kind: 'origin-blocks', blockIds: ['img-flow', 'para-1'] });
        expect(ctrl.state).toBe('idle');

        // Explicit flowMediaControls=false with moveExistingBlocks=true
        doc.interaction = { policy: { native: { moveExistingBlocks: true, flowMediaControls: false } } };
        for (const id of ['img-flow', 'vid-flow', 'emb-flow']) {
            ctrl.startDrag(pointer(), { kind: 'origin-block', blockId: id });
            expect(ctrl.state).toBe('idle');
        }

        ctrl.startDrag(pointer(), { kind: 'origin-block', blockId: 'para-1' });
        expect(ctrl.state).toBe('armed');
        ctrl.cancel();

        imageHost.remove();
        paraHost.remove();
    });
});
