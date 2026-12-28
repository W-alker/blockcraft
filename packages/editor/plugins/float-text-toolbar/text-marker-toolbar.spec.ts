import type { Mock } from "vitest";
import { TestBed } from '@angular/core/testing';
import { By } from '@angular/platform-browser';
import { Subject, Subscription, filter, take, takeUntil } from 'rxjs';
import { BcOverlayTriggerDirective, BUILTIN_BG_COLOR_LIST, BUILTIN_COLOR_LIST } from '../../components';
import { TextMarkerPlugin } from './text-marker-toolbar';
import { TextMarkerComponent } from './widgets/marker.component';

type EventRegistration = {
    name: string;
    flavour?: string;
    handler: (...args: any[]) => unknown;
    removed: boolean;
};

type OverlaySession = {
    close$: Subject<unknown>;
    onDestroy?: () => void;
    closed: boolean;
    overlayRef: {
        dispose: Mock;
        hasAttached: Mock;
        detachments: () => Subject<void>;
    };
    componentRef: {
        setInput: Mock;
    };
};

function createHarness() {
    const selection$ = new Subject<any>();
    const readonly$ = new Subject<boolean>();
    const readonlyState$ = new Subject<void>();
    const destroyed$ = new Subject<void>();
    const subscriptions = new Subscription();
    const registrations: EventRegistration[] = [];
    const sessions: OverlaySession[] = [];
    const scrollContainer = document.createElement('div');
    scrollContainer.getBoundingClientRect = () => new DOMRect(0, 0, 800, 600);
    document.body.appendChild(scrollContainer);
    const makeBlock = (id: string, flavour: string) => {
        const hostElement = document.createElement('pre');
        hostElement.getBoundingClientRect = () => new DOMRect(20, 100, 500, 200);
        scrollContainer.appendChild(hostElement);
        return {
            id, flavour, nodeType: 'editable', props: {}, hostElement,
            textLength: 20,
            textDeltas: () => [{ insert: 'const value = true;\n' }],
            onTextChange: new Subject<any>(),
            onDestroy$: new Subject<void>(),
        };
    };
    const owner = makeBlock('code-1', 'code');
    const other = makeBlock('paragraph-1', 'paragraph');
    const liveIds = new Set(['root', owner.id, other.id]);
    const makeSelection = (start = 0, end = 5, block = owner) => {
        const anchor = { blockId: block.id, type: 'text', offset: start, block };
        const head = { blockId: block.id, type: 'text', offset: end, block };
        return {
            anchor, head, start: anchor, end: head,
            collapsed: start === end,
            isAllSelected: false,
            isEmpty: false,
            isInSameBlock: true,
            commonParent: 'root',
            direction: 'forward',
            firstBlock: block,
            lastBlock: block,
            getDirection: () => 'forward',
            toJSON: () => ({
                anchor: { blockId: block.id, type: 'text', offset: start },
                head: { blockId: block.id, type: 'text', offset: end },
                commonParent: 'root',
            }),
        };
    };
    const selectionValue: {
        current: any;
    } = { current: makeSelection() };
    const isSelectionReadonly = vi.fn().mockName('isSelectionReadonly').mockReturnValue(false);
    const createConnectedOverlay = vi.fn().mockName('createConnectedOverlay').mockImplementation((_options: unknown, close$: Subject<unknown>, onDestroy?: () => void) => {
        const detached$ = new Subject<void>();
        let detached = false;
        const session: OverlaySession = {
            close$, onDestroy, closed: false,
            overlayRef: {
                dispose: vi.fn().mockName('dispose').mockImplementation(() => {
                    if (detached)
                        return;
                    detached = true;
                    detached$.next();
                    detached$.complete();
                }),
                hasAttached: vi.fn().mockName('hasAttached').mockImplementation(() => !detached),
                detachments: () => detached$,
            },
            componentRef: { setInput: vi.fn().mockName('setInput') },
        };
        sessions.push(session);
        // Match the real service: one close notification invokes the supplied
        // callback before disposing; backdrop/readonly/document teardown use it too.
        subscriptions.add(close$.pipe(take(1)).subscribe(() => {
            session.closed = true;
            onDestroy?.();
            session.overlayRef.dispose();
        }));
        subscriptions.add(readonly$.pipe(filter(Boolean), takeUntil(close$)).subscribe(() => close$.next(true)));
        subscriptions.add(destroyed$.pipe(takeUntil(close$)).subscribe(() => close$.next(true)));
        return { overlayRef: session.overlayRef, componentRef: session.componentRef };
    });
    const activeChannels = new Set<string>();
    const channelDismissed$ = new Subject<string>();
    const doc = {
        isReadonly: false,
        scrollContainer,
        onDestroy$: destroyed$,
        readonlySwitch$: readonly$,
        model: { exists: (id: string) => liveIds.has(id) },
        selection: {
            get value() { return selectionValue.current; },
            changeObserve: () => selection$,
            nextChangeObserve: () => selection$,
            getSelectionRects: () => [new DOMRect(40, 120, 120, 20)],
        },
        readonlyManager: { stateChange$: readonlyState$, isSelectionReadonly },
        inputManger: {
            compositionSession: {
                isActive: false,
                activeBlockId: null as string | null,
                phase: 'idle',
                get isIdle() { return this.phase === 'idle'; },
            },
        },
        subscribeReadonlyChange: (callback: (readonly: boolean) => void) => readonly$.subscribe(callback),
        event: {
            status: { isComposing: false },
            add: (name: string, handler: EventRegistration['handler'], options?: {
                flavour?: string;
            }) => {
                const registration = { name, handler, flavour: options?.flavour, removed: false };
                registrations.push(registration);
                return () => { registration.removed = true; };
            },
        },
        overlayService: {
            createConnectedOverlay,
            channelDismissed$: channelDismissed$.asObservable(),
            hasActiveChannel: (channel: string) => activeChannels.has(channel),
            dismissChannel: (channel: string) => channelDismissed$.next(channel),
        },
        getBlockById: (id: string) => id === owner.id ? owner : id === other.id ? other : undefined,
        queryBlocksBetween: () => [owner.id],
        isEditable: () => true,
    };
    const plugin = new TextMarkerPlugin(['paragraph'], ['code']);
    (plugin as any).doc = doc;
    plugin.init();
    vi.spyOn((plugin as any).utils, 'getCurrentCommonAttrs').mockReturnValue({ attrs: new Map(), colors: {}, props: {} });
    const select = (selection: any) => {
        selectionValue.current = selection;
        selection$.next(selection);
    };
    const open = () => {
        plugin.onSelectEnd();
        return sessions.at(-1)!;
    };
    const expectClosed = (session: OverlaySession) => {
        expect(session.closed).toBe(true);
        expect(session.overlayRef.dispose).toHaveBeenCalled();
        expect((plugin as any).toolbarOvr).toBeFalsy();
        expect((plugin as any)._cpr).toBeFalsy();
    };
    const cleanup = () => {
        plugin.destroy();
        subscriptions.unsubscribe();
        selection$.complete();
        readonly$.complete();
        readonlyState$.complete();
        destroyed$.complete();
        channelDismissed$.complete();
        owner.onTextChange.complete();
        other.onTextChange.complete();
        scrollContainer.remove();
    };
    return {
        plugin, doc, owner, other, liveIds, sessions, registrations, createConnectedOverlay, activeChannels, selection$, readonly$, readonlyState$,
        destroyed$, makeSelection, select, open, expectClosed, cleanup,
    };
}

