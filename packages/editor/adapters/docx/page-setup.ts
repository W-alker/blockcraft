import type {
  DocxPageChromeSlots,
  DocxPageMarginsPx,
  DocxPageNumberFormatHint,
  DocxPageNumberPosition,
  DocxPageNumberSetup,
  DocxPageOrientation,
  DocxPageSetup,
  DocxPageSizeName,
} from './types';
import type {DocxRelationship} from './rels-parser';
import {
  parseXml,
  unwrapAlternateContentChildren,
  xmlAttr,
  xmlChild,
  xmlChildren,
  xmlTextContent,
  type XmlElement,
} from './xml-parser';
import type {ZipArchive} from './zip-reader';

const MM_TO_PT = 72 / 25.4;
const STANDARD_PAGE_SIZES_PT: readonly {
  readonly name: DocxPageSizeName;
  readonly widthPt: number;
  readonly heightPt: number;
}[] = [
  {name: 'A0', widthPt: 841 * MM_TO_PT, heightPt: 1189 * MM_TO_PT},
  {name: 'A1', widthPt: 594 * MM_TO_PT, heightPt: 841 * MM_TO_PT},
  {name: 'A2', widthPt: 420 * MM_TO_PT, heightPt: 594 * MM_TO_PT},
  {name: 'A3', widthPt: 297 * MM_TO_PT, heightPt: 420 * MM_TO_PT},
  {name: 'A4', widthPt: 210 * MM_TO_PT, heightPt: 297 * MM_TO_PT},
  {name: 'A5', widthPt: 148 * MM_TO_PT, heightPt: 210 * MM_TO_PT},
  {name: 'A6', widthPt: 105 * MM_TO_PT, heightPt: 148 * MM_TO_PT},
  {name: 'Letter', widthPt: 612, heightPt: 792},
  {name: 'Legal', widthPt: 612, heightPt: 1008},
  {name: 'Tabloid', widthPt: 792, heightPt: 1224},
];

const DEFAULT_A4_WIDTH_PT = Math.round(210 * MM_TO_PT * 100) / 100;
const DEFAULT_A4_HEIGHT_PT = Math.round(297 * MM_TO_PT * 100) / 100;
const PAGE_SIZE_TOLERANCE_PT = 10;

function parseNum(raw: string | undefined): number | undefined {
  if (raw === undefined) return undefined;
  const n = Number(raw);
  return Number.isFinite(n) ? n : undefined;
}

function twipsToPxClamped(twips: number | undefined, fallback: number, min: number, max: number): number {
  if (twips === undefined || !Number.isFinite(twips)) return fallback;
  const px = Math.round(twips / 15);
  return Math.max(min, Math.min(max, px));
}

function matchStandardPageSize(widthPt: number, heightPt: number): DocxPageSizeName {
  const shortSide = Math.min(widthPt, heightPt);
  const longSide = Math.max(widthPt, heightPt);
  let best: DocxPageSizeName = 'A4';
  let bestDist = Infinity;

  for (const candidate of STANDARD_PAGE_SIZES_PT) {
    const dw = Math.abs(shortSide - candidate.widthPt);
    const dh = Math.abs(longSide - candidate.heightPt);
    if (dw <= PAGE_SIZE_TOLERANCE_PT && dh <= PAGE_SIZE_TOLERANCE_PT) {
      const dist = dw + dh;
      if (dist < bestDist) {
        bestDist = dist;
        best = candidate.name;
      }
    }
  }
  return best;
}

function findPrimarySectPr(bodyEl: XmlElement): XmlElement | undefined {
  // Primary page setup lives in trailing <w:body><w:sectPr>; fallback to last paragraph sectPr
  const direct = xmlChild(bodyEl, 'sectPr');
  if (direct) return direct;
  const children = unwrapAlternateContentChildren(bodyEl);
  for (let i = children.length - 1; i >= 0; i--) {
    const child = children[i]!;
    if (child.localName === 'p') {
      const pSect = xmlChild(xmlChild(child, 'pPr'), 'sectPr');
      if (pSect) return pSect;
    }
  }
  return undefined;
}

