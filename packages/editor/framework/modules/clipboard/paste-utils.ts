import type {IBlockSnapshot} from "../../block-std/types/block.type";
import {normalizeTableSnapshot} from "../table/table-snapshot-normalizer";
import {ClipboardDataType} from "./types";

/** Mirrors `MAX_TAB_INDENT_DEPTH` in `InputTransformer`. */
export const MAX_PASTE_INDENT_DEPTH = 8;

function normalizePasteDepth(value: unknown): number {
  const num = Number(value ?? 0);
  if (!Number.isFinite(num) || num <= 0) return 0;
  return Math.floor(num);
}

/**
 * Rebase top-level pasted block depths onto `targetDepth` while preserving
 * relative indentation from the first pasted block.
 *
 * - Keeps pasted content from escaping left of `targetDepth` (clamped at `[targetDepth, upperBound]`).
 * - Caps resulting depth at `maxDepth` (default `8`), unless `targetDepth` itself exceeds it.
 * - Mutates only top-level sibling snapshots; nested children inside container blocks keep
 *   their container-local depths untouched.
 */
export function rebasePasteSnapshotsDepth(
  snapshots: readonly IBlockSnapshot[],
  targetDepth: unknown,
  maxDepth = MAX_PASTE_INDENT_DEPTH,
): void {
  if (!snapshots.length) return;
  const baseTarget = normalizePasteDepth(targetDepth);
  const firstDepth = normalizePasteDepth(snapshots[0]?.props?.depth);
  const upperBound = Math.max(normalizePasteDepth(maxDepth), baseTarget);

  for (const snapshot of snapshots) {
    if (!snapshot) continue;
    const srcDepth = normalizePasteDepth(snapshot.props?.depth);
    const nextDepth = Math.min(
      upperBound,
      Math.max(baseTarget, baseTarget + (srcDepth - firstDepth)),
    );
    const currentDepth = snapshot.props?.depth;
    if (currentDepth === nextDepth) continue;
    if (nextDepth === 0 && currentDepth === undefined) continue;
    if (!snapshot.props) {
      snapshot.props = {depth: nextDepth};
    } else {
      snapshot.props.depth = nextDepth;
    }
  }
}

const MARKDOWN_PATTERNS = [
  /(^|\n)\s{0,3}#{1,6}\s+\S+/,
  /(^|\n)\s*([-*+])\s+\S+/,
  /(^|\n)\s*\d+\.\s+\S+/,
  /(^|\n)\s*>\s+\S+/,
  /```[\s\S]*```/,
  /~~~/,
  /\[[^\]]+\]\([^)]+\)/,
  /(^|\n)\s*[-*+]\s+\[[ xX]\]\s+/,
  /(^|\n)\|.+\|\s*(\n|$)/,
  /\$\$[\s\S]*\$\$/,
  /(^|[^\w])(\*\*|__)[^*_]+(\*\*|__)([^\w]|$)/,
];

export function cloneSnapshot<T>(value: T): T {
  if (typeof structuredClone === 'function') {
    return structuredClone(value);
  }
  return JSON.parse(JSON.stringify(value)) as T;
}

export function looksLikeMarkdown(text: string) {
  const normalized = text.trim();
  if (!normalized) return false;
  return MARKDOWN_PATTERNS.some(pattern => pattern.test(normalized));
}

export function isLegacyMarkdownPayload(text: string) {
  return !text.trimStart().startsWith('{\\rtf');
}

export function parseTabularText(text: string) {
  const normalized = text.replace(/\r\n?/g, '\n').replace(/\n+$/g, '');
  if (!normalized.includes('\t')) return null;

  const rows = normalized
    .split('\n')
    .map(row => row.split('\t').map(cell => cell.trim()))
    .filter(row => row.some(cell => cell.length > 0));

  if (!rows.length) return null;

  const colCount = Math.max(...rows.map(row => row.length));
  if (!colCount) return null;

  return rows.map(row => {
    if (row.length === colCount) return row;
    return [...row, ...Array.from({length: colCount - row.length}, () => '')];
  });
}

export function createTableSnapshotFromMatrix(
  doc: BlockCraft.Doc,
  matrix: string[][],
  depth = 0
) {
  const rowCount = Math.max(matrix.length, 1);
  const colCount = Math.max(...matrix.map(row => row.length), 1);
  const normalizedMatrix = matrix.map(row => {
    if (row.length === colCount) return row;
    return [...row, ...Array.from({length: colCount - row.length}, () => '')];
  });

  const tableSnapshot = doc.schemas.createSnapshot('table', [rowCount, colCount]);
  tableSnapshot.props.depth = depth;
  tableSnapshot.props['colWidths'] = Array.from({length: colCount}, () => 100);
  tableSnapshot.children = normalizedMatrix.map(row => {
    const rowSnapshot = doc.schemas.createSnapshot('table-row', [0]);
    rowSnapshot.children = row.map(value => {
      const cellSnapshot = doc.schemas.createSnapshot('table-cell', []);
      cellSnapshot.children = [doc.schemas.createSnapshot('paragraph', [value, {depth: 0}])];
      return cellSnapshot;
    });
    return rowSnapshot;
  });

  return normalizeTableSnapshot(tableSnapshot, {defaultColWidth: 100});
}

export function getMarkdownClipboardText(state: {
  dataTypes: readonly string[]
  getData: (type: ClipboardDataType) => string | null
}) {
  if (state.dataTypes.includes(ClipboardDataType.MARKDOWN)) {
    return state.getData(ClipboardDataType.MARKDOWN);
  }

  if (!state.dataTypes.includes(ClipboardDataType.RTF)) {
    return null;
  }

  const legacyMarkdown = state.getData(ClipboardDataType.RTF);
  if (!legacyMarkdown || !isLegacyMarkdownPayload(legacyMarkdown)) {
    return null;
  }

  return legacyMarkdown;
}
