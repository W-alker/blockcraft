import {
  BlockNodeType,
  INLINE_TYPOGRAPHY_ATTRS,
  type BlockSnapshot,
  type DeltaInsert,
  type IBlockProps,
  type IInlineNodeAttrs,
} from '@ccc/blockcraft/framework/model';
import {
  createBulletBlockSnapshot,
  createCodeBlockSnapshot,
  createDividerBlockSnapshot,
  createImageBlockSnapshot,
  createInlineImageDelta,
  createOrderedBlockSnapshot,
  createParagraphBlockSnapshot,
  createRootBlockSnapshot,
  createTodoBlockSnapshot,
  generateId,
  type InlineImageWrapOptions,
} from '@ccc/blockcraft/framework/block-std/primitives';
import {
  normalizeFontSizePixels,
  paragraphPointsToPixels,
} from '@ccc/blockcraft/framework/block-std/typography';
import {
  computeImageBlockDimensions,
  DocxMediaResolver,
  emuToPx,
  type ResolvedImageInfo,
} from './media-resolver';
import {
  convertWordShapeDrawing,
  createFloatingImageBlock,
  createPlacementLayoutSnapshot,
  type AnchorGeometryContext,
} from './drawing-converter';
import {convertOmmlToLatex} from './omml-to-latex';
import {sanitizeHyperlinkUrl, type DocxRelationship} from './rels-parser';
import {
  DocxListCounter,
  mergeParagraphProps,
  mergeRunProps,
  parseParagraphProperties,
  parseRunProperties,
  type DocxNumbering,
  type DocxStyles,
  type ParagraphStyleProps,
  type RunStyleProps,
} from './styles-and-numbering';
import type {DocxTheme} from './theme-and-color';
import {convertWordTable} from './table-converter';
import type {DocxImportStats, DocxImportWarning} from './types';
import {
  unwrapAlternateContentChildren,
  xmlAttr,
  xmlChild,
  xmlChildren,
  xmlFindFirst,
  xmlTextContent,
  type XmlElement,
} from './xml-parser';

const INLINE_IMAGE_MAX_WIDTH_PX = 64;
const INLINE_IMAGE_MAX_HEIGHT_PX = 48;

interface MutableStats {
  paragraphs: number;
  headings: number;
  listItems: number;
  tables: number;
  images: number;
  formulas: number;
  pageBreaks: number;
  textBoxes: number;
  shapes: number;
  wordArts: number;
  floatingObjects: number;
}

type SegmentItem =
  | {readonly kind: 'delta'; readonly op: DeltaInsert}
  | {readonly kind: 'block-image'; readonly image: ResolvedImageInfo; readonly wrap?: InlineImageWrapOptions}
  | {readonly kind: 'block-formula'; readonly latex: string}
  | {readonly kind: 'page-break'}
  | {readonly kind: 'extra-blocks'; readonly blocks: BlockSnapshot[]}
  | {readonly kind: 'floating-only'};

interface ParagraphBuildContext {
  readonly inCell: boolean;
  readonly inTextBox?: boolean;
  readonly allowPageBreak: boolean;
  readonly inheritedRunOverride?: RunStyleProps;
}

function createPageDividerBlockSnapshot(): BlockSnapshot {
  return {
    id: generateId(),
    flavour: 'page-divider',
    nodeType: BlockNodeType.void,
    props: {},
    meta: {},
    children: [],
  };
}

function createFormulaBlockSnapshot(latex: string): BlockSnapshot {
  return {
    id: generateId(),
    flavour: 'formula',
    nodeType: BlockNodeType.void,
    props: {latex},
    meta: {},
    children: [],
  };
}

function createBlockquoteBlockSnapshot(
  deltas: DeltaInsert[],
  props: Record<string, unknown>,
): BlockSnapshot {
  const para = createParagraphBlockSnapshot(deltas, props);
  return {
    ...para,
    flavour: 'blockquote',
  };
}

function createImageSnapshotFromResolved(info: ResolvedImageInfo): BlockSnapshot {
  const {wr, ar} = computeImageBlockDimensions(info.widthPx, info.heightPx);
  return createImageBlockSnapshot({src: info.src, wr, ar}, undefined, undefined, info.alt);
}

function areAttrsEqual(a: IInlineNodeAttrs | undefined, b: IInlineNodeAttrs | undefined): boolean {
  if (!a && !b) return true;
  if (!a || !b) return false;
  const keysA = Object.keys(a);
  const keysB = Object.keys(b);
  if (keysA.length !== keysB.length) return false;
  for (const key of keysA) {
    if ((a as Record<string, unknown>)[key] !== (b as Record<string, unknown>)[key]) {
      return false;
    }
  }
  return true;
}

function mergeDeltaOps(ops: DeltaInsert[]): DeltaInsert[] {
  const merged: DeltaInsert[] = [];
  for (const op of ops) {
    if (typeof op.insert === 'string' && op.insert.length === 0) continue;
    const prev = merged[merged.length - 1];
    if (
      prev &&
      typeof prev.insert === 'string' &&
      typeof op.insert === 'string' &&
      areAttrsEqual(prev.attributes, op.attributes)
    ) {
      prev.insert += op.insert;
    } else {
      merged.push(op.attributes ? {insert: op.insert, attributes: op.attributes} : {insert: op.insert});
    }
  }
  return merged;
}

function hasVisibleDeltaContent(ops: readonly DeltaInsert[]): boolean {
  for (const op of ops) {
    if (typeof op.insert === 'string') {
      if (op.insert.trim().length > 0) return true;
    } else if (op.insert && typeof op.insert === 'object') {
      return true;
    }
  }
  return false;
}

