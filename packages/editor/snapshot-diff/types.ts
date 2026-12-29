import type {BlockSnapshot, RevisionPresentationKind} from '@ccc/blockcraft/framework/model';
import type {SnapshotRenderer, SnapshotViewerOptions} from '@ccc/blockcraft/snapshot-viewer';

export type SnapshotBlockDiffOp = 'ADDED' | 'DELETED' | 'MODIFIED' | 'MOVED' | 'REPLACED';

/** 与 `DocumentRevisionManager.setExternalPresentation` 结构兼容的纯数据契约（零 Angular / Yjs 依赖）。 */
export interface SnapshotDiffExternalRevisionEntry {
  readonly kind: Exclude<RevisionPresentationKind, 'boundary'>;
  readonly state: 'pending' | 'conflict';
  readonly placeholder: boolean;
  readonly hasInlineRevision: boolean;
}

export type SnapshotInlineDiffOpType = 'EQUAL' | 'INSERT' | 'DELETE';

export interface SnapshotInlineDiffOp {
  readonly type: SnapshotInlineDiffOpType;
  readonly text: string;
}

export interface SnapshotBlockPropDiff {
  readonly key: string;
  readonly beforeValue?: string | null;
  readonly afterValue?: string | null;
}

export interface SnapshotBlockDiffEntry {
  readonly blockId: string;
  readonly parentId?: string | null;
  readonly flavour: string;
  readonly op: SnapshotBlockDiffOp;
  readonly afterBlockId?: string | null;
  readonly inlineOps: readonly SnapshotInlineDiffOp[];
  readonly propChanges: readonly SnapshotBlockPropDiff[];
}

/**
 * 决定无完整原始 `props` 的已删除非文本/自定义块如何合成快照：
 * - `'synthetic-void'`（默认，适用于 `SnapshotRenderEngine`）：保留原 `flavour` 作为 `void` 节点，交由幽灵卡渲染器绘制；
 * - `'placeholder-paragraph'`（适用于只读 `BlockCraftDoc`）：转为安全的只读删除占位 `paragraph`（或表格内单格 `table-row`），
 *   避免在只读 `BlockCraftDoc` 中用空 `props` 实例化真实业务块（如图片/导图/电子表格/会议卡）导致报错或发出无效请求。
 */
export type SnapshotDiffDeletedVoidStrategy = 'synthetic-void' | 'placeholder-paragraph';

export interface SnapshotDiffProjectionOptions {
  readonly deletedVoidStrategy?: SnapshotDiffDeletedVoidStrategy;
  /** `placeholder-paragraph` 策略下生成删除占位文案的标题格式化函数。 */
  readonly formatDeletedBlockTitle?: (flavour: string) => string;
}

export interface SnapshotDiffProjectionResult {
  /** 已注入原生 `a:data-bc-revision-*` 行内标注并按 `afterBlockId` 拓扑回插删除块的只读快照树。 */
  readonly snapshot: BlockSnapshot;
  /** 按 `blockId` 索引的块级变更字典，供渲染器与 DOM 装饰阶段复用。 */
  readonly blockDiffs: ReadonlyMap<string, SnapshotBlockDiffEntry>;
  /** 按文档阅读顺序（深度优先）去重后的变更块 ID 列表，可直接驱动上下变更步进跳转。 */
  readonly orderedChangeIds: readonly string[];
  /** `placeholder-paragraph` 策略下被转为安全只读删除占位段落的块 ID 集合。 */
  readonly placeholderBlockIds: ReadonlySet<string>;
  /** 当前投影结果中是否检测到嵌入式子文档引用块（如 `embed-mindmap` / `embed-sheet` / `embed-doc`）。 */
  readonly hasEmbeddedSubdocs: boolean;
}

export type SnapshotDiffViewMode = 'diff' | 'clean';

export interface SnapshotDiffRendererOptions {
  /** 修改态代码块顶部标题文案，默认 `'代码块'`。 */
  readonly codeBlockLabel?: string;
  /** 删除块卡片标题格式化函数，默认返回 `已删除${flavourLabel}`。 */
  readonly formatDeletedBlockTitle?: (flavour: string) => string;
  /** 删除表格行文案格式化函数，默认返回 `已删除表格行` 或 `已删除表格行：${excerpt}`。 */
  readonly formatDeletedTableRowText?: (excerpt: string) => string;
}

