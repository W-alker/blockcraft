interface PaginationLayoutMetrics {
  readonly width: number
  readonly paddingBottom: number
}

// These values live only for one synchronous projection batch. Keeping numeric
// copies avoids both live computed-style objects and cross-frame invalidation.
const preparedLayouts = new WeakMap<HTMLElement, PaginationLayoutMetrics>()

function measureLayout(container: HTMLElement): PaginationLayoutMetrics {
  const style = getComputedStyle(container)
  const paddingBottom = Number.parseFloat(style.paddingBottom)
  return {
    width: Number.parseFloat(style.width)
      || container.clientWidth
      || container.getBoundingClientRect().width,
    paddingBottom: Number.isFinite(paddingBottom) ? Math.max(0, paddingBottom) : 0,
  }
}

/** @internal Read before the batch writes any projection DOM. */
export function prepareInlinePaginationLayout(container: HTMLElement): () => void {
  const previous = preparedLayouts.get(container)
  preparedLayouts.set(container, measureLayout(container))
  let active = true
  return () => {
    if (!active) return
    active = false
    if (previous) preparedLayouts.set(container, previous)
    else preparedLayouts.delete(container)
  }
}

/** @internal Unbatched callers retain a fresh natural-layout read. */
export function readInlinePaginationLayout(container: HTMLElement): PaginationLayoutMetrics {
  return preparedLayouts.get(container) ?? measureLayout(container)
}