function pickChromeReferenceId(sectPr: XmlElement, localName: 'headerReference' | 'footerReference'): string | undefined {
  const refs = xmlChildren(sectPr, localName);
  if (refs.length === 0) return undefined;
  const defaultRef = refs.find(r => (xmlAttr(r, 'type') ?? 'default').toLowerCase() === 'default');
  const chosen = defaultRef ?? refs.find(r => xmlAttr(r, 'type')?.toLowerCase() === 'first') ?? refs[0];
  return xmlAttr(chosen, 'id');
}

interface ParsedParagraphChrome {
  readonly left: string;
  readonly center: string;
  readonly right: string;
}

function normalizeFieldInstruction(instr: string): string | null {
  const upper = instr.trim().toUpperCase();
  if (/^PAGE\b/.test(upper)) {
    if (/ROMAN/.test(upper)) {
      return /\*ROMAN/.test(instr) ? '{page:roman-upper}' : '{page:roman-lower}';
    }
    if (/CHINESENUM|DBNUM/.test(upper)) {
      return '{page:chinese}';
    }
    return '{page}';
  }
  if (/^NUMPAGES\b/.test(upper) || /^SECTIONPAGES\b/.test(upper)) {
    if (/CHINESENUM|DBNUM/.test(upper)) {
      return '{total:chinese}';
    }
    return '{total}';
  }
  return null;
}

/**
 * Extract plain text + `{page}`/`{total}` tokens from a header/footer paragraph,
 * splitting into left / center / right slots by tab stops, `<w:ptab>`, or paragraph alignment.
 */
