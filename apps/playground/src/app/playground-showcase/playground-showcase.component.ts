import {
  AfterViewInit,
  ChangeDetectionStrategy,
  ChangeDetectorRef,
  Component,
  ElementRef,
  OnDestroy,
  computed,
  inject,
  signal,
  viewChild,
} from '@angular/core';
import { RouterLink } from '@angular/router';
import {
  BlockSelection,
  ClipboardDataType,
  DOC_ADAPTER_SERVICE_TOKEN,
  DOC_FILE_SERVICE_TOKEN,
  DocExportManager,
  EditableBlockComponent,
  EditorComponent,
  FixedTextToolbarComponent,
  IBlockSnapshot,
  ISelectionJSON,
  MarkdownStreamRenderer,
  MarkdownStreamViewer,
  PaginationPlugin,
  PresentationController,
  RevisionReviewIntent,
  RevisionReviewPanelComponent,
  RevisionReviewPlugin,
  RevisionReviewUiController,
  SnapshotViewerComponent,
  createMarkdownStreamViewer,
  downloadFile,
} from '@ccc/blockcraft';
import { Subscription } from 'rxjs';
import { EditingExperienceComponent } from '../editing-experience.component';
import { PaginationSettingsComponent } from '../pagination-settings.component';
import { createFloatingLayoutExample } from '../floating-layout.example';
import { createParagraphAlignmentExamples } from '../paragraph-alignment.examples';
import { ShadowCollaborationSession } from '../collaboration-simulator';
import {
  SHOWCASE_STREAM_MARKDOWN,
  createBlankSnapshot,
  createShowcaseSnapshot,
} from './showcase-demo.data';

type MainViewMode = 'editor' | 'snapshot' | 'stream';
type InspectorTab = 'tree' | 'json' | 'markdown' | 'selection' | 'lab';
type PresetId = 'showcase' | 'blank' | 'floating' | 'alignment';

interface BlockTreeRow {
  readonly id: string;
  readonly flavour: string;
  readonly label: string;
  readonly depth: number;
  readonly preview: string;
  readonly childCount: number;
}

interface SelectionMetaRow {
  readonly label: string;
  readonly value: string;
}

const PRESET_OPTIONS: ReadonlyArray<{ id: PresetId; label: string; desc: string }> = [
  { id: 'showcase', label: '精选功能演示', desc: '全能力零外链样本' },
  { id: 'blank', label: '空白文档', desc: '从零开始自由输入' },
  { id: 'floating', label: '浮动与图文混排', desc: '对象环绕与绝对定位' },
  { id: 'alignment', label: '段落对齐示例', desc: '两端对齐与分散对齐' },
];

function extractSnapshotText(snapshot: IBlockSnapshot): string {
  if (!Array.isArray(snapshot.children)) return '';
  if (snapshot.nodeType === 'editable') {
    return (snapshot.children as Array<{ insert?: unknown }>)
      .map(op => {
        if (typeof op.insert === 'string') return op.insert;
        if (op.insert && typeof op.insert === 'object') {
          const [key, val] = Object.entries(op.insert as Record<string, unknown>)[0] ?? [];
          if (key === 'mention') return `@${String(val ?? '')}`;
          if (key === 'latex') return `$${String(val ?? '')}$`;
          return `[${key ?? 'embed'}]`;
        }
        return '';
      })
      .join('')
      .replace(/\s+/g, ' ')
      .trim();
  }
  return '';
}

function flattenBlockTree(
  snapshot: IBlockSnapshot,
  depth = 0,
  out: BlockTreeRow[] = [],
): BlockTreeRow[] {
  const isContainer = snapshot.nodeType === 'root' || snapshot.nodeType === 'block';
  const childBlocks = isContainer && Array.isArray(snapshot.children)
    ? (snapshot.children as IBlockSnapshot[])
    : [];

  let label: string = snapshot.flavour;
  if (snapshot.flavour === 'paragraph' && typeof snapshot.props?.['heading'] === 'number') {
    label = `h${snapshot.props['heading']}`;
  }

  let preview = extractSnapshotText(snapshot);
  if (!preview) {
    if (snapshot.flavour === 'code') {
      preview = String(snapshot.props?.['lang'] ?? 'Code');
    } else if (snapshot.flavour === 'formula') {
      preview = String(snapshot.props?.['latex'] ?? 'Formula');
    } else if (snapshot.flavour === 'table') {
      preview = `${childBlocks.length} 行表格`;
    } else if (snapshot.flavour === 'mermaid') {
      preview = `Mermaid (${String(snapshot.props?.['mode'] ?? 'graph')})`;
    } else if (snapshot.flavour === 'divider') {
      preview = '分割线';
    } else if (snapshot.flavour === 'columns') {
      preview = `${childBlocks.length} 栏布局`;
    }
  }

  out.push({
    id: snapshot.id,
    flavour: snapshot.flavour,
    label,
    depth,
    preview,
    childCount: childBlocks.length,
  });

  for (const child of childBlocks) {
    flattenBlockTree(child, depth + 1, out);
  }
  return out;
}

function compactSnapshot(snapshot: IBlockSnapshot): Record<string, unknown> {
  const out: Record<string, unknown> = {
    id: snapshot.id,
    flavour: snapshot.flavour,
    nodeType: snapshot.nodeType,
  };
  if (snapshot.props && Object.keys(snapshot.props).length > 0) {
    out['props'] = snapshot.props;
  }
  if (snapshot.meta && Object.keys(snapshot.meta).length > 0) {
    out['meta'] = snapshot.meta;
  }
  if (snapshot.nodeType === 'root' || snapshot.nodeType === 'block') {
    out['children'] = (snapshot.children as IBlockSnapshot[]).map(compactSnapshot);
  } else if (Array.isArray(snapshot.children) && snapshot.children.length > 0) {
    out['children'] = snapshot.children;
  }
  return out;
}

function countStats(snapshot: IBlockSnapshot): { blocks: number; chars: number } {
  let blocks = snapshot.nodeType === 'root' ? 0 : 1;
  let chars = extractSnapshotText(snapshot).length;
  if ((snapshot.nodeType === 'root' || snapshot.nodeType === 'block') && Array.isArray(snapshot.children)) {
    for (const child of snapshot.children as IBlockSnapshot[]) {
      const sub = countStats(child);
      blocks += sub.blocks;
      chars += sub.chars;
    }
  }
  return { blocks, chars };
}

