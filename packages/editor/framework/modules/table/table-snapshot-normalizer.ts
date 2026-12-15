import {BlockNodeType, IBlockSnapshot} from "../../block-std/types/block.type";
import type {DeltaInsert} from "../../model";
import {generateId} from "../../utils/id";

export interface NormalizeTableSnapshotOptions {
  /** Fallback width when `colWidths` is missing or contains invalid items. Default: 120. */
  defaultColWidth?: number;
  /** Create a default empty paragraph snapshot for visible cells with no children. */
  createEmptyParagraph?: () => IBlockSnapshot;
  /** Create an empty visible `table-cell` snapshot when padding ragged rows. */
  createEmptyCell?: () => IBlockSnapshot;
  /** Create an empty hidden (`display: 'none'`, `children: []`) `table-cell` snapshot. */
  createHiddenCell?: () => IBlockSnapshot;
  /** Whether to keep valid positive `table-row.props.height` values. Default: true. */
  preserveRowHeight?: boolean;
}

export function createDefaultTableParagraphSnapshot(): IBlockSnapshot {
  return {
    id: generateId(),
    flavour: "paragraph",
    nodeType: BlockNodeType.editable,
    props: {},
    meta: {},
    children: [],
  };
}

export function createDefaultVisibleTableCellSnapshot(
  createEmptyParagraph: () => IBlockSnapshot = createDefaultTableParagraphSnapshot,
): IBlockSnapshot {
  return {
    id: generateId(),
    flavour: "table-cell",
    nodeType: BlockNodeType.block,
    props: {
      verticalAlign: "top",
    },
    meta: {},
    children: [createEmptyParagraph()],
  };
}

export function createDefaultHiddenTableCellSnapshot(): IBlockSnapshot {
  return {
    id: generateId(),
    flavour: "table-cell",
    nodeType: BlockNodeType.block,
    props: {
      verticalAlign: "top",
      display: "none",
    },
    meta: {},
    children: [],
  };
}

export function createDefaultTableRowSnapshot(
  cellCount = 0,
  createEmptyCell: () => IBlockSnapshot = createDefaultVisibleTableCellSnapshot,
): IBlockSnapshot {
  const children: IBlockSnapshot[] = [];
  for (let index = 0; index < cellCount; index++) {
    children.push(createEmptyCell());
  }
  return {
    id: generateId(),
    flavour: "table-row",
    nodeType: BlockNodeType.block,
    props: {},
    meta: {},
    children,
  };
}

export function isTableCellSnapshotNonEmpty(cell: IBlockSnapshot): boolean {
  const children = Array.isArray(cell.children) ? (cell.children as IBlockSnapshot[]) : [];
  if (children.length === 0) return false;
  if (children.length > 1) return true;
  const first = children[0];
  if (!first || typeof first !== "object") return false;
  if (first.flavour !== "paragraph") return true;
  if (!Array.isArray(first.children) || first.children.length === 0) return false;
  return (first.children as DeltaInsert[]).some(op => {
    if (!op || typeof op !== "object") return false;
    if (typeof op.insert === "string") return op.insert.length > 0;
    return op.insert !== null && op.insert !== undefined;
  });
}

function readSpanValue(value: unknown): number {
  if (typeof value === "number" && Number.isInteger(value) && value >= 1) {
    return value;
  }
  if (typeof value === "string" && /^\d+$/.test(value.trim())) {
    const parsed = Number.parseInt(value.trim(), 10);
    if (Number.isSafeInteger(parsed) && parsed >= 1) return parsed;
  }
  return 1;
}

export function normalizeTableColumnWidths(
  rawWidths: unknown,
  columnCount: number,
  defaultColWidth = 120,
): number[] {
  if (columnCount <= 0) return [];
  const source = Array.isArray(rawWidths) ? rawWidths : [];
  const validSource = source.filter(
    (value): value is number =>
      typeof value === "number" && Number.isFinite(value) && value > 0,
  );
  const fallback = validSource.length > 0
    ? Math.max(50, Math.floor(validSource.reduce((sum, w) => sum + w, 0) / validSource.length))
    : Math.max(50, defaultColWidth);

  const normalized: number[] = [];
  for (let index = 0; index < columnCount; index++) {
    const raw = source[index];
    normalized.push(
      typeof raw === "number" && Number.isFinite(raw) && raw > 0 ? raw : fallback,
    );
  }
  return normalized;
}

