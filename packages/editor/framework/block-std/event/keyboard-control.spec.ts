import { Subject } from 'rxjs';
import { KeyboardControl } from './control/keyboard';

describe('KeyboardControl stale selection guard', () => {
    let host: HTMLElement;
    let onDestroy$: Subject<void>;
    let dispatcher: any;
    let control: KeyboardControl;

    const staleSelection = () => ({
        start: { type: 'text', offset: 0 },
        end: { type: 'text', offset: 0 },
        collapsed: true,
        isInSameBlock: true,
        get firstBlock() {
            throw new Error('Block not found');
        },
    });

    const liveSelection = () => {
        const block = {
            id: 'p1',
            flavour: 'paragraph',
            textContent: () => 'abc',
        };
        return {
            start: { type: 'text', offset: 1 },
            end: { type: 'text', offset: 1 },
            collapsed: true,
            isInSameBlock: true,
            firstBlock: block,
            lastBlock: block,
        };
    };

    const dispatchKeyDown = (key: string, init: KeyboardEventInit = {}) => {
        const event = new KeyboardEvent('keydown', {
            key,
            bubbles: true,
            cancelable: true,
            ...init,
        });
        host.dispatchEvent(event);
        return event;
    };

    beforeEach(() => {
        host = document.createElement('div');
        host.tabIndex = 0;
        document.body.appendChild(host);
        onDestroy$ = new Subject<void>();
        dispatcher = {
            currentSelection: staleSelection(),
            run: vi.fn().mockName('run'),
            add: vi.fn().mockName('add').mockReturnValue(() => { }),
            doc: {
                rootId: 'root',
                root: {
                    id: 'root',
                    flavour: 'root',
                    textContent: () => '',
                },
                selection: {
                    blur: vi.fn().mockName('blur'),
                },
            },
        };
        control = new KeyboardControl(dispatcher);
        control.listen({
            hostElement: host,
            onDestroy$,
        } as any);
    });

    afterEach(() => {
        onDestroy$.next();
        onDestroy$.complete();
        host.remove();
    });

    it('prevents printable keydown and blurs when the model selection is stale', () => {
        const event = dispatchKeyDown('a');

        expect(event.defaultPrevented).toBe(true);
        expect(dispatcher.doc.selection.blur).toHaveBeenCalled();
        expect(dispatcher.run).not.toHaveBeenCalled();
    });

    it('blurs stale arrow keydown without preventing default navigation', () => {
        const event = dispatchKeyDown('ArrowDown');

        expect(event.defaultPrevented).toBe(false);
        expect(dispatcher.doc.selection.blur).toHaveBeenCalled();
        expect(dispatcher.run).not.toHaveBeenCalled();
    });

    it('prevents printable keydown when no model selection is available', () => {
        dispatcher.currentSelection = null;

        const event = dispatchKeyDown('a');

        expect(event.defaultPrevented).toBe(true);
        expect(dispatcher.doc.selection.blur).toHaveBeenCalled();
        expect(dispatcher.run).not.toHaveBeenCalled();
    });

    it('dispatches keyboard state for a live model selection', () => {
        dispatcher.currentSelection = liveSelection();

        const event = dispatchKeyDown('ArrowRight');

        expect(event.defaultPrevented).toBe(false);
        expect(dispatcher.doc.selection.blur).not.toHaveBeenCalled();
        expect(dispatcher.run).toHaveBeenCalledTimes(1);
        const [name, context] = vi.mocked(dispatcher.run).mock.lastCall;
        expect(name).toBe('keyDown');
        expect(context.get('keyboardState').selection).toBe(dispatcher.currentSelection);
    });

    for (const key of ['Enter', ' ', 'Backspace', 'a']) {
        for (const type of ['keydown', 'keyup']) {
            it(`leaves IME boundary ${type} ${JSON.stringify(key)} to the input method`, () => {
                for (const selection of [null, staleSelection(), liveSelection()]) {
                    dispatcher.currentSelection = selection;
                    const event = new KeyboardEvent(type, {
                        key, keyCode: 229, isComposing: false, bubbles: true, cancelable: true,
                    });
                    host.dispatchEvent(event);

                    expect(event.defaultPrevented).toBe(false);
                    expect(dispatcher.doc.selection.blur).not.toHaveBeenCalled();
                    expect(dispatcher.run).not.toHaveBeenCalled();
                }
            });
        }
    }

    it('leaves an active native composition key to the input method', () => {
        const event = dispatchKeyDown('Enter', { isComposing: true });

        expect(event.defaultPrevented).toBe(false);
        expect(dispatcher.doc.selection.blur).not.toHaveBeenCalled();
        expect(dispatcher.run).not.toHaveBeenCalled();
    });

    for (const key of ['Enter', ' ', 'Backspace']) {
        it(`dispatches ordinary ${JSON.stringify(key)} after composition ends`, () => {
            dispatcher.currentSelection = liveSelection();

            dispatchKeyDown(key);

            expect(dispatcher.run).toHaveBeenCalledTimes(1);
            expect(dispatcher.doc.selection.blur).not.toHaveBeenCalled();
        });
    }

    it('runs a matching root hotkey while the model selection is temporarily missing', () => {
        dispatcher.currentSelection = null;
        const handler = vi.fn().mockName('undo').mockImplementation(context => {
            context.preventDefault();
            return true;
        });
        control.bindHotKey({ key: 'z', shortKey: true }, handler, { blockId: 'root' });

        const event = dispatchKeyDown('z', { metaKey: true, ctrlKey: true });

        expect(handler).toHaveBeenCalledTimes(1);
        expect(vi.mocked(handler).mock.lastCall![0].get('keyboardState').raw).toBe(event);
        expect(event.defaultPrevented).toBe(true);
        expect(dispatcher.doc.selection.blur).not.toHaveBeenCalled();
        expect(dispatcher.run).not.toHaveBeenCalled();
    });

    it('reconciles a pending native selection inside root before blurring on fast click-then-key', () => {
        const textNode = document.createTextNode('hello');
        host.appendChild(textNode);
        const range = document.createRange();
        range.setStart(textNode, 3);
        range.collapse(true);
        const nativeSelection = window.getSelection()!;
        nativeSelection.removeAllRanges();
        nativeSelection.addRange(range);

        const reconciled = liveSelection();
        dispatcher.currentSelection = null;
        dispatcher.doc.root.hostElement = host;
        dispatcher.doc.selection.recalculate = vi.fn().mockName('recalculate').mockImplementation(() => {
            dispatcher.currentSelection = reconciled;
            return { value: reconciled };
        });

        const event = dispatchKeyDown('End');

        expect(dispatcher.doc.selection.recalculate).toHaveBeenCalledTimes(1);

        expect(dispatcher.doc.selection.recalculate).toHaveBeenCalledWith(true);
        expect(dispatcher.doc.selection.blur).not.toHaveBeenCalled();
        expect(dispatcher.run).toHaveBeenCalledTimes(1);
        const [name, context] = vi.mocked(dispatcher.run).mock.lastCall;
        expect(name).toBe('keyDown');
        expect(context.get('keyboardState').selection).toBe(reconciled);
        expect(event.defaultPrevented).toBe(false);
        nativeSelection.removeAllRanges();
    });

    it('syncs a pending native text selection move before dispatching keyDown', () => {
        const staleCaret = liveSelection();
        const movedCaret = {
            ...staleCaret,
            start: { type: 'text', offset: 0 },
            end: { type: 'text', offset: 0 },
        };
        dispatcher.currentSelection = staleCaret;
        dispatcher.status = { isComposing: false };
        dispatcher.doc.selection.syncPendingNativeSelection = vi.fn().mockName('syncPendingNativeSelection').mockImplementation(() => {
            dispatcher.currentSelection = movedCaret;
            return movedCaret;
        });

        const event = dispatchKeyDown('Enter');

        expect(dispatcher.doc.selection.syncPendingNativeSelection).toHaveBeenCalledTimes(1);
        expect(dispatcher.run).toHaveBeenCalledTimes(1);
        const [name, context] = vi.mocked(dispatcher.run).mock.lastCall;
        expect(name).toBe('keyDown');
        expect(context.get('keyboardState').selection).toBe(movedCaret);
        expect(event.defaultPrevented).toBe(false);
    });

    it('does not reconcile a stray native caret or blur on keyup while history restore is pending', () => {
        const textNode = document.createTextNode('hello');
        host.appendChild(textNode);
        const range = document.createRange();
        range.setStart(textNode, 0);
        range.collapse(true);
        const nativeSelection = window.getSelection()!;
        nativeSelection.removeAllRanges();
        nativeSelection.addRange(range);

        dispatcher.currentSelection = null;
        dispatcher.doc.root.hostElement = host;
        dispatcher.doc.selection.isHistoryRestorePending = () => true;
        dispatcher.doc.selection.recalculate = vi.fn().mockName('recalculate');

        const event = new KeyboardEvent('keyup', { key: 'z', bubbles: true, cancelable: true });
        host.dispatchEvent(event);

        expect(dispatcher.doc.selection.recalculate).not.toHaveBeenCalled();
        expect(dispatcher.doc.selection.blur).not.toHaveBeenCalled();
        expect(dispatcher.run).not.toHaveBeenCalled();
        nativeSelection.removeAllRanges();
    });
});