@Component({
  selector: 'playground-showcase',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    EditorComponent,
    FixedTextToolbarComponent,
    SnapshotViewerComponent,
    PaginationSettingsComponent,
    RevisionReviewPanelComponent,
    EditingExperienceComponent,
    RouterLink,
  ],
  styleUrl: './playground-showcase.component.scss',
  template: `
    <div class="playground-studio">
      <!-- Whisper-quiet 48px Studio Header -->
      <header class="studio-bar">
        <div class="studio-bar__left">
          <a class="studio-brand" routerLink="/">
            <span class="studio-brand__mark" aria-hidden="true">
              <svg viewBox="0 0 36 36" width="22" height="22" fill="none">
                <rect x="2" y="2" width="32" height="32" fill="var(--sp-ink, #14171a)"/>
                <rect x="7" y="7" width="10" height="10" fill="var(--sp-paper, #f7f6f2)"/>
                <rect x="19" y="7" width="10" height="10" fill="var(--sp-cobalt-fill, #2b4bff)"/>
                <rect x="7" y="19" width="22" height="10" fill="var(--sp-paper, #f7f6f2)"/>
              </svg>
            </span>
            <span class="studio-brand__name">BLOCKCRAFT</span>
            <span class="studio-brand__tag">PLAYGROUND</span>
          </a>

          <span class="studio-divider" aria-hidden="true"></span>

          <details class="studio-menu" #presetMenu>
            <summary class="studio-menu__trigger">
              <span>{{ activePresetLabel() }}</span>
              <svg viewBox="0 0 16 16" width="12" height="12" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                <path d="m4.5 6.5 3.5 3.5 3.5-3.5"/>
              </svg>
            </summary>
            <div class="studio-menu__panel" role="menu">
              <span class="studio-menu__label">预设文档</span>
              @for (preset of presetOptions; track preset.id) {
                <button
                  type="button"
                  class="studio-menu__item"
                  [class.studio-menu__item--active]="activePreset() === preset.id"
                  (click)="loadPreset(preset.id); presetMenu.open = false">
                  <span>{{ preset.label }}</span>
                  <span class="studio-menu__meta">{{ preset.desc }}</span>
                </button>
              }
              <div class="studio-menu__sep"></div>
              <span class="studio-menu__label">专项演示与工程台</span>
              <a class="studio-menu__item" routerLink="/template" (click)="presetMenu.open = false">
                <span>模板装饰工作台</span>
                <span class="studio-menu__meta">/template</span>
              </a>
              <a class="studio-menu__item" routerLink="/examples/object-selection" (click)="presetMenu.open = false">
                <span>无 UI 对象选择示例</span>
                <span class="studio-menu__meta">/examples</span>
              </a>
              <a class="studio-menu__item" routerLink="/debug" (click)="presetMenu.open = false">
                <span>完整工程调试台</span>
                <span class="studio-menu__meta">/debug</span>
              </a>
            </div>
          </details>
        </div>

        <div class="studio-bar__center">
          <div class="segmented" role="tablist" aria-label="视图模式">
            <button
              type="button"
              role="tab"
              class="segmented__btn"
              [attr.aria-selected]="mainMode() === 'editor'"
              [class.segmented__btn--active]="mainMode() === 'editor'"
              (click)="setMainMode('editor')">
              编辑器
            </button>
            <button
              type="button"
              role="tab"
              class="segmented__btn"
              [attr.aria-selected]="mainMode() === 'snapshot'"
              [class.segmented__btn--active]="mainMode() === 'snapshot'"
              (click)="setMainMode('snapshot')">
              快照预览
            </button>
            <button
              type="button"
              role="tab"
              class="segmented__btn"
              [attr.aria-selected]="mainMode() === 'stream'"
              [class.segmented__btn--active]="mainMode() === 'stream'"
              (click)="setMainMode('stream')">
              流式 Markdown
            </button>
          </div>
        </div>

        <div class="studio-bar__right">
          @if (mainMode() === 'editor') {
            <div class="segmented segmented--compact" role="group" aria-label="文档布局">
              <button
                type="button"
                class="segmented__btn"
                [attr.aria-pressed]="!paginationEnabled"
                [class.segmented__btn--active]="!paginationEnabled"
                (click)="setPaginationEnabled(false)">
                连续
              </button>
              <button
                type="button"
                class="segmented__btn"
                [attr.aria-pressed]="paginationEnabled"
                [class.segmented__btn--active]="paginationEnabled"
                (click)="setPaginationEnabled(true)">
                分页
              </button>
            </div>
          }

          <button
            type="button"
            class="studio-icon-btn"
            [class.studio-icon-btn--active]="isReadonly"
            [attr.aria-pressed]="isReadonly"
            [title]="isReadonly ? '切换为可编辑' : '切换为只读'"
            [attr.aria-label]="isReadonly ? '切换为可编辑' : '切换为只读'"
            (click)="toggleReadonly()">
            @if (isReadonly) {
              <svg viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                <rect x="3.5" y="7.5" width="9" height="6" rx="1.5"/>
                <path d="M5.5 7.5V5.25a2.5 2.5 0 0 1 5 0V7.5"/>
              </svg>
            } @else {
              <svg viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                <rect x="3.5" y="7.5" width="9" height="6" rx="1.5"/>
                <path d="M5.5 7.5V5.25a2.5 2.5 0 0 1 4.8-1"/>
              </svg>
            }
          </button>

          <details class="studio-menu" #ioMenu>
            <summary class="studio-menu__trigger">
              <span>导入 / 导出</span>
              <svg viewBox="0 0 16 16" width="12" height="12" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                <path d="m4.5 6.5 3.5 3.5 3.5-3.5"/>
              </svg>
            </summary>
            <div class="studio-menu__panel studio-menu__panel--right" role="menu">
              <button type="button" class="studio-menu__item" (click)="importMarkdownFile(); ioMenu.open = false">
                <span>导入 Markdown (.md)</span>
              </button>
              <div class="studio-menu__sep"></div>
              <button type="button" class="studio-menu__item" (click)="exportMarkdownFile(); ioMenu.open = false">
                <span>导出 Markdown (.md)</span>
              </button>
              <button type="button" class="studio-menu__item" (click)="exportJsonFile(); ioMenu.open = false">
                <span>导出 Snapshot (.json)</span>
              </button>
              <button type="button" class="studio-menu__item" (click)="exportPdfFile(); ioMenu.open = false">
                <span>导出 PDF / 打印</span>
              </button>
            </div>
          </details>

          <button
            type="button"
            class="studio-icon-btn"
            [title]="currentTheme() === 'dark' ? '切换浅色主题' : '切换深色主题'"
            [attr.aria-label]="currentTheme() === 'dark' ? '切换浅色主题' : '切换深色主题'"
            (click)="toggleTheme()">
            @if (currentTheme() === 'dark') {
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
            class="studio-btn"
            [class.studio-btn--active]="inspectorOpen()"
            [attr.aria-expanded]="inspectorOpen()"
            (click)="toggleInspector()">
            <svg viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
              <rect x="2" y="2.5" width="12" height="11" rx="2"/>
              <path d="M10 2.5v11"/>
            </svg>
            <span>检视台</span>
          </button>
        </div>
      </header>

      <!-- Main Split Body: Editorial Canvas + Plate/BlockNote Right Inspector -->
      <div class="studio-body">
        <main class="studio-main">
          @if (mainMode() === 'editor' && editorStreamVisible()) {
            <div class="editor-stream-bar">
              <div class="editor-stream-bar__info">
                <span class="alt-stage__title">编辑态流式 Markdown</span>
                <span class="pill-badge" [class.pill-badge--ok]="editorStreamRunning()" [class.pill-badge--err]="!!editorStreamError()">
                  {{ editorStreamProgressLabel() }}
                </span>
                @if (editorStreamError(); as err) {
                  <span class="editor-stream-bar__err">{{ err }}</span>
                }
              </div>
              <div class="alt-stage__actions">
                <button type="button" class="mini-btn mini-btn--primary" (click)="startEditorStreamDemo()">
                  {{ editorStreamRunning() ? '重新写入' : '开始流式写入' }}
                </button>
                <button type="button" class="mini-btn" (click)="stepEditorStreamChunk()">单步推进</button>
                <button type="button" class="mini-btn" (click)="finishEditorStream()">立即完成</button>
                <button type="button" class="mini-btn" [disabled]="!editorStreamRunning()" (click)="stopEditorStream()">停止</button>
                <button type="button" class="mini-btn" (click)="setMainMode('stream')">编辑源文本</button>
                <button type="button" class="mini-btn" title="关闭流式控制条" (click)="closeEditorStreamBar()">×</button>
              </div>
            </div>
          }

          @if (mainMode() === 'editor' && editorDoc; as doc) {
            <div class="studio-toolbar-dock">
              <bc-fixed-toolbar [doc]="doc" [stickyTop]="0" />
            </div>
          }

          <!-- Keep editor instance alive across mode switches to preserve Yjs state & undo stack -->
          <div
            class="studio-stage-wrap"
            [style.display]="mainMode() === 'editor' ? null : 'none'"
            [class.studio-stage-wrap--revision]="revisionPanelOpen()">
            <section
              class="studio-canvas"
              [class.studio-canvas--paginated]="paginationEnabled">
              <div
                class="paper-frame"
                [class.paper-frame--paginated]="paginationEnabled">
                @for (sessionKey of [editorSessionKey()]; track sessionKey) {
                  <block-craft-editor
                    #editor
                    [stickyTop]="0"
                    [showFixedToolbar]="false"
                    [virtualizationEnabled]="true"
                    [paginationSparseView]="true">
                  </block-craft-editor>
                }
              </div>
            </section>

            @if (revisionPanelOpen() && editorDoc && revisionReviewPlugin) {
              <bc-revision-review-panel
                class="studio-revision-panel"
                [doc]="editorDoc!"
                [review]="revisionReviewPlugin!"
                [canReview]="true"
                (intent)="onRevisionReviewIntent($event)">
              </bc-revision-review-panel>
            }
          </div>

          @if (mainMode() === 'editor' && paginationEnabled && paginationPlugin) {
            <bc-pagination-settings
              class="pagination-settings-float"
              [plugin]="paginationPlugin!">
            </bc-pagination-settings>
          }

          @if (mainMode() === 'snapshot') {
            <section class="alt-stage">
              <div class="alt-stage__bar">
                <div class="alt-stage__info">
                  <span class="alt-stage__title">Snapshot Viewer</span>
                  <span class="alt-stage__desc">零编辑器运行时、零 Yjs 的独立只读渲染路径，实时同步当前画布快照</span>
                </div>
                <div class="alt-stage__actions">
                  <button type="button" class="mini-btn" (click)="refreshSnapshotPreview()">立即同步</button>
                  <button type="button" class="mini-btn mini-btn--primary" (click)="setMainMode('editor')">返回编辑</button>
                </div>
              </div>
              <div class="alt-stage__scroll">
                <div class="snapshot-paper">
                  @if (previewSnapshot(); as snap) {
                    <bc-snapshot-viewer [snapshot]="snap" [options]="snapshotViewerOptions" />
                  } @else {
                    <div class="empty-hint">正在准备文档快照…</div>
                  }
                </div>
              </div>
            </section>
          }

          @if (mainMode() === 'stream') {
            <section class="alt-stage">
              <div class="alt-stage__bar">
                <div class="alt-stage__info">
                  <span class="alt-stage__title">Streaming Markdown</span>
                  <span class="alt-stage__desc">@ccc/blockcraft/markdown-stream 纯 DOM 前缀冻结与增量补丁演示</span>
                </div>
                <div class="alt-stage__actions">
                  <span class="pill-badge pill-badge--ok">{{ streamProgressLabel() }}</span>
                  <button type="button" class="mini-btn mini-btn--primary" (click)="startStreamPlayback()">
                    {{ streamPlaying() ? '重新播放' : '开始流式播放' }}
                  </button>
                  <button type="button" class="mini-btn" (click)="stepStreamChunk()">单步推进</button>
                  <button type="button" class="mini-btn" (click)="finishStreamPlayback()">立即完成</button>
                  <button type="button" class="mini-btn" (click)="startEditorStreamDemo()">流式写入编辑画布 (Yjs) →</button>
                </div>
              </div>
              <div class="alt-stage__scroll">
                <div class="stream-split">
                  <div class="stream-source">
                    <div class="stream-pane-head">
                      <span>Markdown 源文本</span>
                      <button type="button" class="mini-btn" (click)="resetStreamSource()">恢复示例</button>
                    </div>
                    <textarea
                      class="stream-textarea"
                      aria-label="流式 Markdown 源文本"
                      spellcheck="false"
                      [value]="streamSource()"
                      (input)="onStreamSourceInput($event)"></textarea>
                  </div>
                  <div class="stream-output">
                    <div class="stream-pane-head">
                      <span>实时 DOM 渲染结果</span>
                      <span class="pill-badge">零 Angular · 零 Yjs</span>
                    </div>
                    <div class="stream-viewer-host" #streamViewerHost></div>
                  </div>
                </div>
              </div>
            </section>
          }
        </main>

        <!-- Plate + BlockNote Resizable Right Inspector -->
        @if (inspectorOpen()) {
          <div
            class="inspector-resizer"
            [class.inspector-resizer--dragging]="resizingInspector()"
            role="separator"
            aria-orientation="vertical"
            aria-label="调整检视台宽度"
            (pointerdown)="startInspectorResize($event)">
          </div>

          <aside class="inspector-pane" [style.width.px]="inspectorWidth()">
            <div class="inspector-tabs" role="tablist" aria-label="检视台标签页">
              <button
                type="button"
                role="tab"
                class="inspector-tab"
                [attr.aria-selected]="inspectorTab() === 'tree'"
                [class.inspector-tab--active]="inspectorTab() === 'tree'"
                (click)="setInspectorTab('tree')">
                树结构
              </button>
              <button
                type="button"
                role="tab"
                class="inspector-tab"
                [attr.aria-selected]="inspectorTab() === 'json'"
                [class.inspector-tab--active]="inspectorTab() === 'json'"
                (click)="setInspectorTab('json')">
                JSON
              </button>
              <button
                type="button"
                role="tab"
                class="inspector-tab"
                [attr.aria-selected]="inspectorTab() === 'markdown'"
                [class.inspector-tab--active]="inspectorTab() === 'markdown'"
                (click)="setInspectorTab('markdown')">
                Markdown
              </button>
              <button
                type="button"
                role="tab"
                class="inspector-tab"
                [attr.aria-selected]="inspectorTab() === 'selection'"
                [class.inspector-tab--active]="inspectorTab() === 'selection'"
                (click)="setInspectorTab('selection')">
                选区
              </button>
              <button
                type="button"
                role="tab"
                class="inspector-tab"
                [attr.aria-selected]="inspectorTab() === 'lab'"
                [class.inspector-tab--active]="inspectorTab() === 'lab'"
                (click)="setInspectorTab('lab')">
                体验与实验
              </button>
            </div>

            @switch (inspectorTab()) {
              @case ('tree') {
                <div class="inspector-toolbar">
                  <input
                    type="search"
                    class="inspector-search"
                    aria-label="按块类型或文本筛选节点"
                    placeholder="过滤块节点（如 table、code、h2…）"
                    [value]="treeQuery()"
                    (input)="onTreeQueryInput($event)" />
                  <span class="pill-badge">{{ filteredTreeRows().length }}</span>
                </div>
                <div class="inspector-content">
                  <div class="tree-list">
                    @for (row of filteredTreeRows(); track row.id) {
                      <button
                        type="button"
                        class="tree-row"
                        [class.tree-row--selected]="selectedBlockId() === row.id"
                        [style.padding-left.px]="8 + row.depth * 14"
                        (click)="focusBlockFromTree(row.id)">
                        <span class="tree-row__badge">{{ row.label }}</span>
                        <span class="tree-row__preview">{{ row.preview || row.id }}</span>
                        @if (row.childCount > 0) {
                          <span class="tree-row__count">{{ row.childCount }}</span>
                        }
                      </button>
                    } @empty {
                      <div class="empty-hint">未找到匹配的块节点</div>
                    }
                  </div>
                </div>
              }

              @case ('json') {
                <div class="inspector-toolbar">
                  <div class="inspector-toolbar__group">
                    <button
                      type="button"
                      class="mini-btn"
                      [class.mini-btn--active]="compactJson()"
                      (click)="toggleCompactJson()">
                      {{ compactJson() ? '精简模式' : '完整快照' }}
                    </button>
                    <span class="pill-badge">{{ jsonSizeLabel() }}</span>
                  </div>
                  <div class="inspector-toolbar__group">
                    <button type="button" class="mini-btn" (click)="copyInspectorText(liveSnapshotJson(), 'json')">
                      {{ copiedKind() === 'json' ? '已复制' : '复制' }}
                    </button>
                    <button type="button" class="mini-btn" (click)="exportJsonFile()">下载</button>
                  </div>
                </div>
                <div class="inspector-content">
                  <pre class="code-surface">{{ liveSnapshotJson() }}</pre>
                </div>
              }

              @case ('markdown') {
                <div class="inspector-toolbar">
                  <div class="inspector-toolbar__group">
                    <button
                      type="button"
                      class="mini-btn mini-btn--primary"
                      [disabled]="isReadonly"
                      (click)="applyMarkdownToEditor()">
                      应用回画布
                    </button>
                    <button type="button" class="mini-btn" (click)="syncLiveMarkdown()">同步自画布</button>
                  </div>
                  <div class="inspector-toolbar__group">
                    <button type="button" class="mini-btn" (click)="copyInspectorText(liveMarkdown(), 'md')">
                      {{ copiedKind() === 'md' ? '已复制' : '复制' }}
                    </button>
                    <button type="button" class="mini-btn" (click)="exportMarkdownFile()">下载</button>
                  </div>
                </div>
                <div class="inspector-content">
                  <textarea
                    class="md-editor-box"
                    aria-label="双向实时 Markdown"
                    spellcheck="false"
                    [value]="liveMarkdown()"
                    (input)="onLiveMarkdownInput($event)"></textarea>
                </div>
              }

              @case ('selection') {
                <div class="inspector-toolbar">
                  <span class="inspector-card__title">Anchor / Head 模型</span>
                  <span class="pill-badge" [class.pill-badge--ok]="!!selectionJson()">
                    {{ selectionJson() ? '已聚焦' : '无选区' }}
                  </span>
                </div>
                <div class="inspector-content">
                  <div class="inspector-stack">
                    @if (selectionMeta().length > 0) {
                      <div class="metric-grid">
                        @for (item of selectionMeta(); track item.label) {
                          <div class="metric-cell">
                            <span class="metric-cell__label">{{ item.label }}</span>
                            <strong class="metric-cell__value">{{ item.value }}</strong>
                          </div>
                        }
                      </div>
                    }

                    @if (selectionJson(); as selJson) {
                      <pre class="code-surface">{{ selJson }}</pre>
                    } @else {
                      <div class="empty-hint">点击左侧画布中的任意文字或块，即可实时检查选区端点与方向。</div>
                    }

                    <section class="inspector-card">
                      <div class="inspector-card__head">
                        <span class="inspector-card__title">Y.Text ↔ Blot 一致性校验</span>
                        <span
                          class="pill-badge"
                          [class.pill-badge--ok]="consistencyStatus() === 'ok'"
                          [class.pill-badge--err]="consistencyStatus() === 'error'">
                          {{ consistencyStatus() === 'ok' ? '一致' : consistencyStatus() === 'error' ? '不一致' : '待检' }}
                        </span>
                      </div>
                      <p class="inspector-card__hint">直接比对当前聚焦可编辑块的 Y.Text Delta 与 Blot 树 DOM 文本。</p>
                      <button type="button" class="mini-btn" (click)="checkFocusedInlineConsistency()">
                        立即核验当前块
                      </button>
                      @if (consistencyDetail()) {
                        <pre class="code-surface">{{ consistencyDetail() }}</pre>
                      }
                    </section>
                  </div>
                </div>
              }

              @case ('lab') {
                <div class="inspector-content">
                  <div class="inspector-stack">
                    <playground-editing-experience [doc]="editorDoc" />

                    <section class="inspector-card">
                      <div class="inspector-card__head">
                        <span class="inspector-card__title">文档能力切换</span>
                        <span class="pill-badge">{{ revisionTrackingEnabled ? '修订中' : '常规编辑' }}</span>
                      </div>
                      <div class="lab-grid">
                        <button
                          type="button"
                          class="mini-btn"
                          [class.mini-btn--active]="revisionTrackingEnabled"
                          (click)="toggleRevisionMode()">
                          {{ revisionTrackingEnabled ? '关闭修订模式' : '开启修订模式' }}
                        </button>
                        <button
                          type="button"
                          class="mini-btn"
                          [class.mini-btn--active]="revisionPanelOpen()"
                          (click)="toggleRevisionPanel()">
                          {{ revisionPanelOpen() ? '隐藏修订面板' : '打开修订面板' }}
                        </button>
                        <button type="button" class="mini-btn" (click)="startPresentation()">
                          幻灯片演示模式
                        </button>
                        <button type="button" class="mini-btn" (click)="startEditorStreamDemo()">
                          编辑态流式 Markdown
                        </button>
                        <button type="button" class="mini-btn" (click)="resetActivePreset()">
                          重置当前示例
                        </button>
                      </div>
                    </section>

                    <section class="inspector-card">
                      <div class="inspector-card__head">
                        <span class="inspector-card__title">本地影子协同模拟</span>
                        <span class="pill-badge" [class.pill-badge--ok]="simRunning()">
                          {{ simRunning() ? simOps() + ' ops' : '已停止' }}
                        </span>
                      </div>
                      <p class="inspector-card__hint">无需后端服务，通过独立影子 Y.Doc 持续注入远端协同文本变更，实测 CRDT 合并与选区锚定。</p>
                      <div class="lab-grid">
                        <button
                          type="button"
                          class="mini-btn mini-btn--primary"
                          [disabled]="simRunning()"
                          (click)="startShadowCollab()">
                          启动协同模拟
                        </button>
                        <button
                          type="button"
                          class="mini-btn mini-btn--danger"
                          [disabled]="!simRunning()"
                          (click)="stopShadowCollab()">
                          停止模拟
                        </button>
                      </div>
                    </section>

                    <section class="inspector-card">
                      <div class="inspector-card__head">
                        <span class="inspector-card__title">深度工程调试与压测</span>
                      </div>
                      <p class="inspector-card__hint">需要 IME 竞态压测、虚拟化空闲预取监控、动态物料排版面板或文档 AI Agent 时，可进入完整工程调试台。</p>
                      <a class="mini-btn" routerLink="/debug">打开完整工程调试台 (/debug) →</a>
                    </section>
                  </div>
                </div>
              }
            }
          </aside>
        }
      </div>

      <!-- Subtle VS Code / Craft Style Bottom Status Bar -->
      <footer class="studio-statusbar">
        <div class="studio-statusbar__group">
          <span class="studio-statusbar__item">
            <span class="studio-statusbar__dot" aria-hidden="true"></span>
            <span>Angular 22 Zoneless · Yjs CRDT</span>
          </span>
          <span class="studio-statusbar__item">{{ docStats().blocks }} 块</span>
          <span class="studio-statusbar__item">{{ docStats().chars }} 字符</span>
          @if (focusedFlavour()) {
            <span class="studio-statusbar__item">焦点：{{ focusedFlavour() }}</span>
          }
        </div>
        <div class="studio-statusbar__group">
          <a class="studio-statusbar__link" [href]="docsHref">文档站</a>
          <a class="studio-statusbar__link" routerLink="/template">模板工作台</a>
          <a class="studio-statusbar__link" routerLink="/debug">工程调试台</a>
        </div>
      </footer>
    </div>
  `,
})
export class PlaygroundShowcaseComponent implements AfterViewInit, OnDestroy {
  private readonly editorRef = viewChild<EditorComponent>('editor');
  private readonly streamViewerHostRef = viewChild<ElementRef<HTMLElement>>('streamViewerHost');
  private readonly cdr = inject(ChangeDetectorRef);

