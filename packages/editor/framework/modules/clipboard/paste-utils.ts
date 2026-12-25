import type {IBlockSnapshot} from "../../block-std/types/block.type";
import {isOrderedMarkerStyleId} from "../../../global";
import {normalizeTableSnapshot} from "../table/table-snapshot-normalizer";
import {ClipboardDataType} from "./types";

/** Mirrors `MAX_TAB_INDENT_DEPTH` in `InputTransformer`. */
export const MAX_PASTE_INDENT_DEPTH = 8;

function normalizeNonNegativeInt(value: unknown): number {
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
  const baseTarget = normalizeNonNegativeInt(targetDepth);
  const firstDepth = normalizeNonNegativeInt(snapshots[0]?.props?.depth);
  const upperBound = Math.max(normalizeNonNegativeInt(maxDepth), baseTarget);

  for (const snapshot of snapshots) {
    if (!snapshot) continue;
    const srcDepth = normalizeNonNegativeInt(snapshot.props?.depth);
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

function isSameOrderedCounterSnapshot(
  target: {flavour: string; props?: Record<string, unknown>},
  snapshot: IBlockSnapshot | undefined,
): snapshot is IBlockSnapshot {
  if (target.flavour !== 'ordered' || snapshot?.flavour !== 'ordered') return false;
  return normalizeNonNegativeInt(target.props?.['depth']) === normalizeNonNegativeInt(snapshot.props?.['depth'])
    && normalizeNonNegativeInt(target.props?.['heading']) === normalizeNonNegativeInt(snapshot.props?.['heading']);
}

/**
 * Align the leading pasted ordered item when prepending before a non-empty
 * ordered block at offset 0 in the same ordered counter (same rebased depth
 * and heading level):
 *
 * - Resets source-side numbering overrides (`order`, `start`, `continuePrevious`)
 *   so pasted Markdown/copied lists continue the host list instead of restarting at 1.
 * - Inherits the target's marker style when the leading pasted item has none.
 * - Transfers an explicit target `start`/`continuePrevious` boundary onto the
 *   leading pasted item, returning the patch to clear it from `target`.
 */
export function alignOrderedPrependBoundary(
  target: {flavour: string; props?: Record<string, unknown>},
  snapshots: readonly IBlockSnapshot[],
): Record<string, null> | null {
  const first = snapshots[0];
  if (!isSameOrderedCounterSnapshot(target, first)) return null;

  const firstProps = first.props ?? (first.props = {});
  firstProps['order'] = 0;
  delete firstProps['start'];
  delete firstProps['continuePrevious'];

  const targetProps = target.props;
  const targetMs = targetProps?.['ms'];
  if (isOrderedMarkerStyleId(targetMs) && firstProps['ms'] === undefined) {
    firstProps['ms'] = targetMs;
  }

  const targetStart = normalizeNonNegativeInt(targetProps?.['start']);
  const targetContinue = targetProps?.['continuePrevious'];
  const targetPatch: Record<string, null> = {};
  if (targetStart > 0) {
    firstProps['start'] = targetStart;
    targetPatch['start'] = null;
    if (typeof targetContinue === 'boolean') {
      firstProps['continuePrevious'] = targetContinue;
      targetPatch['continuePrevious'] = null;
    }
  } else if (targetContinue === true) {
    firstProps['continuePrevious'] = true;
    targetPatch['continuePrevious'] = null;
  }

  return Object.keys(targetPatch).length ? targetPatch : null;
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
