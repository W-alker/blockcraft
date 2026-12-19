import {parseXml, xmlAttr, xmlChild, xmlChildren, xmlFindFirst, type XmlElement} from './xml-parser';

export interface DocxTheme {
  readonly colors: Readonly<Record<string, string>>;
  readonly majorLatin?: string;
  readonly minorLatin?: string;
  readonly majorEastAsia?: string;
  readonly minorEastAsia?: string;
}

/** Office default color scheme fallback when `word/theme/theme1.xml` is absent. */
const DEFAULT_THEME_COLORS: Readonly<Record<string, string>> = {
  dk1: '000000',
  lt1: 'FFFFFF',
  dk2: '44546A',
  lt2: 'E7E6E6',
  accent1: '4472C4',
  accent2: 'ED7D31',
  accent3: 'A5A5A5',
  accent4: 'FFC000',
  accent5: '5B9BD5',
  accent6: '70AD47',
  hlink: '0563C1',
  folHlink: '954F72',
  // WordprocessingML aliases for theme colors
  dark1: '000000',
  light1: 'FFFFFF',
  dark2: '44546A',
  light2: 'E7E6E6',
  text1: '000000',
  background1: 'FFFFFF',
  text2: '44546A',
  background2: 'E7E6E6',
  hyperlink: '0563C1',
  followedHyperlink: '954F72',
};

const WORD_HIGHLIGHT_COLORS: Readonly<Record<string, string>> = {
  yellow: '#FFF200',
  green: '#00FF00',
  cyan: '#00FFFF',
  magenta: '#FF00FF',
  blue: '#0000FF',
  red: '#FF0000',
  darkblue: '#000080',
  darkcyan: '#008080',
  darkgreen: '#008000',
  darkmagenta: '#800080',
  darkred: '#800000',
  darkyellow: '#808000',
  darkgray: '#808080',
  lightgray: '#D3D3D3',
  black: '#000000',
  white: '#FFFFFF',
};

export function createDefaultTheme(): DocxTheme {
  return {colors: DEFAULT_THEME_COLORS};
}

function readColorNodeHex(slot: XmlElement): string | undefined {
  const srgb = xmlChild(slot, 'srgbClr');
  const srgbVal = xmlAttr(srgb, 'val');
  if (srgbVal && /^[0-9a-fA-F]{6}$/.test(srgbVal)) {
    return srgbVal.toUpperCase();
  }
  const sys = xmlChild(slot, 'sysClr');
  const lastClr = xmlAttr(sys, 'lastClr');
  if (lastClr && /^[0-9a-fA-F]{6}$/.test(lastClr)) {
    return lastClr.toUpperCase();
  }
  return undefined;
}

function readFontGroup(group: XmlElement | undefined): {latin?: string; ea?: string} {
  if (!group) return {};
  const latin = xmlAttr(xmlChild(group, 'latin'), 'typeface')?.trim() || undefined;
  let ea = xmlAttr(xmlChild(group, 'ea'), 'typeface')?.trim() || undefined;
  if (!ea) {
    for (const font of xmlChildren(group, 'font')) {
      const script = xmlAttr(font, 'script');
      if (script === 'Hans' || script === 'Hant') {
        const tf = xmlAttr(font, 'typeface')?.trim();
        if (tf) {
          ea = tf;
          break;
        }
      }
    }
  }
  return {latin, ea};
}

