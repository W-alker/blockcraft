import { BlockNodeType, IBlockSnapshot } from "../../block-std/types/block.type";
import { expandSparseRowsToTableSnapshot, normalizeTableSnapshot, } from "./table-snapshot-normalizer";

function p(id: string, text = ""): IBlockSnapshot {
    return {
        id,
        flavour: "paragraph",
        nodeType: BlockNodeType.editable,
        props: {},
        meta: {},
        children: text ? [{ insert: text }] : [],
    };
}

function cell(id: string, text = "", props: Record<string, any> = {}, children?: IBlockSnapshot[]): IBlockSnapshot {
    return {
        id,
        flavour: "table-cell",
        nodeType: BlockNodeType.block,
        props,
        meta: {},
        children: children ?? [p(`${id}-p`, text)],
    };
}

function row(id: string, cells: IBlockSnapshot[], props: Record<string, any> = {}): IBlockSnapshot {
    return {
        id,
        flavour: "table-row",
        nodeType: BlockNodeType.block,
        props,
        meta: {},
        children: cells,
    };
}

function table(rows: IBlockSnapshot[], props: Record<string, any> = {}): IBlockSnapshot {
    return {
        id: "table-1",
        flavour: "table",
        nodeType: BlockNodeType.block,
        props,
        meta: {},
        children: rows,
    };
}

function cellText(snapshot: IBlockSnapshot): string {
    return (snapshot.children as IBlockSnapshot[])
        .map(child => Array.isArray(child.children)
        ? (child.children as Array<{
            insert?: unknown;
        }>)
            .map(op => (typeof op.insert === "string" ? op.insert : ""))
            .join("")
        : "")
        .join("\n");
}

describe("TableSnapshotNormalizer", () => {
    it("pads earlier shorter rows retroactively and aligns colWidths", () => {
        const snap = table([
            row("r0", [cell("c00", "A")]),
            row("r1", [cell("c10", "B"), cell("c11", "C"), cell("c12", "D")]),
        ], { colWidths: [80] });

        normalizeTableSnapshot(snap, { defaultColWidth: 120 });

        const rows = snap.children as IBlockSnapshot[];
        expect(rows.map(r => r.children.length)).toEqual([3, 3]);
        expect(snap.props["colWidths"]).toEqual([80, 80, 80]);
    });

    it("clamps out-of-bounds spans, restores orphan hidden cells, and strips canonical 1s", () => {
        const snap = table([
            row("r0", [
                cell("c00", "A", { rowspan: 99, colspan: 1 }),
                cell("c01", "B", { rowspan: 1, colspan: 99 }),
            ]),
            row("r1", [
                cell("c10", "", { display: "none" }),
                cell("c11", "", { display: "none" }, []),
            ]),
        ]);

        normalizeTableSnapshot(snap);

        const rows = snap.children as IBlockSnapshot[];
        const r0 = rows[0].children as IBlockSnapshot[];
        const r1 = rows[1].children as IBlockSnapshot[];

        expect(r0[0].props["rowspan"]).toBe(2);
        expect("colspan" in r0[0].props).toBe(false);
        expect("rowspan" in r0[1].props).toBe(false);
        expect("colspan" in r0[1].props).toBe(false);
        expect(r1[0].props["display"]).toBe("none");
        expect(r1[0].children.length).toBe(0);
        // c11 was an orphan hidden cell (c01 had rowspan=1), so it is restored visible with 1 paragraph.
        expect("display" in r1[1].props).toBe(false);
        expect(r1[1].children.length).toBe(1);
    });

    it("resolves overlapping merges deterministically while migrating covered visible content", () => {
        const snap = table([
            row("r0", [
                cell("c00", "Master", { rowspan: 2, colspan: 2 }),
                cell("c01", "ConflictRight", { colspan: 2 }),
                cell("c02", "C02"),
            ]),
            row("r1", [
                cell("c10", "", { display: "none" }),
                cell("c11", "ConflictCorner"),
                cell("c12", "C12"),
            ]),
        ]);

        normalizeTableSnapshot(snap);

        const rows = snap.children as IBlockSnapshot[];
        const r0 = rows[0].children as IBlockSnapshot[];
        const r1 = rows[1].children as IBlockSnapshot[];

        expect(r0[0].props["rowspan"]).toBe(2);
        expect(r0[0].props["colspan"]).toBe(2);
        expect(cellText(r0[0])).toBe("Master\nConflictRight\nConflictCorner");

        for (const hidden of [r0[1], r1[0], r1[1]]) {
            expect(hidden.props["display"]).toBe("none");
            expect("rowspan" in hidden.props).toBe(false);
            expect("colspan" in hidden.props).toBe(false);
            expect(hidden.children).toEqual([]);
        }

        expect(cellText(r0[2])).toBe("C02");
        expect(cellText(r1[2])).toBe("C12");
    });

    it("expands interleaved sparse HTML rowspan/colspan tables without shifting columns", () => {
        // 3x3 layout:
        // Row 0: (0,0) rowspan=2, (0,1) colspan=2
        // Row 1: (1,1) normal,    (1,2) rowspan=2
        // Row 2: (2,0) colspan=2
        const sparse = table([
            row("r0", [cell("a", "A", { rowspan: 2 }), cell("b", "B", { colspan: 2 })]),
            row("r1", [cell("c", "C"), cell("d", "D", { rowspan: 2 })]),
            row("r2", [cell("e", "E", { colspan: 2 })]),
        ]);

        expandSparseRowsToTableSnapshot(sparse);

        const rows = sparse.children as IBlockSnapshot[];
        expect(rows.map(r => r.children.length)).toEqual([3, 3, 3]);
        expect(sparse.props["colWidths"]).toEqual([120, 120, 120]);

        const r0 = rows[0].children as IBlockSnapshot[];
        const r1 = rows[1].children as IBlockSnapshot[];
        const r2 = rows[2].children as IBlockSnapshot[];

        expect(cellText(r0[0])).toBe("A");
        expect(r0[0].props["rowspan"]).toBe(2);
        expect(cellText(r0[1])).toBe("B");
        expect(r0[1].props["colspan"]).toBe(2);
        expect(r0[2].props["display"]).toBe("none");
        expect(r0[2].children).toEqual([]);

        expect(r1[0].props["display"]).toBe("none");
        expect(r1[0].children).toEqual([]);
        expect(cellText(r1[1])).toBe("C");
        expect(cellText(r1[2])).toBe("D");
        expect(r1[2].props["rowspan"]).toBe(2);

        expect(cellText(r2[0])).toBe("E");
        expect(r2[0].props["colspan"]).toBe(2);
        expect(r2[1].props["display"]).toBe("none");
        expect(r2[1].children).toEqual([]);
        expect(r2[2].props["display"]).toBe("none");
        expect(r2[2].children).toEqual([]);
    });

    it("is idempotent on repeated normalization", () => {
        const snap = table([
            row("r0", [cell("a", "A", { rowspan: 2, colspan: 2 })]),
            row("r1", [cell("b", "B")]),
        ]);

        const once = JSON.stringify(expandSparseRowsToTableSnapshot(snap));
        const twice = JSON.stringify(normalizeTableSnapshot(snap));
        expect(twice).toBe(once);
    });
});
