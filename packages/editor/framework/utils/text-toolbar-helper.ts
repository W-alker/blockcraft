import {readInlineTextFill} from '../block-std/inline/text-fill';
import {
  BlockNodeType,
  DeltaInsert,
  EditableBlockComponent,
  IEditableBlockProps,
  IBlockProps,
  IInlineNodeAttrs,
  INLINE_TYPOGRAPHY_ATTRS,
  createInlineTypographyPatch,
  matchTypographyFontFamily,
  normalizeInlineFontScale,
  readInlineFontWeight,
  normalizeInlineFontWeightPatch,
  normalizeFontSizePixels,
  readInlineFontSize,
  normalizeInlineLetterSpacing,
  normalizeParagraphFontScale,
  normalizeParagraphSpacing,
  normalizeParagraphFirstLineIndent,
  normalizeParagraphFixedLineHeight,
  normalizeParagraphHangingIndent,
  supportsParagraphFirstLineIndent,
  normalizeTypographyLineHeight,
  type TypographyFontFamilyId,
} from "../block-std";
import {normalizeParagraphTextDefaults} from '../block-std/typography/paragraph-style';
import {resolvedBlockFontSize, resolvedInlineFontSize} from './typography-font-size';
import {getCommonAttributesFromDeltas, sliceDelta} from "../../global";
import {isSelectionAlive} from "../modules/selection/liveness";
import {getSelectionFormatBlockIds} from './selection-format-blocks';
import {HEADING_SIZE_RESET, headingPropsPatch, withoutHeadingSize} from './heading-format';
import {BlockReadonlyOperation} from '../doc/block-readonly.types';

export interface ITextCommonAttrs {
  attrs: Map<string, any>
  colors: Record<string, string | null>
  props: Partial<IEditableBlockProps>,
  /** `null` means inherited/default; `undefined` means mixed or unsupported. */
  typography?: {
    ff: TypographyFontFamilyId | null | undefined
    fs: number | null | undefined
    ls: number | null | undefined
  }
  /** Paragraph-level typography across every editable block in the selection. */
  paragraph?: {
    fli?: number | null
    hi?: number | null
    pfs: number | null | undefined
    lh: number | null | undefined
    lhf?: number | null
    psb: number | null | undefined
    psa: number | null | undefined
  }
  /** Effective CSS pixels, including semantic defaults and retained multipliers. */
  fontSize?: number
  /** null inherits; undefined means mixed numeric weights. */
  fontWeight?: number | null
  hasFixedFontSize?: boolean
  flavour?: BlockCraft.BlockFlavour,
  allEditable?: boolean
}

export interface IFontScaleTarget {
  blockId: string
  kind: 'paragraph' | 'inline'
  start: number
  length: number
}

export class TextToolbarHelper {
  constructor(public readonly doc: BlockCraft.Doc) {
  }

  private emptyCommonAttrs(): ITextCommonAttrs {
    return {
      attrs: new Map(),
      colors: {},
      props: {},
      typography: {ff: null, fs: null, ls: null},
      paragraph: {pfs: null, lh: null, lhf: null, psb: null, psa: null, fli: null, hi: null},
      allEditable: false,
    }
  }

  private isSelectionAlive(selection: BlockCraft.Selection | null | undefined): selection is BlockCraft.Selection {
    return isSelectionAlive(selection as any, this.doc)
  }

  private hasModelBlock(blockId: string): boolean {
    return typeof (this.doc as any).model?.exists === 'function' && this.doc.model.exists(blockId)
  }

  private firstBlockId(selection: BlockCraft.Selection): string {
    return (selection as BlockCraft.Selection & {firstBlockId?: string}).firstBlockId ?? selection.firstBlock.id
  }

  private lastBlockId(selection: BlockCraft.Selection): string {
    return (selection as BlockCraft.Selection & {lastBlockId?: string}).lastBlockId ?? selection.lastBlock.id
  }

  private blockNodeType(blockId: string): BlockNodeType | undefined {
    if (this.hasModelBlock(blockId)) return this.doc.model.getNodeType(blockId)
    try {
      return this.doc.getBlockById(blockId).nodeType
    } catch {
      return undefined
    }
  }

  private blockProps(blockId: string): Partial<IEditableBlockProps> {
    if (this.hasModelBlock(blockId)) {
      return (this.doc.model.getProps(blockId) ?? {}) as Partial<IEditableBlockProps>
    }
    try {
      return this.doc.getBlockById(blockId).props as Partial<IEditableBlockProps>
    } catch {
      return {}
    }
  }

  private blockFlavour(blockId: string): BlockCraft.BlockFlavour | undefined {
    if (this.hasModelBlock(blockId)) return this.doc.model.getFlavour(blockId)
    try {
      return this.doc.getBlockById(blockId).flavour
    } catch {
      return undefined
    }
  }

  private blockDeltas(blockId: string): DeltaInsert[] {
    if (this.hasModelBlock(blockId)) return this.doc.model.getTextDeltas(blockId) ?? []
    try {
      return (this.doc.getBlockById(blockId) as EditableBlockComponent).textDeltas()
    } catch {
      return []
    }
  }

