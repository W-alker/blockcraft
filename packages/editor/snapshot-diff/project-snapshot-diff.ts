import {
  BlockNodeType,
  INLINE_REVISION_ATTRS,
  type BlockSnapshot,
  type DeltaInsert,
  type InlineModel,
  type RevisionPresentationKind,
} from '@ccc/blockcraft/framework/model';
import type {
  SnapshotBlockDiffEntry,
  SnapshotBlockDiffOp,
  SnapshotDiffDeletedVoidStrategy,
  SnapshotDiffExternalRevisionEntry,
  SnapshotDiffProjectionOptions,
  SnapshotDiffProjectionResult,
  SnapshotInlineDiffOp,
} from './types';

/** 标记由 `projectBlockSnapshotDiff` 合成回插的已删除块。 */
export const SNAPSHOT_DIFF_META_DELETED = '__bcSnapshotDiffDeleted';
/** 记录删除块在无正文文本时用于幽灵占位卡展示的摘要文本。 */
export const SNAPSHOT_DIFF_META_EXCERPT = '__bcSnapshotDiffExcerpt';
/** 记录 `placeholder-paragraph` 策略下被替换为占位段落的原始块 flavour。 */
export const SNAPSHOT_DIFF_META_DELETED_FLAVOUR = '__bcSnapshotDiffDeletedFlavour';

/** 与 BlockCraft 实时修订模式（`framework/revision`）及代码块 `color-merge` 共用的同一份修订行内属性键。 */
export const BC_REVISION_STATE_ATTR_KEY = INLINE_REVISION_ATTRS.state;
export const BC_REVISION_KIND_ATTR_KEY = INLINE_REVISION_ATTRS.kind;

const DEFAULT_DELETED_FLAVOUR_LABELS: Readonly<Record<string, string>> = {
  paragraph: '段落',
  bullet: '无序列表',
  ordered: '有序列表',
  todo: '待办事项',
  blockquote: '引用块',
  caption: '说明文字',
  image: '图片',
  video: '视频',
  audio: '音频',
  attachment: '附件',
  bookmark: '书签卡片',
  table: '表格',
  'table-row': '表格行',
  'table-cell': '单元格',
  code: '代码块',
  callout: '高亮块',
  divider: '分割线',
  formula: '公式块',
  mermaid: '图表',
  'embed-mindmap': '思维导图',
  'embed-sheet': '电子表格',
  'embed-doc': '嵌入文档',
  'embed-frame': '嵌入网页',
  columns: '分栏容器',
  column: '分栏',
  shape: '图形',
  sticker: '贴纸',
  'word-art': '艺术字',
};

const EDITABLE_FLAVOURS = new Set<string>([
  'paragraph',
  'bullet',
  'ordered',
  'todo',
  'blockquote',
  'code',
  'caption',
  'mermaid-textarea',
  'shape-text',
]);

/** 在只读 `BlockCraftDoc` 中用空 `props` 即可安全挂载的文本编辑块。 */
const DOC_SAFE_DELETED_EDITABLE_FLAVOURS = new Set<string>([
  'paragraph',
  'bullet',
  'ordered',
  'todo',
  'blockquote',
  'code',
]);

const CONTAINER_FLAVOURS = new Set<string>([
  'root',
  'table',
  'table-row',
  'table-cell',
  'columns',
  'column',
  'callout',
  'render-unit',
  'text-box',
]);

/** 在只读 `BlockCraftDoc` 中用空 `props` 即可安全挂载的容器块。 */
const DOC_SAFE_DELETED_CONTAINER_FLAVOURS = new Set<string>([
  'callout',
]);

const EMBEDDED_SUBDOC_FLAVOURS = new Set<string>([
  'embed-mindmap',
  'embed-sheet',
  'embed-doc',
]);

export function defaultFormatDeletedFlavourTitle(flavour: string): string {
  const label = DEFAULT_DELETED_FLAVOUR_LABELS[flavour] ?? flavour;
  return `已删除${label}`;
}

