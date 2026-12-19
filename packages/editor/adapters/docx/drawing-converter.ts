import {
  BlockNodeType,
  type BlockSnapshot,
  type DeltaInsert,
  type IBlockProps,
} from '@ccc/blockcraft/framework/model';
import {
  BLOCK_PLACEMENT_LAYOUT_FLAVOUR,
  createImageBlockSnapshot,
  createParagraphBlockSnapshot,
  generateId,
  storeBlockPosition,
} from '@ccc/blockcraft/framework/block-std/primitives';
import {
  DEFAULT_OBJECT_EFFECTS,
  DEFAULT_OBJECT_LINE,
  DEFAULT_OBJECT_TEXT_FRAME,
  DEFAULT_OBJECT_TEXT_STYLE,
  storeObjectEffects,
  storeObjectLine,
  storeObjectPaint,
  storeObjectTextFrame,
  storeObjectTextStyle,
  type ObjectEffects,
  type ObjectGradientStop,
  type ObjectLine,
  type ObjectLineArrow,
  type ObjectLineDash,
  type ObjectPaint,
  type ObjectTextDirection,
  type ObjectTextFrame,
  type ObjectTextHorizontalAlign,
  type ObjectTextStyle,
  type ObjectTextTransform,
  type ObjectTextVerticalAlign,
} from '@ccc/blockcraft/framework/block-std/block/object-format';
import {
  compactObjectTextFontFamily,
  matchTypographyFontFamily,
  paragraphPointsToPixels,
} from '@ccc/blockcraft/framework/block-std/typography';
import {emuToPx, type ResolvedImageInfo} from './media-resolver';
import {resolveOoxmlColor, type DocxTheme} from './theme-and-color';
import {
  unwrapAlternateContentChildren,
  xmlAttr,
  xmlChild,
  xmlChildren,
  xmlTextContent,
  type XmlElement,
} from './xml-parser';

/** Map OOXML `<a:prstGeom prst="...">` names onto BlockCraft `ShapeKind` values. */
const OOXML_PRST_TO_SHAPE_KIND: Readonly<Record<string, string>> = {
  rect: 'rectangle',
  roundRect: 'rounded-rectangle',
  round1Rect: 'single-rounded-rectangle',
  round2SameRect: 'same-side-rounded-rectangle',
  snip1Rect: 'snipped-rectangle',
  snipRoundRect: 'snipped-and-rounded-rectangle',
  ellipse: 'ellipse',
  triangle: 'triangle',
  rtTriangle: 'right-triangle',
  diamond: 'diamond',
  parallelogram: 'parallelogram',
  trapezoid: 'trapezoid',
  heptagon: 'heptagon',
  hexagon: 'hexagon',
  octagon: 'octagon',
  decagon: 'decagon',
  dodecagon: 'dodecagon',
  teardrop: 'teardrop',
  frame: 'frame',
  halfFrame: 'half-frame',
  corner: 'corner',
  diagStripe: 'diagonal-stripe',
  plus: 'plus',
  plaque: 'plaque',
  can: 'can',
  cube: 'cube',
  bevel: 'bevel',
  donut: 'donut',
  noSmoking: 'no-symbol',
  pie: 'pie',
  foldedCorner: 'folded-corner',
  smileyFace: 'smiley-face',
  heart: 'heart',
  lightningBolt: 'lightning-bolt',
  sun: 'sun',
  moon: 'moon',
  cloud: 'cloud',
  ribbon: 'ribbon',
  ribbon2: 'ribbon-2',
  wave: 'wave',
  doubleWave: 'double-wave',
  line: 'line',
  straightConnector1: 'line',
  bentConnector3: 'elbow-connector',
  curvedConnector3: 'curved-connector',
  rightArrow: 'right-arrow',
  leftArrow: 'left-arrow',
  upArrow: 'up-arrow',
  downArrow: 'down-arrow',
  leftRightArrow: 'left-right-arrow',
  upDownArrow: 'up-down-arrow',
  quadArrow: 'quad-arrow',
  bentArrow: 'bent-arrow',
  uturnArrow: 'u-turn-arrow',
  leftUpArrow: 'left-up-arrow',
  bentUpArrow: 'bent-up-arrow',
  stripedRightArrow: 'striped-right-arrow',
  notchedRightArrow: 'notched-right-arrow',
  chevron: 'chevron',
  homePlate: 'pentagon-arrow',
  star4: 'star-4',
  star5: 'star',
  star6: 'star-6',
  star7: 'star-7',
  star8: 'star-8',
  star10: 'star-10',
  star12: 'star-12',
  star16: 'star-16',
  star24: 'star-24',
  irregularSeal1: 'explosion',
  irregularSeal2: 'explosion',
  wedgeRectCallout: 'wedge-rect-callout',
  wedgeRoundRectCallout: 'wedge-round-callout',
  wedgeEllipseCallout: 'wedge-ellipse-callout',
  cloudCallout: 'cloud-callout',
  flowChartProcess: 'flow-process',
  flowChartAlternateProcess: 'flow-alternate-process',
  flowChartDecision: 'flow-decision',
  flowChartInputOutput: 'flow-data',
  flowChartPredefinedProcess: 'flow-predefined-process',
  flowChartInternalStorage: 'flow-internal-storage',
  flowChartDocument: 'flow-document',
  flowChartMultidocument: 'flow-multi-document',
  flowChartTerminator: 'flow-terminator',
  flowChartPreparation: 'flow-preparation',
  flowChartManualInput: 'flow-manual-input',
  flowChartManualOperation: 'flow-manual-operation',
  flowChartConnector: 'flow-connector',
  flowChartOffpageConnector: 'flow-offpage-connector',
  flowChartDelay: 'flow-delay',
  flowChartDisplay: 'flow-display',
};

