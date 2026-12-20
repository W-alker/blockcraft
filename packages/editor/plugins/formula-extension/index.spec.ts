import { Subject } from "rxjs";
import { BlockNodeType, EditableBlockComponent, INLINE_ELEMENT_TAG } from "../../framework";
import { FormulaBlockExtensionPlugin } from "./index";

describe("FormulaBlockExtensionPlugin inline range handling", () => {
    const createInlineFormula = () => {
        const blockHost = document.createElement("p");
        blockHost.setAttribute("data-block-id", "p1");
        blockHost.setAttribute("data-formula-extension-test", "true");
        const cElement = document.createElement(INLINE_ELEMENT_TAG);
        const formula = document.createElement("span");
        formula.className = "inline-formula";
        formula.setAttribute("data-latex", "x");
        cElement.appendChild(formula);
        blockHost.appendChild(cElement);
        document.body.appendChild(blockHost);
        return { blockHost, formula };
    };

    afterEach(() => {
        document.body.querySelectorAll("[data-formula-extension-test]").forEach(el => el.remove());
    });

    it("normalizes an embed range through model endpoints instead of the legacy manager facade", () => {
        const { blockHost, formula } = createInlineFormula();
        const block = Object.create(EditableBlockComponent.prototype) as EditableBlockComponent;
        Object.assign(block as any, {
            _native: { id: "p1", flavour: "paragraph", nodeType: BlockNodeType.editable },
            _containerElement: blockHost,
            _runtime: {
                mapper: {
                    domPointToModelPoint: vi.fn().mockName("domPointToModelPoint").mockReturnValue(0),
                },
            },
            hostElement: blockHost,
        });
        const normalizeRangeSpy = vi.fn().mockName("normalizeRange").mockImplementation(() => {
            throw new Error("legacy facade used");
        });
        const plugin = new FormulaBlockExtensionPlugin();
        (plugin as any).doc = {
            getBlockById: vi.fn().mockName("getBlockById").mockReturnValue(block),
            selection: { normalizeRange: normalizeRangeSpy },
        };

        const endpoints = plugin.getEmbedRange(formula);

        expect(endpoints.start).toEqual(expect.objectContaining({
            blockId: "p1",
            type: "text",
            offset: 0,
        }));
        expect(normalizeRangeSpy).not.toHaveBeenCalled();
    });

    it("closes inline editing without mutating data when the embed range cannot normalize", () => {
        const { formula } = createInlineFormula();
        const confirm = new Subject<string>();
        const componentRef = {
            setInput: vi.fn().mockName("setInput"),
            instance: { confirm },
        };
        const block = {
            id: "p1",
            applyDeltaOperations: vi.fn().mockName("applyDeltaOperations"),
        };
        const doc = {
            isReadonly: false,
            getBlockById: vi.fn().mockName("getBlockById").mockReturnValue(block),
            isEditable: vi.fn().mockName("isEditable").mockReturnValue(true),
            selection: {
                setCursorAt: vi.fn().mockName("setCursorAt"),
            },
            overlayService: {
                createConnectedOverlay: vi.fn().mockName("createConnectedOverlay").mockReturnValue({ componentRef }),
            },
            subscribeReadonlyChange: vi.fn().mockName("subscribeReadonlyChange"),
        };
        const plugin = new FormulaBlockExtensionPlugin();
        (plugin as any).doc = doc;
        vi.spyOn(plugin, "getEmbedRange").mockImplementation(() => {
            throw new Error("stale formula node");
        });

        const consumed = plugin.onInlineClick({
            getDefaultEvent: () => ({ target: formula }),
        } as any);
        expect(consumed).toBe(true);
        expect(formula.classList.contains("editing")).toBe(true);

        confirm.next("y");

        expect(block.applyDeltaOperations).not.toHaveBeenCalled();
        expect(doc.selection.setCursorAt).not.toHaveBeenCalled();
        expect(formula.classList.contains("editing")).toBe(false);
    });

    it("does not start inline editing when the formula block is stale", () => {
        const { formula } = createInlineFormula();
        const doc = {
            isReadonly: false,
            getBlockById: vi.fn().mockName("getBlockById").mockImplementation(() => {
                throw new Error("missing");
            }),
            isEditable: vi.fn().mockName("isEditable").mockReturnValue(true),
            overlayService: {
                createConnectedOverlay: vi.fn().mockName("createConnectedOverlay"),
            },
            subscribeReadonlyChange: vi.fn().mockName("subscribeReadonlyChange"),
        };
        const plugin = new FormulaBlockExtensionPlugin();
        (plugin as any).doc = doc;

        expect(() => plugin.onInlineClick({
            getDefaultEvent: () => ({ target: formula }),
        } as any)).not.toThrow();

        expect(doc.overlayService.createConnectedOverlay).not.toHaveBeenCalled();
    });

    it("does not mutate inline formula data when the block is stale before confirm", () => {
        const { formula } = createInlineFormula();
        const confirm = new Subject<string>();
        const componentRef = {
            setInput: vi.fn().mockName("setInput"),
            instance: { confirm },
        };
        const block = {
            id: "p1",
            applyDeltaOperations: vi.fn().mockName("applyDeltaOperations"),
        };
        const doc = {
            isReadonly: false,
            getBlockById: vi.fn().mockName("getBlockById").mockReturnValue(block),
            isEditable: vi.fn().mockName("isEditable").mockReturnValue(true),
            selection: {
                setCursorAt: vi.fn().mockName("setCursorAt"),
            },
            overlayService: {
                createConnectedOverlay: vi.fn().mockName("createConnectedOverlay").mockReturnValue({ componentRef }),
            },
            subscribeReadonlyChange: vi.fn().mockName("subscribeReadonlyChange"),
        };
        const plugin = new FormulaBlockExtensionPlugin();
        (plugin as any).doc = doc;
        vi.spyOn(plugin, "getEmbedRange").mockReturnValue({
            start: { blockId: "p1", type: "text", offset: 0, block: block as any },
            end: { blockId: "p1", type: "text", offset: 0, block: block as any },
        });

        plugin.onInlineClick({
            getDefaultEvent: () => ({ target: formula }),
        } as any);
        doc.getBlockById.mockImplementation(() => {
            throw new Error("missing");
        });
        confirm.next("y");

        expect(block.applyDeltaOperations).not.toHaveBeenCalled();
        expect(doc.selection.setCursorAt).not.toHaveBeenCalled();
        expect(formula.classList.contains("editing")).toBe(false);
    });

    it("tears down readonly observer on destroy", () => {
        const readonlySub = {
            unsubscribe: vi.fn().mockName("unsubscribe"),
        };
        const plugin = new FormulaBlockExtensionPlugin();
        (plugin as any).doc = {
            subscribeReadonlyChange: vi.fn().mockName("subscribeReadonlyChange").mockReturnValue(readonlySub),
        };

        plugin.init();
        plugin.destroy();

        expect(readonlySub.unsubscribe).toHaveBeenCalledTimes(1);
    });

    it("does not restore cursor when the inline formula block is deleted before animation frame", () => {
        const { formula } = createInlineFormula();
        const confirm = new Subject<string>();
        const componentRef = {
            setInput: vi.fn().mockName("setInput"),
            instance: { confirm },
        };
        const block = {
            id: "p1",
            applyDeltaOperations: vi.fn().mockName("applyDeltaOperations"),
        };
        const doc = {
            isReadonly: false,
            getBlockById: vi.fn().mockName("getBlockById").mockReturnValue(block),
            isEditable: vi.fn().mockName("isEditable").mockReturnValue(true),
            selection: {
                setCursorAt: vi.fn().mockName("setCursorAt"),
            },
            overlayService: {
                createConnectedOverlay: vi.fn().mockName("createConnectedOverlay").mockReturnValue({ componentRef }),
            },
            subscribeReadonlyChange: vi.fn().mockName("subscribeReadonlyChange"),
        };
        vi.spyOn(window, "requestAnimationFrame").mockImplementation((callback: FrameRequestCallback) => {
            doc.getBlockById.mockImplementation(() => {
                throw new Error("Block not found: p1");
            });
            callback(0);
            return 0;
        });
        const plugin = new FormulaBlockExtensionPlugin();
        (plugin as any).doc = doc;
        vi.spyOn(plugin, "getEmbedRange").mockReturnValue({
            start: { blockId: "p1", type: "text", offset: 0, block: block as any },
            end: { blockId: "p1", type: "text", offset: 0, block: block as any },
        });

        plugin.onInlineClick({
            getDefaultEvent: () => ({ target: formula }),
        } as any);
        confirm.next("y");

        expect(block.applyDeltaOperations).toHaveBeenCalled();
        expect(doc.selection.setCursorAt).not.toHaveBeenCalled();
    });
});

