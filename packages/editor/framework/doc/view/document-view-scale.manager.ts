import {BehaviorSubject} from 'rxjs'
import {
  DocumentViewScaleStageController,
  type DocumentViewScaleScrollAnchorMode,
  type DocumentViewScaleSurfaceSizing,
} from './document-view-scale.stage'

export type {DocumentViewScaleScrollAnchorMode, DocumentViewScaleSurfaceSizing}

export type DocumentViewScaleChangeSource = 'api' | 'wheel'

export interface DocumentViewScalePoint {
  readonly clientX: number
  readonly clientY: number
}

export interface DocumentViewScaleBeforeChange {
  readonly previousScale: number
  readonly scale: number
  readonly source: DocumentViewScaleChangeSource
  readonly pointer?: DocumentViewScalePoint
}

export interface DocumentViewScaleChange {
  readonly scale: number
  readonly source: DocumentViewScaleChangeSource
}

export interface DocumentViewScaleAttachOptions {
  /** 在缩放面（或 viewport / wheelTarget）内拦截 Ctrl/Cmd + wheel。默认 false，由宿主显式启用。 */
  wheel?: boolean
  /**
   * 可选滚轮监听目标。缺省优先为 viewport（如已传入），否则为 surface；
   * 监听外层视口可避免文档缩小后鼠标落在纸张外灰区时穿透为浏览器整页缩放。
   */
  wheelTarget?: HTMLElement | null
  /**
   * 可选外层滚动视口。与 `stage` 一并传入时，由框架自动接管外层占位、水平居中、
   * `ResizeObserver`（自动过滤滚动条显隐自激）与缩放前后滚动锚点锁定。
   */
  viewport?: HTMLElement | null
  /** 可选外层占位层（位于 viewport 内、包裹 surface）。需与 `viewport` 一并传入。 */
  stage?: HTMLElement | null
  /** 缩放前后是否自动锁定阅读位置（滚轮锁鼠标点；API 默认 `'top'` 锁水平居中+视口顶缘，也可传 `'center'` 或 `false`）。 */
  preserveScrollAnchor?: DocumentViewScaleScrollAnchorMode
  /** `surface` 宽高的管理策略：`'viewport'`（默认，常规编辑器）或 `'intrinsic'`（保留自身宽度的只读预览）。 */
  surfaceSizing?: DocumentViewScaleSurfaceSizing
  /** 可选自定义 `surface` 基准宽计算（如分页链接预览按 `.bc-page-sheet` 宽度计算）。 */
  resolveSurfaceWidth?: () => number | null | undefined
  /** 可选将未缩放视口内容高度（`contentHeight / scale`）同步写入指定 CSS 自定义属性（如 `--document-flow-min-height`）。 */
  flowMinHeightCssVar?: string | null
  /** 可选前置守卫：返回 false 时跳过布局重算与滚轮拦截（例如路由缓存 detach 期间）。 */
  isActive?: () => boolean
  /** 可选回调：仅在视口真实外框尺寸变化时触发（已过滤滚动条显隐），适合自适应宽度/整页重算。 */
  onViewportResize?: () => void
  /** 可选回调：每次外层占位布局与锚点恢复完成后触发。 */
  onLayout?: () => void
  /**
   * 在写入新 transform 与刷新 geometryScale 之前同步触发，
   * 供需要自定义锚点策略的宿主在旧坐标系下读取几何。
   */
  onBeforeChange?: (change: DocumentViewScaleBeforeChange) => void
}

const DEFAULT_MIN_SCALE = 0.5
const DEFAULT_MAX_SCALE = 2
const DEFAULT_SCALE_STEP = 0.05
/** 触控板连续捏合的微小 deltaY 累加阈值（px），防止单次双指手势瞬时跳多档。 */
const FINE_WHEEL_DELTA_THRESHOLD = 10
const FINE_WHEEL_IDLE_RESET_MS = 160

interface InlineStyleSnapshot {
  readonly value: string
  readonly priority: string
}

/**
 * 文档视图缩放的唯一所有者。
 *
 * 缩放只通过纯视觉 `transform: scale(...)` 投影宿主提供的视图面，不写 Yjs，
 * 也不触发排版/分页重排；虚拟渲染和对象交互通过本服务完成 layout px / visual px 换算。
 * 宿主在 `attach` 时一并传入 `viewport` 与 `stage` 即可由框架统一接管滚动占位与锚点锁定。
 */
export class DocumentViewScaleManager {
  readonly min = DEFAULT_MIN_SCALE
  readonly max = DEFAULT_MAX_SCALE
  readonly step = DEFAULT_SCALE_STEP

  readonly scale$ = new BehaviorSubject<number>(1)
  readonly change$ = new BehaviorSubject<DocumentViewScaleChange>({
    scale: 1,
    source: 'api',
  })

