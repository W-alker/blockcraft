import type {DocumentViewScalePoint} from './document-view-scale.manager'
import {acquireOverflowAnchorNone} from '../../utils/scroll-anchoring'

export type DocumentViewScaleSurfaceSizing = 'viewport' | 'intrinsic'
export type DocumentViewScaleScrollAnchorMode = boolean | 'top' | 'center'

export interface DocumentViewScaleStageOptions {
  readonly viewport: HTMLElement
  readonly stage: HTMLElement
  readonly surface: HTMLElement
  readonly getScale: () => number
  readonly getGeometryScale: () => number
  readonly preserveScrollAnchor?: DocumentViewScaleScrollAnchorMode
  readonly surfaceSizing?: DocumentViewScaleSurfaceSizing
  readonly resolveSurfaceWidth?: () => number | null | undefined
  readonly flowMinHeightCssVar?: string | null
  readonly isActive?: () => boolean
  readonly onViewportResize?: () => void
  readonly onLayout?: () => void
}

interface InlineStyleSnapshot {
  readonly value: string
  readonly priority: string
}

interface ZoomViewportAnchor {
  readonly layoutX: number
  readonly layoutY: number
  readonly viewportX: number
  readonly viewportY: number
}

const STAGE_STYLE_PROPERTIES = ['width', 'height', 'min-height'] as const
const VIEWPORT_MODE_SURFACE_STYLE_PROPERTIES = [
  'position',
  'top',
  'left',
  'width',
  'min-height',
  'margin-left',
] as const
const INTRINSIC_MODE_SURFACE_STYLE_PROPERTIES = [
  'position',
  'top',
  'left',
  'margin',
] as const

/**
 * 纯视觉 `transform: scale()` 的外层滚动舞台控制器。
 *
 * 统一接管：
 * - `surface` 脱离文档流的水平居中定位与布局尺寸基准
 * - `stage` 随缩放与正文/分页高度变化的视觉占位尺寸
 * - `viewport` / `surface` 的 ResizeObserver（过滤滚动条显隐自激）
 * - `overflow-anchor: none` 与缩放前后的同步滚动锚点锁定
 */
export class DocumentViewScaleStageController {
  private readonly viewport: HTMLElement
  private readonly stage: HTMLElement
  private readonly surface: HTMLElement
  private readonly scrollAnchorMode: 'none' | 'top' | 'center'
  private readonly surfaceSizing: DocumentViewScaleSurfaceSizing
  private readonly flowMinHeightCssVar: string | null
  private readonly originalStageStyles: ReadonlyArray<readonly [string, InlineStyleSnapshot | null]>
  private readonly originalSurfaceStyles: ReadonlyArray<readonly [string, InlineStyleSnapshot | null]>

  private releaseViewportOverflowAnchor: (() => void) | null = null
  private resizeObserver: ResizeObserver | null = null
  private layoutFrame = 0
  private layoutGeneration = 0
  private baseSurfaceWidth = 0
  private lastViewportHeight = 0
  private lastOuterWidth = 0
  private lastOuterHeight = 0
  private lastSurfaceWidth = 0
  private lastSurfaceHeight = 0
  private lockedNarrowSurfaceWidth = false
  private needsLayoutOnVisible = false
  private pendingAnchor: ZoomViewportAnchor | null = null
  private destroyed = false