const OOXML_WARP_TO_TEXT_TRANSFORM: Readonly<Record<string, ObjectTextTransform>> = {
  textArchUp: 'arch-up',
  textArchUpPour: 'arch-up',
  textArchDown: 'arch-down',
  textArchDownPour: 'arch-down',
  textCircle: 'circle',
  textCirclePour: 'circle',
  textWave1: 'wave',
  textWave2: 'wave',
  textWave4: 'wave',
  textDoubleWave1: 'wave',
  textInflate: 'inflate',
  textInflateBottom: 'inflate',
  textInflateTop: 'inflate',
  textDeflate: 'deflate',
  textDeflateBottom: 'deflate',
  textDeflateTop: 'deflate',
  textSlantUp: 'slant-up',
  textSlantDown: 'slant-down',
  textFadeUp: 'perspective-up',
  textFadeDown: 'perspective-down',
  textFadeLeft: 'perspective-left',
  textFadeRight: 'perspective-right',
  textCascadeUp: 'slant-right',
  textCascadeDown: 'slant-left',
};

const TEXT_BOX_ALLOWED_FLAVOURS = new Set(['paragraph', 'bullet', 'ordered', 'todo', 'blockquote']);

export interface AnchorGeometryContext {
  readonly pageContentWidthPx: number;
  readonly marginLeftPx: number;
  readonly marginTopPx: number;
  readonly estimatedFlowYPx: number;
}

export interface ParsedAnchorPlacement {
  readonly floating: boolean;
  readonly x: number;
  readonly y: number;
  readonly layer: 'over' | 'under';
}

export interface ConvertedDrawingObject {
  readonly kind: 'text-box' | 'shape' | 'word-art' | 'image';
  readonly snapshot: BlockSnapshot;
  readonly floating: boolean;
}

function findFirstUnwrapped(root: XmlElement | undefined, localName: string): XmlElement | undefined {
  if (!root) return undefined;
  for (const child of unwrapAlternateContentChildren(root)) {
    if (child.localName === localName) return child;
    const found = findFirstUnwrapped(child, localName);
    if (found) return found;
  }
  return undefined;
}

function parseColorElement(
  parent: XmlElement | undefined,
  theme: DocxTheme,
): {color: string; opacity: number} | undefined {
  if (!parent) return undefined;
  const srgb = xmlChild(parent, 'srgbClr');
  const scheme = xmlChild(parent, 'schemeClr');
  const colorNode = srgb ?? scheme;
  if (!colorNode) return undefined;

  const val = xmlAttr(colorNode, 'val');
  const tintEl = xmlChild(colorNode, 'tint');
  const shadeEl = xmlChild(colorNode, 'shade');
  const lumModEl = xmlChild(colorNode, 'lumMod');
  const lumOffEl = xmlChild(colorNode, 'lumOff');
  const alphaEl = xmlChild(colorNode, 'alpha');

  // OOXML DrawingML uses 0..100000 percentage units for tint/shade/alpha
  const rawHex = srgb
    ? resolveOoxmlColor(val, undefined, undefined, undefined, theme)
    : resolveOoxmlColor(undefined, val, undefined, undefined, theme);
  if (!rawHex) return undefined;

  let color = rawHex;
  const tintPct = Number(xmlAttr(tintEl, 'val'));
  const shadePct = Number(xmlAttr(shadeEl, 'val'));
  const lumMod = Number(xmlAttr(lumModEl, 'val'));
  const lumOff = Number(xmlAttr(lumOffEl, 'val'));

  if (Number.isFinite(tintPct) && tintPct > 0 && tintPct < 100000) {
    color = mixHexWithChannel(color, 255, tintPct / 100000);
  } else if (Number.isFinite(shadePct) && shadePct > 0 && shadePct < 100000) {
    color = mixHexWithChannel(color, 0, shadePct / 100000);
  } else if (Number.isFinite(lumMod) && lumMod > 0) {
    const mod = lumMod / 100000;
    const off = Number.isFinite(lumOff) ? lumOff / 100000 : 0;
    color = applyLuminanceModOff(color, mod, off);
  }

  let opacity = 1;
  const alphaVal = Number(xmlAttr(alphaEl, 'val'));
  if (Number.isFinite(alphaVal) && alphaVal >= 0 && alphaVal <= 100000) {
    opacity = Math.round((alphaVal / 100000) * 100) / 100;
  }

  return {color, opacity};
}

function mixHexWithChannel(hex: string, targetChannel: number, keepRatio: number): string {
  const clean = hex.replace('#', '');
  const r = Number.parseInt(clean.slice(0, 2), 16);
  const g = Number.parseInt(clean.slice(2, 4), 16);
  const b = Number.parseInt(clean.slice(4, 6), 16);
  const mix = (c: number) =>
    Math.max(0, Math.min(255, Math.round(c * keepRatio + targetChannel * (1 - keepRatio))))
      .toString(16)
      .padStart(2, '0');
  return `#${mix(r)}${mix(g)}${mix(b)}`.toUpperCase();
}

