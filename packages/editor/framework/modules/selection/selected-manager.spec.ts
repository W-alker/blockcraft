import { BlockNodeType, InlineRuntime, } from "../../block-std";
import { withDefaultEmbedConverters } from "../../../embeds";
import { BlockSelection } from "./blockSelection";
import { SelectionSelectedManager } from "./selected-manager";

describe("SelectionSelectedManager", () => {
    it("retains native-blur presentation and releases it without rewriting selection", () => {
        const hostElement = document.createElement("div");
        const manager = new SelectionSelectedManager({ getBlockById: () => ({
                id: "shape", nodeType: BlockNodeType.block, hostElement,
            }) } as any);
        const selection = { getBoundarySelectedChildIds: () => ["shape"] } as any;
        manager.setSelected(selection);
        const release = manager.retainPresentation(selection);
        manager.setSelected(null);
        expect(hostElement.classList.contains("selected")).toBe(true);
        release();
        expect(hostElement.classList.contains("selected")).toBe(false);
        release();
        expect(hostElement.classList.contains("selected")).toBe(false);
    });

    it("new editor intent invalidates retained presentation even before its owner releases", () => {
        const hostElement = document.createElement("div");
        const manager = new SelectionSelectedManager({ getBlockById: () => ({
                id: "shape", nodeType: BlockNodeType.block, hostElement,
            }) } as any);
        const whole = { getBoundarySelectedChildIds: () => ["shape"] } as any;
        manager.setSelected(whole);
        const release = manager.retainPresentation(whole);
        manager.setSelected(null);
        manager.setSelected({ getBoundarySelectedChildIds: () => [] } as any);
        expect(hostElement.classList.contains("selected")).toBe(false);
        manager.setSelected(null);
        expect(hostElement.classList.contains("selected")).toBe(false);
        manager.setSelected(whole);
        release();
        expect(hostElement.classList.contains("selected")).toBe(true);
    });

    it("reconciles stable selection classes without toggling unchanged blocks", () => {
        const tableClassList = {
            add: vi.fn().mockName("table.add"),
            remove: vi.fn().mockName("table.remove"),
        };
        const p1ClassList = {
            add: vi.fn().mockName("p1.add"),
            remove: vi.fn().mockName("p1.remove"),
        };
        const p2ClassList = {
            add: vi.fn().mockName("p2.add"),
            remove: vi.fn().mockName("p2.remove"),
        };
        const blocks: Record<string, any> = {
            table: {
                id: "table",
                nodeType: BlockNodeType.block,
                hostElement: { classList: tableClassList },
            },
            p1: {
                id: "p1",
                nodeType: BlockNodeType.editable,
                hostElement: { classList: p1ClassList },
            },
            p2: {
                id: "p2",
                nodeType: BlockNodeType.editable,
                hostElement: { classList: p2ClassList },
            },
        };
        const manager = new SelectionSelectedManager({
            getBlockById: (id: string) => blocks[id],
        } as any);
        const selectionFor = (ids: string[]) => ({
            getBoundarySelectedChildIds: () => ids,
        });

        manager.setSelected(selectionFor(["table", "p1"]) as any);

        expect(tableClassList.add).toHaveBeenCalledTimes(1);

        expect(tableClassList.add).toHaveBeenCalledWith("selected");
        expect(p1ClassList.add).toHaveBeenCalledTimes(1);
        expect(p1ClassList.add).toHaveBeenCalledWith("focused");
        tableClassList.add.mockClear();
        tableClassList.remove.mockClear();
        p1ClassList.add.mockClear();
        p1ClassList.remove.mockClear();

        manager.setSelected(selectionFor(["table", "p1"]) as any);

        expect(tableClassList.add).not.toHaveBeenCalled();
        expect(tableClassList.remove).not.toHaveBeenCalled();
        expect(p1ClassList.add).not.toHaveBeenCalled();
        expect(p1ClassList.remove).not.toHaveBeenCalled();

        manager.setSelected(selectionFor(["table", "p2"]) as any);

        expect(tableClassList.add).not.toHaveBeenCalled();
        expect(tableClassList.remove).not.toHaveBeenCalled();
        expect(p1ClassList.remove).toHaveBeenCalledTimes(1);
        expect(p1ClassList.remove).toHaveBeenCalledWith("focused");
        expect(p2ClassList.add).toHaveBeenCalledTimes(1);
        expect(p2ClassList.add).toHaveBeenCalledWith("focused");
    });

    it("marks a selected editable WordArt block as focused", () => {
        const hostElement = document.createElement("div");
        hostElement.className = "word-art-block";
        const block = {
            id: "word-art-1",
            flavour: "word-art",
            nodeType: BlockNodeType.editable,
            hostElement,
        };
        const manager = new SelectionSelectedManager({
            getBlockById: () => block,
        } as any);

        manager.setSelected({
            start: { blockId: block.id, type: "selected" },
            end: { blockId: block.id, type: "selected" },
            collapsed: false,
            getBoundarySelectedChildIds: () => [block.id],
        } as any);

        expect(hostElement.classList.contains("focused")).toBe(true);
        expect(hostElement.classList.contains("selected")).toBe(false);
    });

    it("keeps one editable surface focused for a same-block text range", () => {
        const hostElement = document.createElement("div");
        const block = {
            id: "code-1",
            nodeType: BlockNodeType.editable,
            hostElement,
        };
        const manager = new SelectionSelectedManager({
            getBlockById: () => block,
        } as any);

        manager.setSelected({
            start: { blockId: block.id, type: "text", offset: 1 },
            end: { blockId: block.id, type: "text", offset: 4 },
            collapsed: false,
            getBoundarySelectedChildIds: () => [block.id],
        } as any);

        expect(hostElement.classList.contains("focused")).toBe(true);
        expect(hostElement.classList.contains("selected")).toBe(false);
    });

    it("projects block focus across a mixed selected-to-text range", () => {
        const selectedHost = document.createElement("div");
        const textHost = document.createElement("p");
        const blocks: Record<string, any> = {
            divider: {
                id: "divider",
                nodeType: BlockNodeType.void,
                hostElement: selectedHost,
            },
            paragraph: {
                id: "paragraph",
                nodeType: BlockNodeType.editable,
                hostElement: textHost,
            },
        };
        const manager = new SelectionSelectedManager({
            getBlockById: (id: string) => blocks[id],
        } as any);

        manager.setSelected({
            start: { blockId: "divider", type: "selected" },
            end: { blockId: "paragraph", type: "text", offset: 2 },
            collapsed: false,
            getBoundarySelectedChildIds: () => ["divider", "paragraph"],
        } as any);

        expect(selectedHost.classList.contains("selected")).toBe(true);
        expect(textHost.classList.contains("focused")).toBe(true);

        manager.setSelected({
            start: { blockId: "paragraph", type: "text", offset: 1 },
            end: { blockId: "divider", type: "selected" },
            collapsed: false,
            getBoundarySelectedChildIds: () => ["paragraph", "divider"],
        } as any);

        expect(selectedHost.classList.contains("selected")).toBe(true);
        expect(textHost.classList.contains("focused")).toBe(true);

        manager.setSelected({
            start: { blockId: "divider", type: "selected" },
            end: { blockId: "paragraph", type: "selected" },
            collapsed: false,
            getBoundarySelectedChildIds: () => ["divider", "paragraph"],
        } as any);

        expect(selectedHost.classList.contains("selected")).toBe(true);
        expect(textHost.classList.contains("focused")).toBe(true);
    });

    it("paints every fully covered inline embed and clears stale selection state", () => {
        const hostElement = document.createElement("p");
        const runtime = new InlineRuntime(hostElement, new Map(withDefaultEmbedConverters([
            ["mention", {
                    toView: delta => {
                        const element = document.createElement("span");
                        element.textContent = delta.insert["mention"] as string;
                        return element;
                    },
                    toDelta: element => ({ insert: { mention: element.textContent ?? "" } }),
                }],
        ])));
        runtime.render([
            { insert: "a" },
            { insert: { icon: "csicon csicon-add-circle-filled" } },
            { insert: { mention: "Alice" } },
            { insert: "b" },
        ]);
        const block = {
            id: "p1",
            nodeType: BlockNodeType.editable,
            hostElement,
            runtime,
        };
        const manager = new SelectionSelectedManager({
            getBlockById: () => block,
        } as any);
        let selectedStart = 1;
        let selectedEnd = 3;
        const selection = () => {
            const collapsed = selectedStart === selectedEnd;
            return {
                start: collapsed
                    ? { blockId: block.id, type: "text", offset: selectedStart }
                    : { blockId: "root", type: "boundary", index: 0 },
                end: collapsed
                    ? { blockId: block.id, type: "text", offset: selectedEnd }
                    : { blockId: "root", type: "boundary", index: 1 },
                collapsed,
                contains: (blockId: string, offset?: number) => blockId === block.id &&
                    offset !== undefined &&
                    offset >= selectedStart &&
                    offset <= selectedEnd,
                getBoundarySelectedChildIds: () => [block.id],
            } as any;
        };
        const icon = hostElement.querySelector<HTMLElement>("i[data-icon]")!;
        const embedBlots = hostElement.querySelectorAll<HTMLElement>("c-element");
        const iconBlot = icon.closest<HTMLElement>("c-element")!;
        const mentionBlot = Array.from(embedBlots).find(element => element.textContent?.includes("Alice"))!;

        manager.setSelected(selection());

        expect(iconBlot.classList.contains("bc-inline-embed--selected")).toBe(true);
        expect(mentionBlot.classList.contains("bc-inline-embed--selected")).toBe(true);
        expect(hostElement.classList.contains("focused")).toBe(true);
        expect(icon.className).toBe("csicon csicon-add-circle-filled");

        selectedStart = 2;
        manager.setSelected(selection());

        expect(iconBlot.classList.contains("bc-inline-embed--selected")).toBe(false);
        expect(mentionBlot.classList.contains("bc-inline-embed--selected")).toBe(true);

        selectedEnd = 2;
        manager.setSelected(selection());

        expect(mentionBlot.classList.contains("bc-inline-embed--selected")).toBe(false);
        expect(icon.className).toBe("csicon csicon-add-circle-filled");
        runtime.destroy();
    });

    it("reapplies classes when the same selected block is remounted", () => {
        const oldClassList = {
            add: vi.fn().mockName("old.add"),
            remove: vi.fn().mockName("old.remove"),
        };
        const newClassList = {
            add: vi.fn().mockName("new.add"),
            remove: vi.fn().mockName("new.remove"),
        };
        const blocks: Record<string, any> = {
            table: {
                id: "table",
                nodeType: BlockNodeType.block,
                hostElement: { classList: oldClassList },
            },
        };
        const manager = new SelectionSelectedManager({
            getBlockById: (id: string) => blocks[id],
        } as any);
        const selection = {
            getBoundarySelectedChildIds: () => ["table"],
        } as any;

        manager.setSelected(selection);
        blocks["table"] = {
            id: "table",
            nodeType: BlockNodeType.block,
            hostElement: { classList: newClassList },
        };
        manager.setSelected(selection);

        expect(oldClassList.remove).toHaveBeenCalledTimes(1);

        expect(oldClassList.remove).toHaveBeenCalledWith("selected");
        expect(newClassList.add).toHaveBeenCalledTimes(1);
        expect(newClassList.add).toHaveBeenCalledWith("selected");
    });

    it("paints only mounted covered blocks and keeps unmounted ids model-valid", () => {
        const mountedClassList = {
            add: vi.fn().mockName("mounted.add"),
            remove: vi.fn().mockName("mounted.remove"),
        };
        const mounted = {
            id: "p1",
            nodeType: BlockNodeType.editable,
            hostElement: { classList: mountedClassList },
        };
        const manager = new SelectionSelectedManager({
            getBlockById: (id: string) => {
                if (id === "p1")
                    return mounted;
                throw new Error(`component is unmounted: ${id}`);
            },
        } as any);
        const selection = {
            getBoundarySelectedChildIds: () => ["p1", "p2"],
        } as any;

        expect(() => manager.setSelected(selection)).not.toThrow();
        expect(mountedClassList.add).toHaveBeenCalledTimes(1);
        expect(mountedClassList.add).toHaveBeenCalledWith("focused");
    });

    it("replays a long boundary selection only across the currently mounted roots", () => {
        const ids = ["p0", "p1", "p2"];
        const mounted = new Set(["p0", "p2"]);
        const classLists = Object.fromEntries(ids.map(id => [id, {
                add: vi.fn().mockName(`${id}.add`),
                remove: vi.fn().mockName(`${id}.remove`),
            }]));
        const blocks = Object.fromEntries(ids.map(id => [id, {
                id,
                nodeType: BlockNodeType.editable,
                hostElement: { classList: classLists[id] },
            }]));
        const doc = {
            model: {
                getChildrenIds: (id: string) => id === "root" ? ids : [],
                getParentId: (id: string) => ids.includes(id) ? "root" : null,
                getPath: (id: string) => id === "root" ? ["root"] : ["root", id],
                indexInParent: (id: string) => ids.indexOf(id),
            },
            vm: {
                isMounted: (id: string) => mounted.has(id),
            },
            getBlockById: (id: string) => blocks[id],
            queryBlocksBetween: vi.fn().mockName("queryBlocksBetween"),
        };
        const selection = {
            start: { blockId: "root", type: "boundary", index: 0 },
            end: { blockId: "root", type: "boundary", index: ids.length },
            getTableCellSelection: () => null,
            collapsed: false,
        } as any;
        const manager = new SelectionSelectedManager(doc as any);

        manager.setSelected(selection, ["p0", "p2"]);
        expect(classLists["p0"].add).toHaveBeenCalledTimes(1);
        expect(classLists["p0"].add).toHaveBeenCalledWith("focused");
        expect(classLists["p1"].add).not.toHaveBeenCalled();
        expect(classLists["p2"].add).toHaveBeenCalledTimes(1);
        expect(classLists["p2"].add).toHaveBeenCalledWith("focused");

        mounted.delete("p0");
        mounted.add("p1");
        manager.setSelected(selection, ["p1", "p2"]);
        expect(classLists["p0"].remove).toHaveBeenCalledTimes(1);
        expect(classLists["p0"].remove).toHaveBeenCalledWith("focused");
        expect(classLists["p1"].add).toHaveBeenCalledTimes(1);
        expect(classLists["p1"].add).toHaveBeenCalledWith("focused");
        expect(classLists["p2"].add).toHaveBeenCalledTimes(1);

        const release = manager.retainPresentation(selection);
        mounted.delete("p1");
        mounted.add("p0");
        manager.setSelected(null, ["p0", "p2"]);
        expect(classLists["p1"].remove).toHaveBeenCalledTimes(1);
        expect(classLists["p1"].remove).toHaveBeenCalledWith("focused");
        expect(classLists["p0"].add).toHaveBeenCalledTimes(2);
        expect(classLists["p2"].add).toHaveBeenCalledTimes(1);
        expect(doc.queryBlocksBetween).not.toHaveBeenCalled();
        release();
        expect(classLists["p0"].remove).toHaveBeenCalledTimes(2);
        expect(classLists["p2"].remove).toHaveBeenCalledTimes(1);
        expect(classLists["p2"].remove).toHaveBeenCalledWith("focused");
    });

    it("keeps focus chrome for a placement-layout object boundary selection", () => {
        const shapeHost = document.createElement("div");
        const wordArtHost = document.createElement("div");
        const blocks: Record<string, any> = {
            shape: {
                id: "shape",
                nodeType: BlockNodeType.block,
                hostElement: shapeHost,
            },
            "word-art": {
                id: "word-art",
                nodeType: BlockNodeType.editable,
                hostElement: wordArtHost,
            },
        };
        const manager = new SelectionSelectedManager({
            placement: {
                isPlacementLayout: (id: string) => id === "placement-layout",
            },
            getBlockById: (id: string) => blocks[id],
        } as any);

        manager.setSelected({
            start: { blockId: "placement-layout", type: "boundary", index: 0 },
            end: { blockId: "placement-layout", type: "boundary", index: 2 },
            collapsed: false,
            getBoundarySelectedChildIds: () => ["shape", "word-art"],
        } as any);

        expect(shapeHost.classList.contains("selected")).toBe(true);
        expect(wordArtHost.classList.contains("focused")).toBe(true);
    });

    it("projects generic block focus across mounted native-backed ranges", () => {
        const ids = [
            "callout-a", "nested-paragraph-a", "nested-divider-a",
            "paragraph-a", "divider-a",
            "callout-b", "nested-paragraph-b", "nested-divider-b",
            "paragraph-b", "divider-b",
            "placement-layout", "absolute-object",
        ];
        const childrenById: Record<string, string[]> = {
            root: [
                "callout-a", "paragraph-a", "divider-a",
                "callout-b", "paragraph-b", "divider-b",
                "placement-layout",
            ],
            "callout-a": ["nested-paragraph-a", "nested-divider-a"],
            "callout-b": ["nested-paragraph-b", "nested-divider-b"],
            "nested-paragraph-a": [],
            "nested-paragraph-b": [],
            "nested-divider-a": [],
            "nested-divider-b": [],
            "paragraph-a": [],
            "paragraph-b": [],
            "divider-a": [],
            "divider-b": [],
            "placement-layout": ["absolute-object"],
            "absolute-object": [],
        };
        const parentById: Record<string, string | null> = {
            root: null,
            "callout-a": "root",
            "callout-b": "root",
            "nested-paragraph-a": "callout-a",
            "nested-divider-a": "callout-a",
            "nested-paragraph-b": "callout-b",
            "nested-divider-b": "callout-b",
            "paragraph-a": "root",
            "divider-a": "root",
            "paragraph-b": "root",
            "divider-b": "root",
            "placement-layout": "root",
            "absolute-object": "placement-layout",
        };
        const nodeTypeById: Record<string, BlockNodeType> = {
            "callout-a": BlockNodeType.block,
            "callout-b": BlockNodeType.block,
            "nested-paragraph-a": BlockNodeType.editable,
            "nested-paragraph-b": BlockNodeType.editable,
            "nested-divider-a": BlockNodeType.void,
            "nested-divider-b": BlockNodeType.void,
            "paragraph-a": BlockNodeType.editable,
            "paragraph-b": BlockNodeType.editable,
            "divider-a": BlockNodeType.void,
            "divider-b": BlockNodeType.void,
            "placement-layout": BlockNodeType.block,
            "absolute-object": BlockNodeType.void,
        };
        const hosts = Object.fromEntries(ids.map(id => [id, document.createElement("div")]));
        const blocks = Object.fromEntries(ids.map(id => [id, {
                id,
                nodeType: nodeTypeById[id],
                hostElement: hosts[id],
                childrenIds: childrenById[id],
                childrenLength: childrenById[id].length,
            }]));
        const mounted = new Set([
            "callout-a", "nested-paragraph-a", "nested-divider-a",
            "paragraph-a", "divider-a",
            "placement-layout", "absolute-object",
        ]);
        const pathOf = (id: string): string[] => {
            const path = [id];
            let parent = parentById[id];
            while (parent) {
                path.unshift(parent);
                parent = parentById[parent];
            }
            return path;
        };
        const doc = {
            model: {
                getChildrenIds: (id: string) => childrenById[id] ?? [],
                getParentId: (id: string) => parentById[id] ?? null,
                getPath: pathOf,
                indexInParent: (id: string) => {
                    const parent = parentById[id];
                    return parent ? childrenById[parent].indexOf(id) : -1;
                },
            },
            vm: { isMounted: (id: string) => mounted.has(id) },
            placement: {
                isPlacementLayout: (id: string) => id === "placement-layout",
            },
            getBlockById: (id: string) => blocks[id],
            queryBlocksBetween: vi.fn().mockName("queryBlocksBetween"),
        };
        const selection = {
            start: { blockId: "root", type: "boundary", index: 0 },
            end: { blockId: "root", type: "boundary", index: 7 },
            getTableCellSelection: () => null,
            collapsed: false,
        } as any;
        const manager = new SelectionSelectedManager(doc as any);

        manager.setSelected(selection, [
            "callout-a", "paragraph-a", "divider-a", "placement-layout",
        ]);

        expect(hosts["callout-a"].classList.contains("selected")).toBe(true);
        expect(hosts["nested-paragraph-a"].classList.contains("focused")).toBe(false);
        expect(hosts["nested-divider-a"].classList.contains("selected")).toBe(false);
        expect(hosts["paragraph-a"].classList.contains("focused")).toBe(true);
        expect(hosts["divider-a"].classList.contains("selected")).toBe(true);
        expect(hosts["placement-layout"].classList.contains("selected")).toBe(false);
        expect(hosts["absolute-object"].classList.contains("selected")).toBe(true);

        mounted.clear();
        mounted.add("callout-b");
        mounted.add("nested-paragraph-b");
        mounted.add("nested-divider-b");
        mounted.add("paragraph-b");
        mounted.add("divider-b");
        mounted.add("placement-layout");
        mounted.add("absolute-object");
        manager.setSelected(selection, [
            "callout-b", "paragraph-b", "divider-b", "placement-layout",
        ]);

        expect(hosts["paragraph-a"].classList.contains("focused")).toBe(false);
        expect(hosts["divider-a"].classList.contains("selected")).toBe(false);
        expect(hosts["callout-b"].classList.contains("selected")).toBe(true);
        expect(hosts["nested-paragraph-b"].classList.contains("focused")).toBe(false);
        expect(hosts["nested-divider-b"].classList.contains("selected")).toBe(false);
        expect(hosts["paragraph-b"].classList.contains("focused")).toBe(true);
        expect(hosts["divider-b"].classList.contains("selected")).toBe(true);
        expect(hosts["placement-layout"].classList.contains("selected")).toBe(false);
        expect(hosts["absolute-object"].classList.contains("selected")).toBe(true);

        manager.setSelected({
            start: { blockId: "callout-b", type: "selected" },
            end: { blockId: "callout-b", type: "selected" },
            firstBlockId: "callout-b",
            firstBlock: blocks["callout-b"],
            isInSameBlock: true,
            getTableCellSelection: () => null,
            collapsed: false,
        } as any, ["callout-b"]);

        expect(hosts["callout-b"].classList.contains("selected")).toBe(true);
        expect(hosts["paragraph-b"].classList.contains("focused")).toBe(false);
        expect(hosts["divider-b"].classList.contains("selected")).toBe(false);
        expect(hosts["absolute-object"].classList.contains("selected")).toBe(false);
    });

    it("does not mark column containers selected for cross-column text selections", () => {
        const rootHost = document.createElement("div");
        const columnsHost = document.createElement("section");
        const column1Host = document.createElement("section");
        const column2Host = document.createElement("section");
        const p1Host = document.createElement("p");
        const p2Host = document.createElement("p");
        rootHost.setAttribute("data-block-id", "root");
        columnsHost.setAttribute("data-block-id", "columns-1");
        column1Host.setAttribute("data-block-id", "column-1");
        column2Host.setAttribute("data-block-id", "column-2");
        p1Host.setAttribute("data-block-id", "p1");
        p2Host.setAttribute("data-block-id", "p2");
        column1Host.appendChild(p1Host);
        column2Host.appendChild(p2Host);
        columnsHost.append(column1Host, column2Host);
        rootHost.appendChild(columnsHost);
        document.body.appendChild(rootHost);

        const root = {
            id: "root",
            flavour: "root",
            nodeType: BlockNodeType.root,
            hostElement: rootHost,
            childrenIds: ["columns-1"],
            childrenLength: 1,
        };
        const columns = {
            id: "columns-1",
            flavour: "columns",
            nodeType: BlockNodeType.block,
            hostElement: columnsHost,
            parentId: "root",
            parentBlock: root,
            childrenIds: ["column-1", "column-2"],
            childrenLength: 2,
            getIndexOfParent: () => 0,
        };
        const column1 = {
            id: "column-1",
            flavour: "column",
            nodeType: BlockNodeType.block,
            hostElement: column1Host,
            parentId: "columns-1",
            parentBlock: columns,
            childrenIds: ["p1"],
            childrenLength: 1,
            getIndexOfParent: () => 0,
        };
        const column2 = {
            id: "column-2",
            flavour: "column",
            nodeType: BlockNodeType.block,
            hostElement: column2Host,
            parentId: "columns-1",
            parentBlock: columns,
            childrenIds: ["p2"],
            childrenLength: 1,
            getIndexOfParent: () => 1,
        };
        const p1 = {
            id: "p1",
            flavour: "paragraph",
            nodeType: BlockNodeType.editable,
            hostElement: p1Host,
            parentId: "column-1",
            parentBlock: column1,
            textLength: 10,
            getIndexOfParent: () => 0,
        };
        const p2 = {
            id: "p2",
            flavour: "paragraph",
            nodeType: BlockNodeType.editable,
            hostElement: p2Host,
            parentId: "column-2",
            parentBlock: column2,
            textLength: 10,
            getIndexOfParent: () => 0,
        };
        const schemaDoc = {
            schemas: {
                get: (flavour: string) => ({
                    metadata: {
                        selectionScope: flavour === "root"
                            ? "document"
                            : flavour === "columns"
                                ? "columns"
                                : undefined,
                    },
                }),
            },
        };
        (root as any).doc = schemaDoc;
        (columns as any).doc = schemaDoc;
        const blocks: Record<string, any> = { root, "columns-1": columns, "column-1": column1, "column-2": column2, p1, p2 };
        const doc = {
            getBlockById: (id: string) => blocks[id],
            queryBlocksBetween: vi.fn().mockName("queryBlocksBetween").mockReturnValue(["column-1", "column-2"]),
        };
        const selection = new BlockSelection({ blockId: "p1", type: "text", offset: 2, block: p1 } as any, { blockId: "p2", type: "text", offset: 4, block: p2 } as any, "columns-1", id => blocks[id], (a, b) => blocks[a].hostElement.compareDocumentPosition(blocks[b].hostElement));
        const manager = new SelectionSelectedManager(doc as any);

        manager.setSelected(selection as any);

        expect(column1Host.classList.contains("selected")).toBe(false);
        expect(column2Host.classList.contains("selected")).toBe(false);
        expect(p1Host.classList.contains("focused")).toBe(true);
        expect(p2Host.classList.contains("focused")).toBe(true);
        expect(doc.queryBlocksBetween).not.toHaveBeenCalled();

        rootHost.remove();
    });

    it("does not mark a transparent endpoint ancestor container selected for text selections", () => {
        const rootHost = document.createElement("div");
        const calloutHost = document.createElement("section");
        const calloutTextHost = document.createElement("p");
        const outsideTextHost = document.createElement("p");
        rootHost.setAttribute("data-block-id", "root");
        calloutHost.setAttribute("data-block-id", "callout-1");
        calloutTextHost.setAttribute("data-block-id", "callout-p");
        outsideTextHost.setAttribute("data-block-id", "p-after");
        calloutHost.appendChild(calloutTextHost);
        rootHost.append(calloutHost, outsideTextHost);
        document.body.appendChild(rootHost);

        const root = {
            id: "root",
            flavour: "root",
            nodeType: BlockNodeType.root,
            hostElement: rootHost,
            childrenIds: ["callout-1", "p-after"],
            childrenLength: 2,
        };
        const callout = {
            id: "callout-1",
            flavour: "callout",
            nodeType: BlockNodeType.block,
            hostElement: calloutHost,
            parentId: "root",
            parentBlock: root,
            childrenIds: ["callout-p"],
            childrenLength: 1,
            getIndexOfParent: () => 0,
        };
        const calloutText = {
            id: "callout-p",
            flavour: "paragraph",
            nodeType: BlockNodeType.editable,
            hostElement: calloutTextHost,
            parentId: "callout-1",
            parentBlock: callout,
            textLength: 10,
            getIndexOfParent: () => 0,
        };
        const outsideText = {
            id: "p-after",
            flavour: "paragraph",
            nodeType: BlockNodeType.editable,
            hostElement: outsideTextHost,
            parentId: "root",
            parentBlock: root,
            textLength: 10,
            getIndexOfParent: () => 1,
        };
        const schemaDoc = {
            schemas: {
                get: (flavour: string) => ({
                    metadata: {
                        selectionScope: flavour === "root" ? "document" : undefined,
                    },
                }),
            },
        };
        (root as any).doc = schemaDoc;
        (callout as any).doc = schemaDoc;
        const blocks: Record<string, any> = { root, "callout-1": callout, "callout-p": calloutText, "p-after": outsideText };
        const doc = {
            getBlockById: (id: string) => blocks[id],
            queryBlocksThroughPathDeeply: vi.fn().mockName("queryBlocksThroughPathDeeply").mockReturnValue([]),
            queryBlocksBetween: vi.fn().mockName("queryBlocksBetween").mockReturnValue(["callout-1", "p-after"]),
        };
        const selection = new BlockSelection({ blockId: "callout-p", type: "text", offset: 2, block: calloutText } as any, { blockId: "p-after", type: "text", offset: 4, block: outsideText } as any, "root", id => blocks[id], (a, b) => blocks[a].hostElement.compareDocumentPosition(blocks[b].hostElement));
        const manager = new SelectionSelectedManager(doc as any);

        manager.setSelected(selection as any);

        expect(calloutHost.classList.contains("selected")).toBe(false);
        expect(calloutTextHost.classList.contains("focused")).toBe(true);
        expect(outsideTextHost.classList.contains("focused")).toBe(true);
        expect(doc.queryBlocksThroughPathDeeply).toHaveBeenCalledTimes(1);
        expect(doc.queryBlocksThroughPathDeeply).toHaveBeenCalledWith(calloutText, outsideText);
        expect(doc.queryBlocksBetween).not.toHaveBeenCalled();

        rootHost.remove();
    });

    it("marks the content blocks for a reversed mixed boundary-to-text selection", () => {
        const rootHost = document.createElement("div");
        const calloutHost = document.createElement("section");
        const p1Host = document.createElement("p");
        rootHost.setAttribute("data-block-id", "root");
        calloutHost.setAttribute("data-block-id", "callout-1");
        p1Host.setAttribute("data-block-id", "p1");
        rootHost.append(calloutHost, p1Host);
        document.body.appendChild(rootHost);

        const root = {
            id: "root",
            nodeType: BlockNodeType.root,
            hostElement: rootHost,
            childrenIds: ["callout-1", "p1"],
            childrenLength: 2,
        };
        const callout = {
            id: "callout-1",
            nodeType: BlockNodeType.block,
            hostElement: calloutHost,
            parentId: "root",
            parentBlock: root,
            childrenIds: [],
            childrenLength: 0,
            getIndexOfParent: () => 0,
        };
        const p1 = {
            id: "p1",
            nodeType: BlockNodeType.editable,
            hostElement: p1Host,
            parentId: "root",
            parentBlock: root,
            textLength: 5,
            getIndexOfParent: () => 1,
        };
        const blocks: Record<string, any> = { root, "callout-1": callout, p1 };
        const doc = {
            getBlockById: (id: string) => blocks[id],
            queryBlocksBetween: vi.fn().mockName("queryBlocksBetween").mockReturnValue(["callout-1", "p1"]),
        };
        const selection = new BlockSelection({ blockId: "p1", type: "text", offset: 3, block: p1 } as any, { blockId: "root", type: "boundary", index: 0, block: root } as any, "root", id => blocks[id], (a, b) => blocks[a].hostElement.compareDocumentPosition(blocks[b].hostElement));
        const manager = new SelectionSelectedManager(doc as any);

        manager.setSelected(selection as any);

        expect(selection.direction).toBe("backward");
        expect(selection.firstBlock).toBe(callout as any);
        expect(selection.lastBlock).toBe(p1 as any);
        expect(rootHost.classList.contains("selected")).toBe(false);
        expect(rootHost.classList.contains("focused")).toBe(false);
        expect(calloutHost.classList.contains("selected")).toBe(true);
        expect(p1Host.classList.contains("focused")).toBe(true);
        expect(doc.queryBlocksBetween).toHaveBeenCalledTimes(1);
        expect(doc.queryBlocksBetween).toHaveBeenCalledWith(callout, p1, true);

        manager.setSelected(null);

        expect(calloutHost.classList.contains("selected")).toBe(false);
        expect(p1Host.classList.contains("focused")).toBe(false);
        rootHost.remove();
    });
});
