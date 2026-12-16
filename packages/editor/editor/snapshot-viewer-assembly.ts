import {
  createSnapshotRenderer as createPureSnapshotRenderer,
  type SnapshotRenderer,
  type SnapshotViewerOptions,
} from '@ccc/blockcraft/snapshot-viewer'
import {createMaterialRenderers} from '../components/snapshot-viewer/material-renderers'
import {
  createMarkdownStreamViewer as createPureMarkdownStreamViewer,
  type MarkdownStreamViewer,
  type MarkdownStreamViewerOptions,
} from '@ccc/blockcraft/markdown-stream'

/**
 * Default main-entry SnapshotViewer assembly. Extends the pure DOM
 * `@ccc/blockcraft/snapshot-viewer` engine with Angular dynamic material block
 * renderers (`date-card`, `person-card`, `weather`).
 */
export function createSnapshotRenderer(
  options: SnapshotViewerOptions = {},
): SnapshotRenderer {
  return createPureSnapshotRenderer({
    ...options,
    blockRenderers: [
      ...(options.blockRenderers ?? []),
      ...createMaterialRenderers(),
    ],
  })
}

/**
 * Default main-entry MarkdownStreamViewer assembly. Extends the pure DOM
 * `@ccc/blockcraft/markdown-stream` viewer with Angular dynamic material block
 * renderers (`date-card`, `person-card`, `weather`).
 */
export function createMarkdownStreamViewer(
  options: MarkdownStreamViewerOptions = {},
): MarkdownStreamViewer {
  const viewerOptions = options.viewerOptions ?? {}
  return createPureMarkdownStreamViewer({
    ...options,
    viewerOptions: {
      ...viewerOptions,
      blockRenderers: [
        ...(viewerOptions.blockRenderers ?? []),
        ...createMaterialRenderers(),
      ],
    },
  })
}
