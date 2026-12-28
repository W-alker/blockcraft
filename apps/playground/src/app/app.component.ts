import {InteractionModeDebugComponent} from './interaction-mode-debug.component';
import {createFloatingLayoutExample} from './floating-layout.example';
import {createParagraphAlignmentExamples} from './paragraph-alignment.examples';
import { AfterViewInit, ChangeDetectionStrategy, ChangeDetectorRef, Component, ComponentRef, ElementRef, OnDestroy, inject, signal, viewChild } from '@angular/core';
import { OverlayRef } from '@angular/cdk/overlay';
import {
  BlockSelection,
  BlockNodeType,
  ClipboardDataType,
  DOC_ADAPTER_SERVICE_TOKEN,
  DOC_FILE_SERVICE_TOKEN,
  EDITOR_ADAPTER_REGISTRY_TOKEN,
  DocExportManager,
  DocUndoItemToken,
  EditableBlockComponent,
  EditorComponent,
  FixedTextToolbarComponent,
  IBlockSnapshot,
  ISelectionJSON,
  MarkdownStreamViewer,
  MarkdownStreamRenderer,
  PaginationPlugin,
  PresentationController,
  RevisionReviewIntent,
  RevisionReviewPanelComponent,
  RevisionReviewPlugin,
  RevisionReviewUiController,
  SnapshotViewerComponent,
  createMarkdownStreamViewer,
  downloadFile,
  generateId,
  replaceSnapshotsIdDeeply
} from '@ccc/blockcraft';
import {checkIncomingContentSize, checkIncomingSourceSize} from '@ccc/blockcraft';
import {PaginationSettingsComponent} from './pagination-settings.component';
import {DocumentScaleSettingsComponent} from './document-scale-settings.component';
import {PersonCardDebugComponent} from './person-card-debug.component';
import {DateCardDebugComponent} from './date-card-debug.component';
import {WeatherDebugComponent} from './weather-debug.component';
import {IdlePrefetchDebugConsoleComponent} from './idle-prefetch-debug-console.component';
import { debugTableMerge, fixTable } from '@ccc/blockcraft/blocks/table-block/callback';
import { BlockCraftAwareness } from '@ccc/blockcraft/editor/awa';
import { Subject, Subscription } from 'rxjs';
import { WebsocketProvider } from 'y-websocket';
import * as Y from 'yjs';
import { demoJSON } from './demo.data';
import { RouterLink } from '@angular/router';
import { resolveCollaborationRoot } from './collaboration-root';
import {
  DocumentAgentContext,
  DocumentAgentMarkdownRequest,
  DocumentAgentMarkdownViewerConfig,
  DocumentAgentPanelComponent,
  DocumentAgentPlugin,
  DocumentAgentRequest,
  DocumentAgentReviewAction,
  DocumentAgentReviewPrompt,
  DocumentAgentResult,
  DocumentAgentRunner,
  BlockCraftEditorAgent,
  captureBlockCraftAgentDocumentContext,
} from '@ccc/blockcraft-agent';
import { PlaygroundDocumentAgentTransport } from './document-agent-transport';
import {
  IME_SCENARIO_LABELS,
  ImeCollaborationRunnerState,
  ImeCollaborationScenario,
  ImeCollaborationScenarioRunner,
  ShadowCollaborationSession,
  createInitialImeRunnerState,
} from './collaboration-simulator';

type CollaborationSimulationMode = 'random-text' | 'ime-race';

type DebugActionId =
  | 'init'
  | 'theme'
  | 'readonly'
  | 'toggleRevision'
  | 'toggleRevisionPanel'
  | 'toggleVirtualization'
  | 'insert'
  | 'undo'
  | 'redo'
  | 'addData'
  | 'log'
  | 'logSelection'
  | 'listenUpdate'
  | 'test'
  | 'paragraphAlignment'
  | 'markdownStream'
  | 'logTable'
  | 'fixTable'
  | 'toggleCopyFilter'
  | 'importWord'
  | 'importHtml'
  | 'importMarkdown'
  | 'importBlockSnapshotTxt'
  | 'exportMarkdown'
  | 'exportPdf'
  | 'enterRoom'
  | 'quitRoom'
  | 'demo'
  | 'toggleMonitor'
  | 'startSim'
  | 'stopSim';

type MonitorStatus = 'ok' | 'error' | 'none';

interface DebugAction {
  id: DebugActionId;
  label: string;
  tone?: 'primary' | 'neutral' | 'danger';
}

interface DebugSection {
  title: string;
  actions: DebugAction[];
}

interface DebugMetaItem {
  label: string;
  value: string;
}

const BLOCK_SNAPSHOT_NODE_TYPES = new Set(['root', 'block', 'void', 'editable']);
const MARKDOWN_STREAM_TEST_MIN_CHUNK_SIZE = 4;
const MARKDOWN_STREAM_TEST_MAX_CHUNKS = 240;
const MARKDOWN_STREAM_INTERVAL_MS = 90;

const DEFAULT_MARKDOWN_STREAM_TEST_SOURCE = `# BlockCraft Markdown Stream Test

这是第一段，模拟 AI 持续输出内容。

## 列表
- 第一项
- 第二项
- 第三项

## 任务列表
- [x] 已完成事项
- [ ] 待处理事项

## 嵌套列表
1. 第一层
   1. 第二层 A
   2. 第二层 B
2. 另一项

## 代码块

\`\`\`ts
const message = "hello blockcraft";
console.log(message);
\`\`\`

## 表格

| 功能 | 状态 | 说明 |
| --- | --- | --- |
| Markdown 流 | 已接入 | 逐块写入 |
| Diff 渲染 | 已接入 | 块级与文本级 |
| 表格 | 测试中 | 覆盖 GFM table |

## 引用
> 差异渲染应该只更新变化的部分。

---

## 公式

$$
E = mc^2
$$

## Mermaid

\`\`\`mermaid
graph TD
  Source[Markdown source] --> Adapter
  Adapter --> Mermaid[Mermaid Block]
\`\`\`

## BlockCraft 专有块

:::bc-callout
这段内容使用 \`:::\` 容器指令，流式解析与文件导入应得到同一个 Callout Block。
:::

最后一段：**加粗**、\`inline code\`、以及普通文本。
`;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function extractFirstJsonObject(source: string): string {
  const input = source.trim().replace(/^\uFEFF/, '');
  const start = input.indexOf('{');
  if (start < 0) {
    throw new Error('未找到 JSON 对象');
  }

  let depth = 0;
  let inString = false;
  let escaped = false;

  for (let i = start; i < input.length; i += 1) {
    const ch = input[i];

    if (inString) {
      if (escaped) {
        escaped = false;
      } else if (ch === '\\') {
        escaped = true;
      } else if (ch === '"') {
        inString = false;
      }
      continue;
    }

    if (ch === '"') {
      inString = true;
      continue;
    }

    if (ch === '{') {
      depth += 1;
      continue;
    }

    if (ch === '}') {
      depth -= 1;
      if (depth === 0) {
        return input.slice(start, i + 1);
      }
    }
  }

  throw new Error('JSON 对象未闭合');
}

function isBlockSnapshotLike(value: unknown): value is IBlockSnapshot {
  if (!isRecord(value)) {
    return false;
  }

  if (
    typeof value['id'] !== 'string' ||
    typeof value['flavour'] !== 'string' ||
    typeof value['nodeType'] !== 'string' ||
    !BLOCK_SNAPSHOT_NODE_TYPES.has(value['nodeType']) ||
    !isRecord(value['props']) ||
    !isRecord(value['meta']) ||
    !Array.isArray(value['children'])
  ) {
    return false;
  }

  if (value['nodeType'] === 'root' || value['nodeType'] === 'block') {
    return value['children'].every(isBlockSnapshotLike);
  }

  return true;
}

const ACTION_SECTIONS: DebugSection[] = [
  {
    title: '文档与编辑',
    actions: [
      { id: 'init', label: '初始化', tone: 'primary' },
      { id: 'theme', label: '主题' },
      { id: 'readonly', label: '只读' },
      { id: 'toggleRevision', label: '修订模式' },
      { id: 'toggleRevisionPanel', label: '修订面板' },
      { id: 'toggleVirtualization', label: '虚拟渲染' },
      { id: 'addData', label: '追加段落' }
    ]
  },
  {
    title: '导入导出',
    actions: [
      { id: 'importWord', label: '导入 Word', tone: 'primary' },
      { id: 'importHtml', label: '导入 HTML' },
      { id: 'importMarkdown', label: '导入 Markdown' },
      { id: 'importBlockSnapshotTxt', label: '导入 TXT' },
      { id: 'exportMarkdown', label: '导出 MD' },
      { id: 'exportPdf', label: '导出 PDF' }
    ]
  },
  {
    title: '调试',
    actions: [
      { id: 'paragraphAlignment', label: '段落对齐案例' },
      { id: 'log', label: '打印数据' },
      { id: 'logSelection', label: '打印选区' },
      { id: 'listenUpdate', label: '监听更新' },
      { id: 'markdownStream', label: 'Markdown 流' },
      { id: 'logTable', label: '打印表格' },
      { id: 'toggleCopyFilter', label: '过滤链接(复制)' },
    ]
  },
  {
    title: '一致性检测',
    actions: [
      { id: 'toggleMonitor', label: '开关监控' },
      { id: 'startSim', label: '模拟协同', tone: 'primary' },
      { id: 'stopSim', label: '停止模拟', tone: 'danger' }
    ]
  },
  {
    title: '协同与演示',
    actions: [
      { id: 'enterRoom', label: '进入协同', tone: 'primary' },
      { id: 'quitRoom', label: '退出协同', tone: 'danger' },
      { id: 'demo', label: '演示模式' }
    ]
  }
];