function ensurePlainObject<T extends Record<string, any>>(value: unknown): T {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as T)
    : ({} as T);
}

function appendCellChildrenPreservingContent(
  target: IBlockSnapshot,
  incoming: IBlockSnapshot[],
): void {
  if (!incoming.length) return;
  if (!isTableCellSnapshotNonEmpty(target)) {
    target.children = [...incoming];
    return;
  }
  const existing = Array.isArray(target.children) ? (target.children as IBlockSnapshot[]) : [];
  target.children = [...existing, ...incoming];
}

/**
 * Anti-corruption layer for table snapshots (HTML/Markdown/YNE/Clipboard/Agent).
 *
 * Guarantees all 6 table invariants deterministically in-place before the
 * snapshot enters Yjs:
 * 1. Rectangular physical grid (all rows padded to uniform `columnCount`);
 * 2. Exact coordinate partition (clamped/non-overlapping merges, no orphan hidden cells);
 * 3. Canonical props (no `rowspan: 1`, `colspan: 1`, `display: null`, or invalid spans);
 * 4. Every visible cell has at least one child block;
 * 5. Every hidden covered cell has `display: 'none'` and `children: []` (zero redundancy);
 * 6. Any conflicting visible cell covered by an earlier master migrates its non-empty
 *    children into the winning master rather than burying user content;
 * 7. `colWidths` is aligned to exact `columnCount` with valid positive numbers.
 */
