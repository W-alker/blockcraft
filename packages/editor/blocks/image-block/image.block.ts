import {storeBlockPosition} from '../../framework/modules/object/block-placement/state'
import {focusAfterImageInsertion} from '../../framework/modules/selection/after-insertion';
import { ChangeDetectionStrategy, Component, ElementRef, viewChild } from '@angular/core';
import {
  BaseBlockComponent,
  deriveObjectSizeFromPixels,
  DOC_FILE_SERVICE_TOKEN,
  DocFileService,
} from '../../framework';
import {ImageBlockModel} from './index';
// Avoid the components barrel: snapshot-viewer imports the block registry back.
import {ShapeResizerComponent, type ShapeResizeBox, type ShapeResizeCalculator, type ShapeResizeCommit, type ShapeResizeHandle, type ShapeRotateCommit} from '../shape-block/shape-resizer.component';
import type {BlockResizeCommit} from '../../components/block-resizer/resize-container';
import {normalizeShapeRotation} from '../shape-block/shape.types';
import {calculateImageResize} from './image-resize';
import {BcResourcePlaceholderDirective} from '../../components/resource-placeholder/resource-placeholder.directive';
import type {ResourceIntrinsicSize} from '@ccc/blockcraft/global/resource-placeholder';
import {takeUntil} from 'rxjs';
import {isAutoWidthTableMedia} from '../table-block/table-auto-width-media';
import {trackPendingFileUpload} from '../../framework/doc/pending-file-uploads';

export function deriveInitialImageObjectSize(
  size: ResourceIntrinsicSize,
  parentAvailableWidth: number,
  rootContentWidth: number,
  preferredWidth = size.width,
): {wr: number; ar: number} | null {
  if (
    !Number.isFinite(size.width) ||
    !Number.isFinite(size.height) ||
    size.width <= 0 ||
    size.height <= 0 ||
    !Number.isFinite(parentAvailableWidth) ||
    parentAvailableWidth <= 0
  ) {
    return null
  }
  const sourceWidth = Number.isFinite(preferredWidth) && preferredWidth > 0
    ? preferredWidth
    : size.width
  const displayWidth = Math.min(sourceWidth, parentAvailableWidth)
  const ar = size.width / size.height
  const derived = deriveObjectSizeFromPixels(
    displayWidth,
    displayWidth / ar,
    rootContentWidth,
  )
  return derived ? {wr: derived.wr, ar} : null
}