function parseHyperlinkInstruction(instr: string): string | undefined {
  const match = /\bHYPERLINK\s+"([^"]+)"/i.exec(instr) ?? /\bHYPERLINK\s+(\S+)/i.exec(instr);
  return sanitizeHyperlinkUrl(match?.[1]);
}

function isDefaultBlackColor(color: string | undefined): boolean {
  if (!color) return false;
  const upper = color.toUpperCase();
  return upper === '#000000' || upper === '#000';
}

export class DocxDocumentConverter {
  private readonly listCounter = new DocxListCounter();
  private readonly stats: MutableStats = {
    paragraphs: 0,
    headings: 0,
    listItems: 0,
    tables: 0,
    images: 0,
    formulas: 0,
    pageBreaks: 0,
    textBoxes: 0,
    shapes: 0,
    wordArts: 0,
    floatingObjects: 0,
  };
  private readonly floatingBlocks: BlockSnapshot[] = [];
  private readonly referencedFootnotes: string[] = [];
  private readonly seenFootnotes = new Set<string>();
  private firstHeadingText?: string;
  private demoteNonTitleHeadings = false;
  private pageContentWidthTwips = 9026;
  private marginLeftPx = 72;
  private marginTopPx = 72;
  private estimatedFlowYPx = 0;

  constructor(
    private readonly theme: DocxTheme,
    private readonly styles: DocxStyles,
    private readonly numbering: DocxNumbering,
    private readonly rels: ReadonlyMap<string, DocxRelationship>,
    private readonly mediaResolver: DocxMediaResolver,
    private readonly warnings: DocxImportWarning[],
    private readonly footnotes: ReadonlyMap<string, XmlElement>,
    private readonly includeFootnotes: boolean,
  ) {}

  async convertBody(bodyEl: XmlElement, rootId?: string): Promise<{
    snapshot: BlockSnapshot;
    firstHeadingText?: string;
    stats: DocxImportStats;
  }> {
    this.inspectBodyLayoutHints(bodyEl);

    const blocks = await this.convertBlockContainer(bodyEl, {
      inCell: false,
      allowPageBreak: true,
    });

    if (this.includeFootnotes && this.referencedFootnotes.length > 0) {
      const footnoteBlocks: BlockSnapshot[] = [];
      for (let i = 0; i < this.referencedFootnotes.length; i++) {
        const fnId = this.referencedFootnotes[i]!;
        const fnEl = this.footnotes.get(fnId);
        if (!fnEl) continue;
        const inner = await this.convertBlockContainer(fnEl, {
          inCell: false,
          allowPageBreak: false,
        });
        if (inner.length > 0) {
          const first = inner[0]!;
          if (first.nodeType === BlockNodeType.editable && Array.isArray(first.children)) {
            first.children = [
              {insert: `[${i + 1}] `, attributes: {'a:bold': true}},
              ...(first.children as DeltaInsert[]),
            ];
          }
          footnoteBlocks.push(...inner);
        }
      }
      if (footnoteBlocks.length > 0) {
        blocks.push(createDividerBlockSnapshot(), ...footnoteBlocks);
        this.warnings.push({
          code: 'footnote-appended',
          message: `已将 ${this.referencedFootnotes.length} 条脚注追加至文档末尾`,
        });
      }
    }

    // Merge consecutive code blocks produced by adjacent code-styled paragraphs
    const consolidated = this.mergeAdjacentCodeBlocks(blocks);

    // Strip redundant trailing empty paragraphs often left at the end of Word documents
    while (
      consolidated.length > 1 &&
      this.isEmptyPlainParagraph(consolidated[consolidated.length - 1]!)
    ) {
      consolidated.pop();
    }

    // Ensure root always contains at least one paragraph so BlockCraft never gets an empty root
    if (consolidated.length === 0) {
      consolidated.push(createParagraphBlockSnapshot());
    }

    // Attach all floating positioned objects inside the single document placement-layout plane
    if (this.floatingBlocks.length > 0) {
      consolidated.push(createPlacementLayoutSnapshot(this.floatingBlocks));
    }

    const root = createRootBlockSnapshot(rootId ?? generateId(), consolidated);
    return {
      snapshot: root,
      firstHeadingText: this.firstHeadingText,
      stats: {...this.stats},
    };
  }

  private inspectBodyLayoutHints(bodyEl: XmlElement): void {
    // 1. Read printable page width from trailing <w:sectPr>
    const sectPr = xmlChild(bodyEl, 'sectPr');
    if (sectPr) {
      const pgSzW = Number(xmlAttr(xmlChild(sectPr, 'pgSz'), 'w'));
      const pgMar = xmlChild(sectPr, 'pgMar');
      const left = Number(xmlAttr(pgMar, 'left') ?? 1440);
      const right = Number(xmlAttr(pgMar, 'right') ?? 1440);
      const top = Number(xmlAttr(pgMar, 'top') ?? 1440);
      if (Number.isFinite(left) && left >= 0) this.marginLeftPx = Math.round(left / 15);
      if (Number.isFinite(top) && top >= 0) this.marginTopPx = Math.round(top / 15);
      if (Number.isFinite(pgSzW) && pgSzW > 2000) {
        const printable = pgSzW - (Number.isFinite(left) ? left : 1440) - (Number.isFinite(right) ? right : 1440);
        if (printable >= 3000) {
          this.pageContentWidthTwips = printable;
        }
      }
    }

    // 2. If document uses BOTH `Title` and `Heading 1`, demote non-Title headings by 1
    //    so visual hierarchy matches Word (Title=H1 > Heading1=H2 > Heading2=H3...).
    let hasTitle = false;
    let hasNonTitleH1 = false;
    for (const child of unwrapAlternateContentChildren(bodyEl)) {
      if (child.localName !== 'p') continue;
      const pStyle = this.resolveEffectiveParagraphStyle(child);
      if (pStyle.isTitle) hasTitle = true;
      else if (pStyle.heading === 1) hasNonTitleH1 = true;
      if (hasTitle && hasNonTitleH1) break;
    }
    this.demoteNonTitleHeadings = hasTitle && hasNonTitleH1;
  }