describe("FormulaBlockExtensionPlugin block hit area", () => {
    const makeHarness = () => {
        const readonlyStateChange$ = new Subject<void>();
        const hostElement = document.createElement("div");
        hostElement.setAttribute("data-block-id", "formula-1");
        hostElement.setAttribute("data-formula-block-click-test", "true");
        const content = document.createElement("div");
        content.className = "formula-block-container";
        const display = document.createElement("div");
        display.className = "formula-display";
        content.appendChild(display);
        hostElement.appendChild(content);
        document.body.appendChild(hostElement);

        const confirm = new Subject<string>();
        const componentRef = {
            setInput: vi.fn().mockName("setInput"),
            instance: { confirm },
        };
        const block = {
            id: "formula-1",
            flavour: "formula",
            hostElement,
            updateProps: vi.fn().mockName("updateProps"),
        };
        const doc = {
            isReadonly: false,
            getBlockById: vi.fn().mockName("getBlockById").mockReturnValue(block),
            subscribeReadonlyChange: vi.fn().mockName("subscribeReadonlyChange"),
            readonlyManager: {
                stateChange$: readonlyStateChange$,
                isReadonly: vi.fn().mockName("isReadonly").mockReturnValue(false),
            },
            overlayService: {
                createConnectedOverlay: vi.fn().mockName("createConnectedOverlay").mockReturnValue({ componentRef }),
            },
        };
        const plugin = new FormulaBlockExtensionPlugin();
        (plugin as any).doc = doc;
        return { plugin, doc, block, readonlyStateChange$, hostElement, display };
    };

    afterEach(() => {
        document.body.querySelectorAll("[data-formula-block-click-test]").forEach(el => el.remove());
    });

    it("opens formula block editing from the rendered formula content", () => {
        const { plugin, doc, block, display } = makeHarness();

        const consumed = plugin.onBlockClick({
            getDefaultEvent: () => ({ target: display }),
        } as any);

        expect(consumed).toBe(true);
        expect(block.hostElement.classList.contains("editing")).toBe(true);
        expect(doc.overlayService.createConnectedOverlay).toHaveBeenCalled();
    });

    it("does not open formula block editing when the block is stale", () => {
        const { plugin, doc, block, display } = makeHarness();
        doc.getBlockById.mockImplementation(() => {
            throw new Error("missing");
        });

        expect(() => plugin.onBlockClick({
            getDefaultEvent: () => ({ target: display }),
        } as any)).not.toThrow();

        expect(block.hostElement.classList.contains("editing")).toBe(false);
        expect(doc.overlayService.createConnectedOverlay).not.toHaveBeenCalled();
    });

    it("does not update formula block props when the block is stale before confirm", () => {
        const { plugin, doc, block, display } = makeHarness();
        plugin.onBlockClick({
            getDefaultEvent: () => ({ target: display }),
        } as any);
        doc.getBlockById.mockImplementation(() => {
            throw new Error("missing");
        });

        const confirm = (vi.mocked(doc.overlayService.createConnectedOverlay).mock.results.at(-1)?.value).componentRef.instance.confirm;
        confirm.next("y");

        expect(block.updateProps).not.toHaveBeenCalled();
        expect(block.hostElement.classList.contains("editing")).toBe(false);
    });

    it("ignores formula block host whitespace so gap selection can handle it", () => {
        const { plugin, doc, block, hostElement } = makeHarness();

        const consumed = plugin.onBlockClick({
            getDefaultEvent: () => ({ target: hostElement }),
        } as any);

        expect(consumed).toBeUndefined();
        expect(block.hostElement.classList.contains("editing")).toBe(false);
        expect(doc.overlayService.createConnectedOverlay).not.toHaveBeenCalled();
    });

    it("closes block editing before querying readonly state for a removed formula block", () => {
        const { plugin, doc, block, readonlyStateChange$, display } = makeHarness();
        plugin.init();
        plugin.onBlockClick({
            getDefaultEvent: () => ({ target: display }),
        } as any);

        doc.readonlyManager.isReadonly.mockClear();
        doc.getBlockById.mockImplementation(() => {
            throw new Error("Block not found: formula-1");
        });
        doc.readonlyManager.isReadonly.mockImplementation(() => {
            throw new Error("readonly lookup received a removed block");
        });

        expect(() => readonlyStateChange$.next()).not.toThrow();
        expect(doc.readonlyManager.isReadonly).not.toHaveBeenCalled();
        expect(block.hostElement.classList.contains("editing")).toBe(false);
        plugin.destroy();
    });
});
