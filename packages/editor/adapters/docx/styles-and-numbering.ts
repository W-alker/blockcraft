import type {OrderedMarkerStyleId} from '@ccc/blockcraft/global/utils';
import type {TypographyFontFamilyId} from '@ccc/blockcraft/framework/model';
import {
  matchTypographyFontFamily,
  normalizeParagraphFirstLineIndent,
  normalizeParagraphFixedLineHeight,
  normalizeParagraphHangingIndent,
  normalizeParagraphSpacing,
  normalizeTypographyLineHeight,
} from '@ccc/blockcraft/framework/block-std/typography';
import {
  resolveOoxmlColor,
  resolveThemeFontName,
  resolveWordHighlightColor,
  type DocxTheme,
} from './theme-and-color';
import {parseXml, xmlAttr, xmlChild, xmlChildren, type XmlElement} from './xml-parser';

export type ParagraphAlign = 'left' | 'center' | 'right' | 'justify' | 'distributed';

export interface RunStyleProps {
  bold?: boolean;
  italic?: boolean;
  underline?: boolean;
  strike?: boolean;
  color?: string;
  background?: string;
  fontSizePt?: number;
  fontFamily?: TypographyFontFamilyId;
  fontFamilyRaw?: string;
  vertAlign?: 'super' | 'sub';
  isCode?: boolean;
}

export interface ParagraphStyleProps {
  styleId?: string;
  styleName?: string;
  isTitle?: boolean;
  heading?: 1 | 2 | 3 | 4;
  isQuote?: boolean;
  isCode?: boolean;
  textAlign?: ParagraphAlign;
  lineHeight?: number;
  lineHeightFixedPt?: number;
  spaceBeforePt?: number;
  overflowSpaceBeforePt?: number;
  spaceAfterPt?: number;
  firstLineIndentChars?: number;
  hangingIndentChars?: number;
  hangingIndentTwips?: number;
  leftIndentTwips?: number;
  backColor?: string;
  borderColor?: string;
  hasLeftBorder?: boolean;
  hasBottomDividerBorder?: boolean;
  pageBreakBefore?: boolean;
  numId?: string;
  ilvl?: number;
  rPr?: RunStyleProps;
}

export interface TableStyleProps {
  readonly styleId: string;
  readonly firstRowFill?: string;
  readonly firstRowBold?: boolean;
  readonly firstRowColor?: string;
  readonly bandRowFill?: string;
}

export interface DocxStyles {
  readonly defaultRun: RunStyleProps;
  readonly defaultParagraph: ParagraphStyleProps;
  readonly paragraphStyles: ReadonlyMap<string, ParagraphStyleProps>;
  readonly characterStyles: ReadonlyMap<string, RunStyleProps>;
  readonly tableStyles: ReadonlyMap<string, TableStyleProps>;
}

export interface NumberingLevel {
  readonly ilvl: number;
  readonly kind: 'bullet' | 'ordered' | 'none';
  readonly markerStyle?: OrderedMarkerStyleId;
  readonly start: number;
  readonly indentTwips?: number;
}

export interface DocxNumbering {
  resolveLevel(numId: string, ilvl: number): NumberingLevel | undefined;
}

function readToggleAttr(el: XmlElement | undefined): boolean | undefined {
  if (!el) return undefined;
  const val = xmlAttr(el, 'val');
  if (val === undefined) return true;
  const lower = val.trim().toLowerCase();
  return !(lower === '0' || lower === 'false' || lower === 'off' || lower === 'none');
}

function parseNumberAttr(el: XmlElement | undefined, name: string): number | undefined {
  const raw = xmlAttr(el, name);
  if (raw === undefined) return undefined;
  const num = Number(raw);
  return Number.isFinite(num) ? num : undefined;
}

function isMonospaceFontName(name: string | undefined): boolean {
  if (!name) return false;
  return /\b(?:consolas|courier|menlo|monaco|fira\s*code|jetbrains\s*mono|source\s*code|sf\s*mono|monospace)\b/i.test(name);
}