  private isEmptyPlainParagraph(block: BlockSnapshot): boolean {
    if (block.flavour !== 'paragraph' || block.props['heading']) return false;
    return !Array.isArray(block.children) || !hasVisibleDeltaContent(block.children as DeltaInsert[]);
  }

  private mergeAdjacentCodeBlocks(blocks: BlockSnapshot[]): BlockSnapshot[] {
    const out: BlockSnapshot[] = [];
    for (const block of blocks) {
      const prev = out[out.length - 1];
      if (
        prev &&
        prev.flavour === 'code' &&
        block.flavour === 'code' &&
        prev.props['lang'] === block.props['lang']
      ) {
        const prevText = (prev.children as DeltaInsert[]).map(d => (typeof d.insert === 'string' ? d.insert : '')).join('');
        const currText = (block.children as DeltaInsert[]).map(d => (typeof d.insert === 'string' ? d.insert : '')).join('');
        prev.children = [{insert: `${prevText}\n${currText}`}];
      } else {
        out.push(block);
      }
    }
    return out;
  }

  private async convertBlockContainer(
    container: XmlElement,
    ctx: ParagraphBuildContext,
  ): Promise<BlockSnapshot[]> {
    const blocks: BlockSnapshot[] = [];
    for (const child of unwrapAlternateContentChildren(container)) {
      switch (child.localName) {
        case 'p': {
          const converted = await this.convertParagraph(child, ctx);
          blocks.push(...converted);
          if (!ctx.inCell) {
            this.advanceEstimatedFlowY(converted);
          }
          break;
        }
        case 'tbl': {
          const tableSnap = await convertWordTable(child, {
            theme: this.theme,
            styles: this.styles,
            warnings: this.warnings,
            pageContentWidthTwips: this.pageContentWidthTwips,
            convertParagraphInCell: (pEl, inheritedRunOverride) =>
              this.convertParagraph(pEl, {
                inCell: true,
                allowPageBreak: false,
                inheritedRunOverride,
              }),
          });
          if (tableSnap) {
            this.stats.tables++;
            blocks.push(tableSnap);
            if (!ctx.inCell) {
              const rowCount = Array.isArray(tableSnap.children) ? tableSnap.children.length : 1;
              this.estimatedFlowYPx += rowCount * 40 + 20;
            }
          }
          break;
        }
        case 'sdt': {
          const sdtContent = xmlChild(child, 'sdtContent');
          if (sdtContent) {
            blocks.push(...(await this.convertBlockContainer(sdtContent, ctx)));
          }
          break;
        }
        case 'oMathPara': {
          const latex = convertOmmlToLatex(child);
          if (latex) {
            this.stats.formulas++;
            blocks.push(createFormulaBlockSnapshot(latex));
          }
          break;
        }
        default:
          break;
      }
    }
    return blocks;
  }

  private resolveEffectiveParagraphStyle(pEl: XmlElement): ParagraphStyleProps {
    const pPrEl = xmlChild(pEl, 'pPr');
    const defaultFontSizePt = this.styles.defaultRun.fontSizePt ?? 10.5;
    const directPPr = parseParagraphProperties(pPrEl, this.theme, defaultFontSizePt);
    const namedStyle = directPPr.styleId ? this.styles.paragraphStyles.get(directPPr.styleId) : undefined;
    return mergeParagraphProps(this.styles.defaultParagraph, namedStyle, directPPr);
  }

  private buildInlineAttributes(
    effectiveRun: RunStyleProps,
    options: {
      isHeading: boolean;
      linkUrl?: string;
      explicitColor: boolean;
      inTextBox?: boolean;
    },
  ): IInlineNodeAttrs | undefined {
    const attrs: IInlineNodeAttrs = {};
    if (effectiveRun.bold) attrs['a:bold'] = true;
    if (effectiveRun.italic) attrs['a:italic'] = true;
    if (effectiveRun.underline && !options.linkUrl) attrs['a:underline'] = true;
    if (effectiveRun.strike) attrs['a:strike'] = true;
    if (effectiveRun.isCode) attrs['a:code'] = true;
    if (options.linkUrl) attrs['a:link'] = options.linkUrl;

    // Avoid stamping inherited default pure black onto every run so dark theme stays readable
    if (effectiveRun.color && (!isDefaultBlackColor(effectiveRun.color) || options.explicitColor)) {
      attrs['s:color'] = effectiveRun.color;
    }
    if (effectiveRun.background) {
      attrs['s:background'] = effectiveRun.background;
    }
    if (effectiveRun.fontFamily) {
      attrs[INLINE_TYPOGRAPHY_ATTRS.fontFamily] = effectiveRun.fontFamily;
    }

    const defaultPt = this.styles.defaultRun.fontSizePt ?? 10.5;
    if (
      !options.isHeading &&
      effectiveRun.fontSizePt !== undefined &&
      (options.inTextBox || Math.abs(effectiveRun.fontSizePt - defaultPt) >= 0.5)
    ) {
      const px = normalizeFontSizePixels(paragraphPointsToPixels(effectiveRun.fontSizePt));
      if (px !== null) {
        attrs[INLINE_TYPOGRAPHY_ATTRS.fontSize] = px;
      }
    }

    if (effectiveRun.vertAlign === 'super') {
      attrs['s:verticalAlign'] = 'super';
      attrs[INLINE_TYPOGRAPHY_ATTRS.fontScale] = 0.75;
    } else if (effectiveRun.vertAlign === 'sub') {
      attrs['s:verticalAlign'] = 'sub';
      attrs[INLINE_TYPOGRAPHY_ATTRS.fontScale] = 0.75;
    }

    return Object.keys(attrs).length > 0 ? attrs : undefined;
  }

