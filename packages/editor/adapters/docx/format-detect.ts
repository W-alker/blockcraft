import type {WordDocumentFormat} from './types';

const MAX_MHTML_ASSETS = 150;
const MAX_MHTML_IMAGE_BYTES = 20 * 1024 * 1024;
const MAX_MHTML_SVG_BYTES = 2 * 1024 * 1024;

const SUPPORTED_MHTML_IMAGE_EXTS = new Set(['png', 'jpg', 'jpeg', 'gif', 'webp', 'bmp', 'svg', 'ico', 'avif']);

const EXT_BY_MHTML_MIME: Readonly<Record<string, string>> = {
  'image/png': 'png',
  'image/jpeg': 'jpg',
  'image/gif': 'gif',
  'image/webp': 'webp',
  'image/bmp': 'bmp',
  'image/svg+xml': 'svg',
  'image/x-icon': 'ico',
  'image/vnd.microsoft.icon': 'ico',
  'image/avif': 'avif',
};

const MHTML_RASTER_SIGNATURES: ReadonlyArray<{
  readonly mime: string;
  readonly offset: number;
  readonly bytes: readonly number[];
}> = [
  {mime: 'image/png', offset: 0, bytes: [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]},
  {mime: 'image/jpeg', offset: 0, bytes: [0xff, 0xd8, 0xff]},
  {mime: 'image/gif', offset: 0, bytes: [0x47, 0x49, 0x46, 0x38, 0x37, 0x61]},
  {mime: 'image/gif', offset: 0, bytes: [0x47, 0x49, 0x46, 0x38, 0x39, 0x61]},
  {mime: 'image/bmp', offset: 0, bytes: [0x42, 0x4d]},
  {mime: 'image/x-icon', offset: 0, bytes: [0x00, 0x00, 0x01, 0x00]},
];

export interface ExtractedPseudoDocAsset {
  readonly fileName: string;
  readonly mimeType: string;
  readonly bytes: Uint8Array;
  toFile(): File;
}

export interface ExtractedPseudoDocHtml {
  readonly html: string;
  readonly isMhtml: boolean;
  readonly assetCount: number;
  lookupAsset(rawSrc: string): ExtractedPseudoDocAsset | null;
}

interface ParsedMhtmlPart {
  readonly headers: ReadonlyMap<string, string>;
  readonly body: string;
}

function toUint8Array(input: ArrayBuffer | Uint8Array): Uint8Array {
  return input instanceof Uint8Array ? input : new Uint8Array(input);
}

/**
 * Inspect file magic bytes to distinguish genuine `.docx` (OOXML ZIP),
 * legacy binary `.doc` (OLE2 Compound Binary), and "pseudo-`.doc`" exports
 * (HTML / MHTML / RTF saved with a `.doc` extension).
 */
export function detectWordDocumentFormat(input: ArrayBuffer | Uint8Array): WordDocumentFormat {
  const bytes = toUint8Array(input);
  if (bytes.length < 4) return 'unknown';

  // ZIP signature: PK\x03\x04 (local file), PK\x05\x06 (empty archive), PK\x07\x08 (spanned)
  if (
    bytes[0] === 0x50 &&
    bytes[1] === 0x4b &&
    ((bytes[2] === 0x03 && bytes[3] === 0x04) ||
      (bytes[2] === 0x05 && bytes[3] === 0x06) ||
      (bytes[2] === 0x07 && bytes[3] === 0x08))
  ) {
    return 'docx';
  }

  // OLE2 Compound File Binary Format (Word 97-2003 .doc, or encrypted Office container)
  if (
    bytes.length >= 8 &&
    bytes[0] === 0xd0 &&
    bytes[1] === 0xcf &&
    bytes[2] === 0x11 &&
    bytes[3] === 0xe0 &&
    bytes[4] === 0xa1 &&
    bytes[5] === 0xb1 &&
    bytes[6] === 0x1a &&
    bytes[7] === 0xe1
  ) {
    return 'legacy-doc';
  }

  // Inspect leading text (up to 1 KiB) for RTF / HTML / MHTML
  const head = decodeAsciiPrefix(bytes, Math.min(bytes.length, 1024)).replace(/^\uFEFF/, '').trimStart();
  const lower = head.toLowerCase();

  if (lower.startsWith('{\\rtf')) {
    return 'rtf';
  }

  if (
    lower.startsWith('<!doctype html') ||
    lower.startsWith('<html') ||
    lower.startsWith('<head') ||
    lower.startsWith('<meta') ||
    lower.startsWith('<body') ||
    lower.startsWith('<div') ||
    lower.startsWith('<p') ||
    lower.startsWith('<table') ||
    lower.startsWith('<!--') ||
    /^mime-version\s*:/i.test(head) ||
    /^from\s*:[\s\S]*content-type\s*:\s*multipart\/related/i.test(head)
  ) {
    return 'html';
  }

  if (lower.startsWith('<?xml') && /<html[\s>]/i.test(head)) {
    return 'html';
  }

  return 'unknown';
}

