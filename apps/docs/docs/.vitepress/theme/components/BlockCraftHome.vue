<script setup lang="ts">
import { computed, ref } from 'vue';
import { withBase } from 'vitepress';

const props = defineProps<{
  lang: 'zh' | 'en';
}>();

type SpecimenTab = 'ime' | 'pagination' | 'diff';
type CodeTab = 'stream' | 'host';

const activeSpecimen = ref<SpecimenTab>('ime');
const activeCode = ref<CodeTab>('stream');
const copied = ref(false);
const diffAccepted = ref(false);

const copy = computed(() => {
  if (props.lang === 'zh') {
    return {
      heroLine1: '可控、可扩展的',
      heroAccent: '块级协同',
      heroLine2: '编辑框架。',
      heroLead:
        '面向 Angular 20–22 全 Zoneless 架构与 Yjs CRDT 构建。自研可控 ScrollBlot 与中文 IME 状态机、实时 A4 分页排版、35+ 内置块，以及零框架独立流式子包。',
      primaryCta: '快速开始',
      primaryLink: '/zh/guide/getting-started',
      secondaryCta: '核心架构深潜',
      secondaryLink: '/zh/guide/architecture',
      tertiaryCta: '零框架独立子包',
      tertiaryLink: '/zh/standalone/overview',
      specimenTabs: [
        { id: 'ime' as SpecimenTab, label: '行内 & 中文 IME' },
        { id: 'pagination' as SpecimenTab, label: '实时分页 A4' },
        { id: 'diff' as SpecimenTab, label: 'AI 修订 Diff' },
      ],
      specimenImePrefix: '行内公式 ',
      specimenImeFormula: 'E = mc²',
      specimenImeMid: '、',
      specimenImeToken: 'Y.Text',
      specimenImeSuffix: ' 与中文输入法光标确定性对齐。',
      specimenImeComposition: '拼音 kuai → 块级协同',
      specimenImeFoot: 'SCROLLBLOT · COMPOSITIONSESSION · ZERO DRIFT',
      specimenPageHeader: 'A4 · 720PX · 实时分页流',
      specimenPageTitle: '多页文档自动断页与虚拟视口',
      specimenPageBody: '长文档由虚拟滚动按视口装配块实例，同时保持页眉页脚、合并单元格表格与 PDF 导出精确对齐。',
      specimenPageBreak: '分页线 · PAGE 01 → PAGE 02',
      specimenPageNext: '续页块节点延续 Yjs 相对锚点，多人光标跨页不漂移。',
      specimenPageFoot: 'VIRTUAL RENDERING · LIVE PAGINATION · PDF',
      specimenDiffTitle: 'Schema 校验受控修订',
      specimenDiffOld: '使用原生 contenteditable 直接修改 DOM 节点。',
      specimenDiffNew: '所有行内与块级变更经 InputTransformer 拦截并写入 Y.Doc 事务。',
      specimenDiffAction: diffAccepted.value ? '已接受修订 · 撤销演示' : '接受此条修订',
      specimenDiffState: diffAccepted.value ? 'APPLIED TO Y.DOC' : 'PENDING REVIEW',
      specimenDiffFoot: '@CCC/BLOCKCRAFT-AGENT · REVISION DIFF',
      ledgerHeading: '架构规格',
      ledgerRows: [
        { key: 'Angular 20–22', value: '162/162 OnPush · 0 zone.js' },
        { key: 'Yjs CRDT 协同', value: 'Y.Doc · RelativePosition' },
        { key: '内置块与对象', value: '35+ Blocks · 111 Shapes' },
        { key: '零框架子包', value: 'adapters · viewer · stream' },
        { key: '质量门禁', value: '650+ Unit · 200+ E2E · 9 项' },
      ],
      ledgerFoot: 'PURE SUBPATHS · ZERO ANGULAR LOCK-IN',
      codeTabs: [
        { id: 'stream' as CodeTab, label: '流式 Markdown' },
        { id: 'host' as CodeTab, label: 'Angular 宿主' },
      ],
      codeFootStream: 'DOM ONLY · PREFIX-FROZEN STREAM',
      codeFootHost: 'ZONELESS DI · ONPUSH NATIVE',
      copyLabel: '复制代码',
      copiedLabel: '已复制',
      streamCode: `import {
  createMarkdownStreamViewer,
} from '@ccc/blockcraft/markdown-stream';

const viewer = createMarkdownStreamViewer({
  container,
});
viewer.append('# 发布摘要\\n- **全 Zoneless**');
viewer.finish();`,
      hostCode: `import {
  provideZonelessChangeDetection,
} from '@angular/core';
import {
  provideBlockCraft,
  provideBlockCraftIcons,
} from '@ccc/blockcraft';

bootstrapApplication(AppComponent, {
  providers: [
    provideZonelessChangeDetection(),
    provideBlockCraft({ fileService }),
    provideBlockCraftIcons(),
  ],
});`,
      stackHeading: '四层解耦的编辑器架构',
      stackDesc: '每一层都有清晰的领域边界与自动化门禁检查，不依赖浏览器原生 contenteditable 猜测行为。',
      stackLinkText: '阅读完整架构深潜',
      stackLink: '/zh/guide/architecture',
      stackLayers: [
        {
          index: 'L1',
          name: 'Yjs CRDT 数据与事务层',
          detail: '以 Y.Doc / Y.Map / Y.Array / Y.Text 作为唯一事实源，统一本地与远端协同写入、Undo 选区快照与 RelativePosition 锚点。',
          symbol: 'DocCRUD · DocChain',
          link: '/zh/guide/collaboration',
        },
        {
          index: 'L2',
          name: 'ScrollBlot 与中文 IME 引擎',
          detail: '可控行内 Blot 树搭配确定性 CompositionSession 状态机，从根源消除 CJK 输入法断词、光标跳变与属性错位。',
          symbol: 'InlineRuntime · InputTransformer',
          link: '/zh/guide/architecture',
        },
        {
          index: 'L3',
          name: '35+ 块组件、实时分页与虚拟滚动',
          detail: '162/162 组件全量 OnPush 且零 zone.js。覆盖合并单元格表格、Shiki 代码块、KaTeX、Mermaid、111 种形状与环绕对象。',
          symbol: 'BaseBlockComponent · VirtualDoc',
          link: '/zh/guide/blocks-and-plugins',
        },
        {
          index: 'L4',
          name: 'AI Document Agent 与随包技能库',
          detail: '提供 Schema 校验的受控编辑与 Revision Diff 审阅能力，并将 L0 / L1 / L2 框架知识库随 npm 包一同分发给 AI 编程助手。',
          symbol: '@ccc/blockcraft-agent · ai-skills',
          link: '/zh/ai/overview',
        },
      ],
      subpathHeading: '零框架独立子包矩阵',
      subpathDesc:
        '无需引入 Angular 或 Yjs，即可在 React、Vue、原生 DOM 或纯 Node.js 管线中复用 BlockCraft 的转换器、只读渲染器与 AI 流式 Markdown 视图。',
      subpathCta: '查看独立子包文档',
      subpathLink: '/zh/standalone/overview',
      subpathCols: ['入口路径', '核心职责', '运行时依赖', '适用场景'],
      subpathRows: [
        {
          pkg: '@ccc/blockcraft',
          role: '完整块级协同编辑器与五档体验能力包',
          deps: 'Angular 20–22 · Yjs',
          scene: '知识库、在线文档、模板排版',
          link: '/zh/guide/getting-started',
        },
        {
          pkg: '@ccc/blockcraft/adapters',
          role: 'HTML / Markdown ↔ Snapshot 双向转换',
          deps: '零框架 · 纯 TS',
          scene: '导入导出、服务端 ETL、测试夹具',
          link: '/zh/standalone/overview',
        },
        {
          pkg: '@ccc/blockcraft/snapshot-viewer',
          role: '轻量级文档快照只读渲染器',
          deps: '仅 DOM · 零 Angular',
          scene: '分享页、历史版本对比、归档预览',
          link: '/zh/standalone/overview',
        },
        {
          pkg: '@ccc/blockcraft/markdown-stream',
          role: '前缀冻结与浅层 patch 流式渲染器',
          deps: '仅 DOM · 零 Angular',
          scene: 'AI 对话输出、实时报告生成',
          link: '/zh/standalone/overview',
        },
        {
          pkg: '@ccc/blockcraft-agent',
          role: '受控文档 Agent 与 Revision Diff 审阅',
          deps: 'BlockCraft Schema',
          scene: 'AI 写作、结构化审校与批注',
          link: '/zh/ai/overview',
        },
      ],
      exitItems: [
        {
          title: '5 分钟完成宿主接入',
          desc: '通过 provideBlockCraft 装配文件服务、内置块与按需扩展插件。',
          action: '进入快速开始',
          link: '/zh/guide/getting-started',
        },
        {
          title: '定制你的 Block 与 Plugin',
          desc: '声明式 Schema、EditableBlockComponent 继承体系与快捷键装饰器。',
          action: '查看扩展开发指南',
          link: '/zh/extensibility/custom-block',
        },
        {
          title: '测试体系与开源工程门禁',
          desc: '9 项架构边界检查、650+ 单元测试、200+ Playwright E2E 与开源检查器。',
          action: '查看质量与门禁清单',
          link: '/zh/reference/testing-and-oss',
        },
      ],
      colophonLeft: 'BLOCKCRAFT · MIT 协议开源 · © 2024-present BlockCraft Contributors',
      colophonRight: 'ANGULAR 20–22 ZONELESS · YJS CRDT · AI-SKILLS L0–L2',
    };
  }

  return {
    heroLine1: 'Controllable, Extensible',
    heroAccent: 'Block Editor',
    heroLine2: 'Framework.',
    heroLead:
      'Built natively for Angular 20–22 Zoneless and Yjs CRDT. Controlled ScrollBlot & CJK IME text engine, live A4 pagination, 35+ blocks, and framework-free streaming subpaths.',
    primaryCta: 'Get Started',
    primaryLink: '/guide/getting-started',
    secondaryCta: 'Core Architecture',
    secondaryLink: '/guide/architecture',
    tertiaryCta: 'Standalone Subpaths',
    tertiaryLink: '/standalone/overview',
    specimenTabs: [
      { id: 'ime' as SpecimenTab, label: 'Inline & CJK IME' },
      { id: 'pagination' as SpecimenTab, label: 'Live A4 Pages' },
      { id: 'diff' as SpecimenTab, label: 'AI Revision Diff' },
    ],
    specimenImePrefix: 'Inline formula ',
    specimenImeFormula: 'E = mc²',
    specimenImeMid: ', ',
    specimenImeToken: 'Y.Text',
    specimenImeSuffix: ' and CJK IME caret stay deterministically aligned.',
    specimenImeComposition: 'IME kuai → 块级协同',
    specimenImeFoot: 'SCROLLBLOT · COMPOSITIONSESSION · ZERO DRIFT',
    specimenPageHeader: 'A4 · 720PX · LIVE PAGINATION',
    specimenPageTitle: 'Automatic page breaks with virtualized viewport',
    specimenPageBody:
      'Long documents mount only visible blocks while keeping headers, footers, merged-cell tables, and PDF export pixel-aligned.',
    specimenPageBreak: 'PAGE BREAK · PAGE 01 → PAGE 02',
    specimenPageNext: 'Continuation blocks preserve Yjs RelativePosition cursors across pages.',
    specimenPageFoot: 'VIRTUAL RENDERING · LIVE PAGINATION · PDF',
    specimenDiffTitle: 'Schema-validated agent patch',
    specimenDiffOld: 'Mutate DOM nodes directly through raw contenteditable.',
    specimenDiffNew: 'Intercept mutations via InputTransformer and commit through Y.Doc transactions.',
    specimenDiffAction: diffAccepted.value ? 'Revision applied · Reset demo' : 'Accept revision',
    specimenDiffState: diffAccepted.value ? 'APPLIED TO Y.DOC' : 'PENDING REVIEW',
    specimenDiffFoot: '@CCC/BLOCKCRAFT-AGENT · REVISION DIFF',
    ledgerHeading: 'ARCHITECTURE LEDGER',
    ledgerRows: [
      { key: 'Angular 20–22', value: '162/162 OnPush · 0 zone.js' },
      { key: 'Yjs CRDT', value: 'Y.Doc · RelativePosition' },
      { key: 'Block Suite', value: '35+ Blocks · 111 Shapes' },
      { key: 'Subpaths', value: 'adapters · viewer · stream' },
      { key: 'Verification', value: '650+ Unit · 200+ E2E · 9 Gates' },
    ],
    ledgerFoot: 'PURE SUBPATHS · ZERO ANGULAR LOCK-IN',
    codeTabs: [
      { id: 'stream' as CodeTab, label: 'Markdown Stream' },
      { id: 'host' as CodeTab, label: 'Angular Host' },
    ],
    codeFootStream: 'DOM ONLY · PREFIX-FROZEN STREAM',
    codeFootHost: 'ZONELESS DI · ONPUSH NATIVE',
    copyLabel: 'Copy',
    copiedLabel: 'Copied',
    streamCode: `import {
  createMarkdownStreamViewer,
} from '@ccc/blockcraft/markdown-stream';

const viewer = createMarkdownStreamViewer({
  container,
});
viewer.append('# Release\\n- **Zoneless**');
viewer.finish();`,
    hostCode: `import {
  provideZonelessChangeDetection,
} from '@angular/core';
import {
  provideBlockCraft,
  provideBlockCraftIcons,
} from '@ccc/blockcraft';

bootstrapApplication(AppComponent, {
  providers: [
    provideZonelessChangeDetection(),
    provideBlockCraft({ fileService }),
    provideBlockCraftIcons(),
  ],
});`,
    stackHeading: 'Four-Layer Decoupled Architecture',
    stackDesc:
      'Every domain boundary is enforced by automated gates—never trusting passive browser contenteditable mutations.',
    stackLinkText: 'Read architecture deep dive',
    stackLink: '/guide/architecture',
    stackLayers: [
      {
        index: 'L1',
        name: 'Yjs CRDT Data & Transaction Layer',
        detail:
          'Y.Doc, Y.Map, Y.Array, and Y.Text serve as the single source of truth for local/remote mutations, undo selection snapshots, and RelativePosition anchors.',
        symbol: 'DocCRUD · DocChain',
        link: '/guide/collaboration',
      },
      {
        index: 'L2',
        name: 'ScrollBlot & CJK IME Engine',
        detail:
          'Deterministic ScrollBlot inline tree paired with a strict CompositionSession state machine eliminates IME fragmentation and caret drift.',
        symbol: 'InlineRuntime · InputTransformer',
        link: '/guide/architecture',
      },
      {
        index: 'L3',
        name: '35+ Blocks, Live Pagination & Virtualization',
        detail:
          '162/162 OnPush components with zero zone.js. Merged-cell tables, Shiki code blocks, KaTeX, Mermaid, 111 geometric shapes, and floating wrap objects.',
        symbol: 'BaseBlockComponent · VirtualDoc',
        link: '/guide/blocks-and-plugins',
      },
      {
        index: 'L4',
        name: 'AI Document Agent & Bundled Skill Pack',
        detail:
          'Schema-validated agent edits with Revision Diff review, alongside L0 / L1 / L2 framework skills shipped directly inside the npm package.',
        symbol: '@ccc/blockcraft-agent · ai-skills',
        link: '/ai/overview',
      },
    ],
    subpathHeading: 'Zero-Framework Standalone Matrix',
    subpathDesc:
      'Reuse BlockCraft converters, readonly snapshot rendering, and streaming AI Markdown viewers in React, Vue, vanilla DOM, or Node.js—zero Angular or Yjs required.',
    subpathCta: 'Explore standalone subpaths',
    subpathLink: '/standalone/overview',
    subpathCols: ['Entrypoint', 'Responsibility', 'Runtime Deps', 'Use Cases'],
    subpathRows: [
      {
        pkg: '@ccc/blockcraft',
        role: 'Full collaborative block editor & 5-tier capability presets',
        deps: 'Angular 20–22 · Yjs',
        scene: 'Knowledge bases, collaborative docs, templates',
        link: '/guide/getting-started',
      },
      {
        pkg: '@ccc/blockcraft/adapters',
        role: 'Bidirectional HTML / Markdown ↔ Snapshot conversion',
        deps: 'Zero framework · Pure TS',
        scene: 'Import/export pipelines, server ETL, fixtures',
        link: '/standalone/overview',
      },
      {
        pkg: '@ccc/blockcraft/snapshot-viewer',
        role: 'Lightweight readonly document snapshot renderer',
        deps: 'DOM only · Zero Angular',
        scene: 'Shared previews, version archive views',
        link: '/standalone/overview',
      },
      {
        pkg: '@ccc/blockcraft/markdown-stream',
        role: 'Prefix-frozen shallow-patch AI Markdown streamer',
        deps: 'DOM only · Zero Angular',
        scene: 'LLM chat streams, live generated reports',
        link: '/standalone/overview',
      },
      {
        pkg: '@ccc/blockcraft-agent',
        role: 'Controlled document agent & Revision Diff review',
        deps: 'BlockCraft Schema',
        scene: 'AI drafting, structured editorial review',
        link: '/ai/overview',
      },
    ],
    exitItems: [
      {
        title: 'Integrate in Five Minutes',
        desc: 'Wire file services, built-in blocks, and plugin tiers with provideBlockCraft.',
        action: 'Read Getting Started',
        link: '/guide/getting-started',
      },
      {
        title: 'Author Custom Blocks & Plugins',
        desc: 'Declarative schemas, EditableBlockComponent inheritance, and hotkey decorators.',
        action: 'Open Extensibility Guide',
        link: '/extensibility/custom-block',
      },
      {
        title: 'Testing & Architecture Gates',
        desc: '9 automated boundary checks, 650+ unit tests, 200+ Playwright E2E, and OSS verifier.',
        action: 'View Quality Reference',
        link: '/reference/testing-and-oss',
      },
    ],
    colophonLeft: 'BLOCKCRAFT · MIT LICENSE · © 2024-present BlockCraft Contributors',
    colophonRight: 'ANGULAR 20–22 ZONELESS · YJS CRDT · AI-SKILLS L0–L2',
  };
});

