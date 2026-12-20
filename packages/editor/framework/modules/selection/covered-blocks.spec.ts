import { getMountedSelectionCoveredBlockIds, getSelectionCoveredBlockIds, } from "./covered-blocks";

describe("getSelectionCoveredBlockIds", () => {
    const setSelectionScope = <T extends Record<string, any>>(block: T, selectionScope: string): T & {
        doc: any;
    } => {
        return Object.assign(block, {
            doc: {
                schemas: {
                    get: () => ({
                        metadata: {
                            selectionScope,
                        },
                    }),
                },
            },
        });
    };

    const makeDoc = () => ({
        queryBlocksBetween: vi.fn().mockName("queryBlocksBetween").mockReturnValue(["p1", "p2"]),
    });

    it("uses boundary child ids without querying the doc", () => {
        const doc = makeDoc();
        const selection = {
            getBoundarySelectedChildIds: () => ["p1", "p2"],
            firstBlock: { id: "p1" },
            lastBlock: { id: "p2" },
        } as any;

        expect(getSelectionCoveredBlockIds(selection, doc as any)).toEqual(["p1", "p2"]);
        expect(doc.queryBlocksBetween).not.toHaveBeenCalled();
    });

    it("keeps collapsed boundary cursors empty", () => {
        const doc = makeDoc();
        const selection = {
            getBoundarySelectedChildIds: () => [],
            firstBlock: { id: "p1" },
            lastBlock: { id: "p2" },
        } as any;

        expect(getSelectionCoveredBlockIds(selection, doc as any)).toEqual([]);
        expect(doc.queryBlocksBetween).not.toHaveBeenCalled();
    });

    it("falls back to an inclusive block query for non-boundary selections", () => {
        const doc = makeDoc();
        const selection = {
            getBoundarySelectedChildIds: () => null,
            isInSameBlock: false,
            firstBlock: { id: "p1" },
            lastBlock: { id: "p2" },
        } as any;

        expect(getSelectionCoveredBlockIds(selection, doc as any)).toEqual(["p1", "p2"]);
        expect(doc.queryBlocksBetween).toHaveBeenCalledTimes(1);
        expect(doc.queryBlocksBetween).toHaveBeenCalledWith(selection.firstBlock, selection.lastBlock, true);
    });

    it("keeps cross-column text selections from marking column containers as covered", () => {
        const doc = {
            getBlockById: vi.fn().mockName("getBlockById").mockImplementation((id: string) => ({
                id,
                flavour: id === "columns-1" ? "columns" : "paragraph",
                doc: id === "columns-1"
                    ? setSelectionScope({ id, flavour: "columns" }, "columns").doc
                    : undefined,
            })),
            queryBlocksBetween: vi.fn().mockName("queryBlocksBetween").mockReturnValue(["column-1", "column-2"]),
        };
        const selection = {
            getBoundarySelectedChildIds: () => null,
            getTableCellSelection: () => null,
            collapsed: false,
            commonParent: "columns-1",
            start: { blockId: "p-left", type: "text", offset: 2 },
            end: { blockId: "p-right", type: "text", offset: 4 },
            isInSameBlock: false,
            firstBlock: { id: "p-left" },
            lastBlock: { id: "p-right" },
        } as any;

        expect(getSelectionCoveredBlockIds(selection, doc as any)).toEqual(["p-left", "p-right"]);
        expect(doc.queryBlocksBetween).not.toHaveBeenCalled();
    });

    it("uses deep path coverage for document-level text ranges", () => {
        const doc = {
            getBlockById: vi.fn().mockName("getBlockById").mockImplementation((id: string) => ({
                id,
                flavour: id === "root" ? "root" : "paragraph",
                doc: id === "root"
                    ? setSelectionScope({ id, flavour: "root" }, "document").doc
                    : undefined,
            })),
            queryBlocksThroughPathDeeply: vi.fn().mockName("queryBlocksThroughPathDeeply").mockReturnValue([
                { group: ["callout-1"] },
            ]),
            queryBlocksBetween: vi.fn().mockName("queryBlocksBetween").mockReturnValue(["p1", "callout-1", "p2"]),
        };
        const selection = {
            getBoundarySelectedChildIds: () => null,
            getTableCellSelection: () => null,
            collapsed: false,
            commonParent: "root",
            start: { blockId: "p1", type: "text", offset: 2 },
            end: { blockId: "p2", type: "text", offset: 4 },
            isInSameBlock: false,
            firstBlock: { id: "p1" },
            lastBlock: { id: "p2" },
        } as any;

        expect(getSelectionCoveredBlockIds(selection, doc as any)).toEqual(["p1", "callout-1", "p2"]);
        expect(doc.queryBlocksThroughPathDeeply).toHaveBeenCalledTimes(1);
        expect(doc.queryBlocksThroughPathDeeply).toHaveBeenCalledWith(selection.firstBlock, selection.lastBlock);
        expect(doc.queryBlocksBetween).not.toHaveBeenCalled();
    });

    it("does not mark an endpoint ancestor container as covered for transparent text ranges", () => {
        const doc = {
            getBlockById: vi.fn().mockName("getBlockById").mockImplementation((id: string) => ({
                id,
                flavour: id === "root" ? "root" : "paragraph",
                doc: id === "root"
                    ? setSelectionScope({ id, flavour: "root" }, "document").doc
                    : undefined,
            })),
            queryBlocksThroughPathDeeply: vi.fn().mockName("queryBlocksThroughPathDeeply").mockReturnValue([
                { group: ["callout-inner-tail"] },
            ]),
            queryBlocksBetween: vi.fn().mockName("queryBlocksBetween").mockReturnValue(["callout-1", "p-after"]),
        };
        const selection = {
            getBoundarySelectedChildIds: () => null,
            getTableCellSelection: () => null,
            collapsed: false,
            commonParent: "root",
            start: { blockId: "callout-p", type: "text", offset: 2 },
            end: { blockId: "p-after", type: "text", offset: 4 },
            isInSameBlock: false,
            firstBlock: { id: "callout-p" },
            lastBlock: { id: "p-after" },
        } as any;

        expect(getSelectionCoveredBlockIds(selection, doc as any)).toEqual([
            "callout-p",
            "callout-inner-tail",
            "p-after",
        ]);
        expect(doc.queryBlocksThroughPathDeeply).toHaveBeenCalledTimes(1);
        expect(doc.queryBlocksThroughPathDeeply).toHaveBeenCalledWith(selection.firstBlock, selection.lastBlock);
        expect(doc.queryBlocksBetween).not.toHaveBeenCalled();
    });

    it("falls back to the generic covered-block path without deep path support", () => {
        const doc = {
            getBlockById: vi.fn().mockName("getBlockById").mockImplementation((id: string) => ({
                id,
                flavour: id === "root" ? "root" : "paragraph",
                doc: id === "root"
                    ? setSelectionScope({ id, flavour: "root" }, "document").doc
                    : undefined,
            })),
            queryBlocksBetween: vi.fn().mockName("queryBlocksBetween").mockReturnValue(["p1", "callout-1", "p2"]),
        };
        const selection = {
            getBoundarySelectedChildIds: () => null,
            getTableCellSelection: () => null,
            collapsed: false,
            commonParent: "root",
            start: { blockId: "p1", type: "text", offset: 2 },
            end: { blockId: "p2", type: "text", offset: 4 },
            isInSameBlock: false,
            firstBlock: { id: "p1" },
            lastBlock: { id: "p2" },
        } as any;

        expect(getSelectionCoveredBlockIds(selection, doc as any)).toEqual(["p1", "callout-1", "p2"]);
        expect(doc.queryBlocksBetween).toHaveBeenCalledTimes(1);
        expect(doc.queryBlocksBetween).toHaveBeenCalledWith(selection.firstBlock, selection.lastBlock, true);
    });

    it("keeps cross-table-cell text selections from marking row containers as covered", () => {
        const table = setSelectionScope({ id: "table-1", flavour: "table" }, "table");
        const row = { id: "row-1", flavour: "table-row", parentId: "table-1", parentBlock: table };
        const blocks: Record<string, any> = {
            "table-1": table,
            "row-1": row,
        };
        const doc = {
            getBlockById: vi.fn().mockName("getBlockById").mockImplementation((id: string) => blocks[id] ?? { id, flavour: "paragraph" }),
            queryBlocksBetween: vi.fn().mockName("queryBlocksBetween").mockReturnValue(["row-1"]),
        };
        const selection = {
            getBoundarySelectedChildIds: () => null,
            getTableCellSelection: () => null,
            collapsed: false,
            commonParent: "row-1",
            start: { blockId: "cell-1-p", type: "text", offset: 0 },
            end: { blockId: "cell-3-p", type: "text", offset: 2 },
            isInSameBlock: false,
            firstBlock: { id: "cell-1-p" },
            lastBlock: { id: "cell-3-p" },
        } as any;

        expect(getSelectionCoveredBlockIds(selection, doc as any)).toEqual(["cell-1-p", "cell-3-p"]);
        expect(doc.queryBlocksBetween).not.toHaveBeenCalled();
    });

    it("keeps cross-row table text selections from marking the table container as covered", () => {
        const doc = {
            getBlockById: vi.fn().mockName("getBlockById").mockImplementation((id: string) => ({
                id,
                flavour: id === "table-1" ? "table" : "paragraph",
                doc: id === "table-1"
                    ? setSelectionScope({ id, flavour: "table" }, "table").doc
                    : undefined,
            })),
            queryBlocksBetween: vi.fn().mockName("queryBlocksBetween").mockReturnValue(["table-1"]),
        };
        const selection = {
            getBoundarySelectedChildIds: () => null,
            getTableCellSelection: () => null,
            collapsed: false,
            commonParent: "table-1",
            start: { blockId: "row-1-cell-p", type: "text", offset: 0 },
            end: { blockId: "row-2-cell-p", type: "text", offset: 2 },
            isInSameBlock: false,
            firstBlock: { id: "row-1-cell-p" },
            lastBlock: { id: "row-2-cell-p" },
        } as any;

        expect(getSelectionCoveredBlockIds(selection, doc as any)).toEqual(["row-1-cell-p", "row-2-cell-p"]);
        expect(doc.queryBlocksBetween).not.toHaveBeenCalled();
    });

    it("returns the current block for same-block selections without querying the doc", () => {
        const doc = makeDoc();
        const selection = {
            getBoundarySelectedChildIds: () => null,
            isInSameBlock: true,
            firstBlock: { id: "p1" },
            lastBlock: { id: "p1" },
        } as any;

        expect(getSelectionCoveredBlockIds(selection, doc as any)).toEqual(["p1"]);
        expect(doc.queryBlocksBetween).not.toHaveBeenCalled();
    });

    it("keeps table-cell selections out of generic covered block queries", () => {
        const doc = makeDoc();
        const selection = {
            getBoundarySelectedChildIds: () => null,
            getTableCellSelection: () => ({
                tableId: "table-1",
                anchorCellId: "cell-1",
                headCellId: "cell-4",
            }),
            isInSameBlock: false,
            firstBlock: { id: "cell-1" },
            lastBlock: { id: "cell-4" },
        } as any;

        expect(getSelectionCoveredBlockIds(selection, doc as any)).toEqual([]);
        expect(doc.queryBlocksBetween).not.toHaveBeenCalled();
    });

    it("treats a gap cursor as no covered blocks", () => {
        const doc = makeDoc();
        const selection = {
            getBoundarySelectedChildIds: () => null,
            getTableCellSelection: () => null,
            collapsed: true,
            start: { blockId: "table-1", type: "gap", side: "after" },
            isInSameBlock: true,
            firstBlock: { id: "table-1" },
            lastBlock: { id: "table-1" },
        } as any;

        expect(getSelectionCoveredBlockIds(selection, doc as any)).toEqual([]);
        expect(doc.queryBlocksBetween).not.toHaveBeenCalled();
    });

    it("falls back for light selection mocks without boundary helpers", () => {
        const doc = makeDoc();
        const selection = {
            firstBlock: { id: "p1" },
            lastBlock: { id: "p2" },
        } as any;

        expect(getSelectionCoveredBlockIds(selection, doc as any)).toEqual(["p1", "p2"]);
        expect(doc.queryBlocksBetween).toHaveBeenCalledTimes(1);
        expect(doc.queryBlocksBetween).toHaveBeenCalledWith(selection.firstBlock, selection.lastBlock, true);
    });

    it("returns no covered blocks when a stale selection cannot resolve block refs", () => {
        const doc = makeDoc();
        const selection = {
            getBoundarySelectedChildIds: () => null,
            isInSameBlock: true,
            get firstBlock() {
                throw new Error("Block not found");
            },
        } as any;

        expect(getSelectionCoveredBlockIds(selection, doc as any)).toEqual([]);
        expect(doc.queryBlocksBetween).not.toHaveBeenCalled();
    });

    it("filters a long model boundary range against mounted candidates only", () => {
        const children = Array.from({ length: 100 }, (_, index) => `p${index}`);
        const indexById = new Map(children.map((id, index) => [id, index]));
        const doc = {
            model: {
                getChildrenIds: (id: string) => id === "root" ? children : [],
                getParentId: (id: string) => indexById.has(id) ? "root" : null,
                getPath: (id: string) => id === "root" ? ["root"] : ["root", id],
                indexInParent: (id: string) => indexById.get(id) ?? -1,
            },
            queryBlocksBetween: vi.fn().mockName("queryBlocksBetween"),
        };
        const selection = {
            start: { blockId: "root", type: "boundary", index: 10 },
            end: { blockId: "root", type: "boundary", index: 90 },
            getTableCellSelection: () => null,
            collapsed: false,
        } as any;

        expect(getMountedSelectionCoveredBlockIds(selection, doc as any, ["p0", "p10", "p50", "p89", "p90", "p99"])).toEqual(["p10", "p50", "p89"]);
        expect(doc.queryBlocksBetween).not.toHaveBeenCalled();
    });

    it("materializes deep text coverage from the model without block components", () => {
        const children: Record<string, string[]> = {
            root: ["callout", "middle", "p2"],
            callout: ["p1", "callout-tail"],
            p1: [],
            "callout-tail": [],
            middle: [],
            p2: [],
        };
        const parent: Record<string, string | null> = {
            root: null,
            callout: "root",
            p1: "callout",
            "callout-tail": "callout",
            middle: "root",
            p2: "root",
        };
        const path = (id: string): string[] => {
            const result: string[] = [];
            let current: string | null = id;
            while (current) {
                result.unshift(current);
                current = parent[current];
            }
            return result;
        };
        const doc = {
            model: {
                getChildrenIds: (id: string) => children[id] ?? [],
                getParentId: (id: string) => parent[id] ?? null,
                getPath: path,
                indexInParent: (id: string) => {
                    const parentId = parent[id];
                    return parentId ? children[parentId].indexOf(id) : -1;
                },
            },
            queryBlocksBetween: vi.fn().mockName("queryBlocksBetween"),
        };
        const selection = {
            start: { blockId: "p1", type: "text", offset: 1 },
            end: { blockId: "p2", type: "text", offset: 1 },
            firstBlockId: "p1",
            lastBlockId: "p2",
            commonParent: "root",
            getTableCellSelection: () => null,
            collapsed: false,
            isInSameBlock: false,
        } as any;

        expect(getSelectionCoveredBlockIds(selection, doc as any)).toEqual([
            "p1",
            "callout-tail",
            "middle",
            "p2",
        ]);
        expect(doc.queryBlocksBetween).not.toHaveBeenCalled();
    });
});