  private surface: HTMLElement | null = null
  private wheelListenerTarget: HTMLElement | null = null
  private beforeChangeCallback: ((change: DocumentViewScaleBeforeChange) => void) | null = null
  private isActiveCallback: (() => boolean) | null = null
  private stageController: DocumentViewScaleStageController | null = null
  private originalTransform: InlineStyleSnapshot | null = null
  private originalTransformOrigin: InlineStyleSnapshot | null = null
  private originalScaleAttribute: string | null = null
  private wheelEnabled = false
  private wheelAccumulatedDelta = 0
  private lastWheelAt = 0
  private destroyed = false
  private currentScale = 1
  private measuredGeometryScale = 1

  get value(): number {
    return this.currentScale
  }

  /** 当前浏览器 BCR 相对布局尺寸的实测比例，供几何热路径无布局读取地复用。 */
  get geometryScale(): number {
    return this.measuredGeometryScale
  }

  attach(
    surface: HTMLElement,
    options: DocumentViewScaleAttachOptions = {},
  ): () => void {
    if (this.destroyed) return () => undefined
    this.detach()
    this.surface = surface
    this.beforeChangeCallback = options.onBeforeChange ?? null
    this.isActiveCallback = options.isActive ?? null
    this.originalTransform = captureInlineStyle(surface, 'transform')
    this.originalTransformOrigin = captureInlineStyle(surface, 'transform-origin')
    this.originalScaleAttribute = surface.getAttribute('data-bc-view-scale')

    const wheelTarget = options.wheelTarget ?? options.viewport ?? surface
    this.setWheelEnabled(options.wheel === true, wheelTarget)
    this.applyScale(this.value)

    if (options.viewport && options.stage) {
      this.stageController = new DocumentViewScaleStageController({
        viewport: options.viewport,
        stage: options.stage,
        surface,
        getScale: () => this.value,
        getGeometryScale: () => this.geometryScale,
        preserveScrollAnchor: options.preserveScrollAnchor,
        surfaceSizing: options.surfaceSizing,
        resolveSurfaceWidth: options.resolveSurfaceWidth,
        flowMinHeightCssVar: options.flowMinHeightCssVar,
        isActive: options.isActive,
        onViewportResize: options.onViewportResize,
        onLayout: options.onLayout,
      })
    }
    return () => this.detach(surface)
  }

  /**
   * 主动刷新外层 stage/surface 视觉占位布局（需在 attach 时传入 viewport + stage）。
   * - `immediate = true`：同步执行（适合路由恢复或需立即落定滚动宽度的场景）
   * - `immediate = false`（默认）：合并到下一帧执行
   */
  syncLayout(immediate = false): void {
    if (!this.stageController) return
    if (immediate) this.stageController.flushLayout()
    else this.stageController.scheduleLayout()
  }

  detach(expectedSurface?: HTMLElement): void {
    const surface = this.surface
    if (!surface || (expectedSurface && surface !== expectedSurface)) return
    this.setWheelEnabled(false)
    this.stageController?.destroy()
    this.stageController = null
    restoreInlineStyle(surface, 'transform', this.originalTransform)
    restoreInlineStyle(surface, 'transform-origin', this.originalTransformOrigin)
    if (this.originalScaleAttribute === null) {
      surface.removeAttribute('data-bc-view-scale')
    } else {
      surface.setAttribute('data-bc-view-scale', this.originalScaleAttribute)
    }
    this.surface = null
    this.beforeChangeCallback = null
    this.isActiveCallback = null
    this.originalTransform = null
    this.originalTransformOrigin = null
    this.originalScaleAttribute = null
    this.measuredGeometryScale = 1
  }

  setScale(
    value: number,
    source: DocumentViewScaleChangeSource = 'api',
    pointer?: DocumentViewScalePoint,
  ): number {
    const scale = clampScale(value, this.min, this.max)
    const previousScale = this.value
    if (Math.abs(scale - previousScale) < 0.0001) return previousScale
    const normalizedPointer = normalizePointer(pointer)
    this.beforeChangeCallback?.({
      previousScale,
      scale,
      source,
      ...(normalizedPointer ? {pointer: normalizedPointer} : {}),
    })
    this.stageController?.captureAnchor(normalizedPointer)
    this.currentScale = scale
    this.applyScale(scale)
    this.stageController?.flushLayout()
    this.scale$.next(scale)
    this.change$.next({scale, source})
    return scale
  }

  zoomIn(
    source: DocumentViewScaleChangeSource = 'api',
    pointer?: DocumentViewScalePoint,
  ): number {
    return this.setScale(
      stepAlignedScale(this.value, 1, this.step, this.min, this.max),
      source,
      pointer,
    )
  }

  zoomOut(
    source: DocumentViewScaleChangeSource = 'api',
    pointer?: DocumentViewScalePoint,
  ): number {
    return this.setScale(
      stepAlignedScale(this.value, -1, this.step, this.min, this.max),
      source,
      pointer,
    )
  }

  reset(
    source: DocumentViewScaleChangeSource = 'api',
    pointer?: DocumentViewScalePoint,
  ): number {
    return this.setScale(1, source, pointer)
  }

  layoutToVisual(value: number): number {
    return value * this.geometryScale
  }

