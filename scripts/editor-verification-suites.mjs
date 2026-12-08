import {readdirSync} from 'node:fs'
import {join} from 'node:path'

/**
 * BlockCraft 编辑器核心领域与 E2E 用例注册表（单一事实源）。
 * - 每个领域按业务与框架边界分组，供 `--domain` 与 `--suite` 组合编排。
 * - `isolated: true` 的用例依赖共享本地 y-websocket-server 或多 Context 压测，
 *   执行器会将其拆到独立串行批次（`--workers=1`），避免高并发互相干扰。
 */
export const EDITOR_E2E_DOMAINS = {
  editing: {
    label: '基础编辑、选区、格式化与快捷键',
    specs: [
      'e2e/editing-experience.spec.ts',
      'e2e/typing-format.spec.ts',
      'e2e/delete-flow-boundary.spec.ts',
      'e2e/enter-indentation.spec.ts',
      'e2e/tab-indentation.spec.ts',
      'e2e/markdown-heading-input.spec.ts',
      'e2e/selection-change-dedup.spec.ts',
    ],
  },
  interaction: {
    label: '工具栏、斜杠菜单、右键菜单与查找替换',
    specs: [
      'e2e/slash-menu.spec.ts',
      'e2e/context-menu.spec.ts',
      'e2e/text-toolbar-experience.spec.ts',
      'e2e/fixed-toolbar-focus.spec.ts',
      'e2e/fixed-toolbar-responsive.spec.ts',
      'e2e/divider-toolbar-experience.spec.ts',
      'e2e/bookmark-toolbar-experience.spec.ts',
      'e2e/find-replace-mention.spec.ts',
      'e2e/block-controller-click-selection.spec.ts',
      'e2e/zoneless-compat.spec.ts',
    ],
  },
  clipboard: {
    label: '剪贴板、粘贴安全与格式转换',
    specs: [
      'e2e/paste-text-preservation.spec.ts',
      'e2e/paste-format-switch.spec.ts',
      'e2e/combining-marks-paste.spec.ts',
      'e2e/link-paste-typing.spec.ts',
    ],
  },
  ime: {
    label: '中文 IME 与组合态输入',
    specs: [
      'e2e/code-block-ime-history.spec.ts',
      'e2e/code-block-line-start-ime.spec.ts',
      'e2e/text-box-ime.spec.ts',
      'e2e/ime-collaboration-simulator.spec.ts',
    ],
  },
  blocks: {
    label: '表格、代码块、富媒体与嵌入块',
    specs: [
      'e2e/table-edge-controls.spec.ts',
      'e2e/table-context-menu.spec.ts',
      'e2e/table-toolbar-experience.spec.ts',
      'e2e/code-block-toolbar-lifecycle.spec.ts',
      'e2e/unified-embed.spec.ts',
      'e2e/image-insertion-cursor.spec.ts',
      'e2e/attachment-toolbar-actions.spec.ts',
      'e2e/snapshot-mermaid.spec.ts',
    ],
  },
  objects: {
    label: '浮动对象、文本框、形状与自由布局',
    specs: [
      'e2e/object-selection-plugin.spec.ts',
      'e2e/object-drag.spec.ts',
      'e2e/object-group-selection.spec.ts',
      'e2e/group-member-drag.spec.ts',
      'e2e/object-toolbar-position.spec.ts',
      'e2e/material-toolbar-selection.spec.ts',
      'e2e/inline-weather.spec.ts',
      'e2e/text-box-focus.spec.ts',
      'e2e/text-content-auto-fit.spec.ts',
      'e2e/shape-bounds.spec.ts',
    ],
  },
  virtualization: {
    label: '虚拟滚动与大文档渲染稳定性',
    specs: [
      'e2e/virtualization-capabilities.spec.ts',
      'e2e/virtual-selection-paint.spec.ts',
      'e2e/text-fit-virtualization.spec.ts',
      'e2e/text-fit-upward-scroll.spec.ts',
      'e2e/selection-scroll-visibility.spec.ts',
    ],
  },
  pagination: {
    label: '分页布局、稀疏视图与打印/导出',
    specs: [
      'e2e/pagination-input-scroll.spec.ts',
      'e2e/long-rich-text-pagination.spec.ts',
      'e2e/callout-pagination.spec.ts',
      'e2e/columns-pagination.spec.ts',
      'e2e/pagination-oversized-table-cell.spec.ts',
      'e2e/print-video-export.spec.ts',
    ],
  },
  'readonly-revision': {
    label: '只读模式与修订（Track Changes）',
    specs: [
      'e2e/block-readonly.spec.ts',
      'e2e/readonly-selection-copy.spec.ts',
      'e2e/readonly-rich-paste.spec.ts',
      'e2e/revision-review-ui.spec.ts',
      'e2e/revision-code-block.spec.ts',
      'e2e/revision-mention.spec.ts',
    ],
  },
  collab: {
    label: '多端 Yjs 协同与 Awareness',
    isolated: true,
    specs: [
      'e2e/collaboration-input.spec.ts',
      'e2e/awareness-cursor-performance.spec.ts',
      'e2e/collaboration-stress.spec.ts',
      'e2e/code-block-collaboration-stress.spec.ts',
    ],
  },
}

