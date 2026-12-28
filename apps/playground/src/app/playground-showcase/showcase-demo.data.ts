import {
  BlockquoteBlockSchema,
  BulletBlockSchema,
  CalloutBlockSchema,
  CodeBlockSchema,
  ColumnBlockSchema,
  ColumnsBlockSchema,
  DividerBlockSchema,
  FormulaBlockSchema,
  MermaidBlockSchema,
  OrderedBlockSchema,
  ParagraphBlockSchema,
  RootBlockSchema,
  TableBlockSchema,
  TodoBlockSchema,
  type IBlockSnapshot,
} from '@ccc/blockcraft';

const SHOWCASE_ROOT_ID = 'blockcraft-showcase-root';

const assignStableShowcaseIds = (block: IBlockSnapshot, path: readonly number[] = []) => {
  if (path.length) block.id = `showcase-${path.join('-')}`;
  if (block.nodeType !== 'block' && block.nodeType !== 'root') return;
  (block.children as IBlockSnapshot[]).forEach((child, index) => {
    assignStableShowcaseIds(child, [...path, index]);
  });
};

export function createShowcaseSnapshot(): IBlockSnapshot {
  const heroTitle = ParagraphBlockSchema.createSnapshot(
    [{ insert: 'BlockCraft Interactive Playground' }],
    { heading: 1 },
  );

  const heroIntro = ParagraphBlockSchema.createSnapshot([
    { insert: '基于 ' },
    { insert: 'Angular 22 (Zoneless)', attributes: { 'a:bold': true } },
    { insert: ' 与 ' },
    { insert: 'Yjs CRDT', attributes: { 'a:bold': true } },
    { insert: ' 构建的现代块级协同富文本编辑框架。支持行内代码 ' },
    { insert: 'createBundledEditorCapabilities()', attributes: { 'a:code': true } },
    { insert: '、实时选区模型、提及 ' },
    { insert: { mention: 'BlockCraft Team' }, attributes: { mentionId: 'team_bc', mentionType: 'user' } },
    { insert: ' 以及行内公式 ' },
    { insert: { latex: 'E = mc^2' } },
    { insert: '。' },
  ]);

  const tipCallout = CalloutBlockSchema.createSnapshot();
  tipCallout.props = {
    ...tipCallout.props,
    prefix: '✦',
    color: 'var(--bc-color)',
    backColor: 'var(--bc-active-color-lighter)',
    borderColor: 'var(--bc-border-color)',
  };
  tipCallout.children = [
    ParagraphBlockSchema.createSnapshot([
      { insert: '快速上手提示：', attributes: { 'a:bold': true } },
      { insert: '在正文输入 ' },
      { insert: '/', attributes: { 'a:code': true } },
      { insert: ' 唤起块命令菜单，拖动左侧块抓手排序；打开右侧「检视台」可实时联动查看 ' },
      { insert: 'Block 树 / Snapshot JSON / 双向 Markdown / 选区模型', attributes: { 'a:bold': true } },
      { insert: '。' },
    ]),
  ] as never;

  const h2Layout = ParagraphBlockSchema.createSnapshot(
    [{ insert: '多栏排版与任务清单' }],
    { heading: 2 },
  );

  const todo1 = TodoBlockSchema.createSnapshot('全 Zoneless 架构（162/162 组件 OnPush，零 zone.js）');
  todo1.props = { ...todo1.props, checked: 1 };
  const todo2 = TodoBlockSchema.createSnapshot('零框架独立子包（adapters / snapshot-viewer / markdown-stream）');
  todo2.props = { ...todo2.props, checked: 1 };
  const todo3 = TodoBlockSchema.createSnapshot('点击右侧「树结构」任意节点，可直接在画布定位选中对应块');

  const leftCol = ColumnBlockSchema.createSnapshot([
    ParagraphBlockSchema.createSnapshot([{ insert: '架构特性', attributes: { 'a:bold': true } }]),
    BulletBlockSchema.createSnapshot('Y.Doc / Y.Map / Y.Text 唯一事实源'),
    BulletBlockSchema.createSnapshot('可控 Blot 行内树 + 中文 IME 状态机'),
    BulletBlockSchema.createSnapshot('实时分页布局与大文档虚拟渲染'),
  ]);

  const rightCol = ColumnBlockSchema.createSnapshot([
    ParagraphBlockSchema.createSnapshot([{ insert: '体验检查表', attributes: { 'a:bold': true } }]),
    todo1,
    todo2,
    todo3,
  ]);

  const columns = ColumnsBlockSchema.createSnapshot(2);
  columns.children = [leftCol, rightCol] as never;
  columns.props = { ...columns.props, columnCount: 2, columnWidths: [48, 52] };

  const h2Table = ParagraphBlockSchema.createSnapshot(
    [{ insert: '独立子包与运行时矩阵' }],
    { heading: 2 },
  );

  const matrixTable = TableBlockSchema.createSnapshot(4, 4, [
    ['子入口', '核心职责', '框架依赖', '适用场景'],
    ['@ccc/blockcraft', '完整块级协同编辑器', 'Angular 20–22 + Yjs', '知识库、在线文档、模板设计'],
    ['.../adapters', 'HTML / MD / DOCX 双向转换', '零 Angular / 零 Yjs', 'Node.js ETL、数据导入导出'],
    ['.../markdown-stream', '前缀冻结流式 Markdown 渲染', '纯 DOM（零框架）', 'AI 对话流式富文本输出'],
  ]);

  const h2Code = ParagraphBlockSchema.createSnapshot(
    [{ insert: 'Shiki 增量高亮与 Mermaid 架构图' }],
    { heading: 2 },
  );

  const codeBlock = CodeBlockSchema.createSnapshot([
    {
      insert:
        "import { BlockCraftDoc, createBundledEditorCapabilities } from '@ccc/blockcraft';\n\n" +
        'const capabilities = createBundledEditorCapabilities();\n' +
        'const doc = new BlockCraftDoc({\n' +
        '  yDoc,\n' +
        '  schemas: capabilities.schemas,\n' +
        '  embeds: capabilities.embeds,\n' +
        '  plugins: capabilities.plugins,\n' +
        '  injector,\n' +
        "  interaction: { experience: 'mixed' },\n" +
        '});',
    },
  ]);
  codeBlock.props = {
    ...codeBlock.props,
    lang: 'TypeScript',
    blockName: 'setup-editor.ts',
  };

  const mermaidBlock = MermaidBlockSchema.createSnapshot(
    'graph',
    `flowchart LR
  YDoc[Yjs CRDT Store] --> CRUD[DocCRUD / Chain]
  CRUD --> Tree[Angular Block Tree]
  CRUD --> Blot[Blot InlineRuntime]
  YDoc --> Snapshot[Snapshot Viewer]
  YDoc --> Adapter[HTML / Markdown Adapters]`,
  );

  const h2Formula = ParagraphBlockSchema.createSnapshot(
    [{ insert: '公式、引用与有序步骤' }],
    { heading: 2 },
  );

  const formula = FormulaBlockSchema.createSnapshot('\\int_{0}^{\\infty} e^{-x^2}\\,dx = \\frac{\\sqrt{\\pi}}{2}');
  const quote = BlockquoteBlockSchema.createSnapshot(
    '好的开源 Playground 不只是按钮集合，而是让开发者在 30 秒内看见数据模型、排版能力与实时同步的透明窗口。',
  );
  const steps = [
    OrderedBlockSchema.createSnapshot('在当前画布中直接编辑文字、切换表格、勾选待办项或切到「分页」视图。'),
    OrderedBlockSchema.createSnapshot('切换顶部「快照预览」或「流式 Markdown」，体验零编辑器运行时的渲染子包。'),
    OrderedBlockSchema.createSnapshot('在右侧「检视台 → Markdown」直接改写 Markdown 并回写到画布。'),
  ];

  const root = RootBlockSchema.createSnapshot(SHOWCASE_ROOT_ID, [
    heroTitle,
    heroIntro,
    tipCallout,
    h2Layout,
    columns,
    h2Table,
    matrixTable,
    h2Code,
    codeBlock,
    mermaidBlock,
    h2Formula,
    formula,
    quote,
    ...steps,
    DividerBlockSchema.createSnapshot(),
    ParagraphBlockSchema.createSnapshot('在这里继续输入，体验 `/` 斜杠菜单、快捷键与实时检视联动…'),
  ]);

  assignStableShowcaseIds(root);
  return root;
}