@Component({
  selector: 'playground-home',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    EditorComponent,
    FixedTextToolbarComponent,
    SnapshotViewerComponent,
    PaginationSettingsComponent,
    DocumentScaleSettingsComponent,
    IdlePrefetchDebugConsoleComponent,
    PersonCardDebugComponent,
    InteractionModeDebugComponent,
    DateCardDebugComponent,
    WeatherDebugComponent,
    RevisionReviewPanelComponent,
    RouterLink,
  ],
  template: `
    <div class="app-shell" [class.app-shell--sidebar-collapsed]="sidebarCollapsed()">
      <aside class="sidebar" [attr.aria-hidden]="sidebarCollapsed()">
        <div class="sidebar-header">
          <div class="sidebar-brand">
            <span class="brand-mark" aria-hidden="true">
              <svg viewBox="0 0 36 36" width="24" height="24" fill="none">
                <rect x="2" y="2" width="32" height="32" fill="var(--sp-ink, #14171a)"/>
                <rect x="7" y="7" width="10" height="10" fill="var(--sp-paper, #f7f6f2)"/>
                <rect x="19" y="7" width="10" height="10" fill="var(--sp-cobalt-fill, #2b4bff)"/>
                <rect x="7" y="19" width="22" height="10" fill="var(--sp-paper, #f7f6f2)"/>
              </svg>
            </span>
            <div>
              <h1>BlockCraft</h1>
              <p>调试与验证工作台</p>
            </div>
          </div>
          <div class="sidebar-header__tools">
            <button
              type="button"
              class="icon-action-btn"
              [title]="sidebarPanelsExpanded() ? '折叠次级调试区' : '展开全部调试区'"
              [attr.aria-label]="sidebarPanelsExpanded() ? '折叠次级调试区' : '展开全部调试区'"
              (click)="toggleSidebarPanels()">
              <svg viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                @if (sidebarPanelsExpanded()) {
                  <path d="M4.5 6.5 8 3.5l3.5 3M4.5 12.5 8 9.5l3.5 3"/>
                } @else {
                  <path d="M4.5 3.5 8 6.5l3.5-3M4.5 9.5 8 12.5l3.5-3"/>
                }
              </svg>
            </button>
          </div>
        </div>

        <details class="sidebar-card debug-disclosure" open>
          <summary class="debug-disclosure__summary">
            <span class="section-title">运行状态</span>
            <span class="status-dot-group">
              <span class="status-dot" [class.status-dot--ok]="editorInitialized"></span>
              <span class="summary-meta">{{ editorInitialized ? (isReadonly ? '只读' : '可编辑') : '待初始化' }}</span>
            </span>
          </summary>
          <div class="status-grid">
            <div class="status-item">
              <span class="status-item__label">文档</span>
              <span class="status-pill" [class.status-pill--active]="editorInitialized">{{ editorInitialized ? '已初始化' : '未初始化' }}</span>
            </div>
            <div class="status-item">
              <span class="status-item__label">编辑</span>
              <span class="status-pill" [class.status-pill--active]="!isReadonly">{{ isReadonly ? '只读' : '可编辑' }}</span>
            </div>
            <div class="status-item">
              <span class="status-item__label">主题</span>
              <span class="status-pill status-pill--solid">{{ currentTheme }}</span>
            </div>
            <div class="status-item">
              <span class="status-item__label">协同</span>
              <span class="status-pill" [class.status-pill--active]="provider">{{ collabStatus }}</span>
            </div>
            <div class="status-item">
              <span class="status-item__label">复制过滤</span>
              <span class="status-pill" [class.status-pill--active]="copyFilterActive">{{ copyFilterActive ? '过滤链接' : '关闭' }}</span>
            </div>
            <div class="status-item">
              <span class="status-item__label">虚拟渲染</span>
              <span class="status-pill" [class.status-pill--active]="virtualizationEnabled">
                {{ virtualizationEnabled ? '开启' : '关闭' }}
              </span>
            </div>
            <div class="status-item">
              <span class="status-item__label">修订模式</span>
              <span class="status-pill" [class.status-pill--active]="revisionTrackingEnabled">
                {{ revisionTrackingEnabled ? '开启' : '关闭' }}
              </span>
            </div>
            <div class="status-item status-item--wide">
              <span class="status-item__label">更新监听</span>
              <span class="status-pill" [class.status-pill--active]="isListeningUpdate">{{ updateStatus }}</span>
            </div>
          </div>
        </details>

        <section class="sidebar-card sidebar-card--grow">
          <div class="selection-header">
            <span class="section-title">调试操作</span>
            <span class="summary-meta">{{ filteredActionCount }} 项</span>
          </div>

          <div class="action-search">
            <svg class="action-search__icon" viewBox="0 0 16 16" width="13" height="13" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
              <circle cx="7" cy="7" r="4.5"/>
              <path d="m10.5 10.5 3 3"/>
            </svg>
            <input
              type="search"
              class="action-search__input"
              aria-label="筛选调试操作"
              placeholder="筛选操作（如：导出、修订、协同…）"
              [value]="actionQuery()"
              (input)="onActionQueryInput($event)" />
            @if (actionQuery()) {
              <button
                type="button"
                class="action-search__clear"
                aria-label="清除筛选"
                (click)="clearActionQuery()">
                ×
              </button>
            }
          </div>

          <nav class="action-nav" aria-label="调试操作列表">
            @for (section of filteredActionSections; track section.title) {
              <div class="nav-section">
                <span class="nav-label">{{ section.title }}</span>
                <div class="nav-grid">
                  @for (action of section.actions; track action.id) {
                    <button
                      type="button"
                      class="nav-button"
                      [class.nav-button--primary]="action.tone === 'primary'"
                      [class.nav-button--danger]="action.tone === 'danger'"
                      [attr.aria-pressed]="action.id === 'toggleRevision'
                        ? revisionTrackingEnabled
                        : (action.id === 'toggleRevisionPanel' ? revisionPanelOpen : null)"
                      (click)="runAction(action.id)"
                    >
                      {{ action.id === 'toggleRevision'
                        ? (revisionTrackingEnabled ? '关闭修订' : '开启修订')
                        : (action.id === 'toggleRevisionPanel'
                          ? (revisionPanelOpen ? '关闭修订面板' : '打开修订面板')
                          : action.label) }}
                    </button>
                  }
                </div>
              </div>
            } @empty {
              <div class="action-empty">
                <span>未找到匹配「{{ actionQuery() }}」的操作</span>
                <button type="button" class="action-empty__reset" (click)="clearActionQuery()">重置筛选</button>
              </div>
            }
          </nav>

          <details class="nested-disclosure" [attr.open]="sidebarPanelsExpanded() ? '' : null">
            <summary class="nested-disclosure__summary">
              <span class="nav-label">Markdown 流测试文本</span>
              <span
                class="status-pill"
                [class.status-pill--active]="markdownStreamTestRunning"
                [class.markdown-stream-test-controls__status--error]="!!markdownStreamTestError">
                {{ markdownStreamTestStatusLabel }}
              </span>
            </summary>
            <div class="markdown-stream-test-controls">
              <textarea
                class="markdown-stream-test-controls__input"
                aria-label="Markdown 流测试文本"
                spellcheck="false"
                [value]="markdownStreamTestSource"
                (input)="onMarkdownStreamTestSourceInput($event)"></textarea>
              @if (markdownStreamTestError) {
                <p class="markdown-stream-test-controls__error">{{ markdownStreamTestError }}</p>
              }
              <div class="markdown-stream-test-controls__actions">
                <button
                  type="button"
                  class="nav-button nav-button--primary"
                  (click)="startMarkdownStreamTest()">
                  开始模拟
                </button>
                <button
                  type="button"
                  class="nav-button"
                  [disabled]="!markdownStreamTestRunning"
                  (click)="stopMarkdownStreamTest()">
                  停止
                </button>
                <button
                  type="button"
                  class="nav-button"
                  (click)="resetMarkdownStreamTestSource()">
                  恢复示例
                </button>
              </div>
            </div>
          </details>

          <details class="nested-disclosure" [attr.open]="sidebarPanelsExpanded() ? '' : null">
            <summary class="nested-disclosure__summary">
              <span class="nav-label">协同模拟参数</span>
              <span class="summary-meta">{{ simulationMode === 'random-text' ? '随机文本' : 'IME 竞态' }}</span>
            </summary>
            <div class="sim-controls">
              <div class="sim-mode" role="tablist" aria-label="协同模拟模式">
                <button
                  type="button"
                  class="sim-mode__button"
                  [class.sim-mode__button--active]="simulationMode === 'random-text'"
                  (click)="setSimulationMode('random-text')">
                  随机文本
                </button>
                <button
                  type="button"
                  class="sim-mode__button"
                  [class.sim-mode__button--active]="simulationMode === 'ime-race'"
                  (click)="setSimulationMode('ime-race')">
                  IME 竞态
                </button>
              </div>
              @if (simulationMode === 'random-text') {
                <div class="sim-row">
                  <span class="sim-label">用户数</span>
                  <input type="range" min="1" max="5" [value]="simUserCount" (input)="onSimSettingChange('users', $event)">
                  <span class="sim-value">{{ simUserCount }}</span>
                </div>
                <div class="sim-row">
                  <span class="sim-label">间隔</span>
                  <input type="range" min="100" max="2000" step="100" [value]="simIntervalMs" (input)="onSimSettingChange('interval', $event)">
                  <span class="sim-value">{{ simIntervalMs }}ms</span>
                </div>
              } @else {
                <div class="sim-row">
                  <span class="sim-label">自动</span>
                  <label class="sim-toggle">
                    <input type="checkbox" [checked]="imeAutoEnabled" (change)="onImeAutoChange($event)">
                    <span class="sim-toggle__track" aria-hidden="true"></span>
                    <span>{{ imeAutoEnabled ? '轮换' : '单步' }}</span>
                  </label>
                </div>
                <div class="sim-row">
                  <span class="sim-label">延迟</span>
                  <input type="range" min="0" max="2000" step="100" [value]="imeScenarioDelayMs" (input)="onImeDelayChange($event)">
                  <span class="sim-value">{{ imeScenarioDelayMs }}ms</span>
                </div>
                <div class="sim-state-grid">
                  <span>当前</span>
                  <strong>{{ imeScenarioLabel(imeRunnerState.pendingScenario ?? imeRunnerState.lastScenario) }}</strong>
                  <span>下一项</span>
                  <strong>{{ imeScenarioLabel(imeRunnerState.nextScenario) }}</strong>
                  <span>结果</span>
                  <strong>{{ imeRunnerState.appliedCount }} / {{ imeRunnerState.skippedCount }} / {{ imeRunnerState.errorCount }}</strong>
                </div>
                <div class="sim-message" [title]="imeRunnerState.message">{{ imeRunnerState.message }}</div>
                <div class="sim-actions">
                  <button type="button" [disabled]="!canRunImeScenario" (pointerdown)="runImeScenario($event, 'remote-text-near-caret')">远端文本</button>
                  <button type="button" [disabled]="!canRunImeScenario" (pointerdown)="runImeScenario($event, 'insert-root-before')">上方插入</button>
                  <button type="button" [disabled]="!canRunImeScenario" (pointerdown)="runImeScenario($event, 'move-root-to-end')">移到末尾</button>
                  <button type="button" class="sim-action--danger" [disabled]="!canRunImeScenario" (pointerdown)="runImeScenario($event, 'delete-selection-scope')">删除 scope</button>
                </div>
              }
            </div>
          </details>
        </section>

        <playground-interaction-mode-debug [doc]="editorDoc" />

        <playground-date-card-debug [doc]="editorDoc" (prepare)="initializeEditor()" />

        <playground-person-card-debug [doc]="editorDoc" (prepare)="initializeEditor()" />

        <section class="sidebar-card weather-debug-card">
          <div class="selection-header">
            <span class="section-title">天气块调试</span>
            <playground-weather-debug [doc]="editorDoc" (prepare)="initializeEditor()" />
          </div>
        </section>

        <playground-idle-prefetch-debug-console [doc]="editorDoc" />

        <details class="sidebar-card debug-disclosure selection-panel" open>
          <summary class="debug-disclosure__summary">
            <span class="section-title">实时 Selection</span>
            <span class="status-pill" [class.status-pill--active]="hasSelection">{{ hasSelection ? '已同步' : '无选区' }}</span>
          </summary>

          @if (selectionMeta.length) {
            <div class="selection-meta">
              @for (item of selectionMeta; track item.label) {
                <div class="selection-meta__item">
                  <span class="selection-meta__label">{{ item.label }}</span>
                  <strong class="selection-meta__value">{{ item.value }}</strong>
                </div>
              }
            </div>
          }

          <div class="selection-content">
            @if (selectionJson) {
              <pre class="selection-pre">{{ selectionJson }}</pre>
            } @else {
              <span class="selection-empty">点击编辑区任意块即可实时查看选区模型</span>
            }
          </div>
        </details>

        <details class="sidebar-card debug-disclosure agent-card" [attr.open]="sidebarPanelsExpanded() ? '' : null">
          <summary class="debug-disclosure__summary">
            <span class="section-title">文档 Agent</span>
            <span class="status-pill" [class.status-pill--active]="!!agentContext">{{ agentContext ? (agentContext.scope === 'document' ? '整篇文档' : '当前选区') : '待启动' }}</span>
          </summary>
          <p class="agent-card__hint">点击右上角 Agent 按钮打开对话面板，选区会被锁定，输入指令时不会丢失上下文。</p>
          @if (agentBusy) {
            <div class="agent-status agent-status--busy">Agent 正在生成建议…</div>
          }
          @if (agentResult) {
            <div class="agent-status">有待审阅的修改建议，请点击右上角 Agent 按钮查看。</div>
          }
          @if (agentError && !agentDialogOpen) {
            <div class="agent-status agent-status--error">{{ agentError }}</div>
          }
        </details>
      </aside>

      <main class="editor-main">
        <header class="editor-header">
          <div class="editor-header__left">
            <button
              type="button"
              class="sidebar-toggle-btn"
              [attr.aria-expanded]="!sidebarCollapsed()"
              [title]="sidebarCollapsed() ? '展开左侧调试台' : '收起左侧调试台'"
              [attr.aria-label]="sidebarCollapsed() ? '展开左侧调试台' : '收起左侧调试台'"
              (click)="toggleSidebarCollapsed()">
              <svg viewBox="0 0 16 16" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                <rect x="2" y="2.5" width="12" height="11" rx="2"/>
                <path d="M6 2.5v11"/>
              </svg>
            </button>
            <div class="workspace-title">
              <h2>编辑器主内容区</h2>
              <span class="workspace-status" [class.workspace-status--ready]="editorInitialized">
                <span class="status-dot" [class.status-dot--ok]="editorInitialized"></span>
                {{ activeMainTab === 'editor' ? (editorInitialized ? (isReadonly ? '只读' : '实时编辑') : '未初始化') : snapshotViewerSourceLabel }}
              </span>
              <a class="header-link-btn" routerLink="/">← 开源 Playground</a>
            </div>
          </div>

          <div class="editor-header__actions">
            @if (activeMainTab === 'editor') {
              <div class="main-tabs" role="group" aria-label="编辑器布局切换">
                <button
                  class="main-tab"
                  type="button"
                  [disabled]="!editorInitialized"
                  [attr.aria-pressed]="!paginationEnabled"
                  [class.main-tab--active]="!paginationEnabled"
                  (click)="setPaginationEnabled(false)">
                  连续布局
                </button>
                <button
                  class="main-tab"
                  type="button"
                  [disabled]="!editorInitialized"
                  [attr.aria-pressed]="paginationEnabled"
                  [class.main-tab--active]="paginationEnabled"
                  (click)="setPaginationEnabled(true)">
                  分页布局
                </button>
              </div>
            }

            <div class="main-tabs" role="tablist" aria-label="主内容切换">
              <button
                class="main-tab"
                type="button"
                role="tab"
                [attr.aria-selected]="activeMainTab === 'editor'"
                [class.main-tab--active]="activeMainTab === 'editor'"
                (click)="setMainTab('editor')">
                编辑器
              </button>
              <button
                class="main-tab"
                type="button"
                role="tab"
                [attr.aria-selected]="activeMainTab === 'viewer'"
                [class.main-tab--active]="activeMainTab === 'viewer'"
                (click)="setMainTab('viewer')">
                Snapshot Viewer
              </button>
            </div>

            <div class="header-route-group">
              <button
                class="header-link-btn"
                type="button"
                routerLink="/template">
                模板装饰 →
              </button>
              <button
                class="header-link-btn"
                type="button"
                routerLink="/tests/floating-text">
                浮动文字测试 →
              </button>
              <details class="more-routes">
                <summary class="header-link-btn more-routes__trigger">更多场景 ▾</summary>
                <div class="more-routes__menu" role="menu">
                  <a class="more-routes__item" routerLink="/examples/object-selection">对象选择示例</a>
                  <a class="more-routes__item" routerLink="/template/use">模板使用页</a>
                  <a class="more-routes__item" routerLink="/tests/region-content-composition">区域内容组合</a>
                  <a class="more-routes__item" routerLink="/tests/overlay-zoom">缩放浮层调试</a>
                  <a class="more-routes__item" routerLink="/tests/bg-tag-navigation">背景标签跳转</a>
                </div>
              </details>
            </div>

            <button
              type="button"
              class="header-icon-btn"
              [title]="currentTheme === 'dark' ? '切换浅色主题' : '切换深色主题'"
              [attr.aria-label]="currentTheme === 'dark' ? '切换浅色主题' : '切换深色主题'"
              (click)="runAction('theme')">
              @if (currentTheme === 'dark') {
                <svg viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                  <circle cx="8" cy="8" r="3"/>
                  <path d="M8 1.75v1.5M8 12.75v1.5M3.58 3.58l1.06 1.06M11.36 11.36l1.06 1.06M1.75 8h1.5M12.75 8h1.5M3.58 12.42l1.06-1.06M11.36 4.64l1.06-1.06"/>
                </svg>
              } @else {
                <svg viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                  <path d="M13.2 9.9A5.5 5.5 0 0 1 6.1 2.8a5.5 5.5 0 1 0 7.1 7.1Z"/>
                </svg>
              }
            </button>

            <button
              type="button"
              class="agent-launcher"
              [class.agent-launcher--active]="agentDialogOpen || agentBusy"
              aria-label="打开文档 Agent"
              title="打开文档 Agent"
              (click)="openAgentDialog($event)">
              <svg viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                <path d="M8 2.2 9.4 6l3.8 1.4L9.4 8.8 8 12.6 6.6 8.8 2.8 7.4 6.6 6 8 2.2Z"/>
              </svg>
              <span>Agent</span>
              @if (agentResult || agentBusy) {
                <span class="agent-launcher__dot" aria-hidden="true"></span>
              }
            </button>
          </div>
        </header>

        <div class="editor-workspace">
          @if (activeMainTab === 'editor') {
            @if (editorDoc; as doc) {
              <bc-fixed-toolbar
                class="playground-editor-toolbar"
                [doc]="doc"
                [stickyTop]="0">
              </bc-fixed-toolbar>
            }
          }
          <!-- 展示快照时保留编辑器实例，避免切回后丢失文档和撤销历史。 -->
          <div
            class="revision-review-workspace"
            [style.display]="activeMainTab === 'editor' ? null : 'none'"
            [class.revision-review-workspace--panel-open]="revisionPanelOpen">
            <section
              class="editor-stage"
              [class.editor-stage--flow]="!paginationEnabled">
              @if (virtualizationEnabled) {
                <block-craft-editor
                  #editor
                  [stickyTop]="0"
                  [showFixedToolbar]="false"
                  [virtualizationEnabled]="true"
                  [paginationSparseView]="true">
                </block-craft-editor>
              } @else {
                <block-craft-editor
                  #editor
                  [stickyTop]="0"
                  [showFixedToolbar]="false"
                  [virtualizationEnabled]="false"
                  [paginationSparseView]="false">
                </block-craft-editor>
              }
            </section>
            @if (revisionPanelOpen && editorDoc && revisionReviewPlugin) {
              <bc-revision-review-panel
                class="playground-revision-review-panel"
                [doc]="editorDoc!"
                [review]="revisionReviewPlugin!"
                [canReview]="true"
                (intent)="onRevisionReviewIntent($event)">
              </bc-revision-review-panel>
            }
          </div>

          @if (activeMainTab === 'editor' && paginationEnabled && paginationPlugin) {
            <bc-pagination-settings
              class="pagination-settings-float"
              [plugin]="paginationPlugin!">
            </bc-pagination-settings>
          }

          @if (
            activeMainTab === 'editor' &&
            editorInitialized &&
            editor &&
            documentScaleViewport &&
            documentScaleStage &&
            documentScaleSurface
          ) {
            <bc-document-scale-settings
              class="document-scale-settings-float"
              [manager]="editor.doc.viewScale"
              [viewport]="documentScaleViewport"
              [stage]="documentScaleStage"
              [surface]="documentScaleSurface">
            </bc-document-scale-settings>
          }

          @if (activeMainTab === 'viewer') {
            <section class="viewer-demo-panel">
              <div class="viewer-demo-panel__header">
                <div>
                  <h3>Snapshot Viewer Demo</h3>
                  <p>独立于 Doc / Plugin / Yjs 的只读与流式渲染路径，支持 Snapshot 与 Markdown Stream 演示。</p>
                </div>

                <div class="viewer-demo-panel__actions">
                  <div class="viewer-mode-tabs" role="tablist" aria-label="viewer mode">
                    <button
                      class="viewer-mode-tab"
                      type="button"
                      [class.viewer-mode-tab--active]="activeViewerMode === 'snapshot'"
                      (click)="setViewerMode('snapshot')">
                      Snapshot
                    </button>
                    <button
                      class="viewer-mode-tab"
                      type="button"
                      [class.viewer-mode-tab--active]="activeViewerMode === 'markdown-stream'"
                      (click)="setViewerMode('markdown-stream')">
                      Markdown Stream
                    </button>
                  </div>

                  @if (activeViewerMode === 'snapshot') {
                    <span class="status-pill status-pill--solid">{{ snapshotViewerSourceLabel }}</span>
                    <button class="panel-btn" type="button" (click)="loadSnapshotViewerDemo()">加载 Demo</button>
                    <button class="panel-btn panel-btn--primary" type="button" (click)="syncSnapshotViewerFromEditor()">同步当前文档</button>
                  } @else {
                    <span class="status-pill status-pill--solid">{{ markdownStreamStatusLabel }}</span>
                    <button class="panel-btn" type="button" (click)="startMarkdownStreamDemo()">开始流式 Demo</button>
                    <button class="panel-btn" type="button" (click)="appendNextMarkdownChunk()">逐段追加</button>
                    <button class="panel-btn" type="button" (click)="rewriteMarkdownStreamDemo()">模拟回改</button>
                    <button class="panel-btn panel-btn--primary" type="button" (click)="finishMarkdownStreamDemo()">完成</button>
                  }
                </div>
              </div>

              <div class="viewer-demo-panel__stage">
                @if (activeViewerMode === 'snapshot') {
                  @if (snapshotViewerSnapshot; as snapshot) {
                    <bc-snapshot-viewer
                      [snapshot]="snapshot"
                      [options]="snapshotViewerOptions">
                    </bc-snapshot-viewer>
                  } @else {
                    <div class="viewer-empty-state">
                      <p>尚未加载快照数据，点击上方「加载 Demo」或先初始化编辑器后同步文档。</p>
                    </div>
                  }
                } @else {
                  <div class="markdown-stream-demo">
                    <div class="markdown-stream-demo__controls">
                      <label class="markdown-stream-demo__label" for="markdown-stream-source">Markdown Source</label>
                      <textarea
                        id="markdown-stream-source"
                        class="markdown-stream-demo__input"
                        [value]="markdownStreamSource"
                        (input)="onMarkdownStreamSourceInput($event)"></textarea>

                      <section class="chunk-preview">
                        <div class="chunk-preview__header">
                          <span class="section-title">模拟分片数据</span>
                          <div class="chunk-preview__header-actions">
                            <div class="chunk-mode-tabs" role="tablist" aria-label="chunk mode">
                              <button
                                class="chunk-mode-tab"
                                type="button"
                                [class.chunk-mode-tab--active]="markdownStreamChunkMode === 'paragraph'"
                                (click)="setMarkdownChunkMode('paragraph')">
                                按段切块
                              </button>
                              <button
                                class="chunk-mode-tab"
                                type="button"
                                [class.chunk-mode-tab--active]="markdownStreamChunkMode === 'random'"
                                (click)="setMarkdownChunkMode('random')">
                                随机字符级
                              </button>
                            </div>
                            <span class="status-pill status-pill--solid">{{ markdownStreamChunks.length }} chunks</span>
                          </div>
                        </div>

                        <div class="chunk-preview__list">
                          @for (chunk of markdownStreamChunks; track $index) {
                            <article
                              class="chunk-preview__item"
                              [class.chunk-preview__item--done]="$index < markdownStreamIndex"
                              [class.chunk-preview__item--active]="$index === markdownStreamIndex">
                              <div class="chunk-preview__meta">
                                <strong>Chunk {{ $index + 1 }}</strong>
                                <span>{{ getMarkdownChunkState($index) }}</span>
                              </div>
                              <pre class="chunk-preview__text">{{ chunk }}</pre>
                            </article>
                          }
                        </div>
                      </section>
                    </div>
                    <div class="markdown-stream-demo__viewer" #markdownStreamHost></div>
                  </div>
                }
              </div>
            </section>
          }

          @if (isMonitorActive && activeMainTab === 'editor') {
            <section class="monitor-panel" [class.monitor-panel--error]="monitorStatus === 'error'">
              <div class="monitor-header">
                <span class="section-title">INLINE 一致性</span>
                <span class="monitor-stats">
                  @if (isSimulationRunning) {
                    @if (simulationMode === 'random-text') {
                      <span class="status-pill status-pill--active">{{ simUserCount }}人 · {{ simIntervalMs }}ms · {{ simOpCount }} ops</span>
                    } @else {
                      <span class="status-pill status-pill--active">IME · {{ imeRunnerState.phase }} · {{ imeRunnerState.appliedCount }} ops</span>
                    }
                  }
                  @switch (monitorStatus) {
                    @case ('ok') { <span class="status-pill status-pill--active">✓ 一致</span> }
                    @case ('error') { <span class="status-pill monitor-pill--error">✗ 不一致</span> }
                    @default { <span class="status-pill">无聚焦块</span> }
                  }
                </span>
              </div>
              <pre class="monitor-output">{{ monitorOutput }}</pre>
            </section>
          }
        </div>
      </main>
    </div>
  `,
  styles: [`
    :host {
      display: block;
      height: 100vh;
      overflow: hidden;
      color: var(--bc-color);
      background: var(--bc-bg-primary);
    }

    .app-shell {
      display: flex;
      height: 100vh;
      overflow: hidden;
      color: var(--bc-color);
      background: var(--bc-bg-muted);
    }

    .sidebar {
      width: 304px;
      flex-shrink: 0;
      display: flex;
      flex-direction: column;
      gap: 12px;
      padding: 14px 12px 18px;
      color: var(--bc-color);
      background: var(--bc-bg-secondary);
      border-right: 1px solid var(--bc-border-color);
      overflow-y: auto;
      overflow-x: hidden;
      box-sizing: border-box;
      scrollbar-width: thin;
      transition: width 180ms ease, padding 180ms ease, border-color 180ms ease, opacity 160ms ease;
    }

    .app-shell--sidebar-collapsed .sidebar {
      width: 0;
      padding-left: 0;
      padding-right: 0;
      border-right-color: transparent;
      opacity: 0;
      pointer-events: none;
    }

    .sidebar-header {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 10px;
      padding: 2px 4px 6px;
      border-bottom: 1px solid var(--bc-border-color-light);
    }

    .sidebar-brand {
      display: flex;
      align-items: center;
      gap: 10px;
      min-width: 0;
    }

    .brand-mark {
      display: inline-flex;
      align-items: center;
      justify-content: center;
      width: 30px;
      height: 30px;
      border-radius: 8px;
      color: var(--bc-active-color);
      background: var(--bc-active-color-lighter);
      flex-shrink: 0;
    }

    .sidebar-header h1 {
      margin: 0;
      font-size: 15px;
      font-weight: 700;
      letter-spacing: -0.02em;
      line-height: 1.2;
      color: var(--bc-color);
    }

    .sidebar-header p {
      margin: 2px 0 0;
      font-size: 11px;
      color: var(--bc-color-light);
    }

    .sidebar-header__tools {
      display: flex;
      align-items: center;
      gap: 4px;
    }

    .icon-action-btn,
    .sidebar-toggle-btn,
    .header-icon-btn {
      display: inline-flex;
      align-items: center;
      justify-content: center;
      width: 30px;
      height: 30px;
      padding: 0;
      border: 1px solid var(--bc-border-color);
      border-radius: 8px;
      background: var(--bc-bg-elevated);
      color: var(--bc-color-light);
      cursor: pointer;
      transition: color 150ms ease, border-color 150ms ease, background-color 150ms ease;
    }

    .icon-action-btn:hover,
    .sidebar-toggle-btn:hover,
    .header-icon-btn:hover {
      color: var(--bc-color);
      border-color: var(--bc-active-color-light);
      background: var(--bc-bg-hover);
    }

    .icon-action-btn:focus-visible,
    .sidebar-toggle-btn:focus-visible,
    .header-icon-btn:focus-visible,
    .nav-button:focus-visible,
    .main-tab:focus-visible,
    .header-link-btn:focus-visible,
    .panel-btn:focus-visible,
    .viewer-mode-tab:focus-visible,
    .chunk-mode-tab:focus-visible {
      outline: 2px solid var(--bc-active-color);
      outline-offset: 2px;
    }

    .sidebar-card {
      display: flex;
      flex-direction: column;
      flex-shrink: 0;
      gap: 10px;
      padding: 12px;
      background: var(--bc-bg-elevated);
      border: 1px solid var(--bc-border-color-light);
      border-radius: 12px;
    }

    .sidebar-card--grow {
      flex: 0 0 auto;
    }

    .debug-disclosure__summary,
    .nested-disclosure__summary {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 8px;
      list-style: none;
      cursor: pointer;
      user-select: none;
    }

    .debug-disclosure__summary::-webkit-details-marker,
    .nested-disclosure__summary::-webkit-details-marker {
      display: none;
    }

    .debug-disclosure:not([open]) {
      gap: 0;
    }

    .nested-disclosure {
      display: flex;
      flex-direction: column;
      gap: 8px;
      padding-top: 10px;
      border-top: 1px solid var(--bc-border-color-light);
    }

    .section-title {
      font-size: 12px;
      font-weight: 650;
      letter-spacing: -0.01em;
      color: var(--bc-color);
    }

    .summary-meta {
      font-size: 11px;
      font-weight: 500;
      color: var(--bc-color-light);
      font-variant-numeric: tabular-nums;
    }

    .status-dot-group {
      display: inline-flex;
      align-items: center;
      gap: 6px;
    }

    .status-dot {
      width: 7px;
      height: 7px;
      border-radius: 50%;
      background: var(--bc-color-lighter);
      flex-shrink: 0;
    }

    .status-dot--ok {
      background: var(--bc-success-color, #22c55e);
    }

    .status-grid {
      display: grid;
      grid-template-columns: repeat(2, minmax(0, 1fr));
      gap: 8px;
      padding-top: 2px;
    }

    .status-item {
      display: flex;
      flex-direction: column;
      gap: 4px;
      min-width: 0;
      padding: 6px 8px;
      border-radius: 8px;
      background: var(--bc-bg-secondary);
      border: 1px solid var(--bc-border-color-light);
    }

    .status-item--wide {
      grid-column: 1 / -1;
      flex-direction: row;
      align-items: center;
      justify-content: space-between;
    }

    .status-item__label {
      font-size: 11px;
      color: var(--bc-color-light);
    }

    .status-pill {
      display: inline-flex;
      align-items: center;
      width: fit-content;
      max-width: 100%;
      padding: 2px 8px;
      border-radius: 999px;
      background: var(--bc-bg-elevated);
      border: 1px solid var(--bc-border-color);
      color: var(--bc-color-light);
      font-size: 11px;
      font-weight: 600;
      font-variant-numeric: tabular-nums;
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
    }

    .status-pill--active {
      color: var(--bc-active-color);
      border-color: color-mix(in srgb, var(--bc-active-color) 32%, transparent);
      background: var(--bc-active-color-lighter);
    }

    .status-pill--solid {
      color: var(--bc-color);
      background: var(--bc-bg-hover);
    }

    .action-search {
      position: relative;
      display: flex;
      align-items: center;
    }

    .action-search__icon {
      position: absolute;
      left: 9px;
      color: var(--bc-color-lighter);
      pointer-events: none;
    }

    .action-search__input {
      width: 100%;
      height: 32px;
      padding: 0 26px 0 28px;
      box-sizing: border-box;
      border: 1px solid var(--bc-border-color);
      border-radius: 8px;
      background: var(--bc-bg-secondary);
      color: var(--bc-color);
      font: inherit;
      font-size: 12px;
      transition: border-color 150ms ease, background-color 150ms ease;
    }

    .action-search__input::placeholder {
      color: var(--bc-color-lighter);
    }

    .action-search__input:focus {
      outline: none;
      border-color: var(--bc-active-color);
      background: var(--bc-bg-elevated);
    }

    .action-search__clear {
      position: absolute;
      right: 4px;
      width: 22px;
      height: 22px;
      border: 0;
      border-radius: 6px;
      background: transparent;
      color: var(--bc-color-light);
      font-size: 14px;
      line-height: 1;
      cursor: pointer;
    }

    .action-search__clear:hover {
      background: var(--bc-bg-hover);
      color: var(--bc-color);
    }

    .action-empty {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 8px;
      padding: 10px 12px;
      border-radius: 8px;
      border: 1px dashed var(--bc-border-color);
      background: var(--bc-bg-secondary);
      color: var(--bc-color-light);
      font-size: 12px;
    }

    .action-empty__reset {
      border: 0;
      background: transparent;
      color: var(--bc-active-color);
      font-size: 12px;
      font-weight: 600;
      cursor: pointer;
    }

    .action-nav {
      display: flex;
      flex-direction: column;
      gap: 12px;
      min-height: 0;
    }

    .nav-section {
      display: flex;
      flex-direction: column;
      gap: 6px;
    }

    .nav-label {
      font-size: 11px;
      font-weight: 600;
      color: var(--bc-color-light);
    }

    .nav-grid {
      display: grid;
      grid-template-columns: repeat(2, minmax(0, 1fr));
      gap: 6px;
    }

    .nav-button {
      appearance: none;
      width: 100%;
      min-height: 31px;
      text-align: center;
      border: 1px solid var(--bc-border-color);
      background: var(--bc-bg-secondary);
      color: var(--bc-color);
      border-radius: 8px;
      padding: 5px 8px;
      font: inherit;
      font-size: 12px;
      font-weight: 550;
      cursor: pointer;
      transition: background-color 140ms ease, border-color 140ms ease, color 140ms ease;
    }

    .nav-button:hover:not(:disabled) {
      background: var(--bc-bg-hover);
      border-color: var(--bc-active-color-light);
    }

    .nav-button[aria-pressed="true"] {
      border-color: var(--bc-active-color);
      background: var(--bc-active-color-lighter);
      color: var(--bc-active-color);
    }

    .nav-button--primary {
      background: var(--bc-active-color);
      color: #ffffff;
      border-color: var(--bc-active-color);
    }

    .nav-button--primary:hover:not(:disabled) {
      background: var(--bc-active-color-light);
      border-color: var(--bc-active-color-light);
    }

    .nav-button--danger {
      background: color-mix(in srgb, var(--bc-error-color, #e11d48) 10%, transparent);
      color: var(--bc-error-color, #be123c);
      border-color: color-mix(in srgb, var(--bc-error-color, #e11d48) 28%, transparent);
    }

    .nav-button--danger:hover:not(:disabled) {
      background: color-mix(in srgb, var(--bc-error-color, #e11d48) 16%, transparent);
      border-color: color-mix(in srgb, var(--bc-error-color, #e11d48) 45%, transparent);
    }

    .selection-panel {
      margin-top: 0;
    }

    .selection-header {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 10px;
    }

    .selection-meta {
      display: grid;
      grid-template-columns: repeat(2, minmax(0, 1fr));
      gap: 6px;
    }

    .selection-meta__item {
      display: flex;
      flex-direction: column;
      gap: 3px;
      min-width: 0;
      padding: 8px;
      border-radius: 8px;
      background: var(--bc-bg-secondary);
      border: 1px solid var(--bc-border-color-light);
    }

    .selection-meta__label {
      font-size: 10px;
      color: var(--bc-color-light);
    }

    .selection-meta__value {
      font-size: 12px;
      line-height: 1.35;
      color: var(--bc-color);
      font-variant-numeric: tabular-nums;
      word-break: break-word;
    }

    .selection-content {
      background: var(--bc-bg-secondary);
      border: 1px solid var(--bc-border-color-light);
      border-radius: 8px;
      padding: 10px;
      min-height: 92px;
      max-height: 240px;
      overflow-y: auto;
      scrollbar-width: thin;
    }

    .selection-pre {
      margin: 0;
      font-size: 11px;
      line-height: 1.5;
      color: var(--bc-color);
      white-space: pre-wrap;
      word-break: break-all;
      font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
    }

    .selection-empty {
      font-size: 12px;
      color: var(--bc-color-light);
    }

    .editor-main {
      flex: 1;
      display: flex;
      flex-direction: column;
      min-width: 0;
      overflow: hidden;
      box-sizing: border-box;
    }

    .editor-header {
      position: relative;
      z-index: 30;
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 10px;
      min-height: 50px;
      padding: 8px 16px;
      background: var(--bc-bg-elevated);
      border-bottom: 1px solid var(--bc-border-color);
      box-sizing: border-box;
      flex-wrap: wrap;
    }

    .editor-header__left {
      display: flex;
      align-items: center;
      gap: 10px;
      min-width: 0;
    }

    .workspace-title {
      display: flex;
      align-items: center;
      gap: 10px;
      min-width: 0;
    }

    .workspace-title h2 {
      margin: 0;
      font-size: 14px;
      font-weight: 650;
      letter-spacing: -0.015em;
      color: var(--bc-color);
      white-space: nowrap;
    }

    .workspace-status {
      display: inline-flex;
      align-items: center;
      gap: 6px;
      padding: 3px 9px;
      border-radius: 999px;
      border: 1px solid var(--bc-border-color-light);
      background: var(--bc-bg-secondary);
      color: var(--bc-color-light);
      font-size: 11px;
      font-weight: 550;
      white-space: nowrap;
    }

    .workspace-status--ready {
      color: var(--bc-color);
    }

    .editor-header__actions {
      display: flex;
      align-items: center;
      gap: 8px;
      flex-wrap: wrap;
      justify-content: flex-end;
    }

    .main-tabs {
      display: inline-flex;
      align-items: center;
      gap: 2px;
      padding: 3px;
      border-radius: 9px;
      background: var(--bc-bg-secondary);
      border: 1px solid var(--bc-border-color-light);
    }

    .main-tab {
      min-height: 26px;
      padding: 0 10px;
      border: 0;
      border-radius: 6px;
      background: transparent;
      color: var(--bc-color-light);
      font: inherit;
      font-size: 12px;
      font-weight: 600;
      cursor: pointer;
      transition: background-color 140ms ease, color 140ms ease;
    }

    .main-tab:hover:not(:disabled) {
      color: var(--bc-color);
      background: var(--bc-bg-hover);
    }

    .main-tab:disabled {
      opacity: 0.45;
      cursor: not-allowed;
    }

    .main-tab--active {
      color: #ffffff;
      background: var(--bc-active-color);
    }

    .main-tab--active:hover:not(:disabled) {
      color: #ffffff;
      background: var(--bc-active-color-light);
    }

    .header-route-group {
      display: inline-flex;
      align-items: center;
      gap: 6px;
    }

    .header-link-btn {
      display: inline-flex;
      align-items: center;
      justify-content: center;
      min-height: 30px;
      padding: 0 10px;
      border: 1px solid var(--bc-border-color);
      border-radius: 8px;
      background: var(--bc-bg-elevated);
      color: var(--bc-color-light);
      font: inherit;
      font-size: 12px;
      font-weight: 550;
      cursor: pointer;
      list-style: none;
      white-space: nowrap;
      transition: color 140ms ease, border-color 140ms ease, background-color 140ms ease;
    }

    .header-link-btn:hover {
      color: var(--bc-color);
      border-color: var(--bc-active-color-light);
      background: var(--bc-bg-hover);
    }

    .more-routes {
      position: relative;
    }

    .more-routes__trigger::-webkit-details-marker {
      display: none;
    }

    .more-routes__menu {
      position: absolute;
      right: 0;
      top: calc(100% + 6px);
      z-index: 60;
      min-width: 164px;
      display: flex;
      flex-direction: column;
      gap: 2px;
      padding: 6px;
      border-radius: 10px;
      border: 1px solid var(--bc-border-color);
      background: var(--bc-bg-elevated);
      box-shadow: 0 12px 28px rgba(15, 23, 42, 0.14);
    }

    .more-routes__item {
      display: block;
      padding: 7px 10px;
      border-radius: 6px;
      color: var(--bc-color);
      text-decoration: none;
      font-size: 12px;
      font-weight: 500;
      white-space: nowrap;
      transition: background-color 120ms ease, color 120ms ease;
    }

    .more-routes__item:hover {
      background: var(--bc-bg-hover);
      color: var(--bc-active-color);
    }

    .editor-workspace {
      flex: 1;
      display: flex;
      flex-direction: column;
      min-width: 0;
      min-height: 0;
      padding: 14px 18px 18px;
      overflow: hidden;
      box-sizing: border-box;
    }

    .editor-stage {
      flex: 1;
      min-width: 0;
      min-height: 0;
      overflow: auto;
      padding: 20px;
      border-radius: 16px;
      background: var(--bc-bg-elevated);
      border: 1px solid var(--bc-border-color);
    }

    .revision-review-workspace {
      display: grid;
      grid-template-columns: minmax(0, 1fr);
      flex: 1;
      min-width: 0;
      min-height: 0;
      gap: 0;
      overflow: hidden;
    }

    .revision-review-workspace--panel-open {
      grid-template-columns: minmax(0, 1fr) minmax(300px, 340px);
    }

    .playground-revision-review-panel {
      min-width: 0;
      min-height: 0;
      overflow: hidden;
      border-radius: 0 16px 16px 0;
    }

    .revision-review-workspace--panel-open .editor-stage {
      border-radius: 16px 0 0 16px;
    }

    .viewer-demo-panel {
      display: flex;
      flex-direction: column;
      gap: 14px;
      flex: 1;
      min-height: 0;
      padding: 16px 18px;
      border-radius: 16px;
      background: var(--bc-bg-elevated);
      border: 1px solid var(--bc-border-color);
    }

    .viewer-demo-panel__header {
      display: flex;
      align-items: flex-start;
      justify-content: space-between;
      gap: 16px;
    }

    .viewer-demo-panel__header h3 {
      margin: 0;
      font-size: 16px;
      font-weight: 650;
      letter-spacing: -0.015em;
      color: var(--bc-color);
    }

    .viewer-demo-panel__header p {
      margin: 4px 0 0;
      font-size: 12px;
      line-height: 1.55;
      color: var(--bc-color-light);
    }

    .viewer-demo-panel__actions {
      display: flex;
      align-items: center;
      justify-content: flex-end;
      flex-wrap: wrap;
      gap: 8px;
    }

    .viewer-mode-tabs {
      display: inline-flex;
      align-items: center;
      gap: 2px;
      padding: 3px;
      border-radius: 9px;
      background: var(--bc-bg-secondary);
      border: 1px solid var(--bc-border-color-light);
    }

    .viewer-mode-tab {
      min-height: 28px;
      padding: 0 11px;
      border: 0;
      border-radius: 6px;
      background: transparent;
      color: var(--bc-color-light);
      font: inherit;
      font-size: 12px;
      font-weight: 600;
      cursor: pointer;
      transition: background-color 140ms ease, color 140ms ease;
    }

    .viewer-mode-tab:hover {
      color: var(--bc-color);
      background: var(--bc-bg-hover);
    }

    .viewer-mode-tab--active {
      color: #ffffff;
      background: var(--bc-active-color);
    }

    .panel-btn {
      display: inline-flex;
      align-items: center;
      justify-content: center;
      min-height: 30px;
      padding: 0 12px;
      border-radius: 8px;
      border: 1px solid var(--bc-border-color);
      background: var(--bc-bg-secondary);
      color: var(--bc-color);
      font: inherit;
      font-size: 12px;
      font-weight: 550;
      cursor: pointer;
      transition: border-color 140ms ease, background-color 140ms ease;
    }

    .panel-btn:hover {
      border-color: var(--bc-active-color-light);
      background: var(--bc-bg-hover);
    }

    .panel-btn--primary {
      border-color: var(--bc-active-color);
      background: var(--bc-active-color);
      color: #ffffff;
    }

    .panel-btn--primary:hover {
      background: var(--bc-active-color-light);
      border-color: var(--bc-active-color-light);
    }

    .viewer-demo-panel__stage {
      flex: 1;
      min-height: 0;
      padding: 16px;
      border-radius: 12px;
      border: 1px solid var(--bc-border-color-light);
      background: var(--bc-bg-secondary);
      overflow-x: hidden;
      overflow-y: auto;
    }

    .viewer-empty-state {
      display: flex;
      align-items: center;
      justify-content: center;
      min-height: 220px;
      color: var(--bc-color-light);
      font-size: 13px;
    }

    .viewer-demo-panel__stage bc-snapshot-viewer {
      display: block;
      min-height: 100%;
      min-width: 0;
      max-width: 100%;
    }

    .markdown-stream-demo {
      display: grid;
      grid-template-columns: minmax(280px, 360px) minmax(0, 1fr);
      gap: 16px;
      min-height: 100%;
    }

    .markdown-stream-demo__controls {
      display: flex;
      flex-direction: column;
      gap: 14px;
      min-width: 0;
    }

    .markdown-stream-demo__label {
      display: none;
    }

    .markdown-stream-demo__input {
      width: 100%;
      min-height: 360px;
      padding: 14px;
      border-radius: 10px;
      border: 1px solid var(--bc-border-color);
      background: var(--bc-bg-elevated);
      color: var(--bc-color);
      font: 12.5px/1.6 ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
      resize: vertical;
      box-sizing: border-box;
    }

    .markdown-stream-demo__viewer {
      min-width: 0;
      min-height: 360px;
      padding: 18px;
      border-radius: 10px;
      border: 1px solid var(--bc-border-color);
      background: var(--bc-bg-elevated);
      overflow: auto;
    }

    .chunk-preview {
      display: flex;
      flex-direction: column;
      gap: 10px;
      min-height: 0;
      padding: 12px;
      border-radius: 10px;
      border: 1px solid var(--bc-border-color);
      background: var(--bc-bg-elevated);
    }

    .chunk-preview__header {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 10px;
    }

    .chunk-preview__header-actions {
      display: flex;
      align-items: center;
      gap: 8px;
      flex-wrap: wrap;
      justify-content: flex-end;
    }

    .chunk-mode-tabs {
      display: inline-flex;
      align-items: center;
      gap: 2px;
      padding: 3px;
      border-radius: 8px;
      background: var(--bc-bg-secondary);
      border: 1px solid var(--bc-border-color-light);
    }

    .chunk-mode-tab {
      min-height: 24px;
      padding: 0 9px;
      border: 0;
      border-radius: 5px;
      background: transparent;
      color: var(--bc-color-light);
      font: inherit;
      font-size: 11px;
      font-weight: 600;
      cursor: pointer;
    }

    .chunk-mode-tab:hover {
      color: var(--bc-color);
      background: var(--bc-bg-hover);
    }

    .chunk-mode-tab--active {
      color: #ffffff;
      background: var(--bc-active-color);
    }

    .chunk-preview__list {
      display: flex;
      flex-direction: column;
      gap: 8px;
      max-height: 300px;
      overflow: auto;
    }

    .chunk-preview__item {
      display: flex;
      flex-direction: column;
      gap: 6px;
      padding: 9px 11px;
      border-radius: 8px;
      border: 1px solid var(--bc-border-color-light);
      background: var(--bc-bg-secondary);
    }

    .chunk-preview__item--done {
      border-color: color-mix(in srgb, var(--bc-active-color) 35%, transparent);
      background: var(--bc-active-color-lighter);
    }

    .chunk-preview__item--active {
      border-color: var(--bc-active-color);
    }

    .chunk-preview__meta {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 12px;
      font-size: 11px;
      color: var(--bc-color-light);
      font-variant-numeric: tabular-nums;
    }

    .chunk-preview__meta strong {
      font-size: 12px;
      color: var(--bc-color);
    }

    .chunk-preview__text {
      margin: 0;
      white-space: pre-wrap;
      word-break: break-word;
      font: 11.5px/1.5 ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
      color: var(--bc-color);
    }

    .monitor-panel {
      flex-shrink: 0;
      margin-top: 12px;
      border-radius: 12px;
      background: var(--bc-bg-elevated);
      border: 1px solid var(--bc-border-color);
      overflow: hidden;
    }

    .monitor-panel--error {
      border-color: var(--bc-error-color, #e11d48);
    }

    .monitor-header {
      display: flex;
      align-items: center;
      justify-content: space-between;
      padding: 8px 14px;
      border-bottom: 1px solid var(--bc-border-color-light);
      background: var(--bc-bg-secondary);
    }

    .monitor-stats {
      display: flex;
      align-items: center;
      gap: 8px;
    }

    .monitor-pill--error {
      color: var(--bc-error-color, #be123c);
      border-color: color-mix(in srgb, var(--bc-error-color, #e11d48) 45%, transparent);
      background: color-mix(in srgb, var(--bc-error-color, #e11d48) 12%, transparent);
    }

    .monitor-output {
      margin: 0;
      padding: 10px 14px;
      font-size: 11px;
      line-height: 1.55;
      font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
      white-space: pre-wrap;
      word-break: break-all;
      color: var(--bc-color);
      max-height: 260px;
      overflow-y: auto;
    }

    .sim-controls {
      display: flex;
      flex-direction: column;
      gap: 8px;
    }

    .markdown-stream-test-controls {
      display: flex;
      flex-direction: column;
      gap: 8px;
    }

    .markdown-stream-test-controls__input {
      width: 100%;
      min-height: 150px;
      padding: 9px 10px;
      box-sizing: border-box;
      resize: vertical;
      border: 1px solid var(--bc-border-color);
      border-radius: 8px;
      outline: none;
      background: var(--bc-bg-secondary);
      color: var(--bc-color);
      font: 11px/1.5 ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
      transition: border-color 140ms ease;
    }

    .markdown-stream-test-controls__input:focus {
      border-color: var(--bc-active-color);
    }

    .markdown-stream-test-controls__actions {
      display: grid;
      grid-template-columns: repeat(3, minmax(0, 1fr));
      gap: 6px;
    }

    .markdown-stream-test-controls__actions .nav-button:disabled {
      cursor: not-allowed;
      opacity: 0.45;
    }

    .markdown-stream-test-controls__error {
      margin: 0;
      color: var(--bc-error-color, #be123c);
      font-size: 11px;
      line-height: 1.5;
      word-break: break-word;
    }

    .markdown-stream-test-controls__status--error {
      color: var(--bc-error-color, #be123c);
      border-color: color-mix(in srgb, var(--bc-error-color, #e11d48) 45%, transparent);
      background: color-mix(in srgb, var(--bc-error-color, #e11d48) 12%, transparent);
    }

    .sim-row {
      display: flex;
      align-items: center;
      gap: 8px;
    }

    .sim-label {
      font-size: 11px;
      color: var(--bc-color-light);
      width: 42px;
      flex-shrink: 0;
    }

    .sim-row input[type="range"] {
      flex: 1;
      height: 4px;
      accent-color: var(--bc-active-color);
    }

    .sim-value {
      font-size: 11px;
      font-weight: 600;
      color: var(--bc-color);
      font-variant-numeric: tabular-nums;
      width: 48px;
      text-align: right;
    }

    @media (max-width: 1200px) {
      .sidebar {
        width: 300px;
      }

      .viewer-demo-panel__header {
        flex-direction: column;
      }

      .viewer-demo-panel__actions {
        justify-content: flex-start;
      }

      .editor-header {
        padding: 8px 14px;
      }

      .editor-header__actions {
        justify-content: flex-start;
      }

      .revision-review-workspace--panel-open {
        grid-template-columns: minmax(0, 1fr) 300px;
      }

      .markdown-stream-demo {
        grid-template-columns: 1fr;
      }

      .chunk-preview__header {
        flex-direction: column;
        align-items: flex-start;
      }

      .chunk-preview__header-actions {
        justify-content: flex-start;
      }
    }

    @media (prefers-reduced-motion: reduce) {
      .sidebar,
      .nav-button,
      .main-tab,
      .header-link-btn,
      .icon-action-btn,
      .sidebar-toggle-btn,
      .header-icon-btn {
        transition: none;
      }
    }
  `]
})
export class AppComponent implements AfterViewInit, OnDestroy {
  private readonly editorRef = viewChild<EditorComponent>('editor');
  private readonly markdownStreamHostRef = viewChild<ElementRef<HTMLElement>>('markdownStreamHost');

