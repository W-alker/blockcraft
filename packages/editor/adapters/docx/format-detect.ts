import type {WordDocumentFormat} from './types';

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
  const sampleLen = Math.min(bytes.length, 1024);
  const head = decodeAsciiPrefix(bytes, sampleLen).replace(/^\uFEFF/, '').trimStart();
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

  // Some XML Word 2003 files start with <?xml ...?><?mso-application progid="Word.Document"?>
  // Keep them unknown unless HTML tags appear; HTML with XML prolog (<html) is treated as html.
  if (lower.startsWith('<?xml') && /<html[\s>]/i.test(head)) {
    return 'html';
  }

  return 'unknown';
}

function decodeAsciiPrefix(bytes: Uint8Array, length: number): string {
  // Handle UTF-16LE / UTF-16BE BOM when present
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
  let out = '';
  for (let i = 0; i < length; i++) {
    out += String.fromCharCode(bytes[i]!);
  }
  return out;
}

function decodeTextWithCharset(bytes: Uint8Array, preferredCharset?: string): string {
  // Detect UTF-16 BOM first
  if (bytes.length >= 2 && bytes[0] === 0xff && bytes[1] === 0xfe) {
    try {
      return new TextDecoder('utf-16le').decode(bytes.subarray(2));
    } catch {
      // fallback below
    }
  }
  if (bytes.length >= 2 && bytes[0] === 0xfe && bytes[1] === 0xff) {
    try {
      return new TextDecoder('utf-16be').decode(bytes.subarray(2));
    } catch {
      // fallback below
    }
  }

  const probe = decodeAsciiPrefix(bytes, Math.min(bytes.length, 2048));
  const metaMatch = /charset\s*=\s*["']?([a-zA-Z0-9_-]+)/i.exec(probe);
  const charset = (preferredCharset || metaMatch?.[1] || 'utf-8').toLowerCase();

  try {
    return new TextDecoder(charset).decode(bytes);
  } catch {
    return new TextDecoder('utf-8').decode(bytes);
  }
}

function decodeQuotedPrintable(input: string, charset: string): string {
  // Remove soft line breaks `=\r\n` or `=\n`
  const joined = input.replace(/=\r?\n/g, '');
  const out: number[] = [];
  for (let i = 0; i < joined.length; i++) {
    const ch = joined[i]!;
    if (ch === '=' && i + 2 < joined.length) {
      const hex = joined.slice(i + 1, i + 3);
      if (/^[0-9a-fA-F]{2}$/.test(hex)) {
        out.push(Number.parseInt(hex, 16));
        i += 2;
        continue;
      }
    }
    const code = joined.charCodeAt(i);
    out.push(code & 0xff);
  }
  try {
    return new TextDecoder(charset).decode(new Uint8Array(out));
  } catch {
    return new TextDecoder('utf-8').decode(new Uint8Array(out));
  }
}

/**
 * Extract HTML markup from a "pseudo-`.doc`" file (plain HTML or MHTML
 * multipart/related saved with `.doc` extension).
 */
export function extractHtmlFromPseudoDoc(input: ArrayBuffer | Uint8Array): string {
  const bytes = toUint8Array(input);
  const raw = decodeTextWithCharset(bytes);

  // Plain HTML document
  const trimmed = raw.replace(/^\uFEFF/, '').trimStart();
  if (!/^mime-version\s*:/i.test(trimmed) && !/^from\s*:[\s\S]{0,400}content-type\s*:\s*multipart\//i.test(trimmed)) {
    return raw;
  }

  // MHTML (MIME multipart/related): locate first text/html part
  const boundaryMatch = /boundary\s*=\s*"?([^"\r\n;]+)"?/i.exec(trimmed);
  if (!boundaryMatch?.[1]) {
    const htmlStart = trimmed.search(/<(?:!doctype\s+html|html)\b/i);
    return htmlStart >= 0 ? trimmed.slice(htmlStart) : raw;
  }

  const boundary = '--' + boundaryMatch[1].trim();
  const parts = trimmed.split(boundary);
  for (const part of parts) {
    const sepIndex = part.search(/\r?\n\r?\n/);
    if (sepIndex < 0) continue;
    const headerBlock = part.slice(0, sepIndex);
    if (!/content-type\s*:\s*text\/html/i.test(headerBlock)) continue;

    const body = part.slice(sepIndex).replace(/^\r?\n\r?\n/, '').replace(/\r?\n--$/, '');
    const charsetMatch = /charset\s*=\s*"?([a-zA-Z0-9_-]+)"?/i.exec(headerBlock);
    const charset = (charsetMatch?.[1] || 'utf-8').toLowerCase();
    const encodingMatch = /content-transfer-encoding\s*:\s*([a-zA-Z0-9_-]+)/i.exec(headerBlock);
    const encoding = (encodingMatch?.[1] || '').toLowerCase();

    if (encoding === 'quoted-printable') {
      return decodeQuotedPrintable(body, charset);
    }
    if (encoding === 'base64') {
      try {
        const clean = body.replace(/\s+/g, '');
        const bin = atob(clean);
        const decoded = new Uint8Array(bin.length);
        for (let i = 0; i < bin.length; i++) decoded[i] = bin.charCodeAt(i);
        return decodeTextWithCharset(decoded, charset);
      } catch {
        return body;
      }
    }
    return body;
  }

  const htmlStart = trimmed.search(/<(?:!doctype\s+html|html)\b/i);
  return htmlStart >= 0 ? trimmed.slice(htmlStart) : raw;
}