  constructor(private readonly options: DocumentViewScaleStageOptions) {
    this.viewport = options.viewport
    this.stage = options.stage
    this.surface = options.surface
    this.scrollAnchorMode = options.preserveScrollAnchor === false
      ? 'none'
      : options.preserveScrollAnchor === 'center'
        ? 'center'
        : 'top'
    this.surfaceSizing = options.surfaceSizing ?? 'viewport'
    this.flowMinHeightCssVar = options.flowMinHeightCssVar ?? null

    this.originalStageStyles = STAGE_STYLE_PROPERTIES.map(
      property => [property, captureInlineStyle(this.stage, property)] as const,
    )
    const surfaceProps: string[] = [
      ...(this.surfaceSizing === 'intrinsic'
        ? INTRINSIC_MODE_SURFACE_STYLE_PROPERTIES
        : VIEWPORT_MODE_SURFACE_STYLE_PROPERTIES),
      ...(this.flowMinHeightCssVar ? [this.flowMinHeightCssVar] : []),
    ]
    this.originalSurfaceStyles = surfaceProps.map(
      property => [property, captureInlineStyle(this.surface, property)] as const,
    )

    this.syncOverflowAnchorLock()
    this.recordViewportMetrics()
    this.bindResizeObserver()
    this.flushLayout()
    this.scheduleLayout()
  }

  /** 在写入新 transform 之前于旧坐标系捕获锚点（滚轮锁鼠标点，API 默认锁水平居中 + 视口顶缘）。 */
  captureAnchor(pointer?: DocumentViewScalePoint): void {
    if (this.destroyed || this.scrollAnchorMode === 'none' || this.pendingAnchor || !this.canLayout()) return
    const viewportWidth = this.viewport.clientWidth
    const viewportHeight = this.viewport.clientHeight
    const viewportRect = this.viewport.getBoundingClientRect()
    const surfaceRect = this.surface.getBoundingClientRect()
    if (surfaceRect.width <= 0 || surfaceRect.height <= 0) return

    const innerLeft = viewportRect.left + this.viewport.clientLeft
    const innerTop = viewportRect.top + this.viewport.clientTop
    const viewportX = pointer && Number.isFinite(pointer.clientX)
      ? Math.max(0, Math.min(viewportWidth, pointer.clientX - innerLeft))
      : viewportWidth / 2
    const viewportY = pointer && Number.isFinite(pointer.clientY)
      ? Math.max(0, Math.min(viewportHeight, pointer.clientY - innerTop))
      : this.scrollAnchorMode === 'center'
        ? viewportHeight / 2
        : Math.max(0, Math.min(viewportHeight, surfaceRect.top - innerTop))
    const scale = Math.max(0.0001, this.options.getGeometryScale())
    this.pendingAnchor = {
      layoutX: (innerLeft + viewportX - surfaceRect.left) / scale,
      layoutY: (innerTop + viewportY - surfaceRect.top) / scale,
      viewportX,
      viewportY,
    }
    this.syncOverflowAnchorLock()
  }

  /** 将布局同步合并到下一帧（适合切换视图模式、页宽或内容高度微调）。 */
  scheduleLayout(): void {
    if (this.destroyed) return
    const view = this.viewport.ownerDocument.defaultView
    if (!view) return
    if (this.layoutFrame) view.cancelAnimationFrame(this.layoutFrame)
    this.layoutFrame = view.requestAnimationFrame(() => {
      this.layoutFrame = 0
      this.layout()
    })
  }

  /** 同步刷新外层占位尺寸与滚动锚点（取消已排队的帧），避免 1 帧错位闪跳。 */
  flushLayout(): void {
    if (this.destroyed) return
    this.cancelScheduledLayout()
    if (!this.canLayout()) {
      this.needsLayoutOnVisible = true
      this.syncOverflowAnchorLock()
      return
    }
    this.refreshBaseMetricsIfOuterResized()
    this.layout()
  }

  destroy(): void {
    if (this.destroyed) return
    this.destroyed = true
    this.cancelScheduledLayout()
    this.resizeObserver?.disconnect()
    this.resizeObserver = null
    this.pendingAnchor = null

    this.releaseViewportOverflowAnchor?.()
    this.releaseViewportOverflowAnchor = null
    for (const [property, snapshot] of this.originalStageStyles) {
      restoreInlineStyle(this.stage, property, snapshot)
    }
    for (const [property, snapshot] of this.originalSurfaceStyles) {
      restoreInlineStyle(this.surface, property, snapshot)
    }
  }