/** 依赖显式环境变量触发的手工视觉用例，在自动全量套件中默认排除。 */
export const MANUAL_GATED_SPECS = new Set([
  'e2e/idle-prefetch-visual.spec.ts',
])

/** 必须在独立串行批次（workers=1）执行的协同/高负载用例。 */
export const ISOLATED_E2E_SPECS = new Set([
  'e2e/collaboration-input.spec.ts',
  'e2e/awareness-cursor-performance.spec.ts',
  'e2e/collaboration-stress.spec.ts',
  'e2e/code-block-collaboration-stress.spec.ts',
  'e2e/code-block-performance.spec.ts',
  'e2e/code-block-stress.spec.ts',
  'e2e/table-toolbar-performance.spec.ts',
])

const SMOKE_SPECS = [
  'e2e/typing-format.spec.ts',
  'e2e/delete-flow-boundary.spec.ts',
  'e2e/text-toolbar-experience.spec.ts',
  'e2e/find-replace-mention.spec.ts',
  'e2e/combining-marks-paste.spec.ts',
  'e2e/code-block-line-start-ime.spec.ts',
  'e2e/table-context-menu.spec.ts',
  'e2e/image-insertion-cursor.spec.ts',
  'e2e/object-drag.spec.ts',
  'e2e/text-fit-virtualization.spec.ts',
  'e2e/pagination-input-scroll.spec.ts',
  'e2e/readonly-selection-copy.spec.ts',
  'e2e/revision-review-ui.spec.ts',
  'e2e/awareness-cursor-performance.spec.ts',
]

const ZONELESS_FOCUS_SPECS = [
  'e2e/zoneless-compat.spec.ts',
  'e2e/fixed-toolbar-responsive.spec.ts',
  'e2e/divider-toolbar-experience.spec.ts',
  'e2e/bookmark-toolbar-experience.spec.ts',
  'e2e/object-group-selection.spec.ts',
  'e2e/group-member-drag.spec.ts',
  'e2e/object-toolbar-position.spec.ts',
  'e2e/material-toolbar-selection.spec.ts',
  'e2e/inline-weather.spec.ts',
  'e2e/columns-pagination.spec.ts',
  'e2e/snapshot-mermaid.spec.ts',
]

const CORE_EXCLUDED_STRESS_SPECS = new Set([
  'e2e/collaboration-stress.spec.ts',
  'e2e/code-block-collaboration-stress.spec.ts',
])

const COLLAB_SPECS = [
  'e2e/collaboration-input.spec.ts',
  'e2e/awareness-cursor-performance.spec.ts',
  'e2e/ime-collaboration-simulator.spec.ts',
  'e2e/collaboration-stress.spec.ts',
  'e2e/code-block-collaboration-stress.spec.ts',
]

const STRESS_SPECS = [
  'e2e/collaboration-stress.spec.ts',
  'e2e/code-block-collaboration-stress.spec.ts',
  'e2e/code-block-stress.spec.ts',
  'e2e/code-block-performance.spec.ts',
  'e2e/awareness-cursor-performance.spec.ts',
  'e2e/table-toolbar-performance.spec.ts',
]