  readonly presetOptions = PRESET_OPTIONS;
  readonly snapshotViewerOptions = { resourcePolicy: 'eager' as const };
  readonly docsHref =
    typeof document !== 'undefined' &&
    new URL(document.baseURI).pathname.endsWith('/playground/')
      ? '../zh/'
      : 'https://w-alker.github.io/blockcraft/zh/';

  readonly mainMode = signal<MainViewMode>('editor');
  readonly activePreset = signal<PresetId>('showcase');
  readonly editorSessionKey = signal(0);
  readonly inspectorOpen = signal(typeof window === 'undefined' ? true : window.innerWidth >= 1180);
  readonly inspectorTab = signal<InspectorTab>('tree');
  readonly inspectorWidth = signal(388);
  readonly resizingInspector = signal(false);
  readonly currentTheme = signal<'light' | 'dark'>('light');
  readonly revisionPanelOpen = signal(false);

  readonly treeQuery = signal('');
  readonly compactJson = signal(true);
  readonly copiedKind = signal<'json' | 'md' | null>(null);
  readonly selectedBlockId = signal<string | null>(null);
  readonly focusedFlavour = signal<string>('');

  readonly docSnapshot = signal<IBlockSnapshot | null>(null);
  readonly previewSnapshot = signal<IBlockSnapshot | null>(null);
  readonly liveMarkdown = signal('');
  readonly selectionJson = signal<string | null>(null);
  readonly selectionMeta = signal<SelectionMetaRow[]>([]);
  readonly consistencyStatus = signal<'idle' | 'ok' | 'error'>('idle');
  readonly consistencyDetail = signal('');