  private blockTextLength(blockId: string): number {
    if (this.hasModelBlock(blockId)) return this.doc.model.getTextLength(blockId)
    try {
      return (this.doc.getBlockById(blockId) as EditableBlockComponent).textLength
    } catch {
      return 0
    }
  }

  private isPlainTextBlock(blockId: string): boolean {
    if (typeof (this.doc as any).isPlainTextBlock === 'function') {
      return this.doc.isPlainTextBlock(blockId)
    }
    try {
      return !!(this.doc.getBlockById(blockId) as EditableBlockComponent).plainTextOnly
    } catch {
      return false
    }
  }

  private formatBlockText(
    blockId: string,
    index: number,
    length: number,
    attrs: IInlineNodeAttrs,
  ): void {
    if (this.hasModelBlock(blockId) && typeof (this.doc.crud as any).formatText === 'function') {
      this.doc.crud.formatText(blockId, index, length, attrs)
      return
    }
    ;(this.doc.getBlockById(blockId) as EditableBlockComponent).formatText(index, length, attrs)
  }

  private updateBlockPropsById(blockId: string, props: Partial<IBlockProps>): void {
    if (this.hasModelBlock(blockId) && typeof (this.doc.crud as any).updateBlockProps === 'function') {
      this.doc.crud.updateBlockProps(blockId, props)
      return
    }
    // The stable ID was already checked as an editable block. Global flavour
    // unions cannot express this runtime narrowing (root `lh` is non-nullable).
    this.doc.getBlockById(blockId).updateProps({...props} as never)
  }

  private pickDeltaAttrsAt(deltas: DeltaInsert[], index: number) {
    let offset = 0
    for (const op of deltas) {
      const length = typeof op.insert === 'string' ? op.insert.length : 1
      if (length <= 0) continue
      if (index < offset + length) {
        return op.attributes ? {...op.attributes} : {}
      }
      offset += length
    }
    return null
  }

  private getCollapsedAttrs(blockId: string, index: number) {
    const deltas = this.blockDeltas(blockId)
    if (!deltas.length) return normalizeParagraphTextDefaults(this.blockProps(blockId).textDefaults)

    const textLength = this.blockTextLength(blockId)
    const safeIndex = Math.max(0, Math.min(index, textLength))
    const prevAttrs = safeIndex > 0 ? this.pickDeltaAttrsAt(deltas, safeIndex - 1) : null
    const curAttrs = this.pickDeltaAttrsAt(deltas, safeIndex)

    return prevAttrs || curAttrs || {}
  }

  /** 完整段落的格式命令同时更新段落标记；局部选区只影响选中的文本。 */
  private syncParagraphTextDefaults(
    targets: IFontScaleTarget[],
    emptyPatch: (target: IFontScaleTarget) => IInlineNodeAttrs = () => ({}),
  ): void {
    for (const target of targets) {
      if (target.kind !== 'paragraph') continue
      const previous = normalizeParagraphTextDefaults(this.blockProps(target.blockId).textDefaults)
      const deltas = this.blockDeltas(target.blockId)
      const defaults = normalizeParagraphTextDefaults(deltas.length
        ? getCommonAttributesFromDeltas(deltas)
        : {...previous, ...emptyPatch(target)})
      const keys = Object.keys(defaults)
      if (keys.length === Object.keys(previous).length && keys.every(key => defaults[key] === previous[key])) continue
      this.updateBlockPropsById(target.blockId, {textDefaults: keys.length ? defaults : null})
    }
  }

  private parseLegacyEm(value: unknown, normalize: (value: unknown) => number | null): number | null | undefined {
    if (value === null || value === undefined || value === '') return null
    if (typeof value !== 'string') return undefined
    const match = /^(-?(?:\d+(?:\.\d+)?|\.\d+))em$/i.exec(value.trim())
    return match ? normalize(match[1]) ?? undefined : undefined
  }

  private inlineTypographyFromAttrs(attrs: IInlineNodeAttrs) {
    let ff: TypographyFontFamilyId | null | undefined = null
    const compactFamily = attrs[INLINE_TYPOGRAPHY_ATTRS.fontFamily]
    if (compactFamily !== null && compactFamily !== undefined) {
      ff = matchTypographyFontFamily(compactFamily) ?? undefined
    } else if (attrs['s:fontFamily'] !== null && attrs['s:fontFamily'] !== undefined) {
      ff = matchTypographyFontFamily(attrs['s:fontFamily']) ?? undefined
    }

    const compactScale = attrs[INLINE_TYPOGRAPHY_ATTRS.fontScale]
    const fs = compactScale === null || compactScale === undefined
      ? this.parseLegacyEm(attrs['s:fontSize'], normalizeInlineFontScale)
      : normalizeInlineFontScale(compactScale) ?? undefined

    const compactSpacing = attrs[INLINE_TYPOGRAPHY_ATTRS.letterSpacing]
    const ls = compactSpacing === null || compactSpacing === undefined
      ? this.parseLegacyEm(attrs['s:letterSpacing'], normalizeInlineLetterSpacing)
      : normalizeInlineLetterSpacing(compactSpacing) ?? undefined

    return {ff, fs, ls}
  }