export function parseRunProperties(
  rPr: XmlElement | undefined,
  theme: DocxTheme,
): RunStyleProps {
  if (!rPr) return {};
  const out: RunStyleProps = {};

  const bold = readToggleAttr(xmlChild(rPr, 'b')) ?? readToggleAttr(xmlChild(rPr, 'bCs'));
  if (bold !== undefined) out.bold = bold;

  const italic = readToggleAttr(xmlChild(rPr, 'i')) ?? readToggleAttr(xmlChild(rPr, 'iCs'));
  if (italic !== undefined) out.italic = italic;

  const uEl = xmlChild(rPr, 'u');
  if (uEl) {
    const uVal = (xmlAttr(uEl, 'val') ?? 'single').toLowerCase();
    out.underline = uVal !== 'none';
  }

  const strike = readToggleAttr(xmlChild(rPr, 'strike')) ?? readToggleAttr(xmlChild(rPr, 'dstrike'));
  if (strike !== undefined) out.strike = strike;

  const colorEl = xmlChild(rPr, 'color');
  if (colorEl) {
    const color = resolveOoxmlColor(
      xmlAttr(colorEl, 'val'),
      xmlAttr(colorEl, 'themeColor'),
      xmlAttr(colorEl, 'themeTint'),
      xmlAttr(colorEl, 'themeShade'),
      theme,
    );
    if (color) out.color = color;
  }

  const highlightEl = xmlChild(rPr, 'highlight');
  if (highlightEl) {
    const bg = resolveWordHighlightColor(xmlAttr(highlightEl, 'val'));
    if (bg) out.background = bg;
  }

  if (!out.background) {
    const shdEl = xmlChild(rPr, 'shd');
    if (shdEl) {
      const fill = resolveOoxmlColor(
        xmlAttr(shdEl, 'fill'),
        xmlAttr(shdEl, 'themeFill'),
        xmlAttr(shdEl, 'themeFillTint'),
        xmlAttr(shdEl, 'themeFillShade'),
        theme,
      );
      if (fill && fill !== '#FFFFFF') out.background = fill;
    }
  }

  // `w:sz` is measured in half-points (e.g. 24 = 12pt)
  const sz = parseNumberAttr(xmlChild(rPr, 'sz'), 'val') ?? parseNumberAttr(xmlChild(rPr, 'szCs'), 'val');
  if (sz !== undefined && sz > 0) {
    out.fontSizePt = sz / 2;
  }

  const rFonts = xmlChild(rPr, 'rFonts');
  if (rFonts) {
    const candidateNames = [
      xmlAttr(rFonts, 'eastAsia'),
      resolveThemeFontName(xmlAttr(rFonts, 'eastAsiaTheme'), theme),
      xmlAttr(rFonts, 'ascii'),
      xmlAttr(rFonts, 'hAnsi'),
      resolveThemeFontName(xmlAttr(rFonts, 'asciiTheme') ?? xmlAttr(rFonts, 'hAnsiTheme'), theme),
    ].filter((v): v is string => typeof v === 'string' && v.trim().length > 0);

    if (candidateNames.length > 0) {
      out.fontFamilyRaw = candidateNames[0];
      for (const name of candidateNames) {
        const matched = matchTypographyFontFamily(name);
        if (matched) {
          out.fontFamily = matched;
          break;
        }
      }
      if (isMonospaceFontName(candidateNames[0]) && out.background) {
        out.isCode = true;
      }
    }
  }

  const vertAlign = xmlAttr(xmlChild(rPr, 'vertAlign'), 'val')?.toLowerCase();
  if (vertAlign === 'superscript') out.vertAlign = 'super';
  else if (vertAlign === 'subscript') out.vertAlign = 'sub';

  return out;
}

function mapParagraphAlign(val: string | undefined): ParagraphAlign | undefined {
  if (!val) return undefined;
  switch (val.trim().toLowerCase()) {
    case 'left':
    case 'start':
      return 'left';
    case 'center':
      return 'center';
    case 'right':
    case 'end':
      return 'right';
    case 'both':
    case 'justify':
      return 'justify';
    case 'distribute':
      return 'distributed';
    default:
      return undefined;
  }
}

function detectTitleFromStyleName(name: string | undefined, styleId: string | undefined): boolean {
  for (const candidate of [name, styleId]) {
    if (!candidate) continue;
    const trimmed = candidate.trim();
    if (trimmed.toLowerCase() === 'title' || trimmed === '标题') return true;
  }
  return false;
}