function applyLuminanceModOff(hex: string, mod: number, off: number): string {
  const clean = hex.replace('#', '');
  const r = Number.parseInt(clean.slice(0, 2), 16);
  const g = Number.parseInt(clean.slice(2, 4), 16);
  const b = Number.parseInt(clean.slice(4, 6), 16);
  const adj = (c: number) =>
    Math.max(0, Math.min(255, Math.round(c * mod + 255 * off)))
      .toString(16)
      .padStart(2, '0');
  return `#${adj(r)}${adj(g)}${adj(b)}`.toUpperCase();
}

function parseDrawingPaint(container: XmlElement | undefined, theme: DocxTheme): ObjectPaint | undefined {
  if (!container) return undefined;
  if (xmlChild(container, 'noFill')) {
    return {type: 'none'};
  }
  const solid = xmlChild(container, 'solidFill');
  if (solid) {
    const parsed = parseColorElement(solid, theme);
    if (parsed) {
      return {type: 'solid', color: parsed.color, opacity: parsed.opacity};
    }
  }
  const grad = xmlChild(container, 'gradFill');
  if (grad) {
    const gsLst = xmlChild(grad, 'gsLst');
    const stops: ObjectGradientStop[] = [];
    for (const gs of xmlChildren(gsLst, 'gs')) {
      const posRaw = Number(xmlAttr(gs, 'pos') ?? 0);
      const offset = Number.isFinite(posRaw) ? Math.max(0, Math.min(1, posRaw / 100000)) : 0;
      const parsed = parseColorElement(gs, theme);
      if (parsed) {
        stops.push({color: parsed.color, offset, opacity: parsed.opacity});
      }
    }
    if (stops.length >= 2) {
      stops.sort((a, b) => a.offset - b.offset);
      const lin = xmlChild(grad, 'lin');
      const angRaw = Number(xmlAttr(lin, 'ang') ?? 5400000); // default 90deg in OOXML = top-to-bottom (180deg CSS)
      const cssAngle = Number.isFinite(angRaw) ? (Math.round(angRaw / 60000) + 90) % 360 : 180;
      return {type: 'linear-gradient', opacity: 1, angle: cssAngle, stops};
    }
    if (stops.length === 1) {
      return {type: 'solid', color: stops[0]!.color, opacity: stops[0]!.opacity};
    }
  }
  return undefined;
}

function mapLineDash(val: string | undefined): ObjectLineDash {
  switch ((val ?? '').toLowerCase()) {
    case 'dot':
    case 'sysdot':
      return 'dot';
    case 'dash':
    case 'sysdash':
      return 'dash';
    case 'dashdot':
    case 'sysdashdot':
      return 'dash-dot';
    case 'lgdash':
      return 'long-dash';
    case 'lgdashdot':
      return 'long-dash-dot';
    default:
      return 'solid';
  }
}

function mapLineArrow(val: string | undefined): ObjectLineArrow {
  switch ((val ?? '').toLowerCase()) {
    case 'triangle':
    case 'arrow':
      return 'triangle';
    case 'stealth':
      return 'stealth';
    case 'diamond':
      return 'diamond';
    case 'oval':
      return 'oval';
    default:
      return 'none';
  }
}

function parseDrawingOutline(spPr: XmlElement | undefined, theme: DocxTheme): ObjectLine | undefined {
  const ln = xmlChild(spPr, 'ln');
  if (!ln) return undefined;
  if (xmlChild(ln, 'noFill')) {
    return {...DEFAULT_OBJECT_LINE, type: 'none'};
  }
  const solid = parseColorElement(xmlChild(ln, 'solidFill'), theme);
  const wEmu = Number(xmlAttr(ln, 'w'));
  const width = Number.isFinite(wEmu) && wEmu > 0
    ? Math.max(0.5, Math.min(24, Math.round((wEmu / 12700) * 4) / 4))
    : 1;
  const dash = mapLineDash(xmlAttr(xmlChild(ln, 'prstDash'), 'val'));
  const startArrow = mapLineArrow(xmlAttr(xmlChild(ln, 'headEnd'), 'type'));
  const endArrow = mapLineArrow(xmlAttr(xmlChild(ln, 'tailEnd'), 'type'));
  return {
    ...DEFAULT_OBJECT_LINE,
    type: 'line',
    color: solid?.color ?? '#000000',
    opacity: solid?.opacity ?? 1,
    width,
    dash,
    startArrow,
    endArrow,
  };
}

function parseDrawingEffects(container: XmlElement | undefined, theme: DocxTheme): ObjectEffects | undefined {
  const effectLst = xmlChild(container, 'effectLst');
  if (!effectLst) return undefined;

  let changed = false;
  let shadow = {...DEFAULT_OBJECT_EFFECTS.shadow};
  let glow = {...DEFAULT_OBJECT_EFFECTS.glow};

  const outerShdw = xmlChild(effectLst, 'outerShdw');
  if (outerShdw) {
    const color = parseColorElement(outerShdw, theme);
    const blur = emuToPx(Number(xmlAttr(outerShdw, 'blurRad'))) ?? 6;
    const dist = emuToPx(Number(xmlAttr(outerShdw, 'dist'))) ?? 4;
    const dirRaw = Number(xmlAttr(outerShdw, 'dir') ?? 2700000);
    const angle = Number.isFinite(dirRaw) ? Math.round(dirRaw / 60000) % 360 : 45;
    shadow = {
      enabled: true,
      color: color?.color ?? '#000000',
      opacity: color?.opacity ?? 0.28,
      blur,
      angle,
      distance: dist,
    };
    changed = true;
  }

  const glowEl = xmlChild(effectLst, 'glow');
  if (glowEl) {
    const color = parseColorElement(glowEl, theme);
    const radius = emuToPx(Number(xmlAttr(glowEl, 'rad'))) ?? 6;
    glow = {
      enabled: true,
      color: color?.color ?? '#2563EB',
      opacity: color?.opacity ?? 0.5,
      radius,
    };
    changed = true;
  }

  return changed ? {shadow, glow} : undefined;
}

