import { Subject, take } from "rxjs";
import { BlockNodeType } from "../../framework";
import { FloatTextToolbarPlugin } from "./rich-text-toolbar";
import { TextMarkerPlugin } from "./text-marker-toolbar";
import { isFloatTextToolbarSelection } from "./selection";

describe("float text toolbar selection guard", () => {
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
    const makeTextSelection = () => {
        const hostElement = document.createElement("div");
        hostElement.getBoundingClientRect = () => ({
            left: 10,
            right: 110,
            top: 20,
            bottom: 40,
            width: 100,
            height: 20,
            x: 10,
            y: 20,
            toJSON: () => ({}),
        } as DOMRect);
        const block = {
            id: "p1",
            flavour: "paragraph",
            nodeType: BlockNodeType.editable,
            props: {},
            hostElement,
            textLength: 5,
            textDeltas: () => [{ insert: "hello" }],
        };
        return {
            collapsed: false,
            isAllSelected: false,
            isEmpty: false,
            isInSameBlock: true,
            start: { blockId: "p1", type: "text", offset: 0, block },
            end: { blockId: "p1", type: "text", offset: 2, block },
            firstBlock: block,
            lastBlock: block,
            getDirection: () => "forward",
        } as any;
    };

    const makeInlineEmbedSelection = (mixed = false) => {
        const selection = makeTextSelection();
        const block = selection.firstBlock;
        block.textLength = 3;
        block.textDeltas = () => [
            { insert: "前" },
            { insert: { image: "https://cdn.example.com/a.png" } },
            { insert: "后" },
        ];
        selection.start.offset = mixed ? 0 : 1;
        selection.end.offset = 2;
        return selection;
    };

    const makeTableCellSelection = () => ({
        collapsed: false,
        isAllSelected: false,
        isEmpty: false,
        isInSameBlock: false,
        start: { blockId: "cell-1", type: "table-cell", tableId: "table-1" },
        end: { blockId: "cell-4", type: "table-cell", tableId: "table-1" },
        firstBlock: { id: "cell-1", flavour: "table-cell" },
        lastBlock: { id: "cell-4", flavour: "table-cell" },
        getTableCellSelection: () => ({
            tableId: "table-1",
            anchorCellId: "cell-1",
            headCellId: "cell-4",
        }),
    } as any);

    const makeTableTextSelection = (sameCell = false) => {
        const table = { id: "table-1", flavour: "table" };
        const row = { id: "row-1", flavour: "table-row", parentBlock: table };
        const cell1 = { id: "cell-1", flavour: "table-cell", parentBlock: row };
        const cell2 = sameCell ? cell1 : { id: "cell-2", flavour: "table-cell", parentBlock: row };
        const p1 = { id: "cell-1-p", flavour: "paragraph", nodeType: BlockNodeType.editable, parentBlock: cell1 };
        const p2 = { id: "cell-2-p", flavour: "paragraph", nodeType: BlockNodeType.editable, parentBlock: cell2 };
        return {
            collapsed: false,
            isAllSelected: false,
            isEmpty: false,
            isInSameBlock: false,
            start: { blockId: p1.id, type: "text", offset: 0, block: p1 },
            end: { blockId: p2.id, type: "text", offset: 2, block: p2 },
            firstBlock: p1,
            lastBlock: p2,
            getDirection: () => "forward",
        } as any;
    };

    const makeBoundarySelection = () => ({
        collapsed: false,
        isAllSelected: false,
        isEmpty: false,
        isInSameBlock: false,
        start: { blockId: "callout-1", type: "boundary", index: 0 },
        end: { blockId: "callout-1", type: "boundary", index: 2 },
        firstBlock: { id: "p1", flavour: "paragraph" },
        lastBlock: { id: "p2", flavour: "paragraph" },
    } as any);

    const makeGapSelection = () => ({
        collapsed: true,
        isAllSelected: false,
        isEmpty: false,
        isInSameBlock: true,
        start: { blockId: "table-1", type: "gap", side: "after" },
        end: { blockId: "table-1", type: "gap", side: "after" },
        firstBlock: { id: "table-1", flavour: "table" },
        lastBlock: { id: "table-1", flavour: "table" },
    } as any);

    const makeDoc = (selectionValue: any, selectionRects: DOMRect[] | null = [{
            left: 12,
            right: 80,
            top: 24,
            bottom: 38,
            width: 68,
            height: 14,
            x: 12,
            y: 24,
            toJSON: () => ({}),
        } as DOMRect]) => {
        const selection$ = new Subject<any>();
        const nextSelection$ = new Subject<any>();
        const dragState$ = new Subject<string>();
        const removeEvent = vi.fn().mockName("removeEvent");
        const readonlySub = {
            unsubscribe: vi.fn().mockName("unsubscribeReadonly"),
        };
        const overlayRef = {
            dispose: vi.fn().mockName("dispose"),
        };
        const componentRef = {
            setInput: vi.fn().mockName("setInput"),
            instance: {
                onExtraItemClick: new Subject<any>(),
            },
            changeDetectorRef: {
                markForCheck: vi.fn().mockName("markForCheck"),
            },
        };
        const getSelectionRects = vi.fn().mockName("getSelectionRects").mockReturnValue(selectionRects);
        const scrollContainer = document.createElement("div");
        scrollContainer.getBoundingClientRect = () => ({
            left: 0,
            right: 500,
            top: 0,
            bottom: 500,
            width: 500,
            height: 500,
            x: 0,
            y: 0,
            toJSON: () => ({}),
        } as DOMRect);
        const doc = {
            isReadonly: false,
            onDestroy$: new Subject<void>(),
            dragController: { state$: dragState$ },
            scrollContainer,
            selection: {
                get value() {
                    return selectionValue.current;
                },
                changeObserve: () => selection$,
                nextChangeObserve: () => nextSelection$,
                getSelectionRects,
            },
            overlayService: {
                createConnectedOverlay: vi.fn().mockName("createConnectedOverlay").mockImplementation((_params: unknown, close$: Subject<any>, onDestroy?: () => void) => {
                    close$.pipe(take(1)).subscribe(() => {
                        onDestroy?.();
                        overlayRef.dispose();
                    });
                    return { componentRef, overlayRef };
                }),
                channelDismissed$: new Subject(),
                hasActiveChannel: vi.fn().mockName("hasActiveChannel").mockReturnValue(false),
                dismissChannel: vi.fn().mockName("dismissChannel"),
            },
            event: {
                add: vi.fn().mockName("add").mockReturnValue(removeEvent),
            },
            subscribeReadonlyChange: vi.fn().mockName("subscribeReadonlyChange").mockReturnValue(readonlySub),
            readonlyManager: {
                isSelectionReadonly: vi.fn().mockName("isSelectionReadonly").mockReturnValue(false),
            },
            queryBlocksBetween: vi.fn().mockName("queryBlocksBetween").mockImplementation(() => [selectionValue.current.firstBlock.id]),
            getBlockById: vi.fn().mockName("getBlockById").mockImplementation(() => selectionValue.current.firstBlock),
            isEditable: vi.fn().mockName("isEditable").mockReturnValue(true),
        };
        return { doc, selection$, dragState$, overlayRef, getSelectionRects, removeEvent, readonlySub };
    };

    it("accepts only real text-range selections", () => {
        expect(isFloatTextToolbarSelection(makeTextSelection())).toBe(true);
        expect(isFloatTextToolbarSelection(makeInlineEmbedSelection())).toBe(false);
        expect(isFloatTextToolbarSelection(makeInlineEmbedSelection(true))).toBe(true);
        expect(isFloatTextToolbarSelection(makeTableCellSelection())).toBe(false);
        expect(isFloatTextToolbarSelection(makeBoundarySelection())).toBe(false);
        expect(isFloatTextToolbarSelection(makeGapSelection())).toBe(false);
    });

    it("rejects text-shaped selections that cross table cells", () => {
        expect(isFloatTextToolbarSelection(makeTableTextSelection(false))).toBe(false);
    });

    it("keeps text toolbar support inside one table cell", () => {
        expect(isFloatTextToolbarSelection(makeTableTextSelection(true))).toBe(true);
    });

    it("does not open rich text toolbar for table-cell selections", withFakeClock(() => {
        const selectionValue = { current: makeTableCellSelection() };
        const { doc, selection$, getSelectionRects } = makeDoc(selectionValue);
        const plugin = new FloatTextToolbarPlugin();
        (plugin as any).doc = doc;

        plugin.init();
        selection$.next(selectionValue.current);
        vi.advanceTimersByTime(351);

        expect(doc.overlayService.createConnectedOverlay).not.toHaveBeenCalled();
        expect(getSelectionRects).not.toHaveBeenCalled();
        plugin.destroy();
    }));

    it("does not open rich text toolbar for an inline-image-only range", withFakeClock(() => {
        const selectionValue = { current: makeInlineEmbedSelection() };
        const { doc, selection$, getSelectionRects } = makeDoc(selectionValue);
        const plugin = new FloatTextToolbarPlugin();
        (plugin as any).doc = doc;

        plugin.init();
        selection$.next(selectionValue.current);
        vi.advanceTimersByTime(351);

        expect(doc.overlayService.createConnectedOverlay).not.toHaveBeenCalled();
        expect(getSelectionRects).not.toHaveBeenCalled();
        plugin.destroy();
    }));

    it("closes an existing rich text toolbar when selection becomes table-cell", withFakeClock(() => {
        const selectionValue = { current: makeTableCellSelection() };
        const { doc, selection$, overlayRef, getSelectionRects } = makeDoc(selectionValue);
        const plugin = new FloatTextToolbarPlugin();
        (plugin as any).doc = doc;
        (plugin as any).toolbarOvr = overlayRef;

        plugin.init();
        selection$.next(selectionValue.current);
        vi.advanceTimersByTime(351);

        expect(overlayRef.dispose).toHaveBeenCalled();
        expect(doc.overlayService.createConnectedOverlay).not.toHaveBeenCalled();
        expect(getSelectionRects).not.toHaveBeenCalled();
        plugin.destroy();
    }));

    it("still opens rich text toolbar for text-range selections", withFakeClock(() => {
        const selectionValue = { current: makeTextSelection() };
        const { doc, selection$, getSelectionRects } = makeDoc(selectionValue);
        const plugin = new FloatTextToolbarPlugin();
        (plugin as any).doc = doc;

        plugin.init();
        selection$.next(selectionValue.current);
        vi.advanceTimersByTime(351);

        expect(doc.overlayService.createConnectedOverlay).toHaveBeenCalled();
        expect(getSelectionRects).toHaveBeenCalled();
        plugin.destroy();
    }));

    it("does not open rich text toolbar for a readonly text selection", withFakeClock(() => {
        const selectionValue = { current: makeTextSelection() };
        const { doc, selection$, getSelectionRects } = makeDoc(selectionValue);
        doc.readonlyManager.isSelectionReadonly.mockReturnValue(true);
        const plugin = new FloatTextToolbarPlugin();
        (plugin as any).doc = doc;

        plugin.init();
        selection$.next(selectionValue.current);
        vi.advanceTimersByTime(351);

        expect(doc.overlayService.createConnectedOverlay).not.toHaveBeenCalled();
        expect(getSelectionRects).not.toHaveBeenCalled();
        plugin.destroy();
    }));

    it("does not open rich text toolbar when a text selection has no DOM rect", withFakeClock(() => {
        const selectionValue = { current: makeTextSelection() };
        const { doc, selection$, getSelectionRects } = makeDoc(selectionValue, null);
        const plugin = new FloatTextToolbarPlugin();
        (plugin as any).doc = doc;

        plugin.init();
        selection$.next(selectionValue.current);
        vi.advanceTimersByTime(351);

        expect(doc.overlayService.createConnectedOverlay).not.toHaveBeenCalled();
        expect(getSelectionRects).toHaveBeenCalled();
        plugin.destroy();
    }));

    it("does not open rich text toolbar for stale text selections", withFakeClock(() => {
        const selectionValue = { current: makeTextSelection() };
        const { doc, selection$, getSelectionRects } = makeDoc(selectionValue);
        doc.getBlockById.mockImplementation(() => {
            throw new Error("missing");
        });
        const visible = vi.fn().mockName("visible").mockReturnValue(true);
        const plugin = new FloatTextToolbarPlugin({
            extraItems: [{ name: "x", value: true, visible }],
        });
        (plugin as any).doc = doc;

        plugin.init();
        selection$.next(selectionValue.current);
        vi.advanceTimersByTime(351);

        expect(doc.overlayService.createConnectedOverlay).not.toHaveBeenCalled();
        expect(getSelectionRects).not.toHaveBeenCalled();
        expect(visible).not.toHaveBeenCalled();
        plugin.destroy();
    }));

    it("tears down rich text toolbar observers on destroy", withFakeClock(() => {
        const selectionValue = { current: makeTextSelection() };
        const { doc, selection$, dragState$, overlayRef, getSelectionRects } = makeDoc(selectionValue);
        const plugin = new FloatTextToolbarPlugin();
        (plugin as any).doc = doc;

        plugin.init();
        plugin.destroy();

        selection$.next(selectionValue.current);
        vi.advanceTimersByTime(351);
        expect(doc.overlayService.createConnectedOverlay).not.toHaveBeenCalled();
        expect(getSelectionRects).not.toHaveBeenCalled();

        (plugin as any).toolbarOvr = overlayRef;
        dragState$.next("dragging");
        expect(overlayRef.dispose).not.toHaveBeenCalled();
    }));

    it("does not open marker toolbar for table-cell selections", () => {
        const selectionValue = { current: makeTableCellSelection() };
        const { doc, getSelectionRects } = makeDoc(selectionValue);
        const plugin = new TextMarkerPlugin(["paragraph"]);
        (plugin as any).doc = doc;

        plugin.init();
        plugin.onSelectEnd();

        expect(doc.overlayService.createConnectedOverlay).not.toHaveBeenCalled();
        expect(getSelectionRects).not.toHaveBeenCalled();
        plugin.destroy();
    });

    it("does not open marker toolbar for stale text selections", () => {
        const selectionValue = { current: makeTextSelection() };
        const { doc, getSelectionRects } = makeDoc(selectionValue);
        doc.getBlockById.mockImplementation(() => {
            throw new Error("missing");
        });
        const plugin = new TextMarkerPlugin(["paragraph"]);
        (plugin as any).doc = doc;

        plugin.init();
        plugin.onSelectEnd();

        expect(doc.overlayService.createConnectedOverlay).not.toHaveBeenCalled();
        expect(getSelectionRects).not.toHaveBeenCalled();
        plugin.destroy();
    });

    it("tears down marker toolbar event and readonly observers on destroy", () => {
        const selectionValue = { current: makeTextSelection() };
        const { doc, removeEvent, readonlySub } = makeDoc(selectionValue);
        const plugin = new TextMarkerPlugin(["paragraph"]);
        (plugin as any).doc = doc;

        plugin.init();
        plugin.destroy();

        expect(removeEvent).toHaveBeenCalledTimes(2);
        expect(readonlySub.unsubscribe).toHaveBeenCalledTimes(1);
    });
});