  // Streaming Markdown demo state
  readonly streamSource = signal(SHOWCASE_STREAM_MARKDOWN);
  readonly streamChunks = signal<string[]>([]);
  readonly streamIndex = signal(0);
  readonly streamPlaying = signal(false);

  // Shadow collab simulator state
  readonly simRunning = signal(false);
  readonly simOps = signal(0);

  readonly activePresetLabel = computed(() => {
    const id = this.activePreset();
    return PRESET_OPTIONS.find(p => p.id === id)?.label ?? '精选功能演示';
  });

  readonly docStats = computed(() => {
    const snap = this.docSnapshot();
    return snap ? countStats(snap) : { blocks: 0, chars: 0 };
  });

  readonly blockTreeRows = computed(() => {
    const snap = this.docSnapshot();
    return snap ? flattenBlockTree(snap) : [];
  });

  readonly filteredTreeRows = computed(() => {
    const q = this.treeQuery().trim().toLowerCase();
    const rows = this.blockTreeRows();
    if (!q) return rows;
    return rows.filter(
      row =>
        row.label.toLowerCase().includes(q) ||
        row.flavour.toLowerCase().includes(q) ||
        row.preview.toLowerCase().includes(q) ||
        row.id.toLowerCase().includes(q),
    );
  });

  readonly liveSnapshotJson = computed(() => {
    const snap = this.docSnapshot();
    if (!snap) return '{}';
    const data = this.compactJson() ? compactSnapshot(snap) : snap;
    return JSON.stringify(data, null, 2);
  });