  private commonValue<T>(values: ReadonlyArray<T | null | undefined>): T | null | undefined {
    if (!values.length) return null
    const first = values[0]
    if (first === undefined) return undefined
    return values.every(value => value !== undefined && value === first) ? first : undefined
  }

  private commonInlineTypography(deltas: readonly DeltaInsert[]) {
    const states = deltas.length
      ? deltas.map(delta => this.inlineTypographyFromAttrs(delta.attributes ?? {}))
      : [this.inlineTypographyFromAttrs({})]
    return {
      ff: this.commonValue(states.map(state => state.ff)),
      fs: this.commonValue(states.map(state => state.fs)),
      ls: this.commonValue(states.map(state => state.ls)),
    }
  }

  private paragraphTypographyFromProps(props: Partial<IEditableBlockProps>) {
    const lhf = this.normalizedParagraphValue(props.lhf, normalizeParagraphFixedLineHeight)
    const lh = lhf !== null && lhf !== undefined
      ? null
      : this.normalizedParagraphValue(props.lh, normalizeTypographyLineHeight)
    const hi = this.normalizedParagraphValue(props.hi, normalizeParagraphHangingIndent, true)
    const fli = hi !== null && hi !== undefined
      ? null
      : this.normalizedParagraphValue(props.fli, normalizeParagraphFirstLineIndent, true)
    return {
      fli,
      hi,
      pfs: this.normalizedParagraphValue(props.pfs, normalizeParagraphFontScale),
      lh,
      lhf,
      psb: this.normalizedParagraphValue(props.psb, normalizeParagraphSpacing, true),
      psa: this.normalizedParagraphValue(props.psa, normalizeParagraphSpacing),
    }
  }

  private normalizedParagraphValue(
    value: unknown,
    normalize: (value: unknown) => number | null,
    zeroIsDefault = false,
  ): number | null | undefined {
    if (value === null || value === undefined) return null
    const normalized = normalize(value)
    if (normalized === null) return undefined
    return zeroIsDefault && normalized === 0 ? null : normalized
  }

  private commonParagraphTypography(states: Array<{
    fli: number | null | undefined
    hi: number | null | undefined
    pfs: number | null | undefined
    lh: number | null | undefined
    lhf: number | null | undefined
    psb: number | null | undefined
    psa: number | null | undefined
  }>) {
    return {
      fli: this.commonValue(states.map(state => state.fli)),
      hi: this.commonValue(states.map(state => state.hi)),
      pfs: this.commonValue(states.map(state => state.pfs)),
      lh: this.commonValue(states.map(state => state.lh)),
      lhf: this.commonValue(states.map(state => state.lhf)),
      psb: this.commonValue(states.map(state => state.psb)),
      psa: this.commonValue(states.map(state => state.psa)),
    }
  }

  /**
   * Resolve model-only font-scale targets. A range that covers a complete
   * editable block becomes paragraph formatting; every other text range stays
   * inline. No DOM geometry or observers are involved.
   */
  getFontScaleTargets(
    selection: BlockCraft.Selection | null = this.doc.selection.value,
  ): IFontScaleTarget[] {
    if (!selection || !this.isSelectionAlive(selection)) return []

    let coveredIds: string[]
    try {
      coveredIds = getSelectionFormatBlockIds(selection, this.doc)
    } catch {
      return []
    }

    const startId = this.firstBlockId(selection)
    const endId = this.lastBlockId(selection)
    const targets: IFontScaleTarget[] = []

    for (const blockId of coveredIds) {
      if (this.blockNodeType(blockId) !== BlockNodeType.editable || this.isPlainTextBlock(blockId)) continue

      const textLength = this.blockTextLength(blockId)
      let start = 0
      let end = textLength
      if (selection.start.type === 'text' && blockId === startId) {
        start = Math.max(0, Math.min(selection.start.offset, textLength))
      }
      if (selection.end.type === 'text' && blockId === endId) {
        end = Math.max(0, Math.min(selection.end.offset, textLength))
      }
      if (end < start) [start, end] = [end, start]

      const isCollapsedCaret = selection.collapsed &&
        selection.start.type === 'text' &&
        blockId === startId
      const completeBlock = !isCollapsedCaret && start === 0 && end === textLength
      targets.push({
        blockId,
        kind: completeBlock ? 'paragraph' : 'inline',
        start,
        length: end - start,
      })
    }

    return targets
  }

  canFormatFontScale(selection: BlockCraft.Selection | null = this.doc.selection.value): boolean {
    return this.getFontScaleTargets(selection).length > 0
  }

  private commonFontScaleForTargets(targets: readonly IFontScaleTarget[]) {
    return this.commonValue(targets.map(target => {
      if (target.kind === 'paragraph') {
        return this.normalizedParagraphValue(
          this.blockProps(target.blockId).pfs,
          normalizeParagraphFontScale,
        )
      }
      return this.commonInlineTypography(
        sliceDelta(
          this.blockDeltas(target.blockId),
          target.start,
          target.start + target.length,
        ),
      ).fs
    }))
  }