  private bindResizeObserver(): void {
    const ResizeObserverCtor = this.viewport.ownerDocument.defaultView?.ResizeObserver
    if (!ResizeObserverCtor) return
    this.resizeObserver = new ResizeObserverCtor((entries?: ResizeObserverEntry[]) => {
      if (this.destroyed || !this.canLayout()) return
      const outerWidth = this.viewport.offsetWidth
      const outerHeight = this.viewport.offsetHeight
      const outerChanged = outerWidth > 0 && this.lastOuterWidth > 0
        ? Math.abs(outerWidth - this.lastOuterWidth) >= 0.5
          || Math.abs(outerHeight - this.lastOuterHeight) >= 0.5
        : true
      const contentWidth = this.measureContentWidth()
      const viewportHeight = this.viewport.clientHeight
      const viewportChanged = outerChanged && (
        Math.abs(contentWidth - this.baseSurfaceWidth) >= 0.5
        || Math.abs(viewportHeight - this.lastViewportHeight) >= 0.5
      )
      if (this.needsLayoutOnVisible || viewportChanged) {
        const wasHidden = this.needsLayoutOnVisible
        this.needsLayoutOnVisible = false
        if (viewportChanged && !wasHidden) {
          this.captureAnchor()
        }
        if (viewportChanged) {
          this.baseSurfaceWidth = contentWidth
          this.lastViewportHeight = viewportHeight
          this.lastOuterWidth = outerWidth
          this.lastOuterHeight = outerHeight
          this.lockedNarrowSurfaceWidth = false
        }
        const before = this.layoutGeneration
        if (viewportChanged) {
          this.options.onViewportResize?.()
        }
        // 若 onViewportResize 内部已调用 setScale 同步完成布局，不重复重排。
        if (this.layoutGeneration === before) {
          this.flushLayout()
        }
        return
      }
      const scrollbarWidthChanged = !this.options.resolveSurfaceWidth
        && this.surfaceSizing === 'viewport'
        && this.baseSurfaceWidth > 0
        && (
          contentWidth < this.baseSurfaceWidth - 0.5
          || (contentWidth > this.baseSurfaceWidth + 0.5 && !this.lockedNarrowSurfaceWidth)
        )
      if (scrollbarWidthChanged) {
        this.flushLayout()
        return
      }
      const surfaceObserved = !entries?.length || entries.some(entry => entry.target === this.surface)
      if (surfaceObserved) {
        const surfaceHeight = this.measureSurfaceHeight()
        const surfaceWidth = this.measureSurfaceWidth()
        const heightChanged = Math.abs(surfaceHeight - this.lastSurfaceHeight) >= 0.5
        const widthChanged = this.surfaceSizing === 'intrinsic'
          && Math.abs(surfaceWidth - this.lastSurfaceWidth) >= 0.5
        if (heightChanged || widthChanged) {
          this.flushLayout()
        }
      }
    })
    this.resizeObserver.observe(this.viewport)
    this.resizeObserver.observe(this.surface)
  }

