import { Subject } from 'rxjs';
import { ClipboardControl } from './control/clipboard';

describe('ClipboardControl', () => {
    let rootHost: HTMLElement;
    let onDestroy$: Subject<void>;
    let dispatcher: any;
    let control: ClipboardControl;

    const liveSelection = () => ({
        start: { blockId: 'p1', type: 'text', offset: 0 },
        end: { blockId: 'p1', type: 'text', offset: 0 },
        anchor: { blockId: 'p1', type: 'text', offset: 0 },
        head: { blockId: 'p1', type: 'text', offset: 0 },
        commonParent: 'p1',
        collapsed: true,
        isInSameBlock: true,
    });

    const staleSelection = () => ({
        start: { blockId: 'p1', type: 'text', offset: 0 },
        end: { blockId: 'p1', type: 'text', offset: 0 },
        anchor: { blockId: 'p1', type: 'text', offset: 0 },
        head: { blockId: 'p1', type: 'text', offset: 0 },
        commonParent: 'p1',
        collapsed: true,
        isInSameBlock: true,
        get firstBlock() {
            throw new Error('Block not found');
        },
    });

    const dispatchDocumentClipboardEvent = (type: 'copy' | 'cut' | 'paste') => {
        const event = new Event(type, { bubbles: true, cancelable: true }) as ClipboardEvent;
        document.dispatchEvent(event);
        return event;
    };

    beforeEach(() => {
        rootHost = document.createElement('div');
        rootHost.setAttribute('contenteditable', 'true');
        rootHost.tabIndex = 0;
        document.body.appendChild(rootHost);

        onDestroy$ = new Subject<void>();
        dispatcher = {
            status: { isReadOnly: false },
            currentSelection: liveSelection(),
            run: vi.fn().mockName('run'),
            doc: {
                selection: {
                    blur: vi.fn().mockName('blur'),
                    recalculate: vi.fn().mockName('recalculate'),
                },
            },
        };
        control = new ClipboardControl(dispatcher);
        control.listen({
            hostElement: rootHost,
            onDestroy$,
        } as any);
    });

    afterEach(() => {
        onDestroy$.next();
        onDestroy$.complete();
        rootHost.remove();
        document.getSelection()?.removeAllRanges();
    });

    it('dispatches document-level paste when the editor host is focused without a native range', () => {
        rootHost.focus();
        document.getSelection()?.removeAllRanges();

        const event = dispatchDocumentClipboardEvent('paste');

        expect(dispatcher.run).toHaveBeenCalledTimes(1);
        const [eventName, context] = vi.mocked(dispatcher.run).mock.lastCall;
        expect(eventName).toBe('paste');
        expect(context.getDefaultEvent()).toBe(event);
        expect(context.get('clipboardState').selection).toBe(dispatcher.currentSelection);
    });

    it('ignores document-level paste when focus is outside the editor', () => {
        const outside = document.createElement('div');
        outside.tabIndex = 0;
        document.body.appendChild(outside);
        outside.focus();

        dispatchDocumentClipboardEvent('paste');

        expect(dispatcher.run).not.toHaveBeenCalled();
        outside.remove();
    });

    (['copy', 'cut', 'paste'] as const).forEach(type => {
        it(`ignores document-level ${type} while a native input island is focused`, () => {
            const input = document.createElement('input');
            rootHost.appendChild(input);
            input.focus();

            dispatchDocumentClipboardEvent(type);

            expect(dispatcher.run).not.toHaveBeenCalled();
        });
    });

    it('dispatches document-level copy and cut while the editor host is focused', () => {
        rootHost.focus();
        document.getSelection()?.removeAllRanges();

        dispatchDocumentClipboardEvent('copy');
        dispatchDocumentClipboardEvent('cut');

        expect(vi.mocked(dispatcher.run).mock.calls.map((args: unknown[]) => args[0])).toEqual(['copy', 'cut']);
    });

    it('samples an editor-owned native range before dispatching a clipboard command', () => {
        const staleCollapsed = dispatcher.currentSelection;
        const refreshedRange = {
            ...liveSelection(),
            start: { blockId: 'p1', type: 'text', offset: 0 },
            end: { blockId: 'p1', type: 'text', offset: 8 },
            anchor: { blockId: 'p1', type: 'text', offset: 0 },
            head: { blockId: 'p1', type: 'text', offset: 8 },
            collapsed: false,
        };
        rootHost.textContent = 'selection';
        rootHost.focus();
        const nativeRange = document.createRange();
        nativeRange.setStart(rootHost.firstChild!, 0);
        nativeRange.setEnd(rootHost.firstChild!, 8);
        document.getSelection()!.removeAllRanges();
        document.getSelection()!.addRange(nativeRange);
        dispatcher.doc.selection.recalculate.mockImplementation(() => {
            dispatcher.currentSelection = refreshedRange;
            return { value: refreshedRange };
        });

        dispatchDocumentClipboardEvent('cut');

        expect(dispatcher.doc.selection.recalculate).toHaveBeenCalledTimes(1);
        const context = vi.mocked(dispatcher.run).mock.lastCall![1];
        expect(context.get('clipboardState').selection).toBe(refreshedRange);
        expect(context.get('clipboardState').selection).not.toBe(staleCollapsed);
    });

    it('does not sample DOM for a model-only selection without a native range', () => {
        rootHost.focus();
        document.getSelection()?.removeAllRanges();

        dispatchDocumentClipboardEvent('copy');

        expect(dispatcher.doc.selection.recalculate).not.toHaveBeenCalled();
        expect(dispatcher.run).toHaveBeenCalledTimes(1);
    });

    (['copy', 'cut', 'paste'] as const).forEach(type => {
        it(`uses the synchronized model for ${type} without recalculating`, () => {
            rootHost.textContent = 'selection';
            rootHost.focus();
            const range = document.createRange();
            range.selectNodeContents(rootHost);
            document.getSelection()!.removeAllRanges();
            document.getSelection()!.addRange(range);
            dispatcher.doc.selection.isNativeSelectionSynchronized =
                vi.fn().mockName('isNativeSelectionSynchronized').mockReturnValue(true);

            dispatchDocumentClipboardEvent(type);

            expect(dispatcher.doc.selection.isNativeSelectionSynchronized)
                .toHaveBeenCalledWith(document.getSelection());
            expect(dispatcher.doc.selection.recalculate).not.toHaveBeenCalled();
            expect(vi.mocked(dispatcher.run).mock.lastCall![1].get('clipboardState').selection)
                .toBe(dispatcher.currentSelection);
        });
    });

    it('does not replace an absolute object selection from its DOM projection', () => {
        const objectSelection = {
            ...liveSelection(),
            start: { blockId: 'shape-1', type: 'selected' },
            end: { blockId: 'shape-1', type: 'selected' },
            anchor: { blockId: 'shape-1', type: 'selected' },
            head: { blockId: 'shape-1', type: 'selected' },
            commonParent: 'shape-1',
        };
        dispatcher.currentSelection = objectSelection;
        dispatcher.doc.placement = {
            isAbsoluteObjectSelection: (selection: unknown) => selection === objectSelection,
        };
        rootHost.textContent = 'object projection';
        rootHost.focus();
        const nativeRange = document.createRange();
        nativeRange.selectNodeContents(rootHost);
        document.getSelection()!.removeAllRanges();
        document.getSelection()!.addRange(nativeRange);

        dispatchDocumentClipboardEvent('copy');

        expect(dispatcher.doc.selection.recalculate).not.toHaveBeenCalled();
        const context = vi.mocked(dispatcher.run).mock.lastCall![1];
        expect(context.get('clipboardState').selection).toBe(objectSelection);
    });

    it('prevents readonly document-level cut while the editor host is focused', () => {
        dispatcher.status.isReadOnly = true;
        rootHost.focus();
        document.getSelection()?.removeAllRanges();

        const event = dispatchDocumentClipboardEvent('cut');

        expect(event.defaultPrevented).toBe(true);
        expect(dispatcher.run).not.toHaveBeenCalled();
    });

    it('prevents readonly document-level paste while the editor host is focused', () => {
        dispatcher.status.isReadOnly = true;
        rootHost.focus();
        document.getSelection()?.removeAllRanges();

        const event = dispatchDocumentClipboardEvent('paste');

        expect(event.defaultPrevented).toBe(true);
        expect(dispatcher.run).not.toHaveBeenCalled();
    });

    it('does not prevent readonly clipboard events inside a native input island', () => {
        dispatcher.status.isReadOnly = true;
        const input = document.createElement('input');
        rootHost.appendChild(input);
        input.focus();

        const cutEvent = dispatchDocumentClipboardEvent('cut');
        const pasteEvent = dispatchDocumentClipboardEvent('paste');

        expect(dispatcher.run).not.toHaveBeenCalled();
        expect(cutEvent.defaultPrevented).toBe(false);
        expect(pasteEvent.defaultPrevented).toBe(false);
    });

    it('lets native copy continue when the editor is focused without a model selection', () => {
        dispatcher.currentSelection = null;
        rootHost.focus();
        document.getSelection()?.removeAllRanges();

        const event = dispatchDocumentClipboardEvent('copy');

        expect(event.defaultPrevented).toBe(false);
        expect(dispatcher.run).not.toHaveBeenCalled();
    });

    it('prevents cut and paste when the editor is focused without a model selection', () => {
        dispatcher.currentSelection = null;
        rootHost.focus();
        document.getSelection()?.removeAllRanges();

        const cutEvent = dispatchDocumentClipboardEvent('cut');
        const pasteEvent = dispatchDocumentClipboardEvent('paste');

        expect(cutEvent.defaultPrevented).toBe(true);
        expect(pasteEvent.defaultPrevented).toBe(true);
        expect(dispatcher.run).not.toHaveBeenCalled();
    });

    it('lets native copy continue and blurs when the model selection is stale', () => {
        dispatcher.currentSelection = staleSelection();
        rootHost.focus();
        document.getSelection()?.removeAllRanges();

        const event = dispatchDocumentClipboardEvent('copy');

        expect(event.defaultPrevented).toBe(false);
        expect(dispatcher.doc.selection.blur).toHaveBeenCalled();
        expect(dispatcher.run).not.toHaveBeenCalled();
    });

    it('prevents cut and paste when the model selection is stale', () => {
        dispatcher.currentSelection = staleSelection();
        rootHost.focus();
        document.getSelection()?.removeAllRanges();

        const cutEvent = dispatchDocumentClipboardEvent('cut');
        const pasteEvent = dispatchDocumentClipboardEvent('paste');

        expect(cutEvent.defaultPrevented).toBe(true);
        expect(pasteEvent.defaultPrevented).toBe(true);
        expect(dispatcher.doc.selection.blur).toHaveBeenCalled();
        expect(dispatcher.run).not.toHaveBeenCalled();
    });
});
