import {BlockNodeType, type DeltaInsert} from '@ccc/blockcraft/framework/model'

export type BgTagNavigationScope = 'same-text' | 'all'
export type BgTagNavigationDirection = 'prev' | 'next'

export interface BgTagEntry {
  readonly blockId: string
  /** Inclusive UTF-16 start offset in the block's text model. */
  readonly index: number
  /** UTF-16 length of the contiguous background-graphic tag run. */
  readonly length: number
  /** Raw text inside the tag run. */
  readonly text: string
  /** Trimmed label used for same-text matching and UI display. */
  readonly label: string
  /** Non-empty `a:bg` attribute value (e.g. 'r1', 'rb', 'r2'). */
  readonly bg: string
  /** Optional `s:background` color value, or null when using default CSS fill. */
  readonly background: string | null
}

export interface BgTagModelReader {
  readonly rootId: string
  readonly model: {
    getChildrenIds(blockId: string): readonly string[]
    getNodeType(blockId: string): BlockNodeType | undefined
    getFlavour(blockId: string): string | undefined
    getPrimitiveProp(blockId: string, key: string): string | number | boolean | null | undefined
    getTextDeltas(blockId: string): DeltaInsert[] | undefined
  }
}

export function normalizeBgTagText(text: string): string {
  return text.trim()
}

function readNonEmptyStringAttr(
  attrs: Record<string, unknown> | undefined,
  key: string,
): string | null {
  const value = attrs?.[key]
  if (typeof value !== 'string') return null
  const trimmed = value.trim()
  return trimmed.length > 0 ? trimmed : null
}

/**
 * Extract contiguous background-graphic (`a:bg`) tag runs from one block's deltas.
 *
 * Contiguous text fragments sharing the same `a:bg` and `s:background` merge into a
 * single tag (so partial bold/italic/text-color inside one tag stays one logical tag),
 * while line breaks (`\n`), embeds, or a change in `a:bg` / `s:background` start a new run.
 */
export function collectBlockBgTags(
  blockId: string,
  deltas: readonly DeltaInsert[] | undefined,
): BgTagEntry[] {
  if (!deltas?.length) return []

  const entries: BgTagEntry[] = []
  let offset = 0
  let openRun: {
    index: number
    length: number
    text: string
    bg: string
    background: string | null
  } | null = null

  const flush = () => {
    if (!openRun) return
    const label = normalizeBgTagText(openRun.text)
    if (label.length > 0) {
      entries.push({
        blockId,
        index: openRun.index,
        length: openRun.length,
        text: openRun.text,
        label,
        bg: openRun.bg,
        background: openRun.background,
      })
    }
    openRun = null
  }

  for (const delta of deltas) {
    if (typeof delta.insert !== 'string') {
      flush()
      offset += 1
      continue
    }

    const insert = delta.insert
    if (!insert.length) continue

    const attrs = delta.attributes as Record<string, unknown> | undefined
    const bg = readNonEmptyStringAttr(attrs, 'a:bg')
    if (!bg) {
      flush()
      offset += insert.length
      continue
    }

    const background = readNonEmptyStringAttr(attrs, 's:background')
    let segmentStart = 0

    for (let i = 0; i <= insert.length; i++) {
      const isBreak = i === insert.length || insert.charCodeAt(i) === 10
      if (!isBreak) continue

      if (i > segmentStart) {
        const segment = insert.slice(segmentStart, i)
        const segOffset = offset + segmentStart
        if (
          openRun &&
          openRun.bg === bg &&
          openRun.background === background &&
          openRun.index + openRun.length === segOffset
        ) {
          openRun.length += segment.length
          openRun.text += segment
        } else {
          flush()
          openRun = {
            index: segOffset,
            length: segment.length,
            text: segment,
            bg,
            background,
          }
        }
      }

      if (i < insert.length) {
        // Split at soft line break (`\n`) so tags never span logical lines.
        flush()
      }
      segmentStart = i + 1
    }

    offset += insert.length
  }

  flush()
  return entries
}