  private layout(): void {
    if (this.destroyed) return
    if (!this.canLayout()) {
      this.needsLayoutOnVisible = true
      return
    }
    this.needsLayoutOnVisible = false
    this.layoutGeneration += 1
    const scale = Math.max(0.0001, this.options.getScale())
    const viewportWidth = this.measureContentWidth()
    const contentHeight = this.measureContentHeight()

    let widenedBaseWidth = false
    if (!this.options.resolveSurfaceWidth && this.surfaceSizing === 'viewport' && this.baseSurfaceWidth > 0) {
      if (viewportWidth < this.baseSurfaceWidth - 0.5) {
        this.baseSurfaceWidth = viewportWidth
      } else if (viewportWidth > this.baseSurfaceWidth + 0.5 && !this.lockedNarrowSurfaceWidth) {
        this.baseSurfaceWidth = viewportWidth
        widenedBaseWidth = true
      }
    }

    const baseWidth = this.resolveBaseWidth(viewportWidth)
    if (baseWidth <= 0) return
    this.lastSurfaceWidth = this.measureSurfaceWidth()
    const visualWidth = baseWidth * scale

    this.surface.style.position = 'absolute'
    this.surface.style.top = '0px'
    this.surface.style.left = `${round2(Math.max(0, (viewportWidth - visualWidth) / 2))}px`

    if (this.surfaceSizing === 'intrinsic') {
      this.surface.style.margin = '0'
    } else {
      const flowMinHeight = round2(contentHeight / scale)
      this.surface.style.marginLeft = '0px'
      this.surface.style.width = `${round2(baseWidth)}px`
      this.surface.style.minHeight = `${flowMinHeight}px`
      if (this.flowMinHeightCssVar) {
        this.surface.style.setProperty(this.flowMinHeightCssVar, `${flowMinHeight}px`)
      }
    }

    // 先写入 stage 宽度使横向滚动条落定，再按落定后的内容高度计算 stage 视觉占位高度。
    this.stage.style.width = `${round2(Math.max(viewportWidth, visualWidth))}px`

    const settledContentHeight = this.measureContentHeight()
    const surfaceHeight = this.measureSurfaceHeight()
    this.lastSurfaceHeight = surfaceHeight
    this.stage.style.height = `${round2(Math.max(settledContentHeight, surfaceHeight * scale))}px`
    this.stage.style.minHeight = `${round2(settledContentHeight)}px`

    // 若纵向滚动条刚刚显隐导致可用宽度变化，同帧收敛基准宽度（viewport 模式下消除 100% 横向溢出并防等比自激）。
    const settledViewportWidth = this.measureContentWidth()
    if (Math.abs(settledViewportWidth - viewportWidth) >= 0.5) {
      if (!this.options.resolveSurfaceWidth && this.surfaceSizing === 'viewport') {
        const applyViewportSurfaceWidth = (nextWidth: number): void => {
          this.baseSurfaceWidth = nextWidth
          const nextVisualWidth = nextWidth * scale
          this.surface.style.width = `${round2(nextWidth)}px`
          this.surface.style.left = `${round2(Math.max(0, (nextWidth - nextVisualWidth) / 2))}px`
          this.stage.style.width = `${round2(Math.max(nextWidth, nextVisualWidth))}px`
          const nextContentHeight = this.measureContentHeight()
          const nextSurfaceHeight = this.measureSurfaceHeight()
          this.lastSurfaceHeight = nextSurfaceHeight
          this.stage.style.height = `${round2(Math.max(nextContentHeight, nextSurfaceHeight * scale))}px`
          this.stage.style.minHeight = `${round2(nextContentHeight)}px`
          const finalViewportWidth = this.measureContentWidth()
          if (Math.abs(finalViewportWidth - nextWidth) >= 0.5) {
            this.surface.style.left = `${round2(Math.max(0, (finalViewportWidth - nextVisualWidth) / 2))}px`
            this.stage.style.width = `${round2(Math.max(finalViewportWidth, nextVisualWidth))}px`
          }
        }
        if (settledViewportWidth < viewportWidth - 0.5) {
          if (widenedBaseWidth) this.lockedNarrowSurfaceWidth = true
          applyViewportSurfaceWidth(settledViewportWidth)
        } else if (settledViewportWidth > viewportWidth + 0.5 && !this.lockedNarrowSurfaceWidth) {
          applyViewportSurfaceWidth(settledViewportWidth)
          const remeasuredWidth = this.measureContentWidth()
          if (remeasuredWidth < this.baseSurfaceWidth - 0.5) {
            this.lockedNarrowSurfaceWidth = true
            applyViewportSurfaceWidth(remeasuredWidth)
          }
        } else {
          const lockedVisualWidth = this.baseSurfaceWidth * scale
          this.surface.style.left = `${round2(Math.max(0, (settledViewportWidth - lockedVisualWidth) / 2))}px`
          this.stage.style.width = `${round2(Math.max(settledViewportWidth, lockedVisualWidth))}px`
        }
      } else {
        this.surface.style.left = `${round2(Math.max(0, (settledViewportWidth - visualWidth) / 2))}px`
        this.stage.style.width = `${round2(Math.max(settledViewportWidth, visualWidth))}px`
      }
    }

    this.restoreAnchor()
    this.syncOverflowAnchorLock()
    this.options.onLayout?.()
  }

