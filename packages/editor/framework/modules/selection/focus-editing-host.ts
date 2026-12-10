/**
 * Focus an editing host while preserving every ancestor scroll offset. WebKit
 * can still scroll to an older native selection even when `preventScroll` is
 * requested, so restore any synchronous scroll mutation immediately.
 */
export function focusElementWithoutScroll(host: HTMLElement): void {
  const positions: {element: HTMLElement; left: number; top: number}[] = []
  for (let element: HTMLElement | null = host; element; element = element.parentElement) {
    positions.push({element, left: element.scrollLeft, top: element.scrollTop})
  }
  host.focus?.({preventScroll: true})
  for (const {element, left, top} of positions) {
    if (element.scrollLeft !== left) element.scrollLeft = left
    if (element.scrollTop !== top) element.scrollTop = top
  }
}

export function focusEditingHostForBlock(
  doc: BlockCraft.Doc,
  block?: BlockCraft.BlockComponent | null,
): void {
  let host: HTMLElement | null = null
  try {
    host = doc.root?.hostElement ?? null
    host = (block?.hostElement.closest('[contenteditable="true"]') as HTMLElement | null) ?? host
  } catch {
    // A restored block can exist in the model before its host is mounted.
  }
  if (!host) return

  const active = host.ownerDocument?.activeElement ?? null
  const containsActive = active !== null && host.contains?.(active)
  if (active !== host && !containsActive) {
    focusElementWithoutScroll(host)
  }
}
