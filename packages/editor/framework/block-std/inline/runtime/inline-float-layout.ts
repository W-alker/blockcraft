import {
  DEFAULT_INLINE_IMAGE_HEIGHT,
  DEFAULT_INLINE_IMAGE_WIDTH,
  DEFAULT_INLINE_IMAGE_WRAP_GAP,
  InlineImageWrapSide,
  resolveInlineFloatDirection,
} from '../image-data'
import {EmbedBlot, ScrollBlot} from '../blot'

export const INLINE_FLOAT_OWNER_ATTRIBUTE = 'data-bc-inline-float-owner'
export const INLINE_FLOAT_PREVIEW_ATTRIBUTE = 'data-bc-inline-float-preview'
export const DEFAULT_INLINE_WRAP_MIN_TEXT_WIDTH = 96
const INLINE_FLOAT_SELECTOR =
  '[data-bc-inline-float][data-bc-inline-float-layout="wrap"], ' +
  '[data-bc-inline-float][data-bc-inline-image-layout="wrap"]'

const inlineFloatFrame = (shell: HTMLElement): HTMLElement | null =>
  shell.querySelector<HTMLElement>('[data-bc-inline-float-frame]') ??
  shell.querySelector<HTMLElement>('.bc-inline-image-frame')

export interface InlineFloatPaginationBand {
  top: number
  bottom: number
}

/**
 * Snapshot the painted exclusion bands owned by wrapped inline objects.
 *
 * @internal Pagination measurement only.
 */
export function measureInlineFloatPaginationBands(
  root: HTMLElement,
  originTop = root.getBoundingClientRect().top,
): InlineFloatPaginationBand[] {
  const elements = Array.from(
    root.querySelectorAll<HTMLElement>(INLINE_FLOAT_SELECTOR),
  )
    .flatMap(shell => [shell, inlineFloatFrame(shell)])
    .filter((element): element is HTMLElement => !!element)

  return elements
    .map(element => element.getBoundingClientRect())
    .filter(rect =>
      Number.isFinite(rect.top)
      && Number.isFinite(rect.bottom)
      && rect.bottom - rect.top > 0.75,
    )
    .map(rect => ({
      top: rect.top - originTop,
      bottom: rect.bottom - originTop,
    }))
}

export interface InlineFloatGeometryInput {
  containerWidth: number
  imageWidth: number
  imageHeight: number
  x?: number
  side?: InlineImageWrapSide
  gap?: number
  minTextWidth?: number
}

export interface InlineFloatGeometry {
  containerWidth: number
  layoutMode: 'single'
  resolvedTextSide: Exclude<InlineImageWrapSide, 'auto'>
  floatDirection: 'left' | 'right'
  imageX: number
  normalizedX: number
  imageWidth: number
  imageHeight: number
  exclusionWidth: number
  exclusionHeight: number
  frameLeft: number
  leftTextWidth: number
  rightTextWidth: number
  textIntervals: InlineFloatTextInterval[]
  availableTextWidth: number
}

export interface InlineFloatTextInterval {
  side: Exclude<InlineImageWrapSide, 'auto'>
  start: number
  width: number
}

const finite = (value: unknown, fallback = 0): number =>
  typeof value === 'number' && Number.isFinite(value) ? value : fallback

const positive = (value: unknown, fallback: number): number => {
  const parsed = finite(value, fallback)
  return parsed > 0 ? parsed : fallback
}

const nonNegative = (value: unknown, fallback: number): number =>
  Math.max(0, finite(value, fallback))

const clamp = (value: number, min: number, max: number): number =>
  Math.min(max, Math.max(min, value))

const normalizeSide = (value: unknown): InlineImageWrapSide =>
  value === 'left' || value === 'right' ? value : 'auto'