  get editor(): EditorComponent | undefined {
    return this.editorRef();
  }

  get markdownStreamHost(): ElementRef<HTMLElement> | undefined {
    return this.markdownStreamHostRef();
  }

  readonly actionSections = ACTION_SECTIONS;
  readonly sidebarCollapsed = signal(false);
  readonly sidebarPanelsExpanded = signal(true);
  readonly actionQuery = signal('');

  get filteredActionSections(): DebugSection[] {
    const query = this.actionQuery().trim().toLowerCase();
    if (!query) {
      return this.actionSections;
    }
    return this.actionSections
      .map(section => {
        if (section.title.toLowerCase().includes(query)) {
          return section;
        }
        const actions = section.actions.filter(
          action =>
            action.label.toLowerCase().includes(query) ||
            action.id.toLowerCase().includes(query),
        );
        return { ...section, actions };
      })
      .filter(section => section.actions.length > 0);
  }

  get filteredActionCount(): number {
    return this.filteredActionSections.reduce((sum, section) => sum + section.actions.length, 0);
  }

  toggleSidebarCollapsed(): void {
    this.sidebarCollapsed.update(v => !v);
  }

  toggleSidebarPanels(): void {
    this.sidebarPanelsExpanded.update(v => !v);
  }

  onActionQueryInput(event: Event): void {
    const target = event.target as HTMLInputElement;
    this.actionQuery.set(target.value);
  }

