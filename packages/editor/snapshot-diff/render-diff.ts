import {BlockNodeType, type BlockSnapshot} from '@ccc/blockcraft/framework/model';
import type {SnapshotBlockRenderer} from '@ccc/blockcraft/snapshot-viewer';
import {
  SNAPSHOT_DIFF_META_DELETED,
  SNAPSHOT_DIFF_META_EXCERPT,
  defaultFormatDeletedFlavourTitle,
  toRevisionPresentationKind,
} from './project-snapshot-diff';
import type {
  SnapshotBlockDiffEntry,
  SnapshotBlockDiffOp,
  SnapshotBlockPropDiff,
  SnapshotDiffDecorateOptions,
  SnapshotDiffDecoratorHandle,
  SnapshotDiffDecoratorOptions,
  SnapshotDiffRendererOptions,
} from './types';

const DEFAULT_OP_BADGE_LABELS: Readonly<Partial<Record<SnapshotBlockDiffOp, string>>> = {
  ADDED: '新增块',
  DELETED: '已删除',
  MOVED: '已移动',
  REPLACED: '大幅替换',
};

export function defaultFormatSnapshotPropChange(change: SnapshotBlockPropDiff): string {
  switch (change.key) {
    case 'checked':
      return change.afterValue === '1' || change.afterValue === 'true'
        ? '待办已完成'
        : '待办取消完成';
    case 'heading': {
      const after = change.afterValue && change.afterValue !== '0'
        ? `标题 H${change.afterValue}`
        : '正文';
      return `转为${after}`;
    }
    case 'lang':
      return `语言: ${change.afterValue || 'PlainText'}`;
    case 'textAlign':
      return `对齐: ${change.afterValue || 'left'}`;
    case 'depth':
      return `缩进层级 ${change.afterValue ?? '0'}`;
    case 'backColor':
    case 'color':
      return '样式配色调整';
    default:
      return change.afterValue
        ? `${change.key} → ${change.afterValue}`
        : `变更属性 ${change.key}`;
  }
}

function defaultFormatBlockOpBadge(
  op: SnapshotBlockDiffOp,
  entry: SnapshotBlockDiffEntry,
): string | null {
  const label = DEFAULT_OP_BADGE_LABELS[op];
  if (!label || op === 'DELETED') return null;
  if (op === 'ADDED' && entry.inlineOps.length > 0) return null;
  return label;
}

/**
 * 为静态 `SnapshotRenderEngine` 提供高优先级自定义 Diff 块渲染器，
 * 复用统一 `data-bc-revision-state="pending"` 与 `data-bc-revision-kind="insert" | "delete"` 属性契约：
 * 1. `MODIFIED` 代码块：静态渲染含行内修订标注的源码，防止 Shiki 异步高亮覆写行内 Diff；
 * 2. `DELETED` 表格行：渲染合法 `<tr class="bc-snapshot-diff-deleted-row"><td colspan="99">`，防破坏 `<table>` 列对齐；
 * 3. `DELETED` 非文本/空容器幽灵块：渲染红色虚线删除占位卡。
 */