  private getAnchorGeometry(): AnchorGeometryContext {
    return {
      pageContentWidthPx: Math.max(360, Math.round(this.pageContentWidthTwips / 15)),
      marginLeftPx: this.marginLeftPx,
      marginTopPx: this.marginTopPx,
      estimatedFlowYPx: this.estimatedFlowYPx,
    };
  }

  private advanceEstimatedFlowY(blocks: readonly BlockSnapshot[]): void {
    for (const blk of blocks) {
      const psb = typeof blk.props['psb'] === 'number' ? paragraphPointsToPixels(blk.props['psb']) : 0;
      const psa = typeof blk.props['psa'] === 'number' ? paragraphPointsToPixels(blk.props['psa']) : 0;
      this.estimatedFlowYPx += psb;
      if (blk.flavour === 'paragraph') {
        const heading = blk.props['heading'];
        this.estimatedFlowYPx += heading === 1 ? 48 : heading ? 38 : 28;
      } else if (blk.flavour === 'bullet' || blk.flavour === 'ordered' || blk.flavour === 'todo') {
        this.estimatedFlowYPx += 26;
      } else if (blk.flavour === 'blockquote') {
        this.estimatedFlowYPx += 44;
      } else if (blk.flavour === 'image') {
        const h = typeof blk.props['height'] === 'number' ? blk.props['height'] : 200;
        this.estimatedFlowYPx += h + 20;
      } else if (blk.flavour === 'text-box' || blk.flavour === 'shape' || blk.flavour === 'word-art') {
        const h = typeof blk.props['height'] === 'number' ? blk.props['height'] : 100;
        this.estimatedFlowYPx += h + 16;
      } else if (blk.flavour === 'formula') {
        this.estimatedFlowYPx += 56;
      } else if (blk.flavour === 'page-divider') {
        this.estimatedFlowYPx += 40;
      }
      this.estimatedFlowYPx += psa;
    }
  }

  private async extractDrawingItems(
    drawingEl: XmlElement,
    ctx: ParagraphBuildContext,
  ): Promise<SegmentItem[]> {
    const items: SegmentItem[] = [];

    // 1. DrawingML shapes, text-boxes, and WordArt (<wps:wsp>)
    const wspEl = this.findFirstUnwrapped(drawingEl, 'wsp');
    if (wspEl) {
      if (!ctx.inCell) {
        const converted = await convertWordShapeDrawing({
          drawingEl,
          wspEl,
          theme: this.theme,
          geo: this.getAnchorGeometry(),
          convertRichContainer: container =>
            this.convertBlockContainer(container, {inCell: true, inTextBox: true, allowPageBreak: false}),
        });
        if (converted) {
          if (converted.kind === 'text-box') this.stats.textBoxes++;
          else if (converted.kind === 'shape') this.stats.shapes++;
          else if (converted.kind === 'word-art') this.stats.wordArts++;

          if (converted.floating) {
            this.stats.floatingObjects++;
            this.floatingBlocks.push(converted.snapshot);
            items.push({kind: 'floating-only'});
          } else {
            items.push({kind: 'extra-blocks', blocks: [converted.snapshot]});
          }
          return items;
        }
      }

      // Inside a table cell, safely flatten textbox text rather than inserting illegal nested blocks
      const txbxContents = this.findTextboxContents(drawingEl);
      if (txbxContents.length > 0) {
        const boxBlocks: BlockSnapshot[] = [];
        for (const txbx of txbxContents) {
          boxBlocks.push(...(await this.convertBlockContainer(txbx, {...ctx, allowPageBreak: false})));
        }
        if (boxBlocks.length > 0) {
          this.warnings.push({
            code: 'textbox-flattened',
            message: '检测到表格内的 Word 文本框，已将其内容展平为段落',
          });
          items.push({kind: 'extra-blocks', blocks: boxBlocks});
        }
        return items;
      }
    }

    // 2. Fallback textbox check for non-wsp containers
    const txbxContents = this.findTextboxContents(drawingEl);
    if (txbxContents.length > 0) {
      const boxBlocks: BlockSnapshot[] = [];
      for (const txbx of txbxContents) {
        boxBlocks.push(...(await this.convertBlockContainer(txbx, {...ctx, allowPageBreak: false})));
      }
      if (boxBlocks.length > 0) {
        this.warnings.push({
          code: 'textbox-flattened',
          message: '检测到 Word 文本框，已将其内容转换为正文段落',
        });
        items.push({kind: 'extra-blocks', blocks: boxBlocks});
      }
      return items;
    }

    // 3. Extract picture blip (<a:blip r:embed="rId..."/>) from unwrapped alternate content
    const blip = this.findFirstUnwrapped(drawingEl, 'blip');
    const relId = xmlAttr(blip, 'embed') ?? xmlAttr(blip, 'link');
    if (!relId) return items;

    const rel = this.rels.get(relId);
    if (!rel) return items;

    const anchor = xmlChild(drawingEl, 'anchor');
    const extent = this.findFirstUnwrapped(drawingEl, 'extent');
    const cx = Number(xmlAttr(extent, 'cx'));
    const cy = Number(xmlAttr(extent, 'cy'));
    const widthPx = emuToPx(cx);
    const heightPx = emuToPx(cy);

    const isFreeFloatingAnchor = !ctx.inCell && Boolean(anchor && xmlChild(anchor, 'wrapNone'));
    const wrap = isFreeFloatingAnchor ? undefined : this.extractAnchorWrapOptions(anchor, widthPx);

    const docPr = this.findFirstUnwrapped(drawingEl, 'docPr');
    const descr = xmlAttr(docPr, 'descr')?.trim();
    const alt = descr && descr.length <= 200 ? descr : undefined;

    const willBeInlineImage =
      Boolean(wrap) ||
      (!isFreeFloatingAnchor &&
        widthPx !== undefined &&
        heightPx !== undefined &&
        widthPx <= INLINE_IMAGE_MAX_WIDTH_PX &&
        heightPx <= INLINE_IMAGE_MAX_HEIGHT_PX);
    const usage: 'block' | 'inline' = willBeInlineImage ? 'inline' : 'block';

    const resolved = rel.targetMode === 'External'
      ? await this.mediaResolver.resolveExternalMedia({
          relId,
          target: rel.target,
          widthPx,
          heightPx,
          alt,
          usage,
        })
      : await this.mediaResolver.resolveMedia({
          relId,
          entryPath: rel.target,
          widthPx,
          heightPx,
          alt,
          usage,
        });

    if (!resolved) return items;

    if (isFreeFloatingAnchor) {
      const floatingImg = createFloatingImageBlock({
        image: resolved,
        drawingEl,
        geo: this.getAnchorGeometry(),
      });
      this.stats.images++;
      if (floatingImg.floating) {
        this.stats.floatingObjects++;
        this.floatingBlocks.push(floatingImg.snapshot);
        items.push({kind: 'floating-only'});
      } else {
        items.push({kind: 'extra-blocks', blocks: [floatingImg.snapshot]});
      }
      return items;
    }

    items.push({kind: 'block-image', image: resolved, wrap});
    return items;
  }