  clearActionQuery(): void {
    this.actionQuery.set('');
  }

  private readonly cdr = inject(ChangeDetectorRef);
  private _markdownStreamRenderer?: MarkdownStreamRenderer;
  private _markdownTestTimer: number | null = null;
  private _markdownTestRunId = 0;
  private _autoInitTimer: number | null = null;
  private _demoController: PresentationController | null = null;
  private _collabInitHandler?: () => void;
  private _collabSyncHandler?: (isSynced: boolean) => void;
  private _collabAmbiguousRootLogged = false;
  private _awareness?: BlockCraftAwareness;
  private _selectionSub?: Subscription;
  private _agentContextSub?: Subscription;
  private _agentPlugin?: DocumentAgentPlugin;
  private _editorAgent?: BlockCraftEditorAgent;
  private _agentOverlayRef?: OverlayRef;
  private _agentDialogComponent?: ComponentRef<DocumentAgentPanelComponent>;
  private _agentDialogClose$?: Subject<void>;
  private _agentFakeRange?: {destroy: () => void};
  private _agentReviewUndoToken: DocUndoItemToken | null = null;
  private _agentChatAbort?: AbortController;
  private _revisionReviewUi?: RevisionReviewUiController;
  private _revisionReviewDoc = null as EditorComponent['doc'] | null;
  private readonly agentRunner = new DocumentAgentRunner(new PlaygroundDocumentAgentTransport());

  readonly updateList: Uint8Array[] = [];
  editorInitialized = false;
  isListeningUpdate = false;
  virtualizationEnabled = true;
  revisionPanelOpen = false;
  documentScaleViewport: HTMLElement | null = null;
  documentScaleStage: HTMLElement | null = null;
  documentScaleSurface: HTMLElement | null = null;

  // 临时调试：复制时过滤行内链接属性（a:link），可开关
  copyFilterActive = false;
  private _disposeCopyFilter: (() => void) | null = null;
  provider?: WebsocketProvider;
  selectionJson: string | null = null;
  selectionMeta: DebugMetaItem[] = [];
  agentContext: DocumentAgentContext | null = null;
  agentResult: DocumentAgentResult | null = null;
  agentReview: DocumentAgentReviewPrompt | null = null;
  agentError: string | null = null;
  agentBusy = false;
  agentDialogOpen = false;
  activeMainTab: 'editor' | 'viewer' = 'editor';
  activeViewerMode: 'snapshot' | 'markdown-stream' = 'snapshot';
  snapshotViewerSnapshot: IBlockSnapshot | null = null;
  snapshotViewerSource: 'demo' | 'current' = 'current';
  readonly snapshotViewerOptions = {
    resourcePolicy: 'eager' as const
  };
  markdownStreamSource = `# Old title

Streaming paragraph intro.

\`\`\`ts
const answer = 42;
\`\`\`

\`\`\`mermaid
graph TD
  A-->B
\`\`\`

| Name | Status |
| --- | --- |
| stream | ready |
`;
  markdownStreamTestSource = DEFAULT_MARKDOWN_STREAM_TEST_SOURCE;
  markdownStreamTestRunning = false;
  markdownStreamTestError: string | null = null;
  markdownStreamChunkMode: 'paragraph' | 'random' = 'random';
  markdownStreamChunks = this.buildMarkdownStreamChunks(this.markdownStreamSource);
  markdownStreamIndex = 0;
  private _markdownStreamPlayTimer: ReturnType<typeof setTimeout> | null = null;
  private _markdownStreamViewer: MarkdownStreamViewer | null = null;

  // Monitor — focused block only
  isMonitorActive = false;
  monitorOutput = '';
  monitorStatus: MonitorStatus = 'none';
  private _monitorTimer: ReturnType<typeof setInterval> | null = null;

  // Simulation
  isSimulationRunning = false;
  simOpCount = 0;
  simUserCount = 1;
  simIntervalMs = 800;
  simulationMode: CollaborationSimulationMode = 'random-text';
  imeAutoEnabled = true;
  imeScenarioDelayMs = 500;
  imeRunnerState: ImeCollaborationRunnerState = createInitialImeRunnerState();
  private _simTimer: ReturnType<typeof setInterval> | null = null;
  private _shadowSession: ShadowCollaborationSession | null = null;
  private _imeScenarioRunner: ImeCollaborationScenarioRunner | null = null;
  ngAfterViewInit(): void {
    this.enablePlaygroundIdlePrefetch(this.editor);
    if (new URLSearchParams(window.location.search).get('example') === 'floating-layout') {
      this._autoInitTimer = window.setTimeout(() => {
        this._autoInitTimer = null;
        this.initializeEditor();
      }, 0);
    }
    // 外置工具栏依赖子编辑器在 ngOnInit 中创建的 Doc；ViewChild 就绪后补一轮
    // 检测，让工具栏从首屏开始位于 .editor-stage 外，而不是等首次用户操作。
    this.cdr.detectChanges();
  }