/**
 * Extract HTML markup and embedded MIME image assets from a "pseudo-`.doc`" file
 * (plain HTML or Word/WPS MHTML `multipart/related` saved with a `.doc` extension).
 */
export function extractPseudoDocHtmlWithAssets(input: ArrayBuffer | Uint8Array): ExtractedPseudoDocHtml {
  const bytes = toUint8Array(input);
  const latin1Head = decodeLatin1(bytes.subarray(0, Math.min(bytes.byteLength, 2048)))
    .replace(/^\uFEFF/, '')
    .trimStart();

  const isMhtml =
    /^mime-version\s*:/i.test(latin1Head) ||
    /^from\s*:[\s\S]{0,600}content-type\s*:\s*multipart\//i.test(latin1Head);

  if (!isMhtml) {
    return {
      html: decodeTextWithCharset(bytes),
      isMhtml: false,
      assetCount: 0,
      lookupAsset: () => null,
    };
  }

  const trimmed = decodeLatin1(bytes).replace(/^\uFEFF/, '').trimStart();
  const boundaryMatch = /boundary\s*=\s*"?([^"\r\n;]+)"?/i.exec(trimmed.slice(0, 4096));
  if (!boundaryMatch?.[1]) {
    const htmlStart = trimmed.search(/<(?:!doctype\s+html|html)\b/i);
    return {
      html: decodeTextWithCharset(htmlStart >= 0 ? bytes.subarray(htmlStart) : bytes),
      isMhtml: true,
      assetCount: 0,
      lookupAsset: () => null,
    };
  }

  const rawParts = trimmed.split(`--${boundaryMatch[1].trim()}`);
  let html = '';
  let htmlLocation = '';

  const byCid = new Map<string, ExtractedPseudoDocAsset>();
  const byExactLocation = new Map<string, ExtractedPseudoDocAsset>();
  const byNormalizedPath = new Map<string, ExtractedPseudoDocAsset>();
  const byBasename = new Map<string, ExtractedPseudoDocAsset | null>();
  const indexedLocations: {normalized: string; asset: ExtractedPseudoDocAsset}[] = [];
  let assetCount = 0;

  for (let i = 1; i < rawParts.length; i++) {
    const rawPart = rawParts[i];
    if (!rawPart || rawPart.startsWith('--')) continue;
    const parsed = parseMimePart(rawPart);
    if (!parsed) continue;

    const contentTypeHeader = parsed.headers.get('content-type') ?? '';
    const mimeType = contentTypeHeader.split(';', 1)[0]!.trim().toLowerCase();
    const encoding = (parsed.headers.get('content-transfer-encoding') ?? '').trim().toLowerCase();
    const contentLocation = (parsed.headers.get('content-location') ?? '').trim();
    const contentId = (parsed.headers.get('content-id') ?? '').trim();

    if (!html && mimeType === 'text/html') {
      const charset = /charset\s*=\s*"?([a-zA-Z0-9_-]+)"?/i.exec(contentTypeHeader)?.[1];
      const htmlBytes = decodeMhtmlBodyBytes(parsed.body, encoding);
      html = htmlBytes ? decodeTextWithCharset(htmlBytes, charset) : parsed.body;
      htmlLocation = contentLocation;
      continue;
    }

    if (assetCount >= MAX_MHTML_ASSETS) continue;
    const isImageCandidate =
      mimeType.startsWith('image/') ||
      (mimeType === 'application/octet-stream' && Boolean(extractPathExt(contentLocation)));
    if (!isImageCandidate) continue;

    const decodedBytes = decodeMhtmlBodyBytes(parsed.body, encoding);
    if (!decodedBytes || decodedBytes.byteLength === 0 || decodedBytes.byteLength > MAX_MHTML_IMAGE_BYTES) {
      continue;
    }

    const rawName = deriveAssetFileName(contentLocation, contentId, mimeType, assetCount);
    const verifiedMime = detectMhtmlImageMime(decodedBytes, mimeType, rawName);
    if (!verifiedMime) continue;

    const ext = extractPathExt(rawName);
    const fileName = ext && SUPPORTED_MHTML_IMAGE_EXTS.has(ext)
      ? rawName
      : `${rawName}.${EXT_BY_MHTML_MIME[verifiedMime] ?? 'png'}`;

    const asset: ExtractedPseudoDocAsset = {
      fileName,
      mimeType: verifiedMime,
      bytes: decodedBytes,
      toFile: () => new File([new Uint8Array(decodedBytes)], fileName, {type: verifiedMime}),
    };
    assetCount++;

    if (contentId) {
      const cleanCid = normalizeCidKey(contentId);
      if (cleanCid) byCid.set(cleanCid, asset);
    }

    if (contentLocation) {
      const exact = normalizeLocationKey(contentLocation);
      if (exact) {
        byExactLocation.set(exact, asset);
        indexedLocations.push({normalized: exact, asset});
      }
      const decodedLoc = normalizeLocationKey(safeDecodeUri(contentLocation));
      if (decodedLoc && decodedLoc !== exact) {
        byExactLocation.set(decodedLoc, asset);
        indexedLocations.push({normalized: decodedLoc, asset});
      }

      const base = extractBasename(decodedLoc || exact);
      if (base) {
        byBasename.set(base, byBasename.has(base) ? null : asset);
      }
    }
  }

  const htmlBaseDir = deriveLocationBaseDir(htmlLocation);
  if (htmlBaseDir) {
    for (const entry of indexedLocations) {
      if (entry.normalized.startsWith(htmlBaseDir)) {
        const rel = entry.normalized.slice(htmlBaseDir.length).replace(/^\/+/, '');
        if (rel) byNormalizedPath.set(rel, entry.asset);
      }
    }
  }

  if (!html) {
    const htmlStart = trimmed.search(/<(?:!doctype\s+html|html)\b/i);
    html = decodeTextWithCharset(htmlStart >= 0 ? bytes.subarray(htmlStart) : bytes);
  }

  return {
    html,
    isMhtml: true,
    assetCount,
    lookupAsset(rawSrc: string): ExtractedPseudoDocAsset | null {
      const cleaned = rawSrc.trim();
      if (!cleaned) return null;

      if (/^cid:/i.test(cleaned)) {
        return byCid.get(normalizeCidKey(cleaned.slice(4))) ?? null;
      }

      const noQuery = stripQueryAndHash(cleaned);
      const variants = [
        normalizeLocationKey(noQuery),
        normalizeLocationKey(safeDecodeUri(noQuery)),
      ].filter(Boolean);

      for (const variant of variants) {
        const exact = byExactLocation.get(variant);
        if (exact) return exact;

        const rel = variant.replace(/^(?:\.\/)+/, '').replace(/^\/+/, '');
        const relHit = byNormalizedPath.get(rel);
        if (relHit) return relHit;

        if (htmlBaseDir && !/^[a-z][a-z\d+.-]*:/i.test(variant)) {
          const combinedHit = byExactLocation.get(normalizeCombinedLocation(htmlBaseDir, variant));
          if (combinedHit) return combinedHit;
        }

        if (rel.includes('/')) {
          const suffix = `/${rel}`;
          const suffixHit = indexedLocations.find(item => item.normalized.endsWith(suffix));
          if (suffixHit) return suffixHit.asset;
        }

        const base = extractBasename(rel);
        const unique = base ? byBasename.get(base) : null;
        if (unique) return unique;
      }

      return null;
    },
  };
}