export function createSnapshotDiffBlockRenderers(
  blockDiffs: ReadonlyMap<string, SnapshotBlockDiffEntry>,
  options: SnapshotDiffRendererOptions = {},
): SnapshotBlockRenderer[] {
  const codeBlockLabel = options.codeBlockLabel ?? '代码块';
  const formatDeletedTitle = options.formatDeletedBlockTitle ?? defaultFormatDeletedFlavourTitle;
  const formatDeletedTableRow = options.formatDeletedTableRowText
    ?? ((excerpt: string) => (excerpt ? `已删除表格行：${excerpt}` : '已删除表格行'));

  const modifiedCodeRenderer: SnapshotBlockRenderer = {
    canRender: (snapshot: BlockSnapshot): boolean => {
      if (snapshot.flavour !== 'code') return false;
      const diff = blockDiffs.get(snapshot.id);
      return diff?.op === 'MODIFIED' && diff.inlineOps.length > 0;
    },
    render: (_ctx, snapshot) => {
      const diff = blockDiffs.get(snapshot.id)!;
      const wrapper = document.createElement('div');
      wrapper.dataset['blockId'] = snapshot.id;
      wrapper.dataset['nodeType'] = `${snapshot.nodeType}`;
      wrapper.className = 'bc-snapshot-block code-block bc-flavour-code bc-snapshot-diff-code';

      const lang = typeof snapshot.props['lang'] === 'string' && snapshot.props['lang'].trim()
        ? snapshot.props['lang'].trim()
        : 'PlainText';
      const header = document.createElement('div');
      header.className = 'bc-snapshot-diff-code__header';
      const labelEl = document.createElement('span');
      labelEl.textContent = codeBlockLabel;
      const langEl = document.createElement('span');
      langEl.className = 'bc-snapshot-diff-code__lang';
      langEl.textContent = lang;
      header.append(labelEl, langEl);

      const pre = document.createElement('pre');
      pre.className = 'bc-snapshot-diff-code__pre';
      const code = document.createElement('code');
      for (const op of diff.inlineOps) {
        if (!op.text) continue;
        if (op.type === 'EQUAL') {
          code.append(document.createTextNode(op.text));
        } else {
          const span = document.createElement('span');
          span.dataset['bcRevisionState'] = 'pending';
          span.dataset['bcRevisionKind'] = op.type === 'INSERT' ? 'insert' : 'delete';
          span.textContent = op.text;
          code.append(span);
        }
      }
      pre.append(code);
      wrapper.append(header, pre);
      return {element: wrapper};
    },
  };

  const deletedTableRowRenderer: SnapshotBlockRenderer = {
    canRender: (snapshot: BlockSnapshot): boolean =>
      snapshot.flavour === 'table-row' && Boolean(snapshot.meta[SNAPSHOT_DIFF_META_DELETED]),
    render: (_ctx, snapshot) => {
      const tr = document.createElement('tr');
      tr.dataset['blockId'] = snapshot.id;
      tr.dataset['nodeType'] = `${snapshot.nodeType}`;
      tr.className = 'bc-snapshot-block table-row-block bc-snapshot-diff-deleted-row';
      const td = document.createElement('td');
      td.colSpan = 99;
      td.className = 'bc-snapshot-diff-deleted-row__cell';
      const excerpt = typeof snapshot.meta[SNAPSHOT_DIFF_META_EXCERPT] === 'string'
        ? snapshot.meta[SNAPSHOT_DIFF_META_EXCERPT].trim()
        : '';
      td.textContent = formatDeletedTableRow(excerpt);
      tr.append(td);
      return {element: tr};
    },
  };

  const deletedGhostCardRenderer: SnapshotBlockRenderer = {
    canRender: (snapshot: BlockSnapshot): boolean => {
      if (!snapshot.meta[SNAPSHOT_DIFF_META_DELETED]) return false;
      if (snapshot.nodeType === BlockNodeType.editable) return false;
      if (snapshot.nodeType === BlockNodeType.block && snapshot.children.length > 0) {
        return false;
      }
      return true;
    },
    render: (_ctx, snapshot) => {
      const el = document.createElement('div');
      el.dataset['blockId'] = snapshot.id;
      el.dataset['nodeType'] = `${snapshot.nodeType}`;
      el.className = 'bc-snapshot-block bc-snapshot-diff-deleted-card';
      const title = document.createElement('span');
      title.className = 'bc-snapshot-diff-deleted-card__title';
      title.textContent = formatDeletedTitle(snapshot.flavour);
      el.append(title);

      const excerpt = typeof snapshot.meta[SNAPSHOT_DIFF_META_EXCERPT] === 'string'
        ? snapshot.meta[SNAPSHOT_DIFF_META_EXCERPT].trim()
        : '';
      if (excerpt) {
        const sub = document.createElement('span');
        sub.className = 'bc-snapshot-diff-deleted-card__excerpt';
        sub.textContent = excerpt.length > 160 ? `${excerpt.slice(0, 160)}…` : excerpt;
        el.append(sub);
      }
      return {element: el};
    },
  };

  return [modifiedCodeRenderer, deletedTableRowRenderer, deletedGhostCardRenderer];
}