  ngOnDestroy(): void {
    if (this._autoInitTimer !== null) {
      window.clearTimeout(this._autoInitTimer);
      this._autoInitTimer = null;
    }
    this.stopMarkdownStreamTest();
    this._markdownStreamRenderer?.destroy();
    this._demoController?.destroy();
    this.quitRoom();
    this._selectionSub?.unsubscribe();
    this._agentContextSub?.unsubscribe();
    this.closeAgentDialog();
    this._agentPlugin?.destroy();
    this._agentPlugin = undefined;
    this._editorAgent = undefined;
    this.stopMonitor();
    this.stopSimulation();
    this.stopMarkdownStreamPlayback();
    this._markdownStreamViewer?.destroy();
    this._markdownStreamViewer = null;
    this._disposeCopyFilter?.();
    this._disposeCopyFilter = null;
    this._revisionReviewUi?.destroy();
    this._revisionReviewUi = undefined;
    this._revisionReviewDoc = null;
  }

  get isReadonly() {
    return this.editor?.doc?.isReadonly ?? true;
  }

  get revisionTrackingEnabled(): boolean {
    return this.editor?.doc?.revisions.mode === 'track';
  }

  get editorDoc() {
    return this.editor?.doc ?? null;
  }

  get revisionReviewPlugin(): RevisionReviewPlugin | null {
    return this.editor?.doc?.plugins.find(
      plugin => plugin instanceof RevisionReviewPlugin,
    ) ?? null;
  }

  get paginationPlugin(): PaginationPlugin | null {
    return this.editor?.doc?.plugins.find(
      plugin => plugin instanceof PaginationPlugin,
    ) ?? null;
  }

  get paginationEnabled(): boolean {
    return this.paginationPlugin?.enabled ?? false;
  }

  setPaginationEnabled(enabled: boolean): void {
    const editor = this.ensureEditorInitialized();
    const plugin = editor.doc.plugins.find(
      candidate => candidate instanceof PaginationPlugin,
    );
    if (!plugin) {
      throw new Error('PaginationPlugin is not registered.');
    }
    enabled ? plugin.enable() : plugin.disable();
    this.cdr.markForCheck();
  }

  get currentTheme() {
    return this.editor?.doc?.theme ?? 'light';
  }

  get collabStatus() {
    if (!this.provider) {
      return '未连接';
    }

    return (this.provider as unknown as { wsconnected?: boolean }).wsconnected ? '已连接' : '连接中';
  }

  get updateStatus() {
    if (!this.isListeningUpdate) {
      return '未开启';
    }

    return `已开启 · ${this.updateList.length} 次`;
  }

  get hasSelection() {
    return !!this.selectionJson;
  }

  get snapshotViewerSourceLabel() {
    return this.snapshotViewerSource === 'current' ? '当前文档快照' : '内置 Demo 快照';
  }

  get markdownStreamStatusLabel() {
    return `${this.markdownStreamIndex}/${this.markdownStreamChunks.length} chunks${this._markdownStreamPlayTimer ? ' · 自动播放中' : ''}`;
  }

  get markdownStreamTestStatusLabel() {
    if (this.markdownStreamTestError) {
      return '解析失败';
    }
    if (this.markdownStreamTestRunning) {
      return '流式写入中';
    }
    return `${Array.from(this.markdownStreamTestSource).length} 字符`;
  }

  getMarkdownChunkState(index: number) {
    if (index < this.markdownStreamIndex) {
      return '已推送';
    }
    if (index === this.markdownStreamIndex && this._markdownStreamPlayTimer) {
      return '下一段';
    }
    return '待发送';
  }

  setMarkdownChunkMode(mode: 'paragraph' | 'random') {
    this.markdownStreamChunkMode = mode;
    this.markdownStreamChunks = this.buildMarkdownStreamChunks(this.markdownStreamSource);
    this.markdownStreamIndex = 0;
    this.stopMarkdownStreamPlayback();
    this.cdr.markForCheck();
  }

  setMainTab(tab: 'editor' | 'viewer') {
    if (tab === 'viewer' && this.activeViewerMode === 'snapshot') {
      this.syncSnapshotViewerFromEditor();
      return;
    }
    this.activeMainTab = tab;
    this.cdr.markForCheck();
    if (tab === 'viewer' && this.activeViewerMode === 'markdown-stream') {
      queueMicrotask(() => this.ensureMarkdownStreamViewer());
    }
  }

  setViewerMode(mode: 'snapshot' | 'markdown-stream') {
    if (mode === 'snapshot') {
      this.syncSnapshotViewerFromEditor();
      return;
    }
    this.activeViewerMode = mode;
    this.cdr.markForCheck();
    if (mode === 'markdown-stream') {
      queueMicrotask(() => this.ensureMarkdownStreamViewer());
    }
  }

  private getFocusedEditableBlock(): EditableBlockComponent | null {
    const editor = this.editor;
    if (!editor?.doc?.isInitialized) return null;
    const sel = editor.doc.selection.value;
    if (!sel) return null;
    const block = sel.firstBlock;
    return editor.doc.isEditable(block) ? block as EditableBlockComponent : null;
  }

  private _subscribeSelection() {
    const editor = this.editor;
    if (!editor) {
      return;
    }

    this._selectionSub?.unsubscribe();
    this._selectionSub = editor.doc.selection.changeObserve().subscribe(selection => {
      this._syncSelectionData(selection);
    });
    this._syncSelectionData(editor.doc.selection.value);
  }

  private _syncSelectionData(selection: BlockSelection | null) {
    if (!selection) {
      this.selectionMeta = [];
      this.selectionJson = null;
      this.cdr.markForCheck();
      return;
    }

    const json = selection.toJSON();
    const direction = this._resolveSelectionDirection(selection);
    const span = this._describeSelectionSpan(json);

    this.selectionMeta = [
      { label: '状态', value: selection.collapsed ? '折叠光标' : '范围选中' },
      { label: '方向', value: direction },
      { label: '共同父级', value: json.commonParent || '-' },
      { label: '跨度', value: span }
    ];
    this.selectionJson = JSON.stringify({
      ...json,
      direction,
      isInSameBlock: selection.isInSameBlock,
      isStartOfBlock: selection.isStartOfBlock,
      isEndOfBlock: selection.isEndOfBlock,
      isAllSelected: selection.isAllSelected,
      isEmpty: selection.isEmpty
    }, null, 2);
    this.cdr.markForCheck();
  }

  private _resolveSelectionDirection(selection: BlockSelection) {
    try {
      return selection.getDirection() === 'backward' ? '反向' : '正向';
    } catch {
      return '未知';
    }
  }

  private _describeSelectionSpan(selection: ISelectionJSON) {
    const from = this._formatSelectionPoint(selection.anchor);
    const to = this._formatSelectionPoint(selection.head);
    return from === to ? from : `${from} → ${to}`;
  }

  private _formatSelectionPoint(point: ISelectionJSON['anchor']) {
    if (point.type === 'selected') {
      return `${point.blockId} · block`;
    }

    return `${point.blockId} · offset:${point.offset ?? 0}`;
  }

  runAction(actionId: DebugActionId) {
    switch (actionId) {
      case 'init':
        this.initializeEditor();
        return;
      case 'paragraphAlignment':
        void this.insertParagraphAlignmentExamples();
        return;
      case 'theme':
        this.toggleTheme();
        return;
      case 'readonly':
        this.toggleReadonly();
        return;
      case 'toggleRevision':
        this.toggleRevisionMode();
        return;
      case 'toggleRevisionPanel':
        this.toggleRevisionPanel();
        return;
      case 'toggleVirtualization':
        this.toggleVirtualization();
        return;
      case 'insert':
        this.insertTestText();
        return;
      case 'undo':
        this.requireEditor().doc.crud.undoManager.undo();
        return;
      case 'redo':
        this.requireEditor().doc.crud.undoManager.redo();
        return;
      case 'addData':
        this.appendDebugParagraphs();
        return;
      case 'log':
        this.logDocument();
        return;
      case 'logSelection':
        this.logSelection();
        return;
      case 'listenUpdate':
        this.listenUpdate();
        return;
      case 'test':
        this.runYjsTest();
        return;
      case 'markdownStream':
        this.startMarkdownStreamTest();
        return;
      case 'logTable':
        this.logTable();
        return;
      case 'fixTable':
        this.fixTable();
        return;
      case 'toggleCopyFilter':
        this.toggleCopyFilter();
        return;
      case 'importWord':
        void this.importWord();
        return;
      case 'importHtml':
        void this.importHTML();
        return;
      case 'importMarkdown':
        void this.importMarkdown();
        return;
      case 'importBlockSnapshotTxt':
        void this.importBlockSnapshotTxt();
        return;
      case 'exportMarkdown':
        void this.exportMarkdown().catch(error => {
          const message = error instanceof Error ? error.message : '未知错误';
          this.ensureEditorInitialized().doc.messageService.error(
            `Markdown 导出失败：${message}`,
          );
        });
        return;
      case 'exportPdf':
        void this.exportPdf().catch(error => {
          const message = error instanceof Error ? error.message : '未知错误';
          this.ensureEditorInitialized().doc.messageService.error(`PDF 导出失败：${message}`);
          console.warn('[playground] PDF export failed', error);
        });
        return;
      case 'enterRoom':
        this.enterRoom();
        return;
      case 'quitRoom':
        this.quitRoom();
        return;
      case 'demo':
        this.startDemo();
        return;
      case 'toggleMonitor':
        this.toggleMonitor();
        return;
      case 'startSim':
        this.startSimulation();
        return;
      case 'stopSim':
        this.stopSimulation();
        return;
    }
  }

  private requireEditor() {
    if (!this.editor) {
      throw new Error('Editor component is not ready yet.');
    }

    return this.editor;
  }

  private get editorContainer() {
    const editor = this.requireEditor();
    if (!editor.container?.nativeElement) {
      throw new Error('Editor container is not ready yet.');
    }

    return editor.container.nativeElement as HTMLElement;
  }

  /**
   * Playground 的文档缩放面：外层 editorContainer 保持固定并负责滚动，分页
   * 背景与 root 一起挂在内层 surface，避免缩放时把滚动视口本身也缩小。
   */
  private get editorDocumentSurface(): HTMLElement {
    const editor = this.requireEditor();
    const viewport = this.editorContainer;
    let stage = viewport.querySelector<HTMLElement>(':scope > .playground-scale-stage');
    let surface = stage?.querySelector<HTMLElement>(':scope > .playground-scale-surface') ?? null;

    if (!stage) {
      stage = viewport.ownerDocument.createElement('div');
      stage.className = 'playground-scale-stage';
      stage.style.position = 'relative';
      stage.style.boxSizing = 'border-box';
      viewport.appendChild(stage);
    }
    if (!surface) {
      surface = viewport.ownerDocument.createElement('div');
      surface.className = 'playground-scale-surface';
      surface.style.position = 'relative';
      surface.style.boxSizing = 'border-box';
      stage.appendChild(surface);
    }

    // 虚拟渲染监听固定视口；分页纸张定位面则跟 root 一起留在 surface。
    viewport.style.overflowX = 'auto';
    editor.doc.config.scrollContainer = viewport;
    this.documentScaleViewport = viewport;
    this.documentScaleStage = stage;
    this.documentScaleSurface = surface;
    return surface;
  }

  private createDemoSnapshot(): IBlockSnapshot {
    if (new URLSearchParams(window.location.search).get('example') === 'floating-layout') {
      const editor = this.requireEditor();
      return createFloatingLayoutExample(editor.doc, editor.rootId);
    }
    return JSON.parse(JSON.stringify(demoJSON)) as IBlockSnapshot;
  }

  /**
   * Playground 明确开启实验性空闲预热。编辑器公共输入保持不变，且必须在
   * BlockCraftDoc 初始化前写入 manager 已解析的配置，才能让 init() 创建调度器。
   */
  private enablePlaygroundIdlePrefetch(editor: EditorComponent | undefined): void {
    if (!editor) return;
    const manager = editor.doc.virtualization as unknown as {
      config?: {idlePrefetch?: boolean};
    };
    if (manager.config) manager.config.idlePrefetch = true;
  }

  private ensureEditorInitialized(snapshot: IBlockSnapshot = this.createDemoSnapshot()) {
    const editor = this.requireEditor();
    this.enablePlaygroundIdlePrefetch(editor);
    this.ensureAgentPlugin(editor);
    if (!editor.doc.isInitialized) {
      editor.doc.initBySnapshot(snapshot, this.editorDocumentSurface);
    }
    this.ensureRevisionReviewUi(editor);
    this.ensureSelectionDebugSubscription(editor);
    this.agentContext = this._agentPlugin?.getContext() ?? this.agentContext;
    return editor;
  }

  private ensureEmptyEditorReady() {
    const editor = this.requireEditor();
    this.enablePlaygroundIdlePrefetch(editor);
    this.ensureAgentPlugin(editor);
    if (!editor.doc.isInitialized) {
      const rootSnapshot = editor.doc.schemas.createSnapshot('root', [
        editor.rootId,
        [editor.doc.schemas.createSnapshot('paragraph', [])]
      ]);
      editor.doc.initBySnapshot(rootSnapshot, this.editorDocumentSurface);
    }
    this.ensureRevisionReviewUi(editor);
    this.ensureSelectionDebugSubscription(editor);
    this.agentContext = this._agentPlugin?.getContext() ?? this.agentContext;
    return editor;
  }

  private ensureSelectionDebugSubscription(editor: EditorComponent): void {
    if (!editor.doc.isInitialized || this._selectionSub) return;
    this._subscribeSelection();
  }

  private ensureAgentPlugin(editor: EditorComponent): void {
    if (this._agentPlugin) return;

    const plugin = new DocumentAgentPlugin();
    plugin.register(editor.doc);
    this._agentPlugin = plugin;
    const adapterRegistry = editor.doc.injector.get(EDITOR_ADAPTER_REGISTRY_TOKEN);
    this._editorAgent = new BlockCraftEditorAgent(editor.doc, this.agentRunner, {
      markdown: {adapterRegistry, profile: 'hybrid'},
    });
    this._agentContextSub = plugin.contextChange$.subscribe(context => {
      this.agentContext = context;
      if (context) this.agentError = null;
      this.syncAgentDialogState();
      this.cdr.markForCheck();
    });
    this.agentContext = plugin.getContext();
  }

  openAgentDialog(event?: Event): void {
    event?.preventDefault();
    event?.stopPropagation();

    if (this._agentOverlayRef || this._agentDialogComponent) return;

    const editor = this.editor;
    if (!editor) return;
    if (!editor.doc.isInitialized) this.ensureEditorInitialized();
    this.ensureAgentPlugin(editor);
    const liveContext = this._editorAgent?.getContext() ?? this.agentContext;
    const context = this._editorAgent?.getContext('document') ?? liveContext;
    if (!context) {
      this.agentError = '文档上下文还没有准备好，请稍后再试。';
      this.cdr.markForCheck();
      return;
    }

    if (liveContext?.scope === 'selection') this.renderAgentFakeRange(editor, liveContext);
    this._agentDialogClose$ = new Subject<void>();
    const {componentRef, overlayRef} = editor.doc.overlayService.createGlobalOverlay<DocumentAgentPanelComponent>({
      component: DocumentAgentPanelComponent,
      backdrop: false,
      top: '72px',
      end: '24px',
    }, this._agentDialogClose$, () => {
      this.cancelAgentChat();
      this._agentDialogClose$?.complete();
      this._agentDialogClose$ = undefined;
      this.destroyAgentFakeRange();
      this._agentOverlayRef = undefined;
      this._agentDialogComponent = undefined;
      this.agentDialogOpen = false;
      this.cdr.markForCheck();
    });

    this._agentOverlayRef = overlayRef;
    this._agentDialogComponent = componentRef;
    this.agentDialogOpen = true;
    componentRef.setInput('context', context);
    componentRef.setInput('liveContext', liveContext);
    componentRef.setInput('task', 'rewrite');
    componentRef.setInput('markdownChat', {
      adapterRegistry: editor.doc.injector.get(EDITOR_ADAPTER_REGISTRY_TOKEN),
      markdownProfile: 'hybrid',
      viewerOptions: {resourcePolicy: 'visible'},
    } satisfies DocumentAgentMarkdownViewerConfig);
    this.syncAgentDialogState();

    componentRef.instance.request.subscribe(request => void this.runAgentRequest(request));
    componentRef.instance.chatRequest.subscribe(request => void this.runAgentChatRequest(request));
    componentRef.instance.insertMarkdown.subscribe(markdown => void this.insertAgentMarkdown(markdown));
    componentRef.instance.reviewAction.subscribe(action => this.onAgentReviewAction(action));
    componentRef.instance.close.subscribe(() => this.closeAgentDialog());
  }

  closeAgentDialog(): void {
    this.cancelAgentChat();
    const overlayRef = this._agentOverlayRef;
    const close$ = this._agentDialogClose$;
    this._agentDialogClose$ = undefined;
    this._agentOverlayRef = undefined;
    this._agentDialogComponent = undefined;
    if (close$) {
      close$.next();
      close$.complete();
    }
    overlayRef?.dispose();
    this.destroyAgentFakeRange();
    this.agentDialogOpen = false;
    this.cdr.markForCheck();
  }

  private cancelAgentChat(): void {
    const abortController = this._agentChatAbort;
    if (!abortController) return;
    abortController.abort();
    this._agentChatAbort = undefined;
    this.agentBusy = false;
  }

  private renderAgentFakeRange(editor: EditorComponent, context: DocumentAgentContext): void {
    this.destroyAgentFakeRange();
    if (!context.selection) return;
    try {
      this._agentFakeRange = editor.doc.selection.createFakeRange(context.selection, {
        bgColor: 'var(--bc-select-background-color)',
      });
    } catch (error) {
      editor.doc.logger.warn(`Agent 伪选区创建失败: ${error}`);
    }
  }

