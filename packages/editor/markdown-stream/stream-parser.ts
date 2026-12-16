import type {Root, RootContent} from 'mdast';
import {
  DEFAULT_MARKDOWN_ADAPTER_PROFILE,
  MARKDOWN_ADAPTER_PROFILE_CONFIG,
  MarkdownAdapter,
  type MarkdownAdapterProfile,
} from "@ccc/blockcraft/adapters";
import {parseMarkdownAstWithLineMap} from "@ccc/blockcraft/adapters";
import {walkMarkdownAstToBlockSnapshot} from "@ccc/blockcraft/adapters";
import {BUNDLED_ADAPTER_REGISTRY} from '@ccc/blockcraft/adapters/bundled'
import {BlockNodeType, type BlockSnapshot} from "@ccc/blockcraft/framework/model";
import type {DocAttachmentInfo, DocFilePort} from "@ccc/blockcraft/framework/ports";
import {generateId} from "@ccc/blockcraft/framework/block-std/primitives";
import {
  MarkdownStreamViewerOptions,
  MarkdownStreamParseInput,
  MarkdownStreamParseResult,
} from "./types";

const BLANK_LINE_RE = /^[ \t]*$/
const INDENTED_START_RE = /^(?: {4}|\t)/
const ANY_LEADING_WS_RE = /^[ \t]/
const POTENTIAL_LIST_MARKER_RE = /^(?:[-*+]|\d+(?:[.)])?)(?:$|[ \t])/
const CODE_FENCE_OPEN_RE = /^ {0,3}(`{3,}|~{3,})/
const DIRECTIVE_OPEN_RE = /^ {0,3}(:{3,})[A-Za-z][^\r\n]*$/
const DIRECTIVE_CLOSE_RE = /^ {0,3}(:{3,})[ \t]*$/
const MATH_OPEN_RE = /^ {0,3}\$\$/
const MATH_CLOSE_RE = /\$\$[ \t]*$/

class MarkdownStreamFileService implements DocFilePort {
  uploadImg(_: File, __?: (n: number) => void): Promise<string> {
    return Promise.resolve("");
  }

  uploadVideo(_: File, __?: (n: number) => void): Promise<DocAttachmentInfo> {
    return Promise.resolve({name: "", type: "", url: "", size: 0});
  }

  uploadAttachment(_: File, __?: (n: number) => void): Promise<DocAttachmentInfo> {
    return Promise.resolve({name: "", type: "", url: "", size: 0});
  }

  previewImg(_: Record<string, unknown>): void {
  }

  previewAttachment(_: any): void {
  }

  downloadAttachment(_: Pick<DocAttachmentInfo, 'url' | 'name'>): Promise<void> {
    return Promise.resolve();
  }

  createObjectURL(_: File): string {
    return "";
  }

  getFileByObjectURL(_: string): File | undefined {
    return undefined;
  }

  getFilePreviewURLByObjectURL(_: string): string {
    return "";
  }

  removeObjectURL(_: string): void {
  }

  isLocalObjectURL(_: string): boolean {
    return false;
  }

  isOverMaxSize(_: number): boolean {
    return false;
  }

  inputFiles(_accept?: string, _multiple?: boolean): Promise<FileList> {
    return Promise.reject(new Error('inputFiles is unavailable in MarkdownStreamViewer'));
  }
}

export class MarkdownStreamSnapshotParser {
  private readonly adapter: MarkdownAdapter
  private readonly markdownProfile: MarkdownAdapterProfile
  private committedSource = ""
  private committedBlocks: BlockSnapshot[] = []
  private lastSource: string | null = null
  private lastBlocks: BlockSnapshot[] | null = null
  private prefixFreezeDisabled = false

  constructor(
    options: Pick<
      MarkdownStreamViewerOptions,
      'adapterRegistry' | 'markdownProfile'
    > = {},
  ) {
    this.markdownProfile = options.markdownProfile ?? DEFAULT_MARKDOWN_ADAPTER_PROFILE
    this.adapter = new MarkdownAdapter(
      new MarkdownStreamFileService(),
      new Map<string, string>([[
        MARKDOWN_ADAPTER_PROFILE_CONFIG,
        this.markdownProfile,
      ]]),
      options.adapterRegistry ?? BUNDLED_ADAPTER_REGISTRY,
    )
  }

  reset(): void {
    this.committedSource = ""
    this.committedBlocks = []
    this.lastSource = null
    this.lastBlocks = null
    this.prefixFreezeDisabled = false
  }

  /** Exposed for diagnostics/tests to verify incremental prefix caching. */
  getCommittedSourceLength(): number {
    return this.committedSource.length
  }

  async parse(input: MarkdownStreamParseInput): Promise<MarkdownStreamParseResult> {
    const markdown = input.markdown
    if (this.lastSource === markdown && this.lastBlocks !== null) {
      return {blocks: this.lastBlocks}
    }

    if (!markdown) {
      this.reset()
      const empty: BlockSnapshot[] = []
      this.lastSource = ""
      this.lastBlocks = empty
      return {blocks: empty}
    }

    if (this.committedSource.length > 0 && !markdown.startsWith(this.committedSource)) {
      this.reset()
    } else if (
      this.prefixFreezeDisabled &&
      this.lastSource !== null &&
      !markdown.startsWith(this.lastSource)
    ) {
      this.reset()
    }

    const startCommittedSource = this.committedSource
    const startCommittedBlocks = this.committedBlocks
    const activeTail = startCommittedSource.length > 0
      ? markdown.slice(startCommittedSource.length)
      : markdown

    const parsed = parseMarkdownAstWithLineMap(activeTail, this.markdownProfile)
    const hasDefinition =
      activeTail.includes(']:') && astContainsDefinition(parsed.ast)

    if (hasDefinition) {
      this.prefixFreezeDisabled = true
      if (startCommittedSource.length > 0) {
        this.committedSource = ""
        this.committedBlocks = []
        const fullParsed = parseMarkdownAstWithLineMap(markdown, this.markdownProfile)
        const fullBlocks = assignStableIdsInPlace(
          await this.walkAstToBlocks(fullParsed.ast),
          "stream",
          0,
        )
        this.lastSource = markdown
        this.lastBlocks = fullBlocks
        return {blocks: fullBlocks}
      }
      const fullBlocks = assignStableIdsInPlace(
        await this.walkAstToBlocks(parsed.ast),
        "stream",
        0,
      )
      this.lastSource = markdown
      this.lastBlocks = fullBlocks
      return {blocks: fullBlocks}
    }

    const cut = !this.prefixFreezeDisabled
      ? findSafePrefixCut(
          parsed.ast.children,
          activeTail,
          parsed.extractedLines,
          parsed.lineStartOffsets,
        )
      : null

    if (cut) {
      const frozenAst: Root = {
        type: 'root',
        children: parsed.ast.children.slice(0, cut.cutIndex),
      }
      const tailAst: Root = {
        type: 'root',
        children: parsed.ast.children.slice(cut.cutIndex),
      }
      const rawFrozenBlocks = await this.walkAstToBlocks(frozenAst)
      const newlyFrozen = assignStableIdsInPlace(
        rawFrozenBlocks,
        "stream",
        startCommittedBlocks.length,
      )
      const nextCommittedBlocks = startCommittedBlocks.length > 0
        ? [...startCommittedBlocks, ...newlyFrozen]
        : newlyFrozen
      const rawTailBlocks = await this.walkAstToBlocks(tailAst)
      const tailBlocks = assignStableIdsInPlace(
        rawTailBlocks,
        "stream",
        nextCommittedBlocks.length,
      )
      const allBlocks = nextCommittedBlocks.length > 0
        ? [...nextCommittedBlocks, ...tailBlocks]
        : tailBlocks

      if (
        this.committedSource === startCommittedSource &&
        this.committedBlocks === startCommittedBlocks
      ) {
        this.committedSource = startCommittedSource + activeTail.slice(0, cut.rawCutOffset)
        this.committedBlocks = nextCommittedBlocks
        this.lastSource = markdown
        this.lastBlocks = allBlocks
      }
      return {blocks: allBlocks}
    }

    const rawTailBlocks = await this.walkAstToBlocks(parsed.ast)
    const tailBlocks = assignStableIdsInPlace(
      rawTailBlocks,
      "stream",
      startCommittedBlocks.length,
    )
    const allBlocks = startCommittedBlocks.length > 0
      ? [...startCommittedBlocks, ...tailBlocks]
      : tailBlocks

    if (
      this.committedSource === startCommittedSource &&
      this.committedBlocks === startCommittedBlocks
    ) {
      this.lastSource = markdown
      this.lastBlocks = allBlocks
    }
    return {blocks: allBlocks}
  }

  private async walkAstToBlocks(ast: Root): Promise<BlockSnapshot[]> {
    if (ast.children.length === 0) {
      return []
    }
    const blockSnapshotRoot: BlockSnapshot = {
      id: generateId(),
      flavour: 'root',
      nodeType: BlockNodeType.root,
      props: {},
      meta: {},
      children: [],
    }
    const rootSnapshot = await walkMarkdownAstToBlockSnapshot(
      ast,
      blockSnapshotRoot,
      {
        blockMatchers: this.adapter.blockMatchers,
        fileService: this.adapter.fileService,
        adapterConfigs: this.adapter.adapterConfigs,
        deltaConverter: this.adapter.deltaConverter,
      },
    )
    return rootSnapshot.children as BlockSnapshot[]
  }
}

export function normalizeStreamBlocks(
  blocks: BlockSnapshot[],
  prefix = "stream",
  startIndex = 0,
): BlockSnapshot[] {
  return blocks.map((block, index) =>
    cloneWithStableIds(block, `${prefix}-${startIndex + index}`),
  )
}

function assignStableIdsInPlace(
  blocks: BlockSnapshot[],
  prefix: string,
  startIndex: number,
): BlockSnapshot[] {
  for (let i = 0; i < blocks.length; i += 1) {
    stampStableIdsInPlace(blocks[i]!, `${prefix}-${startIndex + i}`)
  }
  return blocks
}

function stampStableIdsInPlace(block: BlockSnapshot, prefix: string): void {
  block.id = `${prefix}-${block.flavour}`
  if (block.nodeType === BlockNodeType.block || block.nodeType === BlockNodeType.root) {
    const children = block.children as BlockSnapshot[]
    for (let i = 0; i < children.length; i += 1) {
      stampStableIdsInPlace(children[i]!, `${block.id}-${i}`)
    }
  }
}

function cloneWithStableIds(block: BlockSnapshot, prefix: string): BlockSnapshot {
  const id = `${prefix}-${block.flavour}`
  if (block.nodeType === BlockNodeType.block || block.nodeType === BlockNodeType.root) {
    return {
      ...block,
      id,
      children: (block.children as BlockSnapshot[]).map((child, index) =>
        cloneWithStableIds(child, `${id}-${index}`),
      ),
    } as BlockSnapshot
  }
  return {
    ...block,
    id,
  }
}

function astContainsDefinition(node: {type: string; children?: unknown[]}): boolean {
  if (node.type === 'definition') {
    return true
  }
  const children = node.children
  if (!Array.isArray(children)) {
    return false
  }
  for (let i = 0; i < children.length; i += 1) {
    const child = children[i]
    if (
      child &&
      typeof child === 'object' &&
      'type' in child &&
      astContainsDefinition(child as {type: string; children?: unknown[]})
    ) {
      return true
    }
  }
  return false
}

function findSafePrefixCut(
  nodes: readonly RootContent[],
  activeTail: string,
  extractedLines: readonly string[],
  lineStartOffsets: readonly number[],
): {cutIndex: number; rawCutOffset: number} | null {
  if (nodes.length < 2) {
    return null
  }

  for (let candidate = nodes.length - 1; candidate >= 1; candidate -= 1) {
    const prev = nodes[candidate - 1]!
    const next = nodes[candidate]!
    const prevEndLine = prev.position?.end?.line
    const nextStartLine = next.position?.start?.line
    if (
      prevEndLine === undefined ||
      nextStartLine === undefined ||
      nextStartLine - prevEndLine < 2
    ) {
      continue
    }

    // Require at least one pure blank line separating `prev` and `next` so
    // Setext headings, GFM tables, and lazy continuations can never merge across.
    let allBlankBetween = true
    for (let lineIndex = prevEndLine; lineIndex < nextStartLine - 1; lineIndex += 1) {
      if (!BLANK_LINE_RE.test(extractedLines[lineIndex] ?? "")) {
        allBlankBetween = false
        break
      }
    }
    if (!allBlankBetween) {
      continue
    }

    const nextLineText = extractedLines[nextStartLine - 1] ?? ""
    if (INDENTED_START_RE.test(nextLineText)) {
      continue
    }
    if (
      prev.type === 'list' &&
      (
        next.type === 'list' ||
        ANY_LEADING_WS_RE.test(nextLineText) ||
        POTENTIAL_LIST_MARKER_RE.test(nextLineText)
      )
    ) {
      continue
    }
    if (prev.type === 'blockquote' && next.type === 'blockquote') {
      continue
    }

    const rawCutOffset = lineStartOffsets[nextStartLine - 1]
    if (
      rawCutOffset === undefined ||
      rawCutOffset <= 0 ||
      rawCutOffset >= activeTail.length ||
      activeTail.charCodeAt(rawCutOffset - 1) !== 10
    ) {
      continue
    }

    if (!areLinesLexicallyBalanced(extractedLines, nextStartLine - 1)) {
      continue
    }

    return {cutIndex: candidate, rawCutOffset}
  }

  return null
}

function areLinesLexicallyBalanced(
  lines: readonly string[],
  exclusiveEndLine: number,
): boolean {
  let codeFence: {character: '`' | '~'; size: number} | null = null
  const directiveStack: number[] = []
  let inMathBlock = false

  for (let i = 0; i < exclusiveEndLine; i += 1) {
    const line = lines[i] ?? ""

    if (codeFence) {
      const trimmed = line.trim()
      if (trimmed.length >= codeFence.size) {
        let allSame = true
        for (let c = 0; c < trimmed.length; c += 1) {
          if (trimmed[c] !== codeFence.character) {
            allSame = false
            break
          }
        }
        if (allSame) {
          codeFence = null
        }
      }
      continue
    }

    if (inMathBlock) {
      if (MATH_CLOSE_RE.test(line)) {
        inMathBlock = false
      }
      continue
    }

    const fenceMatch = CODE_FENCE_OPEN_RE.exec(line)
    if (fenceMatch) {
      const marker = fenceMatch[1]!
      const character = marker[0] as '`' | '~'
      const rest = line.slice(fenceMatch[0].length)
      // CommonMark: backtick fence info strings cannot contain backticks
      // (lines like ```inline``` are inline code, not fenced code blocks).
      if (character === '`' && rest.includes('`')) {
        continue
      }
      codeFence = {
        character,
        size: marker.length,
      }
      continue
    }

    if (MATH_OPEN_RE.test(line)) {
      const openerIndex = line.indexOf('$$')
      const rest = line.slice(openerIndex + 2)
      if (!rest.includes('$$')) {
        inMathBlock = true
      }
      continue
    }

    const directiveOpen = DIRECTIVE_OPEN_RE.exec(line)?.[1]
    if (directiveOpen) {
      directiveStack.push(directiveOpen.length)
      continue
    }

    if (directiveStack.length > 0) {
      const directiveClose = DIRECTIVE_CLOSE_RE.exec(line)?.[1]
      if (directiveClose) {
        const closeLen = directiveClose.length
        while (
          directiveStack.length > 0 &&
          directiveStack[directiveStack.length - 1]! <= closeLen
        ) {
          directiveStack.pop()
        }
      }
    }
  }

  return codeFence === null && directiveStack.length === 0 && !inMathBlock
}