  readonly jsonSizeLabel = computed(() => {
    const bytes = new Blob([this.liveSnapshotJson()]).size;
    return bytes >= 1024 ? `${(bytes / 1024).toFixed(1)} KB` : `${bytes} B`;
  });

  readonly streamProgressLabel = computed(() => {
    const total = this.streamChunks().length;
    const current = this.streamIndex();
    return `${current}/${total} chunks`;
  });

  readonly editorStreamVisible = signal(false);
  readonly editorStreamRunning = signal(false);
  readonly editorStreamChunks = signal<string[]>([]);
  readonly editorStreamIndex = signal(0);
  readonly editorStreamError = signal<string | null>(null);

  readonly editorStreamProgressLabel = computed(() => {
    if (this.editorStreamError()) return '写入异常';
    const total = this.editorStreamChunks().length;
    const current = this.editorStreamIndex();
    const state = this.editorStreamRunning() ? ' · 写入中' : current > 0 && current >= total ? ' · 已完成' : '';
    return `${current}/${total} chunks${state}`;
  });

  private _selectionSub?: Subscription;
  private _docUpdateHandler?: () => void;
  private _syncTimer: ReturnType<typeof setTimeout> | null = null;
  private _copyResetTimer: ReturnType<typeof setTimeout> | null = null;
  private _streamTimer: ReturnType<typeof setTimeout> | null = null;
  private _streamViewer: MarkdownStreamViewer | null = null;
  private _streamHostEl: HTMLElement | null = null;
  private _editorStreamRenderer: MarkdownStreamRenderer | null = null;
  private _editorStreamTimer: ReturnType<typeof setTimeout> | null = null;
  private _editorStreamRunId = 0;
  private _revisionReviewUi?: RevisionReviewUiController;
  private _demoController: PresentationController | null = null;
  private _shadowSession: ShadowCollaborationSession | null = null;
  private _simTimer: ReturnType<typeof setInterval> | null = null;
  private _markdownDirtyByUser = false;

  get editor(): EditorComponent | undefined {
    return this.editorRef();
  }

  get editorDoc() {
    return this.editor?.doc ?? null;
  }

  get isReadonly(): boolean {
    return this.editor?.doc?.isReadonly ?? false;
  }

  get paginationPlugin(): PaginationPlugin | null {
    return this.editor?.doc?.plugins.find(p => p instanceof PaginationPlugin) ?? null;
  }

  get paginationEnabled(): boolean {
    return this.paginationPlugin?.enabled ?? false;
  }

  get revisionReviewPlugin(): RevisionReviewPlugin | null {
    return this.editor?.doc?.plugins.find(p => p instanceof RevisionReviewPlugin) ?? null;
  }

  get revisionTrackingEnabled(): boolean {
    return this.editor?.doc?.revisions.mode === 'track';
  }

  ngAfterViewInit(): void {
    this.streamChunks.set(this.splitIntoChunks(this.streamSource()));
    this.initializeWithSnapshot(createShowcaseSnapshot());
    this.cdr.detectChanges();
  }

  ngOnDestroy(): void {
    this.stopShadowCollab();
    this.destroyStreamViewer();
    this.destroyEditorStream();
    this._demoController?.destroy();
    this._revisionReviewUi?.destroy();
    this._selectionSub?.unsubscribe();
    if (this._docUpdateHandler && this.editor?.doc) {
      this.editor.doc.yDoc.off('update', this._docUpdateHandler);
    }
    if (this._syncTimer) clearTimeout(this._syncTimer);
    if (this._copyResetTimer) clearTimeout(this._copyResetTimer);
  }

  private mountFreshSnapshot(buildSnapshot: (doc: EditorComponent['doc'], rootId: string) => IBlockSnapshot): void {
    this.stopShadowCollab();
    this.destroyEditorStream();
    this.editorStreamVisible.set(false);
    if (this._docUpdateHandler && this.editor?.doc) {
      this.editor.doc.yDoc.off('update', this._docUpdateHandler);
      this._docUpdateHandler = undefined;
    }
    this._selectionSub?.unsubscribe();
    this._selectionSub = undefined;
    this._revisionReviewUi?.destroy();
    this._revisionReviewUi = undefined;
    this.revisionPanelOpen.set(false);

    this.editorSessionKey.update(k => k + 1);
    this.cdr.detectChanges();

    const editor = this.editor;
    if (!editor) return;
    const snapshot = buildSnapshot(editor.doc, editor.rootId);
    this.initializeWithSnapshot(snapshot);
  }

  private initializeWithSnapshot(snapshot: IBlockSnapshot): void {
    const editor = this.editor;
    if (!editor) return;

    const host = editor.container.nativeElement as HTMLElement;
    editor.doc.initBySnapshot(snapshot, host);
    editor.doc.readonlySwitch$.next(false);
    if (this.currentTheme() === 'dark' && editor.doc.theme !== 'dark') {
      editor.doc.toggleTheme('dark');
    }
    this.syncThemeAttribute();

    if (!this._revisionReviewUi && this.revisionReviewPlugin) {
      this._revisionReviewUi = new RevisionReviewUiController(editor.doc, this.revisionReviewPlugin);
    }

    this._selectionSub?.unsubscribe();
    this._selectionSub = editor.doc.selection.changeObserve().subscribe(sel => {
      this.syncSelectionState(sel);
    });
    this.syncSelectionState(editor.doc.selection.value);

    this._docUpdateHandler = () => this.scheduleInspectorSync();
    editor.doc.yDoc.on('update', this._docUpdateHandler);

    this.syncInspectorNow();
    this.cdr.markForCheck();
  }