/** 将块级 Diff 操作映射为统一的 BlockCraft 修订呈现 `kind`。 */
export function toRevisionPresentationKind(
  op: SnapshotBlockDiffOp,
): Exclude<RevisionPresentationKind, 'boundary'> {
  switch (op) {
    case 'ADDED':
      return 'insert';
    case 'DELETED':
      return 'delete';
    case 'MODIFIED':
      return 'modify';
    case 'MOVED':
      return 'move';
    case 'REPLACED':
      return 'replace';
  }
}

/**
 * 将 `projectBlockSnapshotDiff` 输出的块级差异转为 `DocumentRevisionManager.setExternalPresentation`
 * 可直接消费的只读呈现映射，使只读 `BlockCraftDoc` 通过 `BaseBlockComponent` 原生绑定渲染所有块级修订样式。
 */
export function toExternalRevisionPresentation(
  blockDiffs: ReadonlyMap<string, SnapshotBlockDiffEntry>,
  placeholderBlockIds?: ReadonlySet<string>,
): Map<string, SnapshotDiffExternalRevisionEntry> {
  const map = new Map<string, SnapshotDiffExternalRevisionEntry>();
  for (const [blockId, entry] of blockDiffs) {
    map.set(blockId, {
      kind: toRevisionPresentationKind(entry.op),
      state: 'pending',
      placeholder: Boolean(placeholderBlockIds?.has(blockId)),
      hasInlineRevision: entry.op === 'MODIFIED' && entry.inlineOps.length > 0,
    });
  }
  return map;
}

function isEditableSnapshot(
  snapshot: BlockSnapshot,
): snapshot is Extract<BlockSnapshot, {nodeType: BlockNodeType.editable}> {
  return snapshot.nodeType === BlockNodeType.editable;
}

function isContainerSnapshot(
  snapshot: BlockSnapshot,
): snapshot is Extract<BlockSnapshot, {nodeType: BlockNodeType.root | BlockNodeType.block}> {
  return snapshot.nodeType === BlockNodeType.root || snapshot.nodeType === BlockNodeType.block;
}

function cloneDeltaInsert(item: DeltaInsert): DeltaInsert {
  if (typeof item.insert === 'string') {
    return item.attributes
      ? {insert: item.insert, attributes: {...item.attributes}}
      : {insert: item.insert};
  }
  return item.attributes
    ? {insert: {...item.insert}, attributes: {...item.attributes}}
    : {insert: {...item.insert}};
}

function cloneSnapshot(snapshot: BlockSnapshot): BlockSnapshot {
  const clonedMeta = {...snapshot.meta};
  const clonedProps = {...snapshot.props};
  if (isEditableSnapshot(snapshot)) {
    return {
      ...snapshot,
      meta: clonedMeta,
      props: clonedProps,
      children: snapshot.children.map(cloneDeltaInsert),
    };
  }
  if (isContainerSnapshot(snapshot)) {
    return {
      ...snapshot,
      meta: clonedMeta,
      props: clonedProps,
      children: snapshot.children.map(cloneSnapshot),
    };
  }
  return {
    ...snapshot,
    meta: clonedMeta,
    props: clonedProps,
    children: [],
  };
}

function collectPlainText(delta: InlineModel): string {
  let out = '';
  for (const item of delta) {
    if (typeof item.insert === 'string') {
      out += item.insert;
    }
  }
  return out;
}

function collectTargetTextFromInlineOps(ops: readonly SnapshotInlineDiffOp[]): string {
  let out = '';
  for (const op of ops) {
    if (op.type === 'EQUAL' || op.type === 'INSERT') {
      out += op.text;
    }
  }
  return out;
}