function parseRotationDegrees(spPr: XmlElement | undefined): number {
  const xfrm = xmlChild(spPr, 'xfrm');
  const rotRaw = Number(xmlAttr(xfrm, 'rot'));
  if (!Number.isFinite(rotRaw) || rotRaw === 0) return 0;
  const deg = Math.round(rotRaw / 60000);
  return ((deg % 360) + 360) % 360;
}

function parseTextFrameProps(bodyPr: XmlElement | undefined): Partial<ObjectTextFrame> {
  if (!bodyPr) return {};
  const result: Partial<ObjectTextFrame> = {};

  const hasInsetAttr =
    xmlAttr(bodyPr, 'tIns') !== undefined ||
    xmlAttr(bodyPr, 'rIns') !== undefined ||
    xmlAttr(bodyPr, 'bIns') !== undefined ||
    xmlAttr(bodyPr, 'lIns') !== undefined;
  if (hasInsetAttr) {
    const top = emuToPx(Number(xmlAttr(bodyPr, 'tIns'))) ?? 6;
    const right = emuToPx(Number(xmlAttr(bodyPr, 'rIns'))) ?? 10;
    const bottom = emuToPx(Number(xmlAttr(bodyPr, 'bIns'))) ?? 6;
    const left = emuToPx(Number(xmlAttr(bodyPr, 'lIns'))) ?? 10;
    result.margins = [top, right, bottom, left];
  }

  const anchor = (xmlAttr(bodyPr, 'anchor') ?? '').toLowerCase();
  if (anchor === 'ctr') result.verticalAlign = 'middle';
  else if (anchor === 'b') result.verticalAlign = 'bottom';
  else if (anchor === 't') result.verticalAlign = 'top';

  const vert = (xmlAttr(bodyPr, 'vert') ?? '').toLowerCase();
  if (vert === 'eavert' || vert === 'vert' || vert === 'wordartvert') {
    result.direction = 'vertical-rl';
  } else if (vert === 'vert270') {
    result.direction = 'rotate-270';
  } else if (vert) {
    result.direction = 'horizontal';
  }

  return result;
}

function extractShapePrimaryTextStyle(
  txbxContent: XmlElement,
  theme: DocxTheme,
): {horizontalAlign: ObjectTextHorizontalAlign; textStyle?: ObjectTextStyle} {
  let horizontalAlign: ObjectTextHorizontalAlign = 'center';
  let firstRPr: XmlElement | undefined;

  for (const p of xmlChildren(txbxContent, 'p')) {
    const jc = (xmlAttr(xmlChild(xmlChild(p, 'pPr'), 'jc'), 'val') ?? '').toLowerCase();
    if (jc === 'left' || jc === 'start') horizontalAlign = 'left';
    else if (jc === 'right' || jc === 'end') horizontalAlign = 'right';
    else if (jc === 'center') horizontalAlign = 'center';

    for (const r of xmlChildren(p, 'r')) {
      const rPr = xmlChild(r, 'rPr');
      if (rPr && !firstRPr) {
        firstRPr = rPr;
        break;
      }
    }
    if (firstRPr) break;
  }

  if (!firstRPr) return {horizontalAlign};

  const szRaw = Number(xmlAttr(xmlChild(firstRPr, 'sz'), 'val'));
  const fontSize = Number.isFinite(szRaw) && szRaw > 0
    ? Math.max(10, Math.min(72, Math.round(paragraphPointsToPixels(szRaw / 2))))
    : 13;
  const bold = Boolean(xmlChild(firstRPr, 'b')) && xmlAttr(xmlChild(firstRPr, 'b'), 'val') !== '0';
  const italic = Boolean(xmlChild(firstRPr, 'i')) && xmlAttr(xmlChild(firstRPr, 'i'), 'val') !== '0';
  const wColor = xmlChild(firstRPr, 'color');
  const resolvedColor = resolveOoxmlColor(
    xmlAttr(wColor, 'val'),
    xmlAttr(wColor, 'themeColor'),
    xmlAttr(wColor, 'themeTint'),
    xmlAttr(wColor, 'themeShade'),
    theme,
  );

  const textStyle: ObjectTextStyle = {
    ...DEFAULT_OBJECT_TEXT_STYLE,
    fontSize,
    fontWeight: bold ? 700 : 400,
    fontStyle: italic ? 'italic' : 'normal',
    lineHeight: 1.2,
    fill: resolvedColor
      ? {type: 'solid', color: resolvedColor, opacity: 1}
      : DEFAULT_OBJECT_TEXT_STYLE.fill,
  };
  return {horizontalAlign, textStyle};
}

/**
 * Resolve absolute floating `(x, y)` coordinates and `over`/`under` layer from `<wp:anchor>`.
 */
