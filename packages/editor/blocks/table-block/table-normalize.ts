import type { TableBlockComponent } from "./table.block";

/**
 * 兼容入口：表格协同与加载自愈已统一下沉至 Model 层 `TableInvariantReconciler`
 * （由 `DocCRUD` 集中调度，虚拟化未挂载表格同样受保护，且覆盖行长、列宽与合并拓扑）。
 * 这里仅在组件挂载时向 `DocCRUD` 提示一次轻量校验，避免组件级重复订阅。
 */
export function attachTableNormalizer(table: TableBlockComponent): void {
  table.doc?.crud?.scheduleTableReconcile?.(table.id);
}