  private findFirstUnwrapped(root: XmlElement, localName: string): XmlElement | undefined {
    for (const child of unwrapAlternateContentChildren(root)) {
      if (child.localName === localName) return child;
      const found = this.findFirstUnwrapped(child, localName);
      if (found) return found;
    }
    return undefined;
  }

  private extractAnchorWrapOptions(
    anchor: XmlElement | undefined,
    widthPx: number | undefined,
  ): InlineImageWrapOptions | undefined {
    if (!anchor) return undefined;
    // Only convert explicit square / tight / through text wrapping into BlockCraft inline float
    const hasSideWrap = Boolean(
      xmlChild(anchor, 'wrapSquare') ||
      xmlChild(anchor, 'wrapTight') ||
      xmlChild(anchor, 'wrapThrough'),
    );
    if (!hasSideWrap) return undefined;
    // Very wide anchored images read better as block images than narrow wrapped columns
    if (widthPx && widthPx > 460) return undefined;

    const posH = xmlChild(anchor, 'positionH');
    const alignVal = xmlTextContent(xmlChild(posH, 'align')).trim().toLowerCase();
    const posOffsetEmu = Number(xmlTextContent(xmlChild(posH, 'posOffset')).trim());
    const offsetPx = emuToPx(posOffsetEmu);

    // BlockCraft `side`: 'right' means text on right (image floats left),
    // 'left' means text on left (image floats right).
    if (alignVal === 'right') {
      return {wrap: true, side: 'left', gap: 12};
    }
    if (alignVal === 'left') {
      return {wrap: true, side: 'right', gap: 12};
    }
    if (offsetPx !== undefined && offsetPx > 260) {
      return {wrap: true, side: 'left', gap: 12};
    }
    return {wrap: true, side: 'right', gap: 12};
  }

  private async extractLegacyPictItems(
    pictEl: XmlElement,
    ctx: ParagraphBuildContext,
  ): Promise<SegmentItem[]> {
    const items: SegmentItem[] = [];
    const txbxContents = this.findTextboxContents(pictEl);
    if (txbxContents.length > 0) {
      const boxBlocks: BlockSnapshot[] = [];
      for (const txbx of txbxContents) {
        boxBlocks.push(...(await this.convertBlockContainer(txbx, {...ctx, allowPageBreak: false})));
      }
      if (boxBlocks.length > 0) {
        this.warnings.push({
          code: 'textbox-flattened',
          message: '检测到旧版 Word 文本框，已将其内容转换为正文段落',
        });
        items.push({kind: 'extra-blocks', blocks: boxBlocks});
      }
      return items;
    }

    const imgData = xmlFindFirst(pictEl, 'imagedata');
    const relId = xmlAttr(imgData, 'id') ?? xmlAttr(imgData, 'relid');
    if (!relId) return items;
    const rel = this.rels.get(relId);
    if (!rel) return items;

    const resolved = rel.targetMode === 'External'
      ? await this.mediaResolver.resolveExternalMedia({
          relId,
          target: rel.target,
          usage: 'block',
        })
      : await this.mediaResolver.resolveMedia({
          relId,
          entryPath: rel.target,
        });
    if (resolved) {
      items.push({kind: 'block-image', image: resolved});
    }
    return items;
  }

  private findTextboxContents(root: XmlElement): XmlElement[] {
    const out: XmlElement[] = [];
    const walk = (node: XmlElement) => {
      for (const child of unwrapAlternateContentChildren(node)) {
        if (child.localName === 'txbxContent') {
          out.push(child);
        } else {
          walk(child);
        }
      }
    };
    walk(root);
    return out;
  }