  /** Effective size of all selected runs, including pending caret formatting. */
  getFontSizePixels(selection: BlockCraft.Selection | null = this.doc.selection.value): number | undefined {
    return this.getFontSizeState(selection).pixels;
  }

  private getFontSizeState(selection: BlockCraft.Selection | null): {pixels: number | undefined; fixed: boolean} {
    const targets = this.getFontScaleTargets(selection);
    const sizes: number[] = [];
    let fixed = false;
    for (const target of targets) {
      const props = this.blockProps(target.blockId);
      fixed ||= normalizeFontSizePixels(props.fs) !== null;
      const paragraphSize = resolvedBlockFontSize(this.doc, target.blockId, props, this.blockFlavour(target.blockId));
      const caret = selection?.collapsed && selection.start.type === 'text';
      const runs: DeltaInsert[] = caret
        ? [{insert: '', attributes: this.doc.inputManger.peekNextInsertAttrs({blockId: target.blockId, index: target.start}) ?? this.getCollapsedAttrs(target.blockId, target.start)}]
        : sliceDelta(this.blockDeltas(target.blockId), target.start, target.start + target.length);
      for (const run of runs.length ? runs : [{insert: ''}]) {
        const attrs = run.attributes ?? {};
        fixed ||= readInlineFontSize(attrs).pixels !== null;
        sizes.push(resolvedInlineFontSize(paragraphSize, props, attrs));
      }
    }
    return {pixels: sizes.length && sizes.every(size => size === sizes[0]) ? sizes[0] : undefined, fixed};
  }

  /** Advanced scaling changes its own layer and preserves all fixed bases. */
  formatFontScale(value: unknown, selection: BlockCraft.Selection | null = this.doc.selection.value): void {
    if (!selection || !this.isSelectionAlive(selection)) return;
    const scale = value === null ? 1 : normalizeInlineFontScale(value);
    if (scale === null) return;
    const targets = this.getFontScaleTargets(selection);
    if (!targets.length) return;
    const inlineScalePatch = createInlineTypographyPatch('fs', scale) as IInlineNodeAttrs;
    const legacyPixels = (attrs: IInlineNodeAttrs, pfs: number): IInlineNodeAttrs => {
      const legacy = typeof attrs['s:fontSize'] === 'string' && /px$/i.test(attrs['s:fontSize']);
      const pixels = legacy ? readInlineFontSize(attrs).pixels : null;
      return pixels !== null && attrs['t:px'] == null && attrs['t:fs'] == null
        ? {'t:px': normalizeFontSizePixels(pixels / pfs), 's:fontSize': null} : {};
    };
    if (selection.collapsed && selection.start.type === 'text') {
      const target = targets[0];
      const attrs = this.doc.inputManger.peekNextInsertAttrs({blockId: target.blockId, index: target.start}) ?? this.getCollapsedAttrs(target.blockId, target.start);
      this.formatText({...legacyPixels(attrs, normalizeParagraphFontScale(this.blockProps(target.blockId).pfs) ?? 1), ...inlineScalePatch}, selection);
      return;
    }
    const emptyPatches = new Map<string, IInlineNodeAttrs>();
    this.doc.crud.transact(() => {
      for (const target of targets) {
        const oldScale = normalizeParagraphFontScale(this.blockProps(target.blockId).pfs) ?? 1;
        if (target.kind === 'paragraph') {
          if (target.length === 0) emptyPatches.set(target.blockId, legacyPixels(
            normalizeParagraphTextDefaults(this.blockProps(target.blockId).textDefaults), oldScale,
          ));
          let offset = target.start;
          for (const run of this.blockDeltas(target.blockId)) {
            const length = typeof run.insert === 'string' ? run.insert.length : 1;
            const patch = legacyPixels(run.attributes ?? {}, oldScale);
            if (Object.keys(patch).length) this.formatBlockText(target.blockId, offset, length, patch);
            offset += length;
          }
          this.updateBlockPropsById(target.blockId, {pfs: scale === 1 ? null : scale});
          // Paragraph scaling owns pfs only; existing inline scaling survives.
          continue;
        }
        let offset = target.start;
        for (const run of sliceDelta(this.blockDeltas(target.blockId), target.start, target.start + target.length)) {
          const length = typeof run.insert === 'string' ? run.insert.length : 1;
          this.formatBlockText(target.blockId, offset, length, {...legacyPixels(run.attributes ?? {}, oldScale), ...inlineScalePatch});
          offset += length;
        }
      }
      this.syncParagraphTextDefaults(targets, target => emptyPatches.get(target.blockId) ?? {});
    });
    this.doc.selection.setSelection(selection.start, selection.end);
  }

