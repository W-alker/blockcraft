import type { Mock } from "vitest";
import { Subject, take } from 'rxjs';
import type { OverlayChannel } from '../../framework/angular/overlay.service';
import { FloatTextToolbarPlugin } from './rich-text-toolbar';

describe('floating toolbar keyboard formatting', () => {
    for (const attr of ['bold', 'italic', 'underline']) {
        it(`reads the current ${attr} state before the toolbar debounce completes`, () => {
            const plugin = new FloatTextToolbarPlugin({ enabled: false }) as any;
            const selection = {};
            const current = new Map<string, boolean>();
            plugin.doc = { selection: { value: selection }, isReadonly: false };
            plugin.activeCommonAttrs = { attrs: new Map([[attr, true]]) };
            plugin.utils = {
                getCurrentCommonAttrs: vi.fn().mockImplementation(() => ({ attrs: current })),
                formatText: vi.fn(),
            };
            const context = { preventDefault: vi.fn() };
            plugin.toggleFormatAttr(context, attr);
            expect(plugin.utils.getCurrentCommonAttrs).toHaveBeenCalledWith(selection);
            expect(plugin.utils.formatText).toHaveBeenCalledWith({ [`a:${attr}`]: true });
            current.set(attr, true);
            plugin.toggleFormatAttr(context, attr);
            expect(vi.mocked(plugin.utils.formatText).mock.lastCall).toEqual([{ [`a:${attr}`]: null }]);
        });
    }
});

describe('floating toolbar preference', () => {
    it('closes a live toolbar and does not touch selection or retain its destroyed component', () => {
        const plugin = new FloatTextToolbarPlugin() as any;
        const overlay = { dispose: vi.fn().mockName('dispose') };
        plugin.toolbarOvr = overlay;
        plugin._cpr = {};
        plugin.setEnabled(false);
        expect(overlay.dispose).toHaveBeenCalledTimes(1);
        expect(plugin._cpr).toBeUndefined();
        expect(plugin.toolbarOvr).toBeUndefined();
        // Must return before consulting doc or creating an overlay.
        expect(() => plugin.openToolbar()).not.toThrow();
    });
});


