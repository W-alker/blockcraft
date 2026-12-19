import {detectWordDocumentFormat} from './format-detect';
import {DocxDocumentConverter, extractCoreTitle} from './docx-converter';
import {DocxMediaResolver} from './media-resolver';
import {parseDocxPageSetup} from './page-setup';
import {parseRelationshipsXml} from './rels-parser';
import {
  createEmptyNumbering,
  createEmptyStyles,
  parseNumberingXml,
  parseStylesXml,
} from './styles-and-numbering';
import {createDefaultTheme, parseThemeXml} from './theme-and-color';
import {
  DocxParseError,
  type DocxImportWarning,
  type DocxParseOptions,
  type DocxParseResult,
} from './types';
import {parseXml, xmlAttr, xmlChild, xmlChildren, type XmlElement} from './xml-parser';
import {openZipArchive} from './zip-reader';

function toUint8Array(input: ArrayBuffer | Uint8Array): Uint8Array {
  return input instanceof Uint8Array ? input : new Uint8Array(input);
}

function parseFootnotesMap(xml: string | null): ReadonlyMap<string, XmlElement> {
  const map = new Map<string, XmlElement>();
  if (!xml) return map;
  try {
    const root = parseXml(xml);
    for (const fn of xmlChildren(root, 'footnote')) {
      const id = xmlAttr(fn, 'id');
      const type = xmlAttr(fn, 'type');
      // Skip Word's internal separator / continuationSeparator footnotes
      if (!id || type === 'separator' || type === 'continuationSeparator') continue;
      map.set(id, fn);
    }
  } catch {
    // Ignore malformed optional footnotes
  }
  return map;
}

/**
 * Parse a `.docx` binary buffer (OOXML) into a BlockCraft root `BlockSnapshot`
 * with zero external npm dependencies (works in browsers, Tauri WebViews, and Node.js).
 *
 * Also inspects magic bytes to produce clear typed `DocxParseError` codes for
 * legacy binary `.doc` (OLE2), HTML/MHTML pseudo-`.doc`, and RTF inputs.
 */
export async function parseDocx(
  input: ArrayBuffer | Uint8Array,
  options: DocxParseOptions = {},
): Promise<DocxParseResult> {
  const bytes = toUint8Array(input);
  if (bytes.byteLength === 0) {
    throw new DocxParseError('empty-file', '文件内容为空，无法导入');
  }

  const format = detectWordDocumentFormat(bytes);
  if (format === 'legacy-doc') {
    throw new DocxParseError(
      'legacy-doc-unsupported',
      '检测到旧版 Word 97–2003 二进制格式（.doc）或加密文档，暂不支持直接解析，请先另存为 .docx 后重试',
    );
  }
  if (format === 'html') {
    throw new DocxParseError(
      'html-pseudo-doc',
      '检测到该文件实际为 HTML/MHTML 格式的伪 .doc 文档，请使用 extractHtmlFromPseudoDoc 交给 HtmlAdapter 导入',
    );
  }
  if (format === 'rtf') {
    throw new DocxParseError(
      'rtf-unsupported',
      '检测到 RTF 富文本格式，暂不支持直接导入，请另存为 .docx 后重试',
    );
  }
  if (format !== 'docx') {
    throw new DocxParseError('invalid-zip', '文件不是有效的 .docx（OOXML ZIP）格式');
  }

  const archive = openZipArchive(bytes, options.limits);

  if (archive.has('EncryptedPackage') || archive.has('EncryptionInfo')) {
    throw new DocxParseError('encrypted-docx', '不支持导入受密码加密保护的 Word 文档');
  }

  const documentXml = await archive.readText('word/document.xml');
  if (!documentXml) {
    throw new DocxParseError('missing-document-xml', '无效的 DOCX 文件：缺少 word/document.xml');
  }

  const [themeXml, stylesXml, numberingXml, relsXml, coreXml, footnotesXml] = await Promise.all([
    archive.readText('word/theme/theme1.xml'),
    archive.readText('word/styles.xml'),
    archive.readText('word/numbering.xml'),
    archive.readText('word/_rels/document.xml.rels'),
    archive.readText('docProps/core.xml'),
    options.includeFootnotes === false ? Promise.resolve(null) : archive.readText('word/footnotes.xml'),
  ]);

  const theme = themeXml ? parseThemeXml(themeXml) : createDefaultTheme();
  const styles = stylesXml ? parseStylesXml(stylesXml, theme) : createEmptyStyles();
  const numbering = numberingXml ? parseNumberingXml(numberingXml) : createEmptyNumbering();
  const rels = relsXml ? parseRelationshipsXml(relsXml, 'word') : new Map();
  const footnotes = parseFootnotesMap(footnotesXml);

  const docRoot = parseXml(documentXml);
  const bodyEl = xmlChild(docRoot, 'body');
  if (!bodyEl) {
    throw new DocxParseError('malformed-xml', '无效的 DOCX 文件：word/document.xml 缺少 w:body');
  }

  const warnings: DocxImportWarning[] = [];
  const mediaResolver = new DocxMediaResolver(archive, options, warnings);
  const converter = new DocxDocumentConverter(
    theme,
    styles,
    numbering,
    rels,
    mediaResolver,
    warnings,
    footnotes,
    options.includeFootnotes !== false,
  );

  const [{snapshot, firstHeadingText, stats}, pageSetup] = await Promise.all([
    converter.convertBody(bodyEl, options.rootId),
    parseDocxPageSetup(bodyEl, rels, archive),
  ]);
  const title = extractCoreTitle(coreXml) || firstHeadingText;

  return {
    snapshot,
    title,
    ...(pageSetup ? {pageSetup} : {}),
    warnings,
    stats,
  };
}

/**
 * Convenience wrapper for `File` / `Blob` inputs.
 */
export async function parseDocxBlob(
  blob: Blob,
  options: DocxParseOptions = {},
): Promise<DocxParseResult> {
  const buffer = await blob.arrayBuffer();
  return parseDocx(buffer, options);
}