const displayedCode = computed(() =>
  activeCode.value === 'stream' ? copy.value.streamCode : copy.value.hostCode,
);

async function copyCode() {
  try {
    await navigator.clipboard.writeText(displayedCode.value);
    copied.value = true;
    window.setTimeout(() => {
      copied.value = false;
    }, 1800);
  } catch {
    copied.value = false;
  }
}
</script>

<template>
  <div class="bc-specimen-home">
    <div class="bc-sheet">
      <!-- Band 1: Asymmetric 7:5 Swiss Hero -->
      <section class="bc-hero">
        <div class="bc-hero-title-col">
          <h1 class="bc-hero-title" :class="`is-${lang}`">
            {{ copy.heroLine1 }}<br />
            <span class="bc-hero-accent">{{ copy.heroAccent }}</span><template v-if="lang === 'en'"><br /></template>{{ copy.heroLine2.trim() }}
          </h1>
        </div>
        <div class="bc-hero-meta-col">
          <p class="bc-hero-lead">{{ copy.heroLead }}</p>
          <div class="bc-hero-actions">
            <a class="bc-btn bc-btn-primary" :href="withBase(copy.primaryLink)">
              <span>{{ copy.primaryCta }}</span>
              <svg class="bc-icon-svg" viewBox="0 0 16 16" fill="none" aria-hidden="true">
                <path d="M3 8h10M9 4l4 4-4 4" stroke="currentColor" stroke-width="1.5" stroke-linecap="square" />
              </svg>
            </a>
            <a class="bc-btn bc-btn-outline" :href="withBase(copy.secondaryLink)">
              {{ copy.secondaryCta }}
            </a>
            <a class="bc-inline-link" :href="withBase(copy.tertiaryLink)">
              {{ copy.tertiaryCta }}
            </a>
          </div>
        </div>
      </section>

      <!-- Band 2: Three-Column Unequal Live Specimen Table -->
      <section class="bc-specimen-grid" aria-label="Interactive framework specimen">
        <!-- Pane A: Interactive Engine Specimen -->
        <div class="bc-pane bc-pane-live">
          <div class="bc-pane-head">
            <div class="bc-tab-bar" role="tablist">
              <button
                v-for="tab in copy.specimenTabs"
                :key="tab.id"
                type="button"
                role="tab"
                class="bc-tab-btn"
                :class="{ 'is-active': activeSpecimen === tab.id }"
                :aria-selected="activeSpecimen === tab.id"
                @click="activeSpecimen = tab.id"
              >
                {{ tab.label }}
              </button>
            </div>
          </div>

          <div :key="activeSpecimen" class="bc-pane-body bc-specimen-enter">
            <div v-if="activeSpecimen === 'ime'" class="bc-sample-ime">
              <p class="bc-big-sample">
                {{ copy.specimenImePrefix }}<span class="bc-math-sample">{{ copy.specimenImeFormula }}</span>{{ copy.specimenImeMid }}<span class="bc-inline-token">{{ copy.specimenImeToken }}</span>{{ copy.specimenImeSuffix }}<span class="bc-caret" aria-hidden="true"></span>
              </p>
              <div class="bc-ime-strip">
                <span class="bc-ime-badge">IME</span>
                <span class="bc-ime-text">{{ copy.specimenImeComposition }}</span>
              </div>
            </div>

            <div v-else-if="activeSpecimen === 'pagination'" class="bc-sample-page">
              <div class="bc-mini-sheet">
                <div class="bc-mini-sheet-bar">
                  <span>{{ copy.specimenPageHeader }}</span>
                  <span>01 / 02</span>
                </div>
                <p class="bc-mini-sheet-title">{{ copy.specimenPageTitle }}</p>
                <p class="bc-mini-sheet-text">{{ copy.specimenPageBody }}</p>
              </div>
              <div class="bc-page-break-rule">
                <span>{{ copy.specimenPageBreak }}</span>
              </div>
              <div class="bc-mini-sheet bc-mini-sheet-next">
                <p class="bc-mini-sheet-text">{{ copy.specimenPageNext }}</p>
              </div>
            </div>

            <div v-else class="bc-sample-diff">
              <div class="bc-diff-header">
                <span class="bc-diff-title">{{ copy.specimenDiffTitle }}</span>
                <span class="bc-mono-tag" :class="{ 'is-applied': diffAccepted }">{{ copy.specimenDiffState }}</span>
              </div>
              <p v-if="!diffAccepted" class="bc-diff-line bc-diff-del">− {{ copy.specimenDiffOld }}</p>
              <p class="bc-diff-line" :class="diffAccepted ? 'bc-diff-final' : 'bc-diff-add'">
                {{ diffAccepted ? copy.specimenDiffNew : `+ ${copy.specimenDiffNew}` }}
              </p>
              <button type="button" class="bc-diff-btn" @click="diffAccepted = !diffAccepted">
                {{ copy.specimenDiffAction }}
              </button>
            </div>
          </div>

          <div class="bc-pane-foot bc-mono-meta">
            {{
              activeSpecimen === 'ime'
                ? copy.specimenImeFoot
                : activeSpecimen === 'pagination'
                  ? copy.specimenPageFoot
                  : copy.specimenDiffFoot
            }}
          </div>
        </div>

        <!-- Pane B: Verifiable Architecture Ledger -->
        <div class="bc-pane bc-pane-ledger">
          <div class="bc-pane-head">
            <span class="bc-mono-meta">{{ copy.ledgerHeading }}</span>
          </div>
          <dl class="bc-ledger-list">
            <div v-for="row in copy.ledgerRows" :key="row.key" class="bc-ledger-row">
              <dt>{{ row.key }}</dt>
              <dd>{{ row.value }}</dd>
            </div>
          </dl>
          <div class="bc-pane-foot bc-mono-meta">{{ copy.ledgerFoot }}</div>
        </div>

        <!-- Pane C: Carbon-Ink Dual-Tab Code Specimen -->
        <div class="bc-pane bc-pane-code">
          <div class="bc-pane-head bc-code-head">
            <div class="bc-tab-bar" role="tablist">
              <button
                v-for="tab in copy.codeTabs"
                :key="tab.id"
                type="button"
                role="tab"
                class="bc-tab-btn"
                :class="{ 'is-active': activeCode === tab.id }"
                :aria-selected="activeCode === tab.id"
                @click="activeCode = tab.id"
              >
                {{ tab.label }}
              </button>
            </div>
            <button type="button" class="bc-copy-btn" @click="copyCode">
              {{ copied ? copy.copiedLabel : copy.copyLabel }}
            </button>
          </div>
          <pre :key="activeCode" class="bc-code-slab bc-specimen-enter"><code>{{ displayedCode }}</code></pre>
          <div class="bc-pane-foot bc-mono-meta">
            {{ activeCode === 'stream' ? copy.codeFootStream : copy.codeFootHost }}
          </div>
        </div>
      </section>

      <!-- Band 3: Four-Layer Architectural Stack -->
      <section class="bc-section">
        <div class="bc-section-head">
          <div>
            <h2 class="bc-section-title">{{ copy.stackHeading }}</h2>
            <p class="bc-section-desc">{{ copy.stackDesc }}</p>
          </div>
          <a class="bc-inline-link" :href="withBase(copy.stackLink)">
            {{ copy.stackLinkText }} →
          </a>
        </div>

        <ol class="bc-stack-list">
          <li v-for="layer in copy.stackLayers" :key="layer.index" class="bc-stack-row">
            <a class="bc-stack-link" :href="withBase(layer.link)">
              <span class="bc-stack-index">{{ layer.index }}</span>
              <span class="bc-stack-name">{{ layer.name }}</span>
              <span class="bc-stack-detail">{{ layer.detail }}</span>
              <span class="bc-stack-symbol">
                <span>{{ layer.symbol }}</span>
                <svg class="bc-icon-svg" viewBox="0 0 16 16" fill="none" aria-hidden="true">
                  <path d="M4 12L12 4M6 4h6v6" stroke="currentColor" stroke-width="1.5" stroke-linecap="square" />
                </svg>
              </span>
            </a>
          </li>
        </ol>
      </section>

      <!-- Band 4: Zero-Framework Subpackages Matrix -->
      <section class="bc-section bc-subpath-section">
        <div class="bc-subpath-intro">
          <h2 class="bc-section-title">{{ copy.subpathHeading }}</h2>
          <p class="bc-section-desc">{{ copy.subpathDesc }}</p>
          <a class="bc-btn bc-btn-outline bc-subpath-btn" :href="withBase(copy.subpathLink)">
            {{ copy.subpathCta }}
          </a>
        </div>
        <div class="bc-table-scroll">
          <table class="bc-matrix-table">
            <thead>
              <tr>
                <th v-for="col in copy.subpathCols" :key="col" scope="col">{{ col }}</th>
              </tr>
            </thead>
            <tbody>
              <tr v-for="row in copy.subpathRows" :key="row.pkg">
                <td class="bc-pkg-cell" :data-label="copy.subpathCols[0]">
                  <a :href="withBase(row.link)">{{ row.pkg }}</a>
                </td>
                <td :data-label="copy.subpathCols[1]">{{ row.role }}</td>
                <td class="bc-deps-cell" :data-label="copy.subpathCols[2]">{{ row.deps }}</td>
                <td :data-label="copy.subpathCols[3]">{{ row.scene }}</td>
              </tr>
            </tbody>
          </table>
        </div>
      </section>

      <!-- Band 5: Editorial Exit Strip & Colophon -->
      <section class="bc-exit-strip">
        <a
          v-for="item in copy.exitItems"
          :key="item.title"
          class="bc-exit-col"
          :href="withBase(item.link)"
        >
          <h3 class="bc-exit-title">{{ item.title }}</h3>
          <p class="bc-exit-desc">{{ item.desc }}</p>
          <span class="bc-exit-action">{{ item.action }} →</span>
        </a>
      </section>

      <footer class="bc-colophon bc-mono-meta">
        <span>{{ copy.colophonLeft }}</span>
        <span>{{ copy.colophonRight }}</span>
      </footer>
    </div>
  </div>
</template>