  /** Set the effective pixel size without discarding either retained scale. */
  formatFontSizePixels(value: unknown, selection: BlockCraft.Selection | null = this.doc.selection.value): void {
    if (!selection || !this.isSelectionAlive(selection)) return;
    const size = value === null ? null : normalizeFontSizePixels(value);
    if (value !== null && (size === null || size < 1 || size > 512)) return;
    const targets = this.getFontScaleTargets(selection);
    if (!targets.length) return;
    const patchFor = (attrs: IInlineNodeAttrs, paragraphScale: number, paragraph: boolean): IInlineNodeAttrs => {
      const scale = readInlineFontSize(attrs).scale;
      const patch: IInlineNodeAttrs = {
        't:px': size === null || (paragraph && scale === 1) ? null : normalizeFontSizePixels(size / paragraphScale / scale),
      };
      if (typeof attrs['s:fontSize'] === 'string' && (size !== null || /px$/i.test(attrs['s:fontSize']))) {
        // Canonicalize the selected legacy alias only; keep its multiplier.
        if (/em$/i.test(attrs['s:fontSize']) && attrs['t:fs'] == null) patch['t:fs'] = scale === 1 ? null : scale;
        patch['s:fontSize'] = null;
      }
      return patch;
    };
    if (selection.collapsed && selection.start.type === 'text') {
      const target = targets[0];
      const attrs = this.doc.inputManger.peekNextInsertAttrs({blockId: target.blockId, index: target.start}) ?? this.getCollapsedAttrs(target.blockId, target.start);
      this.formatText(patchFor(attrs, normalizeParagraphFontScale(this.blockProps(target.blockId).pfs) ?? 1, false), selection);
      return;
    }
    this.doc.crud.transact(() => {
      for (const target of targets) {
        const paragraphScale = normalizeParagraphFontScale(this.blockProps(target.blockId).pfs) ?? 1;
        if (target.kind === 'paragraph') this.updateBlockPropsById(target.blockId, {fs: size === null ? null : normalizeFontSizePixels(size / paragraphScale)});
        let offset = target.start;
        for (const run of sliceDelta(this.blockDeltas(target.blockId), target.start, target.start + target.length)) {
          const length = typeof run.insert === 'string' ? run.insert.length : 1;
          this.formatBlockText(target.blockId, offset, length, patchFor(run.attributes ?? {}, paragraphScale, target.kind === 'paragraph'));
          offset += length;
        }
      }
      this.syncParagraphTextDefaults(targets, target => patchFor(
        normalizeParagraphTextDefaults(this.blockProps(target.blockId).textDefaults),
        normalizeParagraphFontScale(this.blockProps(target.blockId).pfs) ?? 1,
        true,
      ));
    });
    this.doc.selection.setSelection(selection.start, selection.end);
  }

  private inlineTextColor(attrs: IInlineNodeAttrs | undefined): string | null {
    const color = attrs?.['s:color'];
    if (typeof color === 'string' && color) return color;
    const fill = readInlineTextFill(attrs?.['t:fill']);
    return fill?.type === 'solid' ? fill.color : null;
  }

