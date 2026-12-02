export interface PaginationLayoutMetrics {
  readonly width: number
  readonly paddingBottom: number
  readonly textAlign: string
  readonly textAlignLast: string
}

export interface InlinePaginationClipTask {
  read(): (() => void) | undefined
}

// These values live only for one synchronous projection batch. Keeping numeric
// copies avoids both live computed-style objects and cross-frame invalidation.
const preparedLayouts = new WeakMap<HTMLElement, PaginationLayoutMetrics>()
const clipBatchStack: InlinePaginationClipTask[][] = []

function measureLayout(container: HTMLElement): PaginationLayoutMetrics {
  const style = getComputedStyle(container)
  const paddingBottom = Number.parseFloat(style.paddingBottom)
  return {
    width: Number.parseFloat(style.width)
      || container.clientWidth
      || container.getBoundingClientRect().width,
    paddingBottom: Number.isFinite(paddingBottom) ? Math.max(0, paddingBottom) : 0,
    textAlign: style.textAlign || '',
    textAlignLast: style.textAlignLast || '',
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

/**
 * @internal Coalesce post-projection clip-path measurements across a batch of
 * runtimes so writing page slices for N blocks flushes layout at most once.
 */
export function withInlinePaginationClipBatch<T>(run: () => T): T {
  const queue: InlinePaginationClipTask[] = []
  clipBatchStack.push(queue)
  let succeeded = false
  try {
    const result = run()
    succeeded = true
    return result
  } finally {
    clipBatchStack.pop()
    if (succeeded && queue.length) {
      const writes = queue.map(task => task.read())
      for (const write of writes) write?.()
    }
  }
}

/** @internal Queue or immediately apply a container clip-path measurement. */
export function scheduleInlinePaginationClipCommit(task: InlinePaginationClipTask): void {
  const activeBatch = clipBatchStack[clipBatchStack.length - 1]
  if (activeBatch) {
    activeBatch.push(task)
    return
  }
  task.read()?.()
}