function withRevisionAttrs(
  baseAttrs: DeltaInsert['attributes'],
  kind: 'insert' | 'delete' | null,
): DeltaInsert['attributes'] {
  if (!kind) {
    return baseAttrs ? {...baseAttrs} : undefined;
  }
  return {
    ...(baseAttrs ?? {}),
    [BC_REVISION_STATE_ATTR_KEY]: 'pending',
    [BC_REVISION_KIND_ATTR_KEY]: kind,
  };
}

/**
 * 双指针算法：将目标块的富文本 `DeltaInsert[]` 与 `inlineOps` 融合，
 * 保留目标块原有的加粗、斜体、颜色、链接与行内嵌入（mention/person/date/image 等），
 * 同时注入与 BlockCraft 实时修订模式、代码块 `mergeColorOverShiki` 完全一致的
 * `a:data-bc-revision-state="pending"` + `a:data-bc-revision-kind="insert" | "delete"`。
 *
 * 若存在嵌入节点占位等导致纯文本偏移无法精确对齐，则自动降级：
 * 保留全部内联嵌入与基于 `inlineOps` 的红绿修订文本，确保不丢字、不抛错。
 */
export function mergeRichDeltaWithInlineOps(
  targetDelta: InlineModel,
  inlineOps: readonly SnapshotInlineDiffOp[],
): InlineModel {
  if (!inlineOps.length) {
    return targetDelta.map(cloneDeltaInsert);
  }

  const targetPlain = collectPlainText(targetDelta);
  const opsTargetPlain = collectTargetTextFromInlineOps(inlineOps);

  if (targetPlain !== opsTargetPlain) {
    const fallback: DeltaInsert[] = [];
    for (const op of inlineOps) {
      if (!op.text) continue;
      if (op.type === 'EQUAL') {
        fallback.push({insert: op.text});
      } else {
        fallback.push({
          insert: op.text,
          attributes: withRevisionAttrs(undefined, op.type === 'INSERT' ? 'insert' : 'delete'),
        });
      }
    }
    for (const item of targetDelta) {
      if (typeof item.insert !== 'string') {
        fallback.push(cloneDeltaInsert(item));
      }
    }
    return fallback;
  }

  const result: DeltaInsert[] = [];
  let deltaIdx = 0;
  let charOffset = 0;

  const flushLeadingEmbeds = (): void => {
    while (deltaIdx < targetDelta.length) {
      const current = targetDelta[deltaIdx]!;
      if (typeof current.insert === 'string') {
        if (charOffset >= current.insert.length) {
          deltaIdx += 1;
          charOffset = 0;
          continue;
        }
        break;
      }
      result.push(cloneDeltaInsert(current));
      deltaIdx += 1;
      charOffset = 0;
    }
  };

  const pushRun = (
    text: string,
    baseAttrs: DeltaInsert['attributes'],
    kind: 'insert' | 'delete' | null,
  ): void => {
    if (!text) return;
    const attrs = withRevisionAttrs(baseAttrs, kind);
    result.push(attrs ? {insert: text, attributes: attrs} : {insert: text});
  };

  for (const op of inlineOps) {
    if (!op.text) continue;
    if (op.type === 'DELETE') {
      flushLeadingEmbeds();
      pushRun(op.text, undefined, 'delete');
      continue;
    }

    let remaining = op.text.length;
    const kind = op.type === 'INSERT' ? 'insert' : null;
    while (remaining > 0) {
      flushLeadingEmbeds();
      if (deltaIdx >= targetDelta.length) break;
      const current = targetDelta[deltaIdx]!;
      if (typeof current.insert !== 'string') continue;
      const available = current.insert.length - charOffset;
      const take = Math.min(remaining, available);
      const slice = current.insert.slice(charOffset, charOffset + take);
      pushRun(slice, current.attributes, kind);
      charOffset += take;
      remaining -= take;
      if (charOffset >= current.insert.length) {
        deltaIdx += 1;
        charOffset = 0;
      }
    }
  }

  flushLeadingEmbeds();
  return result;
}

