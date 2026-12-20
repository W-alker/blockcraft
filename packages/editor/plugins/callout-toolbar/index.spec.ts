import { Subject } from "rxjs";
import { CalloutToolbarPlugin } from "./index";
import { CalloutBlockToolbar } from './widgets/callout.toolbar';
import { RenderUnitToolbar } from './widgets/render-unit.toolbar';

describe("CalloutToolbarPlugin delayed toolbar", () => {
    const withFakeClock = (fn: () => void) => () => {
        vi.useFakeTimers();
        try {
            fn();
        }
        finally {
            vi.useRealTimers();
        }
    };
    const makeHarness = (containerFlavour: "callout" | "render-unit" = "callout") => {
        const selection$ = new Subject<any>();
        const readonlyStateChange$ = new Subject<void>();
        const selectionValue = { current: null as any };
        const releasePresentation = vi.fn().mockName('releasePresentation');
        const calloutBlock = {
            id: `${containerFlavour}-1`,
            flavour: containerFlavour,
            hostElement: document.createElement("div"),
            onDestroy$: new Subject<void>(),
            onPropsChange: new Subject<void>(),
        };
        const textBlock = {
            id: "text-1",
            flavour: "text",
            parentBlock: calloutBlock,
        };
        const calloutSelection = {
            isInSameBlock: true,
            start: { type: "text" },
            end: { type: "text" },
            firstBlock: textBlock,
        };
        const calloutBoundarySelection = {
            isInSameBlock: true,
            start: { type: "boundary", index: 0 },
            end: { type: "boundary", index: 1 },
            firstBlock: textBlock,
        };
        const wholeRegionSelection = {
            isInSameBlock: true,
            start: { type: "selected" },
            end: { type: "selected" },
            firstBlock: calloutBlock,
        };
        const doc = {
            isReadonly: false,
            selection: {
                selectionChange$: selection$,
                retainPresentation: vi.fn().mockName('retainPresentation').mockReturnValue(releasePresentation),
                blur: vi.fn().mockName('blur'),
                get value() {
                    return selectionValue.current;
                },
            },
            getBlockById: vi.fn().mockName("getBlockById").mockReturnValue(calloutBlock),
            readonlyManager: {
                stateChange$: readonlyStateChange$,
                isReadonly: vi.fn().mockName("isReadonly").mockReturnValue(false),
            },
            overlayService: {
                createConnectedOverlay: vi.fn().mockName("createConnectedOverlay").mockReturnValue({
                    componentRef: {
                        setInput: vi.fn().mockName("setInput"),
                        instance: { panelChange: new Subject<void>() },
                    },
                    overlayRef: {
                        getConfig: () => ({}),
                        dispose: vi.fn().mockName("dispose"),
                        updatePosition: vi.fn().mockName("updatePosition"),
                    },
                }),
            },
        };
        const plugin = new CalloutToolbarPlugin();
        (plugin as any).doc = doc;
        return {
            plugin,
            doc,
            selection$,
            readonlyStateChange$,
            selectionValue,
            releasePresentation,
            calloutBlock,
            calloutSelection,
            calloutBoundarySelection,
            wholeRegionSelection,
        };
    };

    it("cancels delayed toolbar open when selection is cleared", withFakeClock(() => {
        const { plugin, doc, selection$, selectionValue, calloutSelection } = makeHarness();
        plugin.init();

        selectionValue.current = calloutSelection;
        selection$.next(calloutSelection);
        vi.advanceTimersByTime(50);
        selectionValue.current = null;
        selection$.next(null);
        vi.advanceTimersByTime(250);

        expect(doc.overlayService.createConnectedOverlay).not.toHaveBeenCalled();
        plugin.destroy();
    }));

    it("rechecks the current selection before opening", withFakeClock(() => {
        const { plugin, doc, selection$, selectionValue, calloutSelection } = makeHarness();
        plugin.init();

        selectionValue.current = calloutSelection;
        selection$.next(calloutSelection);
        selectionValue.current = null;
        vi.advanceTimersByTime(250);

        expect(doc.overlayService.createConnectedOverlay).not.toHaveBeenCalled();
        plugin.destroy();
    }));

    it("opens toolbar for text selections inside callout blocks", withFakeClock(() => {
        const { plugin, doc, selection$, selectionValue, calloutSelection } = makeHarness();
        plugin.init();

        selectionValue.current = calloutSelection;
        selection$.next(calloutSelection);
        vi.advanceTimersByTime(250);

        expect(doc.overlayService.createConnectedOverlay).toHaveBeenCalled();
        expect(vi.mocked(doc.overlayService.createConnectedOverlay).mock.lastCall![0].component)
            .toBe(CalloutBlockToolbar);
        plugin.destroy();
    }));

    it("does not open the toolbar for text selections inside render-unit blocks", withFakeClock(() => {
        const { plugin, doc, selection$, selectionValue, calloutSelection } = makeHarness("render-unit");
        plugin.init();

        selectionValue.current = calloutSelection;
        selection$.next(calloutSelection);
        vi.advanceTimersByTime(250);

        expect(doc.overlayService.createConnectedOverlay).not.toHaveBeenCalled();
        plugin.destroy();
    }));

    it("opens for a whole-block render-unit selection so an empty region remains configurable", withFakeClock(() => {
        const { plugin, doc, selection$, selectionValue, wholeRegionSelection, } = makeHarness("render-unit");
        plugin.init();

        selectionValue.current = wholeRegionSelection;
        selection$.next(wholeRegionSelection);
        vi.advanceTimersByTime(250);

        expect(doc.overlayService.createConnectedOverlay).toHaveBeenCalled();
        expect(vi.mocked(doc.overlayService.createConnectedOverlay).mock.lastCall![0].component)
            .toBe(RenderUnitToolbar);
        plugin.destroy();
    }));

    it("closes a render-unit toolbar when the cursor moves into its text", withFakeClock(() => {
        const { plugin, doc, selection$, selectionValue, wholeRegionSelection, calloutSelection } = makeHarness("render-unit");
        plugin.init();
        selectionValue.current = wholeRegionSelection;
        selection$.next(wholeRegionSelection);
        vi.advanceTimersByTime(250);
        const { overlayRef } = vi.mocked(doc.overlayService.createConnectedOverlay).mock.results.at(-1)?.value;

        selectionValue.current = calloutSelection;
        selection$.next(calloutSelection);

        expect(overlayRef.dispose).toHaveBeenCalled();
        expect(doc.overlayService.createConnectedOverlay).toHaveBeenCalledTimes(1);
        plugin.destroy();
    }));

    it("keeps the region panel during its own controls and closes on an outside pointer", withFakeClock(() => {
        const { plugin, doc, selection$, selectionValue, wholeRegionSelection, releasePresentation } = makeHarness("render-unit");
        const overlayElement = document.createElement('div');
        const control = document.createElement('button');
        overlayElement.append(control);
        document.body.append(overlayElement);
        doc.overlayService.createConnectedOverlay.mockReturnValue({
            componentRef: { setInput: vi.fn().mockName('setInput'), instance: { panelChange: new Subject<void>() } },
            overlayRef: { overlayElement, getConfig: () => ({}), dispose: vi.fn().mockName('dispose'), updatePosition: vi.fn().mockName('updatePosition') },
        } as any);
        try {
            plugin.init();
            selectionValue.current = wholeRegionSelection;
            selection$.next(wholeRegionSelection);
            vi.advanceTimersByTime(250);
            const { overlayRef } = vi.mocked(doc.overlayService.createConnectedOverlay).mock.results.at(-1)?.value;

            control.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }));
            expect(doc.selection.retainPresentation).toHaveBeenCalledTimes(1);
            selectionValue.current = null;
            selection$.next(null);
            expect(overlayRef.dispose).not.toHaveBeenCalled();

            control.dispatchEvent(new FocusEvent('focusin', { bubbles: true }));
            expect(doc.selection.retainPresentation).toHaveBeenCalledTimes(1);
            expect(doc.selection.blur).toHaveBeenCalledTimes(1);
            expect(releasePresentation).not.toHaveBeenCalled();

            document.body.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }));
            expect(overlayRef.dispose).toHaveBeenCalled();
            expect(releasePresentation).toHaveBeenCalledTimes(1);
        }
        finally {
            plugin.destroy();
            overlayElement.remove();
        }
    }));

    it("retains region presentation when keyboard focus enters the toolbar", withFakeClock(() => {
        const { plugin, doc, selection$, selectionValue, wholeRegionSelection, releasePresentation } = makeHarness("render-unit");
        const overlayElement = document.createElement('div');
        const control = document.createElement('button');
        overlayElement.append(control);
        document.body.append(overlayElement);
        doc.overlayService.createConnectedOverlay.mockReturnValue({
            componentRef: { setInput: vi.fn().mockName('setInput') },
            overlayRef: { overlayElement, getConfig: () => ({}), dispose: vi.fn().mockName('dispose'), updatePosition: vi.fn().mockName('updatePosition') },
        } as any);
        try {
            plugin.init();
            selectionValue.current = wholeRegionSelection;
            selection$.next(wholeRegionSelection);
            vi.advanceTimersByTime(250);
            const { overlayRef } = vi.mocked(doc.overlayService.createConnectedOverlay).mock.results.at(-1)?.value;

            control.dispatchEvent(new FocusEvent('focusin', { bubbles: true }));
            expect(doc.selection.retainPresentation).toHaveBeenCalledTimes(1);
            expect(doc.selection.blur).toHaveBeenCalledTimes(1);
            selectionValue.current = null;
            selection$.next(null);
            expect(overlayRef.dispose).not.toHaveBeenCalled();

            document.body.dispatchEvent(new FocusEvent('focusin', { bubbles: true }));
            expect(overlayRef.dispose).toHaveBeenCalled();
            expect(releasePresentation).toHaveBeenCalledTimes(1);
        }
        finally {
            plugin.destroy();
            overlayElement.remove();
        }
    }));

    it("does not open when the captured callout block is stale", withFakeClock(() => {
        const { plugin, doc, selection$, selectionValue, calloutSelection } = makeHarness();
        plugin.init();

        selectionValue.current = calloutSelection;
        selection$.next(calloutSelection);
        doc.getBlockById.mockReturnValue({ ...calloutSelection.firstBlock.parentBlock });
        vi.advanceTimersByTime(250);

        expect(doc.overlayService.createConnectedOverlay).not.toHaveBeenCalled();
        plugin.destroy();
    }));

    it("cancels delayed toolbar open on destroy", withFakeClock(() => {
        const { plugin, doc, selection$, selectionValue, calloutSelection } = makeHarness();
        plugin.init();

        selectionValue.current = calloutSelection;
        selection$.next(calloutSelection);
        plugin.destroy();
        vi.advanceTimersByTime(250);

        expect(doc.overlayService.createConnectedOverlay).not.toHaveBeenCalled();
    }));

    it("does not open toolbar for non-text callout selections", withFakeClock(() => {
        const { plugin, doc, selection$, selectionValue, calloutBoundarySelection } = makeHarness();
        plugin.init();

        selectionValue.current = calloutBoundarySelection;
        selection$.next(calloutBoundarySelection);
        vi.advanceTimersByTime(250);

        expect(doc.overlayService.createConnectedOverlay).not.toHaveBeenCalled();
        plugin.destroy();
    }));

    it("closes the toolbar before querying readonly state for a removed callout block", withFakeClock(() => {
        const { plugin, doc, selection$, readonlyStateChange$, selectionValue, calloutSelection, } = makeHarness();
        plugin.init();

        selectionValue.current = calloutSelection;
        selection$.next(calloutSelection);
        vi.advanceTimersByTime(250);
        const { overlayRef } = vi.mocked(doc.overlayService.createConnectedOverlay).mock.results.at(-1)?.value;

        doc.readonlyManager.isReadonly.mockClear();
        doc.getBlockById.mockImplementation(() => {
            throw new Error("Block not found: callout-1");
        });
        doc.readonlyManager.isReadonly.mockImplementation(() => {
            throw new Error("readonly lookup received a removed block");
        });

        expect(() => readonlyStateChange$.next()).not.toThrow();
        expect(doc.readonlyManager.isReadonly).not.toHaveBeenCalled();
        expect(overlayRef.dispose).toHaveBeenCalled();
        plugin.destroy();
    }));
});