export function parseThemeXml(xml: string): DocxTheme {
  const colors: Record<string, string> = {...DEFAULT_THEME_COLORS};
  try {
    const root = parseXml(xml);
    const clrScheme = xmlFindFirst(root, 'clrScheme');
    if (clrScheme) {
      for (const slot of xmlChildren(clrScheme)) {
        const hex = readColorNodeHex(slot);
        if (!hex) continue;
        colors[slot.localName] = hex;
      }
      // Keep WordprocessingML aliases synchronized with parsed theme slots
      colors['dark1'] = colors['dk1']!;
      colors['text1'] = colors['dk1']!;
      colors['light1'] = colors['lt1']!;
      colors['background1'] = colors['lt1']!;
      colors['dark2'] = colors['dk2']!;
      colors['text2'] = colors['dk2']!;
      colors['light2'] = colors['lt2']!;
      colors['background2'] = colors['lt2']!;
      colors['hyperlink'] = colors['hlink']!;
      colors['followedHyperlink'] = colors['folHlink']!;
    }

    const fontScheme = xmlFindFirst(root, 'fontScheme');
    const major = readFontGroup(xmlChild(fontScheme, 'majorFont'));
    const minor = readFontGroup(xmlChild(fontScheme, 'minorFont'));
    return {
      colors,
      majorLatin: major.latin,
      majorEastAsia: major.ea,
      minorLatin: minor.latin,
      minorEastAsia: minor.ea,
    };
  } catch {
    return createDefaultTheme();
  }
}

function applyTintOrShade(hex6: string, tintHex?: string, shadeHex?: string): string {
  let r = Number.parseInt(hex6.slice(0, 2), 16);
  let g = Number.parseInt(hex6.slice(2, 4), 16);
  let b = Number.parseInt(hex6.slice(4, 6), 16);

  if (tintHex && /^[0-9a-fA-F]{1,2}$/.test(tintHex)) {
    const tint = Number.parseInt(tintHex, 16) / 255;
    r = Math.round(r * tint + 255 * (1 - tint));
    g = Math.round(g * tint + 255 * (1 - tint));
    b = Math.round(b * tint + 255 * (1 - tint));
  } else if (shadeHex && /^[0-9a-fA-F]{1,2}$/.test(shadeHex)) {
    const shade = Number.parseInt(shadeHex, 16) / 255;
    r = Math.round(r * shade);
    g = Math.round(g * shade);
    b = Math.round(b * shade);
  }

  const clamp = (v: number) => Math.max(0, Math.min(255, v)).toString(16).padStart(2, '0');
  return `#${clamp(r)}${clamp(g)}${clamp(b)}`.toUpperCase();
}

export function resolveOoxmlColor(
  rawVal: string | undefined,
  themeColor: string | undefined,
  themeTint: string | undefined,
  themeShade: string | undefined,
  theme: DocxTheme,
): string | undefined {
  if (rawVal) {
    const trimmed = rawVal.trim().replace(/^#/, '');
    if (/^[0-9a-fA-F]{6}$/.test(trimmed)) {
      return `#${trimmed.toUpperCase()}`;
    }
    if (/^[0-9a-fA-F]{3}$/.test(trimmed)) {
      const expanded = trimmed.split('').map(c => c + c).join('');
      return `#${expanded.toUpperCase()}`;
    }
    if (trimmed.toLowerCase() === 'auto' || trimmed.toLowerCase() === 'none' || trimmed.toLowerCase() === 'nil') {
      // Fall through to themeColor only when themeColor is explicitly specified
      if (!themeColor) return undefined;
    }
  }
  if (themeColor) {
    const base = theme.colors[themeColor];
    if (base) {
      return applyTintOrShade(base, themeTint, themeShade);
    }
  }
  return undefined;
}

export function resolveWordHighlightColor(val: string | undefined): string | undefined {
  if (!val) return undefined;
  const key = val.trim().toLowerCase();
  if (key === 'none') return undefined;
  return WORD_HIGHLIGHT_COLORS[key];
}

export function resolveThemeFontName(
  themeAttr: string | undefined,
  theme: DocxTheme,
): string | undefined {
  if (!themeAttr) return undefined;
  switch (themeAttr) {
    case 'majorHAnsi':
    case 'majorAscii':
    case 'majorBidi':
      return theme.majorLatin;
    case 'majorEastAsia':
      return theme.majorEastAsia || theme.majorLatin;
    case 'minorHAnsi':
    case 'minorAscii':
    case 'minorBidi':
      return theme.minorLatin;
    case 'minorEastAsia':
      return theme.minorEastAsia || theme.minorLatin;
    default:
      return undefined;
  }
}