export function resolveAnchorPlacement(
  anchor: XmlElement | undefined,
  widthPx: number,
  geo: AnchorGeometryContext,
): ParsedAnchorPlacement {
  if (!anchor) {
    return {floating: false, x: 0, y: 0, layer: 'over'};
  }

  // `wrapTopAndBottom` keeps the object in vertical document flow; other anchor modes float freely
  const isFlowWrap = Boolean(xmlChild(anchor, 'wrapTopAndBottom'));
  if (isFlowWrap) {
    return {floating: false, x: 0, y: 0, layer: 'over'};
  }

  const behindDoc = xmlAttr(anchor, 'behindDoc') === '1';
  const layer: 'over' | 'under' = behindDoc ? 'under' : 'over';

  // Horizontal offset relative to BlockCraft content plane left edge
  const posH = xmlChild(anchor, 'positionH');
  const relH = (xmlAttr(posH, 'relativeFrom') ?? 'column').toLowerCase();
  const alignH = xmlTextContent(xmlChild(posH, 'align')).trim().toLowerCase();
  const offsetHEmu = Number(xmlTextContent(xmlChild(posH, 'posOffset')).trim());

  let x = 0;
  if (alignH === 'center') {
    x = Math.max(0, Math.round((geo.pageContentWidthPx - widthPx) / 2));
  } else if (alignH === 'right') {
    x = Math.max(0, Math.round(geo.pageContentWidthPx - widthPx));
  } else if (alignH === 'left') {
    x = 0;
  } else if (Number.isFinite(offsetHEmu)) {
    const rawX = Math.round(offsetHEmu / 9525);
    x = relH === 'page' ? Math.max(0, rawX - geo.marginLeftPx) : Math.max(0, rawX);
  }

  // Clamp horizontal position so floating boxes don't disappear off the right margin
  if (widthPx < geo.pageContentWidthPx) {
    x = Math.min(x, Math.max(0, geo.pageContentWidthPx - widthPx));
  }

  // Vertical offset relative to BlockCraft content plane top edge
  const posV = xmlChild(anchor, 'positionV');
  const relV = (xmlAttr(posV, 'relativeFrom') ?? 'paragraph').toLowerCase();
  const alignV = xmlTextContent(xmlChild(posV, 'align')).trim().toLowerCase();
  const offsetVEmu = Number(xmlTextContent(xmlChild(posV, 'posOffset')).trim());

  let y = geo.estimatedFlowYPx;
  if (relV === 'page') {
    const rawY = Number.isFinite(offsetVEmu) ? Math.round(offsetVEmu / 9525) : geo.marginTopPx;
    y = Math.max(0, rawY - geo.marginTopPx);
  } else if (relV === 'margin' || relV === 'topmargin') {
    const rawY = Number.isFinite(offsetVEmu) ? Math.round(offsetVEmu / 9525) : 0;
    y = Math.max(0, rawY);
  } else if (alignV === 'top') {
    y = Math.max(0, geo.estimatedFlowYPx);
  } else if (Number.isFinite(offsetVEmu)) {
    const deltaY = Math.round(offsetVEmu / 9525);
    y = Math.max(0, geo.estimatedFlowYPx + deltaY);
  }

  return {floating: true, x, y, layer};
}

function isWordArtShape(wsp: XmlElement, txbxContent: XmlElement | undefined): boolean {
  const bodyPr = xmlChild(wsp, 'bodyPr');
  const prstTxWarp = xmlChild(bodyPr, 'prstTxWarp');
  const warpName = xmlAttr(prstTxWarp, 'prst');
  if (warpName && warpName !== 'textNoShape') {
    return true;
  }

  if (!txbxContent) return false;
  // Detect Word 2010+ WordArt (w14:textFill / w14:textOutline / w14:shadow / w14:glow / w14:reflection)
  for (const effectTag of ['textFill', 'textOutline', 'shadow', 'glow', 'reflection']) {
    if (findFirstUnwrapped(txbxContent, effectTag)) {
      return true;
    }
  }
  return false;
}