function detectHeadingFromStyleName(name: string | undefined, styleId: string | undefined): 1 | 2 | 3 | 4 | undefined {
  for (const candidate of [name, styleId]) {
    if (!candidate) continue;
    const trimmed = candidate.trim();
    const lower = trimmed.toLowerCase();
    if (lower === 'title' || trimmed === '标题') return 1;
    if (lower === 'subtitle' || trimmed === '副标题') return 2;
    const enMatch = /^heading\s*([1-9])$/i.exec(trimmed);
    if (enMatch) {
      const level = Number(enMatch[1]);
      return Math.min(4, Math.max(1, level)) as 1 | 2 | 3 | 4;
    }
    const zhMatch = /^标题\s*([1-9])$/.exec(trimmed);
    if (zhMatch) {
      const level = Number(zhMatch[1]);
      return Math.min(4, Math.max(1, level)) as 1 | 2 | 3 | 4;
    }
  }
  return undefined;
}

function detectQuoteFromStyleName(name: string | undefined, styleId: string | undefined): boolean {
  for (const candidate of [name, styleId]) {
    if (!candidate) continue;
    if (/^(?:quote|intense\s*quote|blockquote|引用|明显引用)$/i.test(candidate.trim())) {
      return true;
    }
  }
  return false;
}

function detectCodeFromStyleName(name: string | undefined, styleId: string | undefined): boolean {
  for (const candidate of [name, styleId]) {
    if (!candidate) continue;
    if (/^(?:code|source\s*code|code\s*block|html\s*preformatted|代码块|代码)$/i.test(candidate.trim())) {
      return true;
    }
  }
  return false;
}