export function resolveInlineFloatGeometry(
  input: InlineFloatGeometryInput,
): InlineFloatGeometry {
  const containerWidth = nonNegative(input.containerWidth, 0)
  if (containerWidth <= 0) {
    return {
      containerWidth: 0,
      layoutMode: 'single',
      resolvedTextSide: 'right',
      floatDirection: 'left',
      imageX: 0,
      normalizedX: 0,
      imageWidth: 0,
      imageHeight: 0,
      exclusionWidth: 0,
      exclusionHeight: 0,
      frameLeft: 0,
      leftTextWidth: 0,
      rightTextWidth: 0,
      textIntervals: [],
      availableTextWidth: 0,
    }
  }

  const sourceWidth = positive(input.imageWidth, DEFAULT_INLINE_IMAGE_WIDTH)
  const sourceHeight = positive(input.imageHeight, DEFAULT_INLINE_IMAGE_HEIGHT)
  const imageWidth = Math.min(sourceWidth, containerWidth)
  const imageHeight = (sourceHeight * imageWidth) / sourceWidth
  const gap = nonNegative(input.gap, DEFAULT_INLINE_IMAGE_WRAP_GAP)
  const normalizedXInput = clamp(finite(input.x, 0), 0, 1)
  const {resolvedTextSide, floatDirection, edgeX} = resolveInlineFloatDirection(
    normalizeSide(input.side),
    normalizedXInput,
  )

  const sideMargin = Math.max(0, Math.min(gap, containerWidth - imageWidth))
  const exclusionWidth = clamp(imageWidth + sideMargin, 0, containerWidth)
  const imageX = floatDirection === 'left'
    ? 0
    : Math.max(0, containerWidth - imageWidth)
  const availableTextWidth = Math.max(0, containerWidth - exclusionWidth)
  const leftTextWidth = resolvedTextSide === 'left' ? availableTextWidth : 0
  const rightTextWidth = resolvedTextSide === 'right' ? availableTextWidth : 0
  const textIntervals: InlineFloatTextInterval[] = resolvedTextSide === 'right'
    ? [{side: 'right', start: exclusionWidth, width: rightTextWidth}]
    : [{side: 'left', start: 0, width: leftTextWidth}]

  return {
    containerWidth,
    layoutMode: 'single',
    resolvedTextSide,
    floatDirection,
    imageX,
    normalizedX: edgeX,
    imageWidth,
    imageHeight,
    exclusionWidth,
    exclusionHeight: imageHeight,
    frameLeft: 0,
    leftTextWidth,
    rightTextWidth,
    textIntervals,
    availableTextWidth,
  }
}

const datasetNumber = (
  shell: HTMLElement,
  key: string,
  fallback: number,
): number => {
  const parsed = Number(shell.dataset[key])
  return Number.isFinite(parsed) ? parsed : fallback
}

export function readInlineImageFloatInput(
  shell: HTMLElement,
  containerWidth: number,
): InlineFloatGeometryInput {
  return {
    containerWidth,
    imageWidth: datasetNumber(
      shell,
      shell.dataset['bcInlineFloatWidth'] !== undefined
        ? 'bcInlineFloatWidth'
        : 'bcInlineImageWidth',
      DEFAULT_INLINE_IMAGE_WIDTH,
    ),
    imageHeight: datasetNumber(
      shell,
      shell.dataset['bcInlineFloatHeight'] !== undefined
        ? 'bcInlineFloatHeight'
        : 'bcInlineImageHeight',
      DEFAULT_INLINE_IMAGE_HEIGHT,
    ),
    x: datasetNumber(
      shell,
      shell.dataset['bcInlineFloatX'] !== undefined
        ? 'bcInlineFloatX'
        : 'bcInlineImageWrapX',
      0,
    ),
    side: normalizeSide(
      shell.dataset['bcInlineFloatSide'] ??
      shell.dataset['bcInlineImageWrapSide'],
    ),
    gap: datasetNumber(
      shell,
      shell.dataset['bcInlineFloatGap'] !== undefined
        ? 'bcInlineFloatGap'
        : 'bcInlineImageWrapGap',
      DEFAULT_INLINE_IMAGE_WRAP_GAP,
    ),
  }
}

