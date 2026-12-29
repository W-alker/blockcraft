import {describe, expect, it} from 'vitest';
import {
  BlockNodeType,
  INLINE_REVISION_ATTRS,
  type BlockSnapshot,
  type InlineModel,
} from '@ccc/blockcraft/framework/model';
import {
  BC_REVISION_KIND_ATTR_KEY,
  BC_REVISION_STATE_ATTR_KEY,
  SNAPSHOT_DIFF_META_DELETED,
  SNAPSHOT_DIFF_META_DELETED_FLAVOUR,
  attachSnapshotDiffDecorator,
  createSnapshotDiffBlockRenderers,
  createSnapshotDiffViewer,
  decorateSnapshotDiffDom,
  defaultFormatSnapshotPropChange,
  mergeRichDeltaWithInlineOps,
  projectBlockSnapshotDiff,
  type SnapshotBlockDiffEntry,
} from './index';

function makeRoot(id: string, children: BlockSnapshot[]): BlockSnapshot {
  return {
    id,
    flavour: 'root',
    nodeType: BlockNodeType.root,
    props: {},
    meta: {},
    children,
  };
}

function makeParagraph(id: string, delta: InlineModel): BlockSnapshot {
  return {
    id,
    flavour: 'paragraph',
    nodeType: BlockNodeType.editable,
    props: {},
    meta: {},
    children: delta,
  };
}