export function normalizeTableSnapshot(
  snapshot: IBlockSnapshot,
  options: NormalizeTableSnapshotOptions = {},
): IBlockSnapshot {
  if (!snapshot || snapshot.flavour !== "table") return snapshot;

  const defaultColWidth = options.defaultColWidth ?? 120;
  const createEmptyParagraph = options.createEmptyParagraph ?? createDefaultTableParagraphSnapshot;
  const createEmptyCell =
    options.createEmptyCell ?? (() => createDefaultVisibleTableCellSnapshot(createEmptyParagraph));
  const preserveRowHeight = options.preserveRowHeight ?? true;

  snapshot.props = ensurePlainObject(snapshot.props);
  snapshot.meta = ensurePlainObject(snapshot.meta);

  const rawRows = Array.isArray(snapshot.children) ? (snapshot.children as IBlockSnapshot[]) : [];
  const rows = rawRows.filter(
    row => !!row && typeof row === "object" && row.flavour === "table-row",
  );
  snapshot.children = rows;

  const rowCount = rows.length;
  if (rowCount === 0) {
    snapshot.props["colWidths"] = [];
    return snapshot;
  }

  let colCount = 0;
  for (const row of rows) {
    row.props = ensurePlainObject(row.props);
    row.meta = ensurePlainObject(row.meta);
    if (!preserveRowHeight) {
      delete row.props["height"];
    }
    const rawCells = Array.isArray(row.children) ? (row.children as IBlockSnapshot[]) : [];
    const cells = rawCells.filter(
      cell => !!cell && typeof cell === "object" && cell.flavour === "table-cell",
    );
    row.children = cells;
    if (cells.length > colCount) colCount = cells.length;
  }

  if (colCount === 0) {
    const configured = Array.isArray(snapshot.props["colWidths"])
      ? (snapshot.props["colWidths"] as unknown[]).length
      : 0;
    colCount = Math.max(1, configured);
  }

  for (const row of rows) {
    const cells = row.children as IBlockSnapshot[];
    while (cells.length < colCount) {
      cells.push(createEmptyCell());
    }
    for (const cell of cells) {
      cell.props = ensurePlainObject(cell.props);
      cell.meta = ensurePlainObject(cell.meta);
      if (!Array.isArray(cell.children)) {
        cell.children = [];
      }
    }
  }

  // Pass 1: Deterministic exact-partition placement (top->bottom, left->right).
  type OwnerRef = {master: IBlockSnapshot; r: number; c: number};
  const ownerAt: Array<Array<OwnerRef | null>> = Array.from(
    {length: rowCount},
    () => new Array<OwnerRef | null>(colCount).fill(null),
  );
  const resolvedSpans = new Map<IBlockSnapshot, {rowspan: number; colspan: number}>();

  for (let r = 0; r < rowCount; r++) {
    const cells = rows[r].children as IBlockSnapshot[];
    for (let c = 0; c < colCount; c++) {
      const cell = cells[c];
      if (cell.props["display"] === "none") continue;
      if (ownerAt[r][c] !== null) continue;

      const requestedRowspan = readSpanValue(cell.props["rowspan"]);
      const requestedColspan = readSpanValue(cell.props["colspan"]);
      const maxCol = Math.min(colCount, c + requestedColspan);
      const maxRow = Math.min(rowCount, r + requestedRowspan);

      let actualColspan = 0;
      for (let cc = c; cc < maxCol; cc++) {
        if (ownerAt[r][cc] !== null) break;
        actualColspan++;
      }
      actualColspan = Math.max(1, actualColspan);

      let actualRowspan = 0;
      for (let rr = r; rr < maxRow; rr++) {
        let rowFree = true;
        for (let cc = c; cc < c + actualColspan; cc++) {
          if (ownerAt[rr][cc] !== null) {
            rowFree = false;
            break;
          }
        }
        if (!rowFree) break;
        actualRowspan++;
      }
      actualRowspan = Math.max(1, actualRowspan);

      for (let rr = r; rr < r + actualRowspan; rr++) {
        for (let cc = c; cc < c + actualColspan; cc++) {
          ownerAt[rr][cc] = {master: cell, r, c};
        }
      }
      resolvedSpans.set(cell, {rowspan: actualRowspan, colspan: actualColspan});
    }
  }

  // Pass 2: Materialize canonical props, migrate conflicting content, and enforce child invariants.
  for (let r = 0; r < rowCount; r++) {
    const cells = rows[r].children as IBlockSnapshot[];
    for (let c = 0; c < colCount; c++) {
      const cell = cells[c];
      const owner = ownerAt[r][c];

      if (!owner) {
        // Orphan hidden cell: restore visible 1x1 with at least one child block.
        delete cell.props["display"];
        delete cell.props["rowspan"];
        delete cell.props["colspan"];
        if ((cell.children as IBlockSnapshot[]).length === 0) {
          cell.children = [createEmptyParagraph()];
        }
        continue;
      }

      if (owner.r === r && owner.c === c) {
        // Active master cell.
        delete cell.props["display"];
        const span = resolvedSpans.get(cell)!;
        if (span.rowspan > 1) {
          cell.props["rowspan"] = span.rowspan;
        } else {
          delete cell.props["rowspan"];
        }
        if (span.colspan > 1) {
          cell.props["colspan"] = span.colspan;
        } else {
          delete cell.props["colspan"];
        }
        if ((cell.children as IBlockSnapshot[]).length === 0) {
          cell.children = [createEmptyParagraph()];
        }
        continue;
      }

      // Covered cell: migrate any non-empty content to winning master, then hide with zero children.
      if (isTableCellSnapshotNonEmpty(cell)) {
        appendCellChildrenPreservingContent(owner.master, cell.children as IBlockSnapshot[]);
      }
      cell.props["display"] = "none";
      delete cell.props["rowspan"];
      delete cell.props["colspan"];
      cell.children = [];
    }
  }

  snapshot.props["colWidths"] = normalizeTableColumnWidths(
    snapshot.props["colWidths"],
    colCount,
    defaultColWidth,
  );
  return snapshot;
}

/**
 * Expands raw HTML-style sparse table rows (where merged/spanned slots are omitted
 * in subsequent rows/columns) into a rectangular physical grid using a standard
 * 2D occupancy bitmap, then runs `normalizeTableSnapshot`.
 */