describe('TextMarkerPlugin overlay lifecycle', () => {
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

    let harness: ReturnType<typeof createHarness>;

    beforeEach(() => { harness = createHarness(); });
    afterEach(() => { harness.cleanup(); });

    it('opens one color-only overlay for repeated selectEnd on the same range', () => {
        const session = harness.open();
        harness.open();
        harness.plugin.openToolbar();
        expect(harness.sessions.length).toBe(1);
        expect(session.closed).toBe(false);
        expect(session.componentRef.setInput).toHaveBeenCalledWith('colorOnly', true);
    });

    it('closes when the final selected range changes and can reopen', withFakeClock(() => {
        const session = harness.open();
        harness.select(harness.makeSelection(1, 7));
        vi.advanceTimersByTime(0);
        harness.expectClosed(session);
        const next = harness.open();
        expect(harness.sessions.length).toBe(2);
        expect(next.closed).toBe(false);
        expect(next.close$).not.toBe(session.close$);
    }));

    it('keeps the overlay through same-task null and equivalent range restoration during coloring', withFakeClock(() => {
        const session = harness.open();
        harness.select(null);
        harness.owner.onTextChange.next({ op: [{ retain: 5, attributes: { 's:color': 'red' } }], tr: { local: true } });
        harness.select(harness.makeSelection());
        vi.advanceTimersByTime(0);
        expect(session.closed).toBe(false);
        expect(session.overlayRef.dispose).not.toHaveBeenCalled();
        expect(harness.sessions.length).toBe(1);
    }));

    it('closes when null remains the final selection', withFakeClock(() => {
        const session = harness.open();
        harness.select(null);
        vi.advanceTimersByTime(0);
        harness.expectClosed(session);
    }));

    it('closes for a caret or a range moved into another block', withFakeClock(() => {
        const first = harness.open();
        harness.select(harness.makeSelection(3, 3));
        vi.advanceTimersByTime(0);
        harness.expectClosed(first);
        harness.select(harness.makeSelection());
        const second = harness.open();
        harness.select(harness.makeSelection(0, 5, harness.other));
        vi.advanceTimersByTime(0);
        harness.expectClosed(second);
    }));

    it('closes when the selected block becomes stale even if endpoints are unchanged', withFakeClock(() => {
        const session = harness.open();
        harness.liveIds.delete(harness.owner.id);
        harness.select(harness.makeSelection());
        vi.advanceTimersByTime(0);
        harness.expectClosed(session);
    }));

    for (const [name, op] of [
        ['insert', [{ retain: 2 }, { insert: '中文🙂' }]],
        ['delete', [{ retain: 2 }, { delete: 1 }]],
        ['replacement', [{ retain: 2 }, { delete: 1 }, { insert: '替换' }]],
    ] as const) {
        it(`closes immediately on an owner text ${name}, before a selection event`, () => {
            const session = harness.open();
            harness.owner.onTextChange.next({ op, tr: { local: true } });
            harness.expectClosed(session);
        });
    }

    it('refreshes activeColors and activeAttrs in place on format-only text changes', () => {
        const currentColors: Record<string, string | null> = { color: null, backColor: null };
        const currentAttrs = new Map<string, any>();
        ((harness.plugin as any).utils.getCurrentCommonAttrs as Mock).mockImplementation(() => ({
            attrs: new Map(currentAttrs),
            colors: { ...currentColors },
            props: {},
        }));

        const session = harness.open();
        session.componentRef.setInput.mockClear();

        currentColors['color'] = '#E03E3E';
        currentColors['backColor'] = '#FBF3DB';
        harness.owner.onTextChange.next({
            op: [{ retain: 5, attributes: { 's:color': '#E03E3E', 's:background': '#FBF3DB' } }],
            tr: { local: true },
        });

        expect(session.closed).toBe(false);
        expect(session.overlayRef.dispose).not.toHaveBeenCalled();
        expect(session.componentRef.setInput).toHaveBeenCalledWith('activeColors', {
            color: '#E03E3E',
            backColor: '#FBF3DB',
        });
    });

    it('reads and refreshes colors directly from delta slices for plainTextOnly blocks like code', () => {
        let deltas: any[] = [{ insert: 'const value = true;\n' }];
        (harness.owner as any).plainTextOnly = true;
        (harness.owner as any).textDeltas = () => deltas;

        const session = harness.open();
        expect(session.componentRef.setInput).toHaveBeenCalledWith('activeColors', {
            color: null,
            backColor: null,
        });

        session.componentRef.setInput.mockClear();
        deltas = [
            { insert: 'const', attributes: { 's:color': '#0B6E99', 's:background': '#DDEDEA' } },
            { insert: ' value = true;\n' },
        ];
        harness.owner.onTextChange.next({
            op: [{ retain: 5, attributes: { 's:color': '#0B6E99', 's:background': '#DDEDEA' } }],
            tr: { local: true },
        });

        expect(session.componentRef.setInput).toHaveBeenCalledWith('activeColors', {
            color: '#0B6E99',
            backColor: '#DDEDEA',
        });
    });

    it('retains format-only and empty text events, but closes for remote content changes', () => {
        const session = harness.open();
        harness.owner.onTextChange.next({ op: [], tr: { local: true } });
        harness.owner.onTextChange.next({ op: [{ retain: 2 }, { retain: 4, attributes: { 's:background': 'yellow' } }], tr: { local: true } });
        harness.other.onTextChange.next({ op: [{ delete: 1 }], tr: { local: false } });
        expect(session.closed).toBe(false);
        harness.owner.onTextChange.next({ op: [{ insert: 'remote' }], tr: { local: false } });
        harness.expectClosed(session);
    });

    it('closes on compositionStart without consuming the framework input event', () => {
        const session = harness.open();
        const listeners = harness.registrations.filter(item => item.name === 'compositionStart' && item.flavour === 'code');
        expect(listeners.length).toBe(1);
        const event = new CompositionEvent('compositionstart', { data: '', cancelable: true });
        const result = listeners[0]?.handler({ event, target: harness.owner });
        expect(result).not.toBe(true);
        expect(event.defaultPrevented).toBe(false);
        harness.expectClosed(session);
    });

    it('does not reopen during committing after native composing has ended', () => {
        const composition = harness.doc.inputManger.compositionSession;
        expect(composition.isIdle).toBe(true);
        expect(composition.activeBlockId).toBeNull();
        const initial = harness.open();
        expect(initial.closed).toBe(false);
        composition.isActive = true;
        composition.activeBlockId = harness.owner.id;
        composition.phase = 'committing';
        harness.doc.event.status.isComposing = false;
        expect(composition.isIdle).toBe(false);
        harness.plugin.onSelectEnd();
        harness.plugin.openToolbar();
        harness.expectClosed(initial);
        expect(harness.sessions.length).toBe(1);
        composition.isActive = false;
        composition.activeBlockId = null;
        composition.phase = 'idle';
        expect(harness.open().closed).toBe(false);
        expect(harness.sessions.length).toBe(2);
    });

    it('clears references for readonly and lock-state closure, then permits reopening', () => {
        const first = harness.open();
        harness.doc.isReadonly = true;
        harness.readonly$.next(true);
        harness.expectClosed(first);
        harness.doc.isReadonly = false;
        harness.readonly$.next(false);
        const second = harness.open();
        harness.doc.readonlyManager.isSelectionReadonly.mockReturnValue(true);
        harness.readonlyState$.next();
        harness.expectClosed(second);
        harness.doc.readonlyManager.isSelectionReadonly.mockReturnValue(false);
        expect(harness.open().closed).toBe(false);
        expect(harness.sessions.length).toBe(3);
    });

    it('clears references when the overlay service closes from its backdrop', () => {
        const session = harness.open();
        session.close$.next(true);
        harness.expectClosed(session);
        expect(harness.open()).not.toBe(session);
        expect(harness.sessions.length).toBe(2);
    });

    it('clears references when the overlay service handles document teardown', () => {
        const session = harness.open();
        harness.destroyed$.next();
        harness.expectClosed(session);
    });

    it('closes the session when CDK disposes its overlay directly and can reopen', () => {
        const session = harness.open();
        session.overlayRef.dispose();
        harness.expectClosed(session);
        expect(harness.open()).not.toBe(session);
        expect(harness.sessions.length).toBe(2);
    });

    it('does not let a delayed old-session callback close or detach the new overlay', withFakeClock(() => {
        const previous = harness.open();
        harness.select(harness.makeSelection(1, 6));
        vi.advanceTimersByTime(0);
        harness.expectClosed(previous);
        const current = harness.open();
        previous.onDestroy?.();
        previous.close$.next(true);
        expect(current.closed).toBe(false);
        expect(current.overlayRef.dispose).not.toHaveBeenCalled();
        harness.plugin.openToolbar();
        expect(harness.sessions.length).toBe(2);
        harness.owner.onTextChange.next({ op: [{ delete: 1 }], tr: { local: true } });
        harness.expectClosed(current);
    }));

    it('destroys the active session and removes every listener and pending range check', withFakeClock(() => {
        const session = harness.open();
        harness.select(harness.makeSelection(1, 6));
        harness.plugin.destroy();
        vi.advanceTimersByTime(0);
        harness.expectClosed(session);
        expect(harness.registrations.length).toBeGreaterThan(0);
        expect(harness.registrations.every(item => item.removed)).toBe(true);
        harness.select(harness.makeSelection());
        harness.owner.onTextChange.next({ op: [{ insert: 'later' }], tr: { local: true } });
        harness.readonly$.next(true);
        vi.advanceTimersByTime(0);
        expect(harness.sessions.length).toBe(1);
    }));
});