@Component({
  selector: 'div.image-block',
  template: `
    <figure class="image-block__container" [attr.data-align]="props.align">
      <div
        class="img-wrapper"
        data-bc-object-drag-surface
        data-bc-print-visual-surface
        #imgWrapper
        bcResourcePlaceholder
        [resourceKey]="resourcePreviewUrl"
        (resourceIntrinsicSize)="onImageIntrinsicSize($event)"
        [style.width.px]="renderedWidth"
        [style.aspect-ratio]="renderedAspectRatio"
        [style.transform]="rotationTransform"
        [attr.data-bc-resize-preview-anchor]="isAbsolute ? null : 'layout'"
        [attr.data-bc-object-sizing]="usesRatioSizing ? '' : null">
        @if (!props.src) {
          <div class="upload-hint" data-bc-placement-pick-ignore contenteditable="false" (click)="!isReadonly && inputLocalFile()">
            <i class="bc_icon bc_tianjiatupian"></i>
            <span>点击插入图片</span>
          </div>
        } @else if (isPeerUploading) {
          <div class="peer-uploading" contenteditable="false">
            <div class="peer-uploading__spinner"></div>
            <span>同步中...</span>
          </div>
        } @else {
          <img [src]="_previewUri || props.src"
               [style.object-fit]="props.fit === 'fill' ? 'fill' : 'contain'"
               loading="lazy"
               contenteditable="false"
               draggable="false"/>
          @if (!isReadonly) {
            <shape-resizer
              data-bc-selection-interaction-ignore
              [target]="imgWrapper"
              [maxWidthContainer]="resizeMaxWidthContainer"
              [maxWidthResolver]="resizeMaxWidth"
              [rotation]="rotation"
              [rotatable]="isAbsolute"
              rotationLabel="旋转图片"
              (rotateCommit)="onRotated($event)"
              [resizeCalculator]="resizeCalculator"
              (resizeStart)="onResizeStart($event)"
              (resizeEnd)="onResizeEnd()"
              (resizeCommit)="onShapeResized($event)"/>
          }
        }
        @if (uploadProgress !== 100) {
          <div class="upload-progress-overlay" contenteditable="false">
            <div class="upload-progress-bar">
              <div class="upload-progress-fill" [style.width.%]="uploadProgress"></div>
            </div>
          </div>
        }
      </div>

      <div class="children-render-container"></div>
    </figure>
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [ShapeResizerComponent, BcResourcePlaceholderDirective],
  host: {
    '[attr.data-align]': 'props.align',
    '[attr.data-bc-image-empty]': "resourcePreviewUrl ? null : ''",
    '[attr.data-bc-image-group-member]': "isGrouped ? '' : null"
  },
  styles: [`
    :host {
      img {
        width: 100%;
      }
    }

    .img-wrapper {
      max-width: 100%;
    }

    :host([data-bc-placement='absolute']) .image-block__container,
    :host([data-bc-placement='absolute']) .img-wrapper,
    :host([data-bc-image-group-member]) .image-block__container,
    :host([data-bc-image-group-member]) .img-wrapper {
      max-width: none;
    }

    .image-block__container {
      max-width: 100%;
    }

    /* Keep the ratio wrapper as the sole layout box. WebKit table cells can
       otherwise resolve the image's percentage height to its intrinsic pixels. */
    .img-wrapper[data-bc-object-sizing] > img {
      position: absolute;
      inset: 0;
      display: block;
      width: 100%;
      height: 100%;
      object-fit: contain;
    }

    .peer-uploading {
      display: flex;
      flex-direction: column;
      align-items: center;
      justify-content: center;
      min-height: 80px;
      padding: 0 8px;
      border: 2px dashed var(--bc-border-color, #e0e0e0);
      border-radius: 8px;
      transition: all 0.2s;
      background: var(--bc-bg-secondary, #fafafa);
    }

    /* An in-flight peer resource keeps its responsive frame. */
    .img-wrapper[data-bc-object-sizing] > .peer-uploading {
      position: absolute;
      inset: 0;
      box-sizing: border-box;
      min-height: 0;
    }

    .peer-uploading {
      gap: 10px;
      border-style: solid;
      border-color: var(--bc-border-color-light, #F1F1EF);

      span {
        color: var(--bc-color-lighter, #8b9cad);
        font-size: 13px;
      }

      .peer-uploading__spinner {
        width: 24px;
        height: 24px;
        border: 3px solid var(--bc-border-color, #E9E9E7);
        border-top-color: var(--bc-active-color, #4857E2);
        border-radius: 50%;
        animation: bc-spin 0.8s linear infinite;
      }
    }

    @keyframes bc-spin {
      to { transform: rotate(360deg); }
    }

    .upload-progress-overlay {
      position: absolute;
      top: 0;
      left: 0;
      right: 0;
      bottom: 0;
      display: flex;
      align-items: center;
      justify-content: center;
      background: rgba(0, 0, 0, 0.3);
      backdrop-filter: blur(2px);
      z-index: 10;

      .upload-progress-bar {
        width: 80px;
        height: 6px;
        background: rgba(255, 255, 255, 0.5);
        border-radius: 3px;
        overflow: hidden;

        .upload-progress-fill {
          height: 100%;
          background: #fff;
          border-radius: 3px;
          transition: width 0.2s;
        }
      }
    }
  `]
})
export class ImageBlockComponent extends BaseBlockComponent<ImageBlockModel> {
  private _resizeStartBox: ShapeResizeBox | null = null
  protected readonly resizeCalculator: ShapeResizeCalculator = (handle, start, dx, dy, maxWidth) =>
    calculateImageResize(handle, this._resizeStartBox ?? start, dx, dy, maxWidth, this.rotation)
  private _resizeBasisWidth = 0
  protected readonly resizeMaxWidth = () => {
    this._resizeBasisWidth = this.referenceWidth
    // Read once per gesture: offsetHeight rounds fractional responsive sizes,
    // while inline width may exceed a narrow parent's CSS max-width.
    const style = getComputedStyle(this.imgWrapper.nativeElement)
    const width = Number.parseFloat(style.width)
    const height = Number.parseFloat(style.height)
    this._resizeStartBox = width > 0 && height > 0
      ? {width, height, offsetX: 0, offsetY: 0}
      : null
    if (this.isAbsolute) return null
    if (isAutoWidthTableMedia(this.hostElement)) return this._resizeBasisWidth
    return this.doc.placement.isInObjectGroup(this.id)
      ? this.rootContentWidth
      : Math.min(this._resizeBasisWidth, this.resizeMaxWidthContainer.clientWidth)
  }

  private readonly _imgWrapperQuery = viewChild<ElementRef<HTMLElement>>('imgWrapper');
  get imgWrapper(): ElementRef<HTMLElement> { return this._imgWrapperQuery()!; }

  protected uploadProgress = 100;
  protected _previewUri = '';

  private _fileService?: DocFileService;
  private _awaitingLocalPreviewSize = false
  private _pendingIntrinsicSize: ResourceIntrinsicSize | null = null

  private get fileService() {
    return this._fileService ??= this.doc.injector.get<DocFileService>(DOC_FILE_SERVICE_TOKEN);
  }

  get isPeerUploading(): boolean {
    const src = this.props.src;
    return !!src && this.fileService.isLocalObjectURL(src) && !this.fileService.getFileByObjectURL(src);
  }

  get objectDimensions() {
    return this.doc.objectSizing.resolveForBlock(this.id, this.flavour, this.props)
  }

  get renderedWidth(): number | null {
    const width = this.objectDimensions?.width
    if (width == null) return null
    if (this.isAbsolute || this.isGrouped) return width
    const referenceWidth = this.referenceWidth
    return Number.isFinite(referenceWidth) && referenceWidth > 0
      ? Math.min(width, referenceWidth)
      : width
  }

  get renderedAspectRatio(): string | null {
    const dimensions = this.objectDimensions
    return dimensions && dimensions.source !== 'legacy'
      ? `${dimensions.ar}`
      : null
  }

  get usesRatioSizing(): boolean {
    const dimensions = this.objectDimensions
    return !!dimensions && dimensions.source !== 'legacy'
  }

  get rootContentWidth(): number {
    return this.doc.objectSizing.rootContentWidth
  }

  get referenceWidth(): number {
    return this.doc.objectSizing.getReferenceWidth(this.id)
  }

  protected get isGrouped(): boolean {
    return this.doc.placement?.isInObjectGroup?.(this.id) ?? false
  }

  get isAbsolute(): boolean {
    return this.doc.placement?.isInAbsoluteLayout?.(this.id) ?? false
  }

  get resizeMaxWidthContainer(): HTMLElement {
    if (this.doc.placement?.isInObjectGroup?.(this.id)) {
      const groupHost = this.hostElement.closest<HTMLElement>('[data-bc-object-group]')
      return this.doc.objectSizing.rootContentElement ?? groupHost?.parentElement ?? this.hostElement
    }
    return this.isAbsolute
      ? this.doc.objectSizing.rootContentElement ?? this.hostElement
      : this.hostElement
  }

  get resourcePreviewUrl(): string {
    return this._previewUri || this.props.src
  }

  override ngOnInit() {
    super.ngOnInit();
    if (!this.props.src) return;

    if (!this.props.src.startsWith('http') && !this.props.src.startsWith('data:')) {
      this.uploadImage(this.props.src);
    }
  }

  override ngAfterViewInit() {
    super.ngAfterViewInit();
    this.doc.objectSizing.widthChange$
      .pipe(takeUntil(this.onDestroy$))
      .subscribe(() => {
        if (this.doc.placement?.isInObjectGroup?.(this.id)) return
        this.commitPendingIntrinsicSize()
        this.changeDetectorRef.markForCheck()
      })
    this.onReattach$
      .pipe(takeUntil(this.onDestroy$))
      .subscribe(() => {
        if (this.doc.placement?.isInObjectGroup?.(this.id)) return
        if (this.commitPendingIntrinsicSize()) {
          this.changeDetectorRef.markForCheck()
        }
      })
  }

  onImageIntrinsicSize(size: ResourceIntrinsicSize) {
    if (
      this._isGone() ||
      this.isReadonly
    ) {
      return
    }
    this._pendingIntrinsicSize = size
    this.commitPendingIntrinsicSize()
  }

  inputLocalFile = async () => {
    if (this.isReadonly) return;
    try {
      const files = await this.fileService.inputFiles('image/*');
      if (this._isGone() || this.isReadonly) return;
      if (!files || files.length === 0) return;
      const file = files[0];

      if (this.fileService.isOverMaxSize(file.size)) {
        this.doc.messageService.warn('图片过大，最大支持 60MB');
        return;
      }

      const url = this.fileService.createObjectURL(file);
      this.setInitProps({
        src: url,
        wr: 100,
        ar: null,
        width: null,
        height: null,
      });
      this.uploadImage(url);
      focusAfterImageInsertion(this.doc, this);
    } catch (e) {
      console.error('选择图片失败', e);
    }
  };

  uploadImage(url: string) {
    if (!this.fileService.isLocalObjectURL(url)) return;

    const file = this.fileService.getFileByObjectURL(url);
    if (!file) return;

    const upload = trackPendingFileUpload(this.doc, this.id, 'src', url);
    const canApply = () => !upload.cancelled && !this._isGone() && !this.isReadonly && this.props.src === url;
    const hasLegacyWidth =
      typeof this.props.width === 'number' &&
      Number.isFinite(this.props.width) &&
      this.props.width > 0
    const hasCustomWr =
      typeof this.props.wr === 'number' &&
      Number.isFinite(this.props.wr) &&
      this.props.wr > 0 &&
      this.props.wr !== 100
    this._awaitingLocalPreviewSize =
      this.props.ar == null && !hasLegacyWidth && !hasCustomWr
    this._pendingIntrinsicSize = null
    this._previewUri = this.fileService.getFilePreviewURLByObjectURL(url);
    this.uploadProgress = 0;
    this.changeDetectorRef.markForCheck();

    Promise.resolve().then(() => this.fileService.uploadImg(file, (p) => {
      // 上传期间块可能被本地/远端删除：detectChanges on destroyed view 会抛错
      if (!canApply()) return;
      this.uploadProgress = p;
      this.changeDetectorRef.detectChanges();
    }, {signal: upload.signal})).then(resultUrl => {
      this.fileService.removeObjectURL(url);
      // 块已删：跳过 setInitProps（否则写入 detached Y.Map，undo 时复活孤儿块）
      if (!canApply()) return;
      this.setInitProps({src: resultUrl});
      upload.complete();
      this.uploadProgress = 100;
      this._previewUri = '';
      this.changeDetectorRef.markForCheck();
    }).catch(() => {
      this.fileService.removeObjectURL(url);
      if (!canApply()) return;
      this.doc.messageService.warn('图片上传失败');
      this._awaitingLocalPreviewSize = false
      this._pendingIntrinsicSize = null
      this.setInitProps({
        src: '',
        wr: 100,
        ar: null,
        width: null,
        height: null,
      });
      this.uploadProgress = 100;
      this._previewUri = '';
      this.changeDetectorRef.markForCheck();
    }).finally(() => upload.settle());
  }

  protected get rotation(): number {
    return normalizeShapeRotation(this.props.rotation)
  }

  protected get rotationTransform(): string {
    return this.rotation ? `rotate(${this.rotation}deg)` : ''
  }

  protected onRotated(event: ShapeRotateCommit): void {
    if (this.isReadonly) return
    const rotation = normalizeShapeRotation(event.rotation)
    if (rotation === this.rotation) return
    this.doc.placement.updateObjectGeometry(this, {rotation})
    this.imgWrapper.nativeElement.style.transform = this.rotationTransform
  }

  protected onShapeResized(event: ShapeResizeCommit) {
    // The shared resizer previews a pixel height. Remove it on commit so CSS
    // aspect-ratio remains authoritative when the document width later changes.
    this.imgWrapper.nativeElement.style.height = ''
    const start = this._resizeStartBox
    if (start && Math.abs(event.width - start.width) < 0.01 && Math.abs(event.height - start.height) < 0.01) {
      // A click on a handle must not turn legacy contain images into fill images
      // merely because CSS layout rounded their fractional height.
      this.imgWrapper.nativeElement.style.width = `${this.renderedWidth}px`
      return
    }
    this.commitResize({...event, basisWidth: this._resizeBasisWidth || this.referenceWidth},
      event.handle.includes('-'))
  }

  protected onResizeStart(handle: ShapeResizeHandle) {
    this.imgWrapper.nativeElement.toggleAttribute('data-bc-image-resize-stretch', !handle.includes('-'))
  }

  protected onResizeEnd() {
    this.imgWrapper.nativeElement.removeAttribute('data-bc-image-resize-stretch')
  }

  onResized(event: BlockResizeCommit) {
    this.commitResize(event, true)
  }

  private commitResize(event: BlockResizeCommit & {offsetY?: number}, preserveAspect: boolean) {
    if (this.isReadonly) return
    const derived = deriveObjectSizeFromPixels(
      event.width,
      event.height,
      event.basisWidth,
      this.isAbsolute,
    )
    if (!derived) return
    const changesAspect = !preserveAspect &&
      Math.abs(derived.ar - (this.objectDimensions?.ar ?? derived.ar)) > 0.000001
    const currentAr =
      preserveAspect && typeof this.props.ar === 'number' &&
      Number.isFinite(this.props.ar) &&
      this.props.ar > 0
        ? this.props.ar
        : derived.ar
    const placement = this.doc.placement.getState(this)
    // Group reflow needs the requested pixels before it can establish the new
    // ratio basis. Deriving wr against the old plane first caps growth at 100%.
    const size = this.doc.placement.isInObjectGroup(this.id)
      ? {wr: null, ar: currentAr, width: event.width, height: event.width / currentAr}
      : {wr: derived.wr, ar: currentAr, width: null, height: null}
    this._awaitingLocalPreviewSize = false
    this._pendingIntrinsicSize = null
    // The user transaction includes both the resize and group normalization in
    // one Undo item; only the final normalized wr/ar reaches observers.
    this.doc.crud.transact(() => this.doc.placement.updateObjectGeometry(this, {
      ...size,
      ...(changesAspect ? {fit: 'fill' as const} : {}),
      ...(placement.mode === 'absolute' && (event.offsetX !== 0 || event.offsetY)
        ? {
            position: storeBlockPosition({
              x: placement.x + event.offsetX,
              y: placement.y + (event.offsetY ?? 0),
            }),
          }
        : {}),
    }));
    this.changeDetectorRef.markForCheck();
  }

  private commitPendingIntrinsicSize(): boolean {
    const size = this._pendingIntrinsicSize
    if (
      !size ||
      this._isGone() ||
      this.viewState === 'retained' ||
      this.isReadonly
    ) {
      return false
    }
    const currentWr =
      typeof this.props.wr === 'number' &&
      Number.isFinite(this.props.wr) &&
      this.props.wr > 0
        ? this.props.wr
        : null
    const currentAr =
      typeof this.props.ar === 'number' &&
      Number.isFinite(this.props.ar) &&
      this.props.ar > 0
        ? this.props.ar
        : null
    if (currentWr !== null && currentAr !== null) {
      this._awaitingLocalPreviewSize = false
      this._pendingIntrinsicSize = null
      return false
    }
    const shouldDeriveWr = this._awaitingLocalPreviewSize || currentWr === null
    if (!shouldDeriveWr) {
      this._pendingIntrinsicSize = null
      if (currentAr !== null) return false
      this.setInitProps({ar: size.ar})
      return true
    }

    const legacyWidth =
      typeof this.props.width === 'number' &&
      Number.isFinite(this.props.width) &&
      this.props.width > 0
        ? this.props.width
        : undefined
    // Preserve an authored floating legacy width when metadata arrives. Newly
    // inserted resources still start at their ordinary fit-to-content size.
    const initialSize = this.isAbsolute && legacyWidth !== undefined
      ? deriveObjectSizeFromPixels(legacyWidth, legacyWidth / size.ar, this.referenceWidth, true)
      : deriveInitialImageObjectSize(
          size,
          this.initialAvailableWidth,
          this.referenceWidth,
          legacyWidth,
        )
    if (!initialSize) return false
    const hasLegacyWidth = Object.prototype.hasOwnProperty.call(
      this.props,
      'width',
    )
    const hasLegacyHeight = Object.prototype.hasOwnProperty.call(
      this.props,
      'height',
    )
    this.setInitProps({
      wr: initialSize.wr,
      ar: currentAr ?? initialSize.ar,
      ...(hasLegacyWidth ? {width: null} : {}),
      ...(hasLegacyHeight ? {height: null} : {}),
    })
    this._awaitingLocalPreviewSize = false
    this._pendingIntrinsicSize = null
    return true
  }

  /** 首次 wr/ar 迁移只读取未缩放的 layout 宽度。 */
  private get initialAvailableWidth(): number {
    const referenceWidth = this.referenceWidth
    if (this.isAbsolute) return referenceWidth
    const hostWidth = this.hostElement.clientWidth
    if (!Number.isFinite(hostWidth) || hostWidth <= 0) return referenceWidth
    if (!Number.isFinite(referenceWidth) || referenceWidth <= 0) return hostWidth
    // CSS zoom 可能让 auto-width 图片宿主的 clientWidth 反向扩张；root
    // content width 是响应式 wr 的权威分母，也同时是顶层图片的最大可用宽度。
    return Math.min(hostWidth, referenceWidth)
  }
}