  private syncOverflowAnchorLock(): void {
    // 仅在缩放非 100% 或正在执行锚点同步补偿期间禁用原生 scroll anchoring，
    // 100% 静态视图下将 overflow-anchor 控制权交还给宿主与分页/虚拟渲染。
    const needsLock = !this.destroyed
      && this.scrollAnchorMode !== 'none'
      && (Math.abs(this.options.getScale() - 1) >= 0.0001 || this.pendingAnchor !== null)
    if (needsLock) {
      if (!this.releaseViewportOverflowAnchor) {
        this.releaseViewportOverflowAnchor = acquireOverflowAnchorNone(this.viewport)
      }
      return
    }
    if (this.releaseViewportOverflowAnchor) {
      this.releaseViewportOverflowAnchor()
      this.releaseViewportOverflowAnchor = null
    }
  }

  private restoreAnchor(): void {
    const anchor = this.pendingAnchor
    this.pendingAnchor = null
    if (!anchor || this.scrollAnchorMode === 'none' || !this.canLayout()) return
    const viewportRect = this.viewport.getBoundingClientRect()
    const surfaceRect = this.surface.getBoundingClientRect()
    if (surfaceRect.width <= 0 || surfaceRect.height <= 0) return

    const innerLeft = viewportRect.left + this.viewport.clientLeft
    const innerTop = viewportRect.top + this.viewport.clientTop
    const scale = Math.max(0.0001, this.options.getGeometryScale())
    const dx = surfaceRect.left + anchor.layoutX * scale - (innerLeft + anchor.viewportX)
    const dy = surfaceRect.top + anchor.layoutY * scale - (innerTop + anchor.viewportY)
    if (Number.isFinite(dx) && Math.abs(dx) >= 0.25) {
      this.viewport.scrollLeft = Math.max(0, Math.round(this.viewport.scrollLeft + dx))
    }
    if (Number.isFinite(dy) && Math.abs(dy) >= 0.25) {
      this.viewport.scrollTop = Math.max(0, Math.round(this.viewport.scrollTop + dy))
    }
  }

  private resolveBaseWidth(viewportWidth: number): number {
    const customWidth = this.options.resolveSurfaceWidth?.()
    if (typeof customWidth === 'number' && Number.isFinite(customWidth) && customWidth > 0) {
      return customWidth
    }
    if (this.surfaceSizing === 'intrinsic') {
      return Math.max(this.surface.offsetWidth, this.surface.scrollWidth)
    }
    return Math.max(1, this.baseSurfaceWidth || viewportWidth)
  }

  private recordViewportMetrics(): void {
    if (!this.canLayout()) return
    this.baseSurfaceWidth = this.measureContentWidth()
    this.lastViewportHeight = this.viewport.clientHeight
    this.lastOuterWidth = this.viewport.offsetWidth
    this.lastOuterHeight = this.viewport.offsetHeight
    this.lockedNarrowSurfaceWidth = false
  }

  private refreshBaseMetricsIfOuterResized(): void {
    if (!this.canLayout()) return
    const outerWidth = this.viewport.offsetWidth
    const outerHeight = this.viewport.offsetHeight
    if (this.baseSurfaceWidth <= 0) {
      this.recordViewportMetrics()
      return
    }
    const outerChanged = outerWidth > 0 && this.lastOuterWidth > 0
      ? Math.abs(outerWidth - this.lastOuterWidth) >= 0.5
        || Math.abs(outerHeight - this.lastOuterHeight) >= 0.5
      : Math.abs(this.measureContentWidth() - this.baseSurfaceWidth) >= 0.5
        || Math.abs(this.viewport.clientHeight - this.lastViewportHeight) >= 0.5
    if (outerChanged) {
      this.recordViewportMetrics()
    }
  }

