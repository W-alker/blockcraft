/**
 * Adapter config flag enabling AST-level preservation of local/archive image schemes
 * (`file:`, `cid:`, Windows drive paths) and `alt` metadata during external document import.
 * Off by default so normal clipboard paste and streaming keep strict URL filtering.
 */
export const PRESERVE_IMPORT_IMAGE_SOURCES_CONFIG = 'import:preserveImageSources';

/** Temporary block meta key carrying image `alt` from Markdown/HTML AST into `finalizeImportedBlockResources`. */
export const IMPORT_ALT_META_KEY = '__bcImportAlt';

/** Max size allowed for a single imported image (20 MiB). */
export const MAX_IMPORT_IMAGE_BYTES = 20 * 1024 * 1024;
/** Max size allowed for an imported SVG image (2 MiB). */
const MAX_IMPORT_SVG_BYTES = 2 * 1024 * 1024;
/** Max auto-resolved local images per document import. */
export const MAX_LOCAL_IMPORT_IMAGES = 100;
/** Max cumulative bytes of auto-resolved local images per document import (150 MiB). */
export const MAX_LOCAL_IMPORT_TOTAL_BYTES = 150 * 1024 * 1024;
/** Max upward `../` directory hops permitted for relative image references. */
export const MAX_RELATIVE_PARENT_HOPS = 2;

export const SUPPORTED_IMAGE_MIME_BY_EXT: Readonly<Record<string, string>> = {
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  gif: 'image/gif',
  webp: 'image/webp',
  bmp: 'image/bmp',
  svg: 'image/svg+xml',
  ico: 'image/x-icon',
  avif: 'image/avif',
};