  private destroyAgentFakeRange(): void {
    this._agentFakeRange?.destroy();
    this._agentFakeRange = undefined;
  }

  private syncAgentDialogState(): void {
    const componentRef = this._agentDialogComponent;
    if (!componentRef) return;

    componentRef.setInput('liveContext', this.agentContext);
    componentRef.setInput('busy', this.agentBusy);
    componentRef.setInput('error', this.agentError);
    componentRef.setInput('result', this.agentResult);
    if (this.agentReview) {
      this.agentReview = {
        ...this.agentReview,
        canRevertAll: !!this._agentReviewUndoToken &&
          this.editor?.doc?.crud.undoManager.canUndoCapturedItem(this._agentReviewUndoToken) === true,
      };
    }
    componentRef.setInput('review', this.agentReview);
  }

  async runAgentRequest(request: DocumentAgentRequest): Promise<void> {
    const context = this._editorAgent?.getContext(request.context.scope) ?? request.context;
    const editorAgent = this._editorAgent;
    if (!context || !editorAgent || this.agentBusy) return;

    this.agentBusy = true;
    this.agentError = null;
    this.agentResult = null;
    const applyContext = this.editor
      ? captureBlockCraftAgentDocumentContext(this.editor.doc)
      : null;
    this.syncAgentDialogState();
    this.cdr.markForCheck();

    try {
      const result = await editorAgent.run({
        ...request,
        context,
      });
      this._agentDialogComponent?.instance.addAssistantResult(result);

      if (result.operations.length) {
        const editor = this.editor;
        if (!editor || !applyContext) {
          throw new Error('文档上下文已失效，无法应用 Agent 修改。');
        }
        const staged = editorAgent.stageRevisionDiff(applyContext, result);
        this._agentReviewUndoToken = staged.undoItemToken;
        this.agentReview = {
          groupId: staged.groupId,
          summary: result.summary,
          operationCount: staged.applied,
          revisionCount: staged.revisionIds.length,
          canRevertAll: !!staged.undoItemToken,
        };
        if (staged.revisionIds.length) {
          const revisions = editor.doc.revisions;
          if (!revisions.currentActor) {
            revisions.setActor({
              actorId: `playground-${editor.doc.yDoc.clientID}`,
              displayName: 'Playground 调试用户',
            });
          }
          revisions.setViewMode('markup');
          this.ensureRevisionReviewUi(editor);
          this.revisionReviewPlugin?.activateRevision(staged.revisionIds[0]);
        }
        this.syncAgentDialogState();
      }
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Agent 请求失败';
      this.agentError = message;
      this._agentDialogComponent?.instance.addAssistantError(message);
    } finally {
      this.agentBusy = false;
      this.syncAgentDialogState();
      this.cdr.markForCheck();
    }
  }

  async runAgentChatRequest(request: DocumentAgentMarkdownRequest): Promise<void> {
    const editorAgent = this._editorAgent;
    const panel = this._agentDialogComponent?.instance;
    if (!editorAgent || !panel || this.agentBusy) return;

    this._agentChatAbort?.abort();
    const abortController = new AbortController();
    this._agentChatAbort = abortController;
    const messageId = panel.beginAssistantMarkdown();
    this.agentBusy = true;
    this.agentError = null;
    this.syncAgentDialogState();
    this.cdr.markForCheck();

    try {
      for await (const event of editorAgent.streamMarkdown(request, {
        signal: abortController.signal,
      })) {
        if (abortController.signal.aborted || this._agentChatAbort !== abortController) return;
        if (event.type === 'delta') {
          panel.appendAssistantMarkdown(messageId, event.delta);
        } else {
          panel.finishAssistantMarkdown(messageId, event.markdown, event.streamed);
        }
        this.cdr.markForCheck();
      }
    } catch (error) {
      if (abortController.signal.aborted) return;
      const message = error instanceof Error ? error.message : 'Agent Markdown 请求失败';
      this.agentError = message;
      panel.failAssistantMarkdown(messageId, message);
    } finally {
      if (this._agentChatAbort === abortController) {
        this._agentChatAbort = undefined;
        this.agentBusy = false;
        this.syncAgentDialogState();
        this.cdr.markForCheck();
      }
    }
  }

  async insertAgentMarkdown(markdown: string): Promise<void> {
    const editor = this.editor;
    if (!editor?.doc?.isInitialized || !markdown.trim()) return;
    if (editor.doc.isReadonly) {
      editor.doc.messageService.warn('文档当前为只读状态，无法插入 AI 回复');
      return;
    }
    const selection = editor.doc.selection.value;
    if (!selection || selection.start.type !== 'text') {
      editor.doc.messageService.warn('请先在可编辑内容中放置光标');
      return;
    }
    const adapter = editor.doc.injector
      .get(DOC_ADAPTER_SERVICE_TOKEN)
      .getAdapter(ClipboardDataType.MARKDOWN);
    if (!adapter) {
      editor.doc.messageService.warn('Markdown Adapter 未注册');
      return;
    }

    try {
      const snapshot = await adapter.toSnapshot(markdown);
      if (!snapshot.children.length) {
        editor.doc.messageService.warn('AI 回复中没有可插入的 Markdown 内容');
        return;
      }
      const result = await editor.doc.clipboard.applyPasteOption({
        type: 'markdown',
        label: 'AI Markdown',
        payload: {kind: 'snapshot', snapshot},
      }, selection);
      if (!result) editor.doc.messageService.warn('当前位置无法插入 AI Markdown');
    } catch (error) {
      editor.doc.messageService.error(
        error instanceof Error ? error.message : 'AI Markdown 插入失败',
      );
    }
  }

  private onAgentReviewAction(action: DocumentAgentReviewAction): void {
    const reviewPrompt = this.agentReview;
    const editor = this.editor;
    if (!reviewPrompt || reviewPrompt.groupId !== action.groupId || !editor) return;

    if (action.type === 'dismiss') {
      this.closeAgentDialog();
      return;
    }

    try {
      if (action.type === 'review') {
        if (!reviewPrompt.revisionCount) return;
        editor.doc.revisions.setViewMode('markup');
        this.ensureRevisionReviewUi(editor);
        this.revisionReviewPlugin?.activate(reviewPrompt.groupId);
        this.revisionPanelOpen = true;
        this.cdr.markForCheck();
        return;
      }

      if (action.type === 'accept-all') {
        if (reviewPrompt.revisionCount) {
          this.ensureRevisionReviewUi(editor);
          this.revisionReviewPlugin?.keep(reviewPrompt.groupId);
          this.revisionReviewPlugin?.activate(null);
          this._revisionReviewUi?.close();
          this.revisionPanelOpen = false;
        }
        this._agentReviewUndoToken = null;
        this.agentReview = null;
        this._agentDialogComponent?.instance.addAssistantNotice('已接受本次 AI 修改。');
        this.syncAgentDialogState();
        this.cdr.markForCheck();
        return;
      }

      const undoToken = this._agentReviewUndoToken;
      if (!undoToken || !editor.doc.crud.undoManager.undoCapturedItem(undoToken)) {
        this.agentReview = {...reviewPrompt, canRevertAll: false};
        this._agentDialogComponent?.instance.addAssistantError(
          '文档在 AI 修改后已有新的本地编辑，无法安全撤回整批修改。你仍可逐条审阅有 Diff 的修订。',
        );
        this.syncAgentDialogState();
        return;
      }

      this._agentReviewUndoToken = null;
      this.agentReview = null;
      this._agentDialogComponent?.instance.addAssistantNotice('已撤回本次 AI 的全部修改。');
      this.syncAgentDialogState();
      this.cdr.markForCheck();
    } catch (error) {
      const message = error instanceof Error ? error.message : '处理 AI 修改失败';
      this.agentError = message;
      this._agentDialogComponent?.instance.addAssistantError(message);
      this.syncAgentDialogState();
    }
  }

  private get markdownStreamRenderer() {
    const editor = this.ensureEmptyEditorReady();
    const adapter = editor.doc.injector
      .get(DOC_ADAPTER_SERVICE_TOKEN)
      .getAdapter(ClipboardDataType.MARKDOWN);

    if (!adapter) {
      throw new Error('Markdown adapter is not registered.');
    }

    return this._markdownStreamRenderer ??= new MarkdownStreamRenderer(editor.doc, adapter);
  }

  private getCurrentEditableBlock() {
    const editor = this.ensureEditorInitialized();
    const selected = editor.doc.selection.value?.firstBlock;
    if (selected && editor.doc.isEditable(selected)) {
      return selected as EditableBlockComponent;
    }

    const firstChild = editor.doc.root.firstChildren;
    if (firstChild && editor.doc.isEditable(firstChild)) {
      return firstChild as EditableBlockComponent;
    }

    return null;
  }

  private getCurrentTable() {
    const editor = this.ensureEditorInitialized();
    const tableElement = editor.doc.selection.value?.firstBlock.hostElement.closest('.table-block');
    const id = tableElement?.getAttribute('data-block-id');
    return id ? editor.doc.getBlockById(id) : null;
  }

  async insertParagraphAlignmentExamples(): Promise<void> {
    const editor = this.ensureEmptyEditorReady();
    const doc = editor.doc;
    if (doc.isReadonly) return;
    const examples = createParagraphAlignmentExamples(doc);
    doc.crud.undoManager.stopCapturing();
    doc.crud.insertBlockSnapshots(doc.rootId, 0, examples);
    doc.crud.undoManager.stopCapturing();
    this.editorInitialized = true;
    this.cdr.detectChanges();
    await doc.navigateToBlock(examples[0].id);
  }

  initializeEditor() {
    const editor = this.ensureEditorInitialized();
    this.editorInitialized = editor.doc.isInitialized;
    this.syncPageTheme();
    this._subscribeSelection();
    this.cdr.markForCheck();
  }

  toggleVirtualization() {
    const editor = this.editor;
    if (this.provider || editor?.doc?.isInitialized) {
      editor?.doc?.messageService.warn('虚拟渲染模式只能在文档初始化前切换');
      return;
    }
    this.virtualizationEnabled = !this.virtualizationEnabled;
    this.cdr.detectChanges();
  }

  loadSnapshotViewerDemo() {
    this.snapshotViewerSnapshot = this.createDemoSnapshot();
    this.snapshotViewerSource = 'demo';
    this.activeMainTab = 'viewer';
    this.activeViewerMode = 'snapshot';
    this.cdr.markForCheck();
  }

  syncSnapshotViewerFromEditor() {
    const doc = this.editor?.doc;
    const snapshot = doc?.isInitialized ? doc.exportSnapshot() : null;
    this.snapshotViewerSnapshot = snapshot
      ? JSON.parse(JSON.stringify(snapshot)) as IBlockSnapshot
      : null;
    this.snapshotViewerSource = 'current';
    this.activeMainTab = 'viewer';
    this.activeViewerMode = 'snapshot';
    this.cdr.markForCheck();
  }

  startMarkdownStreamDemo() {
    this.activeMainTab = 'viewer';
    this.activeViewerMode = 'markdown-stream';
    this.markdownStreamChunks = this.buildMarkdownStreamChunks(this.markdownStreamSource);
    this.markdownStreamIndex = 0;
    this.cdr.detectChanges();

    const viewer = this.ensureMarkdownStreamViewer(true);
    this.stopMarkdownStreamPlayback();
    viewer.replace('');
    if (this.markdownStreamChunks.length) {
      viewer.append(this.markdownStreamChunks[0]!);
      this.markdownStreamIndex = 1;
      this.scheduleMarkdownStreamPlayback();
    } else {
      viewer.finish();
    }
    this.cdr.markForCheck();
  }

  appendNextMarkdownChunk() {
    this.stopMarkdownStreamPlayback();
    const viewer = this.ensureMarkdownStreamViewer();
    if (this.markdownStreamIndex >= this.markdownStreamChunks.length) {
      return;
    }

    viewer.append(this.markdownStreamChunks[this.markdownStreamIndex]!);
    this.markdownStreamIndex += 1;
    this.cdr.markForCheck();
  }

  rewriteMarkdownStreamDemo() {
    this.stopMarkdownStreamPlayback();
    const viewer = this.ensureMarkdownStreamViewer();
    const rewritten = this.markdownStreamSource.replace('# Old title', '# New title');
    this.markdownStreamSource = rewritten;
    viewer.replace(rewritten);
    this.markdownStreamIndex = this.markdownStreamChunks.length;
    this.cdr.markForCheck();
  }

  finishMarkdownStreamDemo() {
    this.stopMarkdownStreamPlayback();
    const viewer = this.ensureMarkdownStreamViewer();
    viewer.finish();
    this.cdr.markForCheck();
  }

  onMarkdownStreamSourceInput(event: Event) {
    this.markdownStreamSource = (event.target as HTMLTextAreaElement).value;
    this.markdownStreamChunks = this.buildMarkdownStreamChunks(this.markdownStreamSource);
    this.markdownStreamIndex = 0;
    this.stopMarkdownStreamPlayback();
  }

  private buildMarkdownStreamChunks(source: string) {
    if (this.markdownStreamChunkMode === 'random') {
      return this.buildRandomMarkdownChunks(source);
    }

    const paragraphs = source.split(/(\n\n)/).filter(Boolean);
    const chunks: string[] = [];
    let buffer = '';

    for (const part of paragraphs) {
      buffer += part;
      if (part === '\n\n') {
        chunks.push(buffer);
        buffer = '';
      }
    }

    if (buffer) {
      chunks.push(buffer);
    }

    return chunks.length ? chunks : [source];
  }

  private buildRandomMarkdownChunks(source: string) {
    if (!source) {
      return [''];
    }

    const chunks: string[] = [];
    let cursor = 0;
    let seed = source.length || 1;

    while (cursor < source.length) {
      seed = (seed * 1664525 + 1013904223) % 4294967296;
      const step = 4 + (seed % 18);
      chunks.push(source.slice(cursor, cursor + step));
      cursor += step;
    }

    return chunks;
  }

  private ensureMarkdownStreamViewer(reset = false) {
    const host = this.markdownStreamHost?.nativeElement;
    if (!host) {
      throw new Error('Markdown stream host is not ready yet.');
    }

    if (reset && this._markdownStreamViewer) {
      this._markdownStreamViewer.destroy();
      this._markdownStreamViewer = null;
      host.replaceChildren();
    }

    if (!this._markdownStreamViewer) {
      this._markdownStreamViewer = createMarkdownStreamViewer({
        container: host,
        viewerOptions: this.snapshotViewerOptions,
      });
    }

    return this._markdownStreamViewer;
  }

  private scheduleMarkdownStreamPlayback() {
    this.stopMarkdownStreamPlayback();
    if (this.markdownStreamIndex >= this.markdownStreamChunks.length) {
      this.finishMarkdownStreamDemo();
      return;
    }

    this._markdownStreamPlayTimer = setTimeout(() => {
      this._markdownStreamPlayTimer = null;
      const viewer = this.ensureMarkdownStreamViewer();
      if (this.markdownStreamIndex >= this.markdownStreamChunks.length) {
        viewer.finish();
        this.cdr.markForCheck();
        return;
      }

      viewer.append(this.markdownStreamChunks[this.markdownStreamIndex]!);
      this.markdownStreamIndex += 1;
      this.cdr.markForCheck();
      this.scheduleMarkdownStreamPlayback();
    }, MARKDOWN_STREAM_INTERVAL_MS);
  }

  private stopMarkdownStreamPlayback() {
    if (this._markdownStreamPlayTimer !== null) {
      clearTimeout(this._markdownStreamPlayTimer);
      this._markdownStreamPlayTimer = null;
    }
  }

  toggleTheme() {
    const editor = this.ensureEditorInitialized();
    editor.doc.toggleTheme(editor.doc.theme === 'dark' ? 'light' : 'dark');
    this.syncPageTheme();
  }

  private syncPageTheme() {
    const theme = this.editor?.doc?.theme === 'dark' ? 'dark' : 'light';
    document.documentElement.setAttribute('data-theme', theme);
    document.documentElement.setAttribute('data-color-scheme', theme);
    document.body.style.backgroundColor = 'var(--bc-bg-primary)';
    document.body.style.color = 'var(--bc-color)';
  }

  toggleReadonly() {
    const editor = this.ensureEditorInitialized();
    editor.doc.toggleReadonly(!editor.doc.isReadonly);
  }

  toggleRevisionMode() {
    const editor = this.ensureEditorInitialized();
    const revisions = editor.doc.revisions;

    if (revisions.mode === 'track') {
      revisions.setMode('off');
    } else {
      if (!revisions.currentActor) {
        revisions.setActor({
          actorId: `playground-${editor.doc.yDoc.clientID}`,
          displayName: 'Playground 调试用户',
        });
      }
      revisions.setMode('track');
    }

    this.cdr.markForCheck();
  }

  toggleRevisionPanel(): void {
    const editor = this.ensureEditorInitialized();
    this.ensureRevisionReviewUi(editor);
    this.revisionPanelOpen = !this.revisionPanelOpen;
    this.cdr.markForCheck();
  }

  onRevisionReviewIntent(intent: RevisionReviewIntent): void {
    if (intent.type === 'close') {
      this.revisionPanelOpen = false;
      this.cdr.markForCheck();
      return;
    }
    const editor = this.ensureEditorInitialized();
    this.ensureRevisionReviewUi(editor);
    this._revisionReviewUi?.handleIntent(intent);
  }