export function applyInlineImageFloatLayout(
  shell: HTMLElement,
  input: InlineFloatGeometryInput,
): InlineFloatGeometry {
  const geometry = resolveInlineFloatGeometry(input)
  const frame = inlineFloatFrame(shell)
  const horizontalGap = nonNegative(input.gap, DEFAULT_INLINE_IMAGE_WRAP_GAP)
  const sideMargin = Math.max(
    0,
    Math.min(horizontalGap, geometry.containerWidth - geometry.imageWidth),
  )

  shell.dataset['bcInlineImageResolvedTextSide'] = geometry.resolvedTextSide
  shell.style.setProperty('--bc-inline-image-x', `${geometry.imageX}px`)
  shell.style.setProperty('--bc-inline-image-width', `${geometry.imageWidth}px`)
  shell.style.setProperty(
    '--bc-inline-image-height',
    `${geometry.imageHeight}px`,
  )
  shell.style.setProperty(
    '--bc-inline-image-exclusion-width',
    `${geometry.exclusionWidth}px`,
  )
  shell.style.setProperty(
    '--bc-inline-image-exclusion-height',
    `${geometry.imageHeight}px`,
  )
  shell.style.cssFloat =
    geometry.containerWidth > 0 ? geometry.floatDirection : 'none'
  shell.style.width = `${geometry.imageWidth}px`
  shell.style.height = `${geometry.imageHeight}px`
  shell.style.margin = geometry.floatDirection === 'left'
    ? `0px ${sideMargin}px 0px 0px`
    : `0px 0px 0px ${sideMargin}px`
  shell.style.removeProperty('aspect-ratio')

  if (frame) {
    frame.style.removeProperty('visibility')
    frame.style.left = '0px'
    frame.style.width = `${geometry.imageWidth}px`
    frame.style.height = `${geometry.imageHeight}px`
    frame.style.aspectRatio =
      geometry.imageWidth > 0 && geometry.imageHeight > 0
        ? `${geometry.imageWidth} / ${geometry.imageHeight}`
        : ''
  }
  return geometry
}

export class InlineFloatLayoutController {
  private _resizeObserver?: ResizeObserver
  private _lastObservedWidth?: number
  private _destroyed = false
  private _freezeCount = 0
  private _dirtyWhileFrozen = false
  private readonly _paginationReadyListeners = new Set<() => void>()

  constructor(
    readonly container: HTMLElement,
    private readonly _scroll?: ScrollBlot,
  ) {}

  sync(): void {
    if (this._destroyed) return
    const shells = this._shells()
    const hasFloats = shells.length > 0
    this.container.toggleAttribute(INLINE_FLOAT_OWNER_ATTRIBUTE, hasFloats)

    if (!hasFloats) {
      this._disconnectObserver()
      this._notifyPaginationReady()
      return
    }
    this._ensureObserver()
    if (this._freezeCount > 0) {
      this._dirtyWhileFrozen = true
      return
    }
    this.refresh(shells)
    this._notifyPaginationReady()
  }

  refresh(shells = this._shells()): void {
    if (this._destroyed || !shells.length) return
    if (this._freezeCount > 0) {
      this._dirtyWhileFrozen = true
      return
    }
    const width = this._containerLayoutWidth()
    if (width <= 0) return
    for (const shell of shells) {
      if (shell.hasAttribute(INLINE_FLOAT_PREVIEW_ATTRIBUTE)) continue
      applyInlineImageFloatLayout(
        shell,
        readInlineImageFloatInput(shell, width),
      )
    }
  }

  get hasFloatOwner(): boolean {
    return this.container.hasAttribute(INLINE_FLOAT_OWNER_ATTRIBUTE)
  }

  get paginationProjectionWritable(): boolean {
    return this.canWritePaginationProjection(false)
  }

  canWritePaginationProjection(holdsOwnFreezeLease = false): boolean {
    return this._destroyed
      || !this.hasFloatOwner
      || (
        this._freezeCount <= (holdsOwnFreezeLease ? 1 : 0)
        && !this._dirtyWhileFrozen
      )
  }

  /** Notify pagination once a pointer/IME layout lease is fully released. */
  whenPaginationProjectionWritable(listener: () => void): () => void {
    if (this.paginationProjectionWritable) {
      let active = true
      queueMicrotask(() => {
        if (active) listener()
      })
      return () => { active = false }
    }
    this._paginationReadyListeners.add(listener)
    return () => this._paginationReadyListeners.delete(listener)
  }

  /**
   * A wrapped object and the visual rows that surround it form one atomic
   * inline band. Pagination may cut immediately before or after that band, but
   * never through its painted vertical extent or between an anchor and its float.
   */
  paginationBoundarySession(): {
    rewindOffset: (offset: number, lineTop: number) => number
    isBoundarySafe: (offset: number, lineTop: number) => boolean
  } {
    if (!this.hasFloatOwner) {
      return {
        rewindOffset: offset => offset,
        isBoundarySafe: () => true,
      }
    }
    const containerTop = this.container.getBoundingClientRect().top
    const visualBands = measureInlineFloatPaginationBands(
      this.container,
      containerTop,
    )
    const anchoredBands = this._anchoredFloatBands(containerTop)
    const anchoredByOffset = new Map(
      anchoredBands.map(band => [band.anchorOffset, band]),
    )

    return {
      rewindOffset: (offset, lineTop) => {
        let cursor = offset
        while (cursor > 1) {
          const preceding = anchoredByOffset.get(cursor - 1)
          if (!preceding || preceding.top < lineTop - 1.5) break
          cursor--
        }
        return cursor
      },
      isBoundarySafe: (offset, lineTop) =>
        visualBands.every(band =>
          lineTop <= band.top + 0.75 || lineTop >= band.bottom - 0.75,
        )
        && anchoredBands.every(band =>
          offset <= band.anchorOffset
            ? lineTop <= band.top + 0.75
            : lineTop >= band.bottom - 0.75,
        ),
    }
  }