  private async collectRunItems(
    rEl: XmlElement,
    paraStyle: ParagraphStyleProps,
    ctx: ParagraphBuildContext,
    activeLinkUrl: string | undefined,
    items: SegmentItem[],
  ): Promise<void> {
    const rPrEl = xmlChild(rEl, 'rPr');
    const rStyleId = xmlAttr(xmlChild(rPrEl, 'rStyle'), 'val');
    const charStyle = rStyleId ? this.styles.characterStyles.get(rStyleId) : undefined;
    const directRun = parseRunProperties(rPrEl, this.theme);

    const effectiveRun = mergeRunProps(
      this.styles.defaultRun,
      paraStyle.rPr,
      ctx.inheritedRunOverride,
      charStyle,
      directRun,
    );
    const explicitColor = Boolean(directRun.color || charStyle?.color || ctx.inheritedRunOverride?.color);
    const attrs = this.buildInlineAttributes(effectiveRun, {
      isHeading: Boolean(paraStyle.heading),
      linkUrl: activeLinkUrl,
      explicitColor,
      inTextBox: ctx.inTextBox,
    });

    for (const child of unwrapAlternateContentChildren(rEl)) {
      switch (child.localName) {
        case 't': {
          const text = xmlTextContent(child);
          if (text) {
            items.push({kind: 'delta', op: attrs ? {insert: text, attributes: attrs} : {insert: text}});
          }
          break;
        }
        case 'tab':
          items.push({kind: 'delta', op: attrs ? {insert: '\t', attributes: attrs} : {insert: '\t'}});
          break;
        case 'cr':
          items.push({kind: 'delta', op: {insert: '\n'}});
          break;
        case 'br': {
          const brType = xmlAttr(child, 'type')?.toLowerCase();
          if (brType === 'page' && ctx.allowPageBreak) {
            items.push({kind: 'page-break'});
          } else {
            items.push({kind: 'delta', op: {insert: '\n'}});
          }
          break;
        }
        case 'drawing': {
          const drawingItems = await this.extractDrawingItems(child, ctx);
          items.push(...drawingItems);
          break;
        }
        case 'pict': {
          const pictItems = await this.extractLegacyPictItems(child, ctx);
          items.push(...pictItems);
          break;
        }
        case 'footnoteReference': {
          const fnId = xmlAttr(child, 'id');
          if (fnId && this.footnotes.has(fnId)) {
            if (!this.seenFootnotes.has(fnId)) {
              this.seenFootnotes.add(fnId);
              this.referencedFootnotes.push(fnId);
            }
            const displayIdx = this.referencedFootnotes.indexOf(fnId) + 1;
            items.push({
              kind: 'delta',
              op: {
                insert: `[${displayIdx}]`,
                attributes: {
                  's:verticalAlign': 'super',
                  [INLINE_TYPOGRAPHY_ATTRS.fontScale]: 0.75,
                },
              },
            });
          }
          break;
        }
        default:
          break;
      }
    }
  }

  private async collectParagraphItems(
    container: XmlElement,
    paraStyle: ParagraphStyleProps,
    ctx: ParagraphBuildContext,
    inheritedLinkUrl: string | undefined,
    items: SegmentItem[],
  ): Promise<void> {
    // Track complex Word fields (<w:fldChar begin> ... <w:instrText> ... <w:fldChar separate> ... result ... <w:fldChar end>)
    let fieldState: 'none' | 'instr' | 'result' = 'none';
    let fieldInstr = '';
    let fieldLinkUrl: string | undefined;

    for (const child of unwrapAlternateContentChildren(container)) {
      switch (child.localName) {
        case 'r': {
          const fldChar = xmlChild(child, 'fldChar');
          if (fldChar) {
            const ftype = xmlAttr(fldChar, 'fldCharType')?.toLowerCase();
            if (ftype === 'begin') {
              fieldState = 'instr';
              fieldInstr = '';
              fieldLinkUrl = undefined;
            } else if (ftype === 'separate') {
              fieldState = 'result';
              fieldLinkUrl = parseHyperlinkInstruction(fieldInstr);
            } else if (ftype === 'end') {
              fieldState = 'none';
              fieldInstr = '';
              fieldLinkUrl = undefined;
            }
            break;
          }
          if (fieldState === 'instr') {
            const instrTexts = xmlChildren(child, 'instrText');
            for (const it of instrTexts) {
              fieldInstr += xmlTextContent(it);
            }
            break;
          }
          await this.collectRunItems(child, paraStyle, ctx, inheritedLinkUrl ?? fieldLinkUrl, items);
          break;
        }

        case 'hyperlink': {
          const rId = xmlAttr(child, 'id');
          const anchor = xmlAttr(child, 'anchor');
          let url: string | undefined;
          if (rId) {
            const rel = this.rels.get(rId);
            if (rel) url = sanitizeHyperlinkUrl(rel.target);
          } else if (anchor) {
            url = `#${anchor}`;
          }
          await this.collectParagraphItems(child, paraStyle, ctx, url ?? inheritedLinkUrl, items);
          break;
        }

        case 'fldSimple': {
          const instr = xmlAttr(child, 'instr') ?? '';
          const url = parseHyperlinkInstruction(instr);
          await this.collectParagraphItems(child, paraStyle, ctx, url ?? inheritedLinkUrl, items);
          break;
        }

        case 'ins':
        case 'moveTo':
        case 'smartTag':
          await this.collectParagraphItems(child, paraStyle, ctx, inheritedLinkUrl, items);
          break;

        case 'sdt': {
          const sdtContent = xmlChild(child, 'sdtContent');
          if (sdtContent) {
            await this.collectParagraphItems(sdtContent, paraStyle, ctx, inheritedLinkUrl, items);
          }
          break;
        }

        // Ignore deleted / moved-from revision runs and comments
        case 'del':
        case 'moveFrom':
        case 'commentRangeStart':
        case 'commentRangeEnd':
        case 'bookmarkStart':
        case 'bookmarkEnd':
        case 'proofErr':
        case 'pPr':
          break;

        case 'oMathPara': {
          const latex = convertOmmlToLatex(child);
          if (latex) {
            items.push({kind: 'block-formula', latex});
          }
          break;
        }

        case 'oMath': {
          const latex = convertOmmlToLatex(child);
          if (latex) {
            items.push({kind: 'delta', op: {insert: {latex}}});
          }
          break;
        }

        default:
          break;
      }
    }
  }

