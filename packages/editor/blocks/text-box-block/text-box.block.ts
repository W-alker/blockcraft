import {ObjectCornerControlsComponent} from '../../components/object-corner-controls.component'
import {storeBlockPosition} from '../../framework/modules/object/block-placement/state'
import {calculateFormattedObjectResize} from '../shape-block/shape-resize'
import {MIN_FORMATTED_OBJECT_SIZE, MAX_FORMATTED_OBJECT_SIZE} from '../../framework/block-std/block/object-format/geometry-limits'
import {TextContentAutoFit} from '../../framework/modules/object/text-content-auto-fit'
import {
  ChangeDetectionStrategy,
  Component,
  ElementRef,
  inject,
  NgZone,
  ViewChild,
} from '@angular/core'
import {
  BaseBlockComponent,
  blockSurfaceImageFitToObjectFit,
  colorWithOpacity,
  normalizeBlockObjectFormat,
  objectEffectsFilter,
  objectLineDasharray,
  objectPaintBackgroundPosition,
  objectPaintBackgroundSize,
  objectTextTransformCss,
  resolveBlockSurface,
  storeObjectTextFrame,
  storeObjectTextStyle,
} from '../../framework'
import {
  shapeGradientToSvgVector,
  ShapeResizerComponent,
  preserveResizeAspectRatio,
  type ShapeResizeCommit,
  type ShapeRotateCommit,
} from '../shape-block'
import {
  resolveAdjustedShapeTextInsets,
  resolveShapeAdjustmentProjection,
} from '../shape-block/shape-adjustments'
import {getShapeDefinition} from '../shape-block/shape-definitions'
import {
  getTextBoxArtwork,
  resolveTextBoxArtworkSrc,
} from './presets/artwork'
import {
  resolveWordArtPresentation,
  type WordArtPresentation,
} from '../word-art-block/word-art.types'
import type {TextBoxBlockModel} from './index'
import {
  normalizeTextBoxProps,
  TEXT_BOX_OBJECT_FORMAT_CAPABILITY,
  type NormalizedTextBoxBlockProps,
  type TextBoxBlockProps,
} from './text-box.types'
import {storeTextBoxRotation} from './text-box.rotation'

const rotationTransform = (rotation: number): string =>
  rotation === 0 ? '' : `rotate(${rotation}deg)`

