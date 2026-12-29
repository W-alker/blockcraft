import {
  createSnapshotRenderer,
  type SnapshotRenderer,
  type SnapshotViewerOptions,
} from '@ccc/blockcraft/snapshot-viewer';
import {projectBlockSnapshotDiff} from './project-snapshot-diff';
import {
  createSnapshotDiffBlockRenderers,
  decorateSnapshotDiffDom,
  findSnapshotDiffBlockElement,
  setSnapshotDiffActiveBlock,
} from './render-diff';
import type {
  SnapshotBlockDiffEntry,
  SnapshotDiffRenderInput,
  SnapshotDiffRenderResult,
  SnapshotDiffViewMode,
  SnapshotDiffViewer,
  SnapshotDiffViewerOptions,
} from './types';

function mergeViewerOptions(
  base: SnapshotViewerOptions | undefined,
  override: SnapshotViewerOptions | undefined,
  extraRenderers: ReturnType<typeof createSnapshotDiffBlockRenderers>,
): SnapshotViewerOptions {
  const mergedRenderers = [
    ...extraRenderers,
    ...(override?.blockRenderers ?? []),
    ...(base?.blockRenderers ?? []),
  ];
  const mergedInlineEmbeds = base?.inlineEmbeds || override?.inlineEmbeds
    ? {...(base?.inlineEmbeds ?? {}), ...(override?.inlineEmbeds ?? {})}
    : undefined;
  return {
    animations: false,
    resourcePolicy: 'visible',
    ...base,
    ...override,
    ...(mergedInlineEmbeds ? {inlineEmbeds: mergedInlineEmbeds} : {}),
    ...(mergedRenderers.length > 0 ? {blockRenderers: mergedRenderers} : {}),
  };
}

/**
 * 创建无框架（零 Angular / 零 Yjs）只读快照 Diff 视图控制器：
 * 统一编排 `projectBlockSnapshotDiff` → `createSnapshotRenderer` → `decorateSnapshotDiffDom`，
 * 复用 BlockCraft 修订模式 `data-bc-revision-*` 样式体系，并支持 `'diff' | 'clean'` 视图切换与变更锚点定位。
 */
export function createSnapshotDiffViewer(options: SnapshotDiffViewerOptions): SnapshotDiffViewer {
  const {
    container,
    viewerOptions: baseViewerOptions,
    diffRendererOptions,
    decorateOptions,
    rendererFactory = createSnapshotRenderer,
  } = options;

  let renderer: SnapshotRenderer | null = null;
  let lastInput: SnapshotDiffRenderInput | null = null;

  const disposeRenderer = (): void => {
    renderer?.destroy();
    renderer = null;
  };

  const render = (input: SnapshotDiffRenderInput): SnapshotDiffRenderResult => {
    lastInput = input;
    const viewMode: SnapshotDiffViewMode = input.viewMode ?? 'diff';

    disposeRenderer();
    container.replaceChildren();

    if (!input.targetSnapshot) {
      return {
        snapshot: null,
        viewMode,
        blockDiffs: new Map<string, SnapshotBlockDiffEntry>(),
        orderedChangeIds: [],
        mountedChangeIds: [],
        hasEmbeddedSubdocs: false,
      };
    }

    const showDiff = viewMode === 'diff' && input.entries.length > 0;
    const projected = showDiff
      ? projectBlockSnapshotDiff(input.targetSnapshot, input.entries)
      : {
          snapshot: input.targetSnapshot,
          blockDiffs: new Map<string, SnapshotBlockDiffEntry>(),
          orderedChangeIds: [] as readonly string[],
          hasEmbeddedSubdocs: false,
        };

    const diffRenderers = showDiff
      ? createSnapshotDiffBlockRenderers(projected.blockDiffs, diffRendererOptions)
      : [];
    const resolvedOptions = mergeViewerOptions(
      baseViewerOptions,
      input.viewerOptions,
      diffRenderers,
    );

    renderer = rendererFactory(resolvedOptions);
    renderer.render(container, projected.snapshot);

    if (showDiff && projected.blockDiffs.size > 0) {
      decorateSnapshotDiffDom(container, projected.blockDiffs, decorateOptions);
    }

    const mountedChangeIds = showDiff
      ? projected.orderedChangeIds.filter(id => Boolean(findSnapshotDiffBlockElement(container, id)))
      : [];

    return {
      snapshot: projected.snapshot,
      viewMode,
      blockDiffs: projected.blockDiffs,
      orderedChangeIds: projected.orderedChangeIds,
      mountedChangeIds,
      hasEmbeddedSubdocs: projected.hasEmbeddedSubdocs,
    };
  };

  const setViewMode = (viewMode: SnapshotDiffViewMode): SnapshotDiffRenderResult | null => {
    if (!lastInput) return null;
    return render({...lastInput, viewMode});
  };

  const setActiveBlock = (
    blockId: string | null,
    scrollOptions?: ScrollIntoViewOptions | false,
  ): HTMLElement | null => setSnapshotDiffActiveBlock(container, blockId, scrollOptions);

  const destroy = (): void => {
    disposeRenderer();
    container.replaceChildren();
    lastInput = null;
  };

  return {
    render,
    setViewMode,
    setActiveBlock,
    destroy,
  };
}