function buildDeletedTextDelta(ops: readonly SnapshotInlineDiffOp[]): InlineModel {
  const result: DeltaInsert[] = [];
  for (const op of ops) {
    if (!op.text) continue;
    result.push({
      insert: op.text,
      attributes: withRevisionAttrs(undefined, 'delete'),
    });
  }
  return result;
}

function extractDeletedExcerpt(entry: SnapshotBlockDiffEntry): string {
  return entry.inlineOps
    .map(op => op.text)
    .join('')
    .trim();
}

function collectSubtreeDeletedExcerpt(
  entry: SnapshotBlockDiffEntry,
  deletedChildrenByParent: ReadonlyMap<string, readonly SnapshotBlockDiffEntry[]>,
  seen: Set<string> = new Set(),
): string {
  if (seen.has(entry.blockId)) return '';
  seen.add(entry.blockId);
  const parts: string[] = [];
  const own = extractDeletedExcerpt(entry);
  if (own) parts.push(own);
  for (const child of deletedChildrenByParent.get(entry.blockId) ?? []) {
    const childText = collectSubtreeDeletedExcerpt(child, deletedChildrenByParent, seen);
    if (childText) parts.push(childText);
  }
  return parts.join(' ').trim();
}

function markSubtreeVisited(
  entry: SnapshotBlockDiffEntry,
  deletedChildrenByParent: ReadonlyMap<string, readonly SnapshotBlockDiffEntry[]>,
  visited: Set<string>,
): void {
  visited.add(entry.blockId);
  for (const child of deletedChildrenByParent.get(entry.blockId) ?? []) {
    if (!visited.has(child.blockId)) {
      markSubtreeVisited(child, deletedChildrenByParent, visited);
    }
  }
}

function buildPlaceholderParagraphSnapshot(
  entry: SnapshotBlockDiffEntry,
  excerpt: string,
  formatDeletedTitle: (flavour: string) => string,
): BlockSnapshot {
  const title = formatDeletedTitle(entry.flavour);
  const trimmedExcerpt = excerpt.length > 160 ? `${excerpt.slice(0, 160)}…` : excerpt;
  const label = trimmedExcerpt ? `${title}：${trimmedExcerpt}` : title;
  return {
    id: entry.blockId,
    flavour: 'paragraph',
    nodeType: BlockNodeType.editable,
    props: {},
    meta: {
      [SNAPSHOT_DIFF_META_DELETED]: true,
      [SNAPSHOT_DIFF_META_DELETED_FLAVOUR]: entry.flavour,
      ...(trimmedExcerpt ? {[SNAPSHOT_DIFF_META_EXCERPT]: trimmedExcerpt} : {}),
    },
    children: [
      {
        insert: label,
        attributes: withRevisionAttrs(undefined, 'delete'),
      },
    ],
  };
}

function resolveTableColumnCount(tableNode: BlockSnapshot): number {
  const colWidths = tableNode.props['colWidths'];
  if (Array.isArray(colWidths) && colWidths.length > 0) {
    return colWidths.length;
  }
  if (!isContainerSnapshot(tableNode)) return 1;
  let maxCols = 1;
  for (const row of tableNode.children) {
    if (!isContainerSnapshot(row)) continue;
    let cols = 0;
    for (const cell of row.children) {
      const span = Number(cell.props['colspan'] ?? cell.props['colSpan'] ?? 1);
      cols += Number.isFinite(span) && span > 0 ? span : 1;
    }
    if (cols > maxCols) maxCols = cols;
  }
  return maxCols;
}