  getCurrentCommonAttrs(selection: BlockCraft.Selection): ITextCommonAttrs {
    if (!this.isSelectionAlive(selection)) return this.emptyCommonAttrs()

    const between = getSelectionFormatBlockIds(selection, this.doc)
    const editableIds = between.filter(id =>
      this.blockNodeType(id) === BlockNodeType.editable && !this.isPlainTextBlock(id))
    if (!editableIds.length) return this.emptyCommonAttrs()

    const fontSize = this.getFontSizeState(selection);
    const firstId = editableIds[0]
    const attrs = new Map<string, any>()
    let colors: Record<string, string | null>
    let props: Partial<IEditableBlockProps> = JSON.parse(JSON.stringify(this.blockProps(firstId)))
    let flavour: BlockCraft.BlockFlavour | undefined = this.blockFlavour(firstId)
    const allEditable = editableIds.length === between.length
    const paragraphStates = [this.paragraphTypographyFromProps(props)]

    const indentEligibleProps = editableIds
      .filter(id => supportsParagraphFirstLineIndent(this.blockFlavour(id)))
      .map(id => this.blockProps(id))
    const indentStates = indentEligibleProps.map(bp => this.paragraphTypographyFromProps(bp))
    const commonHi = indentStates.length
      ? this.commonValue(indentStates.map(s => s.hi))
      : undefined
    const commonFli = indentStates.length
      ? this.commonValue(indentStates.map(s => s.fli))
      : undefined
    for (const key of ['fli', 'hi'] as const) {
      const firstVal = indentEligibleProps[0]?.[key]
      if (firstVal !== undefined && indentEligibleProps.every(bp => bp[key] === firstVal)) {
        props[key] = firstVal
      } else {
        delete props[key]
      }
    }

    const allDeltas: DeltaInsert[] = []
    if (selection.start.type === 'text' && selection.collapsed) {
      const startOffset = selection.start.offset
      const collapsedAttrs = this.doc.inputManger.peekNextInsertAttrs({
        blockId: selection.start.blockId,
        index: startOffset
      }) || this.getCollapsedAttrs(firstId, startOffset)
      colors = {
        color: this.inlineTextColor(collapsedAttrs),
        backColor: (collapsedAttrs['s:background'] as string | null) ?? null
      }
      Object.entries(collapsedAttrs).forEach(([key, value]) => {
        attrs.set(key.slice(2), value)
      })
      const fontWeight = readInlineFontWeight(collapsedAttrs);
      if (fontWeight !== null) {
        fontWeight >= 600 ? attrs.set('bold', true) : attrs.delete('bold');
      }
      return {
        attrs,
        fontWeight,
        colors,
        props,
        fontSize: fontSize.pixels,
        hasFixedFontSize: fontSize.fixed,
        typography: this.inlineTypographyFromAttrs(collapsedAttrs),
        paragraph: {...this.commonParagraphTypography(paragraphStates), fli: commonFli, hi: commonHi},
        flavour,
        allEditable
      }
    }

    editableIds.forEach((blockId, index) => {
      if (index > 0) {
        const blockProps = this.blockProps(blockId)
        paragraphStates.push(this.paragraphTypographyFromProps(blockProps))
        const blockFlavour = this.blockFlavour(blockId)
        if (props.textAlign !== null && blockProps.textAlign !== props.textAlign) {
          props.textAlign = undefined
        }
        if (props.heading !== null && blockProps.heading !== props.heading) {
          props.heading = undefined
        }
        if (blockProps.lh !== props.lh) {
          props.lh = undefined
        }
        if (blockProps.lhf !== props.lhf) {
          props.lhf = undefined
        }
        for (const key of ['psb', 'psa'] as const) {
          if (blockProps[key] !== props[key]) props[key] = undefined
        }
        if (blockFlavour !== flavour) {
          flavour = undefined
        }
      }
      const start = selection.start.type === 'text' && blockId === selection.start.blockId
        ? selection.start.offset : 0
      const end = selection.end.type === 'text' && blockId === selection.end.blockId
        ? selection.end.offset : this.blockTextLength(blockId)
      allDeltas.push(...sliceDelta(this.blockDeltas(blockId), start, end))
    })

    const commonAttrs = getCommonAttributesFromDeltas(allDeltas)
    const runColors = allDeltas.map(delta => this.inlineTextColor(delta.attributes));
    colors = {
      color: runColors.length && runColors.every(color => color === runColors[0]) ? runColors[0]! : null,
      backColor: commonAttrs['s:background'] ?? null
    }
    Object.entries(commonAttrs).forEach(([key, value]) => {
      attrs.set(key.slice(2), value)
    })
    const weights = allDeltas.map(delta => readInlineFontWeight(delta.attributes ?? {}));
    if (weights.length && weights.every(weight => weight !== null && weight >= 600)) attrs.set('bold', true);
    else attrs.delete('bold');
    return {
      attrs,
      fontWeight: this.commonValue(weights),
      colors,
      props,
      fontSize: fontSize.pixels,
      hasFixedFontSize: fontSize.fixed,
      typography: {
        ...this.commonInlineTypography(allDeltas),
        fs: this.commonFontScaleForTargets(this.getFontScaleTargets(selection)),
      },
      paragraph: {...this.commonParagraphTypography(paragraphStates), fli: commonFli, hi: commonHi},
      flavour,
      allEditable
    }
  }

  /**
   * Apply typography with paragraph-aware font scaling. Family, letter spacing
   * and effects still target the selected text; font scale is promoted to
   * `pfs` only for complete blocks and clears stale full-block inline size.
   */
  formatTypography(
    options: {
      attrs?: IInlineNodeAttrs
      fontScale?: unknown
    },
    selection: BlockCraft.Selection | null = this.doc.selection.value,
  ): void {
    if (!selection || !this.isSelectionAlive(selection)) return

    const targets = this.getFontScaleTargets(selection)
    if (!targets.length) return
    const hasFontScale = Object.prototype.hasOwnProperty.call(options, 'fontScale')
    const normalizedScale = hasFontScale
      ? options.fontScale === null || options.fontScale === undefined
        ? 1
        : normalizeParagraphFontScale(options.fontScale)
      : null
    if (hasFontScale && normalizedScale === null) return

    const attrs = normalizeInlineFontWeightPatch(options.attrs ?? {})
    const hasAttrs = Object.keys(attrs).length > 0
    if (!hasAttrs && !hasFontScale) return

    if (selection.collapsed && selection.start.type === 'text') {
      const caretPatch = {
        ...attrs,
        ...(hasFontScale
          ? createInlineTypographyPatch('fs', normalizedScale)
          : {}),
      } as IInlineNodeAttrs
      this.formatText(caretPatch, selection)
      return
    }

    const s = selection.start
    const e = selection.end
    this.doc.crud.transact(() => {
      for (const target of targets) {
        if (hasAttrs && target.length > 0) {
          this.formatBlockText(target.blockId, target.start, target.length, attrs)
        }
        if (!hasFontScale) continue

        if (target.kind === 'paragraph') {
          this.updateBlockPropsById(target.blockId, {
            pfs: normalizedScale === 1 ? null : normalizedScale,
          })
          if (target.length > 0) {
            this.formatBlockText(target.blockId, 0, target.length, {
              [INLINE_TYPOGRAPHY_ATTRS.fontScale]: null,
              's:fontSize': null,
            })
          }
        } else if (target.length > 0) {
          this.formatBlockText(
            target.blockId,
            target.start,
            target.length,
            createInlineTypographyPatch('fs', normalizedScale) as IInlineNodeAttrs,
          )
        }
      }
      this.syncParagraphTextDefaults(targets, () => ({
        ...attrs,
        ...(hasFontScale ? {[INLINE_TYPOGRAPHY_ATTRS.fontScale]: null, 's:fontSize': null} : {}),
      }))
    })

    this.doc.selection.setSelection(s, e)
  }