export const EDITOR_VERIFICATION_SUITES = {
  smoke: {
    label: '快速冒烟全链路（每核心域 1–2 个代表）',
    resolveSpecs: () => [...SMOKE_SPECS],
  },
  zoneless: {
    label: '纯 Zoneless 专项回归（全冒烟域 + 无 Zone 改造重点组件/工具栏/物料/SVG 图标）',
    resolveSpecs: () => uniqueSpecs([...ZONELESS_FOCUS_SPECS, ...SMOKE_SPECS]),
  },
  core: {
    label: '精选核心全链路（10 大核心域完整覆盖，不含超重长时压测）',
    resolveSpecs: () =>
      uniqueSpecs(
        Object.values(EDITOR_E2E_DOMAINS)
          .flatMap(domain => domain.specs)
          .filter(spec => !CORE_EXCLUDED_STRESS_SPECS.has(spec)),
      ),
  },
  collab: {
    label: '多端协同、Awareness、IME 协同与并发压测',
    resolveSpecs: () => [...COLLAB_SPECS],
  },
  stress: {
    label: '协同压测与核心性能 E2E',
    resolveSpecs: () => [...STRESS_SPECS],
  },
  full: {
    label: '全量自动化 E2E（自动发现 e2e/*.spec.ts，排除手工视觉门控）',
    resolveSpecs: repoRoot => discoverAllE2eSpecs(repoRoot),
  },
}

export const SPEC_TO_DOMAIN = (() => {
  const map = new Map()
  for (const [domainId, domain] of Object.entries(EDITOR_E2E_DOMAINS)) {
    for (const spec of domain.specs) {
      map.set(spec, domainId)
    }
  }
  return map
})()

export function discoverAllE2eSpecs(repoRoot) {
  const e2eDir = join(repoRoot, 'e2e')
  return readdirSync(e2eDir)
    .filter(name => name.endsWith('.spec.ts'))
    .sort()
    .map(name => `e2e/${name}`)
    .filter(spec => !MANUAL_GATED_SPECS.has(spec))
}

export function resolveSpecDomain(specPath) {
  const normalized = normalizeSpecPath(specPath)
  if (SPEC_TO_DOMAIN.has(normalized)) return SPEC_TO_DOMAIN.get(normalized)
  if (/collab|awareness/i.test(normalized)) return 'collab'
  if (/ime|composition/i.test(normalized)) return 'ime'
  if (/virtual|scroll|prefetch/i.test(normalized)) return 'virtualization'
  if (/pagination|print|export/i.test(normalized)) return 'pagination'
  if (/readonly|revision/i.test(normalized)) return 'readonly-revision'
  if (/paste|clipboard|markdown|link-paste/i.test(normalized)) return 'clipboard'
  if (/table|code-block|embed|image|video|attachment|mermaid|formula|media/i.test(normalized)) return 'blocks'
  if (/object|shape|group|text-box|word-art|sticker|material|render-unit|rotation|scaled|placement|date-card|person-card|weather/i.test(normalized)) return 'objects'
  if (/toolbar|menu|find-replace|block-controller|placeholder|interaction|demo-/i.test(normalized)) return 'interaction'
  return 'editing'
}

export function partitionSpecsForExecution(specs) {
  const parallel = []
  const isolated = []
  for (const spec of uniqueSpecs(specs)) {
    if (ISOLATED_E2E_SPECS.has(spec)) {
      isolated.push(spec)
    } else {
      parallel.push(spec)
    }
  }
  return {parallel, isolated}
}

export function normalizeSpecPath(filePath) {
  const normalized = String(filePath).replace(/\\/g, '/')
  if (normalized.startsWith('e2e/')) return normalized
  const idx = normalized.lastIndexOf('/e2e/')
  if (idx >= 0) return normalized.slice(idx + 1)
  return normalized.endsWith('.spec.ts') && !normalized.includes('/')
    ? `e2e/${normalized}`
    : normalized
}

export function uniqueSpecs(specs) {
  return [...new Set(specs.map(normalizeSpecPath))]
}