function parseChromeParagraph(pEl: XmlElement): ParsedParagraphChrome {
  const segments: {slot: 'left' | 'center' | 'right' | 'next'; text: string}[] = [];
  let activeSlot: 'left' | 'center' | 'right' | 'next' = 'left';
  let buffer = '';

  const flush = (pushEmpty = false) => {
    if (buffer || pushEmpty) {
      segments.push({slot: activeSlot, text: buffer});
      buffer = '';
    }
  };

  let fieldState: 'none' | 'instr' | 'result' = 'none';
  let fieldInstr = '';
  let fieldToken: string | null = null;

  const walkInline = (container: XmlElement) => {
    for (const child of unwrapAlternateContentChildren(container)) {
      switch (child.localName) {
        case 'r': {
          const fldChar = xmlChild(child, 'fldChar');
          if (fldChar) {
            const ftype = xmlAttr(fldChar, 'fldCharType')?.toLowerCase();
            if (ftype === 'begin') {
              fieldState = 'instr';
              fieldInstr = '';
              fieldToken = null;
            } else if (ftype === 'separate') {
              fieldState = 'result';
              fieldToken = normalizeFieldInstruction(fieldInstr);
              if (fieldToken) buffer += fieldToken;
            } else if (ftype === 'end') {
              // Fields without a `separate` marker still evaluate on `end`
              if (fieldState === 'instr') {
                const tok = normalizeFieldInstruction(fieldInstr);
                if (tok) buffer += tok;
              }
              fieldState = 'none';
              fieldInstr = '';
              fieldToken = null;
            }
            break;
          }
          if (fieldState === 'instr') {
            for (const it of xmlChildren(child, 'instrText')) {
              fieldInstr += xmlTextContent(it);
            }
            break;
          }
          if (fieldState === 'result' && fieldToken) {
            // Skip cached static page digit when we already emitted `{page}` / `{total}`
            break;
          }
          for (const rChild of unwrapAlternateContentChildren(child)) {
            if (rChild.localName === 't') {
              buffer += xmlTextContent(rChild);
            } else if (rChild.localName === 'tab') {
              // Always advance slot even on consecutive <w:tab/><w:tab/> (left -> empty center -> right)
              flush(activeSlot === 'next');
              activeSlot = 'next';
            } else if (rChild.localName === 'ptab') {
              flush();
              const align = (xmlAttr(rChild, 'alignment') ?? '').toLowerCase();
              activeSlot = align === 'center' ? 'center' : align === 'right' ? 'right' : 'next';
            }
          }
          break;
        }
        case 'fldSimple': {
          const instr = xmlAttr(child, 'instr') ?? '';
          const tok = normalizeFieldInstruction(instr);
          if (tok) {
            buffer += tok;
          } else {
            walkInline(child);
          }
          break;
        }
        case 'sdt': {
          const content = xmlChild(child, 'sdtContent');
          if (content) walkInline(content);
          break;
        }
        case 'hyperlink':
        case 'ins':
        case 'moveTo':
        case 'smartTag':
          walkInline(child);
          break;
        default:
          break;
      }
    }
  };

  walkInline(pEl);
  flush();

  const pPr = xmlChild(pEl, 'pPr');
  const jc = (xmlAttr(xmlChild(pPr, 'jc'), 'val') ?? '').toLowerCase();

  // Single un-tabbed segment uses paragraph alignment directly
  if (segments.length <= 1 && segments[0]?.slot === 'left') {
    const text = (segments[0]?.text ?? '').replace(/\s+/g, ' ').trim();
    if (!text) return {left: '', center: '', right: ''};
    if (jc === 'center') return {left: '', center: text, right: ''};
    if (jc === 'right' || jc === 'end') return {left: '', center: '', right: text};
    return {left: text, center: '', right: ''};
  }

  // Tab / ptab split into up to 3 columns (Word default header/footer tab stops: left, center, right)
  let left = '';
  let center = '';
  let right = '';
  const ordered: ('left' | 'center' | 'right')[] = ['left', 'center', 'right'];
  let nextIdx = 0;

  for (const seg of segments) {
    const cleaned = seg.text.replace(/\s+/g, ' ').trim();
    if (!cleaned) {
      if (seg.slot === 'next') nextIdx = Math.min(2, nextIdx + 1);
      continue;
    }
    let target: 'left' | 'center' | 'right';
    if (seg.slot === 'next') {
      nextIdx = Math.min(2, nextIdx + 1);
      target = ordered[nextIdx]!;
    } else {
      target = seg.slot;
      nextIdx = ordered.indexOf(target);
    }
    if (target === 'left') left = left ? `${left} ${cleaned}` : cleaned;
    else if (target === 'center') center = center ? `${center} ${cleaned}` : cleaned;
    else right = right ? `${right} ${cleaned}` : cleaned;
  }

  return {left, center, right};
}

function mergeSlots(base: {left: string; center: string; right: string}, add: ParsedParagraphChrome): void {
  if (add.left) base.left = base.left ? `${base.left} ${add.left}` : add.left;
  if (add.center) base.center = base.center ? `${base.center} ${add.center}` : add.center;
  if (add.right) base.right = base.right ? `${base.right} ${add.right}` : add.right;
}