  visualToLayout(value: number): number {
    return value / Math.max(0.0001, this.geometryScale)
  }

  destroy(): void {
    if (this.destroyed) return
    this.destroyed = true
    this.detach()
    this.scale$.complete()
    this.change$.complete()
  }

  private applyScale(scale: number): void {
    const surface = this.surface
    if (!surface) {
      this.measuredGeometryScale = scale
      return
    }
    const formatted = formatScale(scale)
    if (Math.abs(scale - 1) < 0.0001) {
      restoreInlineStyle(surface, 'transform', this.originalTransform)
      restoreInlineStyle(surface, 'transform-origin', this.originalTransformOrigin)
    } else {
      const baseTransform = this.originalTransform?.value
      const nextTransform = baseTransform && baseTransform !== 'none'
        ? `${baseTransform} scale(${formatted})`
        : `scale(${formatted})`
      surface.style.setProperty('transform-origin', 'left top')
      surface.style.setProperty('transform', nextTransform)
    }
    surface.setAttribute('data-bc-view-scale', formatted)
    this.measureGeometryScale(surface, scale)
  }

  private measureGeometryScale(surface: HTMLElement, scale: number): void {
    const rect = surface.getBoundingClientRect()
    const widthScale = surface.offsetWidth > 0 ? rect.width / surface.offsetWidth : 0
    const heightScale = surface.offsetHeight > 0 ? rect.height / surface.offsetHeight : 0
    const measured = widthScale > 0 ? widthScale : heightScale
    this.measuredGeometryScale = Number.isFinite(measured) && measured > 0
      ? measured
      : scale
  }

  private setWheelEnabled(enabled: boolean, target: HTMLElement | null = this.surface): void {
    const nextTarget = enabled ? target : null
    if (this.wheelEnabled === enabled && this.wheelListenerTarget === nextTarget) return
    if (this.wheelListenerTarget) {
      this.wheelListenerTarget.removeEventListener('wheel', this.onWheel, true)
      this.wheelListenerTarget = null
    }
    this.wheelEnabled = false
    this.wheelAccumulatedDelta = 0
    this.lastWheelAt = 0
    if (nextTarget) {
      nextTarget.addEventListener('wheel', this.onWheel, {capture: true, passive: false})
      this.wheelListenerTarget = nextTarget
      this.wheelEnabled = true
    }
  }

  private readonly onWheel = (event: WheelEvent): void => {
    if ((!event.ctrlKey && !event.metaKey) || event.deltaY === 0) return
    if (this.isActiveCallback && !this.isActiveCallback()) return
    event.preventDefault()
    event.stopPropagation()

    let direction: -1 | 1 | null = null
    if (event.deltaMode !== 0 || Math.abs(event.deltaY) >= FINE_WHEEL_DELTA_THRESHOLD) {
      this.wheelAccumulatedDelta = 0
      direction = event.deltaY < 0 ? 1 : -1
    } else {
      const now = Date.now()
      if (
        now - this.lastWheelAt > FINE_WHEEL_IDLE_RESET_MS
        || (this.wheelAccumulatedDelta !== 0
          && Math.sign(this.wheelAccumulatedDelta) !== Math.sign(event.deltaY))
      ) {
        this.wheelAccumulatedDelta = 0
      }
      this.lastWheelAt = now
      this.wheelAccumulatedDelta += event.deltaY
      if (Math.abs(this.wheelAccumulatedDelta) >= FINE_WHEEL_DELTA_THRESHOLD) {
        direction = this.wheelAccumulatedDelta < 0 ? 1 : -1
        this.wheelAccumulatedDelta = 0
      }
    }
    if (direction === null) return

    const pointer = {clientX: event.clientX, clientY: event.clientY}
    if (direction > 0) this.zoomIn('wheel', pointer)
    else this.zoomOut('wheel', pointer)
  }
}

function stepAlignedScale(
  current: number,
  direction: -1 | 1,
  step: number,
  min: number,
  max: number,
): number {
  const currentPercent = Math.round(clampScale(current, min, max) * 100)
  const stepPercent = Math.max(1, Math.round(step * 100))
  const nextPercent = direction > 0
    ? (Math.floor(currentPercent / stepPercent) + 1) * stepPercent
    : (Math.ceil(currentPercent / stepPercent) - 1) * stepPercent
  return clampScale(nextPercent / 100, min, max)
}

function normalizePointer(
  pointer?: DocumentViewScalePoint,
): DocumentViewScalePoint | undefined {
  if (
    !pointer
    || !Number.isFinite(pointer.clientX)
    || !Number.isFinite(pointer.clientY)
  ) {
    return undefined
  }
  return {clientX: pointer.clientX, clientY: pointer.clientY}
}

function clampScale(value: number, min: number, max: number): number {
  const finite = Number.isFinite(value) ? value : 1
  return Math.round(Math.min(max, Math.max(min, finite)) * 100) / 100
}

function formatScale(value: number): string {
  return String(Math.round(value * 100) / 100)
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
