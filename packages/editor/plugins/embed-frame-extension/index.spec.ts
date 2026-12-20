import { Subject } from "rxjs";
import { EmbedFrameExtensionPlugin } from "./index";

describe("EmbedFrameExtensionPlugin delayed toolbar", () => {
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
        const config = { enabled: true };
        const policyChanges$ = new Subject<void>();
        const readonlyChanges$ = new Subject<boolean>();
        const selectionValue = { current: null as any };
        const frameBlock = {
            isReadonly: false,
            id: "embed-1",
            flavour: "customembed",
            onDestroy$: new Subject<void>(),
        };
        const frameSelection = {
            isInSameBlock: true,
            anchor: { type: "selected" },
            head: { type: "selected" },
            firstBlock: frameBlock,
        };
        const frameGapSelection = {
            isInSameBlock: true,
            anchor: { type: "gap", side: "after" },
            head: { type: "gap", side: "after" },
            firstBlock: frameBlock,
        };
        const doc = {
            interaction: { get: () => config, policyChanges$ },
            subscribeReadonlyChange: (callback: (readonly: boolean) => void) => readonlyChanges$.subscribe(callback),
            selection: {
                selectionChange$: selection$,
                get value() {
                    return selectionValue.current;
                },
            },
            getBlockById: vi.fn().mockName("getBlockById").mockReturnValue(frameBlock),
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
        const plugin = new EmbedFrameExtensionPlugin();
        (plugin as any).doc = doc;
        return { plugin, doc, selection$, selectionValue, frameSelection, frameGapSelection, config, policyChanges$, readonlyChanges$, frameBlock };
    };

    it("cancels delayed toolbar open when selection is cleared", withFakeClock(() => {
        const { plugin, doc, selection$, selectionValue, frameSelection } = makeHarness();
        plugin.init();

        selectionValue.current = frameSelection;
        selection$.next(frameSelection);
        vi.advanceTimersByTime(50);
        selectionValue.current = null;
        selection$.next(null);
        vi.advanceTimersByTime(250);

        expect(doc.overlayService.createConnectedOverlay).not.toHaveBeenCalled();
        plugin.destroy();
    }));

    it("opens toolbar for selected embed blocks", withFakeClock(() => {
        const { plugin, doc, selection$, selectionValue, frameSelection } = makeHarness();
        plugin.init();

        selectionValue.current = frameSelection;
        selection$.next(frameSelection);
        vi.advanceTimersByTime(250);

        expect(doc.overlayService.createConnectedOverlay).toHaveBeenCalled();
        plugin.destroy();
    }));

    it("does not open when the captured embed block is stale", withFakeClock(() => {
        const { plugin, doc, selection$, selectionValue, frameSelection } = makeHarness();
        plugin.init();

        selectionValue.current = frameSelection;
        selection$.next(frameSelection);
        doc.getBlockById.mockReturnValue({ ...frameSelection.firstBlock });
        vi.advanceTimersByTime(250);

        expect(doc.overlayService.createConnectedOverlay).not.toHaveBeenCalled();
        plugin.destroy();
    }));

    it("cancels delayed toolbar open on destroy", withFakeClock(() => {
        const { plugin, doc, selection$, selectionValue, frameSelection } = makeHarness();
        plugin.init();

        selectionValue.current = frameSelection;
        selection$.next(frameSelection);
        plugin.destroy();
        vi.advanceTimersByTime(250);

        expect(doc.overlayService.createConnectedOverlay).not.toHaveBeenCalled();
    }));

    it("does not open toolbar for embed gap cursor", withFakeClock(() => {
        const { plugin, doc, selection$, selectionValue, frameGapSelection } = makeHarness();
        plugin.init();

        selectionValue.current = frameGapSelection;
        selection$.next(frameGapSelection);
        vi.advanceTimersByTime(250);

        expect(doc.overlayService.createConnectedOverlay).not.toHaveBeenCalled();
        plugin.destroy();
    }));
    it("disabling cancels a delayed edit toolbar and does not revive it on re-enable", withFakeClock(() => {
        const h = makeHarness();
        h.plugin.init();
        h.selectionValue.current = h.frameSelection;
        h.selection$.next(h.frameSelection);
        vi.advanceTimersByTime(50);
        h.config.enabled = false;
        h.policyChanges$.next();
        h.config.enabled = true;
        h.policyChanges$.next();
        vi.advanceTimersByTime(250);
        expect(h.doc.overlayService.createConnectedOverlay).not.toHaveBeenCalled();
        h.selection$.next(h.frameSelection);
        vi.advanceTimersByTime(250);
        expect(h.doc.overlayService.createConnectedOverlay).toHaveBeenCalledTimes(1);
        h.plugin.destroy();
    }));

    it("closes the open edit toolbar when disabled and rechecks before opening", withFakeClock(() => {
        const h = makeHarness();
        h.plugin.init();
        h.selectionValue.current = h.frameSelection;
        h.selection$.next(h.frameSelection);
        vi.advanceTimersByTime(250);
        const ref = (vi.mocked(h.doc.overlayService.createConnectedOverlay).mock.results.at(-1)?.value).overlayRef;
        h.config.enabled = false;
        h.policyChanges$.next();
        expect(ref.dispose).toHaveBeenCalledTimes(1);
        h.selection$.next(h.frameSelection);
        vi.advanceTimersByTime(250);
        expect(h.doc.overlayService.createConnectedOverlay).toHaveBeenCalledTimes(1);
        h.config.enabled = true;
        h.policyChanges$.next();
        h.selection$.next(h.frameSelection);
        h.config.enabled = false;
        vi.advanceTimersByTime(250);
        expect(h.doc.overlayService.createConnectedOverlay).toHaveBeenCalledTimes(1);
        h.plugin.destroy();
    }));

    it("preserves reading actions for readonly embeds even when editing tools are disabled", withFakeClock(() => {
        const h = makeHarness();
        h.config.enabled = false;
        h.frameBlock.isReadonly = true;
        h.plugin.init();
        h.selectionValue.current = h.frameSelection;
        h.selection$.next(h.frameSelection);
        vi.advanceTimersByTime(250);
        const overlaySpy = vi.mocked(h.doc.overlayService.createConnectedOverlay);
        const call = overlaySpy.mock.lastCall!;
        expect(call[0].allowReadonly).toBe(true);
        h.config.enabled = true;
        h.policyChanges$.next();
        h.config.enabled = false;
        h.policyChanges$.next();
        expect(overlaySpy.mock.results.at(-1)!.value.overlayRef.dispose).not.toHaveBeenCalled();
        h.plugin.destroy();
    }));

    it("discards the old edit overlay on readonly transition and reopens with reading permissions", withFakeClock(() => {
        const h = makeHarness();
        h.plugin.init();
        h.selectionValue.current = h.frameSelection;
        h.selection$.next(h.frameSelection);
        vi.advanceTimersByTime(250);
        const ref = (vi.mocked(h.doc.overlayService.createConnectedOverlay).mock.results.at(-1)?.value).overlayRef;
        h.frameBlock.isReadonly = true;
        h.readonlyChanges$.next(true);
        expect(ref.dispose).toHaveBeenCalledTimes(1);
        h.config.enabled = false;
        h.policyChanges$.next();
        vi.advanceTimersByTime(250);
        expect(h.doc.overlayService.createConnectedOverlay).toHaveBeenCalledTimes(2);
        expect(vi.mocked(h.doc.overlayService.createConnectedOverlay).mock.lastCall![0].allowReadonly).toBe(true);
        h.plugin.destroy();
    }));

});