function parseChromeXml(xml: string): DocxPageChromeSlots | undefined {
  try {
    const root = parseXml(xml);
    const acc = {left: '', center: '', right: ''};

    const visit = (container: XmlElement) => {
      for (const child of unwrapAlternateContentChildren(container)) {
        if (child.localName === 'p') {
          mergeSlots(acc, parseChromeParagraph(child));
        } else if (child.localName === 'tbl') {
          // Common Word header/footer pattern: 1-row borderless layout table with 2 or 3 cells
          const firstRow = xmlChild(child, 'tr');
          const cells = xmlChildren(firstRow, 'tc');
          if (cells.length === 2) {
            const c0 = cells[0]!;
            const c1 = cells[1]!;
            const leftText = xmlChildren(c0, 'p').map(p => {
              const s = parseChromeParagraph(p);
              return [s.left, s.center, s.right].filter(Boolean).join(' ');
            }).filter(Boolean).join(' ');
            const rightText = xmlChildren(c1, 'p').map(p => {
              const s = parseChromeParagraph(p);
              return [s.left, s.center, s.right].filter(Boolean).join(' ');
            }).filter(Boolean).join(' ');
            mergeSlots(acc, {left: leftText, center: '', right: rightText});
          } else if (cells.length >= 3) {
            const readCell = (tc: XmlElement) =>
              xmlChildren(tc, 'p').map(p => {
                const s = parseChromeParagraph(p);
                return [s.left, s.center, s.right].filter(Boolean).join(' ');
              }).filter(Boolean).join(' ');
            mergeSlots(acc, {
              left: readCell(cells[0]!),
              center: readCell(cells[1]!),
              right: readCell(cells[cells.length - 1]!),
            });
          }
        } else if (child.localName === 'sdt') {
          const content = xmlChild(child, 'sdtContent');
          if (content) visit(content);
        }
      }
    };

    visit(root);
    if (!acc.left && !acc.center && !acc.right) return undefined;
    return acc;
  } catch {
    return undefined;
  }
}

function detectPageNumberFormatHint(template: string): DocxPageNumberFormatHint {
  const t = template.trim();
  const hasTotal = /\{total(?::[a-z-]+)?\}/.test(t);
  if (/\{page:roman-upper\}/.test(t)) return 'roman-upper';
  if (/\{page:roman-lower\}/.test(t)) return 'roman-lower';
  if (/\{page:chinese\}/.test(t)) {
    return hasTotal ? 'chinese-page-total' : 'chinese-page';
  }
  if (/第\s*\{page\}\s*\/\s*\{total\}\s*页/.test(t)) return 'page-fraction';
  if (/第\s*\{page\}\s*页.*共\s*\{total\}\s*页/.test(t)) return 'page-total';
  if (/\{page\}\s*\/\s*\{total\}/.test(t)) return 'fraction';
  if (/第\s*\{page\}\s*页/.test(t)) return 'page';
  if (/^[—–-]\s{2,}\{page\}\s{2,}[—–-]$/.test(t)) return 'dash-wide';
  if (/^[—–-]\s*\{page\}\s*[—–-]$/.test(t)) return 'dash';
  return 'decimal';
}

function isPurePageNumberText(text: string): boolean {
  const stripped = text
    .replace(/\{page(?::[a-z-]+)?\}/g, '')
    .replace(/\{total(?::[a-z-]+)?\}/g, '')
    .replace(/[第页共/／—–\-\s|·()（）[\]]/g, '');
  return stripped.length === 0;
}

function extractPageNumberFromSlots(
  area: 'header' | 'footer',
  slots: DocxPageChromeSlots | undefined,
): {cleanedSlots: DocxPageChromeSlots | undefined; pageNumber?: DocxPageNumberSetup} {
  if (!slots) return {cleanedSlots: undefined};
  const next = {...slots};
  let found: DocxPageNumberSetup | undefined;

  for (const pos of ['center', 'right', 'left'] as const) {
    const val = next[pos];
    if (!val || !/\{page(?::[a-z-]+)?\}/.test(val)) continue;
    const position: DocxPageNumberPosition = `${area}-${pos}`;
    const includesTotal = /\{total(?::[a-z-]+)?\}/.test(val);
    found = {
      enabled: true,
      position,
      includesTotal,
      formatHint: detectPageNumberFormatHint(val),
      template: val,
    };
    if (isPurePageNumberText(val)) {
      next[pos] = '';
    }
    break;
  }

  const hasAnyText = Boolean(next.left || next.center || next.right);
  return {
    cleanedSlots: hasAnyText ? next : undefined,
    pageNumber: found,
  };
}