  formatText = (attrs: IInlineNodeAttrs, selection: BlockCraft.Selection | null = this.doc.selection.value) => {
    // A later font-color command replaces a prior character fill.
    if (attrs['s:color'] != null && !('t:fill' in attrs)) attrs = {...attrs, 't:fill': null}
    if (!selection) return
    if (!this.isSelectionAlive(selection)) return

    attrs = normalizeInlineFontWeightPatch(attrs)
    const s = selection.start, e = selection.end
    const startId = this.firstBlockId(selection)

    if (selection.collapsed && s.type === 'text') {
      const nextAttrs: Record<string, any> = {
        ...(this.doc.inputManger.peekNextInsertAttrs({blockId: s.blockId, index: s.offset}) ?? this.getCollapsedAttrs(startId, s.offset))
      }
      Object.entries(attrs).forEach(([key, value]) => {
        if (value === null || value === undefined) {
          delete nextAttrs[key]
        } else {
          nextAttrs[key] = value
        }
      })
      this.doc.inputManger.setNextInsertAttrs(nextAttrs as IInlineNodeAttrs, {
        blockId: s.blockId,
        index: s.offset
      })
    }

    const targets = this.getFontScaleTargets(selection)
    this.doc.crud.transact(() => {
      if (selection.collapsed && s.type === 'text') {
        this.formatBlockText(startId, s.offset, 0, attrs)
      }
      for (const target of targets) {
        if (target.length <= 0) continue
        this.formatBlockText(target.blockId, target.start, target.length, attrs)
      }
      this.syncParagraphTextDefaults(targets, () => attrs)
    })

    // Restore selection after DOM restructuring from format
    if (!selection.collapsed || selection.getTableCellSelection?.()) {
      this.doc.selection.setSelection(s, e)
    }
  }

  /** Apply a heading to complete selected paragraphs, including partial text selections. */
  applyHeading(heading: number | null, selection: BlockCraft.Selection | null = this.doc.selection.value): void {
    if (!selection || !this.isSelectionAlive(selection)) return;
    this.applyHeadingToBlocks(heading, getSelectionFormatBlockIds(selection, this.doc));
  }

  /** Model-first heading command shared by toolbar, shortcuts and block menus. */
  applyHeadingToBlocks(heading: number | null, blockIds: readonly string[]): void {
    if (heading !== null && (!Number.isInteger(heading) || heading < 1 || heading > 4)) return;
    const ids = [...new Set(blockIds)].filter(id =>
      this.blockNodeType(id) === BlockNodeType.editable && !this.isPlainTextBlock(id));
    if (!ids.length) return;
    // Preflight the entire target set: a Yjs transaction does not roll back on error.
    for (const id of ids) {
      this.doc.readonlyManager?.assertPropsWritable(id, BlockReadonlyOperation.Props);
      if (heading !== null) this.doc.readonlyManager?.assertTextWritable(id, BlockReadonlyOperation.Format);
    }
    const selection = this.doc.selection.value;
    const point = selection?.collapsed && selection.start.type === 'text' && ids.includes(selection.start.blockId)
      ? {blockId: selection.start.blockId, index: selection.start.offset} : null;
    const pending = heading !== null && point
      ? this.doc.inputManger?.peekNextInsertAttrs(point) : undefined;
    this.doc.crud.transact(() => {
      for (const id of ids) {
        this.updateBlockPropsById(id, headingPropsPatch(this.blockProps(id), heading));
        if (heading !== null) this.formatBlockText(id, 0, this.blockTextLength(id), HEADING_SIZE_RESET);
      }
      // Empty paragraphs persist typing defaults; keep that write in this transaction.
      if (pending && point && this.blockTextLength(point.blockId) === 0) {
        this.doc.inputManger.setNextInsertAttrs(withoutHeadingSize(pending), point);
      }
    });
    // Formatting invalidates the typing cache afterTransaction; restore only its
    // non-size attributes, so subsequent typing cannot reintroduce the old size.
    if (pending && point) this.doc.inputManger.setNextInsertAttrs(withoutHeadingSize(pending), point);
  }

