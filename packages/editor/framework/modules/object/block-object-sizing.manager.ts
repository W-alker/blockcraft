import {BehaviorSubject, distinctUntilChanged} from 'rxjs'
export {
  normalizeObjectSize,
  resolveObjectDimensions,
  deriveObjectSizeFromPixels,
  type BlockObjectSizeProps,
  type ObjectDimensionsSource,
  type NormalizedObjectSize,
  type ResolvedObjectDimensions,
} from '@ccc/blockcraft/framework/block-std/primitives'
import {
  resolveObjectDimensions,
  type BlockObjectSizingCapability,
  type ResolvedObjectDimensions,
} from '@ccc/blockcraft/framework/block-std/primitives'

type ObjectSizeInput = Readonly<Record<string, unknown>>

const roundTo = (value: number, precision: number): number => {
  const factor = 10 ** precision
  return Math.round(value * factor) / factor
}

/**
 * Owns the single live root-content width measurement for one document.
 * Individual blocks and virtualization consume the cached value rather than
 * installing per-block observers or reading layout during rendering.
 */
export class BlockObjectSizingManager {
  private readonly _width = new BehaviorSubject(0)
  private _observer: ResizeObserver | null = null
  private _container: HTMLElement | null = null
  private _ownerWindow: Window | null = null

  readonly widthChange$ = this._width.pipe(distinctUntilChanged())

  constructor(private readonly doc: BlockCraft.Doc) {}

  get rootContentWidth(): number {
    return this._width.value
  }

  get rootContentElement(): HTMLElement | null {
    return this._container
  }

  init(container: HTMLElement): void {
    if (this._container === container) return
    this.disconnectView()
    this._container = container
    this._ownerWindow = container.ownerDocument.defaultView
    this.publishWidth(this.measureContentWidth(container))

    const ResizeObserverCtor = (
      this._ownerWindow as (Window & typeof globalThis) | null
    )?.ResizeObserver
    if (!ResizeObserverCtor) return

    this.doc.ngZone.runOutsideAngular(() => {
      this._observer = new ResizeObserverCtor(entries => {
        const entry = entries.find(candidate => candidate.target === container)
        if (!entry) return
        const contentBox = Array.isArray(entry.contentBoxSize)
          ? entry.contentBoxSize[0]
          : entry.contentBoxSize as unknown as ResizeObserverSize | undefined
        this.publishWidth(
          contentBox?.inlineSize ??
          entry.contentRect?.width ??
          this.measureContentWidth(container),
        )
      })
      this._observer.observe(container)
    })
  }

  getCapability(flavour: string): BlockObjectSizingCapability | null {
    return this.doc.schemas.get(flavour, false)?.metadata.objectSizing ?? null
  }

  resolve(
    flavour: string,
    props: ObjectSizeInput | null | undefined,
  ): ResolvedObjectDimensions | null {
    const capability = this.getCapability(flavour)
    if (!capability) return null
    return resolveObjectDimensions(
      props,
      this.rootContentWidth,
      capability,
    )
  }

  /** Resolve an object's ratio size against its nearest placement plane. */
  resolveForBlock(
    blockId: string,
    flavour: string,
    props: ObjectSizeInput | null | undefined,
  ): ResolvedObjectDimensions | null {
    const capability = this.getCapability(flavour)
    if (!capability) return null
    return resolveObjectDimensions(
      props,
      this.getReferenceWidth(blockId),
      capability,
      (this.doc.placement?.isInAbsoluteLayout?.(blockId) ?? false) ||
        (this.doc.placement?.isInObjectGroup?.(blockId) ?? false),
    )
  }

  /**
   * Ratio-sized children of an object group use its full content-plane width;
   * every other object keeps the document root content width as its basis.
   */
  getReferenceWidth(blockId: string): number {
    const parentId = this.doc.model?.getParentId?.(blockId)
    if (parentId && this.doc.placement?.isObjectGroup?.(parentId)) {
      const width = this.doc.model?.getProps?.(parentId)?.['width']
      if (typeof width === 'number' && Number.isFinite(width) && width > 0) {
        return Math.max(1, width)
      }
    }
    return this.rootContentWidth
  }

  destroy(): void {
    this.disconnectView()
    this._width.complete()
  }

  private publishWidth(width: number): void {
    if (!Number.isFinite(width) || width <= 0) return
    this._width.next(roundTo(width, 3))
  }

  private measureContentWidth(container: HTMLElement): number {
    const ownerWindow = container.ownerDocument.defaultView
    const style = ownerWindow?.getComputedStyle(container)
    const padding =
      (Number.parseFloat(style?.paddingLeft ?? '') || 0) +
      (Number.parseFloat(style?.paddingRight ?? '') || 0)
    const border =
      (Number.parseFloat(style?.borderLeftWidth ?? '') || 0) +
      (Number.parseFloat(style?.borderRightWidth ?? '') || 0)
    const clientWidth = container.clientWidth
    if (clientWidth > 0) return Math.max(0, clientWidth - padding)
    return Math.max(
      0,
      container.getBoundingClientRect().width - padding - border,
    )
  }

  private disconnectView(): void {
    this._observer?.disconnect()
    this._observer = null
    this._container = null
    this._ownerWindow = null
  }
}