  private scheduleInspectorSync(): void {
    if (this._syncTimer) clearTimeout(this._syncTimer);
    this._syncTimer = setTimeout(() => {
      this._syncTimer = null;
      this.syncInspectorNow();
    }, 180);
  }

  private syncInspectorNow(): void {
    const doc = this.editor?.doc;
    if (!doc?.isInitialized) return;
    const exported = JSON.parse(JSON.stringify(doc.exportSnapshot())) as IBlockSnapshot;
    this.docSnapshot.set(exported);
    if (this.mainMode() === 'snapshot') {
      this.previewSnapshot.set(exported);
    }
    if (!this._markdownDirtyByUser && this.inspectorTab() === 'markdown') {
      void this.syncLiveMarkdown();
    }
    this.cdr.markForCheck();
  }

  private syncSelectionState(selection: BlockSelection | null): void {
    if (!selection) {
      this.selectionMeta.set([]);
      this.selectionJson.set(null);
      this.selectedBlockId.set(null);
      this.focusedFlavour.set('');
      this.cdr.markForCheck();
      return;
    }

    const json = selection.toJSON();
    let direction = '正向';
    try {
      direction = selection.getDirection() === 'backward' ? '反向' : '正向';
    } catch {
      direction = '未知';
    }

    const firstBlock = selection.firstBlock;
    this.selectedBlockId.set(firstBlock?.id ?? json.anchor.blockId);
    const heading = firstBlock?.flavour === 'paragraph' && typeof firstBlock.props?.['heading'] === 'number'
      ? ` · H${firstBlock.props['heading']}`
      : '';
    this.focusedFlavour.set(firstBlock ? `${firstBlock.flavour}${heading}` : '');

    this.selectionMeta.set([
      { label: '选区状态', value: selection.collapsed ? '折叠光标' : '范围选区' },
      { label: '方向', value: direction },
      { label: '共同父级', value: json.commonParent || 'root' },
      { label: '跨度', value: this.describeSpan(json) },
    ]);

    this.selectionJson.set(
      JSON.stringify(
        {
          ...json,
          direction,
          isInSameBlock: selection.isInSameBlock,
          collapsed: selection.collapsed,
        },
        null,
        2,
      ),
    );
    this.cdr.markForCheck();
  }

  private describeSpan(json: ISelectionJSON): string {
    const fmt = (pt: ISelectionJSON['anchor']) =>
      pt.type === 'selected' ? `${pt.blockId} (block)` : `${pt.blockId}:${pt.offset}`;
    const a = fmt(json.anchor);
    const b = fmt(json.head);
    return a === b ? a : `${a} → ${b}`;
  }

  loadPreset(preset: PresetId): void {
    this.activePreset.set(preset);
    this.mainMode.set('editor');
    this._markdownDirtyByUser = false;

    if (preset === 'showcase') {
      this.mountFreshSnapshot(() => createShowcaseSnapshot());
      return;
    }
    if (preset === 'blank') {
      this.mountFreshSnapshot(() => createBlankSnapshot());
      return;
    }
    if (preset === 'floating') {
      this.mountFreshSnapshot((doc, rootId) => createFloatingLayoutExample(doc, rootId));
      return;
    }
    if (preset === 'alignment') {
      this.mountFreshSnapshot(doc => {
        const base = createBlankSnapshot();
        base.children = createParagraphAlignmentExamples(doc) as never;
        return base;
      });
    }
  }

  resetActivePreset(): void {
    this.loadPreset(this.activePreset());
  }

  setMainMode(mode: MainViewMode): void {
    const prev = this.mainMode();
    if (prev === 'stream' && mode !== 'stream') {
      this.destroyStreamViewer();
    }
    this.mainMode.set(mode);
    if (mode === 'snapshot') {
      this.refreshSnapshotPreview();
    } else if (mode === 'stream') {
      this.cdr.detectChanges();
      this.mountOrRestoreStreamViewer();
    }
    this.cdr.markForCheck();
  }

  setPaginationEnabled(enabled: boolean): void {
    const plugin = this.paginationPlugin;
    if (!plugin) return;
    if (enabled) plugin.enable();
    else plugin.disable();
    this.cdr.markForCheck();
  }

  toggleReadonly(): void {
    const doc = this.editor?.doc;
    if (!doc) return;
    doc.readonlySwitch$.next(!doc.isReadonly);
    this.cdr.markForCheck();
  }

  toggleTheme(): void {
    const doc = this.editor?.doc;
    if (!doc) return;
    const next = doc.theme === 'dark' ? 'light' : 'dark';
    doc.toggleTheme(next);
    this.currentTheme.set(next);
    this.syncThemeAttribute();
    this.cdr.markForCheck();
  }

  private syncThemeAttribute(): void {
    const theme = this.editor?.doc?.theme === 'dark' ? 'dark' : 'light';
    this.currentTheme.set(theme);
    document.body.setAttribute('blockcraft-theme', theme);
    document.documentElement.setAttribute('data-theme', theme);
    document.documentElement.setAttribute('data-color-scheme', theme);
  }

  toggleInspector(): void {
    this.inspectorOpen.update(v => !v);
    if (this.inspectorOpen() && this.inspectorTab() === 'markdown') {
      void this.syncLiveMarkdown();
    }
  }

  setInspectorTab(tab: InspectorTab): void {
    this.inspectorTab.set(tab);
    if (tab === 'markdown') {
      void this.syncLiveMarkdown();
    }
  }

  onTreeQueryInput(event: Event): void {
    this.treeQuery.set((event.target as HTMLInputElement).value);
  }

  toggleCompactJson(): void {
    this.compactJson.update(v => !v);
  }

  async focusBlockFromTree(blockId: string): Promise<void> {
    const doc = this.editor?.doc;
    if (!doc?.isInitialized) return;
    if (this.mainMode() !== 'editor') {
      this.setMainMode('editor');
    }
    await doc.navigateToBlock(blockId);
    const block = doc.getBlockById(blockId);
    if (block && block.flavour !== 'root') {
      doc.selection.selectBlock(block);
    }
    this.selectedBlockId.set(blockId);
    this.cdr.markForCheck();
  }

  async syncLiveMarkdown(): Promise<void> {
    const doc = this.editor?.doc;
    if (!doc?.isInitialized) return;
    const adapter = doc.injector
      .get(DOC_ADAPTER_SERVICE_TOKEN)
      .getAdapter(ClipboardDataType.MARKDOWN);
    if (!adapter) return;
    const md = await adapter.fromSnapshot(doc.revisions.projectFinalSnapshot());
    this._markdownDirtyByUser = false;
    this.liveMarkdown.set(md);
    this.cdr.markForCheck();
  }

  onLiveMarkdownInput(event: Event): void {
    this._markdownDirtyByUser = true;
    this.liveMarkdown.set((event.target as HTMLTextAreaElement).value);
  }

  async applyMarkdownToEditor(): Promise<void> {
    const doc = this.editor?.doc;
    if (!doc?.isInitialized || doc.isReadonly) return;
    const adapter = doc.injector
      .get(DOC_ADAPTER_SERVICE_TOKEN)
      .getAdapter(ClipboardDataType.MARKDOWN);
    if (!adapter) return;

    const snapshot = await adapter.toSnapshot(this.liveMarkdown());
    if (!snapshot.children.length) {
      doc.messageService.warn('Markdown 内容为空，无法应用');
      return;
    }
    this._markdownDirtyByUser = false;
    this.mountFreshSnapshot(() => snapshot as IBlockSnapshot);
    this.editor?.doc?.messageService.success('已将 Markdown 回写至画布');
  }