export function createBlankSnapshot(): IBlockSnapshot {
  const root = RootBlockSchema.createSnapshot(SHOWCASE_ROOT_ID, [
    ParagraphBlockSchema.createSnapshot([{ insert: '未命名文档' }], { heading: 1 }),
    ParagraphBlockSchema.createSnapshot('输入 / 唤起命令菜单，或直接开始写作…'),
  ]);
  assignStableShowcaseIds(root);
  return root;
}

export const SHOWCASE_STREAM_MARKDOWN = `# BlockCraft Streaming Markdown

这段内容通过 **@ccc/blockcraft/markdown-stream** 逐片流式渲染——**零 Angular、零 Yjs、纯 DOM 前缀冻结**。

## 核心优势
- **前缀冻结**：稳定块不再反复重建 DOM，长对话零闪烁
- **浅层补丁**：列表、表格与段落增量更新
- **开箱即用**：内置 GFM 表格、任务清单、代码高亮、KaTeX 公式与 Mermaid 图表

## 检查清单
- [x] 纯 DOM 渲染引擎
- [x] AST 增量 Diff
- [ ] 支持更多自定义容器指令

\`\`\`ts
import { createMarkdownStreamViewer } from '@ccc/blockcraft/markdown-stream';

const viewer = createMarkdownStreamViewer({ container: hostElement });
viewer.append('# Hello Streaming World\\n');
viewer.finish();
\`\`\`

| 子包 | 体积策略 | 运行环境 |
| --- | --- | --- |
| \`adapters\` | 零重依赖 | Node.js / Browser |
| \`snapshot-viewer\` | 纯 DOM | React / Vue / Vanilla |
| \`markdown-stream\` | 节流高亮 | AI 对话流式气泡 |

$$
f(x) = \\sum_{n=0}^{\\infty} \\frac{f^{(n)}(a)}{n!}(x - a)^n
$$

:::bc-callout
流式解析与编辑器 Markdown 导入共享同一套 \`BUNDLED_ADAPTER_REGISTRY\`，保证所见即所存。
:::
`;
