import type { Mock } from "vitest";
import { BehaviorSubject } from 'rxjs';
import * as Y from 'yjs';
import { BlockPlacementInteractionController } from './interaction.controller';
import { BlockPlacementRuntime } from './runtime';

function createAnimationFrameQueue() {
    let nextFrameId = 1;
    const frames = new Map<number, FrameRequestCallback>();
    vi.spyOn(window, 'requestAnimationFrame').mockImplementation((callback: FrameRequestCallback) => {
        const id = nextFrameId++;
        frames.set(id, callback);
        return id;
    });
    vi.spyOn(window, 'cancelAnimationFrame').mockImplementation((id: number) => {
        frames.delete(id);
    });
    return {
        flush(count = 1) {
            for (let step = 0; step < count; step++) {
                const queued = [...frames.entries()];
                frames.clear();
                queued.forEach(([, callback]) => callback(16 * (step + 1)));
            }
        },
    };
}

describe('Placement multi-object drag', () => {
    function setup() {
        const plane = document.createElement('div');
        document.body.append(plane);
        Object.defineProperty(plane, 'clientWidth', { value: 400 });
        plane.getBoundingClientRect = () => ({ width: 800, left: 0, top: 0 }) as DOMRect;
        const blocks = ['a', 'b'].map((id, index) => {
            const hostElement = document.createElement('div');
            plane.append(hostElement);
            return {
                id, flavour: 'shape', parentId: 'layout', hostElement,
                props: { position: `${index * 100} ${index * 50}` },
                changeDetectorRef: { detectChanges: vi.fn().mockName('detectChanges') },
            };
        });
        const json = {
            anchor: { type: 'boundary', blockId: 'layout', index: 0 },
            head: { type: 'boundary', blockId: 'layout', index: 2 },
            commonParent: 'layout',
        };
        const selection = { ...json, getBoundarySelectedChildIds: () => ['a', 'b'], toJSON: () => json };
        const locked = new Set<string>();
        const removed = new Set<string>();
        const releaseLease = vi.fn().mockName('releaseLease');
        const commitOne = vi.fn().mockName('commitOne');
        const commitBatch = vi.fn().mockName('commitBatch').mockImplementation((updates: any[]) => {
            updates.forEach(({ block, position }) => block.props.position = `${position.x} ${position.y}`);
            return true;
        });
        const bindings: {
            binding: any;
            handler: BlockCraft.EventHandler;
            options: any;
            dispose: Mock;
        }[] = [];
        const doc: any = {
            event: { bindHotkey: (binding: any, handler: BlockCraft.EventHandler, options: any) => {
                    const dispose = vi.fn().mockName('dispose');
                    bindings.push({ binding, handler, options, dispose });
                    return dispose;
                } },
            rootId: 'root', isReadonly: false, yDoc: new Y.Doc(),
            getBlockById: (id: string) => removed.has(id) ? null : blocks.find(block => block.id === id),
            model: {
                getParentId: (id: string) => blocks.find(block => block.id === id)?.parentId,
                getFlavour: (id: string) => id === 'layout' ? 'placement-layout' : 'shape',
            },
            schemas: { get: () => ({ metadata: { placement: { modes: ['absolute'] } } }) },
            readonlyManager: {
                isReadonly: (block: string | {
                    id: string;
                }) => locked.has(typeof block === 'string' ? block : block.id),
                containsReadonly: () => false,
            },
            readonlySwitch$: new BehaviorSubject(false),
            dragController: { state: 'idle' },
            selection: {
                value: selection, blur: vi.fn().mockName('blur'), replay: vi.fn().mockName('replay'),
                setSuppressRecalculate: vi.fn().mockName('setSuppressRecalculate'),
            },
            virtualization: { acquireBlockViewLease: vi.fn().mockName('lease').mockReturnValue(releaseLease) },
            crud: { undoManager: { stopCapturing: vi.fn().mockName('stopCapturing'),
                    captureUndoItem: vi.fn().mockName('captureUndoItem').mockImplementation((fn: () => boolean) => ({ result: fn(), token: {} })) } },
        };
        const controller = new BlockPlacementInteractionController(doc, new BlockPlacementRuntime(doc), commitOne, commitBatch);
        return { plane, blocks, selection, json, locked, removed, doc, releaseLease, commitOne, commitBatch, controller, bindings };
    }

    function pointer(type: string, x = 20, y = 20) {
        return new PointerEvent(type, { pointerId: 1, pointerType: 'mouse', button: 0,
            clientX: x, clientY: y, bubbles: true, cancelable: true });
    }

    for (const [key, dx, dy] of [['ArrowLeft', -1, 0], ['ArrowRight', 1, 0], ['ArrowUp', 0, -1], ['ArrowDown', 0, 1]] as const) {
        it(`${key} nudges the selection by one layout pixel without reading geometry`, () => {
            const h = setup();
            try {
                const rect = vi.spyOn(h.plane, 'getBoundingClientRect');
                const nudge = h.bindings.find(item => Array.isArray(item.binding.key))!;
                const context: any = { get: () => ({ selection: h.selection, raw: { key } }), preventDefault: vi.fn() };
                expect(nudge.handler(context)).toBe(true);
                expect(h.commitBatch).toHaveBeenCalledTimes(1);
                expect(h.commitBatch).toHaveBeenCalledWith(h.blocks.map((block, i) => ({ block, position: { x: i * 100 + dx, y: i * 50 + dy } })));
                expect(rect).not.toHaveBeenCalled();
                expect(h.doc.selection.blur).not.toHaveBeenCalled();
                expect(context.preventDefault).toHaveBeenCalled();
                expect(h.releaseLease).not.toHaveBeenCalled();
                window.dispatchEvent(new KeyboardEvent('keyup', { key }));
                expect(h.releaseLease).toHaveBeenCalledTimes(1);
                expect(h.doc.crud.undoManager.captureUndoItem).toHaveBeenCalledTimes(1);
                const registrations = h.bindings.filter(item => Array.isArray(item.binding.key));
                expect(registrations.map(item => item.options.flavour)).toEqual(['placement-layout', 'object-group']);
                expect(nudge.binding).toEqual(expect.objectContaining({ shiftKey: false, altKey: false, ctrlKey: false, metaKey: false }));
            }
            finally {
                h.controller.destroy();
                h.plane.remove();
            }
            h.bindings.forEach(item => expect(item.dispose).toHaveBeenCalledTimes(1));
        });
    }

    for (const reason of ['locked', 'removed', 'dragging', 'readonly', 'text']) {
        it(`does not partially nudge when ${reason}`, () => {
            const h = setup();
            try {
                if (reason === 'locked')
                    h.locked.add('b');
                if (reason === 'removed')
                    h.removed.add('b');
                if (reason === 'dragging')
                    h.doc.dragController.state = 'dragging';
                if (reason === 'readonly')
                    h.doc.isReadonly = true;
                const selection = reason === 'text' ? { ...h.selection, anchor: { type: 'text' }, head: { type: 'text' } } : h.selection;
                const context: any = { get: () => ({ selection, raw: { key: 'ArrowRight' } }), preventDefault: vi.fn() };
                const nudge = h.bindings.find(item => Array.isArray(item.binding.key))!;
                expect(nudge.handler(context)).toBe(reason === 'text' ? undefined : true);
                expect(h.commitBatch).not.toHaveBeenCalled();
                if (reason === 'text')
                    expect(context.preventDefault).not.toHaveBeenCalled();
            }
            finally {
                h.controller.destroy();
                h.plane.remove();
            }
        });
    }

    it('keeps leading feedback and batches repeat deltas without losing the keyup tail', () => {
        const frames = createAnimationFrameQueue();
        const h = setup();
        try {
            const nudge = h.bindings.find(item => Array.isArray(item.binding.key))!;
            const press = (key = 'ArrowRight') => nudge.handler({
                get: () => ({ selection: h.selection, raw: { key } }), preventDefault: () => { },
            } as any);
            press();
            press();
            press();
            expect(h.blocks[0].props.position).toBe('1 0');
            expect(h.commitBatch).toHaveBeenCalledTimes(1);
            frames.flush();
            expect(h.blocks[0].props.position).toBe('3 0');
            expect(h.commitBatch).toHaveBeenCalledTimes(2);
            press();
            window.dispatchEvent(new KeyboardEvent('keyup', { key: 'ArrowRight' }));
            expect(h.blocks[0].props.position).toBe('4 0');
            expect(h.releaseLease).toHaveBeenCalledTimes(1);
            frames.flush(2);
            expect(h.commitBatch).toHaveBeenCalledTimes(3);
        }
        finally {
            h.controller.destroy();
            h.plane.remove();
        }
    });

    for (const boundary of ['blur', 'pointerdown', 'focusout', 'other-key']) {
        it(`flushes the queued tail before ${boundary}`, () => {
            const frames = createAnimationFrameQueue();
            const h = setup();
            try {
                const nudge = h.bindings.find(item => Array.isArray(item.binding.key))!;
                const context: any = { get: () => ({ selection: h.selection, raw: { key: 'ArrowRight' } }), preventDefault: () => { } };
                nudge.handler(context);
                nudge.handler(context);
                window.dispatchEvent(boundary === 'other-key'
                    ? new KeyboardEvent('keydown', { key: 'Escape' }) : new Event(boundary));
                expect(h.blocks[0].props.position).toBe('2 0');
                expect(h.releaseLease).toHaveBeenCalledTimes(1);
                frames.flush(2);
                expect(h.commitBatch).toHaveBeenCalledTimes(2);
            }
            finally {
                h.controller.destroy();
                h.plane.remove();
            }
        });
    }

    for (const reason of ['removed', 'locked', 'reparented', 'selection', 'external', 'destroy']) {
        it(`cancels queued nudge safely on ${reason}`, () => {
            const frames = createAnimationFrameQueue();
            const h = setup();
            try {
                const nudge = h.bindings.find(item => Array.isArray(item.binding.key))!;
                const context: any = { get: () => ({ selection: h.selection, raw: { key: 'ArrowRight' } }), preventDefault: () => { } };
                nudge.handler(context);
                nudge.handler(context);
                if (reason === 'removed')
                    h.removed.add('b');
                if (reason === 'locked')
                    h.locked.add('b');
                if (reason === 'reparented')
                    h.blocks[1].parentId = 'elsewhere';
                if (reason === 'selection')
                    h.doc.selection.value = null;
                if (reason === 'external')
                    h.doc.yDoc.getMap('external').set('value', 1);
                if (reason === 'destroy')
                    h.controller.destroy();
                frames.flush(2);
                expect(h.commitBatch).toHaveBeenCalledTimes(1);
                expect(h.releaseLease).toHaveBeenCalledTimes(1);
                expect(h.doc.crud.undoManager.captureUndoItem).toHaveBeenCalledTimes(1);
            }
            finally {
                h.controller.destroy();
                h.plane.remove();
            }
        });
    }

    it('previews every target once per frame and commits the measured-scale delta as one batch', () => {
        const frames = createAnimationFrameQueue();
        const h = setup();
        try {
            expect(h.controller.startDrag(pointer('pointerdown'), h.blocks[1] as any)).toBe(true);
            window.dispatchEvent(pointer('pointermove', 100, 60));
            window.dispatchEvent(pointer('pointermove', 120, 80));
            expect(h.blocks[0].hostElement.style.transform).toBe('');
            frames.flush();
            h.blocks.forEach(block => expect(block.hostElement.style.transform).toContain('translate3d(50px, 30px'));
            expect(h.commitBatch).not.toHaveBeenCalled();
            expect(h.doc.selection.blur).not.toHaveBeenCalled();
            h.blocks.forEach(block => expect(block.hostElement.classList.contains('bc-drag-source')).toBe(true));
            window.dispatchEvent(pointer('pointerup', 120, 80));
            expect(h.commitBatch).toHaveBeenCalledTimes(1);
            expect(h.commitBatch).toHaveBeenCalledWith([
                { block: h.blocks[0], position: { x: 50, y: 30 } },
                { block: h.blocks[1], position: { x: 150, y: 80 } },
            ]);
            expect(h.commitOne).not.toHaveBeenCalled();
            expect(h.doc.virtualization.acquireBlockViewLease).toHaveBeenCalledTimes(1);
            expect(h.doc.virtualization.acquireBlockViewLease).toHaveBeenCalledWith(['a', 'b']);
            expect(h.doc.selection.replay).toHaveBeenCalledTimes(1);
            expect(h.doc.selection.replay).toHaveBeenCalledWith(h.json);
            expect(h.releaseLease).toHaveBeenCalledTimes(1);
            expect(h.doc.crud.undoManager.stopCapturing).toHaveBeenCalledTimes(2);
            h.blocks.forEach(block => expect(block.hostElement.style.transform).toBe(''));
            h.blocks.forEach(block => expect(block.hostElement.classList.contains('bc-drag-source')).toBe(false));
        }
        finally {
            h.controller.destroy();
            h.plane.remove();
        }
    });

    for (const reason of ['removed', 'locked', 'reparented', 'position', 'Escape', 'pointercancel', 'blur', 'readonly', 'destroy']) {
        it(`cancels all previews without a partial commit when ${reason}`, () => {
            const frames = createAnimationFrameQueue();
            const h = setup();
            try {
                h.controller.startDrag(pointer('pointerdown'), h.blocks[0] as any);
                window.dispatchEvent(pointer('pointermove', 120, 80));
                frames.flush();
                h.blocks.forEach(block => expect(block.hostElement.classList.contains('bc-drag-source')).toBe(true));
                if (reason === 'removed')
                    h.removed.add('b');
                if (reason === 'locked')
                    h.locked.add('b');
                if (reason === 'reparented')
                    h.blocks[1].parentId = 'elsewhere';
                if (reason === 'position')
                    h.blocks[1].props.position = '210 70';
                if (reason === 'Escape') {
                    const escape = new KeyboardEvent('keydown', { key: 'Escape', cancelable: true });
                    window.dispatchEvent(escape);
                    expect(escape.defaultPrevented).toBe(true);
                }
                if (reason === 'pointercancel')
                    window.dispatchEvent(pointer('pointercancel'));
                if (reason === 'blur')
                    window.dispatchEvent(new Event('blur'));
                if (reason === 'readonly')
                    h.doc.readonlySwitch$.next(true);
                if (reason === 'destroy')
                    h.controller.destroy();
                window.dispatchEvent(pointer('pointerup', 120, 80));
                expect(h.commitBatch).not.toHaveBeenCalled();
                h.blocks.forEach(block => expect(block.hostElement.style.transform).toBe(''));
                h.blocks.forEach(block => expect(block.hostElement.classList.contains('bc-drag-source')).toBe(false));
                expect(h.releaseLease).toHaveBeenCalledTimes(1);
                expect(h.doc.selection.setSuppressRecalculate).toHaveBeenCalledWith(false);
            }
            finally {
                h.controller.destroy();
                h.plane.remove();
            }
        });
    }

    it('flushes ComponentRef host view bindings before clearing transform preview on pointerup', () => {
        const frames = createAnimationFrameQueue();
        const h = setup();
        const events: string[] = [];
        const hostCdrs = new Map(h.blocks.map(block => [
            block.id,
            {
                changeDetectorRef: {
                    detectChanges: vi.fn().mockName(`hostDetectChanges:${block.id}`).mockImplementation(() => {
                        events.push(`host:${block.id}:transform=${Boolean(block.hostElement.style.transform)}`);
                    }),
                },
            },
        ]));
        h.doc.vm = { get: (id: string) => hostCdrs.get(id) };
        try {
            expect(h.controller.startDrag(pointer('pointerdown'), h.blocks[0] as any)).toBe(true);
            window.dispatchEvent(pointer('pointermove', 120, 80));
            frames.flush();
            window.dispatchEvent(pointer('pointerup', 120, 80));

            expect(events).toEqual(['host:a:transform=true', 'host:b:transform=true']);
            h.blocks.forEach(block => {
                expect(block.changeDetectorRef.detectChanges).not.toHaveBeenCalled();
                expect(block.hostElement.style.transform).toBe('');
            });
        }
        finally {
            h.controller.destroy();
            h.plane.remove();
        }
    });
});