  private buildEditableProps(
    paraStyle: ParagraphStyleProps,
    extra: Record<string, unknown> = {},
    inTextBox = false,
  ): Record<string, unknown> {
    const props: Record<string, unknown> = {...extra};
    if (paraStyle.textAlign && paraStyle.textAlign !== 'left') {
      props['textAlign'] = paraStyle.textAlign;
    }
    if (paraStyle.lineHeightFixedPt !== undefined) {
      props['lhf'] = paraStyle.lineHeightFixedPt;
    } else if (paraStyle.lineHeight !== undefined && Math.abs(paraStyle.lineHeight - 1) >= 0.05) {
      props['lh'] = paraStyle.lineHeight;
    } else if (inTextBox) {
      // Fixed-size Word text boxes assume compact line spacing (~1.35) rather than body 1.65
      props['lh'] = 1.35;
    }
    if (paraStyle.spaceBeforePt !== undefined) props['psb'] = paraStyle.spaceBeforePt;
    if (paraStyle.spaceAfterPt !== undefined) {
      props['psa'] = paraStyle.spaceAfterPt;
    } else if (inTextBox) {
      props['psa'] = 2;
    }
    if (!paraStyle.numId) {
      if (paraStyle.hangingIndentChars !== undefined && paraStyle.hangingIndentChars > 0) {
        props['hi'] = paraStyle.hangingIndentChars;
      } else if (paraStyle.firstLineIndentChars !== undefined && paraStyle.firstLineIndentChars > 0) {
        props['fli'] = paraStyle.firstLineIndentChars;
      }
    }
    if (paraStyle.backColor) props['backColor'] = paraStyle.backColor;
    if (paraStyle.borderColor && !paraStyle.hasBottomDividerBorder && !paraStyle.hasLeftBorder) {
      props['borderColor'] = paraStyle.borderColor;
    }
    return props;
  }

  private createTextBlockFromDeltas(
    deltas: DeltaInsert[],
    paraStyle: ParagraphStyleProps,
    inCell: boolean,
    inTextBox = false,
  ): BlockSnapshot {
    const cleanDeltas = mergeDeltaOps(deltas);

    // 1. Code paragraph
    if (paraStyle.isCode) {
      const plain = cleanDeltas.map(d => (typeof d.insert === 'string' ? d.insert : '')).join('');
      return createCodeBlockSnapshot(plain);
    }

    // 2. List item (from numbering.xml)
    if (paraStyle.numId && paraStyle.numId !== '0') {
      const ilvl = Math.max(0, Math.min(8, paraStyle.ilvl ?? 0));
      const level = this.numbering.resolveLevel(paraStyle.numId, ilvl);
      if (level && level.kind !== 'none') {
        this.stats.listItems++;
        const props = this.buildEditableProps(paraStyle, {depth: ilvl}, inTextBox);
        if (level.kind === 'ordered') {
          const order = this.listCounter.nextOrder(paraStyle.numId, ilvl, level.start);
          if (level.markerStyle) props['ms'] = level.markerStyle;
          const snap = createOrderedBlockSnapshot(cleanDeltas, props as IBlockProps);
          snap.props['order'] = order;
          return snap;
        }
        return createBulletBlockSnapshot(cleanDeltas, props as IBlockProps);
      }
    }

    // 3. Checkbox-prefixed todo item (☐ / ☑)
    if (cleanDeltas.length > 0 && typeof cleanDeltas[0]!.insert === 'string') {
      const firstText = cleanDeltas[0]!.insert;
      const checkboxMatch = /^([☐☑✓✔])\s*/.exec(firstText);
      if (checkboxMatch) {
        const checked = checkboxMatch[1] !== '☐' ? Date.now() : 0;
        const remainder = firstText.slice(checkboxMatch[0].length);
        const restDeltas: DeltaInsert[] = remainder
          ? [{...cleanDeltas[0]!, insert: remainder}, ...cleanDeltas.slice(1)]
          : cleanDeltas.slice(1);
        const snap = createTodoBlockSnapshot(restDeltas, this.buildEditableProps(paraStyle, {}, inTextBox));
        snap.props['checked'] = checked;
        return snap;
      }
    }

    // 4. Quote block
    if (paraStyle.isQuote || paraStyle.hasLeftBorder) {
      this.stats.paragraphs++;
      return createBlockquoteBlockSnapshot(cleanDeltas, this.buildEditableProps(paraStyle, {}, inTextBox));
    }

    // 5. Heading (1..4) — apply Title + Heading1 hierarchy calibration when both exist
    if (paraStyle.heading) {
      this.stats.headings++;
      const effectiveHeading =
        this.demoteNonTitleHeadings && !paraStyle.isTitle
          ? (Math.min(4, paraStyle.heading + 1) as 1 | 2 | 3 | 4)
          : paraStyle.heading;
      const plain = cleanDeltas.map(d => (typeof d.insert === 'string' ? d.insert : '')).join('').trim();
      if (effectiveHeading === 1 && !this.firstHeadingText && plain) {
        this.firstHeadingText = plain;
      }
      const props = this.buildEditableProps(paraStyle, {heading: effectiveHeading}, inTextBox);
      return createParagraphBlockSnapshot(cleanDeltas, props);
    }

    // 6. Standard paragraph (map explicit non-list left indent into depth 0..6, deducting hanging indent)
    this.stats.paragraphs++;
    const extra: Record<string, unknown> = {};
    const netLeftIndentTwips = Math.max(
      0,
      (paraStyle.leftIndentTwips ?? 0) - (paraStyle.hangingIndentTwips ?? 0),
    );
    if (!inCell && netLeftIndentTwips >= 360) {
      extra['depth'] = Math.min(6, Math.round(netLeftIndentTwips / 480));
    }
    return createParagraphBlockSnapshot(cleanDeltas, this.buildEditableProps(paraStyle, extra, inTextBox));
  }