  paginationBoundaryGuard(): (offset: number, lineTop: number) => boolean {
    return this.paginationBoundarySession().isBoundarySafe
  }

  private _anchoredFloatBands(
    originTop: number,
  ): Array<{anchorOffset: number; top: number; bottom: number}> {
    if (!this._scroll) return []
    const bands: Array<{anchorOffset: number; top: number; bottom: number}> = []
    for (const leaf of this._scroll.leaves) {
      if (!(leaf instanceof EmbedBlot)) continue
      const shell = leaf.embedElement
      if (!shell.matches(INLINE_FLOAT_SELECTOR)) continue
      const rect = shell.getBoundingClientRect()
      if (
        !Number.isFinite(rect.top)
        || !Number.isFinite(rect.bottom)
        || rect.bottom - rect.top <= 0.75
      ) {
        continue
      }
      bands.push({
        anchorOffset: this._scroll.offsetOf(leaf),
        top: rect.top - originTop,
        bottom: rect.bottom - originTop,
      })
    }
    return bands
  }

  /**
   * Freeze float layout updates during IME or pointer drag/resize. The returned
   * release function is idempotent and refreshes once when the last lease ends.
   */
  acquireFreeze(): () => void {
    if (this._destroyed) return () => undefined
    this._freezeCount++
    let released = false
    return () => {
      if (released) return
      released = true
      this._freezeCount = Math.max(0, this._freezeCount - 1)
      if (this._freezeCount !== 0) return
      if (this._dirtyWhileFrozen) {
        this._dirtyWhileFrozen = false
        this.refresh()
      }
      this._notifyPaginationReady()
    }
  }

  destroy(): void {
    if (this._destroyed) return
    this._destroyed = true
    this._freezeCount = 0
    this._dirtyWhileFrozen = false
    this._notifyPaginationReady()
    this._paginationReadyListeners.clear()
    this.container.removeAttribute(INLINE_FLOAT_OWNER_ATTRIBUTE)
    this._disconnectObserver()
  }

  private _containerLayoutWidth(): number {
    if (this.container.clientWidth > 0) return this.container.clientWidth
    const rect = this.container.getBoundingClientRect()
    const offsetWidth = this.container.offsetWidth
    if (offsetWidth > 0 && rect.width > 0) {
      const scale = rect.width / offsetWidth
      if (Number.isFinite(scale) && scale > 0) return rect.width / scale
    }
    return rect.width
  }

  private _shells(): HTMLElement[] {
    return Array.from(
      this.container.querySelectorAll<HTMLElement>(INLINE_FLOAT_SELECTOR),
    )
  }

  private _ensureObserver(): void {
    if (this._resizeObserver || typeof ResizeObserver === 'undefined') {
      return
    }
    this._resizeObserver = new ResizeObserver(entries => {
      const observedWidth = entries.find(
        entry => entry.target === this.container,
      )?.contentRect.width
      if (typeof observedWidth === 'number' && Number.isFinite(observedWidth)) {
        if (
          this._lastObservedWidth !== undefined &&
          Math.abs(this._lastObservedWidth - observedWidth) < 0.5
        ) {
          return
        }
        this._lastObservedWidth = observedWidth
      }
      this.refresh()
      this._notifyPaginationReady()
    })
    this._resizeObserver.observe(this.container)
  }

  private _disconnectObserver(): void {
    this._resizeObserver?.disconnect()
    this._resizeObserver = undefined
    this._lastObservedWidth = undefined
  }

  private _notifyPaginationReady(): void {
    if (
      !this.paginationProjectionWritable
      || !this._paginationReadyListeners.size
    ) {
      return
    }
    const listeners = [...this._paginationReadyListeners]
    this._paginationReadyListeners.clear()
    for (const listener of listeners) listener()
  }
}