const EXT_BY_IMAGE_MIME: Readonly<Record<string, string>> = {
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

const RASTER_SIGNATURES: ReadonlyArray<{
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

/** Minimal host-neutral filesystem reader used to resolve relative local images during import. */
export interface ImportLocalFileReader {
  read(path: string): Promise<Uint8Array>;
  stat?(path: string): Promise<{readonly size: number} | null>;
}

/** Resolved local-image reader contract consumed by `finalizeImportedBlockResources`. */
export interface ImportLocalImageResolver {
  resolveImage(rawSrc: string): Promise<File | null>;
}

export type ClassifiedImportResourceSource =
  | {readonly kind: 'empty'}
  | {readonly kind: 'remote'; readonly url: string}
  | {readonly kind: 'data-uri'; readonly uri: string}
  | {readonly kind: 'local'; readonly rawSrc: string};

/**
 * Classify a resource reference found inside an imported document:
 * - `http://` / `https://` and protocol-relative `//host/...` -> `remote`
 * - `data:image/...` -> `data-uri`
 * - relative paths, `file://`, Windows drive paths, `cid:`, `blob:` -> `local`
 */
export function classifyImportResourceSource(raw: unknown): ClassifiedImportResourceSource {
  if (typeof raw !== 'string') return {kind: 'empty'};
  const trimmed = raw.trim();
  if (!trimmed || trimmed.includes('\u0000')) return {kind: 'empty'};

  if (/^https?:\/\//i.test(trimmed)) {
    return {kind: 'remote', url: trimmed};
  }
  if (trimmed.startsWith('//') && trimmed.length > 2 && !trimmed.startsWith('///') && !trimmed.startsWith('//\\')) {
    return {kind: 'remote', url: `https:${trimmed}`};
  }
  if (/^data\s*:\s*image\//i.test(trimmed)) {
    return {kind: 'data-uri', uri: trimmed};
  }
  return {kind: 'local', rawSrc: trimmed};
}

function matchesBytesAt(bytes: Uint8Array, offset: number, sig: readonly number[]): boolean {
  if (bytes.byteLength < offset + sig.length) return false;
  for (let i = 0; i < sig.length; i++) {
    if (bytes[offset + i] !== sig[i]) return false;
  }
  return true;
}

/** Verify actual image magic bytes to prevent spoofed extensions from leaking non-image files. */
export function detectImageMimeFromBytes(
  bytes: Uint8Array,
  declaredMime?: string,
  fileName?: string,
): string | null {
  if (bytes.byteLength === 0 || bytes.byteLength > MAX_IMPORT_IMAGE_BYTES) {
    return null;
  }

  for (const entry of RASTER_SIGNATURES) {
    if (matchesBytesAt(bytes, entry.offset, entry.bytes)) {
      return entry.mime;
    }
  }

  // WebP: RIFF....WEBP
  if (matchesBytesAt(bytes, 0, [0x52, 0x49, 0x46, 0x46]) && matchesBytesAt(bytes, 8, [0x57, 0x45, 0x42, 0x50])) {
    return 'image/webp';
  }

  // AVIF: ....ftyp(avif|avis)
  if (matchesBytesAt(bytes, 4, [0x66, 0x74, 0x79, 0x70])) {
    const brand = String.fromCharCode(bytes[8]!, bytes[9]!, bytes[10]!, bytes[11]!);
    if (brand === 'avif' || brand === 'avis') {
      return 'image/avif';
    }
  }

  const isSvgHint = declaredMime?.toLowerCase().includes('svg')
    || (fileName ? extractImageExtension(fileName) === 'svg' : false);
  if (isSvgHint && bytes.byteLength <= MAX_IMPORT_SVG_BYTES) {
    const head = new TextDecoder('utf-8')
      .decode(bytes.subarray(0, Math.min(bytes.byteLength, 2048)))
      .replace(/^\uFEFF/, '')
      .trimStart();
    if (
      (head.startsWith('<svg') || head.startsWith('<?xml') || head.startsWith('<!--'))
      && /<svg[\s>]/i.test(head)
      && !/<!entity\b/i.test(head)
    ) {
      return 'image/svg+xml';
    }
  }

  return null;
}

export function extractImageExtension(pathOrName: string): string {
  const cleaned = stripQueryAndHash(pathOrName).replace(/\\/g, '/');
  const base = cleaned.slice(cleaned.lastIndexOf('/') + 1);
  const dot = base.lastIndexOf('.');
  return dot > 0 && dot < base.length - 1 ? base.slice(dot + 1).toLowerCase() : '';
}

export function extensionForImageMime(mimeType: string): string {
  return EXT_BY_IMAGE_MIME[mimeType.toLowerCase()] ?? 'png';
}

export function decodeBase64ToBytes(raw: string, maxBytes = MAX_IMPORT_IMAGE_BYTES): Uint8Array | null {
  const clean = raw.replace(/\s+/g, '');
  if (!clean || Math.ceil((clean.length * 3) / 4) > maxBytes + 16) {
    return null;
  }
  try {
    const binary = atob(clean);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) {
      bytes[i] = binary.charCodeAt(i);
    }
    return bytes;
  } catch {
    return null;
  }
}

/** Decode external text bytes with UTF-16 BOM, UTF-8 BOM, optional charset, UTF-8 strict, and GB18030 fallback. */
export function decodeImportedTextBytes(
  bytes: Uint8Array,
  options?: {readonly preferredCharset?: string; readonly detectMetaCharset?: boolean},
): string {
  if (bytes.byteLength >= 2 && bytes[0] === 0xff && bytes[1] === 0xfe) {
    return new TextDecoder('utf-16le').decode(bytes.subarray(2));
  }
  if (bytes.byteLength >= 2 && bytes[0] === 0xfe && bytes[1] === 0xff) {
    return new TextDecoder('utf-16be').decode(bytes.subarray(2));
  }
  const payload = bytes.byteLength >= 3 && bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf
    ? bytes.subarray(3)
    : bytes;

  let charset = options?.preferredCharset?.toLowerCase() ?? '';
  if (!charset && options?.detectMetaCharset) {
    const probeLen = Math.min(payload.byteLength, 2048);
    let probe = '';
    for (let i = 0; i < probeLen; i++) probe += String.fromCharCode(payload[i]!);
    charset = /charset\s*=\s*["']?([a-zA-Z0-9_-]+)/i.exec(probe)?.[1]?.toLowerCase() ?? '';
  }
  if (charset && charset !== 'utf-8' && charset !== 'utf8') {
    try {
      return new TextDecoder(charset).decode(payload);
    } catch {
      // Fall back to UTF-8 / GB18030 detection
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

/** Decode an inline `data:image/...` URI into a verified `File` suitable for background upload. */
export function decodeDataImageUriToFile(uri: string, fallbackIndex = 0): File | null {
  const match = /^data\s*:\s*(image\/[a-z0-9.+-]+)((?:;[^,;]*)?)\s*,(.*)$/is.exec(uri.trim());
  if (!match) return null;

  const declaredMime = match[1]!.toLowerCase();
  const isBase64 = /;\s*base64\b/i.test(match[2] ?? '');
  const payload = match[3] ?? '';
  const bytes = isBase64
    ? decodeBase64ToBytes(payload)
    : new TextEncoder().encode(safeDecodeURIComponent(payload));
  if (!bytes) return null;

  const verifiedMime = detectImageMimeFromBytes(bytes, declaredMime);
  if (!verifiedMime) return null;

  return new File(
    [new Uint8Array(bytes)],
    `embedded-image-${fallbackIndex + 1}.${extensionForImageMime(verifiedMime)}`,
    {type: verifiedMime},
  );
}

interface ParsedLocalPath {
  readonly root: string;
  readonly segments: string[];
  readonly separator: '/' | '\\';
  readonly caseInsensitive: boolean;
}

function parseAbsoluteLocalPath(rawPath: string): ParsedLocalPath | null {
  const trimmed = rawPath.trim();
  if (!trimmed || trimmed.includes('\u0000')) return null;

  const winMatch = /^([a-zA-Z]):([\\/])(.*)$/.exec(trimmed);
  if (winMatch) {
    const normalized = normalizePathSegments(winMatch[3]!.replace(/\\/g, '/').split('/'));
    if (!normalized) return null;
    return {
      root: `${winMatch[1]!.toUpperCase()}:`,
      segments: normalized,
      separator: trimmed.includes('\\') ? '\\' : '/',
      caseInsensitive: true,
    };
  }

  if (trimmed.startsWith('/')) {
    const normalized = normalizePathSegments(trimmed.slice(1).split('/'));
    if (!normalized) return null;
    return {
      root: '',
      segments: normalized,
      separator: '/',
      caseInsensitive: false,
    };
  }

  return null;
}

function normalizePathSegments(rawSegments: readonly string[]): string[] | null {
  const out: string[] = [];
  for (const seg of rawSegments) {
    if (!seg || seg === '.') continue;
    if (seg === '..') {
      if (out.length === 0) return null;
      out.pop();
    } else {
      out.push(seg);
    }
  }
  return out;
}

function formatParsedLocalPath(parsed: ParsedLocalPath): string {
  return parsed.root
    ? `${parsed.root}${parsed.separator}${parsed.segments.join(parsed.separator)}`
    : `/${parsed.segments.join('/')}`;
}

function isInsideDirectory(dir: ParsedLocalPath, target: ParsedLocalPath): boolean {
  if (dir.root !== target.root || target.segments.length <= dir.segments.length) {
    return false;
  }
  return dir.segments.every((seg, i) =>
    dir.caseInsensitive
      ? seg.toLowerCase() === target.segments[i]!.toLowerCase()
      : seg === target.segments[i],
  );
}

function fileUriToLocalPath(raw: string): string | null {
  if (!/^file:\/\//i.test(raw)) return null;
  const strippedHost = raw.replace(/^file:\/\//i, '').replace(/^localhost(?=\/)/i, '');
  const winDrive = /^\/([a-zA-Z]:[\\/].*)$/.exec(strippedHost);
  if (winDrive) return winDrive[1]!;
  return strippedHost.startsWith('/') ? strippedHost : null;
}

/**
 * Safely resolve candidate local image paths relative to an imported document path:
 * - Restricts to supported image extensions;
 * - Permits sibling/nested paths and up to `MAX_RELATIVE_PARENT_HOPS` `../` hops (never reaching OS root);
 * - Permits `file://` or absolute paths only when strictly inside the source document's directory.
 */
export function resolveLocalImportImagePaths(sourceFilePath: string, rawSrc: string): string[] {
  const parsedSource = parseAbsoluteLocalPath(sourceFilePath);
  if (!parsedSource || parsedSource.segments.length < 2) {
    return [];
  }
  const baseDir: ParsedLocalPath = {
    ...parsedSource,
    segments: parsedSource.segments.slice(0, -1),
  };

  const stripped = stripQueryAndHash(rawSrc.trim());
  if (!stripped || stripped.includes('\u0000')) return [];

  const decoded = safeDecodeURIComponent(stripped);
  const rawVariants = decoded !== stripped ? [decoded, stripped] : [stripped];

  const candidates: string[] = [];
  const seen = new Set<string>();

  for (const variant of rawVariants) {
    const ext = extractImageExtension(variant);
    if (!ext || !(ext in SUPPORTED_IMAGE_MIME_BY_EXT)) {
      continue;
    }
    const resolved = resolveSingleVariant(baseDir, variant);
    if (!resolved) continue;
    const key = baseDir.caseInsensitive ? resolved.toLowerCase() : resolved;
    if (!seen.has(key)) {
      seen.add(key);
      candidates.push(resolved);
    }
  }

  return candidates;
}

function resolveSingleVariant(baseDir: ParsedLocalPath, variant: string): string | null {
  const absoluteCandidate = fileUriToLocalPath(variant)
    ?? (variant.startsWith('/') || /^[a-zA-Z]:[\\/]/.test(variant) ? variant : null);
  if (absoluteCandidate) {
    const parsedTarget = parseAbsoluteLocalPath(absoluteCandidate);
    if (!parsedTarget || !isInsideDirectory(baseDir, parsedTarget)) return null;
    return formatParsedLocalPath({...parsedTarget, separator: baseDir.separator});
  }

  if (/^[a-zA-Z][a-zA-Z\d+.-]*:/.test(variant)) {
    return null;
  }

  const resolvedSegments = [...baseDir.segments];
  let minDepthReached = baseDir.segments.length;

  for (const part of variant.replace(/\\/g, '/').split('/')) {
    if (!part || part === '.') continue;
    if (part === '..') {
      if (resolvedSegments.length === 0) return null;
      resolvedSegments.pop();
      if (resolvedSegments.length < minDepthReached) {
        minDepthReached = resolvedSegments.length;
      }
    } else {
      resolvedSegments.push(part);
    }
  }

  if (baseDir.segments.length - minDepthReached > MAX_RELATIVE_PARENT_HOPS) {
    return null;
  }
  if (resolvedSegments.length < (baseDir.root ? 2 : 3)) {
    return null;
  }

  return formatParsedLocalPath({...baseDir, segments: resolvedSegments});
}

/**
 * Create a safe, deduplicating, budget-bounded local image resolver backed by any host file reader
 * (Tauri FS, Electron, Node `fs/promises`, etc.).
 */
export function createLocalImageResolver(
  sourcePath: string,
  reader: ImportLocalFileReader,
): ImportLocalImageResolver {
  const cache = new Map<string, Promise<File | null>>();
  let resolvedCount = 0;
  let totalBytes = 0;

  return {
    resolveImage(rawSrc: string): Promise<File | null> {
      const key = rawSrc.trim();
      if (!key) return Promise.resolve(null);
      const existing = cache.get(key);
      if (existing) return existing;

      const task = (async (): Promise<File | null> => {
        if (resolvedCount >= MAX_LOCAL_IMPORT_IMAGES || totalBytes >= MAX_LOCAL_IMPORT_TOTAL_BYTES) {
          return null;
        }
        for (const candidate of resolveLocalImportImagePaths(sourcePath, key)) {
          const stat = await reader.stat?.(candidate).catch(() => null);
          if (stat && (stat.size <= 0 || stat.size > MAX_IMPORT_IMAGE_BYTES)) {
            continue;
          }
          let bytes: Uint8Array;
          try {
            bytes = await reader.read(candidate);
          } catch {
            continue;
          }
          if (bytes.byteLength === 0 || bytes.byteLength > MAX_IMPORT_IMAGE_BYTES) {
            continue;
          }
          if (totalBytes + bytes.byteLength > MAX_LOCAL_IMPORT_TOTAL_BYTES) {
            return null;
          }
          const fileName = candidate.split(/[\\/]/).pop() || 'image.png';
          const verifiedMime = detectImageMimeFromBytes(
            bytes,
            SUPPORTED_IMAGE_MIME_BY_EXT[extractImageExtension(fileName)],
            fileName,
          );
          if (!verifiedMime) continue;

          resolvedCount++;
          totalBytes += bytes.byteLength;
          return new File([new Uint8Array(bytes)], fileName, {type: verifiedMime});
        }
        return null;
      })();

      cache.set(key, task);
      return task;
    },
  };
}

/** Format a compact, user-readable label for a missing imported local resource. */
export function formatMissingImportResourceLabel(rawSrc: string, alt?: string): string {
  const cleanSrc = truncateText(rawSrc.trim(), 140);
  const cleanAlt = alt?.trim();
  if (cleanAlt && cleanAlt !== cleanSrc) {
    return `${truncateText(cleanAlt, 40)}（${cleanSrc}）`;
  }
  return cleanSrc || '未知本地图片';
}

function truncateText(text: string, maxLen: number): string {
  return text.length > maxLen ? `${text.slice(0, maxLen - 1)}…` : text;
}

function stripQueryAndHash(value: string): string {
  const idx = value.search(/[?#]/);
  return idx >= 0 ? value.slice(0, idx) : value;
}

function safeDecodeURIComponent(value: string): string {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}