  async copyInspectorText(text: string, kind: 'json' | 'md'): Promise<void> {
    try {
      await navigator.clipboard.writeText(text);
      this.copiedKind.set(kind);
      if (this._copyResetTimer) clearTimeout(this._copyResetTimer);
      this._copyResetTimer = setTimeout(() => {
        this.copiedKind.set(null);
      }, 1600);
    } catch {
      this.editor?.doc?.messageService.warn('剪贴板写入失败，请手动复制');
    }
  }

  refreshSnapshotPreview(): void {
    const doc = this.editor?.doc;
    if (!doc?.isInitialized) return;
    this.previewSnapshot.set(
      JSON.parse(JSON.stringify(doc.exportSnapshot())) as IBlockSnapshot,
    );
  }

  // ── Import / Export ──
  async importMarkdownFile(): Promise<void> {
    const doc = this.editor?.doc;
    if (!doc?.isInitialized) return;
    const files = await doc.injector.get(DOC_FILE_SERVICE_TOKEN).inputFiles('.md', false);
    if (!files?.length) return;
    const text = await files[0]!.text();
    const adapter = doc.injector
      .get(DOC_ADAPTER_SERVICE_TOKEN)
      .getAdapter(ClipboardDataType.MARKDOWN);
    if (!adapter) return;
    const snapshot = await adapter.toSnapshot(text);
    if (!snapshot.children.length) return;
    this.mountFreshSnapshot(() => snapshot as IBlockSnapshot);
    this.mainMode.set('editor');
  }

  async exportMarkdownFile(): Promise<void> {
    const doc = this.editor?.doc;
    if (!doc?.isInitialized) return;
    const adapter = doc.injector
      .get(DOC_ADAPTER_SERVICE_TOKEN)
      .getAdapter(ClipboardDataType.MARKDOWN);
    if (!adapter) return;
    const markdown = await adapter.fromSnapshot(doc.revisions.projectFinalSnapshot());
    await downloadFile(new Blob([markdown], { type: 'text/markdown' }), 'blockcraft-document.md');
  }

  async exportJsonFile(): Promise<void> {
    const json = this.liveSnapshotJson();
    await downloadFile(new Blob([json], { type: 'application/json' }), 'blockcraft-snapshot.json');
  }

  async exportPdfFile(): Promise<void> {
    const doc = this.editor?.doc;
    if (!doc?.isInitialized) return;
    await new DocExportManager(doc).exportToPdf('blockcraft-document.pdf', {});
  }

  // ── Consistency check ──
  checkFocusedInlineConsistency(): void {
    const doc = this.editor?.doc;
    const sel = doc?.selection.value;
    const block = sel?.firstBlock;
    if (!doc || !block || !doc.isEditable(block)) {
      this.consistencyStatus.set('idle');
      this.consistencyDetail.set('请先在可编辑文本块中放置光标后再核验。');
      return;
    }

    const editable = block as EditableBlockComponent;
    const yText = editable.yText.toString();
    const blotText = editable.textContent();
    const match = yText === blotText;
    this.consistencyStatus.set(match ? 'ok' : 'error');
    this.consistencyDetail.set(
      `blockId: ${editable.id}\nflavour: ${editable.flavour}\nY.Text length: ${yText.length}\nBlot length: ${blotText.length}\nmatch: ${match}`,
    );
  }

  // ── Revisions & Presentation ──
  toggleRevisionMode(): void {
    const doc = this.editor?.doc;
    if (!doc?.isInitialized) return;
    doc.revisions.setMode(doc.revisions.mode === 'track' ? 'off' : 'track');
    this.cdr.markForCheck();
  }

  toggleRevisionPanel(): void {
    this.revisionPanelOpen.update(v => !v);
    this.cdr.markForCheck();
  }

  onRevisionReviewIntent(intent: RevisionReviewIntent): void {
    this._revisionReviewUi?.handleIntent(intent);
  }

  startPresentation(): void {
    const doc = this.editor?.doc;
    if (!doc?.isInitialized) return;
    this._demoController?.destroy();
    this._demoController = new PresentationController(doc, {
      cover: {
        title: 'BlockCraft Interactive Playground',
        author: {
          name: 'BlockCraft',
          info: 'Interactive Presentation Mode',
        },
      },
    });
    this._demoController.start();
  }

  // ── Shadow Collab Simulator ──
  startShadowCollab(): void {
    const doc = this.editor?.doc;
    if (!doc?.isInitialized || this.simRunning()) return;
    this._shadowSession = new ShadowCollaborationSession(doc.yDoc, (direction, err) => {
      console.warn(`[Playground ShadowCollab:${direction}]`, err);
    });
    this.simRunning.set(true);
    this.simOps.set(0);

    const snippets = [' [远端协同同步]', ' · CRDT', ' ✓'];
    this._simTimer = setInterval(() => {
      if (!this._shadowSession) return;
      const blocksMap = this._shadowSession.shadowDoc.getMap('blocks');
      const editableKeys: string[] = [];
      blocksMap.forEach((val: unknown, key: string) => {
        const yBlock = val as { get?: (k: string) => unknown };
        if (yBlock?.get?.('nodeType') === 'editable' && yBlock?.get?.('flavour') === 'paragraph') {
          editableKeys.push(key);
        }
      });
      if (!editableKeys.length) return;
      const targetKey = editableKeys[this.simOps() % editableKeys.length]!;
      const yBlock = blocksMap.get(targetKey) as { get?: (k: string) => { length: number; insert: (i: number, s: string) => void } };
      const yText = yBlock?.get?.('children');
      if (yText && typeof yText.insert === 'function') {
        const token = snippets[this.simOps() % snippets.length]!;
        this._shadowSession.shadowDoc.transact(() => {
          yText.insert(yText.length, token);
        });
        this.simOps.update(n => n + 1);
      }
    }, 1100);
  }

  stopShadowCollab(): void {
    if (this._simTimer) {
      clearInterval(this._simTimer);
      this._simTimer = null;
    }
    this._shadowSession?.destroy();
    this._shadowSession = null;
    this.simRunning.set(false);
  }

  // ── Streaming Markdown Demo ──
  private splitIntoChunks(source: string): string[] {
    const chunks: string[] = [];
    const chars = Array.from(source);
    let i = 0;
    while (i < chars.length) {
      const size = Math.min(chars.length - i, 14 + ((i * 7) % 18));
      chunks.push(chars.slice(i, i + size).join(''));
      i += size;
    }
    return chunks;
  }

  private destroyStreamViewer(): void {
    this.stopStreamTimer();
    this._streamViewer?.destroy();
    this._streamViewer = null;
    this._streamHostEl = null;
  }

  private ensureStreamViewer(): MarkdownStreamViewer | null {
    const host = this.streamViewerHostRef()?.nativeElement;
    if (!host) return null;
    if (this._streamViewer && this._streamHostEl !== host) {
      this._streamViewer.destroy();
      this._streamViewer = null;
      this._streamHostEl = null;
    }
    if (!this._streamViewer) {
      this._streamViewer = createMarkdownStreamViewer({
        container: host,
        viewerOptions: this.snapshotViewerOptions,
      });
      this._streamHostEl = host;
    }
    return this._streamViewer;
  }

  private mountOrRestoreStreamViewer(): void {
    const viewer = this.ensureStreamViewer();
    if (!viewer) return;
    const chunks = this.streamChunks().length
      ? this.streamChunks()
      : this.splitIntoChunks(this.streamSource());
    this.streamChunks.set(chunks);
    const idx = Math.min(this.streamIndex(), chunks.length);
    if (idx === 0) {
      this.startStreamPlayback();
      return;
    }
    viewer.replace(chunks.slice(0, idx).join(''));
    if (idx >= chunks.length) {
      viewer.finish();
    }
  }