function buildDeletedSyntheticSnapshot(
  entry: SnapshotBlockDiffEntry,
  deletedChildrenByParent: ReadonlyMap<string, readonly SnapshotBlockDiffEntry[]>,
  visited: Set<string>,
  strategy: SnapshotDiffDeletedVoidStrategy,
  formatDeletedTitle: (flavour: string) => string,
  tableColumnCount = 1,
): BlockSnapshot {
  visited.add(entry.blockId);
  const childEntries = deletedChildrenByParent.get(entry.blockId) ?? [];
  const excerpt = extractDeletedExcerpt(entry);
  const meta: BlockSnapshot['meta'] = {
    [SNAPSHOT_DIFF_META_DELETED]: true,
    ...(excerpt ? {[SNAPSHOT_DIFF_META_EXCERPT]: excerpt} : {}),
  };

  if (strategy === 'placeholder-paragraph') {
    if (entry.flavour === 'table-row') {
      const rowExcerpt = collectSubtreeDeletedExcerpt(entry, deletedChildrenByParent);
      markSubtreeVisited(entry, deletedChildrenByParent, visited);
      const cellParagraph = buildPlaceholderParagraphSnapshot(
        {...entry, blockId: `${entry.blockId}__del_p`},
        rowExcerpt,
        formatDeletedTitle,
      );
      return {
        id: entry.blockId,
        flavour: 'table-row',
        nodeType: BlockNodeType.block,
        props: {},
        meta,
        children: [
          {
            id: `${entry.blockId}__del_cell`,
            flavour: 'table-cell',
            nodeType: BlockNodeType.block,
            props: {colspan: Math.max(1, tableColumnCount), rowspan: 1},
            meta: {[SNAPSHOT_DIFF_META_DELETED]: true},
            children: [cellParagraph],
          },
        ],
      };
    }

    if (childEntries.length > 0 && DOC_SAFE_DELETED_CONTAINER_FLAVOURS.has(entry.flavour)) {
      const children: BlockSnapshot[] = [];
      for (const child of childEntries) {
        if (visited.has(child.blockId)) continue;
        children.push(
          buildDeletedSyntheticSnapshot(
            child,
            deletedChildrenByParent,
            visited,
            strategy,
            formatDeletedTitle,
          ),
        );
      }
      return {
        id: entry.blockId,
        flavour: entry.flavour,
        nodeType: BlockNodeType.block,
        props: {},
        meta,
        children,
      };
    }

    if (entry.inlineOps.length > 0 && DOC_SAFE_DELETED_EDITABLE_FLAVOURS.has(entry.flavour)) {
      const props = entry.flavour === 'todo'
        ? {checked: 0}
        : entry.flavour === 'code'
          ? {lang: 'PlainText'}
          : {};
      return {
        id: entry.blockId,
        flavour: entry.flavour,
        nodeType: BlockNodeType.editable,
        props,
        meta,
        children: buildDeletedTextDelta(entry.inlineOps),
      };
    }

    const subtreeExcerpt = collectSubtreeDeletedExcerpt(entry, deletedChildrenByParent);
    markSubtreeVisited(entry, deletedChildrenByParent, visited);
    return buildPlaceholderParagraphSnapshot(entry, subtreeExcerpt, formatDeletedTitle);
  }

  // 默认 'synthetic-void' 策略（面向 SnapshotRenderEngine + 幽灵卡渲染器）
  if (childEntries.length > 0 || CONTAINER_FLAVOURS.has(entry.flavour)) {
    const children: BlockSnapshot[] = [];
    for (const child of childEntries) {
      if (visited.has(child.blockId)) continue;
      children.push(
        buildDeletedSyntheticSnapshot(
          child,
          deletedChildrenByParent,
          visited,
          strategy,
          formatDeletedTitle,
        ),
      );
    }
    return {
      id: entry.blockId,
      flavour: entry.flavour,
      nodeType: BlockNodeType.block,
      props: {},
      meta,
      children,
    };
  }

  if (entry.inlineOps.length > 0 && EDITABLE_FLAVOURS.has(entry.flavour)) {
    return {
      id: entry.blockId,
      flavour: entry.flavour,
      nodeType: BlockNodeType.editable,
      props: entry.flavour === 'todo' ? {checked: 0} : {},
      meta,
      children: buildDeletedTextDelta(entry.inlineOps),
    };
  }

  return {
    id: entry.blockId,
    flavour: entry.flavour,
    nodeType: BlockNodeType.void,
    props: {},
    meta,
    children: [],
  };
}

