function cssZoomDeclarationSupported(): boolean {
  if (typeof CSS === 'undefined' || typeof CSS.supports !== 'function') return true
  return CSS.supports('zoom', '2')
}

/**
 * CSS zoom 下至少有三套坐标语义需要分开探测：
 * 1. BCR 距离是否已经乘过 zoom；
 * 2. absolute 子元素的 style.top/left 渲染时是否乘 zoom；
 * 3. absolute 子元素的 style.width/height 渲染时是否乘 zoom。
 *
 * Chromium 基本是 BCR=visual、position/size 都乘 zoom；WKWebView 的 BCR、
 * absolute position、absolute size 可能各自不同步。若只看 child BCR offset
 * 会把多种组合混在一起，导致 cursor(clientX/Y) 与 BCR 坐标比较时偏移。
 */
let _bcrScalesWithZoomCache: boolean | null = null
function bcrScalesWithZoomInZoomedParent(): boolean {
  if (_bcrScalesWithZoomCache !== null) return _bcrScalesWithZoomCache
  if (typeof document === 'undefined' || !document.body) {
    return true
  }
  if (!cssZoomDeclarationSupported()) {
    _bcrScalesWithZoomCache = false
    return _bcrScalesWithZoomCache
  }
  const parent = document.createElement('div')
  parent.style.cssText = 'position:fixed;left:-99999px;top:-99999px;zoom:2;width:100px;height:100px;visibility:hidden;pointer-events:none;'
  const child = document.createElement('div')
  child.style.cssText = 'margin-left:50px;width:1px;height:1px;'
  parent.appendChild(child)
  document.body.appendChild(parent)
  void parent.offsetWidth
  const ratio = (
    child.getBoundingClientRect().left - parent.getBoundingClientRect().left
  ) / 50
  document.body.removeChild(parent)
  _bcrScalesWithZoomCache = ratio > 1.5
  return _bcrScalesWithZoomCache
}

function hitTestZoomedChild(childStyle: string, x: number, y: number): boolean | null {
  if (typeof document === 'undefined' || !document.body || typeof document.elementFromPoint !== 'function') {
    return null
  }
  if (typeof window !== 'undefined' && (window.innerWidth <= x || window.innerHeight <= y)) {
    return null
  }
  const parent = document.createElement('div')
  parent.style.cssText = 'position:fixed;left:0;top:0;zoom:2;width:200px;height:200px;opacity:0;pointer-events:auto;z-index:2147483647;'
  const child = document.createElement('div')
  child.style.cssText = `${childStyle};background:#000;pointer-events:auto;`
  parent.appendChild(child)
  document.body.appendChild(parent)
  void parent.offsetWidth
  const hit = document.elementFromPoint(x, y)
  document.body.removeChild(parent)
  return hit === child || (!!hit?.parentElement && child.contains(hit))
}

let _styleTopAppliesZoomCache: boolean | null = null
function styleTopAppliesZoomInZoomedParent(): boolean {
  if (_styleTopAppliesZoomCache !== null) return _styleTopAppliesZoomCache
  if (typeof document === 'undefined' || !document.body) {
    return true
  }
  if (!cssZoomDeclarationSupported()) {
    _styleTopAppliesZoomCache = false
    return _styleTopAppliesZoomCache
  }
  const hitZoomedPosition = hitTestZoomedChild(
    'position:absolute;left:50px;top:0;width:10px;height:10px;',
    105,
    5,
  )
  if (hitZoomedPosition !== null) {
    _styleTopAppliesZoomCache = hitZoomedPosition
    return _styleTopAppliesZoomCache
  }
  const parent = document.createElement('div')
  parent.style.cssText = 'position:fixed;left:-99999px;top:-99999px;zoom:2;width:100px;height:100px;visibility:hidden;pointer-events:none;'
  const child = document.createElement('div')
  child.style.cssText = 'position:absolute;top:50px;left:0;width:1px;height:1px;'
  parent.appendChild(child)
  document.body.appendChild(parent)
  void parent.offsetWidth
  const offset = child.getBoundingClientRect().top - parent.getBoundingClientRect().top
  document.body.removeChild(parent)
  const bcrScaleAtZoom2 = bcrScalesWithZoomInZoomedParent() ? 2 : 1
  const visualFactorAtZoom2 = (offset / 50) * (2 / bcrScaleAtZoom2)
  _styleTopAppliesZoomCache = visualFactorAtZoom2 > 1.5
  return _styleTopAppliesZoomCache
}

let _styleSizeAppliesZoomCache: boolean | null = null
function styleSizeAppliesZoomInZoomedParent(): boolean {
  if (_styleSizeAppliesZoomCache !== null) return _styleSizeAppliesZoomCache
  if (typeof document === 'undefined' || !document.body) {
    return true
  }
  if (!cssZoomDeclarationSupported()) {
    _styleSizeAppliesZoomCache = false
    return _styleSizeAppliesZoomCache
  }
  const hitZoomedSize = hitTestZoomedChild(
    'width:50px;height:50px;',
    75,
    25,
  )
  if (hitZoomedSize !== null) {
    _styleSizeAppliesZoomCache = hitZoomedSize
    return _styleSizeAppliesZoomCache
  }
  const parent = document.createElement('div')
  parent.style.cssText = 'position:fixed;left:-99999px;top:-99999px;zoom:2;width:100px;height:100px;visibility:hidden;pointer-events:none;'
  const child = document.createElement('div')
  child.style.cssText = 'width:50px;height:50px;'
  parent.appendChild(child)
  document.body.appendChild(parent)
  void parent.offsetWidth
  const h = child.getBoundingClientRect().height
  document.body.removeChild(parent)
  const bcrScaleAtZoom2 = bcrScalesWithZoomInZoomedParent() ? 2 : 1
  const visualFactorAtZoom2 = (h / 50) * (2 / bcrScaleAtZoom2)
  _styleSizeAppliesZoomCache = visualFactorAtZoom2 > 1.5
  return _styleSizeAppliesZoomCache
}