  private measureSurfaceWidth(): number {
    return Math.max(this.surface.offsetWidth, this.surface.scrollWidth)
  }

  private canLayout(): boolean {
    if (this.options.isActive && !this.options.isActive()) return false
    return this.viewport.isConnected
      && this.stage.isConnected
      && this.surface.isConnected
      && this.viewport.clientWidth > 0
      && this.viewport.clientHeight > 0
  }

  private cancelScheduledLayout(): void {
    if (!this.layoutFrame) return
    this.viewport.ownerDocument.defaultView?.cancelAnimationFrame(this.layoutFrame)
    this.layoutFrame = 0
  }

  private measureContentWidth(): number {
    const style = this.viewport.ownerDocument.defaultView?.getComputedStyle(this.viewport)
    const paddingLeft = Number.parseFloat(style?.paddingLeft ?? '0') || 0
    const paddingRight = Number.parseFloat(style?.paddingRight ?? '0') || 0
    let innerWidth = this.viewport.clientWidth
    const rectWidth = this.viewport.getBoundingClientRect?.().width ?? 0
    if (rectWidth > 0 && this.viewport.offsetWidth > 0 && Math.abs(rectWidth - this.viewport.offsetWidth) < 1) {
      const borderLeft = this.viewport.clientLeft || (Number.parseFloat(style?.borderLeftWidth ?? '0') || 0)
      const borderRight = Number.parseFloat(style?.borderRightWidth ?? '0') || 0
      const borderX = borderLeft + borderRight
      const scrollbarWidth = Math.max(0, Math.round(rectWidth - borderX) - this.viewport.clientWidth)
      innerWidth = Math.floor(rectWidth - borderX - scrollbarWidth)
    }
    return Math.max(1, innerWidth - paddingLeft - paddingRight)
  }

  private measureContentHeight(): number {
    const style = this.viewport.ownerDocument.defaultView?.getComputedStyle(this.viewport)
    const paddingTop = Number.parseFloat(style?.paddingTop ?? '0') || 0
    const paddingBottom = Number.parseFloat(style?.paddingBottom ?? '0') || 0
    let innerHeight = this.viewport.clientHeight
    const rectHeight = this.viewport.getBoundingClientRect?.().height ?? 0
    if (rectHeight > 0 && this.viewport.offsetHeight > 0 && Math.abs(rectHeight - this.viewport.offsetHeight) < 1) {
      const borderTop = this.viewport.clientTop || (Number.parseFloat(style?.borderTopWidth ?? '0') || 0)
      const borderBottom = Number.parseFloat(style?.borderBottomWidth ?? '0') || 0
      const borderY = borderTop + borderBottom
      const scrollbarHeight = Math.max(0, Math.round(rectHeight - borderY) - this.viewport.clientHeight)
      innerHeight = Math.floor(rectHeight - borderY - scrollbarHeight)
    }
    return Math.max(1, innerHeight - paddingTop - paddingBottom)
  }

  private measureSurfaceHeight(): number {
    return Math.max(this.surface.offsetHeight, this.surface.scrollHeight)
  }
}

function round2(value: number): number {
  return Math.round(value * 100) / 100
}

function captureInlineStyle(element: HTMLElement, property: string): InlineStyleSnapshot | null {
  const value = element.style.getPropertyValue(property)
  if (!value) return null
  return {
    value,
    priority: element.style.getPropertyPriority(property),
  }
}

function restoreInlineStyle(
  element: HTMLElement,
  property: string,
  snapshot: InlineStyleSnapshot | null,
): void {
  if (!snapshot) {
    element.style.removeProperty(property)
    return
  }
  element.style.setProperty(property, snapshot.value, snapshot.priority)
}