export function parseParagraphProperties(
  pPr: XmlElement | undefined,
  theme: DocxTheme,
  defaultFontSizePt = 10.5,
): ParagraphStyleProps {
  if (!pPr) return {};
  const out: ParagraphStyleProps = {};

  const pStyle = xmlAttr(xmlChild(pPr, 'pStyle'), 'val');
  if (pStyle) out.styleId = pStyle;

  const outlineLvl = parseNumberAttr(xmlChild(pPr, 'outlineLvl'), 'val');
  if (outlineLvl !== undefined && outlineLvl >= 0 && outlineLvl <= 8) {
    out.heading = Math.min(4, outlineLvl + 1) as 1 | 2 | 3 | 4;
  }

  const jc = mapParagraphAlign(xmlAttr(xmlChild(pPr, 'jc'), 'val'));
  if (jc) out.textAlign = jc;

  const spacing = xmlChild(pPr, 'spacing');
  if (spacing) {
    const before = parseNumberAttr(spacing, 'before');
    if (before !== undefined && before >= 0) {
      const rawBeforePt = before / 20;
      const pt = normalizeParagraphSpacing(Math.min(240, rawBeforePt));
      if (pt !== null && pt > 0) out.spaceBeforePt = pt;
      if (rawBeforePt > 240) {
        out.overflowSpaceBeforePt = Math.round((rawBeforePt - 240) * 100) / 100;
      }
    }
    const after = parseNumberAttr(spacing, 'after');
    if (after !== undefined && after >= 0) {
      const pt = normalizeParagraphSpacing(Math.min(240, after / 20));
      if (pt !== null && pt > 0) out.spaceAfterPt = pt;
    }
    const line = parseNumberAttr(spacing, 'line');
    const lineRule = (xmlAttr(spacing, 'lineRule') ?? 'auto').toLowerCase();
    if (line !== undefined && line > 0) {
      if (lineRule === 'exact') {
        const fixedPt = normalizeParagraphFixedLineHeight(line / 20);
        if (fixedPt !== null) {
          out.lineHeightFixedPt = fixedPt;
        }
      } else {
        let ratio: number | null = null;
        if (lineRule === 'auto') {
          ratio = normalizeTypographyLineHeight(line / 240);
        } else {
          // atLeast in twips (1pt = 20 twips)
          const linePt = line / 20;
          const basePt = Math.max(8, defaultFontSizePt);
          ratio = normalizeTypographyLineHeight(linePt / basePt);
        }
        if (ratio !== null) {
          out.lineHeight = ratio;
        }
      }
    }
  }

  const ind = xmlChild(pPr, 'ind');
  if (ind) {
    // 1 char ≈ fontSizePt * 20 twips
    const charTwips = Math.max(160, defaultFontSizePt * 20);
    const toChars = (chars: number | undefined, twips: number | undefined): number | null =>
      chars !== undefined && chars > 0
        ? chars / 100
        : twips !== undefined && twips > 0
          ? Math.round((twips / charTwips) * 2) / 2
          : null;
    const hangingChars = parseNumberAttr(ind, 'hangingChars');
    const hangingTwips = parseNumberAttr(ind, 'hanging');
    const firstLineChars = parseNumberAttr(ind, 'firstLineChars');
    const firstLineTwips = parseNumberAttr(ind, 'firstLine');
    const rawHi = toChars(hangingChars, hangingTwips);
    const rawFli = toChars(firstLineChars, firstLineTwips);

    if (rawHi !== null) {
      const hi = normalizeParagraphHangingIndent(rawHi);
      if (hi !== null && hi > 0) {
        out.hangingIndentChars = hi;
        out.hangingIndentTwips = hangingTwips !== undefined && hangingTwips > 0
          ? hangingTwips
          : Math.round((hangingChars! / 100) * charTwips);
        out.firstLineIndentChars = 0;
      }
    } else if (rawFli !== null) {
      const fli = normalizeParagraphFirstLineIndent(rawFli);
      if (fli !== null && fli > 0) {
        out.firstLineIndentChars = fli;
        out.hangingIndentChars = 0;
        out.hangingIndentTwips = 0;
      }
    } else if (firstLineChars === 0 || firstLineTwips === 0) {
      out.firstLineIndentChars = 0;
    }
    if (rawHi === null && (hangingChars === 0 || hangingTwips === 0)) {
      out.hangingIndentChars = 0;
      out.hangingIndentTwips = 0;
    }

    const leftTwips = parseNumberAttr(ind, 'left') ?? parseNumberAttr(ind, 'start');
    if (leftTwips !== undefined && leftTwips >= 0) {
      out.leftIndentTwips = leftTwips;
    }
  }

  const shd = xmlChild(pPr, 'shd');
  if (shd) {
    const fill = resolveOoxmlColor(
      xmlAttr(shd, 'fill'),
      xmlAttr(shd, 'themeFill'),
      xmlAttr(shd, 'themeFillTint'),
      xmlAttr(shd, 'themeFillShade'),
      theme,
    );
    if (fill && fill !== '#FFFFFF') out.backColor = fill;
  }

  const pBdr = xmlChild(pPr, 'pBdr');
  if (pBdr) {
    const hasVisibleBorder = (side: XmlElement | undefined): string | undefined => {
      if (!side) return undefined;
      const val = (xmlAttr(side, 'val') ?? '').toLowerCase();
      if (!val || val === 'none' || val === 'nil') return undefined;
      return (
        resolveOoxmlColor(
          xmlAttr(side, 'color'),
          xmlAttr(side, 'themeColor'),
          xmlAttr(side, 'themeTint'),
          xmlAttr(side, 'themeShade'),
          theme,
        ) ?? '#D0D7DE'
      );
    };
    const left = hasVisibleBorder(xmlChild(pBdr, 'left')) ?? hasVisibleBorder(xmlChild(pBdr, 'start'));
    const top = hasVisibleBorder(xmlChild(pBdr, 'top'));
    const bottom = hasVisibleBorder(xmlChild(pBdr, 'bottom'));
    const right = hasVisibleBorder(xmlChild(pBdr, 'right')) ?? hasVisibleBorder(xmlChild(pBdr, 'end'));
    if (left && !top && !bottom && !right) {
      out.hasLeftBorder = true;
      out.borderColor = left;
    } else if (bottom && !top && !left && !right) {
      out.hasBottomDividerBorder = true;
      out.borderColor = bottom;
    } else if (top || bottom || left || right) {
      out.borderColor = top || bottom || left || right;
    }
  }

  const pbBefore = readToggleAttr(xmlChild(pPr, 'pageBreakBefore'));
  if (pbBefore) out.pageBreakBefore = true;

  const numPr = xmlChild(pPr, 'numPr');
  if (numPr) {
    const numId = xmlAttr(xmlChild(numPr, 'numId'), 'val');
    const ilvl = parseNumberAttr(xmlChild(numPr, 'ilvl'), 'val');
    if (numId !== undefined) out.numId = numId;
    if (ilvl !== undefined) out.ilvl = ilvl;
  }

  const rPrEl = xmlChild(pPr, 'rPr');
  if (rPrEl) {
    const parsed = parseRunProperties(rPrEl, theme);
    if (Object.keys(parsed).length) out.rPr = parsed;
  }

  return out;
}