  private ensureRevisionReviewUi(editor: EditorComponent): void {
    if (this._revisionReviewDoc === editor.doc && this._revisionReviewUi) {
      this._revisionReviewUi.attach();
      return;
    }
    this._revisionReviewUi?.destroy();
    const review = editor.doc.plugins.find(
      plugin => plugin instanceof RevisionReviewPlugin,
    );
    if (!review) {
      throw new Error('RevisionReviewPlugin is not registered.');
    }
    this._revisionReviewDoc = editor.doc;
    this._revisionReviewUi = new RevisionReviewUiController(
      editor.doc,
      review,
      {canReview: () => true},
    );
    this._revisionReviewUi.attach();
  }

  toggleCopyFilter() {
    const editor = this.requireEditor();
    if (this.copyFilterActive) {
      this._disposeCopyFilter?.();
      this._disposeCopyFilter = null;
      this.copyFilterActive = false;
    } else {
      // 复制时清除行内链接属性 a:link（其余内容保留）
      this._disposeCopyFilter = editor.doc.clipboard.registerCopyFilter({
        stripAttributes: ['a:link'],
      });
      this.copyFilterActive = true;
    }
    this.cdr.markForCheck();
  }

  insertTestText() {
    const block = this.getCurrentEditableBlock();
    if (!block) {
      return;
    }

    block.yText.applyDelta([
      { insert: 'aa ' },
      { retain: 5 },
      { retain: 6, attributes: { 's:color': 'red' } },
      { insert: ' bb ', attributes: { 's:color': 'red' } },
      { retain: 5 },
      { insert: ' cc.    ', attributes: { 'a:bold': true } }
    ]);
  }

  appendDebugParagraphs() {
    const editor = this.ensureEditorInitialized();
    const snapshots = Array.from({ length: 100 }, (_, index) =>
      editor.doc.schemas.createSnapshot('paragraph', [[{ insert: `hello {${index}}` }]])
    );
    editor.doc.crud.insertBlockSnapshots(editor.doc.rootId, 0, snapshots);
  }

  logDocument() {
    const editor = this.ensureEditorInitialized();
    // @ts-ignore
    console.log(editor.doc.crud.yBlockMap.toJSON(), editor.doc.vm.store);
    console.log(editor.doc.exportSnapshot());
  }

  logSelection() {
    const editor = this.ensureEditorInitialized();
    const selection = document.getSelection();
    const domRange = selection && selection.rangeCount ? selection.getRangeAt(0) : null;
    console.log(editor.doc.selection.value, domRange);
  }

  listenUpdate() {
    if (this.isListeningUpdate) {
      return;
    }

    const editor = this.ensureEditorInitialized();
    this.isListeningUpdate = true;
    editor.doc.crud.yDoc.on('update', (update: Uint8Array) => {
      this.updateList.push(update);
    });
  }

  runYjsTest() {
    const doc = new Y.Doc({ gc: false });
    const text = doc.getText('t');
    text.insert(0, 'Hello');

    const snapshot = Y.snapshot(doc);
    text.insert(5, ' World');
    const fullUpdate = Y.encodeStateAsUpdate(doc);

    const restoredBase = new Y.Doc({ gc: false });
    Y.applyUpdate(restoredBase, fullUpdate);

    const tempDoc = new Y.Doc({ gc: false });
    Y.applyUpdate(tempDoc, fullUpdate);
    const snapshotDoc = Y.createDocFromSnapshot(tempDoc, snapshot);
    const snapshotUpdate = Y.encodeStateAsUpdate(snapshotDoc);

    const restoredSnapshotDoc = new Y.Doc({ gc: false });
    Y.applyUpdate(restoredSnapshotDoc, snapshotUpdate);

    console.log('当前文档完整内容:', doc.getText('t').toString());
    console.log('从 snapshot 恢复内容:', restoredSnapshotDoc.getText('t').toString());
  }

  async renderMarkdown(markdown: string) {
    // Renderer is reserved for the debug stream preview. File import goes
    // through ClipboardManager so editor mutations keep normal paste semantics.
    this.stopMarkdownStreamTest();
    await this.markdownStreamRenderer.replace(markdown, {
      immediate: true
    });
  }

  appendMarkdownChunk(chunk: string) {
    return this.markdownStreamRenderer.append(chunk);
  }

  flushMarkdownStream() {
    return this.markdownStreamRenderer.flush();
  }

  clearMarkdownStream() {
    return this.markdownStreamRenderer.clear({
      immediate: true
    });
  }

  onMarkdownStreamTestSourceInput(event: Event) {
    this.stopMarkdownStreamTest();
    this.markdownStreamTestSource = (event.target as HTMLTextAreaElement).value;
    this.markdownStreamTestError = null;
  }

  resetMarkdownStreamTestSource() {
    this.stopMarkdownStreamTest();
    this.markdownStreamTestSource = DEFAULT_MARKDOWN_STREAM_TEST_SOURCE;
    this.markdownStreamTestError = null;
  }

  startMarkdownStreamTest() {
    this.stopMarkdownStreamTest();
    const runId = ++this._markdownTestRunId;
    const markdown = this.markdownStreamTestSource;
    const chars = Array.from(markdown);
    const chunkSize = Math.max(
      MARKDOWN_STREAM_TEST_MIN_CHUNK_SIZE,
      Math.ceil(chars.length / MARKDOWN_STREAM_TEST_MAX_CHUNKS),
    );
    const chunks = Array.from(
      { length: Math.ceil(chars.length / chunkSize) },
      (_, index) => chars.slice(index * chunkSize, (index + 1) * chunkSize).join('')
    );

    this.markdownStreamTestRunning = true;
    this.markdownStreamTestError = null;

    let cursor = 0;
    const tick = () => {
      if (runId !== this._markdownTestRunId) {
        return;
      }
      if (cursor >= chunks.length) {
        this._markdownTestTimer = null;
        void Promise.resolve()
          .then(() => this.flushMarkdownStream())
          .then(() => {
            if (runId === this._markdownTestRunId) {
              this.markdownStreamTestRunning = false;
              this.cdr.markForCheck();
            }
          })
          .catch(error => this.handleMarkdownStreamTestError(runId, error));
        return;
      }

      const chunk = chunks[cursor]!;
      cursor += 1;
      void Promise.resolve()
        .then(() => this.appendMarkdownChunk(chunk))
        .catch(error => this.handleMarkdownStreamTestError(runId, error));
      this._markdownTestTimer = window.setTimeout(tick, MARKDOWN_STREAM_INTERVAL_MS);
    };

    void Promise.resolve()
      .then(() => this.clearMarkdownStream())
      .then(() => {
        if (runId === this._markdownTestRunId) {
          tick();
        }
      })
      .catch(error => this.handleMarkdownStreamTestError(runId, error));
  }

  stopMarkdownStreamTest() {
    this._markdownTestRunId += 1;
    if (this._markdownTestTimer !== null) {
      clearTimeout(this._markdownTestTimer);
      this._markdownTestTimer = null;
    }
    this.markdownStreamTestRunning = false;
    this.cdr.markForCheck();
  }

  private handleMarkdownStreamTestError(runId: number, error: unknown) {
    if (runId !== this._markdownTestRunId) {
      return;
    }
    this.stopMarkdownStreamTest();
    this.markdownStreamTestError = error instanceof Error
      ? error.message
      : `${error}`;
    this.cdr.markForCheck();
  }

  async exportPdf() {
    const editor = this.ensureEditorInitialized();
    const result = await new DocExportManager(editor.doc).exportToPdf('blockcraft-export-test.pdf', {
      // 不传 pagination：分页启用时复用当前稳定布局；连续布局时复用插件当前配置重新排版。
    });
    if (result.warnings.length) {
      editor.doc.messageService.warn(
        `PDF 打印面包含 ${result.warnings.length} 项降级资源`,
      );
    }
  }

  async importMarkdown() {
    const editor = this.ensureEditorInitialized();
    const files = await editor.doc.injector.get(DOC_FILE_SERVICE_TOKEN).inputFiles('.md', false);
    if (!files?.length) {
      return;
    }

    const text = await files[0]!.text();
    const adapter = editor.doc.injector
      .get(DOC_ADAPTER_SERVICE_TOKEN)
      .getAdapter(ClipboardDataType.MARKDOWN);
    if (!adapter) {
      editor.doc.messageService.warn('Markdown adapter 未注册');
      return;
    }

    // 文件导入属于编辑操作，不属于流式预览。先停止模拟流，避免旧定时器
    // 在 Paste 事务完成后继续写入；随后复用 ClipboardManager 的选区、
    // readonly、事务、Undo 和选区恢复规则。
    if (!checkIncomingSourceSize(editor.doc, adapter, text)) return;
    const snapshot = await adapter.toSnapshot(text);
    if (!snapshot.children.length) {
      editor.doc.messageService.warn('Markdown 中没有可导入的内容');
      return;
    }

    if (!checkIncomingContentSize(editor.doc, {snapshots: snapshot.children as IBlockSnapshot[]})) return;
    this.stopMarkdownStreamTest();
    let selection = editor.doc.selection.value;
    if (!selection || selection.start.type !== 'text') {
      editor.doc.selection.setCursorAtBlock(editor.doc.root, false, false);
      selection = editor.doc.selection.value;
    }
    if (!selection || selection.start.type !== 'text') {
      editor.doc.messageService.warn('请先在可编辑内容中放置光标');
      return;
    }

    const result = await editor.doc.clipboard.applyPasteOption({
      type: 'markdown',
      label: 'Markdown',
      payload: {kind: 'snapshot', snapshot},
    }, selection);
    if (!result) {
      editor.doc.messageService.warn('当前位置无法导入 Markdown');
    }
  }

  async exportMarkdown() {
    const editor = this.ensureEditorInitialized();
    const adapter = editor.doc.injector
      .get(DOC_ADAPTER_SERVICE_TOKEN)
      .getAdapter(ClipboardDataType.MARKDOWN);
    if (!adapter) {
      editor.doc.messageService.warn('Markdown Adapter 未注册');
      return;
    }
    const markdown = await adapter.fromSnapshot(
      editor.doc.revisions.projectFinalSnapshot(),
    );
    await downloadFile(
      new Blob([markdown], {type: 'text/markdown'}),
      'blockcraft-export-test.md',
    );
  }

  async importWord() {
    const editor = this.ensureEditorInitialized();
    const fileService = editor.doc.injector.get(DOC_FILE_SERVICE_TOKEN);
    const files = await fileService.inputFiles('.docx,.doc', false);
    if (!files?.length) {
      return;
    }

    const file = files[0]!;
    try {
      const buffer = await file.arrayBuffer();
      const {
        detectWordDocumentFormat,
        extractHtmlFromPseudoDoc,
        parseDocx,
        DocxParseError,
      } = await import('@ccc/blockcraft/adapters/docx');

      const format = detectWordDocumentFormat(buffer);
      let rootSnapshot: IBlockSnapshot;
      let summary = '';
      let warningsCount = 0;
      let importedPageSetup: import('@ccc/blockcraft/adapters/docx').DocxPageSetup | undefined;

      if (format === 'html') {
        const html = extractHtmlFromPseudoDoc(buffer);
        const htmlAdapter = editor.doc.injector.get(DOC_ADAPTER_SERVICE_TOKEN).getAdapter(ClipboardDataType.HTML);
        if (!htmlAdapter) {
          editor.doc.messageService.warn('HTML adapter 未注册，无法导入伪 .doc 文档');
          return;
        }
        rootSnapshot = await htmlAdapter.toSnapshot(html);
        summary = `已按 HTML 伪 .doc 导入「${file.name}」`;
      } else if (format === 'docx') {
        const result = await parseDocx(buffer, {fileService});
        rootSnapshot = result.snapshot as IBlockSnapshot;
        importedPageSetup = result.pageSetup;
        warningsCount = result.warnings.length;
        const {stats} = result;
        const extras = [
          stats.textBoxes ? `${stats.textBoxes} 文本框` : '',
          stats.shapes ? `${stats.shapes} 形状` : '',
          stats.wordArts ? `${stats.wordArts} 艺术字` : '',
          stats.floatingObjects ? `含 ${stats.floatingObjects} 浮动对象` : '',
        ].filter(Boolean).join('、');
        summary = `已导入「${result.title || file.name}」：${stats.headings} 标题、${stats.paragraphs} 段落、${stats.listItems} 列表、${stats.tables} 表格、${stats.images} 图片${extras ? `（${extras}）` : ''}`;
        if (result.warnings.length) {
          console.warn('[playground] DOCX import warnings:', result.warnings);
        }
        console.info('[playground] DOCX import stats:', stats, 'pageSetup:', importedPageSetup);
      } else if (format === 'legacy-doc') {
        editor.doc.messageService.warn('检测到旧版 Word 97–2003 二进制格式（.doc），暂不支持纯前端直接解析，请另存为 .docx 后重试');
        return;
      } else if (format === 'rtf') {
        editor.doc.messageService.warn('检测到 RTF 格式，暂不支持直接导入，请另存为 .docx 后重试');
        return;
      } else {
        throw new DocxParseError('invalid-zip', '无法识别的文件格式，请选择有效的 .docx 文件');
      }

      const children = (rootSnapshot.children as IBlockSnapshot[] | undefined) ?? [];
      if (!children.length) {
        editor.doc.messageService.warn('Word 文档中没有可导入的内容');
        return;
      }
      if (!checkIncomingContentSize(editor.doc, {snapshots: children})) return;

      this.stopMarkdownStreamTest();
      const prepared = this.prepareImportedSnapshotChildren(rootSnapshot, editor.doc);
      editor.doc.crud.transact(() => {
        const existingCount = editor.doc.root.childrenLength;
        if (existingCount > 0) {
          editor.doc.crud.deleteBlocks(editor.doc.rootId, 0, existingCount, false);
        }
        editor.doc.crud.insertBlocks(editor.doc.rootId, 0, prepared);
      });

      // Word imports default to paginated view and apply parsed page geometry / header / footer
      const pagination = this.paginationPlugin;
      if (pagination) {
        if (importedPageSetup) {
          const headerSlots = {
            left: importedPageSetup.header?.left ?? '',
            center: importedPageSetup.header?.center ?? '',
            right: importedPageSetup.header?.right ?? '',
          };
          const footerSlots = {
            left: importedPageSetup.footer?.left ?? '',
            center: importedPageSetup.footer?.center ?? '',
            right: importedPageSetup.footer?.right ?? '',
          };
          const pn = importedPageSetup.pageNumber;
          if (pn?.enabled) {
            const [area, slot] = pn.position.split('-') as ['header' | 'footer', 'left' | 'center' | 'right'];
            const target = area === 'header' ? headerSlots : footerSlots;
            if (!target[slot]) target[slot] = pn.template;
          }
          const hasHeader = Boolean(headerSlots.left || headerSlots.center || headerSlots.right);
          const hasFooter = Boolean(footerSlots.left || footerSlots.center || footerSlots.right);
          pagination.updateConfig({
            pageSize: importedPageSetup.pageSize,
            orientation: importedPageSetup.orientation,
            margins: importedPageSetup.margins,
            header: hasHeader
              ? {...headerSlots, ...(importedPageSetup.headerDistance !== undefined ? {distance: importedPageSetup.headerDistance} : {})}
              : undefined,
            footer: hasFooter
              ? {...footerSlots, ...(importedPageSetup.footerDistance !== undefined ? {distance: importedPageSetup.footerDistance} : {})}
              : undefined,
          });
        }
        pagination.enable();
      }

      this.editorInitialized = true;
      this.cdr.markForCheck();

      if (warningsCount > 0) {
        editor.doc.messageService.warn(`${summary}（${warningsCount} 条降级提示，详见控制台）`);
      } else {
        editor.doc.messageService.success(summary);
      }
    } catch (error) {
      console.error('Import Word failed:', error);
      editor.doc.messageService.error(
        error instanceof Error ? `Word 导入失败：${error.message}` : 'Word 导入失败',
      );
    }
  }

  async importHTML() {
    const editor = this.ensureEditorInitialized();
    const files = await editor.doc.injector.get(DOC_FILE_SERVICE_TOKEN).inputFiles('.html', false);
    if (!files?.length) {
      return;
    }

    const text = await files[0]!.text();
    const adapter = editor.doc.injector.get(DOC_ADAPTER_SERVICE_TOKEN).getAdapter(ClipboardDataType.HTML);
    if (!adapter) {
      return;
    }

    if (!checkIncomingSourceSize(editor.doc, adapter, text)) return;
    const snapshot = await adapter.toSnapshot(text);
    if (!snapshot) {
      return;
    }

    if (!checkIncomingContentSize(editor.doc, {snapshots: snapshot.children as IBlockSnapshot[]})) return;
    editor.doc.crud.insertBlockSnapshots(editor.doc.rootId, 0, snapshot.children as IBlockSnapshot[]);
  }