export interface SnapshotDiffDecorateOptions {
  /**
   * 当宿主为只读 `BlockCraftDoc` 时置为 `true`：块级 `data-bc-revision-*` 属性由
   * `BaseBlockComponent` 绑定 + `doc.revisions.setExternalPresentation(...)` 唯一拥有，
   * 装饰器只负责幂等附加 `.bc-revision-meta` 属性变更微胶囊，绝不与 Angular 宿主绑定打架。
   */
  readonly attributesOwnedByHost?: boolean;
  /** 自定义属性变更微胶囊文案；返回 `null` 或空串时跳过该条属性标签。 */
  readonly formatPropChange?: (
    change: SnapshotBlockPropDiff,
    entry: SnapshotBlockDiffEntry,
  ) => string | null;
  /** 自定义块级操作角标文案；返回 `null` 或空串时不展示操作角标。 */
  readonly formatBlockOpBadge?: (
    op: SnapshotBlockDiffOp,
    entry: SnapshotBlockDiffEntry,
  ) => string | null;
}

export interface SnapshotDiffDecoratorOptions extends SnapshotDiffDecorateOptions {
  /**
   * 可选视图变更订阅器（如只读 `BlockCraftDoc` 传入
   * `cb => { const s = doc.virtualization.viewChange$.subscribe(() => cb()); return () => s.unsubscribe(); }`），
   * 在虚拟滚动动态挂载新块时自动增量补标与恢复聚焦环。
   */
  readonly subscribeViewChange?: (listener: () => void) => (() => void);
  /** 无外部 `subscribeViewChange` 时是否启用轻量 `MutationObserver` 自动监听新增块挂载，默认 `true`。 */
  readonly observeMutations?: boolean;
  /** 仅标记合成删除占位块（用于 `placeholder-paragraph` 策略下渲染虚线卡片样式）。 */
  readonly placeholderBlockIds?: ReadonlySet<string>;
}

export interface SnapshotDiffDecoratorHandle {
  /** 手动触发一次幂等装饰（例如在异步渲染完成后）。 */
  refresh(): void;
  /** 设置或清除当前聚焦变更块；若目标块尚未挂载会记住其 ID，待虚拟滚动滚入后自动补亮。 */
  setActiveBlock(
    blockId: string | null,
    scrollOptions?: ScrollIntoViewOptions | false,
  ): HTMLElement | null;
  /** 释放订阅、观察器与挂起的帧回调。 */
  destroy(): void;
}

export interface SnapshotDiffViewerOptions {
  /** 挂载只读快照与 Diff 标注的宿主容器。 */
  readonly container: HTMLElement;
  /** 透传给底层 `createSnapshotRenderer` 的渲染配置（扩展块、行内 Embed、图标解析等）。 */
  readonly viewerOptions?: SnapshotViewerOptions;
  /** 专用 Diff 块渲染器的文案与格式化配置。 */
  readonly diffRendererOptions?: SnapshotDiffRendererOptions;
  /** 块级 DOM 装饰（微胶囊、操作角标）格式化配置。 */
  readonly decorateOptions?: SnapshotDiffDecorateOptions;
  /** 可选自定义快照渲染器工厂，默认使用 `@ccc/blockcraft/snapshot-viewer` 的 `createSnapshotRenderer`。 */
  readonly rendererFactory?: (options: SnapshotViewerOptions) => SnapshotRenderer;
}

export interface SnapshotDiffRenderInput {
  readonly targetSnapshot: BlockSnapshot | null;
  readonly entries: readonly SnapshotBlockDiffEntry[];
  /** `'diff'` 渲染修订差异高亮（默认），`'clean'` 渲染纯净目标快照。 */
  readonly viewMode?: SnapshotDiffViewMode;
  /** 可选按次覆写的 `SnapshotViewerOptions`。 */
  readonly viewerOptions?: SnapshotViewerOptions;
}

export interface SnapshotDiffRenderResult {
  readonly snapshot: BlockSnapshot | null;
  readonly viewMode: SnapshotDiffViewMode;
  readonly blockDiffs: ReadonlyMap<string, SnapshotBlockDiffEntry>;
  readonly orderedChangeIds: readonly string[];
  readonly mountedChangeIds: readonly string[];
  readonly hasEmbeddedSubdocs: boolean;
}

export interface SnapshotDiffViewer {
  render(input: SnapshotDiffRenderInput): SnapshotDiffRenderResult;
  setViewMode(viewMode: SnapshotDiffViewMode): SnapshotDiffRenderResult | null;
  setActiveBlock(
    blockId: string | null,
    scrollOptions?: ScrollIntoViewOptions | false,
  ): HTMLElement | null;
  destroy(): void;
}