function extractWordArtStyleAndText(
  wsp: XmlElement,
  txbxContent: XmlElement,
  theme: DocxTheme,
): {text: string; style: ObjectTextStyle; horizontalAlign: ObjectTextHorizontalAlign} {
  const paragraphs = xmlChildren(txbxContent, 'p');
  const lines: string[] = [];
  let firstRPr: XmlElement | undefined;
  let horizontalAlign: ObjectTextHorizontalAlign = 'center';

  for (const p of paragraphs) {
    const jc = (xmlAttr(xmlChild(xmlChild(p, 'pPr'), 'jc'), 'val') ?? '').toLowerCase();
    if (jc === 'left' || jc === 'start') horizontalAlign = 'left';
    else if (jc === 'right' || jc === 'end') horizontalAlign = 'right';
    else if (jc === 'center') horizontalAlign = 'center';

    let lineText = '';
    for (const r of xmlChildren(p, 'r')) {
      if (!firstRPr) firstRPr = xmlChild(r, 'rPr');
      for (const t of xmlChildren(r, 't')) {
        lineText += xmlTextContent(t);
      }
    }
    lines.push(lineText);
  }

  const text = lines.join('\n').trim() || '艺术字';
  const bodyPr = xmlChild(wsp, 'bodyPr');
  const warpPrst = xmlAttr(xmlChild(bodyPr, 'prstTxWarp'), 'prst') ?? '';
  const transform: ObjectTextTransform = OOXML_WARP_TO_TEXT_TRANSFORM[warpPrst] ?? 'none';

  // Read typography from first run properties
  const szRaw = Number(xmlAttr(xmlChild(firstRPr, 'sz'), 'val'));
  const fontSize = Number.isFinite(szRaw) && szRaw > 0
    ? Math.max(12, Math.min(120, Math.round(paragraphPointsToPixels(szRaw / 2))))
    : 36;
  const bold = Boolean(xmlChild(firstRPr, 'b')) && xmlAttr(xmlChild(firstRPr, 'b'), 'val') !== '0';
  const italic = Boolean(xmlChild(firstRPr, 'i')) && xmlAttr(xmlChild(firstRPr, 'i'), 'val') !== '0';

  const rFonts = xmlChild(firstRPr, 'rFonts');
  const rawFont = xmlAttr(rFonts, 'eastAsia') ?? xmlAttr(rFonts, 'ascii') ?? xmlAttr(rFonts, 'hAnsi');
  const matchedFamily = rawFont ? matchTypographyFontFamily(rawFont) : null;
  const fontFamily = compactObjectTextFontFamily(matchedFamily ?? 'display-sans');

  // Text fill: w14:textFill (gradient or solid) -> w:color -> default vivid accent
  const w14Fill = xmlChild(firstRPr, 'textFill');
  let fill: ObjectPaint | undefined = parseDrawingPaint(w14Fill, theme);
  if (!fill) {
    const wColor = xmlChild(firstRPr, 'color');
    const resolved = resolveOoxmlColor(
      xmlAttr(wColor, 'val'),
      xmlAttr(wColor, 'themeColor'),
      xmlAttr(wColor, 'themeTint'),
      xmlAttr(wColor, 'themeShade'),
      theme,
    );
    if (resolved) {
      fill = {type: 'solid', color: resolved, opacity: 1};
    }
  }
  if (!fill) {
    fill = {type: 'solid', color: '#2F5496', opacity: 1};
  }

  // Text outline: w14:textOutline
  const w14Outline = xmlChild(firstRPr, 'textOutline');
  let outline: ObjectTextStyle['outline'] = {type: 'none'};
  if (w14Outline && !xmlChild(w14Outline, 'noFill')) {
    const outColor = parseColorElement(xmlChild(w14Outline, 'solidFill'), theme);
    const outW = Number(xmlAttr(w14Outline, 'w'));
    const width = Number.isFinite(outW) && outW > 0
      ? Math.max(0.5, Math.min(8, Math.round((outW / 12700) * 2) / 2))
      : 1;
    if (outColor) {
      outline = {type: 'line', color: outColor.color, width};
    }
  }

  // Text shadow & glow: w14:shadow / w14:glow
  let shadow = {...DEFAULT_OBJECT_EFFECTS.shadow};
  const w14Shadow = xmlChild(firstRPr, 'shadow');
  if (w14Shadow) {
    const shColor = parseColorElement(w14Shadow, theme);
    const blur = emuToPx(Number(xmlAttr(w14Shadow, 'blurRad'))) ?? 4;
    const dist = emuToPx(Number(xmlAttr(w14Shadow, 'dist'))) ?? 3;
    const dirRaw = Number(xmlAttr(w14Shadow, 'dir') ?? 2700000);
    shadow = {
      enabled: true,
      color: shColor?.color ?? '#000000',
      opacity: shColor?.opacity ?? 0.3,
      blur,
      angle: Number.isFinite(dirRaw) ? Math.round(dirRaw / 60000) % 360 : 45,
      distance: dist,
    };
  }

  let glow = {...DEFAULT_OBJECT_EFFECTS.glow};
  const w14Glow = xmlChild(firstRPr, 'glow');
  if (w14Glow) {
    const glColor = parseColorElement(w14Glow, theme);
    glow = {
      enabled: true,
      color: glColor?.color ?? '#2563EB',
      opacity: glColor?.opacity ?? 0.5,
      radius: emuToPx(Number(xmlAttr(w14Glow, 'rad'))) ?? 6,
    };
  }

  const style: ObjectTextStyle = {
    ...DEFAULT_OBJECT_TEXT_STYLE,
    fontFamily,
    fontSize,
    fontWeight: bold ? 800 : 700,
    fontStyle: italic ? 'italic' : 'normal',
    lineHeight: 1.15,
    fill,
    outline,
    effects: {shadow, glow},
    transform,
  };

  return {text, style, horizontalAlign};
}

function createShapeTextSnapshot(deltas: DeltaInsert[]): BlockSnapshot {
  return {
    id: generateId(),
    flavour: 'shape-text',
    nodeType: BlockNodeType.editable,
    props: {depth: 0},
    meta: {},
    children: deltas,
  };
}

function flattenBlocksToShapeTextDeltas(blocks: readonly BlockSnapshot[]): DeltaInsert[] {
  const out: DeltaInsert[] = [];
  for (let i = 0; i < blocks.length; i++) {
    const blk = blocks[i]!;
    if (i > 0) out.push({insert: '\n'});
    if (blk.nodeType === BlockNodeType.editable && Array.isArray(blk.children)) {
      for (const op of blk.children as DeltaInsert[]) {
        if (typeof op.insert === 'string' && op.insert) {
          out.push(op.attributes ? {insert: op.insert, attributes: {...op.attributes}} : {insert: op.insert});
        }
      }
    }
  }
  return out;
}