  async importBlockSnapshotTxt() {
    const editor = this.ensureEditorInitialized();
    const files = await editor.doc.injector.get(DOC_FILE_SERVICE_TOKEN).inputFiles('.txt', false);
    if (!files?.length) {
      return;
    }

    try {
      const text = await files[0]!.text();
      const rootSnapshot = this.parseBlockSnapshotText(text);
      if (!checkIncomingContentSize(editor.doc, {snapshots: rootSnapshot.children as IBlockSnapshot[]})) return;
      const children = this.prepareImportedSnapshotChildren(rootSnapshot, editor.doc);

      if (!children.length) {
        editor.doc.messageService.warn('TXT 中没有可导入的 blocks');
        return;
      }

      editor.doc.crud.insertBlockSnapshots(editor.doc.rootId, editor.doc.root.childrenLength, children);
      editor.doc.messageService.success(`已导入 ${children.length} 个 blocks`);
      this.editorInitialized = true;
      this.cdr.markForCheck();
    } catch (error) {
      console.error('Import block snapshot txt failed:', error);
      editor.doc.messageService.error(
        error instanceof Error ? `导入失败：${error.message}` : '导入失败：无法解析 TXT Snapshot'
      );
    }
  }

  private parseBlockSnapshotText(text: string): IBlockSnapshot {
    const jsonText = extractFirstJsonObject(text);
    const value = JSON.parse(jsonText) as unknown;
    if (!isBlockSnapshotLike(value) || value.flavour !== 'root' || value.nodeType !== 'root') {
      throw new Error('文件内容不是 root BlockSnapshot');
    }

    return value;
  }

  private prepareImportedSnapshotChildren(rootSnapshot: IBlockSnapshot, doc: BlockCraft.Doc): IBlockSnapshot[] {
    const unsupported = this.collectUnsupportedSnapshotFlavours(rootSnapshot, doc);
    if (unsupported.length) {
      throw new Error(`存在未注册 block：${unsupported.join(', ')}`);
    }

    const children = JSON.parse(JSON.stringify(rootSnapshot.children || [])) as IBlockSnapshot[];
    replaceSnapshotsIdDeeply(children);
    return children;
  }

  private collectUnsupportedSnapshotFlavours(rootSnapshot: IBlockSnapshot, doc: BlockCraft.Doc): string[] {
    const unsupported = new Set<string>();
    const visit = (snapshot: IBlockSnapshot) => {
      if (!doc.schemas.has(snapshot.flavour)) {
        unsupported.add(snapshot.flavour);
      }
      if (snapshot.nodeType === 'root' || snapshot.nodeType === 'block') {
        snapshot.children.forEach(visit);
      }
    };

    visit(rootSnapshot);
    return [...unsupported];
  }

  fixTable() {
    const table = this.getCurrentTable();
    if (table) {
      fixTable.call(table as any);
    }
  }

  logTable() {
    const table = this.getCurrentTable();
    if (table) {
      debugTableMerge.call(table as any);
    }
  }

  enterRoom() {
    if (this.provider) this.quitRoom();

    const editor = this.requireEditor();
    this.enablePlaygroundIdlePrefetch(editor);
    this._collabAmbiguousRootLogged = false;

    const provider = this.provider = new WebsocketProvider(
      // 'ws://ws-doc-v2.cses7.com/collaboration',
      "ws://196.168.1.153:1234",
      // 'ws://196.168.1.153:1234',
      // 'ws://ws-doc.cses7.com',
      // "ws://ws-doc-pre.cses7.com/collaboration",
      // 'ws://193.168.2.100:30204/collaborate',
      editor.docId,
      editor.doc.yDoc,
      {
        disableBc: false,
      },
    );

    const initializeFromCollaboration = () => {
      if (this.provider !== provider) return;
      if (editor.doc.isInitialized) {
        this._completeCollaborationInitialization();
        return;
      }

      const resolution = resolveCollaborationRoot(editor.doc.yBlockMap, editor.docId);
      if (resolution.status === 'missing') return;
      if (resolution.status === 'ambiguous') {
        if (!this._collabAmbiguousRootLogged) {
          this._collabAmbiguousRootLogged = true;
          console.error(
            'Collaboration room contains multiple root blocks; initialization aborted:',
            resolution.rootIds,
          );
        }
        return;
      }

      editor.doc.initByYBlock(resolution.root, this.editorDocumentSurface);
      this.editorInitialized = editor.doc.isInitialized;
      this.syncPageTheme();
      this._subscribeSelection();
      this.cdr.markForCheck();
      this._completeCollaborationInitialization();
    };

    let initializationScheduled = false;
    const scheduleInitialization = () => {
      if (initializationScheduled) return;
      initializationScheduled = true;
      queueMicrotask(() => {
        initializationScheduled = false;
        initializeFromCollaboration();
      });
    };

    this._collabInitHandler = scheduleInitialization;
    editor.doc.yDoc.on('update', scheduleInitialization);

    this._collabSyncHandler = isSynced => {
      if (isSynced) scheduleInitialization();
    };
    provider.on('sync', this._collabSyncHandler);

    // Handles data that was already present before provider listeners were attached.
    scheduleInitialization();

    const uid = generateId(11)
    const awa = this._awareness = new BlockCraftAwareness(editor.doc, provider.awareness)
    awa.setLocalUser({
      id: uid,
      name: uid,
    })
  }

  quitRoom() {
    this._clearCollaborationInitializationListeners();
    this._awareness?.destroy();
    this._awareness = undefined;
    this.provider?.destroy();
    this.provider = undefined;
  }

  private _completeCollaborationInitialization() {
    this._clearCollaborationInitializationListeners();
  }

  private _clearCollaborationInitializationListeners() {
    const editor = this.editor;
    if (editor && this._collabInitHandler) {
      editor.doc.yDoc.off('update', this._collabInitHandler);
    }
    if (this.provider && this._collabSyncHandler) {
      this.provider.off('sync', this._collabSyncHandler);
    }
    this._collabInitHandler = undefined;
    this._collabSyncHandler = undefined;
  }

  startDemo() {
    const editor = this.ensureEditorInitialized();
    this._demoController?.destroy();
    this._demoController = new PresentationController(editor.doc, {
      cover: {
        banner: {
          url: 'https://picsum.photos/1920/1080?random'
        },
        author: {
          name: 'Demo Author',
          avatar: 'https://picsum.photos/200/300?random',
          info: 'Demo Author Description'
        },
        title: 'Demo Presentation'
      }
    });
    this._demoController.start();
  }

  // ─── Consistency Monitor (focused block only) ───

  toggleMonitor() {
    if (this.isMonitorActive) {
      this.stopMonitor();
    } else {
      this.startMonitor();
    }
  }

  private startMonitor() {
    this.ensureEditorInitialized();
    this.isMonitorActive = true;
    this.refreshMonitor();
    this._monitorTimer = setInterval(() => {
      this.refreshMonitor();
    }, 300);
  }

  private stopMonitor() {
    this.isMonitorActive = false;
    this.monitorOutput = '';
    this.monitorStatus = 'none';
    if (this._monitorTimer) {
      clearInterval(this._monitorTimer);
      this._monitorTimer = null;
    }
  }

  private refreshMonitor() {
    const block = this.getFocusedEditableBlock();
    if (!block) {
      this.monitorOutput = '(光标不在可编辑块上)';
      this.monitorStatus = 'none';
      this.cdr.markForCheck();
      return;
    }

    try {
      this.monitorOutput = this.buildMonitorOutput(block);
    } catch (e) {
      this.monitorOutput = `ERROR: ${(e as Error).message}`;
      this.monitorStatus = 'error';
    }
    this.cdr.markForCheck();
  }

  private buildMonitorOutput(block: EditableBlockComponent): string {
    const lines: string[] = [];
    const yDeltas = block.yText.toDelta() as any[];
    const leaves = (block as any).runtime.scrollBlot.leaves as any[];
    const container = (block as any).runtime.container as HTMLElement;
    const cElements = Array.from(container.querySelectorAll('c-element'))
      .filter((el: Element) => !el.classList.contains('bc-end-break'));

    lines.push(`${block.flavour} · ${block.id.slice(0, 8)}`);
    lines.push('');

    const fmtAttrs = (a: any) => {
      if (!a || !Object.keys(a).length) return '';
      const short = Object.entries(a).map(([k, v]) => v === true ? k : `${k}:${v}`).join(',');
      return ` {${short}}`;
    };

    // Delta
    lines.push(`Delta (${yDeltas.length})`);
    yDeltas.forEach((d: any, i: number) => {
      if (typeof d.insert === 'string') {
        lines.push(`  [${i}] "${this.truncate(d.insert, 30)}"${fmtAttrs(d.attributes)}  len=${d.insert.length}`);
      } else {
        const key = Object.keys(d.insert)[0];
        lines.push(`  [${i}] □${key}${fmtAttrs(d.attributes)}  len=1`);
      }
    });

    // Blot
    lines.push(`Blot (${leaves.length})`);
    leaves.forEach((l: any, i: number) => {
      if ('text' in l && typeof l.text === 'string') {
        lines.push(`  [${i}] "${this.truncate(l.text, 30)}"${fmtAttrs(l.attrs)}  len=${l.length}`);
      } else {
        lines.push(`  [${i}] □embed${fmtAttrs(l.attrs)}  len=${l.length}`);
      }
    });

    // DOM
    lines.push(`DOM (${cElements.length})`);
    cElements.forEach((el: Element, i: number) => {
      const ct = el.querySelector('c-text');
      if (ct) {
        lines.push(`  [${i}] "${this.truncate(ct.textContent || '', 30)}"  len=${(ct.textContent || '').length}`);
      } else {
        lines.push(`  [${i}] □embed  len=1`);
      }
    });

    // Diff
    const diffs: string[] = [];
    if (yDeltas.length !== leaves.length) diffs.push(`段数: Delta(${yDeltas.length}) ≠ Blot(${leaves.length})`);
    if (yDeltas.length !== cElements.length) diffs.push(`段数: Delta(${yDeltas.length}) ≠ DOM(${cElements.length})`);

    const minLen = Math.min(yDeltas.length, leaves.length, cElements.length);
    for (let i = 0; i < minLen; i++) {
      const yd = yDeltas[i];
      const leaf = leaves[i] as any;
      const el = cElements[i];

      const yStr = typeof yd.insert === 'string' ? yd.insert : null;
      const bStr = 'text' in leaf ? leaf.text : null;
      const ct = el.querySelector('c-text');
      const dStr = ct ? (ct.textContent || '') : null;

      if (yStr !== null && bStr !== null && yStr !== bStr)
        diffs.push(`[${i}] text: Delta="${this.truncate(yStr, 20)}" ≠ Blot="${this.truncate(bStr, 20)}"`);
      if (yStr !== null && dStr !== null && yStr !== dStr)
        diffs.push(`[${i}] text: Delta="${this.truncate(yStr, 20)}" ≠ DOM="${this.truncate(dStr, 20)}"`);
      if (bStr !== null && dStr !== null && bStr !== dStr)
        diffs.push(`[${i}] text: Blot="${this.truncate(bStr, 20)}" ≠ DOM="${this.truncate(dStr, 20)}"`);
    }

    const maxSegs = Math.max(yDeltas.length, leaves.length, cElements.length);
    for (let i = minLen; i < maxSegs; i++) {
      const has = [i < yDeltas.length ? 'Delta' : null, i < leaves.length ? 'Blot' : null, i < cElements.length ? 'DOM' : null].filter(Boolean);
      const missing = [i >= yDeltas.length ? 'Delta' : null, i >= leaves.length ? 'Blot' : null, i >= cElements.length ? 'DOM' : null].filter(Boolean);
      diffs.push(`[${i}] 仅存在于 ${has.join(',')}，缺失于 ${missing.join(',')}`);
    }

    lines.push('');
    if (diffs.length) {
      lines.push(`✗ ${diffs.length} 处不一致:`);
      diffs.forEach(d => lines.push(`  ${d}`));
      this.monitorStatus = 'error';
    } else {
      lines.push('✓ Delta / Blot / DOM 三方一致');
      this.monitorStatus = 'ok';
    }

    return lines.join('\n');
  }

  private truncate(s: string, max: number): string {
    return s.length > max ? s.slice(0, max) + '…' : s;
  }

  // ─── Collaborative Simulation ───

  onSimSettingChange(type: 'users' | 'interval', event: Event) {
    const val = +(event.target as HTMLInputElement).value;
    if (type === 'users') this.simUserCount = val;
    else this.simIntervalMs = val;
    if (this.isSimulationRunning && this.simulationMode === 'random-text') {
      this.restartSimTimer();
    }
  }

  setSimulationMode(mode: CollaborationSimulationMode) {
    if (mode === this.simulationMode) return;
    const shouldRestart = this.isSimulationRunning;
    if (shouldRestart) this.stopSimulation();
    this.simulationMode = mode;
    if (shouldRestart) this.startSimulation();
  }

  onImeAutoChange(event: Event) {
    this.imeAutoEnabled = (event.target as HTMLInputElement).checked;
    this._imeScenarioRunner?.setAutoEnabled(this.imeAutoEnabled);
  }

  onImeDelayChange(event: Event) {
    this.imeScenarioDelayMs = +(event.target as HTMLInputElement).value;
    this._imeScenarioRunner?.setDelayMs(this.imeScenarioDelayMs);
  }

  get canRunImeScenario() {
    return this.isSimulationRunning &&
      this.simulationMode === 'ime-race' &&
      this.imeRunnerState.hasActiveComposition;
  }

  imeScenarioLabel(scenario: ImeCollaborationScenario | null) {
    return scenario ? IME_SCENARIO_LABELS[scenario] : '等待 IME';
  }

  runImeScenario(event: PointerEvent, scenario: ImeCollaborationScenario) {
    // Keep the native composition target focused while the sidebar command runs.
    event.preventDefault();
    this._imeScenarioRunner?.runNow(scenario);
  }

  startSimulation() {
    if (this.isSimulationRunning) return;
    const editor = this.ensureEditorInitialized();
    const session = new ShadowCollaborationSession(
      editor.doc.yDoc,
      (direction, error) => console.warn(`[playground] ${direction} bridge failed`, error),
    );

    this._shadowSession = session;
    this.isSimulationRunning = true;
    this.simOpCount = 0;
    try {
      if (this.simulationMode === 'random-text') {
        this.restartSimTimer();
      } else {
        this.imeRunnerState = createInitialImeRunnerState();
        this._imeScenarioRunner = new ImeCollaborationScenarioRunner({
          doc: editor.doc,
          host: editor.doc.root.hostElement,
          session,
          autoEnabled: this.imeAutoEnabled,
          delayMs: this.imeScenarioDelayMs,
          onStateChange: state => {
            this.imeRunnerState = state;
            this.simOpCount = state.appliedCount;
            this.cdr.markForCheck();
          },
          onError: error => console.warn('[playground] IME scenario failed', error),
        });
        this._imeScenarioRunner.start();
      }
    } catch (error) {
      this.stopSimulation();
      throw error;
    }
    this.cdr.markForCheck();
  }

  stopSimulation() {
    this.isSimulationRunning = false;
    if (this._simTimer) {
      clearInterval(this._simTimer);
      this._simTimer = null;
    }
    this._imeScenarioRunner?.stop();
    this._imeScenarioRunner = null;
    this._shadowSession?.destroy();
    this._shadowSession = null;
    this.cdr.markForCheck();
  }

  private restartSimTimer() {
    if (this._simTimer) clearInterval(this._simTimer);
    if (!this.isSimulationRunning || this.simulationMode !== 'random-text') {
      this._simTimer = null;
      return;
    }
    this._simTimer = setInterval(() => {
      for (let i = 0; i < this.simUserCount; i++) {
        this.performRandomOp();
      }
    }, this.simIntervalMs);
  }

  private performRandomOp() {
    const editor = this.editor;
    const session = this._shadowSession;
    if (!session || !editor?.doc?.isInitialized) return;
    const shadowDoc = session.shadowDoc;

    const activeEditableIds = new Set<string>();
    const pendingBlockIds = [editor.doc.rootId];
    while (pendingBlockIds.length) {
      const blockId = pendingBlockIds.pop()!;
      if (editor.doc.model.getNodeType(blockId) === BlockNodeType.editable) {
        activeEditableIds.add(blockId);
        continue;
      }
      pendingBlockIds.push(...editor.doc.model.getChildrenIds(blockId));
    }

    const shadowBlockMap = shadowDoc.getMap<Y.Map<any>>('blocks');
    const editableEntries: { id: string; yText: Y.Text }[] = [];
    shadowBlockMap.forEach((yBlock, id) => {
      if (!activeEditableIds.has(id)) return;
      try {
        const children = yBlock.get('children');
        if (children instanceof Y.Text) editableEntries.push({ id, yText: children });
      } catch {}
    });
    if (!editableEntries.length) return;

    // 80% chance to operate on the focused paragraph
    const focusedBlock = this.getFocusedEditableBlock();
    let target: { id: string; yText: Y.Text };
    if (focusedBlock && Math.random() < 0.8) {
      const match = editableEntries.find(e => e.id === focusedBlock.id);
      target = match || editableEntries[Math.floor(Math.random() * editableEntries.length)];
    } else {
      target = editableEntries[Math.floor(Math.random() * editableEntries.length)];
    }

    const textLen = target.yText.length;
    const chars = 'abcdefghij ';

    session.transact(() => {
      if (textLen === 0 || Math.random() < 0.7) {
        const pos = Math.floor(Math.random() * (textLen + 1));
        const len = 1 + Math.floor(Math.random() * 3);
        let text = '';
        for (let i = 0; i < len; i++) text += chars[Math.floor(Math.random() * chars.length)];
        target.yText.insert(pos, text);
      } else {
        const maxDel = Math.min(3, textLen);
        const count = 1 + Math.floor(Math.random() * maxDel);
        const start = Math.floor(Math.random() * (textLen - count + 1));
        target.yText.delete(start, count);
      }
    });

    this.simOpCount++;
    this.cdr.markForCheck();
  }
}