/**
 * Return all editable block IDs in document order, skipping hidden merged table cells.
 */
export function collectEditableBlockOrder(doc: BgTagModelReader): string[] {
  const blockIds: string[] = []

  const visit = (parentId: string) => {
    for (const childId of doc.model.getChildrenIds(parentId)) {
      const nodeType = doc.model.getNodeType(childId)
      if (nodeType === BlockNodeType.editable) {
        blockIds.push(childId)
        continue
      }
      if (nodeType === BlockNodeType.block) {
        if (
          doc.model.getFlavour(childId) === 'table-cell' &&
          doc.model.getPrimitiveProp(childId, 'display') === 'none'
        ) {
          continue
        }
        visit(childId)
      }
    }
  }

  visit(doc.rootId)
  return blockIds
}

/**
 * Scan the entire document model in visual/document order (including unmounted
 * virtualized blocks) and return all background-graphic tags.
 */
export function collectBgTags(doc: BgTagModelReader): BgTagEntry[] {
  const entries: BgTagEntry[] = []
  for (const blockId of collectEditableBlockOrder(doc)) {
    const deltas = doc.model.getTextDeltas(blockId)
    if (deltas?.length) {
      entries.push(...collectBlockBgTags(blockId, deltas))
    }
  }
  return entries
}

export function findBgTagAtOffset(
  entries: readonly BgTagEntry[],
  blockId: string,
  offset: number,
): BgTagEntry | null {
  for (const entry of entries) {
    if (entry.blockId !== blockId) continue
    if (offset >= entry.index && offset < entry.index + entry.length) {
      return entry
    }
  }
  return null
}

export function filterBgTagsByScope(
  entries: readonly BgTagEntry[],
  scope: BgTagNavigationScope,
  activeLabel: string,
): BgTagEntry[] {
  if (scope === 'all') return [...entries]
  const targetLabel = normalizeBgTagText(activeLabel)
  return entries.filter(entry => entry.label === targetLabel)
}

export function findBgTagIndex(
  entries: readonly BgTagEntry[],
  target: Pick<BgTagEntry, 'blockId' | 'index' | 'length'>,
): number {
  return entries.findIndex(
    entry =>
      entry.blockId === target.blockId &&
      entry.index === target.index &&
      entry.length === target.length,
  )
}

export function stepBgTagIndex(
  currentIndex: number,
  total: number,
  direction: BgTagNavigationDirection,
): number {
  if (total <= 0) return -1
  if (total === 1) return 0
  const base = currentIndex >= 0 && currentIndex < total ? currentIndex : 0
  return direction === 'next'
    ? (base + 1) % total
    : (base - 1 + total) % total
}

/**
 * Re-locate an active tag entry after a document update.
 * Preserves identity across edits in other blocks and across offset shifts within the
 * same block when the matching tag count in that block has not shrunk.
 */
export function relocateBgTagEntry(
  previousEntries: readonly BgTagEntry[],
  nextEntries: readonly BgTagEntry[],
  active: BgTagEntry,
): BgTagEntry | null {
  const exact = nextEntries.find(
    entry =>
      entry.blockId === active.blockId &&
      entry.index === active.index &&
      entry.length === active.length &&
      entry.label === active.label,
  )
  if (exact) return exact

  const sameBucket = (entry: BgTagEntry) =>
    entry.blockId === active.blockId &&
    entry.label === active.label &&
    entry.bg === active.bg

  const prevBucket = previousEntries.filter(sameBucket)
  const nextBucket = nextEntries.filter(sameBucket)
  if (prevBucket.length !== nextBucket.length || !nextBucket.length) return null

  const ordinal = prevBucket.findIndex(
    entry => entry.index === active.index && entry.length === active.length,
  )
  return ordinal >= 0 ? nextBucket[ordinal] : null
}