function sanitizeTextBoxChildren(blocks: BlockSnapshot[]): BlockSnapshot[] {
  const valid = blocks.filter(b => TEXT_BOX_ALLOWED_FLAVOURS.has(b.flavour));
  return valid.length > 0 ? valid : [createParagraphBlockSnapshot()];
}

/**
 * Convert a DrawingML `<wps:wsp>` shape/text-box/WordArt inside `<w:drawing>` into a
 * native BlockCraft `word-art`, `text-box`, or `shape` block (preserving floating placement).
 */
export async function convertWordShapeDrawing(params: {
  drawingEl: XmlElement;
  wspEl: XmlElement;
  theme: DocxTheme;
  geo: AnchorGeometryContext;
  convertRichContainer: (container: XmlElement) => Promise<BlockSnapshot[]>;
}): Promise<ConvertedDrawingObject | null> {
  const {drawingEl, wspEl, theme, geo, convertRichContainer} = params;
  const anchor = xmlChild(drawingEl, 'anchor');
  const spPr = xmlChild(wspEl, 'spPr');
  const cNvSpPr = xmlChild(wspEl, 'cNvSpPr');
  const bodyPr = xmlChild(wspEl, 'bodyPr');
  const txbx = xmlChild(wspEl, 'txbx');
  const txbxContent = xmlChild(txbx, 'txbxContent');

  // Dimensions: prefer <wp:extent>, fallback to <a:xfrm><a:ext>
  const extent = findFirstUnwrapped(drawingEl, 'extent') ?? xmlChild(xmlChild(spPr, 'xfrm'), 'ext');
  const width = emuToPx(Number(xmlAttr(extent, 'cx'))) ?? 240;
  const height = emuToPx(Number(xmlAttr(extent, 'cy'))) ?? 100;
  const rotation = parseRotationDegrees(spPr);
  const placement = resolveAnchorPlacement(anchor, width, geo);

  const placementProps: IBlockProps = placement.floating
    ? {
        position: storeBlockPosition({x: placement.x, y: placement.y}),
        ...(placement.layer === 'under' ? {placementLayer: 'under'} : {}),
      }
    : {};

  // 1. WordArt detection -> native `word-art` block
  if (txbxContent && isWordArtShape(wspEl, txbxContent)) {
    const {text, style, horizontalAlign} = extractWordArtStyleAndText(wspEl, txbxContent, theme);
    const framePartial = parseTextFrameProps(bodyPr);
    const storedStyle = storeObjectTextStyle(style);
    const storedFrame = storeObjectTextFrame({
      ...DEFAULT_OBJECT_TEXT_FRAME,
      horizontalAlign,
      verticalAlign: framePartial.verticalAlign ?? 'middle',
      direction: framePartial.direction ?? 'horizontal',
      margins: framePartial.margins ?? [4, 8, 4, 8],
    });
    const props: IBlockProps = {
      depth: 0,
      width: Math.max(80, width),
      height: Math.max(36, height),
      ...(rotation ? {rotation} : {}),
      ...storedFrame,
      ...storedStyle,
      ...placementProps,
    };
    const snapshot: BlockSnapshot = {
      id: generateId(),
      flavour: 'word-art',
      nodeType: BlockNodeType.editable,
      props,
      meta: {},
      children: [{insert: text}],
    };
    return {kind: 'word-art', snapshot, floating: placement.floating};
  }

  // Parse common shape visual format (fill, outline, shadow/glow, textFrame)
  const prst = xmlAttr(xmlChild(spPr, 'prstGeom'), 'prst') ?? 'rect';
  const mappedShapeKind = OOXML_PRST_TO_SHAPE_KIND[prst] ?? 'rectangle';
  const isExplicitTxBox = xmlAttr(cNvSpPr, 'txBox') === '1';

  const paint = parseDrawingPaint(spPr, theme);
  const outline = parseDrawingOutline(spPr, theme);
  const effects = parseDrawingEffects(spPr, theme);

  const formatProps: IBlockProps = {
    width: Math.max(20, width),
    height: Math.max(2, height),
    ...(rotation ? {rotation} : {}),
  };

  if (paint) {
    formatProps['fill'] = storeObjectPaint(paint);
  }
  if (outline) {
    const storedLine = storeObjectLine(outline);
    formatProps['outline'] = storedLine.outline;
    if (storedLine.lineEnds) formatProps['lineEnds'] = storedLine.lineEnds;
    if (storedLine.arrows) formatProps['arrows'] = storedLine.arrows;
  }
  if (effects) {
    const storedEffects = storeObjectEffects(effects);
    if (storedEffects.shadow !== 'none') formatProps['shadow'] = storedEffects.shadow;
    if (storedEffects.glow !== 'none') formatProps['glow'] = storedEffects.glow;
  }

  // 2. TextBox: explicit `txBox="1"` or rectangular/rounded-rect container holding rich paragraphs
  const isTextBoxCandidate =
    Boolean(txbxContent) &&
    (isExplicitTxBox || prst === 'rect' || prst === 'roundRect');

  if (isTextBoxCandidate && txbxContent) {
    const rawChildren = await convertRichContainer(txbxContent);
    const children = sanitizeTextBoxChildren(rawChildren);
    const framePartial = parseTextFrameProps(bodyPr);
    const baseMargins = framePartial.margins ?? [8, 10, 8, 10];
    // Rounded-rectangle text-boxes already apply ~3.5% inherent corner insets in BlockCraft;
    // subtract the geometric inset so Word padding is not double-counted.
    const effectiveMargins: [number, number, number, number] =
      mappedShapeKind === 'rounded-rectangle'
        ? [
            Math.max(2, baseMargins[0] - Math.round(height * 0.035)),
            Math.max(2, baseMargins[1] - Math.round(width * 0.035)),
            Math.max(2, baseMargins[2] - Math.round(height * 0.035)),
            Math.max(2, baseMargins[3] - Math.round(width * 0.035)),
          ]
        : baseMargins;
    const storedFrame = storeObjectTextFrame({
      ...DEFAULT_OBJECT_TEXT_FRAME,
      margins: effectiveMargins,
      horizontalAlign: 'left',
      verticalAlign: framePartial.verticalAlign ?? 'top',
      direction: framePartial.direction ?? 'horizontal',
    });

    const props: IBlockProps = {
      ...formatProps,
      shape: mappedShapeKind,
      ...storedFrame,
      ...(!paint ? {fill: '#FFFFFF'} : {}),
      ...(!outline ? {outline: '1px solid #CBD5E1'} : {}),
      ...placementProps,
    };

    const snapshot: BlockSnapshot = {
      id: generateId(),
      flavour: 'text-box',
      nodeType: BlockNodeType.block,
      props,
      meta: {},
      children,
    };
    return {kind: 'text-box', snapshot, floating: placement.floating};
  }

  // 3. Native Shape (`shape` + optional `shape-text` child)
  let shapeTextChildren: BlockSnapshot[] = [];
  let shapeTextAlign: ObjectTextHorizontalAlign = 'center';
  let storedShapeTextStyle: ReturnType<typeof storeObjectTextStyle> | undefined;
  if (txbxContent) {
    const richBlocks = await convertRichContainer(txbxContent);
    const deltas = flattenBlocksToShapeTextDeltas(richBlocks);
    if (deltas.length > 0) {
      shapeTextChildren = [createShapeTextSnapshot(deltas)];
    }
    const primary = extractShapePrimaryTextStyle(txbxContent, theme);
    shapeTextAlign = primary.horizontalAlign;
    if (primary.textStyle) {
      storedShapeTextStyle = storeObjectTextStyle(primary.textStyle);
    }
  }

  const framePartial = parseTextFrameProps(bodyPr);
  // Non-rectangular shapes in BlockCraft already apply inherent geometric textInsets
  // (e.g. 14% for flow-process, 25% for diamond), so avoid double-padding on top of them.
  const shapeMargins: [number, number, number, number] =
    mappedShapeKind === 'rectangle'
      ? (framePartial.margins ?? [6, 10, 6, 10])
      : mappedShapeKind === 'rounded-rectangle'
        ? [2, 4, 2, 4]
        : [0, 0, 0, 0];
  const storedFrame = storeObjectTextFrame({
    ...DEFAULT_OBJECT_TEXT_FRAME,
    margins: shapeMargins,
    horizontalAlign: shapeTextAlign,
    verticalAlign: framePartial.verticalAlign ?? 'middle',
    direction: framePartial.direction ?? 'horizontal',
  });

  const shapeProps: IBlockProps = {
    ...formatProps,
    shape: mappedShapeKind,
    ...storedFrame,
    ...(storedShapeTextStyle ?? {}),
    ...(!paint ? {fill: '#4472C4'} : {}),
    ...(!outline ? {outline: 'none'} : {}),
    ...placementProps,
  };

  const snapshot: BlockSnapshot = {
    id: generateId(),
    flavour: 'shape',
    nodeType: BlockNodeType.block,
    props: shapeProps,
    meta: {},
    children: shapeTextChildren,
  };
  return {kind: 'shape', snapshot, floating: placement.floating};
}

