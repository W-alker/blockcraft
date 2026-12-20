import { Subject } from "rxjs";
import { BookmarkBlockExtensionPlugin } from "./index";

describe("BookmarkBlockExtensionPlugin delayed toolbar", () => {
    const withFakeClock = (fn: () => void) => () => {
        vi.useFakeTimers();
        try {
            fn();
        }
        finally {
            vi.useRealTimers();
        }
    };
    const makeHarness = () => {
        const selection$ = new Subject<any>();
        const policyChanges$ = new Subject<void>();
        const readonlyChanges$ = new Subject<void>();
        const config = { enabled: true };
        const selectionValue = { current: null as any };
        const bookmarkBlock = {
            id: "bookmark-1",
            flavour: "bookmark",
            onDestroy$: new Subject<void>(),
        };
        const bookmarkSelection = {
            isInSameBlock: true,
            anchor: { type: "selected" },
            head: { type: "selected" },
            firstBlock: bookmarkBlock,
        };
        const bookmarkGapSelection = {
            isInSameBlock: true,
            anchor: { type: "gap", side: "after" },
            head: { type: "gap", side: "after" },
            firstBlock: bookmarkBlock,
        };
        const doc = {
            isReadonly: false,
            interaction: { get: () => config, policyChanges$ },
            subscribeReadonlyChange: (callback: () => void) => readonlyChanges$.subscribe(callback),
            selection: {
                selectionChange$: selection$,
                get value() {
                    return selectionValue.current;
                },
            },
            getBlockById: vi.fn().mockName("getBlockById").mockReturnValue(bookmarkBlock),
            overlayService: {
                createConnectedOverlay: vi.fn().mockName("createConnectedOverlay").mockReturnValue({
                    componentRef: {
                        setInput: vi.fn().mockName("setInput"),
                    },
                    overlayRef: {
                        dispose: vi.fn().mockName("dispose"),
                    },
                }),
            },
        };
        const plugin = new BookmarkBlockExtensionPlugin();
        (plugin as any).doc = doc;
        return { plugin, doc, selection$, selectionValue, bookmarkSelection, bookmarkGapSelection,
            config, policyChanges$, readonlyChanges$ };
    };

    it("cancels delayed toolbar open when selection is cleared", withFakeClock(() => {
        const { plugin, doc, selection$, selectionValue, bookmarkSelection } = makeHarness();
        plugin.init();

        selectionValue.current = bookmarkSelection;
        selection$.next(bookmarkSelection);
        vi.advanceTimersByTime(50);
        selectionValue.current = null;
        selection$.next(null);
        vi.advanceTimersByTime(250);

        expect(doc.overlayService.createConnectedOverlay).not.toHaveBeenCalled();
        plugin.destroy();
    }));

    it("opens toolbar for selected bookmark blocks", withFakeClock(() => {
        const { plugin, doc, selection$, selectionValue, bookmarkSelection } = makeHarness();
        plugin.init();

        selectionValue.current = bookmarkSelection;
        selection$.next(bookmarkSelection);
        vi.advanceTimersByTime(250);

        expect(doc.overlayService.createConnectedOverlay).toHaveBeenCalled();
        plugin.destroy();
    }));

    it("does not open when the captured bookmark block is stale", withFakeClock(() => {
        const { plugin, doc, selection$, selectionValue, bookmarkSelection } = makeHarness();
        plugin.init();

        selectionValue.current = bookmarkSelection;
        selection$.next(bookmarkSelection);
        doc.getBlockById.mockReturnValue({ ...bookmarkSelection.firstBlock });
        vi.advanceTimersByTime(250);

        expect(doc.overlayService.createConnectedOverlay).not.toHaveBeenCalled();
        plugin.destroy();
    }));

    it("cancels delayed toolbar open on destroy", withFakeClock(() => {
        const { plugin, doc, selection$, selectionValue, bookmarkSelection } = makeHarness();
        plugin.init();

        selectionValue.current = bookmarkSelection;
        selection$.next(bookmarkSelection);
        plugin.destroy();
        vi.advanceTimersByTime(250);

        expect(doc.overlayService.createConnectedOverlay).not.toHaveBeenCalled();
    }));

    it("does not open toolbar for bookmark gap cursor", withFakeClock(() => {
        const { plugin, doc, selection$, selectionValue, bookmarkGapSelection } = makeHarness();
        plugin.init();

        selectionValue.current = bookmarkGapSelection;
        selection$.next(bookmarkGapSelection);
        vi.advanceTimersByTime(250);

        expect(doc.overlayService.createConnectedOverlay).not.toHaveBeenCalled();
        plugin.destroy();
    }));

    it("disabled selection policy cancels creation and re-enabling waits for a new selection", withFakeClock(() => {
        const { plugin, doc, selection$, selectionValue, bookmarkSelection, config, policyChanges$ } = makeHarness();
        plugin.init();
        selectionValue.current = bookmarkSelection;
        selection$.next(bookmarkSelection);
        vi.advanceTimersByTime(50);
        config.enabled = false;
        policyChanges$.next();
        selection$.next(bookmarkSelection);
        vi.advanceTimersByTime(250);
        expect(doc.overlayService.createConnectedOverlay).not.toHaveBeenCalled();
        config.enabled = true;
        policyChanges$.next();
        vi.advanceTimersByTime(250);
        expect(doc.overlayService.createConnectedOverlay).not.toHaveBeenCalled();
        selection$.next(bookmarkSelection);
        vi.advanceTimersByTime(250);
        expect(doc.overlayService.createConnectedOverlay).toHaveBeenCalledTimes(1);
        plugin.destroy();
    }));

    it("closes an existing toolbar immediately when disabled", withFakeClock(() => {
        const { plugin, doc, selection$, selectionValue, bookmarkSelection, config, policyChanges$ } = makeHarness();
        plugin.init();
        selectionValue.current = bookmarkSelection;
        selection$.next(bookmarkSelection);
        vi.advanceTimersByTime(250);
        const overlay = (vi.mocked(doc.overlayService.createConnectedOverlay).mock.results.at(-1)?.value).overlayRef;
        config.enabled = false;
        policyChanges$.next();
        expect(overlay.dispose).toHaveBeenCalledTimes(1);
        plugin.destroy();
    }));

    it("rechecks policy and readonly before delayed creation", withFakeClock(() => {
        const { plugin, doc, selection$, selectionValue, bookmarkSelection, config } = makeHarness();
        plugin.init();
        selectionValue.current = bookmarkSelection;
        selection$.next(bookmarkSelection);
        config.enabled = false;
        vi.advanceTimersByTime(250);
        expect(doc.overlayService.createConnectedOverlay).not.toHaveBeenCalled();
        config.enabled = true;
        selection$.next(bookmarkSelection);
        doc.isReadonly = true;
        vi.advanceTimersByTime(250);
        expect(doc.overlayService.createConnectedOverlay).not.toHaveBeenCalled();
        plugin.destroy();
    }));

    it("readonly closes the toolbar even with an enabled override", withFakeClock(() => {
        const { plugin, doc, selection$, selectionValue, bookmarkSelection, readonlyChanges$ } = makeHarness();
        plugin.init();
        selectionValue.current = bookmarkSelection;
        selection$.next(bookmarkSelection);
        vi.advanceTimersByTime(250);
        const overlay = (vi.mocked(doc.overlayService.createConnectedOverlay).mock.results.at(-1)?.value).overlayRef;
        doc.isReadonly = true;
        readonlyChanges$.next();
        expect(overlay.dispose).toHaveBeenCalledTimes(1);
        plugin.destroy();
    }));
});