describe('TextMarkerComponent color active highlight', () => {
    it('updates highlighted font and background color items after picking colors', async () => {
        await TestBed.configureTestingModule({ imports: [TextMarkerComponent] }).compileComponents();
        const fixture = TestBed.createComponent(TextMarkerComponent);
        const state = { color: null as string | null, backColor: null as string | null };
        const block = {
            id: 'code-1',
            textLength: 10,
            formatText: vi.fn().mockName('formatText').mockImplementation((_i: number, _l: number, patch: Record<string, any>) => {
                if ('s:color' in patch)
                    state.color = patch['s:color'];
                if ('s:background' in patch)
                    state.backColor = patch['s:background'];
            }),
        };
        const selection = {
            collapsed: false,
            isInSameBlock: true,
            firstBlock: block,
            lastBlock: block,
            anchor: { blockId: block.id, type: 'text', offset: 0 },
            head: { blockId: block.id, type: 'text', offset: 5 },
            start: { blockId: block.id, type: 'text', offset: 0 },
            end: { blockId: block.id, type: 'text', offset: 5 },
        };
        const doc = {
            getBlockById: (id: string) => id === block.id ? block : undefined,
            selection: {
                value: selection,
                setSelection: vi.fn().mockName('setSelection'),
            },
        };
        const utils = {
            getCurrentCommonAttrs: vi.fn().mockName('getCurrentCommonAttrs').mockImplementation(() => ({
                attrs: new Map(),
                colors: { ...state },
                props: {},
            })),
        };

        fixture.componentRef.setInput('doc', doc);
        fixture.componentRef.setInput('utils', utils);
        fixture.componentRef.setInput('activeAttrs', new Map());
        fixture.componentRef.setInput('activeColors', { color: null, backColor: null });
        fixture.componentRef.setInput('colorOnly', true);
        fixture.detectChanges();

        const trigger = fixture.debugElement.query(By.directive(BcOverlayTriggerDirective)).injector.get(BcOverlayTriggerDirective);
        trigger.openOverlay(true);
        fixture.detectChanges();

        const picker = document.body.querySelector('bc-color-picker') as HTMLElement;
        const groups = picker.querySelectorAll('.bc-color-group');
        const fontItems = Array.from<HTMLElement>(groups[0].querySelectorAll('.bc-color-group-list__item'));
        const bgItems = Array.from<HTMLElement>(groups[1].querySelectorAll('.bc-color-group-list__item'));

        fontItems[6].dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true }));
        bgItems[3].dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true }));
        await fixture.whenStable();
        fixture.detectChanges();

        expect(block.formatText).toHaveBeenCalledWith(0, 5, { 's:color': BUILTIN_COLOR_LIST[6].value });
        expect(block.formatText).toHaveBeenCalledWith(0, 5, { 's:background': BUILTIN_BG_COLOR_LIST[3].value });
        expect(fontItems[6].classList.contains('active')).toBe(true);
        expect(bgItems[3].classList.contains('active')).toBe(true);
        fixture.destroy();
    });

    it('registers under float-toolbar channel and stays hidden while context-menu channel is active', () => {
        const h = createHarness();
        try {
            h.activeChannels.add('context-menu');
            h.plugin.onSelectEnd();
            expect(h.createConnectedOverlay).not.toHaveBeenCalled();

            h.activeChannels.delete('context-menu');
            h.plugin.onSelectEnd();
            expect(h.createConnectedOverlay).toHaveBeenCalledTimes(1);
            expect((h.createConnectedOverlay.mock.lastCall![0] as any).channel).toBe('float-toolbar');
        }
        finally {
            h.cleanup();
        }
    });
});