/**
 * Convert a freely-positioned (`<wp:anchor>` + `<wp:wrapNone/>`) floating image
 * into a BlockCraft positioned `image` block placed in `placement-layout`.
 */
export function createFloatingImageBlock(params: {
  image: ResolvedImageInfo;
  drawingEl: XmlElement;
  geo: AnchorGeometryContext;
}): ConvertedDrawingObject {
  const {image, drawingEl, geo} = params;
  const anchor = xmlChild(drawingEl, 'anchor');
  const spPr = findFirstUnwrapped(drawingEl, 'spPr');
  const width = image.widthPx ?? 240;
  const height = image.heightPx ?? 160;
  const rotation = parseRotationDegrees(spPr);
  const placement = resolveAnchorPlacement(anchor, width, geo);

  const wr = Math.max(8, Math.min(100, Math.round((width / Math.max(320, geo.pageContentWidthPx)) * 100)));
  const ar = height > 0 ? Math.round((width / height) * 10000) / 10000 : undefined;
  const snapshot = createImageBlockSnapshot({src: image.src, wr, ar, rotation}, undefined, undefined, image.alt);

  if (placement.floating) {
    snapshot.props['position'] = storeBlockPosition({x: placement.x, y: placement.y});
    if (placement.layer === 'under') {
      snapshot.props['placementLayer'] = 'under';
    }
  }
  return {kind: 'image', snapshot, floating: placement.floating};
}

/** Create the document-level `placement-layout` container for all floating objects. */
export function createPlacementLayoutSnapshot(floatingChildren: BlockSnapshot[]): BlockSnapshot {
  return {
    id: generateId(),
    flavour: BLOCK_PLACEMENT_LAYOUT_FLAVOUR,
    nodeType: BlockNodeType.block,
    props: {},
    meta: {},
    children: floatingChildren,
  };
}