export function expandSparseRowsToTableSnapshot(
  tableSnapshot: IBlockSnapshot,
  options: NormalizeTableSnapshotOptions = {},
): IBlockSnapshot {
  const createEmptyParagraph = options.createEmptyParagraph ?? createDefaultTableParagraphSnapshot;
  const createEmptyCell =
    options.createEmptyCell ?? (() => createDefaultVisibleTableCellSnapshot(createEmptyParagraph));
  const createHiddenCell = options.createHiddenCell ?? createDefaultHiddenTableCellSnapshot;

  const rawRows = (Array.isArray(tableSnapshot.children) ? tableSnapshot.children : []).filter(
    (row): row is IBlockSnapshot =>
      !!row && typeof row === "object" && (row as IBlockSnapshot).flavour === "table-row",
  );
  if (!rawRows.length) {
    tableSnapshot.children = [];
    return normalizeTableSnapshot(tableSnapshot, options);
  }

  const grid: Array<Array<IBlockSnapshot | undefined>> = rawRows.map(() => []);
  const rowTemplates: IBlockSnapshot[] = [...rawRows];

  for (let r = 0; r < rawRows.length; r++) {
    const sourceCells = (Array.isArray(rawRows[r].children) ? rawRows[r].children : []).filter(
      (cell): cell is IBlockSnapshot =>
        !!cell && typeof cell === "object" && (cell as IBlockSnapshot).flavour === "table-cell",
    );

    let c = 0;
    for (const cell of sourceCells) {
      cell.props = ensurePlainObject(cell.props);
      cell.meta = ensurePlainObject(cell.meta);

      // Advance past slots already occupied by earlier rowspans/colspans.
      while (grid[r][c] !== undefined) {
        c++;
      }

      // Skip already-hidden placeholders from round-tripped payloads if slot is free
      // (preserve them in place so explicit hidden cells aren't shifted).
      if (cell.props["display"] === "none") {
        cell.children = [];
        delete cell.props["rowspan"];
        delete cell.props["colspan"];
        grid[r][c] = cell;
        c++;
        continue;
      }

      const requestedColspan = readSpanValue(cell.props["colspan"]);
      const requestedRowspan = readSpanValue(cell.props["rowspan"]);
      // Clamp rowspan to existing rows rather than inventing phantom rows at the bottom
      // (matches HTML spec table layout where rowspan exceeding tbody ends at table bottom).
      const clampedRowspan = Math.min(requestedRowspan, rawRows.length - r);

      // Ensure colspan does not stomp over a cell already occupied in row r.
      let actualColspan = 0;
      for (let dc = 0; dc < requestedColspan; dc++) {
        if (grid[r][c + dc] !== undefined) break;
        actualColspan++;
      }
      actualColspan = Math.max(1, actualColspan);

      // Ensure rowspan does not stomp over a slot already occupied in lower rows.
      let actualRowspan = 0;
      for (let dr = 0; dr < clampedRowspan; dr++) {
        let rowFree = true;
        for (let dc = 0; dc < actualColspan; dc++) {
          if (grid[r + dr][c + dc] !== undefined) {
            rowFree = false;
            break;
          }
        }
        if (!rowFree) break;
        actualRowspan++;
      }
      actualRowspan = Math.max(1, actualRowspan);

      if (actualRowspan > 1) cell.props["rowspan"] = actualRowspan;
      else delete cell.props["rowspan"];
      if (actualColspan > 1) cell.props["colspan"] = actualColspan;
      else delete cell.props["colspan"];

      grid[r][c] = cell;
      for (let dr = 0; dr < actualRowspan; dr++) {
        for (let dc = 0; dc < actualColspan; dc++) {
          if (dr === 0 && dc === 0) continue;
          grid[r + dr][c + dc] = createHiddenCell();
        }
      }
      c += actualColspan;
    }
  }

  const colCount = Math.max(0, ...grid.map(row => row.length));
  const normalizedRows: IBlockSnapshot[] = [];
  for (let r = 0; r < rowTemplates.length; r++) {
    const row = rowTemplates[r];
    const rowCells: IBlockSnapshot[] = [];
    for (let c = 0; c < colCount; c++) {
      rowCells.push(grid[r][c] ?? createEmptyCell());
    }
    row.children = rowCells;
    normalizedRows.push(row);
  }
  tableSnapshot.children = normalizedRows;
  return normalizeTableSnapshot(tableSnapshot, options);
}
