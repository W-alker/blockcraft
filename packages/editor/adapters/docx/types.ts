import type {BlockSnapshot} from '@ccc/blockcraft/framework/model';
import type {DocFilePort} from '@ccc/blockcraft/framework/ports';

export type WordDocumentFormat = 'docx' | 'legacy-doc' | 'html' | 'rtf' | 'unknown';

export type DocxParseErrorCode =
  | 'empty-file'
  | 'legacy-doc-unsupported'
  | 'html-pseudo-doc'
  | 'rtf-unsupported'
  | 'invalid-zip'
  | 'encrypted-docx'
  | 'missing-document-xml'
  | 'malformed-xml'
  | 'archive-limit-exceeded';

export class DocxParseError extends Error {
  constructor(
    readonly code: DocxParseErrorCode,
    message: string,
    options?: {cause?: unknown},
  ) {
    super(message);
    this.name = 'DocxParseError';
    if (options?.cause !== undefined) {
      (this as {cause?: unknown}).cause = options.cause;
    }
  }
}

export type DocxImportWarningCode =
  | 'unsupported-image-format'
  | 'image-resolve-failed'
  | 'nested-table-flattened'
  | 'textbox-flattened'
  | 'formula-degraded'
  | 'footnote-appended'
  | 'unsupported-element';

export interface DocxImportWarning {
  readonly code: DocxImportWarningCode;
  readonly message: string;
}

export interface DocxImportStats {
  readonly paragraphs: number;
  readonly headings: number;
  readonly listItems: number;
  readonly tables: number;
  readonly images: number;
  readonly formulas: number;
  readonly pageBreaks: number;
  readonly textBoxes: number;
  readonly shapes: number;
  readonly wordArts: number;
  readonly floatingObjects: number;
}

export interface DocxMediaAsset {
  /** Relationship id inside word/_rels/document.xml.rels (e.g. `rId5`). */
  readonly relId: string;
  /** Normalized entry path inside the zip archive (e.g. `word/media/image1.png`). */
  readonly entryPath: string;
  readonly fileName: string;
  readonly mimeType: string;
  readonly data: Uint8Array;
  readonly widthPx?: number;
  readonly heightPx?: number;
  readonly alt?: string;
}

export interface DocxExternalImageRef {
  /** Relationship id inside word/_rels/document.xml.rels (e.g. `rId8`). */
  readonly relId: string;
  /** Raw `Target` attribute from an `External` image relationship (URL, `file://`, or relative path). */
  readonly target: string;
  readonly widthPx?: number;
  readonly heightPx?: number;
  readonly alt?: string;
  readonly usage: 'block' | 'inline';
}

export interface DocxParseLimits {
  /** Max total uncompressed bytes across parsed archive entries (default 64 MiB). */
  readonly maxTotalUncompressedBytes?: number;
  /** Max uncompressed bytes for a single archive entry (default 32 MiB). */
  readonly maxEntryUncompressedBytes?: number;
  /** Max number of zip entries allowed (default 2000). */
  readonly maxEntries?: number;
}

export interface DocxParseOptions {
  /**
   * Optional custom image resolver (e.g. host OSS upload). Return a URL string,
   * or `null` to skip/degrade the image. When provided, takes precedence over `fileService`.
   */
  readonly resolveImage?: (asset: DocxMediaAsset) => Promise<string | null> | string | null;
  /**
   * Optional resolver for Word linked/external images (`TargetMode="External"`, such as relative paths,
   * `file://` links, or remote URLs). When omitted, only safe `http(s)://` URLs are preserved.
   */
  readonly resolveExternalImage?: (ref: DocxExternalImageRef) => Promise<string | null> | string | null;
  /**
   * Optional BlockCraft file port used as fallback when `resolveImage` is omitted:
   * block images register a local object URL via `createObjectURL` (picked up by
   * `DocUploadManager`), while inline/wrapped images prefer `uploadImg` (or a direct
   * preview URL) so `<img>` never receives an unresolved `__blockcraft_local__:` prefix.
   */
  readonly fileService?: Pick<DocFilePort, 'createObjectURL'> &
    Partial<Pick<DocFilePort, 'uploadImg' | 'getFilePreviewURLByObjectURL' | 'isLocalObjectURL'>>;
  /**
   * When neither `resolveImage` nor `fileService` is supplied, embeds images as `data:` URIs
   * if true (default `true`, useful in pure Node tests or offline preview).
   */
  readonly fallbackDataUri?: boolean;
  /** Max concurrent `resolveImage` calls (default `4`). */
  readonly imageConcurrency?: number;
  /** Include footnotes appended at the end of the document (default `true`). */
  readonly includeFootnotes?: boolean;
  /** Safety bounds against zip bombs / huge archives. */
  readonly limits?: DocxParseLimits;
  /** Optional document root block id (defaults to generated id). */
  readonly rootId?: string;
}

export type DocxPageSizeName =
  | 'A0' | 'A1' | 'A2' | 'A3' | 'A4' | 'A5' | 'A6'
  | 'Letter' | 'Legal' | 'Tabloid';

export type DocxPageOrientation = 'portrait' | 'landscape';

export interface DocxPageMarginsPx {
  readonly top: number;
  readonly right: number;
  readonly bottom: number;
  readonly left: number;
}

export interface DocxPageChromeSlots {
  readonly left: string;
  readonly center: string;
  readonly right: string;
}

export type DocxPageNumberPosition =
  | 'header-left' | 'header-center' | 'header-right'
  | 'footer-left' | 'footer-center' | 'footer-right';

export type DocxPageNumberFormatHint =
  | 'decimal'
  | 'dash'
  | 'dash-wide'
  | 'roman-upper'
  | 'roman-lower'
  | 'page'
  | 'page-total'
  | 'fraction'
  | 'page-fraction'
  | 'chinese-page'
  | 'chinese-page-total';

export interface DocxPageNumberSetup {
  readonly enabled: boolean;
  readonly position: DocxPageNumberPosition;
  readonly includesTotal: boolean;
  readonly formatHint: DocxPageNumberFormatHint;
  readonly template: string;
}

export interface DocxPageSetup {
  /** Nearest standard ISO/ANSI paper size name (defaults to `'A4'`). */
  readonly pageSize: DocxPageSizeName;
  readonly orientation: DocxPageOrientation;
  /** Raw page width in typographic points (pt), reflecting orientation. */
  readonly widthPt: number;
  /** Raw page height in typographic points (pt), reflecting orientation. */
  readonly heightPt: number;
  /** Page margins in 96dpi CSS pixels (`twips / 15`), matching BlockCraft PaginationConfig. */
  readonly margins: DocxPageMarginsPx;
  /** Header distance from top edge in 96dpi CSS pixels. */
  readonly headerDistance?: number;
  /** Footer distance from bottom edge in 96dpi CSS pixels. */
  readonly footerDistance?: number;
  /** Parsed default header text slots (left / center / right). */
  readonly header?: DocxPageChromeSlots;
  /** Parsed default footer text slots (left / center / right). */
  readonly footer?: DocxPageChromeSlots;
  /** Detected PAGE / NUMPAGES field setup, if present in header/footer. */
  readonly pageNumber?: DocxPageNumberSetup;
}

export interface DocxParseResult {
  readonly snapshot: BlockSnapshot;
  readonly title?: string;
  /** Parsed Word section page setup (paper size, orientation, margins, header/footer, page number). */
  readonly pageSetup?: DocxPageSetup;
  readonly warnings: readonly DocxImportWarning[];
  readonly stats: DocxImportStats;
}