export function findSnapshotDiffBlockElement(
  hostEl: HTMLElement,
  blockId: string,
): HTMLElement | null {
  const escaped = typeof CSS !== 'undefined' && typeof CSS.escape === 'function'
    ? CSS.escape(blockId)
    : blockId.replace(/["\\]/g, '\\$&');
  return hostEl.querySelector<HTMLElement>(`[data-block-id="${escaped}"]`);
}

function hasDirectMetaBar(el: HTMLElement): boolean {
  for (let child = el.firstElementChild; child; child = child.nextElementSibling) {
    if (child.classList.contains('bc-revision-meta')) return true;
  }
  return false;
}

/**
 * 幂等地为已挂载的快照或只读 `BlockCraftDoc` DOM 补齐统一修订呈现：
 * - 静态 `SnapshotRenderEngine`（`attributesOwnedByHost !== true`）：在块宿主上设置统一
 *   `data-bc-revision-state="pending"`、`data-bc-revision-kind="insert|delete|modify|move|replace"`
 *   与可选 `data-bc-revision-placeholder="true"`；
 * - 只读 `BlockCraftDoc`（`attributesOwnedByHost: true`）：`data-bc-revision-*` 已由
 *   `BaseBlockComponent` + `doc.revisions.setExternalPresentation(...)` 原生驱动，
 *   此处只幂等附加 `.bc-revision-meta` 属性变更微胶囊（水平 flex 块自动行尾落胶囊）。
 */
export function decorateSnapshotDiffDom(
  hostEl: HTMLElement,
  blockDiffs: ReadonlyMap<string, SnapshotBlockDiffEntry>,
  options: SnapshotDiffDecorateOptions = {},
  placeholderBlockIds?: ReadonlySet<string>,
): void {
  const ownerDoc = hostEl.ownerDocument;
  const formatProp = options.formatPropChange ?? defaultFormatSnapshotPropChange;
  const formatOpBadge = options.formatBlockOpBadge ?? defaultFormatBlockOpBadge;
  const attributesOwnedByHost = Boolean(options.attributesOwnedByHost);

  for (const [blockId, entry] of blockDiffs) {
    const el = findSnapshotDiffBlockElement(hostEl, blockId);
    if (!el) continue;

    if (!attributesOwnedByHost) {
      el.setAttribute('data-bc-revision-state', 'pending');
      el.setAttribute('data-bc-revision-kind', toRevisionPresentationKind(entry.op));
      if (placeholderBlockIds?.has(blockId)) {
        el.setAttribute('data-bc-revision-placeholder', 'true');
      }
    }

    const tag = el.tagName.toLowerCase();
    if (tag === 'tr' || tag === 'td' || tag === 'th') continue;
    if (hasDirectMetaBar(el)) continue;

    const pills: Array<{text: string; variant: string}> = [];
    const opBadge = formatOpBadge(entry.op, entry);
    if (opBadge) {
      pills.push({text: opBadge, variant: toRevisionPresentationKind(entry.op)});
    }
    for (const prop of entry.propChanges) {
      const text = formatProp(prop, entry);
      if (text) {
        pills.push({text, variant: 'prop'});
      }
    }
    if (!pills.length) continue;

    const bar = ownerDoc.createElement('div');
    const style = ownerDoc.defaultView?.getComputedStyle(el);
    const isHorizontalFlex = Boolean(
      style?.display.includes('flex') && (style.flexDirection || 'row').startsWith('row'),
    );
    bar.className = isHorizontalFlex
      ? 'bc-revision-meta bc-revision-meta--trailing'
      : 'bc-revision-meta';

    for (const pill of pills) {
      const span = ownerDoc.createElement('span');
      span.className = `bc-revision-pill bc-revision-pill--${pill.variant}`;
      span.textContent = pill.text;
      bar.append(span);
    }

    if (isHorizontalFlex) {
      el.append(bar);
    } else {
      el.prepend(bar);
    }
  }
}

function scrollIntoViewIfRequested(
  target: HTMLElement | null,
  scrollOptions: ScrollIntoViewOptions | false,
): HTMLElement | null {
  if (target && scrollOptions !== false && typeof target.scrollIntoView === 'function') {
    target.scrollIntoView(scrollOptions);
  }
  return target;
}

/** 静态快照场景下高亮并可选滚动定位到指定变更块（统一使用 `data-bc-revision-active="true"`）。 */
export function setSnapshotDiffActiveBlock(
  hostEl: HTMLElement,
  blockId: string | null,
  scrollOptions: ScrollIntoViewOptions | false = {behavior: 'smooth', block: 'center'},
): HTMLElement | null {
  const prev = hostEl.querySelectorAll<HTMLElement>('[data-bc-revision-active="true"]');
  for (const node of prev) {
    node.removeAttribute('data-bc-revision-active');
  }
  if (!blockId) return null;
  const target = findSnapshotDiffBlockElement(hostEl, blockId);
  if (!target) return null;
  target.setAttribute('data-bc-revision-active', 'true');
  return scrollIntoViewIfRequested(target, scrollOptions);
}

/**
 * 面向只读 `BlockCraftDoc`（支持虚拟滚动）的零框架 Diff DOM 增量装饰器：
 * - 初次挂载即刻执行幂等 `decorateSnapshotDiffDom`；
 * - 监听 `subscribeViewChange`（例如 `doc.virtualization.viewChange$`）或 DOM 节点挂载变化，
 *   合帧增量补标刚滚入视口的变更块微胶囊；
 * - 当 `attributesOwnedByHost: true` 时，`data-bc-revision-*` 与 `data-bc-revision-active` 由
 *   `DocumentRevisionManager` + `BaseBlockComponent` 原生接管，零宿主绑定冲突；
 * - `destroy()` 清理全部订阅、观察器与未执行帧回调。
 */
export function attachSnapshotDiffDecorator(
  hostEl: HTMLElement,
  blockDiffs: ReadonlyMap<string, SnapshotBlockDiffEntry>,
  options: SnapshotDiffDecoratorOptions = {},
): SnapshotDiffDecoratorHandle {
  let destroyed = false;
  let activeBlockId: string | null = null;
  let rafId = 0;
  const attributesOwnedByHost = Boolean(options.attributesOwnedByHost);

  const applyAll = (): void => {
    if (destroyed) return;
    decorateSnapshotDiffDom(hostEl, blockDiffs, options, options.placeholderBlockIds);
    if (!attributesOwnedByHost && activeBlockId) {
      setSnapshotDiffActiveBlock(hostEl, activeBlockId, false);
    }
  };

  const scheduleRefresh = (): void => {
    if (destroyed || rafId) return;
    const raf = hostEl.ownerDocument.defaultView?.requestAnimationFrame;
    if (typeof raf === 'function') {
      rafId = raf(() => {
        rafId = 0;
        applyAll();
      });
    } else {
      applyAll();
    }
  };

  applyAll();

  const unsubscribeView = options.subscribeViewChange?.(scheduleRefresh);

  let observer: MutationObserver | null = null;
  if (options.observeMutations !== false && typeof MutationObserver !== 'undefined') {
    observer = new MutationObserver(records => {
      for (const rec of records) {
        if (rec.addedNodes.length > 0) {
          scheduleRefresh();
          return;
        }
      }
    });
    observer.observe(hostEl, {childList: true, subtree: true});
  }

  return {
    refresh(): void {
      applyAll();
    },
    setActiveBlock(
      blockId: string | null,
      scrollOptions: ScrollIntoViewOptions | false = {behavior: 'smooth', block: 'center'},
    ): HTMLElement | null {
      activeBlockId = blockId;
      if (destroyed) return null;
      if (attributesOwnedByHost) {
        return blockId
          ? scrollIntoViewIfRequested(findSnapshotDiffBlockElement(hostEl, blockId), scrollOptions)
          : null;
      }
      return setSnapshotDiffActiveBlock(hostEl, blockId, scrollOptions);
    },
    destroy(): void {
      if (destroyed) return;
      destroyed = true;
      if (rafId) {
        hostEl.ownerDocument.defaultView?.cancelAnimationFrame?.(rafId);
        rafId = 0;
      }
      unsubscribeView?.();
      observer?.disconnect();
      observer = null;
      activeBlockId = null;
    },
  };
}