/**
 * Extract HTML markup from a "pseudo-`.doc`" file (plain HTML or MHTML
 * multipart/related saved with `.doc` extension).
 */
export function extractHtmlFromPseudoDoc(input: ArrayBuffer | Uint8Array): string {
  return extractPseudoDocHtmlWithAssets(input).html;
}

function decodeAsciiPrefix(bytes: Uint8Array, length: number): string {
  if (length >= 2 && bytes[0] === 0xff && bytes[1] === 0xfe) {
    try {
      return new TextDecoder('utf-16le').decode(bytes.subarray(2, length));
    } catch {
      // fall through
    }
  }
  if (length >= 2 && bytes[0] === 0xfe && bytes[1] === 0xff) {
    try {
      return new TextDecoder('utf-16be').decode(bytes.subarray(2, length));
    } catch {
      // fall through
    }
  }
  return decodeLatin1(bytes.subarray(0, length));
}

function decodeTextWithCharset(bytes: Uint8Array, preferredCharset?: string): string {
  if (bytes.byteLength >= 2 && bytes[0] === 0xff && bytes[1] === 0xfe) {
    try {
      return new TextDecoder('utf-16le').decode(bytes.subarray(2));
    } catch {
      // fallback below
    }
  }
  if (bytes.byteLength >= 2 && bytes[0] === 0xfe && bytes[1] === 0xff) {
    try {
      return new TextDecoder('utf-16be').decode(bytes.subarray(2));
    } catch {
      // fallback below
    }
  }

  const payload =
    bytes.byteLength >= 3 && bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf
      ? bytes.subarray(3)
      : bytes;

  const probe = decodeLatin1(payload.subarray(0, Math.min(payload.byteLength, 2048)));
  const metaMatch = /charset\s*=\s*["']?([a-zA-Z0-9_-]+)/i.exec(probe);
  const charset = (preferredCharset || metaMatch?.[1] || '').toLowerCase();

  if (charset && charset !== 'utf-8' && charset !== 'utf8') {
    try {
      return new TextDecoder(charset).decode(payload);
    } catch {
      // fallback below
    }
  }
  try {
    return new TextDecoder('utf-8', {fatal: true}).decode(payload);
  } catch {
    try {
      return new TextDecoder('gb18030').decode(payload);
    } catch {
      return new TextDecoder('utf-8').decode(payload);
    }
  }
}

function decodeLatin1(bytes: Uint8Array): string {
  const chunkSize = 0x8000;
  const chunks: string[] = [];
  for (let i = 0; i < bytes.byteLength; i += chunkSize) {
    const slice = bytes.subarray(i, Math.min(i + chunkSize, bytes.byteLength));
    let part = '';
    for (let j = 0; j < slice.byteLength; j++) {
      part += String.fromCharCode(slice[j]!);
    }
    chunks.push(part);
  }
  return chunks.join('');
}

function latin1ToBytes(value: string): Uint8Array {
  const out = new Uint8Array(value.length);
  for (let i = 0; i < value.length; i++) {
    out[i] = value.charCodeAt(i) & 0xff;
  }
  return out;
}

function parseMimePart(rawPart: string): ParsedMhtmlPart | null {
  const cleaned = rawPart.replace(/^\r?\n/, '');
  const sepMatch = /\r?\n\r?\n/.exec(cleaned);
  if (!sepMatch) return null;

  const unfoldedHeaders = cleaned.slice(0, sepMatch.index).replace(/\r?\n[ \t]+/g, ' ');
  const body = cleaned.slice(sepMatch.index + sepMatch[0].length).replace(/\r?\n$/, '');
  const headers = new Map<string, string>();
  for (const line of unfoldedHeaders.split(/\r?\n/)) {
    const colon = line.indexOf(':');
    if (colon <= 0) continue;
    const name = line.slice(0, colon).trim().toLowerCase();
    if (name) headers.set(name, line.slice(colon + 1).trim());
  }
  return {headers, body};
}

function decodeMhtmlBodyBytes(body: string, encoding: string): Uint8Array | null {
  if (encoding === 'base64') {
    const clean = body.replace(/\s+/g, '');
    if (!clean || Math.ceil((clean.length * 3) / 4) > MAX_MHTML_IMAGE_BYTES + 16) {
      return null;
    }
    try {
      const bin = atob(clean);
      const out = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
      return out;
    } catch {
      return null;
    }
  }
  if (encoding === 'quoted-printable') {
    const joined = body.replace(/=\r?\n/g, '');
    const out: number[] = [];
    for (let i = 0; i < joined.length; i++) {
      if (joined[i] === '=' && i + 2 < joined.length) {
        const hex = joined.slice(i + 1, i + 3);
        if (/^[0-9a-fA-F]{2}$/.test(hex)) {
          out.push(Number.parseInt(hex, 16));
          i += 2;
          continue;
        }
      }
      out.push(joined.charCodeAt(i) & 0xff);
    }
    return new Uint8Array(out);
  }
  return latin1ToBytes(body);
}

function matchesSigAt(bytes: Uint8Array, offset: number, sig: readonly number[]): boolean {
  if (bytes.byteLength < offset + sig.length) return false;
  for (let i = 0; i < sig.length; i++) {
    if (bytes[offset + i] !== sig[i]) return false;
  }
  return true;
}

function detectMhtmlImageMime(bytes: Uint8Array, declaredMime: string, fileName: string): string | null {
  for (const entry of MHTML_RASTER_SIGNATURES) {
    if (matchesSigAt(bytes, entry.offset, entry.bytes)) return entry.mime;
  }
  if (matchesSigAt(bytes, 0, [0x52, 0x49, 0x46, 0x46]) && matchesSigAt(bytes, 8, [0x57, 0x45, 0x42, 0x50])) {
    return 'image/webp';
  }
  if (matchesSigAt(bytes, 4, [0x66, 0x74, 0x79, 0x70])) {
    const brand = String.fromCharCode(bytes[8]!, bytes[9]!, bytes[10]!, bytes[11]!);
    if (brand === 'avif' || brand === 'avis') return 'image/avif';
  }
  const isSvgHint = declaredMime.includes('svg') || extractPathExt(fileName) === 'svg';
  if (isSvgHint && bytes.byteLength <= MAX_MHTML_SVG_BYTES) {
    const head = new TextDecoder('utf-8')
      .decode(bytes.subarray(0, Math.min(bytes.byteLength, 2048)))
      .replace(/^\uFEFF/, '')
      .trimStart();
    if (
      (head.startsWith('<svg') || head.startsWith('<?xml') || head.startsWith('<!--')) &&
      /<svg[\s>]/i.test(head) &&
      !/<!entity\b/i.test(head)
    ) {
      return 'image/svg+xml';
    }
  }
  return null;
}

function stripQueryAndHash(value: string): string {
  const idx = value.search(/[?#]/);
  return idx >= 0 ? value.slice(0, idx) : value;
}

function safeDecodeUri(value: string): string {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}

function extractPathExt(pathOrName: string): string {
  const cleaned = stripQueryAndHash(pathOrName).replace(/\\/g, '/');
  const base = cleaned.slice(cleaned.lastIndexOf('/') + 1);
  const dot = base.lastIndexOf('.');
  return dot > 0 && dot < base.length - 1 ? base.slice(dot + 1).toLowerCase() : '';
}

function normalizeCidKey(raw: string): string {
  return raw.trim().replace(/^<+|>+$/g, '').trim().toLowerCase();
}

function normalizeLocationKey(raw: string): string {
  return stripQueryAndHash(raw.trim()).replace(/\\/g, '/').toLowerCase();
}

function deriveLocationBaseDir(location: string): string {
  const normalized = normalizeLocationKey(location);
  const lastSlash = normalized.lastIndexOf('/');
  return lastSlash >= 0 ? normalized.slice(0, lastSlash + 1) : '';
}

function normalizeCombinedLocation(baseDir: string, relativePath: string): string {
  const schemeMatch = /^([a-z][a-z\d+.-]*:\/\/[^/]*\/)(.*)$/i.exec(baseDir);
  const prefix = schemeMatch ? schemeMatch[1]! : '';
  const baseRest = schemeMatch ? schemeMatch[2]! : baseDir;
  const resolved: string[] = [];
  for (const part of `${baseRest}${relativePath.replace(/\\/g, '/')}`.split('/')) {
    if (!part || part === '.') continue;
    if (part === '..') resolved.pop();
    else resolved.push(part);
  }
  return `${prefix}${resolved.join('/')}`;
}

function extractBasename(normalizedPath: string): string {
  const slash = normalizedPath.lastIndexOf('/');
  return slash >= 0 ? normalizedPath.slice(slash + 1) : normalizedPath;
}

function deriveAssetFileName(
  contentLocation: string,
  contentId: string,
  mimeType: string,
  index: number,
): string {
  const decodedLoc = safeDecodeUri(stripQueryAndHash(contentLocation)).replace(/\\/g, '/');
  const locBase = decodedLoc.slice(decodedLoc.lastIndexOf('/') + 1).trim();
  if (locBase) return locBase;

  const cidBase = normalizeCidKey(contentId).split('@', 1)[0]?.replace(/[^a-zA-Z0-9._-]/g, '');
  const ext = EXT_BY_MHTML_MIME[mimeType] ?? 'png';
  if (cidBase) {
    return cidBase.includes('.') ? cidBase : `${cidBase}.${ext}`;
  }
  return `mhtml-image-${index + 1}.${ext}`;
}