describe('floating toolbar readonly actions', () => {
    const withFakeClock = (fn: () => void) => () => {
        vi.useFakeTimers();
        vi.setSystemTime(new Date());
        try {
            fn();
        }
        finally {
            vi.useRealTimers();
        }
    };

    const flushMicrotasks = async (turns = 4) => {
        for (let i = 0; i < turns; i++)
            await Promise.resolve();
    };

    const stubAnimationFrame = () => {
        let nextId = 1;
        const callbacks = new Map<number, FrameRequestCallback>();
        vi.spyOn(window, 'requestAnimationFrame').mockImplementation((cb: FrameRequestCallback) => {
            const id = nextId++;
            callbacks.set(id, cb);
            return id;
        });
        vi.spyOn(window, 'cancelAnimationFrame').mockImplementation((id: number) => {
            callbacks.delete(id);
        });
        return {
            flush: (timestamp = 16) => {
                const pending = [...callbacks.entries()];
                callbacks.clear();
                for (const [, cb] of pending)
                    cb(timestamp);
            },
        };
    };

    function setup(options: any = {}) {
        const changes = new Subject<any>();
        const readonlyChanges = new Subject<boolean>();
        const lockChanges = new Subject<void>();
        const drags = new Subject<string>();
        const clicks = new Subject<any>();
        const policyChanges = new Subject<void>();
        const scaleChanges = new Subject<void>();
        const updatePosition = vi.fn().mockName('updatePosition');
        const policy = { enabled: true, openDelay: 200 };
        const block = { id: 'p', plainTextOnly: false };
        const selection: any = { isInSameBlock: true, start: { type: 'text', blockId: 'p', offset: 0 },
            end: { type: 'text', blockId: 'p', offset: 4 }, firstBlock: block, lastBlock: block };
        const componentRef = { setInput: vi.fn().mockName('setInput'), instance: { onExtraItemClick: clicks } };
        const overlayRef = { dispose: vi.fn().mockName('dispose'), overlayElement: document.createElement('div') };
        const activeChannels = new Map<OverlayChannel, Set<Subject<any>>>();
        const channelDismissed$ = new Subject<OverlayChannel>();
        const dismissChannel = vi.fn().mockName('dismissChannel').mockImplementation((channel: OverlayChannel) => {
            const entries = activeChannels.get(channel);
            if (entries?.size) {
                const active = [...entries];
                entries.clear();
                for (const close$ of active) close$.next(true);
            }
            channelDismissed$.next(channel);
        });
        const hasActiveChannel = vi.fn().mockName('hasActiveChannel').mockImplementation((channel: OverlayChannel) =>
            (activeChannels.get(channel)?.size ?? 0) > 0);
        const createConnectedOverlay = vi.fn().mockName('overlay').mockImplementation((params: { channel?: OverlayChannel }, close$: Subject<any>, onDestroy?: () => void) => {
            const channel = params?.channel;
            if (channel) {
                let entries = activeChannels.get(channel);
                if (!entries) {
                    entries = new Set();
                    activeChannels.set(channel, entries);
                }
                entries.add(close$);
            }
            close$.pipe(take(1)).subscribe(() => {
                if (channel) activeChannels.get(channel)?.delete(close$);
                onDestroy?.();
                overlayRef.dispose();
            });
            return { componentRef, overlayRef, updatePosition };
        });
        const doc: any = { isReadonly: true, scrollContainer: document.createElement('div'),
            viewScale: { change$: scaleChanges },
            interaction: { get: () => ({ ...policy }), policyChanges$: policyChanges },
            selection: { value: selection, changeObserve: () => changes, nextChangeObserve: () => changes },
            subscribeReadonlyChange: (cb: any) => readonlyChanges.subscribe(cb),
            readonlyManager: { isSelectionReadonly: () => false, stateChange$: lockChanges },
            dragController: { state$: drags }, onDestroy$: new Subject<void>(),
            getBlockById: () => block,
            overlayService: { createConnectedOverlay, channelDismissed$, hasActiveChannel, dismissChannel } };
        const handler = vi.fn().mockName('action').mockReturnValue(true);
        const plugin = new FloatTextToolbarPlugin({ onExtraItemClick: handler, ...options }) as any;
        plugin.doc = doc;
        plugin.init();
        vi.spyOn(plugin, '_calcPosition').mockReturnValue({ connectElement: document.createElement('div'), connectPositions: [] });
        vi.spyOn(plugin.utils, 'getCurrentCommonAttrs').mockReturnValue({ attrs: new Map(), colors: {}, props: {} });
        return { plugin, doc, selection, changes, readonlyChanges, lockChanges, drags, clicks, componentRef, overlayRef, handler, policy, policyChanges, scaleChanges, updatePosition, activeChannels, channelDismissed$ };
    }
    const comment = { name: 'comment', value: 'comment', label: '添加评论' };

    it('coalesces view scale updates and stops measuring after the overlay closes', () => {
        const raf = stubAnimationFrame();
        const t = setup({ readonlyExtraItems: [comment] });
        try {
            t.plugin.openToolbar();
            t.scaleChanges.next();
            t.scaleChanges.next();
            expect(t.updatePosition).not.toHaveBeenCalled();
            raf.flush();
            expect(t.updatePosition).toHaveBeenCalledTimes(1);
            t.scaleChanges.next();
            t.plugin.closeToolbar();
            raf.flush();
            t.scaleChanges.next();
            raf.flush();
            expect(t.updatePosition).toHaveBeenCalledTimes(1);
        }
        finally {
            t.plugin.destroy();
            raf.flush();
        }
    });

    it('waits for the configured delay after the latest selection change', withFakeClock(() => {
        const t = setup({ readonlyExtraItems: [comment] });
        t.policy.openDelay = 650;
        t.policyChanges.next();
        t.changes.next(t.selection);
        vi.advanceTimersByTime(400);
        t.changes.next(t.selection);
        vi.advanceTimersByTime(649);
        expect(t.doc.overlayService.createConnectedOverlay).not.toHaveBeenCalled();
        vi.advanceTimersByTime(1);
        expect(t.doc.overlayService.createConnectedOverlay).toHaveBeenCalledTimes(1);
        t.plugin.destroy();
    }));

    for (const setting of ['enabled', 'openDelay', 'hostEnabled']) {
        it(`cancels pending work when ${setting} changes and waits for a new selection`, withFakeClock(() => {
            const t = setup({ readonlyExtraItems: [comment] });
            t.changes.next(t.selection);
            vi.advanceTimersByTime(100);
            if (setting === 'hostEnabled') {
                t.plugin.setEnabled(false);
                t.plugin.setEnabled(true);
            }
            else {
                if (setting === 'enabled')
                    t.policy.enabled = false;
                else
                    t.policy.openDelay = 650;
                t.policyChanges.next();
                t.policy.enabled = true;
                t.policyChanges.next();
            }
            vi.advanceTimersByTime(1000);
            expect(t.doc.overlayService.createConnectedOverlay).not.toHaveBeenCalled();
            t.changes.next(t.selection);
            vi.advanceTimersByTime(t.policy.openDelay);
            expect(t.doc.overlayService.createConnectedOverlay).toHaveBeenCalledTimes(1);
            t.plugin.destroy();
        }));
    }

    it('preserves pending work for unrelated policy changes and keeps explicit opening immediate', withFakeClock(() => {
        const t = setup({ readonlyExtraItems: [comment] });
        t.changes.next(t.selection);
        vi.advanceTimersByTime(100);
        t.policyChanges.next();
        vi.advanceTimersByTime(100);
        expect(t.doc.overlayService.createConnectedOverlay).toHaveBeenCalledTimes(1);
        t.policy.openDelay = 2000;
        t.policyChanges.next();
        expect(t.overlayRef.dispose).toHaveBeenCalled();
        t.plugin.openToolbar();
        expect(t.doc.overlayService.createConnectedOverlay).toHaveBeenCalledTimes(2);
        t.plugin.destroy();
    }));

    for (const readonlyDisplayPolicy of [undefined, 'follow-editing']) {
        it(`preserves legacy readonly gating for ${readonlyDisplayPolicy ?? 'default'} policy`, withFakeClock(() => {
            const t = setup({ readonlyExtraItems: [comment], readonlyDisplayPolicy, enabled: false });
            t.plugin.openToolbar();
            t.changes.next(t.selection);
            vi.advanceTimersByTime(300);
            expect(t.doc.overlayService.createConnectedOverlay).not.toHaveBeenCalled();
            t.plugin.setEnabled(true);
            t.policy.enabled = false;
            t.policyChanges.next();
            t.plugin.openToolbar();
            t.changes.next(t.selection);
            vi.advanceTimersByTime(300);
            expect(t.doc.overlayService.createConnectedOverlay).not.toHaveBeenCalled();
            t.plugin.destroy();
        }));
    }

    it('independent readonly actions bypass both editing gates without reading formatting state', withFakeClock(() => {
        const t = setup({ readonlyExtraItems: [comment], readonlyDisplayPolicy: 'independent', enabled: false });
        t.policy.enabled = false;
        t.policyChanges.next();
        t.changes.next(t.selection);
        vi.advanceTimersByTime(199);
        expect(t.doc.overlayService.createConnectedOverlay).not.toHaveBeenCalled();
        vi.advanceTimersByTime(1);
        expect(t.componentRef.setInput).toHaveBeenCalledWith('readonly', true);
        expect(t.componentRef.setInput).toHaveBeenCalledWith('extraItems', [comment]);
        expect(t.plugin.utils.getCurrentCommonAttrs).not.toHaveBeenCalled();
        t.clicks.next(comment);
        expect(t.handler).toHaveBeenCalledTimes(1);
        expect(t.handler).toHaveBeenCalledWith(comment, t.doc);
        t.plugin.destroy();
    }));

    it('defers lock-range inspection until the latest selection settles', withFakeClock(() => {
        const t = setup({ readonlyExtraItems: [comment], readonlyDisplayPolicy: 'independent', enabled: false });
        t.doc.isReadonly = false;
        const locks = vi.spyOn(t.doc.readonlyManager, 'isSelectionReadonly').mockReturnValue(false);
        for (let count = 0; count < 10; count++) {
            t.changes.next(t.selection);
            vi.advanceTimersByTime(10);
        }
        expect(locks).not.toHaveBeenCalled();
        vi.advanceTimersByTime(200);
        expect(locks).toHaveBeenCalledTimes(1);
        expect(t.doc.overlayService.createConnectedOverlay).not.toHaveBeenCalled();
        t.plugin.destroy();
    }));

    it('editing gate changes leave pending and open independent readonly actions intact', withFakeClock(() => {
        const t = setup({ readonlyExtraItems: [comment], readonlyDisplayPolicy: 'independent' });
        t.changes.next(t.selection);
        vi.advanceTimersByTime(100);
        t.plugin.setEnabled(false);
        t.policy.enabled = false;
        t.policyChanges.next();
        vi.advanceTimersByTime(100);
        expect(t.doc.overlayService.createConnectedOverlay).toHaveBeenCalledTimes(1);
        t.plugin.setEnabled(true);
        t.plugin.setEnabled(false);
        t.policy.enabled = true;
        t.policyChanges.next();
        t.policy.enabled = false;
        t.policyChanges.next();
        expect(t.overlayRef.dispose).not.toHaveBeenCalled();
        t.clicks.next(comment);
        expect(t.handler).toHaveBeenCalledTimes(1);
        expect(t.handler).toHaveBeenCalledWith(comment, t.doc);
        t.plugin.destroy();
    }));

    for (const gate of ['host', 'policy']) {
        it(`independent policy still respects the ${gate} gate after switching to editable selection`, withFakeClock(() => {
            const t = setup({ readonlyExtraItems: [comment], readonlyDisplayPolicy: 'independent' });
            if (gate === 'host')
                t.plugin.setEnabled(false);
            else {
                t.policy.enabled = false;
                t.policyChanges.next();
            }
            t.changes.next(t.selection);
            vi.advanceTimersByTime(100);
            t.doc.isReadonly = false;
            t.readonlyChanges.next(false);
            vi.advanceTimersByTime(200);
            t.plugin.openToolbar();
            expect(t.doc.overlayService.createConnectedOverlay).not.toHaveBeenCalled();
            t.plugin.setEnabled(true);
            t.policy.enabled = true;
            t.policyChanges.next();
            t.plugin.openToolbar();
            expect(t.componentRef.setInput).toHaveBeenCalledWith('readonly', false);
            t.plugin.destroy();
        }));
    }

    it('independent actions still enforce visibility, selection liveness, lock permissions and disposal', () => {
        let allowed = false;
        const t = setup({ readonlyExtraItems: [{ ...comment, visible: () => allowed }],
            readonlyDisplayPolicy: 'independent', enabled: false });
        t.doc.isReadonly = false;
        t.doc.readonlyManager.isSelectionReadonly = () => true;
        t.plugin.openToolbar();
        expect(t.doc.overlayService.createConnectedOverlay).not.toHaveBeenCalled();
        allowed = true;
        t.selection.collapsed = true;
        t.plugin.openToolbar();
        expect(t.doc.overlayService.createConnectedOverlay).not.toHaveBeenCalled();
        t.selection.collapsed = false;
        t.doc.getBlockById = () => null;
        t.plugin.openToolbar();
        expect(t.doc.overlayService.createConnectedOverlay).not.toHaveBeenCalled();
        t.doc.getBlockById = () => t.selection.firstBlock;
        t.plugin.openToolbar();
        vi.spyOn(t.plugin.utils, 'formatText').mockReturnValue(undefined);
        t.plugin.toggleFormatAttr({ preventDefault: () => { } }, 'bold');
        expect(t.plugin.utils.formatText).not.toHaveBeenCalled();
        allowed = false;
        t.clicks.next(comment);
        expect(t.handler).not.toHaveBeenCalled();
        expect(t.overlayRef.dispose).toHaveBeenCalled();
        t.plugin.destroy();
        t.changes.next(t.selection);
        expect(t.doc.overlayService.createConnectedOverlay).toHaveBeenCalledTimes(1);
    });

    it('keeps readonly closed without explicit actions, even with editable extras', () => {
        const t = setup({ extraItems: [comment] });
        t.plugin.openToolbar();
        expect(t.doc.overlayService.createConnectedOverlay).not.toHaveBeenCalled();
        t.plugin.destroy();
    });

    it('renders only explicit readonly actions and never reads formatting state', () => {
        const t = setup({ extraItems: [{ name: 'task', value: 'task' }], readonlyExtraItems: [comment] });
        t.plugin.openToolbar();
        expect(vi.mocked(t.doc.overlayService.createConnectedOverlay).mock.lastCall![0].allowReadonly).toBe(true);
        expect(t.componentRef.setInput).toHaveBeenCalledWith('readonly', true);
        expect(t.componentRef.setInput).toHaveBeenCalledWith('extraItems', [comment]);
        expect(t.plugin.utils.getCurrentCommonAttrs).not.toHaveBeenCalled();
        t.clicks.next(comment);
        expect(t.handler).toHaveBeenCalledTimes(1);
        expect(t.handler).toHaveBeenCalledWith(comment, t.doc);
        expect(t.overlayRef.dispose).toHaveBeenCalled();
        t.plugin.destroy();
    });

    it('rechecks permission at display and click', () => {
        let allowed = false;
        const t = setup({ readonlyExtraItems: [{ ...comment, visible: () => allowed }] });
        t.plugin.openToolbar();
        expect(t.doc.overlayService.createConnectedOverlay).not.toHaveBeenCalled();
        allowed = true;
        t.plugin.openToolbar();
        allowed = false;
        t.clicks.next(comment);
        expect(t.handler).not.toHaveBeenCalled();
        expect(t.overlayRef.dispose).toHaveBeenCalled();
        t.plugin.destroy();
    });

    it('does not dispatch stale or hidden actions', () => {
        const t = setup({ readonlyExtraItems: [comment] });
        t.plugin.openToolbar();
        t.selection.collapsed = true;
        t.clicks.next(comment);
        expect(t.handler).not.toHaveBeenCalled();
        t.plugin.destroy();
    });

    it('retains editable extras and format controls', () => {
        const t = setup({ extraItems: [{ name: 'task', value: 'task' }], readonlyExtraItems: [comment] });
        t.doc.isReadonly = false;
        t.plugin.openToolbar();
        expect(t.componentRef.setInput).toHaveBeenCalledWith('readonly', false);
        expect(t.componentRef.setInput).toHaveBeenCalledWith('extraItems', [{ name: 'task', value: 'task' }]);
        expect(t.plugin.utils.getCurrentCommonAttrs).toHaveBeenCalledWith(t.selection);
        t.plugin.destroy();
    });

    it('allows actions on a locked selection but still blocks formatting shortcuts', () => {
        const t = setup({ readonlyExtraItems: [comment] });
        t.doc.isReadonly = false;
        t.doc.readonlyManager.isSelectionReadonly = () => true;
        vi.spyOn(t.plugin.utils, 'formatText').mockReturnValue(undefined);
        t.plugin.openToolbar();
        t.plugin.toggleFormatAttr({ preventDefault: () => { } }, 'bold');
        expect(t.componentRef.setInput).toHaveBeenCalledWith('readonly', true);
        expect(t.plugin.utils.formatText).not.toHaveBeenCalled();
        t.plugin.destroy();
    });

    for (const flag of ['collapsed', 'isEmpty', 'isAllSelected'])
        it(`rejects ${flag} selection`, () => {
            const t = setup({ readonlyExtraItems: [comment] });
            t.selection[flag] = true;
            t.plugin.openToolbar();
            expect(t.doc.overlayService.createConnectedOverlay).not.toHaveBeenCalled();
            t.plugin.destroy();
        });

    for (const close of ['escape', 'outside', 'blur', 'selection', 'readonly', 'drag', 'disabled', 'destroy']) {
        it(`closes readonly actions on ${close} and releases click listeners`, () => {
            const t = setup({ readonlyExtraItems: [comment] });
            t.plugin.openToolbar();
            if (close === 'escape')
                document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
            if (close === 'outside')
                document.dispatchEvent(new PointerEvent('pointerdown'));
            if (close === 'blur')
                window.dispatchEvent(new Event('blur'));
            if (close === 'selection')
                t.changes.next(null);
            if (close === 'readonly')
                t.readonlyChanges.next(false);
            if (close === 'drag')
                t.drags.next('dragging');
            if (close === 'disabled')
                t.plugin.setEnabled(false);
            if (close === 'destroy')
                t.plugin.destroy();
            expect(t.overlayRef.dispose).toHaveBeenCalled();
            t.clicks.next(comment);
            expect(t.handler).not.toHaveBeenCalled();
            t.plugin.destroy();
        });
    }

    it('cancels debounced selection work on destroy', withFakeClock(() => {
        const t = setup({ readonlyExtraItems: [comment] });
        t.changes.next(t.selection);
        t.plugin.destroy();
        vi.advanceTimersByTime(400);
        expect(t.doc.overlayService.createConnectedOverlay).not.toHaveBeenCalled();
    }));

    it('refreshes in place on same-host selection updates and rebinds without openDelay across block replacement or undo', async () => {
        const t = setup({ extraItems: [comment] });
        t.doc.isReadonly = false;
        const hostA = document.createElement('div');
        const hostB = document.createElement('div');
        let currentHost = hostA;
        (t.plugin._calcPosition as Mock).mockImplementation(() => ({
            connectElement: currentHost,
            connectPositions: [],
        }));

        t.plugin.openToolbar();
        expect(t.doc.overlayService.createConnectedOverlay).toHaveBeenCalledTimes(1);
        expect(t.overlayRef.dispose).not.toHaveBeenCalled();

        // Same editing host: updates inputs and position in place without recreating the overlay.
        t.changes.next({ ...t.selection });
        expect(t.overlayRef.dispose).not.toHaveBeenCalled();
        expect(t.doc.overlayService.createConnectedOverlay).toHaveBeenCalledTimes(1);
        expect(t.updatePosition).toHaveBeenCalledTimes(1);

        // Block conversion replaces hostA with hostB: rebinds synchronously without waiting for openDelay.
        currentHost = hostB;
        const todoBlock = { id: 'todo-1', plainTextOnly: false };
        t.doc.getBlockById = () => todoBlock;
        const todoSelection = {
            ...t.selection,
            start: { type: 'text', blockId: 'todo-1', offset: 0 },
            end: { type: 'text', blockId: 'todo-1', offset: 4 },
            firstBlock: todoBlock,
            lastBlock: todoBlock,
        };
        t.doc.selection.value = todoSelection;
        t.changes.next(todoSelection);
        expect(t.overlayRef.dispose).toHaveBeenCalledTimes(1);
        expect(t.doc.overlayService.createConnectedOverlay).toHaveBeenCalledTimes(2);

        // Undo emits transient null while undoRedoing$.value === true, then restores selection in the same turn.
        t.doc.crud = { undoManager: { undoRedoing$: { value: true } } };
        t.changes.next(null);
        expect(t.overlayRef.dispose).toHaveBeenCalledTimes(1);
        currentHost = hostA;
        t.doc.selection.value = t.selection;
        t.doc.getBlockById = () => t.selection.firstBlock;
        t.changes.next(t.selection);
        t.doc.crud.undoManager.undoRedoing$.value = false;
        await flushMicrotasks();
        expect(t.doc.overlayService.createConnectedOverlay).toHaveBeenCalledTimes(3);
        t.plugin.destroy();
    });

    it('refreshes active color and background attributes in place when selected block content changes', () => {
        const contentChange$ = new Subject<any>();
        const t = setup();
        t.doc.isReadonly = false;
        t.doc.model = { contentChange$ };
        const current = {
            attrs: new Map<string, any>(),
            colors: { color: null as string | null, backColor: null as string | null },
            props: {},
            flavour: 'paragraph',
        };
        (t.plugin.utils.getCurrentCommonAttrs as Mock).mockImplementation(() => ({
            attrs: new Map(current.attrs),
            colors: { ...current.colors },
            props: { ...current.props },
            flavour: current.flavour,
        }));

        t.plugin.openToolbar();
        t.componentRef.setInput.mockClear();

        // Unrelated block changes do not refresh the open toolbar.
        contentChange$.next({ blockIds: ['other'], kinds: ['text'] });
        expect(t.componentRef.setInput).not.toHaveBeenCalled();

        // Formatting the selected block refreshes colors & bg attrs without recreating the overlay.
        current.colors = { color: '#E03E3E', backColor: '#FBE4E4' };
        current.attrs.set('bg', 'r1');
        contentChange$.next({ blockIds: ['p'], kinds: ['text'] });
        expect(t.overlayRef.dispose).not.toHaveBeenCalled();
        expect(t.doc.overlayService.createConnectedOverlay).toHaveBeenCalledTimes(1);
        expect(t.componentRef.setInput).toHaveBeenCalledWith('activeColors', { color: '#E03E3E', backColor: '#FBE4E4' });
        const attrsCall = vi.mocked(t.componentRef.setInput).mock.calls.find(args => args[0] === 'activeAttrs');
        expect(attrsCall?.[1]?.get('bg')).toBe('r1');

        // Closing the toolbar unsubscribes from contentChange$.
        t.plugin.closeToolbar();
        t.componentRef.setInput.mockClear();
        contentChange$.next({ blockIds: ['p'], kinds: ['text'] });
        expect(t.componentRef.setInput).not.toHaveBeenCalled();
        t.plugin.destroy();
    });

    it('registers under float-toolbar channel, closes and cancels pending open when dismissed via overlayService', withFakeClock(() => {
        const t = setup();
        t.doc.isReadonly = false;
        try {
            t.plugin.openToolbar();
            expect(t.doc.overlayService.createConnectedOverlay).toHaveBeenCalledTimes(1);
            expect(vi.mocked(t.doc.overlayService.createConnectedOverlay).mock.lastCall![0].channel).toBe('float-toolbar');

            // External dismissal via DocOverlayService closes the overlay and clears plugin references.
            t.doc.overlayService.dismissChannel('float-toolbar');
            expect(t.overlayRef.dispose).toHaveBeenCalledTimes(1);
            expect(t.plugin.toolbarOvr).toBeUndefined();
            expect(t.plugin._cpr).toBeUndefined();

            // Unrelated channel dismissal must not cancel a pending open.
            t.changes.next(t.selection);
            vi.advanceTimersByTime(100);
            t.doc.overlayService.dismissChannel('context-menu');
            vi.advanceTimersByTime(100);
            expect(t.doc.overlayService.createConnectedOverlay).toHaveBeenCalledTimes(2);

            // Dismissing float-toolbar cancels a pending delayed open as well.
            t.doc.overlayService.dismissChannel('float-toolbar');
            expect(t.overlayRef.dispose).toHaveBeenCalledTimes(2);
            t.changes.next(t.selection);
            vi.advanceTimersByTime(100);
            t.doc.overlayService.dismissChannel('float-toolbar');
            vi.advanceTimersByTime(500);
            expect(t.doc.overlayService.createConnectedOverlay).toHaveBeenCalledTimes(2);
        }
        finally {
            t.plugin.destroy();
        }
    }));

    it('suppresses opening and closes open toolbar while context-menu channel is active, then recovers after dismissal', withFakeClock(() => {
        const t = setup();
        t.doc.isReadonly = false;
        const menuClose$ = new Subject<void>();
        t.activeChannels.set('context-menu', new Set([menuClose$]));
        try {
            t.plugin.openToolbar();
            expect(t.doc.overlayService.createConnectedOverlay).not.toHaveBeenCalled();

            t.changes.next(t.selection);
            vi.advanceTimersByTime(500);
            expect(t.doc.overlayService.createConnectedOverlay).not.toHaveBeenCalled();

            t.activeChannels.delete('context-menu');
            t.changes.next(t.selection);
            vi.advanceTimersByTime(t.policy.openDelay);
            expect(t.doc.overlayService.createConnectedOverlay).toHaveBeenCalledTimes(1);

            t.activeChannels.set('context-menu', new Set([menuClose$]));
            t.changes.next({ ...t.selection });
            expect(t.overlayRef.dispose).toHaveBeenCalledTimes(1);
        }
        finally {
            t.activeChannels.delete('context-menu');
            menuClose$.complete();
            t.plugin.destroy();
        }
    }));
});