function spliceDeletedEntriesIntoChildren(
  children: BlockSnapshot[],
  deletedEntries: readonly SnapshotBlockDiffEntry[],
  deletedChildrenByParent: ReadonlyMap<string, readonly SnapshotBlockDiffEntry[]>,
  visited: Set<string>,
  strategy: SnapshotDiffDeletedVoidStrategy,
  formatDeletedTitle: (flavour: string) => string,
  tableColumnCount = 1,
): void {
  if (!deletedEntries.length) return;
  const buildSynthetic = (entry: SnapshotBlockDiffEntry): BlockSnapshot =>
    buildDeletedSyntheticSnapshot(
      entry,
      deletedChildrenByParent,
      visited,
      strategy,
      formatDeletedTitle,
      tableColumnCount,
    );
  const remaining = [...deletedEntries];
  let progressed = true;

  while (remaining.length > 0 && progressed) {
    progressed = false;
    for (let i = 0; i < remaining.length; ) {
      const entry = remaining[i]!;
      if (visited.has(entry.blockId)) {
        remaining.splice(i, 1);
        continue;
      }
      if (!entry.afterBlockId) {
        children.unshift(buildSynthetic(entry));
        remaining.splice(i, 1);
        progressed = true;
        continue;
      }
      const anchorIdx = children.findIndex(item => item.id === entry.afterBlockId);
      if (anchorIdx >= 0) {
        children.splice(anchorIdx + 1, 0, buildSynthetic(entry));
        remaining.splice(i, 1);
        progressed = true;
        continue;
      }
      i += 1;
    }
  }

  for (const entry of remaining) {
    if (!visited.has(entry.blockId)) {
      children.push(buildSynthetic(entry));
    }
  }
}

/**
 * 纯函数投影引擎（零 DOM / 零 Angular / 零 Yjs，纯 Node.js 可运行）：
 * 将目标 `BlockSnapshot` 与块级差异列表 `entries` 合并为一棵同时兼容
 * **只读 `BlockCraftDoc`** 与 **`@ccc/blockcraft/snapshot-viewer`** 的只读快照树。
 *
 * 1. `MODIFIED` 可编辑块：双指针融合 `inlineOps`，注入与实时修订模式共享的 `a:data-bc-revision-state="pending"` + `a:data-bc-revision-kind="insert" | "delete"`；
 * 2. `DELETED` 块与嵌套删除子树：按 `(parentId, afterBlockId)` 拓扑回插到对应容器位置；
 *    可通过 `options.deletedVoidStrategy` 在 `'synthetic-void'`（静态 SnapshotViewer）与 `'placeholder-paragraph'`（只读 BlockCraftDoc 安全占位）之间切换；
 * 3. `ADDED` / `MOVED` / `REPLACED` 块：保留原快照内容，由 DOM 装饰阶段挂载块级修订与差异标记；
 * 4. 深度优先生成与文档阅读顺序一致且不重复的变更块 ID 序列 `orderedChangeIds`。
 */
