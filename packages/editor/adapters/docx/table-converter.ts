import {BlockNodeType, type BlockSnapshot} from '@ccc/blockcraft/framework/model';
import {
  createParagraphBlockSnapshot,
  createTableBlockSnapshot,
  createTableCellBlockSnapshot,
  generateId,
  normalizeTableSnapshot,
} from '@ccc/blockcraft/framework/block-std/primitives';
import type {DocxStyles, RunStyleProps} from './styles-and-numbering';
import {resolveOoxmlColor, type DocxTheme} from './theme-and-color';
import type {DocxImportWarning} from './types';
import {unwrapAlternateContentChildren, xmlAttr, xmlChild, xmlChildren, type XmlElement} from './xml-parser';

export interface TableConversionCallbacks {
  readonly theme: DocxTheme;
  readonly styles: DocxStyles;
  readonly warnings: DocxImportWarning[];
  /** Word page content width in twips (defaults to A4 printable width ~9026 twips). */
  readonly pageContentWidthTwips?: number;
  readonly convertParagraphInCell: (
    pEl: XmlElement,
    inheritedRunOverride?: RunStyleProps,
  ) => Promise<BlockSnapshot[]>;
}

const DEFAULT_PAGE_CONTENT_TWIPS = 9026;
const PAGE_TABLE_RIGHT_SAFE_GAP_PX = 8;

interface ParsedCellMeta {
  readonly colStart: number;
  readonly colSpan: number;
  readonly vMerge: 'none' | 'restart' | 'continue';
  readonly snapshot: BlockSnapshot;
}

function twipsToPx(twips: number | undefined): number | undefined {
  if (twips === undefined || !Number.isFinite(twips) || twips <= 0) return undefined;
  return Math.max(1, Math.round(twips / 15));
}

function parseIntAttr(el: XmlElement | undefined, name: string): number | undefined {
  const raw = xmlAttr(el, name);
  if (raw === undefined) return undefined;
  const parsed = Number.parseInt(raw, 10);
  return Number.isFinite(parsed) ? parsed : undefined;
}

function resolveCellVerticalAlign(tcPr: XmlElement | undefined): 'top' | 'middle' | 'bottom' {
  const val = xmlAttr(xmlChild(tcPr, 'vAlign'), 'val')?.toLowerCase();
  if (val === 'center') return 'middle';
  if (val === 'bottom') return 'bottom';
  return 'top';
}

function resolveCellFill(tcPr: XmlElement | undefined, theme: DocxTheme): string | undefined {
  const shd = xmlChild(tcPr, 'shd');
  if (!shd) return undefined;
  const fill = resolveOoxmlColor(
    xmlAttr(shd, 'fill'),
    xmlAttr(shd, 'themeFill'),
    xmlAttr(shd, 'themeFillTint'),
    xmlAttr(shd, 'themeFillShade'),
    theme,
  );
  if (!fill || fill === '#FFFFFF') return undefined;
  return fill;
}

/**
 * Flatten a nested `<w:tbl>` inside a table cell into readable paragraphs,
 * respecting BlockCraft `TableCellBlockSchema.metadata.excludeChildren: ['table*', ...]`.
 */
async function flattenNestedTable(
  nestedTbl: XmlElement,
  cb: TableConversionCallbacks,
  inheritedRunOverride?: RunStyleProps,
): Promise<BlockSnapshot[]> {
  cb.warnings.push({
    code: 'nested-table-flattened',
    message: '检测到表格内嵌套表格，已自动展平为单元格段落内容',
  });
  const out: BlockSnapshot[] = [];
  for (const row of xmlChildren(nestedTbl, 'tr')) {
    for (const tc of xmlChildren(row, 'tc')) {
      for (const child of unwrapAlternateContentChildren(tc)) {
        if (child.localName === 'p') {
          out.push(...(await cb.convertParagraphInCell(child, inheritedRunOverride)));
        } else if (child.localName === 'tbl') {
          out.push(...(await flattenNestedTable(child, cb, inheritedRunOverride)));
        } else if (child.localName === 'sdt') {
          const sdtContent = xmlChild(child, 'sdtContent');
          if (sdtContent) {
            for (const inner of unwrapAlternateContentChildren(sdtContent)) {
              if (inner.localName === 'p') {
                out.push(...(await cb.convertParagraphInCell(inner, inheritedRunOverride)));
              }
            }
          }
        }
      }
    }
  }
  return out;
}