export function mergeRunProps(...layers: (RunStyleProps | undefined)[]): RunStyleProps {
  const merged: RunStyleProps = {};
  for (const layer of layers) {
    if (!layer) continue;
    for (const [key, val] of Object.entries(layer)) {
      if (val !== undefined) {
        (merged as Record<string, unknown>)[key] = val;
      }
    }
  }
  return merged;
}

export function mergeParagraphProps(...layers: (ParagraphStyleProps | undefined)[]): ParagraphStyleProps {
  const merged: ParagraphStyleProps = {};
  let mergedRPr: RunStyleProps | undefined;
  for (const layer of layers) {
    if (!layer) continue;
    for (const [key, val] of Object.entries(layer)) {
      if (key === 'rPr') {
        mergedRPr = mergeRunProps(mergedRPr, val as RunStyleProps);
      } else if (val !== undefined) {
        if (key === 'spaceBeforePt' && layer.overflowSpaceBeforePt === undefined) {
          delete merged.overflowSpaceBeforePt;
        }
        if (key === 'lineHeightFixedPt') {
          delete merged.lineHeight;
        } else if (key === 'lineHeight') {
          delete merged.lineHeightFixedPt;
        }
        (merged as Record<string, unknown>)[key] = val;
      }
    }
  }
  if (mergedRPr && Object.keys(mergedRPr).length) merged.rPr = mergedRPr;
  return merged;
}

export function createEmptyStyles(): DocxStyles {
  return {
    defaultRun: {},
    defaultParagraph: {},
    paragraphStyles: new Map(),
    characterStyles: new Map(),
    tableStyles: new Map(),
  };
}

export function parseStylesXml(xml: string, theme: DocxTheme): DocxStyles {
  try {
    const root = parseXml(xml);
    const docDefaults = xmlChild(root, 'docDefaults');
    const defaultRun = parseRunProperties(xmlChild(xmlChild(docDefaults, 'rPrDefault'), 'rPr'), theme);
    const defaultFontSizePt = defaultRun.fontSizePt ?? 10.5;
    const defaultParagraph = parseParagraphProperties(
      xmlChild(xmlChild(docDefaults, 'pPrDefault'), 'pPr'),
      theme,
      defaultFontSizePt,
    );

    interface RawStyle {
      id: string;
      type: string;
      name?: string;
      basedOn?: string;
      pPr?: ParagraphStyleProps;
      rPr?: RunStyleProps;
      element: XmlElement;
    }

    const rawById = new Map<string, RawStyle>();
    for (const styleEl of xmlChildren(root, 'style')) {
      const id = xmlAttr(styleEl, 'styleId');
      const type = (xmlAttr(styleEl, 'type') ?? '').toLowerCase();
      if (!id) continue;
      const name = xmlAttr(xmlChild(styleEl, 'name'), 'val');
      const basedOn = xmlAttr(xmlChild(styleEl, 'basedOn'), 'val');
      const rPr = parseRunProperties(xmlChild(styleEl, 'rPr'), theme);
      const pPr = parseParagraphProperties(xmlChild(styleEl, 'pPr'), theme, defaultFontSizePt);
      const styleHeading = detectHeadingFromStyleName(name, id);
      if (detectTitleFromStyleName(name, id)) pPr.isTitle = true;
      if (styleHeading && !pPr.heading) pPr.heading = styleHeading;
      if (detectQuoteFromStyleName(name, id)) pPr.isQuote = true;
      if (detectCodeFromStyleName(name, id)) pPr.isCode = true;
      if (name) pPr.styleName = name;
      pPr.styleId = id;
      if (Object.keys(rPr).length) {
        pPr.rPr = mergeRunProps(pPr.rPr, rPr);
      }
      rawById.set(id, {id, type, name, basedOn, pPr, rPr, element: styleEl});
    }

    const paragraphStyles = new Map<string, ParagraphStyleProps>();
    const resolveParagraphStyle = (id: string, visiting = new Set<string>()): ParagraphStyleProps | undefined => {
      if (paragraphStyles.has(id)) return paragraphStyles.get(id);
      if (visiting.has(id)) return undefined;
      const raw = rawById.get(id);
      if (!raw || raw.type !== 'paragraph') return undefined;
      visiting.add(id);
      const parent = raw.basedOn ? resolveParagraphStyle(raw.basedOn, visiting) : undefined;
      const resolved = mergeParagraphProps(parent, raw.pPr);
      paragraphStyles.set(id, resolved);
      return resolved;
    };

    const characterStyles = new Map<string, RunStyleProps>();
    const resolveCharacterStyle = (id: string, visiting = new Set<string>()): RunStyleProps | undefined => {
      if (characterStyles.has(id)) return characterStyles.get(id);
      if (visiting.has(id)) return undefined;
      const raw = rawById.get(id);
      if (!raw || raw.type !== 'character') return undefined;
      visiting.add(id);
      const parent = raw.basedOn ? resolveCharacterStyle(raw.basedOn, visiting) : undefined;
      const own: RunStyleProps = {
        ...raw.rPr,
        ...(detectCodeFromStyleName(raw.name, raw.id) ? {isCode: true} : {}),
      };
      const resolved = mergeRunProps(parent, own);
      characterStyles.set(id, resolved);
      return resolved;
    };

    const tableStyles = new Map<string, TableStyleProps>();

    for (const [id, raw] of rawById) {
      if (raw.type === 'paragraph') {
        resolveParagraphStyle(id);
      } else if (raw.type === 'character') {
        resolveCharacterStyle(id);
      } else if (raw.type === 'table') {
        let firstRowFill: string | undefined;
        let firstRowBold: boolean | undefined;
        let firstRowColor: string | undefined;
        let bandRowFill: string | undefined;

        for (const tblStylePr of xmlChildren(raw.element, 'tblStylePr')) {
          const prType = xmlAttr(tblStylePr, 'type');
          const tcPr = xmlChild(tblStylePr, 'tcPr');
          const shd = xmlChild(tcPr, 'shd');
          const fill = shd
            ? resolveOoxmlColor(
                xmlAttr(shd, 'fill'),
                xmlAttr(shd, 'themeFill'),
                xmlAttr(shd, 'themeFillTint'),
                xmlAttr(shd, 'themeFillShade'),
                theme,
              )
            : undefined;
          if (prType === 'firstRow') {
            if (fill) firstRowFill = fill;
            const frRun = parseRunProperties(xmlChild(tblStylePr, 'rPr'), theme);
            if (frRun.bold !== undefined) firstRowBold = frRun.bold;
            if (frRun.color) firstRowColor = frRun.color;
          } else if (prType === 'band1Horz' && fill) {
            bandRowFill = fill;
          }
        }
        tableStyles.set(id, {styleId: id, firstRowFill, firstRowBold, firstRowColor, bandRowFill});
      }
    }

    return {
      defaultRun,
      defaultParagraph,
      paragraphStyles,
      characterStyles,
      tableStyles,
    };
  } catch {
    return createEmptyStyles();
  }
}