/**
 * Parse Word `<w:sectPr>` page geometry (paper size, orientation, margins, header/footer distance)
 * and linked default `word/header*.xml` & `word/footer*.xml` chrome into a framework-neutral
 * `DocxPageSetup` structure.
 */
export async function parseDocxPageSetup(
  bodyEl: XmlElement,
  rels: ReadonlyMap<string, DocxRelationship>,
  archive: ZipArchive,
): Promise<DocxPageSetup | undefined> {
  const sectPr = findPrimarySectPr(bodyEl);
  if (!sectPr) return undefined;

  const pgSz = xmlChild(sectPr, 'pgSz');
  const rawW = parseNum(xmlAttr(pgSz, 'w'));
  const rawH = parseNum(xmlAttr(pgSz, 'h'));
  const orientAttr = xmlAttr(pgSz, 'orient')?.toLowerCase();

  const widthPt = rawW && rawW > 0 ? Math.round((rawW / 20) * 100) / 100 : DEFAULT_A4_WIDTH_PT;
  const heightPt = rawH && rawH > 0 ? Math.round((rawH / 20) * 100) / 100 : DEFAULT_A4_HEIGHT_PT;
  const orientation: DocxPageOrientation =
    orientAttr === 'landscape' || widthPt > heightPt ? 'landscape' : 'portrait';
  const pageSize = matchStandardPageSize(widthPt, heightPt);

  const pgMar = xmlChild(sectPr, 'pgMar');
  const margins: DocxPageMarginsPx = {
    top: twipsToPxClamped(parseNum(xmlAttr(pgMar, 'top')), 72, 0, 360),
    right: twipsToPxClamped(parseNum(xmlAttr(pgMar, 'right')), 72, 0, 360),
    bottom: twipsToPxClamped(parseNum(xmlAttr(pgMar, 'bottom')), 72, 0, 360),
    left: twipsToPxClamped(parseNum(xmlAttr(pgMar, 'left')), 72, 0, 360),
  };

  const rawHeaderDist = parseNum(xmlAttr(pgMar, 'header'));
  const rawFooterDist = parseNum(xmlAttr(pgMar, 'footer'));
  const headerDistance = rawHeaderDist !== undefined ? twipsToPxClamped(rawHeaderDist, 48, 0, 200) : undefined;
  const footerDistance = rawFooterDist !== undefined ? twipsToPxClamped(rawFooterDist, 48, 0, 200) : undefined;

  const headerRelId = pickChromeReferenceId(sectPr, 'headerReference');
  const footerRelId = pickChromeReferenceId(sectPr, 'footerReference');

  const headerRel = headerRelId ? rels.get(headerRelId) : undefined;
  const footerRel = footerRelId ? rels.get(footerRelId) : undefined;

  const [headerXml, footerXml] = await Promise.all([
    headerRel && headerRel.targetMode !== 'External' ? archive.readText(headerRel.target) : Promise.resolve(null),
    footerRel && footerRel.targetMode !== 'External' ? archive.readText(footerRel.target) : Promise.resolve(null),
  ]);

  const rawHeader = headerXml ? parseChromeXml(headerXml) : undefined;
  const rawFooter = footerXml ? parseChromeXml(footerXml) : undefined;

  const footerExtract = extractPageNumberFromSlots('footer', rawFooter);
  const headerExtract = extractPageNumberFromSlots('header', rawHeader);
  const pageNumber = footerExtract.pageNumber ?? headerExtract.pageNumber;

  return {
    pageSize,
    orientation,
    widthPt,
    heightPt,
    margins,
    ...(headerDistance !== undefined ? {headerDistance} : {}),
    ...(footerDistance !== undefined ? {footerDistance} : {}),
    ...(headerExtract.cleanedSlots ? {header: headerExtract.cleanedSlots} : {}),
    ...(footerExtract.cleanedSlots ? {footer: footerExtract.cleanedSlots} : {}),
    ...(pageNumber ? {pageNumber} : {}),
  };
}