interface TableCoordinateSpaceContext {
  readonly fullscreenZoom: number;
  readonly documentZoom: number;
  readonly isFullscreen: boolean | undefined;
  /**
   * 宿主文档级缩放所使用的 CSS 机制。
   * 默认 `'zoom'` 保留直接构造与既有单测语义；正常编辑器上下文传入 `'transform'`
   * 以对应 `DocumentViewScaleManager` 的纯视觉 `transform: scale()` 投影。
   */
  readonly documentScaleMode?: 'transform' | 'zoom';
}

/** 浏览器探测与实例换算分离；默认行为在本模块共享惰性缓存。 */
interface TableCoordinateBrowserBehavior {
  cssZoomDeclarationSupported(): boolean;
  bcrScalesWithZoomInZoomedParent(): boolean;
  styleTopAppliesZoomInZoomedParent(): boolean;
  styleSizeAppliesZoomInZoomedParent(): boolean;
}

const sharedBrowserBehavior: TableCoordinateBrowserBehavior = {
  cssZoomDeclarationSupported,
  bcrScalesWithZoomInZoomedParent,
  styleTopAppliesZoomInZoomedParent,
  styleSizeAppliesZoomInZoomedParent,
};

/** @internal 分别处理 BCR、visual、layout 和 style 的位置/尺寸语义。 */
export class TableCoordinateSpace {
  constructor(
    private readonly context: TableCoordinateSpaceContext,
    private readonly behavior: TableCoordinateBrowserBehavior = sharedBrowserBehavior,
  ) { }

  /**
     * BCR-derived 距离换算到 inline style 时的除数。Chromium 通常是 zoom，
     * WKWebView 在部分版本里 BCR 不乘 zoom，但 absolute style 会乘 zoom，此时除数是 1。
     * 文档采用纯视觉 transform 缩放时，所有浏览器的 BCR 均按 scale 放大、本地 style 为布局像素。
     */
  zoomFactorForBcr(): number {
    const transformScale = this.activeTransformDocumentScale()
    if (transformScale !== null) return this.safeScaleDivisor(transformScale)
    const zoom = this.actualCssZoom()
    if (!this.behavior.cssZoomDeclarationSupported() || zoom === 0) return 1
    return this.zoomFactorForBcrMeasure() * this.zoomFactorForVisualPosition() / zoom
  }

  /**
     * BCR-derived 尺寸换算到 style.height / style.width 时的除数。
     * position 和 size 在 WebKit 上可能不对称，所以不能复用 position factor。
     */
  zoomFactorForBcrSize(): number {
    const transformScale = this.activeTransformDocumentScale()
    if (transformScale !== null) return this.safeScaleDivisor(transformScale)
    const zoom = this.actualCssZoom()
    if (!this.behavior.cssZoomDeclarationSupported() || zoom === 0) return 1
    return this.zoomFactorForBcrMeasure() * this.zoomFactorForVisualSize() / zoom
  }

  actualCssZoom(): number {
    const transformScale = this.activeTransformDocumentScale()
    if (transformScale !== null) return transformScale
    if (!this.behavior.cssZoomDeclarationSupported()) return 1
    const fullscreenZoom = this.context.fullscreenZoom
    const documentZoom = this.context.documentZoom
    // FullscreenController cancels the host document zoom on the fixed table host,
    // so only the table-local zoom remains in the visual coordinate system.
    return this.context.isFullscreen
      ? fullscreenZoom
      : documentZoom
  }

  zoomFactorForBcrMeasure(): number {
    const transformScale = this.activeTransformDocumentScale()
    if (transformScale !== null) return this.safeScaleDivisor(transformScale)
    return this.behavior.bcrScalesWithZoomInZoomedParent() ? this.actualCssZoom() : 1
  }

  zoomFactorForVisualPosition(): number {
    const transformScale = this.activeTransformDocumentScale()
    if (transformScale !== null) return this.safeScaleDivisor(transformScale)
    return this.behavior.styleTopAppliesZoomInZoomedParent() ? this.actualCssZoom() : 1
  }

  zoomFactorForVisualSize(): number {
    const transformScale = this.activeTransformDocumentScale()
    if (transformScale !== null) return this.safeScaleDivisor(transformScale)
    return this.behavior.styleSizeAppliesZoomInZoomedParent() ? this.actualCssZoom() : 1
  }

  stylePositionFromBcrDistance(distance: number): number {
    return distance / this.zoomFactorForBcr()
  }

  stylePositionFromVisualDistance(distance: number): number {
    return distance / this.zoomFactorForVisualPosition()
  }

  styleSizeFromBcrDistance(distance: number): number {
    return distance / this.zoomFactorForBcrSize()
  }

  styleSizeFromVisualDistance(distance: number): number {
    return distance / this.zoomFactorForVisualSize()
  }

  visualDistanceFromBcr(distance: number): number {
    if (this.activeTransformDocumentScale() !== null) return distance
    return distance * this.actualCssZoom() / this.zoomFactorForBcrMeasure()
  }

  layoutDistanceFromBcr(distance: number): number {
    return distance / this.zoomFactorForBcrMeasure()
  }

  private activeTransformDocumentScale(): number | null {
    if (this.context.documentScaleMode !== 'transform' || this.context.isFullscreen) {
      return null
    }
    return this.context.documentZoom
  }

  private safeScaleDivisor(scale: number): number {
    return Number.isFinite(scale) && scale > 0 ? scale : 1
  }
}