  updateBlockProps(props: Partial<IEditableBlockProps>, selection: BlockCraft.Selection | null = this.doc.selection.value) {
    if (!selection) return
    if (!this.isSelectionAlive(selection)) return

    const hasLh = Object.prototype.hasOwnProperty.call(props, 'lh')
    const hasLhf = Object.prototype.hasOwnProperty.call(props, 'lhf')
    const normalizedLhf = hasLhf ? normalizeParagraphFixedLineHeight(props.lhf) : null
    const normalizedLh = hasLh ? normalizeTypographyLineHeight(props.lh) : null
    const lineHeightProps: Partial<IEditableBlockProps> = normalizedLhf !== null
      ? {...props, lhf: normalizedLhf, lh: null}
      : normalizedLh !== null
        ? {...props, lh: normalizedLh, lhf: null}
        : props

    const hasFli = Object.prototype.hasOwnProperty.call(lineHeightProps, 'fli')
    const hasHi = Object.prototype.hasOwnProperty.call(lineHeightProps, 'hi')
    const hasSpecialIndent = hasFli || hasHi
    const normalizedHi = hasHi ? normalizeParagraphHangingIndent(lineHeightProps.hi) : null
    const normalizedFli = hasFli ? normalizeParagraphFirstLineIndent(lineHeightProps.fli) : null
    const indentProps: Partial<IEditableBlockProps> = !hasSpecialIndent
      ? lineHeightProps
      : normalizedHi !== null && normalizedHi > 0
        ? {...lineHeightProps, hi: normalizedHi, fli: null}
        : normalizedFli !== null && normalizedFli > 0
          ? {...lineHeightProps, fli: normalizedFli, hi: null}
          : lineHeightProps
    const {fli: _fli, hi: _hi, ...propsWithoutIndent} = lineHeightProps
    const hasOtherProps = Object.keys(propsWithoutIndent).length > 0

    this.doc.crud.transact(() => {
      let between: string[] = []
      try {
        between = getSelectionFormatBlockIds(selection, this.doc)
      } catch {
        return
      }
      for (const id of between) {
        if (this.blockNodeType(id) !== BlockNodeType.editable) continue
        if (this.isPlainTextBlock(id)) continue
        const supportsIndent = supportsParagraphFirstLineIndent(this.blockFlavour(id))
        if (!supportsIndent && !hasOtherProps) continue
        let nextProps: Partial<IEditableBlockProps> = supportsIndent ? indentProps : propsWithoutIndent
        if (nextProps !== props) {
          const currentProps = this.blockProps(id)
          if (supportsIndent) {
            if (!hasFli && nextProps['fli'] === null && currentProps['fli'] == null) {
              const {fli: _omitFli, ...clean} = nextProps
              nextProps = clean
            }
            if (!hasHi && nextProps['hi'] === null && currentProps['hi'] == null) {
              const {hi: _omitHi, ...clean} = nextProps
              nextProps = clean
            }
          }
          if (!hasLh && nextProps['lh'] === null && currentProps['lh'] == null) {
            const {lh: _omitLh, ...clean} = nextProps
            nextProps = clean
          }
          if (!hasLhf && nextProps['lhf'] === null && currentProps['lhf'] == null) {
            const {lhf: _omitLhf, ...clean} = nextProps
            nextProps = clean
          }
        }
        this.updateBlockPropsById(id, nextProps)
      }
    })
  }

  transformBlocks(
    flavour: BlockCraft.BlockFlavour,
    selection: BlockCraft.Selection | null = this.doc.selection.value,
    props?: IBlockProps,
  ) {
    if (!selection) return
    if (!this.isSelectionAlive(selection)) return

    let between: string[]
    try {
      between = getSelectionFormatBlockIds(selection, this.doc)
    } catch {
      return
    }

    // 切列表类型等批量替换：WKWebView 在 DOM 大批替换 + contenteditable=false
    // 子元素（todo/ordered/bullet 的 prefix）附近会同步发出大量 selectionchange，
    // 每次都触发 recalculate + selection.modify('move') 强制 layout，最终主线程
    // 被锁（Blink 不会出现）。整个 transform 期间 gate 原生事件入口，并在 DOM
    // 落地后用 oldId → newId 映射 replay 老选区，避免原生 selection 因节点
    // 被替换而丢失导致失焦。
    const savedJson = selection.toJSON()
    const idMap = new Map<string, string>()

    this.doc.crud?.undoManager?.stopCapturing?.()
    this.doc.selection.setSuppressRecalculate(true)
    try {
      this.doc.crud.transact(() => {
        between.forEach(id => {
          if (this.blockNodeType(id) !== BlockNodeType.editable) return
          if (this.isPlainTextBlock(id) || this.blockFlavour(id) === flavour) return
          const blockProps = this.blockProps(id)
          const newBlock = this.doc.schemas.createSnapshot(flavour, [this.blockDeltas(id), {
            ...blockProps,
            heading: flavour === 'ordered' ? blockProps.heading : null,
            ...props,
          }])
          idMap.set(id, newBlock.id)
          this.doc.crud.replaceWithSnapshots(id, [newBlock])
        })
      })
      this.doc.crud?.undoManager?.stopCapturing?.()
      const remapId = (id: string) => idMap.get(id) ?? id
      this.doc.selection.replay({
        anchor: { ...savedJson.anchor, blockId: remapId(savedJson.anchor.blockId) },
        head: { ...savedJson.head, blockId: remapId(savedJson.head.blockId) },
        commonParent: remapId(savedJson.commonParent),
      })
    } catch {
    } finally {
      this.doc.selection.setSuppressRecalculate(false)
    }
  }
}