export function projectBlockSnapshotDiff(
  targetSnapshot: BlockSnapshot,
  entries: readonly SnapshotBlockDiffEntry[],
  options: SnapshotDiffProjectionOptions = {},
): SnapshotDiffProjectionResult {
  const strategy: SnapshotDiffDeletedVoidStrategy = options.deletedVoidStrategy ?? 'synthetic-void';
  const formatDeletedTitle = options.formatDeletedBlockTitle ?? defaultFormatDeletedFlavourTitle;

  const cloned = cloneSnapshot(targetSnapshot);
  const blockDiffs = new Map<string, SnapshotBlockDiffEntry>();
  const deletedByParent = new Map<string, SnapshotBlockDiffEntry[]>();
  const deletedIds = new Set<string>();
  let hasEmbeddedSubdocs = false;

  for (const entry of entries) {
    blockDiffs.set(entry.blockId, entry);
    if (EMBEDDED_SUBDOC_FLAVOURS.has(entry.flavour)) {
      hasEmbeddedSubdocs = true;
    }
    if (entry.op === 'DELETED') {
      deletedIds.add(entry.blockId);
      const parentKey = entry.parentId ?? cloned.id;
      const bucket = deletedByParent.get(parentKey);
      if (bucket) {
        bucket.push(entry);
      } else {
        deletedByParent.set(parentKey, [entry]);
      }
    }
  }

  const visitedDeleted = new Set<string>();
  const presentIds = new Set<string>();

  const transformNode = (node: BlockSnapshot): void => {
    presentIds.add(node.id);
    if (EMBEDDED_SUBDOC_FLAVOURS.has(node.flavour)) {
      hasEmbeddedSubdocs = true;
    }

    const diff = blockDiffs.get(node.id);
    if (diff?.op === 'MODIFIED' && isEditableSnapshot(node) && diff.inlineOps.length > 0) {
      node.children = mergeRichDeltaWithInlineOps(node.children, diff.inlineOps);
    }

    if (isContainerSnapshot(node)) {
      for (const child of node.children) {
        transformNode(child);
      }
      const deletedChildren = deletedByParent.get(node.id);
      if (deletedChildren?.length) {
        const tableColumnCount = node.flavour === 'table' ? resolveTableColumnCount(node) : 1;
        spliceDeletedEntriesIntoChildren(
          node.children,
          deletedChildren,
          deletedByParent,
          visitedDeleted,
          strategy,
          formatDeletedTitle,
          tableColumnCount,
        );
      }
    }
  };

  transformNode(cloned);

  // 处理父容器未出现在目标快照中的孤立顶层删除块（按阅读顺序归并到根容器末尾）
  if (isContainerSnapshot(cloned)) {
    const orphanDeleted: SnapshotBlockDiffEntry[] = [];
    for (const [parentKey, list] of deletedByParent) {
      if (presentIds.has(parentKey) || deletedIds.has(parentKey)) continue;
      for (const entry of list) {
        if (!visitedDeleted.has(entry.blockId)) {
          orphanDeleted.push(entry);
        }
      }
    }
    if (orphanDeleted.length > 0) {
      spliceDeletedEntriesIntoChildren(
        cloned.children,
        orphanDeleted,
        deletedByParent,
        visitedDeleted,
        strategy,
        formatDeletedTitle,
      );
    }
  }

  // 按文档阅读顺序生成跳转锚点；被删除父容器的子块跳过重复计数，同时收集占位段落 ID
  const orderedChangeIds: string[] = [];
  const placeholderBlockIds = new Set<string>();
  const collectOrderedChanges = (node: BlockSnapshot, insideDeletedSubtree: boolean): void => {
    const diff = blockDiffs.get(node.id);
    const isDeletedNode = diff?.op === 'DELETED';
    if (node.meta[SNAPSHOT_DIFF_META_DELETED_FLAVOUR]) {
      placeholderBlockIds.add(node.id);
    }
    if (diff && !insideDeletedSubtree) {
      orderedChangeIds.push(node.id);
    }
    if (isContainerSnapshot(node)) {
      const nextInsideDeleted = insideDeletedSubtree || isDeletedNode;
      for (const child of node.children) {
        collectOrderedChanges(child, nextInsideDeleted);
      }
    }
  };
  collectOrderedChanges(cloned, false);

  return {
    snapshot: cloned,
    blockDiffs,
    orderedChangeIds,
    placeholderBlockIds,
    hasEmbeddedSubdocs,
  };
}