function mapOrderedMarkerStyle(numFmt: string, lvlText: string): OrderedMarkerStyleId {
  const fmt = numFmt.toLowerCase();
  const text = lvlText.trim();
  if (fmt === 'decimalzero') return 'n5';
  if (fmt === 'lowerletter') return 'a1';
  if (fmt === 'upperletter') return 'a2';
  if (fmt === 'lowerroman') return 'r1';
  if (fmt === 'upperroman') return 'r2';
  if (
    fmt === 'chinesecounting' ||
    fmt === 'chinesecountingthousand' ||
    fmt === 'ideographtraditional' ||
    fmt === 'taiwanesecounting' ||
    fmt === 'taiwanesecountingthousand'
  ) {
    return 'c1';
  }
  if (fmt === 'chineselegalsimplified') return 'c2';
  if (fmt === 'decimalenclosedcircle' || fmt === 'decimalenclosedcirclechinese') return 'o1';

  // Decimal format with punctuation variations
  if (/^[（(]%\d+[）)]$/.test(text)) return 'n3';
  if (/%\d+[)）]$/.test(text)) return 'n2';
  if (/%\d+、$/.test(text)) return 'n4';
  return 'n1';
}

export function createEmptyNumbering(): DocxNumbering {
  return {resolveLevel: () => undefined};
}