function collectCellBlockElements(tc: XmlElement): XmlElement[] {
  const out: XmlElement[] = [];
  for (const child of unwrapAlternateContentChildren(tc)) {
    if (child.localName === 'sdt') {
      const sdtContent = xmlChild(child, 'sdtContent');
      if (sdtContent) {
        out.push(...collectCellBlockElements(sdtContent));
      }
    } else if (child.localName === 'p' || child.localName === 'tbl') {
      out.push(child);
    }
  }
  return out;
}

function collectTableRows(tbl: XmlElement): XmlElement[] {
  const rows: XmlElement[] = [];
  for (const child of unwrapAlternateContentChildren(tbl)) {
    if (child.localName === 'tr') {
      rows.push(child);
    } else if (child.localName === 'sdt') {
      const sdtContent = xmlChild(child, 'sdtContent');
      if (sdtContent) {
        rows.push(...collectTableRows(sdtContent));
      }
    }
  }
  return rows;
}

export async function convertWordTable(
  tblEl: XmlElement,
  cb: TableConversionCallbacks,
): Promise<BlockSnapshot | null> {
  const trElements = collectTableRows(tblEl);
  if (trElements.length === 0) return null;

  const tblPr = xmlChild(tblEl, 'tblPr');
  const tblStyleId = xmlAttr(xmlChild(tblPr, 'tblStyle'), 'val');
  const tblStyle = tblStyleId ? cb.styles.tableStyles.get(tblStyleId) : undefined;
  const tblLook = xmlChild(tblPr, 'tblLook');
  const useFirstRowStyle = tblLook ? xmlAttr(tblLook, 'firstRow') !== '0' : true;
  const useBandRowStyle = tblLook ? xmlAttr(tblLook, 'noHBand') !== '1' : false;

  // Read grid column widths from <w:tblGrid><w:gridCol w:w="..."/>
  const tblGrid = xmlChild(tblEl, 'tblGrid');
  const rawGridTwips: number[] = xmlChildren(tblGrid, 'gridCol')
    .map(col => parseIntAttr(col, 'w') ?? 1800);
  const gridColWidths: number[] = rawGridTwips.map(tw => {
    const px = twipsToPx(tw);
    return px !== undefined ? Math.max(50, px) : 120;
  });

  // Check whether this Word table spans full page width (via tblW pct or grid width ≈ page printable width)
  const tblW = xmlChild(tblPr, 'tblW');
  const tblWType = (xmlAttr(tblW, 'type') ?? '').toLowerCase();
  const tblWVal = parseIntAttr(tblW, 'w');
  const pageContentTwips = cb.pageContentWidthTwips ?? DEFAULT_PAGE_CONTENT_TWIPS;
  const pageContentPx = Math.max(320, Math.round(pageContentTwips / 15) - PAGE_TABLE_RIGHT_SAFE_GAP_PX);
  const totalRawTwips = rawGridTwips.reduce((sum, v) => sum + v, 0);
  const isFullWidthWordTable =
    (tblWType === 'pct' && tblWVal !== undefined && tblWVal >= 4500) ||
    (totalRawTwips > 0 && totalRawTwips >= pageContentTwips * 0.78 && totalRawTwips <= pageContentTwips * 1.15);

  // First pass: parse every row's physical cells and track maximum column count
  const parsedRows: {height?: number; cells: ParsedCellMeta[]}[] = [];
  let maxCols = gridColWidths.length;

  for (let rowIdx = 0; rowIdx < trElements.length; rowIdx++) {
    const tr = trElements[rowIdx]!;
    const trPr = xmlChild(tr, 'trPr');
    const trHeight = twipsToPx(parseIntAttr(xmlChild(trPr, 'trHeight'), 'val'));
    const gridBefore = parseIntAttr(xmlChild(trPr, 'gridBefore'), 'val') ?? 0;
    const isHeaderRow =
      useFirstRowStyle && (rowIdx === 0 || Boolean(xmlChild(trPr, 'tblHeader')));

    const inheritedRunOverride: RunStyleProps | undefined =
      isHeaderRow && tblStyle && (tblStyle.firstRowBold || tblStyle.firstRowColor)
        ? {
            ...(tblStyle.firstRowBold ? {bold: true} : {}),
            ...(tblStyle.firstRowColor ? {color: tblStyle.firstRowColor} : {}),
          }
        : undefined;

    const rowCells: ParsedCellMeta[] = [];
    let colCursor = Math.max(0, gridBefore);

    const tcElements: XmlElement[] = [];
    for (const child of unwrapAlternateContentChildren(tr)) {
      if (child.localName === 'tc') {
        tcElements.push(child);
      } else if (child.localName === 'sdt') {
        const content = xmlChild(child, 'sdtContent');
        if (content) {
          for (const inner of unwrapAlternateContentChildren(content)) {
            if (inner.localName === 'tc') tcElements.push(inner);
          }
        }
      }
    }

    for (const tc of tcElements) {
      const tcPr = xmlChild(tc, 'tcPr');
      const colSpan = Math.max(1, parseIntAttr(xmlChild(tcPr, 'gridSpan'), 'val') ?? 1);

      const vMergeEl = xmlChild(tcPr, 'vMerge');
      let vMerge: ParsedCellMeta['vMerge'] = 'none';
      if (vMergeEl) {
        const vmVal = xmlAttr(vMergeEl, 'val')?.toLowerCase();
        vMerge = vmVal === 'restart' ? 'restart' : 'continue';
      }

      const cellSnap = createTableCellBlockSnapshot();
      cellSnap.props['verticalAlign'] = resolveCellVerticalAlign(tcPr);

      const explicitFill = resolveCellFill(tcPr, cb.theme);
      const styleFill = isHeaderRow
        ? tblStyle?.firstRowFill
        : useBandRowStyle && rowIdx % 2 === 1
          ? tblStyle?.bandRowFill
          : undefined;
      const finalFill = explicitFill ?? styleFill;
      if (finalFill) {
        cellSnap.props['backColor'] = finalFill;
      }

      if (vMerge !== 'continue') {
        const blocks: BlockSnapshot[] = [];
        for (const blockEl of collectCellBlockElements(tc)) {
          if (blockEl.localName === 'p') {
            blocks.push(...(await cb.convertParagraphInCell(blockEl, inheritedRunOverride)));
          } else if (blockEl.localName === 'tbl') {
            blocks.push(...(await flattenNestedTable(blockEl, cb, inheritedRunOverride)));
          }
        }
        cellSnap.children = blocks.length > 0 ? blocks : [createParagraphBlockSnapshot()];
      } else {
        cellSnap.children = [];
      }

      // Fallback column width from cell <w:tcW w:type="dxa"> if tblGrid was missing
      if (gridColWidths.length === 0 && colSpan === 1) {
        const tcW = xmlChild(tcPr, 'tcW');
        const tcWType = (xmlAttr(tcW, 'type') ?? 'dxa').toLowerCase();
        if (tcWType === 'dxa') {
          const px = twipsToPx(parseIntAttr(tcW, 'w'));
          if (px && !gridColWidths[colCursor]) {
            gridColWidths[colCursor] = Math.max(50, px);
          }
        }
      }

      rowCells.push({
        colStart: colCursor,
        colSpan,
        vMerge,
        snapshot: cellSnap,
      });

      colCursor += colSpan;
    }

    if (colCursor > maxCols) maxCols = colCursor;
    parsedRows.push({height: trHeight, cells: rowCells});
  }

  if (maxCols <= 0) return null;

  // Second pass: expand into a dense rectangular matrix of BlockSnapshot cells
  // handling both horizontal `gridSpan` and vertical `vMerge` cleanly.
  const matrix: BlockSnapshot[][] = [];
  // Track the anchor cell for active vertical merges at each column index
  const activeVMergeAnchor = new Array<BlockSnapshot | null>(maxCols).fill(null);

  for (let r = 0; r < parsedRows.length; r++) {
    const rowData = parsedRows[r]!;
    const denseRow = new Array<BlockSnapshot | null>(maxCols).fill(null);

    for (const meta of rowData.cells) {
      const startCol = meta.colStart;
      if (startCol >= maxCols) continue;
      const span = Math.min(meta.colSpan, maxCols - startCol);

      if (meta.vMerge === 'continue') {
        const anchor = activeVMergeAnchor[startCol];
        if (anchor) {
          const prevRowspan = typeof anchor.props['rowspan'] === 'number' ? anchor.props['rowspan'] : 1;
          anchor.props['rowspan'] = prevRowspan + 1;
          const hidden = createTableCellBlockSnapshot();
          hidden.props['display'] = 'none';
          hidden.children = [];
          denseRow[startCol] = hidden;
        } else {
          // Malformed continue without restart: degrade to visible empty cell
          meta.snapshot.children = [createParagraphBlockSnapshot()];
          if (span > 1) meta.snapshot.props['colspan'] = span;
          denseRow[startCol] = meta.snapshot;
        }
      } else {
        if (span > 1) {
          meta.snapshot.props['colspan'] = span;
        }
        denseRow[startCol] = meta.snapshot;
        if (meta.vMerge === 'restart') {
          activeVMergeAnchor[startCol] = meta.snapshot;
        } else {
          activeVMergeAnchor[startCol] = null;
        }
      }

      // Fill covered horizontal span columns with hidden cells
      for (let offset = 1; offset < span; offset++) {
        const hidden = createTableCellBlockSnapshot();
        hidden.props['display'] = 'none';
        hidden.children = [];
        denseRow[startCol + offset] = hidden;
        if (meta.vMerge !== 'continue') {
          activeVMergeAnchor[startCol + offset] = null;
        }
      }
    }

    // Fill any uncovered trailing/leading slots with normal empty cells
    const finalizedRow: BlockSnapshot[] = [];
    for (let c = 0; c < maxCols; c++) {
      if (denseRow[c]) {
        finalizedRow.push(denseRow[c]!);
      } else {
        activeVMergeAnchor[c] = null;
        finalizedRow.push(createTableCellBlockSnapshot());
      }
    }
    matrix.push(finalizedRow);
  }

  const rowSnapshots: BlockSnapshot[] = matrix.map((cells, idx) => ({
    id: generateId(),
    flavour: 'table-row',
    nodeType: BlockNodeType.block,
    props: parsedRows[idx]?.height ? {height: parsedRows[idx]!.height} : {},
    meta: {},
    children: cells,
  }));

  const table = createTableBlockSnapshot(rowSnapshots.length, maxCols);
  if (gridColWidths.length > 0) {
    // Fit full-width and oversized tables cleanly inside the document's printable page width
    // so paginated views never clip the right-most column while preserving column ratios.
    let colWidths = Array.from({length: maxCols}, (_, idx) => gridColWidths[idx] ?? 120);
    const totalPx = colWidths.reduce((sum, w) => sum + w, 0);
    if (totalPx > 0 && (totalPx > pageContentPx || (isFullWidthWordTable && totalPx < pageContentPx))) {
      const scale = pageContentPx / totalPx;
      colWidths = colWidths.map(w => Math.max(50, Math.floor(w * scale)));
    }
    delete table.props['columnSizing'];
    table.props['colWidths'] = colWidths;
  } else {
    table.props['columnSizing'] = 'auto';
  }
  table.children = rowSnapshots;

  return normalizeTableSnapshot(table, {
    defaultColWidth: 120,
    createEmptyParagraph: () => createParagraphBlockSnapshot(),
    createEmptyCell: () => createTableCellBlockSnapshot(),
    preserveRowHeight: true,
  });
}