  private async convertParagraph(
    pEl: XmlElement,
    ctx: ParagraphBuildContext,
  ): Promise<BlockSnapshot[]> {
    const paraStyle = this.resolveEffectiveParagraphStyle(pEl);
    const items: SegmentItem[] = [];
    await this.collectParagraphItems(pEl, paraStyle, ctx, undefined, items);

    const blocks: BlockSnapshot[] = [];

    if (paraStyle.pageBreakBefore && ctx.allowPageBreak) {
      this.stats.pageBreaks++;
      blocks.push(createPageDividerBlockSnapshot());
    }

    // Preserve Word `w:before > 240pt` vertical clearance (often used below floating covers)
    // via a compact leading spacer paragraph, because BlockCraft caps `psb` at 240pt.
    if (!ctx.inCell && paraStyle.overflowSpaceBeforePt && paraStyle.overflowSpaceBeforePt >= 10) {
      const spacerPsb = Math.max(0, Math.min(240, Math.round(paraStyle.overflowSpaceBeforePt - 18)));
      blocks.push(createParagraphBlockSnapshot('', spacerPsb > 0 ? {psb: spacerPsb, psa: 0} : {psa: 0}));
    }

    // Empty paragraph with a bottom border represents a horizontal divider
    const hasNonDeltaBlock = items.some(it => it.kind !== 'delta');
    const allDeltas = items.filter((it): it is Extract<SegmentItem, {kind: 'delta'}> => it.kind === 'delta').map(it => it.op);
    if (!hasNonDeltaBlock && !hasVisibleDeltaContent(allDeltas)) {
      if (paraStyle.hasBottomDividerBorder) {
        blocks.push(createDividerBlockSnapshot());
        return blocks;
      }
      // Preserve intentional blank paragraph if no preceding page break was already the only output
      if (blocks.length === 0) {
        blocks.push(createParagraphBlockSnapshot());
      }
      return blocks;
    }

    // Single inline formula alone in a paragraph -> promote to display formula block
    if (
      !hasNonDeltaBlock &&
      allDeltas.length === 1 &&
      typeof allDeltas[0]!.insert === 'object' &&
      allDeltas[0]!.insert !== null &&
      'latex' in allDeltas[0]!.insert &&
      typeof (allDeltas[0]!.insert as {latex?: unknown}).latex === 'string'
    ) {
      this.stats.formulas++;
      blocks.push(createFormulaBlockSnapshot((allDeltas[0]!.insert as {latex: string}).latex));
      return blocks;
    }

    // Flush mixed items into blocks while keeping small inline icons inline with text
    const hasTextInParagraph = hasVisibleDeltaContent(allDeltas);
    let currentDeltas: DeltaInsert[] = [];

    const flushText = () => {
      if (currentDeltas.length === 0) return;
      if (hasVisibleDeltaContent(currentDeltas)) {
        blocks.push(this.createTextBlockFromDeltas(currentDeltas, paraStyle, ctx.inCell, ctx.inTextBox));
      }
      currentDeltas = [];
    };

    for (const item of items) {
      switch (item.kind) {
        case 'delta':
          currentDeltas.push(item.op);
          break;
        case 'block-image': {
          const isSmallInlineIcon =
            hasTextInParagraph &&
            item.image.widthPx !== undefined &&
            item.image.heightPx !== undefined &&
            item.image.widthPx <= INLINE_IMAGE_MAX_WIDTH_PX &&
            item.image.heightPx <= INLINE_IMAGE_MAX_HEIGHT_PX;
          if (hasTextInParagraph && (isSmallInlineIcon || item.wrap)) {
            const inlineDelta = createInlineImageDelta(
              item.image.src,
              item.image.widthPx,
              item.image.heightPx,
              item.wrap,
            );
            if (inlineDelta) {
              this.stats.images++;
              currentDeltas.push(inlineDelta);
              break;
            }
          }
          flushText();
          this.stats.images++;
          blocks.push(createImageSnapshotFromResolved(item.image));
          break;
        }
        case 'block-formula':
          flushText();
          this.stats.formulas++;
          blocks.push(createFormulaBlockSnapshot(item.latex));
          break;
        case 'page-break':
          flushText();
          if (ctx.allowPageBreak) {
            this.stats.pageBreaks++;
            blocks.push(createPageDividerBlockSnapshot());
          }
          break;
        case 'extra-blocks':
          flushText();
          blocks.push(...item.blocks);
          break;
        case 'floating-only':
          break;
      }
    }

    flushText();
    return blocks;
  }
}

export function extractCoreTitle(coreXml: string | null): string | undefined {
  if (!coreXml) return undefined;
  try {
    const root = parseXmlTitleSafe(coreXml);
    return root;
  } catch {
    return undefined;
  }
}

function parseXmlTitleSafe(xml: string): string | undefined {
  const match = /<dc:title[^>]*>([\s\S]*?)<\/dc:title>/i.exec(xml);
  if (!match?.[1]) return undefined;
  const text = match[1].replace(/<[^>]+>/g, '').trim();
  return text || undefined;
}