export function parseNumberingXml(xml: string): DocxNumbering {
  try {
    const root = parseXml(xml);
    const abstractMap = new Map<string, Map<number, NumberingLevel>>();

    for (const abs of xmlChildren(root, 'abstractNum')) {
      const absId = xmlAttr(abs, 'abstractNumId');
      if (!absId) continue;
      const levels = new Map<number, NumberingLevel>();
      for (const lvl of xmlChildren(abs, 'lvl')) {
        const ilvl = parseNumberAttr(lvl, 'ilvl') ?? 0;
        const numFmt = (xmlAttr(xmlChild(lvl, 'numFmt'), 'val') ?? 'decimal').trim();
        const lvlText = xmlAttr(xmlChild(lvl, 'lvlText'), 'val') ?? '';
        const start = parseNumberAttr(xmlChild(lvl, 'start'), 'val') ?? 1;
        const indentTwips = parseNumberAttr(xmlChild(xmlChild(lvl, 'pPr'), 'ind'), 'left');

        const lowerFmt = numFmt.toLowerCase();
        const kind: NumberingLevel['kind'] =
          lowerFmt === 'none'
            ? 'none'
            : lowerFmt === 'bullet'
              ? 'bullet'
              : 'ordered';

        levels.set(ilvl, {
          ilvl,
          kind,
          markerStyle: kind === 'ordered' ? mapOrderedMarkerStyle(numFmt, lvlText) : undefined,
          start: Math.max(1, Math.floor(start)),
          indentTwips,
        });
      }
      abstractMap.set(absId, levels);
    }

    const numToAbstract = new Map<string, string>();
    const startOverrides = new Map<string, Map<number, number>>();
    const levelOverrides = new Map<string, Map<number, NumberingLevel>>();

    for (const num of xmlChildren(root, 'num')) {
      const numId = xmlAttr(num, 'numId');
      const absId = xmlAttr(xmlChild(num, 'abstractNumId'), 'val');
      if (!numId || !absId) continue;
      numToAbstract.set(numId, absId);

      for (const ov of xmlChildren(num, 'lvlOverride')) {
        const ilvl = parseNumberAttr(ov, 'ilvl') ?? 0;
        const startOv = parseNumberAttr(xmlChild(ov, 'startOverride'), 'val');
        if (startOv !== undefined) {
          let map = startOverrides.get(numId);
          if (!map) {
            map = new Map();
            startOverrides.set(numId, map);
          }
          map.set(ilvl, Math.max(1, Math.floor(startOv)));
        }
        const lvlEl = xmlChild(ov, 'lvl');
        if (lvlEl) {
          const numFmt = (xmlAttr(xmlChild(lvlEl, 'numFmt'), 'val') ?? 'decimal').trim();
          const lvlText = xmlAttr(xmlChild(lvlEl, 'lvlText'), 'val') ?? '';
          const start = parseNumberAttr(xmlChild(lvlEl, 'start'), 'val') ?? startOv ?? 1;
          const lowerFmt = numFmt.toLowerCase();
          const kind: NumberingLevel['kind'] =
            lowerFmt === 'none' ? 'none' : lowerFmt === 'bullet' ? 'bullet' : 'ordered';
          let map = levelOverrides.get(numId);
          if (!map) {
            map = new Map();
            levelOverrides.set(numId, map);
          }
          map.set(ilvl, {
            ilvl,
            kind,
            markerStyle: kind === 'ordered' ? mapOrderedMarkerStyle(numFmt, lvlText) : undefined,
            start: Math.max(1, Math.floor(start)),
          });
        }
      }
    }

    return {
      resolveLevel(numId: string, ilvl: number): NumberingLevel | undefined {
        const overridden = levelOverrides.get(numId)?.get(ilvl);
        if (overridden) return overridden;
        const absId = numToAbstract.get(numId);
        if (!absId) return undefined;
        const base = abstractMap.get(absId)?.get(ilvl);
        if (!base) return undefined;
        const startOv = startOverrides.get(numId)?.get(ilvl);
        return startOv !== undefined ? {...base, start: startOv} : base;
      },
    };
  } catch {
    return createEmptyNumbering();
  }
}

/**
 * Tracks 0-based `order` counters per `(numId, ilvl)` across sequential paragraphs.
 * When a shallower level advances, deeper levels within the same `numId` reset.
 */
export class DocxListCounter {
  private readonly counters = new Map<string, Map<number, number>>();

  nextOrder(numId: string, ilvl: number, start = 1): number {
    let levels = this.counters.get(numId);
    if (!levels) {
      levels = new Map();
      this.counters.set(numId, levels);
    }
    // Reset deeper nested levels under the same list when a parent level increments
    for (const existingLvl of [...levels.keys()]) {
      if (existingLvl > ilvl) {
        levels.delete(existingLvl);
      }
    }
    const prev = levels.get(ilvl);
    const next = prev === undefined ? Math.max(0, start - 1) : prev + 1;
    levels.set(ilvl, next);
    return next;
  }
}