  onStreamSourceInput(event: Event): void {
    this.stopStreamTimer();
    const value = (event.target as HTMLTextAreaElement).value;
    this.streamSource.set(value);
    this.streamChunks.set(this.splitIntoChunks(value));
    this.streamIndex.set(0);
  }

  resetStreamSource(): void {
    this.streamSource.set(SHOWCASE_STREAM_MARKDOWN);
    this.streamChunks.set(this.splitIntoChunks(SHOWCASE_STREAM_MARKDOWN));
    this.startStreamPlayback();
  }

  startStreamPlayback(): void {
    const viewer = this.ensureStreamViewer();
    if (!viewer) return;
    this.stopStreamTimer();
    const chunks = this.splitIntoChunks(this.streamSource());
    this.streamChunks.set(chunks);
    this.streamIndex.set(0);
    viewer.replace('');
    this.streamPlaying.set(true);
    this.tickStreamPlayback();
  }

  private tickStreamPlayback(): void {
    const viewer = this.ensureStreamViewer();
    const chunks = this.streamChunks();
    const idx = this.streamIndex();
    if (!viewer || idx >= chunks.length) {
      viewer?.finish();
      this.streamPlaying.set(false);
      return;
    }
    viewer.append(chunks[idx]!);
    this.streamIndex.set(idx + 1);
    this._streamTimer = setTimeout(() => this.tickStreamPlayback(), 65);
  }

  stepStreamChunk(): void {
    this.stopStreamTimer();
    const viewer = this.ensureStreamViewer();
    const chunks = this.streamChunks();
    const idx = this.streamIndex();
    if (!viewer) return;
    if (idx === 0) viewer.replace('');
    if (idx < chunks.length) {
      viewer.append(chunks[idx]!);
      this.streamIndex.set(idx + 1);
    }
    if (this.streamIndex() >= chunks.length) {
      viewer.finish();
    }
  }

  finishStreamPlayback(): void {
    this.stopStreamTimer();
    const viewer = this.ensureStreamViewer();
    if (!viewer) return;
    viewer.replace(this.streamSource());
    viewer.finish();
    this.streamIndex.set(this.streamChunks().length);
  }

  // ── Editable-Mode Markdown Stream (MarkdownStreamRenderer → live Y.Doc) ──
  private ensureEditorStreamRenderer(): MarkdownStreamRenderer | null {
    const doc = this.editor?.doc;
    if (!doc?.isInitialized) return null;
    if (!this._editorStreamRenderer) {
      const adapter = doc.injector
        .get(DOC_ADAPTER_SERVICE_TOKEN)
        .getAdapter(ClipboardDataType.MARKDOWN);
      if (!adapter) {
        this.editorStreamError.set('Markdown adapter 未注册');
        return null;
      }
      this._editorStreamRenderer = new MarkdownStreamRenderer(doc, adapter);
    }
    return this._editorStreamRenderer;
  }

  private destroyEditorStream(): void {
    this.stopEditorStream();
    this._editorStreamRenderer?.destroy();
    this._editorStreamRenderer = null;
    this.editorStreamIndex.set(0);
    this.editorStreamChunks.set([]);
    this.editorStreamError.set(null);
  }

  startEditorStreamDemo(): void {
    if (this.mainMode() !== 'editor') {
      this.setMainMode('editor');
      this.cdr.detectChanges();
    }
    if (this.isReadonly) {
      this.editor?.doc?.readonlySwitch$.next(false);
    }
    this.editorStreamVisible.set(true);
    this.stopEditorStream();
    const renderer = this.ensureEditorStreamRenderer();
    if (!renderer) return;

    const runId = ++this._editorStreamRunId;
    const chunks = this.splitIntoChunks(this.streamSource());
    this.editorStreamChunks.set(chunks);
    this.editorStreamIndex.set(0);
    this.editorStreamError.set(null);
    this.editorStreamRunning.set(true);

    let cursor = 0;
    const tick = () => {
      if (runId !== this._editorStreamRunId) return;
      if (cursor >= chunks.length) {
        this._editorStreamTimer = null;
        void Promise.resolve()
          .then(() => renderer.flush())
          .then(() => {
            if (runId !== this._editorStreamRunId) return;
            this.editorStreamRunning.set(false);
            this.syncInspectorNow();
            this.cdr.markForCheck();
          })
          .catch(err => this.handleEditorStreamError(runId, err));
        return;
      }
      const chunk = chunks[cursor++]!;
      this.editorStreamIndex.set(cursor);
      void Promise.resolve()
        .then(() => renderer.append(chunk))
        .catch(err => this.handleEditorStreamError(runId, err));
      this._editorStreamTimer = setTimeout(tick, 80);
    };

    void Promise.resolve()
      .then(() => renderer.clear({ immediate: true }))
      .then(() => {
        if (runId === this._editorStreamRunId) tick();
      })
      .catch(err => this.handleEditorStreamError(runId, err));
  }

  async stepEditorStreamChunk(): Promise<void> {
    this.stopEditorStream();
    const renderer = this.ensureEditorStreamRenderer();
    if (!renderer) return;
    let chunks = this.editorStreamChunks();
    if (!chunks.length) {
      chunks = this.splitIntoChunks(this.streamSource());
      this.editorStreamChunks.set(chunks);
    }
    const idx = this.editorStreamIndex();
    try {
      if (idx === 0) {
        await renderer.clear({ immediate: true });
      }
      if (idx < chunks.length) {
        await renderer.append(chunks[idx]!);
        this.editorStreamIndex.set(idx + 1);
      }
      if (this.editorStreamIndex() >= chunks.length) {
        await renderer.flush();
      }
      this.syncInspectorNow();
    } catch (err) {
      this.editorStreamError.set(err instanceof Error ? err.message : String(err));
    }
    this.cdr.markForCheck();
  }

  async finishEditorStream(): Promise<void> {
    this.stopEditorStream();
    const renderer = this.ensureEditorStreamRenderer();
    if (!renderer) return;
    const chunks = this.editorStreamChunks().length
      ? this.editorStreamChunks()
      : this.splitIntoChunks(this.streamSource());
    this.editorStreamChunks.set(chunks);
    try {
      await renderer.replace(this.streamSource(), { immediate: true });
      this.editorStreamIndex.set(chunks.length);
      this.editorStreamError.set(null);
      this.syncInspectorNow();
    } catch (err) {
      this.editorStreamError.set(err instanceof Error ? err.message : String(err));
    }
    this.cdr.markForCheck();
  }

  stopEditorStream(): void {
    this._editorStreamRunId += 1;
    if (this._editorStreamTimer !== null) {
      clearTimeout(this._editorStreamTimer);
      this._editorStreamTimer = null;
    }
    this.editorStreamRunning.set(false);
    this.cdr.markForCheck();
  }

  closeEditorStreamBar(): void {
    this.stopEditorStream();
    this.editorStreamVisible.set(false);
  }

  private handleEditorStreamError(runId: number, err: unknown): void {
    if (runId !== this._editorStreamRunId) return;
    this.stopEditorStream();
    this.editorStreamError.set(err instanceof Error ? err.message : String(err));
    this.cdr.markForCheck();
  }

  private stopStreamTimer(): void {
    if (this._streamTimer) {
      clearTimeout(this._streamTimer);
      this._streamTimer = null;
    }
    this.streamPlaying.set(false);
  }

  // ── Resizable Inspector Drag ──
  startInspectorResize(event: PointerEvent): void {
    event.preventDefault();
    this.resizingInspector.set(true);
    const startX = event.clientX;
    const startWidth = this.inspectorWidth();

    const onMove = (e: PointerEvent) => {
      const next = Math.max(300, Math.min(640, startWidth + (startX - e.clientX)));
      this.inspectorWidth.set(next);
    };

    const onUp = () => {
      this.resizingInspector.set(false);
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
    };

    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
  }
}