describe('@ccc/blockcraft/snapshot-diff', () => {
  it('双指针融合保留富文本样式，并注入与实时修订模式共享的 INLINE_REVISION_ATTRS', () => {
    expect(BC_REVISION_STATE_ATTR_KEY).toBe(INLINE_REVISION_ATTRS.state);
    expect(BC_REVISION_KIND_ATTR_KEY).toBe(INLINE_REVISION_ATTRS.kind);

    const delta: InlineModel = [
      {insert: '本次升级 '},
      {insert: '冷热分离方案', attributes: {'a:bold': true}},
      {insert: ' 已落地。'},
    ];
    const merged = mergeRichDeltaWithInlineOps(delta, [
      {type: 'EQUAL', text: '本次升级 '},
      {type: 'DELETE', text: '旧方案'},
      {type: 'INSERT', text: '冷热分离'},
      {type: 'EQUAL', text: '方案 已落地。'},
    ]);

    const delRun = merged.find(
      item => typeof item.insert === 'string' && item.attributes?.[BC_REVISION_KIND_ATTR_KEY] === 'delete',
    );
    const insRun = merged.find(
      item => typeof item.insert === 'string' && item.attributes?.[BC_REVISION_KIND_ATTR_KEY] === 'insert',
    );
    const unchangedBold = merged.find(
      item => item.insert === '方案' && item.attributes?.['a:bold'] === true,
    );

    expect(delRun?.insert).toBe('旧方案');
    expect(delRun?.attributes?.[BC_REVISION_STATE_ATTR_KEY]).toBe('pending');
    expect(insRun?.insert).toBe('冷热分离');
    expect(insRun?.attributes?.[BC_REVISION_STATE_ATTR_KEY]).toBe('pending');
    expect(insRun?.attributes?.['a:bold']).toBe(true);
    expect(unchangedBold).toBeTruthy();
  });

  it('行内嵌入导致文本长度不一致时优雅降级并保留嵌入节点', () => {
    const delta: InlineModel = [
      {insert: '审阅人：'},
      {insert: {mention: '程旭'}, attributes: {'d:mentionId': 'u1'}},
      {insert: ' 通过'},
    ];
    const merged = mergeRichDeltaWithInlineOps(delta, [
      {type: 'EQUAL', text: '审阅人：@程旭 '},
      {type: 'DELETE', text: '驳回'},
      {type: 'INSERT', text: '通过'},
    ]);

    expect(merged.some(item => typeof item.insert === 'object' && 'mention' in item.insert)).toBe(true);
    expect(merged.some(item => item.attributes?.[BC_REVISION_KIND_ATTR_KEY] === 'delete')).toBe(true);
    expect(merged.some(item => item.attributes?.[BC_REVISION_KIND_ATTR_KEY] === 'insert')).toBe(true);
  });

  it('按 afterBlockId 拓扑回插删除块与嵌套删除子树，并在 placeholder-paragraph 策略下安全替换非文本删除块', () => {
    const target = makeRoot('doc-1', [
      makeParagraph('p1', [{insert: '第一段'}]),
      makeParagraph('p3', [{insert: '新增段落'}]),
    ]);
    const entries: SnapshotBlockDiffEntry[] = [
      {
        blockId: 'p3',
        parentId: 'doc-1',
        flavour: 'paragraph',
        op: 'ADDED',
        afterBlockId: 'p1',
        inlineOps: [{type: 'INSERT', text: '新增段落'}],
        propChanges: [],
      },
      {
        blockId: 'p2',
        parentId: 'doc-1',
        flavour: 'paragraph',
        op: 'DELETED',
        afterBlockId: 'p1',
        inlineOps: [{type: 'DELETE', text: '被删段落'}],
        propChanges: [],
      },
      {
        blockId: 'callout-del',
        parentId: 'doc-1',
        flavour: 'callout',
        op: 'DELETED',
        afterBlockId: 'p2',
        inlineOps: [],
        propChanges: [],
      },
      {
        blockId: 'callout-child',
        parentId: 'callout-del',
        flavour: 'paragraph',
        op: 'DELETED',
        afterBlockId: null,
        inlineOps: [{type: 'DELETE', text: '被删高亮块正文'}],
        propChanges: [],
      },
      {
        blockId: 'embed-1',
        parentId: 'doc-1',
        flavour: 'embed-mindmap',
        op: 'DELETED',
        afterBlockId: 'p3',
        inlineOps: [],
        propChanges: [],
      },
    ];

    const projected = projectBlockSnapshotDiff(target, entries, {
      deletedVoidStrategy: 'placeholder-paragraph',
    });
    const rootChildren = projected.snapshot.children as BlockSnapshot[];
    expect(rootChildren.map(c => c.id)).toEqual(['p1', 'p2', 'callout-del', 'p3', 'embed-1']);
    expect(projected.orderedChangeIds).toEqual(['p2', 'callout-del', 'p3', 'embed-1']);
    expect(projected.hasEmbeddedSubdocs).toBe(true);
    expect(rootChildren[1]?.meta[SNAPSHOT_DIFF_META_DELETED]).toBe(true);

    // 无原始 props 的已删思维导图块转为安全 paragraph 占位，绝不触发业务块挂载报错
    const embedPlaceholder = rootChildren[4]!;
    expect(embedPlaceholder.flavour).toBe('paragraph');
    expect(embedPlaceholder.nodeType).toBe(BlockNodeType.editable);
    expect(embedPlaceholder.meta[SNAPSHOT_DIFF_META_DELETED_FLAVOUR]).toBe('embed-mindmap');
    expect(projected.placeholderBlockIds.has('embed-1')).toBe(true);
  });

  it('placeholder-paragraph 策略下已删除表格行自动按父表格列数生成 colspan', () => {
    const table: BlockSnapshot = {
      id: 'tbl-1',
      flavour: 'table',
      nodeType: BlockNodeType.block,
      props: {colWidths: [120, 120, 120]},
      meta: {},
      children: [
        {
          id: 'row-1',
          flavour: 'table-row',
          nodeType: BlockNodeType.block,
          props: {},
          meta: {},
          children: [
            {id: 'c1', flavour: 'table-cell', nodeType: BlockNodeType.block, props: {colspan: 1, rowspan: 1}, meta: {}, children: [makeParagraph('cp1', [{insert: 'A'}])]},
            {id: 'c2', flavour: 'table-cell', nodeType: BlockNodeType.block, props: {colspan: 1, rowspan: 1}, meta: {}, children: [makeParagraph('cp2', [{insert: 'B'}])]},
            {id: 'c3', flavour: 'table-cell', nodeType: BlockNodeType.block, props: {colspan: 1, rowspan: 1}, meta: {}, children: [makeParagraph('cp3', [{insert: 'C'}])]},
          ],
        },
      ],
    };
    const projected = projectBlockSnapshotDiff(
      makeRoot('doc-tbl', [table]),
      [
        {
          blockId: 'row-del',
          parentId: 'tbl-1',
          flavour: 'table-row',
          op: 'DELETED',
          afterBlockId: 'row-1',
          inlineOps: [],
          propChanges: [],
        },
        {
          blockId: 'row-del-p',
          parentId: 'row-del',
          flavour: 'paragraph',
          op: 'DELETED',
          afterBlockId: null,
          inlineOps: [{type: 'DELETE', text: '旧行摘要'}],
          propChanges: [],
        },
      ],
      {deletedVoidStrategy: 'placeholder-paragraph'},
    );
    const outTable = (projected.snapshot.children as BlockSnapshot[])[0]!;
    const outRows = outTable.children as BlockSnapshot[];
    expect(outRows.map(r => r.id)).toEqual(['row-1', 'row-del']);
    const delCell = (outRows[1]!.children as BlockSnapshot[])[0]!;
    expect(delCell.flavour).toBe('table-cell');
    expect(delCell.props['colspan']).toBe(3);
    expect(delCell.props['rowspan']).toBe(1);
  });

  it('通过 createSnapshotDiffViewer 挂载完整 DOM，复用原生 data-bc-revision-* 并支持 diff / clean 切换与焦点定位', () => {
    const container = document.createElement('div');
    document.body.append(container);

    const target = makeRoot('doc-dom', [
      makeParagraph('p-mod', [
        {insert: '标题 '},
        {insert: '新版内容', attributes: {'a:bold': true}},
      ]),
      makeParagraph('p-add', [{insert: '新增段落'}]),
      {
        id: 'todo-1',
        flavour: 'todo',
        nodeType: BlockNodeType.editable,
        props: {checked: 1},
        meta: {},
        children: [{insert: '完成联调'}],
      },
      {
        id: 'code-1',
        flavour: 'code',
        nodeType: BlockNodeType.editable,
        props: {lang: 'TypeScript'},
        meta: {},
        children: [{insert: 'const limit = 20;'}],
      },
    ]);

    const entries: SnapshotBlockDiffEntry[] = [
      {
        blockId: 'p-mod',
        parentId: 'doc-dom',
        flavour: 'paragraph',
        op: 'MODIFIED',
        afterBlockId: null,
        inlineOps: [
          {type: 'EQUAL', text: '标题 '},
          {type: 'DELETE', text: '旧版'},
          {type: 'INSERT', text: '新版'},
          {type: 'EQUAL', text: '内容'},
        ],
        propChanges: [],
      },
      {
        blockId: 'p-del',
        parentId: 'doc-dom',
        flavour: 'paragraph',
        op: 'DELETED',
        afterBlockId: 'p-mod',
        inlineOps: [{type: 'DELETE', text: '整段删除'}],
        propChanges: [],
      },
      {
        blockId: 'p-add',
        parentId: 'doc-dom',
        flavour: 'paragraph',
        op: 'ADDED',
        afterBlockId: 'p-mod',
        inlineOps: [{type: 'INSERT', text: '新增段落'}],
        propChanges: [],
      },
      {
        blockId: 'todo-1',
        parentId: 'doc-dom',
        flavour: 'todo',
        op: 'MODIFIED',
        afterBlockId: 'p-add',
        inlineOps: [],
        propChanges: [{key: 'checked', beforeValue: '0', afterValue: '1'}],
      },
      {
        blockId: 'code-1',
        parentId: 'doc-dom',
        flavour: 'code',
        op: 'MODIFIED',
        afterBlockId: 'todo-1',
        inlineOps: [
          {type: 'EQUAL', text: 'const limit = '},
          {type: 'DELETE', text: '1'},
          {type: 'INSERT', text: '20'},
          {type: 'EQUAL', text: ';'},
        ],
        propChanges: [],
      },
    ];

    const viewer = createSnapshotDiffViewer({container});
    try {
      const res = viewer.render({targetSnapshot: target, entries, viewMode: 'diff'});
      expect(res.mountedChangeIds).toEqual(['p-mod', 'p-del', 'p-add', 'todo-1', 'code-1']);

      const modIns = container.querySelector(
        '[data-block-id="p-mod"] c-element[data-bc-revision-state="pending"][data-bc-revision-kind="insert"]',
      );
      const modDel = container.querySelector(
        '[data-block-id="p-mod"] c-element[data-bc-revision-state="pending"][data-bc-revision-kind="delete"]',
      );
      expect(modIns?.textContent).toBe('新版');
      expect(modDel?.textContent).toBe('旧版');

      const addedEl = container.querySelector('[data-block-id="p-add"]');
      expect(addedEl?.getAttribute('data-bc-revision-state')).toBe('pending');
      expect(addedEl?.getAttribute('data-bc-revision-kind')).toBe('insert');

      const deletedEl = container.querySelector('[data-block-id="p-del"]');
      expect(deletedEl?.getAttribute('data-bc-revision-state')).toBe('pending');
      expect(deletedEl?.getAttribute('data-bc-revision-kind')).toBe('delete');

      const modEl = container.querySelector('[data-block-id="p-mod"]');
      expect(modEl?.getAttribute('data-bc-revision-state')).toBe('pending');
      expect(modEl?.getAttribute('data-bc-revision-kind')).toBe('modify');

      const propPill = container.querySelector('[data-block-id="todo-1"] .bc-revision-pill--prop');
      expect(propPill?.textContent).toBe('待办已完成');

      // 重复调用 decorateSnapshotDiffDom 保持幂等，不重复追加微胶囊
      decorateSnapshotDiffDom(container, res.blockDiffs);
      expect(container.querySelectorAll('[data-block-id="todo-1"] .bc-revision-meta').length).toBe(1);

      const codeEl = container.querySelector('[data-block-id="code-1"].bc-snapshot-diff-code');
      expect(codeEl?.querySelector('[data-bc-revision-kind="insert"]')?.textContent).toBe('20');
      expect(codeEl?.querySelector('[data-bc-revision-kind="delete"]')?.textContent).toBe('1');

      const activeEl = viewer.setActiveBlock('code-1', false);
      expect(activeEl?.getAttribute('data-bc-revision-active')).toBe('true');

      const cleanRes = viewer.setViewMode('clean');
      expect(cleanRes?.mountedChangeIds).toEqual([]);
      expect(container.querySelector('[data-block-id="p-del"]')).toBeNull();
      expect(container.querySelector('[data-bc-revision-state="pending"]')).toBeNull();
    } finally {
      viewer.destroy();
      container.remove();
    }
  });

  it('attachSnapshotDiffDecorator 支持虚拟滚动延迟挂载块自动补标与恢复聚焦环', () => {
    const host = document.createElement('div');
    document.body.append(host);
    const diffMap = new Map<string, SnapshotBlockDiffEntry>([
      [
        'lazy-todo',
        {
          blockId: 'lazy-todo',
          parentId: 'root',
          flavour: 'todo',
          op: 'MODIFIED',
          afterBlockId: null,
          inlineOps: [],
          propChanges: [{key: 'checked', beforeValue: '0', afterValue: '1'}],
        },
      ],
    ]);

    const viewListeners: Array<() => void> = [];
    const handle = attachSnapshotDiffDecorator(host, diffMap, {
      observeMutations: false,
      subscribeViewChange: listener => {
        viewListeners.push(listener);
        return () => {
          const idx = viewListeners.indexOf(listener);
          if (idx >= 0) viewListeners.splice(idx, 1);
        };
      },
    });

    try {
      // 目标块未挂载时先记住 activeBlockId
      expect(handle.setActiveBlock('lazy-todo', false)).toBeNull();

      // 模拟虚拟滚动滚入并挂载该块
      const lazyEl = document.createElement('div');
      lazyEl.dataset['blockId'] = 'lazy-todo';
      host.append(lazyEl);
      for (const fn of viewListeners) fn();
      handle.refresh();

      expect(lazyEl.getAttribute('data-bc-revision-state')).toBe('pending');
      expect(lazyEl.getAttribute('data-bc-revision-kind')).toBe('modify');
      expect(lazyEl.getAttribute('data-bc-revision-active')).toBe('true');
      expect(lazyEl.querySelectorAll('.bc-revision-pill--prop').length).toBe(1);
    } finally {
      handle.destroy();
      host.remove();
    }
  });

  it('专用渲染器正确处理 DELETED 表格行与非文本幽灵卡，且默认属性格式化覆盖常见属性', () => {
    const entries: SnapshotBlockDiffEntry[] = [
      {
        blockId: 'row-del',
        parentId: 'table-1',
        flavour: 'table-row',
        op: 'DELETED',
        afterBlockId: null,
        inlineOps: [{type: 'DELETE', text: '旧行数据'}],
        propChanges: [],
      },
      {
        blockId: 'img-del',
        parentId: 'doc-1',
        flavour: 'image',
        op: 'DELETED',
        afterBlockId: null,
        inlineOps: [],
        propChanges: [],
      },
    ];
    const diffMap = new Map(entries.map(e => [e.blockId, e]));
    const renderers = createSnapshotDiffBlockRenderers(diffMap);

    const rowSnap: BlockSnapshot = {
      id: 'row-del',
      flavour: 'table-row',
      nodeType: BlockNodeType.block,
      props: {},
      meta: {[SNAPSHOT_DIFF_META_DELETED]: true, __bcSnapshotDiffExcerpt: '旧行数据'},
      children: [],
    };
    const imgSnap: BlockSnapshot = {
      id: 'img-del',
      flavour: 'image',
      nodeType: BlockNodeType.void,
      props: {},
      meta: {[SNAPSHOT_DIFF_META_DELETED]: true},
      children: [],
    };

    const rowRenderer = renderers.find(r => r.canRender(rowSnap));
    const imgRenderer = renderers.find(r => r.canRender(imgSnap));
    expect(rowRenderer?.render({} as never, rowSnap).element.tagName).toBe('TR');
    expect(imgRenderer?.render({} as never, imgSnap).element.textContent).toContain('已删除图片');
    expect(defaultFormatSnapshotPropChange({key: 'heading', beforeValue: '0', afterValue: '2'})).toBe('转为标题 H2');
  });
});
