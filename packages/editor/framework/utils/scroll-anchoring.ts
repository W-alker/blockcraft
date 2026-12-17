interface OverflowAnchorLockState {
  readonly leases: Set<symbol>
  readonly originalValue: string
  readonly originalPriority: string
}

const overflowAnchorLocks = new WeakMap<HTMLElement, OverflowAnchorLockState>()

/**
 * 以引用计数方式临时将滚动容器设为 `overflow-anchor: none`，协调多个内部子系统
 * （例如连续稀疏虚拟渲染与视图缩放舞台）共享同一 `scrollContainer`：
 * - 首个租约捕获宿主原始内联值与 priority，再写入 `none`
 * - 后续租约仅登记持有者，不覆盖原始快照
 * - 仅当最后一个租约释放且宿主未在期间手动覆写 `overflow-anchor` 时，还原原始内联样式
 */
export function acquireOverflowAnchorNone(element: HTMLElement): () => void {
  const token = Symbol('overflow-anchor-none')
  let state = overflowAnchorLocks.get(element)
  if (!state) {
    const style = element.style
    const originalValue = style.getPropertyValue('overflow-anchor')
    const originalPriority = style.getPropertyPriority('overflow-anchor')
    state = {
      leases: new Set([token]),
      originalValue,
      originalPriority,
    }
    overflowAnchorLocks.set(element, state)
    style.setProperty('overflow-anchor', 'none', originalPriority)
  } else {
    state.leases.add(token)
    if (element.style.getPropertyValue('overflow-anchor') !== 'none') {
      element.style.setProperty('overflow-anchor', 'none', state.originalPriority)
    }
  }

  let released = false
  return () => {
    if (released) return
    released = true
    const current = overflowAnchorLocks.get(element)
    if (!current) return
    current.leases.delete(token)
    if (current.leases.size > 0) return
    overflowAnchorLocks.delete(element)
    const style = element.style
    if (
      style.getPropertyValue('overflow-anchor') !== 'none' ||
      style.getPropertyPriority('overflow-anchor') !== current.originalPriority
    ) {
      return
    }
    if (current.originalValue) {
      style.setProperty('overflow-anchor', current.originalValue, current.originalPriority)
    } else {
      style.removeProperty('overflow-anchor')
    }
  }
}