@Component({
  selector: 'div.text-box-block',
  standalone: true,
  imports: [ObjectCornerControlsComponent, ShapeResizerComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div
      #textBoxSurface
      class="text-box-block__surface"
      data-bc-print-visual-surface
      data-bc-object-surface
      contenteditable="false"
      [attr.data-bc-resize-preview-anchor]="
        isAbsolute ? null : 'layout'
      "
      [style.width.px]="textBoxProps.width"
      [style.height.px]="textBoxProps.height"
      [style.filter]="shapeEffectsFilter"
      [style.transform]="surfaceTransform">
      <svg
        class="text-box-block__geometry text-box-block__geometry--fill"
        viewBox="0 0 1000 1000"
        preserveAspectRatio="none"
        aria-hidden="true">
        <defs>
          <clipPath
            [attr.id]="clipPathId"
            clipPathUnits="objectBoundingBox">
            <path [attr.d]="shapePath" transform="scale(.001)"></path>
          </clipPath>
          @if (textBoxFormat.shapeFill?.type === 'linear-gradient') {
            <linearGradient [attr.id]="gradientId"
              [attr.x1]="gradientVector.x1" [attr.y1]="gradientVector.y1"
              [attr.x2]="gradientVector.x2" [attr.y2]="gradientVector.y2">
              @for (stop of frameGradientStops; track $index) {
                <stop [attr.offset]="stop.offset"
                  [attr.stop-color]="stop.color"
                  [attr.stop-opacity]="stop.opacity"></stop>
              }
            </linearGradient>
          }
        </defs>
        <path
          [attr.d]="shapePath"
          [attr.fill]="frameFill"
          [attr.fill-opacity]="frameFillOpacity"
          [attr.fill-rule]="shapeDefinition.fillRule ?? null">
        </path>
      </svg>

      @if (backgroundImage; as image) {
        <img
          class="text-box-block__background-image"
          [src]="image.src"
          [style.clip-path]="clipPathUrl"
          [style.-webkit-clip-path]="clipPathUrl"
          [style.object-fit]="objectFit(image.fit)"
          [style.object-position]="image.positionX + '% ' + image.positionY + '%'"
          [style.opacity]="image.opacity"
          alt=""
          aria-hidden="true"
          loading="eager"
          decoding="async"
          [draggable]="false">
      }

      @if (artworkImage; as artwork) {
        <img
          class="text-box-block__background-image text-box-block__background-image--artwork"
          [src]="artwork"
          [style.clip-path]="clipPathUrl"
          [style.-webkit-clip-path]="clipPathUrl"
          alt=""
          aria-hidden="true"
          loading="eager"
          decoding="async"
          [draggable]="false">
      }

      @if (!isReadonly) {
        <bc-object-corner-controls [block]="this" label="文本框" [movable]="true" />
      }

      <div data-bc-text-box-viewport
        [attr.data-bc-text-box-rotated]="textBoxFormat.textFrame?.direction === 'rotate-90' || textBoxFormat.textFrame?.direction === 'rotate-270' ? '' : null">
        <div
          #textContent
          class="text-box-block__content children-render-container"
          [class.text-box-block__content--word-art]="usesUniformTextPaint"
          style="font-family: var(--bc-text-box-word-art-font-family)"
          [style.font-size.px]="textBoxFormat.textStyle?.fontSize"
          [style.font-weight]="textBoxFormat.textStyle?.fontWeight"
          [style.font-style]="textBoxFormat.textStyle?.fontStyle"
          [style.letter-spacing.em]="textBoxFormat.textStyle?.letterSpacingEm"
          [style.line-height]="textBoxFormat.textStyle?.lineHeight"
          [style.color]="textPaintColor"
          [style.text-align]="textBoxFormat.textFrame?.horizontalAlign"
          [style.justify-content]="textVerticalJustify === 'flex-start' ? 'flex-start' : 'safe ' + textVerticalJustify"
          [attr.data-bc-text-box-aligned]="textBoxFormat.textFrame?.verticalAlign === 'top' ? null : ''"
          [style.white-space]="textBoxFormat.textFrame?.wrap ? null : 'nowrap'"
          [style.transform]="textFrameTransform"
          [style.background-size]="textPaintBackgroundSize"
          [style.background-position]="textPaintBackgroundPosition"
          [style.opacity]="textPictureOpacity"
          [attr.contenteditable]="isReadonly ? 'false' : 'true'">
        </div>
      </div>

      <svg
        class="text-box-block__geometry text-box-block__geometry--outline"
        viewBox="0 0 1000 1000"
        preserveAspectRatio="none"
        aria-hidden="true">
        <path
          class="text-box-block__frame-hit-target"
          data-bc-selection-interaction-frame
          [attr.d]="shapePath"
          fill="none"
          stroke="transparent"
          stroke-width="12"
          vector-effect="non-scaling-stroke">
        </path>
        <path
          [attr.d]="shapePath"
          fill="none"
          [attr.stroke]="frameStroke"
          [attr.stroke-opacity]="textBoxFormat.shapeOutline?.opacity"
          [attr.stroke-width]="textBoxFormat.shapeOutline?.width"
          [attr.stroke-dasharray]="strokeDasharray"
          [attr.stroke-linecap]="textBoxFormat.shapeOutline?.cap"
          [attr.stroke-linejoin]="textBoxFormat.shapeOutline?.join"
          vector-effect="non-scaling-stroke">
        </path>
        @if (shapeDetailPath; as detailPath) {
          <path
            [attr.d]="detailPath"
            fill="none"
            [attr.stroke]="frameStroke"
            [attr.stroke-opacity]="textBoxFormat.shapeOutline?.opacity"
            [attr.stroke-width]="textBoxFormat.shapeOutline?.width"
            [attr.stroke-dasharray]="strokeDasharray"
            vector-effect="non-scaling-stroke">
          </path>
        }
      </svg>

      @if (!isReadonly) {
        <shape-resizer
          [frameOffset]="-1"
          data-bc-print-exclude="true"
          data-bc-selection-interaction-ignore
          [target]="textBoxSurface"
          [maxWidthContainer]="placementContainer"
          [maxWidthResolver]="objectMaxWidthResolver"
          [resizeCalculator]="resizeCalculator"
          [rotation]="textBoxProps.rotation"
          [borderDraggable]="true"
          rotationLabel="旋转文本框"
          (resizeStart)="autoFit?.setPaused(true)"
          (resizeEnd)="autoFit?.setPaused(false)"
          (resizeCommit)="commitResize($event)"
          (rotateCommit)="commitRotation($event)">
        </shape-resizer>
      }
    </div>
  `,
  host: {
    'data-bc-text-box': 'true',
    '[attr.data-bc-text-box-wm]': 'textBoxProps.wm',
    '[style.--bc-text-box-writing-mode]': 'writingMode',
    '[style.--bc-text-box-background-color]': 'textBoxProps.backColor',
    '[style.--bc-text-box-border-color]': 'textBoxProps.borderColor',
    '[style.--bc-text-box-padding-top]': 'blockSurface.padding.top + "px"',
    '[style.--bc-text-box-padding-right]': 'blockSurface.padding.right + "px"',
    '[style.--bc-text-box-padding-bottom]': 'blockSurface.padding.bottom + "px"',
    '[style.--bc-text-box-padding-left]': 'blockSurface.padding.left + "px"',
    '[style.--bc-text-box-shape-inset-top]': 'shapeInsetTop',
    '[style.--bc-text-box-shape-inset-right]': 'shapeInsetRight',
    '[style.--bc-text-box-shape-inset-bottom]': 'shapeInsetBottom',
    '[style.--bc-text-box-shape-inset-left]': 'shapeInsetLeft',
    '[style.--bc-text-box-word-art-font-family]': 'wordArtPresentation?.fontFamily ?? null',
    '[style.--bc-text-box-word-art-font-size]': 'wordArtFontSize',
    '[style.--bc-text-box-word-art-font-weight]': 'wordArtPresentation?.props?.fontWeight ?? null',
    '[style.--bc-text-box-word-art-font-style]': 'wordArtPresentation?.props?.fontStyle ?? null',
    '[style.--bc-text-box-word-art-letter-spacing]': 'wordArtLetterSpacing',
    '[style.--bc-text-box-word-art-line-height]': 'wordArtPresentation?.props?.lineHeight ?? null',
    '[style.--bc-text-box-word-art-align]': 'wordArtPresentation?.props?.horizontalAlign ?? null',
    '[style.--bc-text-box-word-art-vertical]': 'wordArtVerticalAlign',
    '[style.--bc-text-box-word-art-color]': 'textPaintColor',
    '[style.--bc-text-box-word-art-background]': 'textPaintBackground',
    '[style.--bc-text-box-word-art-stroke]': 'wordArtPresentation?.textStroke ?? null',
    '[style.--bc-text-box-word-art-shadow]': 'wordArtPresentation?.textShadow ?? null',
    '[style.--bc-text-box-word-art-transform]': 'wordArtTransform',
  },
})
export class TextBoxBlockComponent extends BaseBlockComponent<TextBoxBlockModel> {
  protected readonly resizeCalculator = calculateFormattedObjectResize
  private readonly _ngZone = inject(NgZone)

  @ViewChild('textBoxSurface', {read: ElementRef})
  private readonly _surface?: ElementRef<HTMLElement>
  @ViewChild('textContent', {read: ElementRef})
  private readonly _textContent?: ElementRef<HTMLElement>
  protected autoFit?: TextContentAutoFit

  override ngAfterViewInit(): void {
    super.ngAfterViewInit()
    const content = this._textContent?.nativeElement
    const surface = this._surface?.nativeElement
    if (!content || !surface) return
    this._ngZone.runOutsideAngular(() => {
      this.autoFit = new TextContentAutoFit(this, surface, content, () => {
        const props = this.textBoxProps
        const frame = this.textBoxFormat.textFrame!
        if (frame.autoFit !== 'resize-shape' ||
          !['horizontal', 'vertical-rl'].includes(frame.direction)) return null
        const vertical = frame.direction === 'vertical-rl'
        const axis = vertical ? 'width' : 'height'
        return {
          axis, size: props[axis], min: MIN_FORMATTED_OBJECT_SIZE, max: MAX_FORMATTED_OBJECT_SIZE,
          inset: (parseFloat(this._shapeInset(vertical ? 'left' : 'top')) +
            parseFloat(this._shapeInset(vertical ? 'right' : 'bottom'))) / 100,
          padding: vertical ? frame.margins[1] + frame.margins[3]
            : frame.margins[0] + frame.margins[2],
        }
      })
    })
  }

  get textBoxProps(): NormalizedTextBoxBlockProps {
    return normalizeTextBoxProps(this.props)
  }

  get textBoxFormat() {
    return normalizeBlockObjectFormat(this.props, TEXT_BOX_OBJECT_FORMAT_CAPABILITY)
  }

  get blockSurface() {
    return resolveBlockSurface(this.textBoxProps as never)
  }

  get shapeDefinition() {
    return getShapeDefinition(this.textBoxProps.shapeType)
  }

  get shapeAdjustmentProjection() {
    return resolveShapeAdjustmentProjection(
      this.textBoxProps.shapeType,
      this.textBoxProps.adjustments,
    )
  }

  get shapePath(): string {
    return this.shapeAdjustmentProjection?.path ?? this.shapeDefinition.path
  }

  get shapeDetailPath(): string | null {
    return this.shapeAdjustmentProjection
      ? null
      : this.shapeDefinition.detailPath ?? null
  }

  get clipPathId(): string {
    return `bc-text-box-clip-${this.id.replace(/[^a-zA-Z0-9_-]/g, '-')}`
  }

  get clipPathUrl(): string {
    return `url(#${this.clipPathId})`
  }

  get strokeDasharray(): string | null {
    return objectLineDasharray(this.textBoxFormat.shapeOutline!)
  }

  get gradientId(): string { return `bc-text-box-gradient-${this.id}` }
  get frameGradientStops() {
    const fill = this.textBoxFormat.shapeFill!
    return fill.type === 'linear-gradient' ? fill.stops : []
  }
  get gradientVector() {
    const fill = this.textBoxFormat.shapeFill!
    return shapeGradientToSvgVector(
      fill.type === 'linear-gradient' ? fill.angle : 0,
    )
  }
  get frameFillOpacity(): number {
    const fill = this.textBoxFormat.shapeFill!
    return fill.type === 'none' ? 0 : fill.opacity
  }
  get frameFill(): string {
    const fill = this.textBoxFormat.shapeFill!
    if (fill.type === 'none' || fill.type === 'picture') return 'none'
    return fill.type === 'linear-gradient' ? `url(#${this.gradientId})` : fill.color
  }
  get frameStroke(): string {
    const line = this.textBoxFormat.shapeOutline!
    return line.type === 'none' ? 'none' : line.color
  }
  get shapeEffectsFilter(): string | null {
    return objectEffectsFilter(this.textBoxFormat.shapeEffects!) || null
  }

  /**
   * Projects the frame's text flow direction. Horizontal frames emit nothing so
   * the theme's `horizontal-tb` fallback keeps existing documents byte-identical.
   */
  get writingMode(): string | null {
    return this.textBoxFormat.textFrame!.direction === 'vertical-rl'
      ? 'vertical-rl'
      : null
  }

  get textFrameTransform(): string | null {
    const frame = this.textBoxFormat.textFrame!
    const transforms: string[] = []
    if (frame.direction === 'rotate-90') transforms.push('rotate(90deg)')
    if (frame.direction === 'rotate-270') transforms.push('rotate(270deg)')
    if (!frame.rotateWithShape && this.textBoxProps.rotation) {
      transforms.push(`rotate(${-this.textBoxProps.rotation}deg)`)
    }
    const textTransform = objectTextTransformCss(
      this.textBoxFormat.textStyle!.transform,
    )
    if (textTransform) transforms.push(textTransform)
    return transforms.join(' ') || null
  }

  get textVerticalJustify(): 'flex-start' | 'center' | 'flex-end' {
    const value = this.textBoxFormat.textFrame!.verticalAlign
    return value === 'top' ? 'flex-start' : value === 'bottom' ? 'flex-end' : 'center'
  }

  get usesUniformTextPaint(): boolean {
    const style = this.textBoxFormat.textStyle!
    // A shadow decorates each glyph without taking ownership of its fill.
    return style.fill.type !== 'solid' || style.outline.type !== 'none' ||
      style.effects.glow.enabled ||
      style.transform !== 'none'
  }

  get textPaintColor(): string | null {
    const fill = this.textBoxFormat.textStyle!.fill
    return fill.type === 'linear-gradient' || fill.type === 'picture'
      ? 'transparent'
      : fill.type === 'none'
        ? 'transparent'
        : colorWithOpacity(fill.color, fill.opacity)
  }

  get textPaintBackground(): string | null {
    const fill = this.textBoxFormat.textStyle!.fill
    if (fill.type === 'picture' && fill.src) {
      return `url("${fill.src.replace(/["\\]/g, '\\$&')}")`
    }
    return this.wordArtPresentation?.backgroundImage ?? null
  }

  get textPictureOpacity(): number | null {
    const fill = this.textBoxFormat.textStyle!.fill
    return fill.type === 'picture' ? fill.opacity : null
  }

  get textPaintBackgroundSize(): string {
    const fill = this.textBoxFormat.textStyle!.fill
    return fill.type === 'picture' ? objectPaintBackgroundSize(fill) : 'auto'
  }

  get textPaintBackgroundPosition(): string {
    const fill = this.textBoxFormat.textStyle!.fill
    return fill.type === 'picture'
      ? objectPaintBackgroundPosition(fill)
      : '0% 0%'
  }

  get wordArtPresentation(): WordArtPresentation | null {
    return resolveWordArtPresentation({
      depth: 0,
      width: this.textBoxProps.width,
      height: this.textBoxProps.height,
      rotation: 0,
      ...storeObjectTextFrame(this.textBoxProps.textFrame),
      ...storeObjectTextStyle(this.textBoxProps.textStyle),
    })
  }

  get wordArtFontSize(): string | null {
    return this.wordArtPresentation
      ? `${this.wordArtPresentation.props.fontSize}px`
      : null
  }

  get wordArtLetterSpacing(): string | null {
    return this.wordArtPresentation
      ? `${this.wordArtPresentation.props.letterSpacingEm}em`
      : null
  }

  get wordArtTransform(): string | null {
    return this.wordArtPresentation?.effectTransform || null
  }

  get wordArtVerticalAlign(): string | null {
    const value = this.wordArtPresentation?.props.verticalAlign
    if (!value) return null
    if (value === 'top') return 'flex-start'
    if (value === 'bottom') return 'flex-end'
    return 'center'
  }

  /**
   * User-selected picture fill. Catalog artwork has its own field and
   * never appears in the picture controls.
   */
  get backgroundImage() {
    return this.blockSurface.backgroundImage
  }

  get artworkImage(): string | null {
    return typeof this.textBoxProps.artwork === 'string'
      ? resolveTextBoxArtworkSrc(this.textBoxProps.artwork)
      : null
  }

  get shapeInsetTop(): string {
    return this._shapeInset('top')
  }

  get shapeInsetRight(): string {
    return this._shapeInset('right')
  }

  get shapeInsetBottom(): string {
    return this._shapeInset('bottom')
  }

  get shapeInsetLeft(): string {
    return this._shapeInset('left')
  }

  get surfaceTransform(): string {
    return rotationTransform(this.textBoxProps.rotation)
  }

  get isAbsolute(): boolean {
    return this.doc.placement?.isInAbsoluteLayout?.(this.id) ?? false
  }

  objectFit(
    fit: NonNullable<ReturnType<typeof resolveBlockSurface>['backgroundImage']>['fit'],
  ): 'cover' | 'contain' | 'fill' {
    return blockSurfaceImageFitToObjectFit(fit)
  }

  /** Enter the first editable child through the shared container cursor path. */
  enterEditing(scrollIntoView = true): void {
    if (this.isReadonly) return
    this.doc.selection.setCursorAtBlock(this, true, scrollIntoView)
  }

  commitResize(event: ShapeResizeCommit): void {
    if (this.isReadonly) return
    const current = this.textBoxProps
    event = this.textBoxFormat.lockAspectRatio
      ? preserveResizeAspectRatio(event, current.width, current.height)
      : event
    const fitting = this.textBoxFormat.textFrame!.autoFit === 'resize-shape'
    const vertical = this.textBoxFormat.textFrame!.direction === 'vertical-rl'
    const fixesSize = this.textBoxFormat.lockAspectRatio ||
      (vertical ? /east|west/.test(event.handle) : /north|south/.test(event.handle))
    const next: Partial<TextBoxBlockProps> = {
      width: fitting && !fixesSize && vertical ? this.textBoxFormat.width : Math.round(event.width),
      height: fitting && !fixesSize && !vertical ? this.textBoxFormat.height : Math.round(event.height),
      ...(fitting && fixesSize ? {textAutoFit: null, textFit: null} : {}),
    }

    const placement = this.doc.placement?.getState?.(this.id) ?? {
      mode: 'relative' as const,
      x: 0,
      y: 0,
      layer: 'over' as const,
    }
    if (placement.mode === 'absolute') {
      next.position = storeBlockPosition({
        x: placement.x + event.offsetX,
        y: placement.y + event.offsetY,
      })
    }

    this.doc.placement.updateObjectGeometry(this, next)
    const surface = this._surface?.nativeElement
    if (surface) surface.style.transform = rotationTransform(current.rotation)
  }

  commitRotation(event: ShapeRotateCommit): void {
    if (this.isReadonly) return
    const rotation = storeTextBoxRotation(event.rotation)
    this.doc.placement.updateObjectGeometry(this, {rotation})
    const surface = this._surface?.nativeElement
    if (surface) surface.style.transform = rotationTransform(rotation ?? 0)
  }

  /**
   * The frame's text-safe area, as a percentage so it tracks the frame at any
   * size. A catalog drawing carries its own — no shape can describe where a
   * hand-drawn balloon's rim sits — and takes precedence over the shape's,
   * whose value the drawing is painted over anyway. `rectangle` alone reports
   * nothing: a plain rectangle has no artwork to dodge and its whole area is
   * usable.
   */
  private _shapeInset(
    side: 'top' | 'right' | 'bottom' | 'left',
  ): string {
    const props = this.textBoxProps
    const artwork = getTextBoxArtwork(props.artwork)
    if (artwork) return `${artwork.textInsets[side] * 100}%`
    return `${resolveAdjustedShapeTextInsets(
      props.shapeType,
      props.adjustments,
      getShapeDefinition(props.shapeType).textInsets,
    )[side] * 100}%`
  }

}
