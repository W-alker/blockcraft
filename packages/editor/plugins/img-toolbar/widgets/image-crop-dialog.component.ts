import {
  AfterViewInit,
  ChangeDetectionStrategy,
  Component,
  ElementRef,
  OnDestroy,
  computed,
  inject,
  signal,
  viewChild,
} from '@angular/core';
import { CS_MODAL_DATA } from '@cses/ui/modal';
import {
  MIN_CROP_SPAN_RATIO,
  ZERO_IMAGE_CROP,
  clampImageCropUnit,
  isImageCropped,
  normalizeImageCrop,
  roundImageCropInset,
  type ImageCropInsets,
} from '@ccc/blockcraft/snapshot-viewer/specs';

export type CropHandle =
  | 'north-west'
  | 'north'
  | 'north-east'
  | 'east'
  | 'south-east'
  | 'south'
  | 'south-west'
  | 'west';

export type ImageCropDialogStatus = 'loading' | 'loaded' | 'error';

export interface ImageCropDialogData {
  src: string;
  initialCrop: ImageCropInsets | null;
  onStatusChange?: (status: ImageCropDialogStatus) => void;
}

export interface ImageCropDialogResult {
  crop: ImageCropInsets | null;
  naturalAr: number | null;
}

const CROP_HANDLES: ReadonlyArray<{ handle: CropHandle; label: string }> = [
  { handle: 'north-west', label: '从左上角裁剪' },
  { handle: 'north', label: '从上边裁剪' },
  { handle: 'north-east', label: '从右上角裁剪' },
  { handle: 'east', label: '从右边裁剪' },
  { handle: 'south-east', label: '从右下角裁剪' },
  { handle: 'south', label: '从下边裁剪' },
  { handle: 'south-west', label: '从左下角裁剪' },
  { handle: 'west', label: '从左边裁剪' },
];

const MIN_CROP_STAGE_PX = 24;

export function applyModalCropHandleDrag(
  handle: CropHandle,
  start: ImageCropInsets,
  stageWidth: number,
  stageHeight: number,
  deltaX: number,
  deltaY: number,
): ImageCropInsets {
  if (stageWidth <= 0 || stageHeight <= 0) return start;
  const dx = deltaX / stageWidth;
  const dy = deltaY / stageHeight;
  const minX = clampImageCropUnit(MIN_CROP_STAGE_PX / stageWidth, MIN_CROP_SPAN_RATIO, 1);
  const minY = clampImageCropUnit(MIN_CROP_STAGE_PX / stageHeight, MIN_CROP_SPAN_RATIO, 1);

  let { t, r, b, l } = start;
  if (handle.includes('west')) l = clampImageCropUnit(start.l + dx, 0, 1 - start.r - minX);
  if (handle.includes('east')) r = clampImageCropUnit(start.r - dx, 0, 1 - start.l - minX);
  if (handle.includes('north')) t = clampImageCropUnit(start.t + dy, 0, 1 - start.b - minY);
  if (handle.includes('south')) b = clampImageCropUnit(start.b - dy, 0, 1 - start.t - minY);
  return {
    t: roundImageCropInset(t),
    r: roundImageCropInset(r),
    b: roundImageCropInset(b),
    l: roundImageCropInset(l),
  };
}

/** Moves the crop window across a fixed image (Feishu / WPS style). */
export function applyModalCropBoxMove(
  start: ImageCropInsets,
  stageWidth: number,
  stageHeight: number,
  deltaX: number,
  deltaY: number,
): ImageCropInsets {
  if (stageWidth <= 0 || stageHeight <= 0) return start;
  const visibleW = clampImageCropUnit(1 - start.l - start.r, MIN_CROP_SPAN_RATIO, 1);
  const visibleH = clampImageCropUnit(1 - start.t - start.b, MIN_CROP_SPAN_RATIO, 1);
  const nextL = clampImageCropUnit(start.l + deltaX / stageWidth, 0, 1 - visibleW);
  const nextT = clampImageCropUnit(start.t + deltaY / stageHeight, 0, 1 - visibleH);
  return {
    t: roundImageCropInset(nextT),
    r: roundImageCropInset(1 - visibleW - nextL),
    b: roundImageCropInset(1 - visibleH - nextT),
    l: roundImageCropInset(nextL),
  };
}

@Component({
  selector: 'bc-image-crop-dialog',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: {
    'contenteditable': 'false',
    'data-bc-image-crop-dialog': '',
  },
  template: `
    <div class="bc-crop-dialog">
      <div class="bc-crop-canvas">
        <div class="bc-crop-stage" #stageEl>
          <img
            #imgEl
            class="bc-crop-stage__img"
            [class.bc-crop-stage__img--hidden]="imageStatus() !== 'loaded'"
            [src]="src"
            alt=""
            draggable="false"
            (load)="onImageLoad($event)"
            (error)="onImageError()" />
          @if (imageStatus() === 'loading') {
            <div class="bc-crop-state" data-bc-image-crop-status="loading">图片加载中...</div>
          } @else if (imageStatus() === 'error') {
            <div class="bc-crop-state bc-crop-state--error" data-bc-image-crop-status="error">图片加载失败，无法裁剪</div>
          } @else {
            <div class="bc-crop-mask-clip" aria-hidden="true">
              <div
                class="bc-crop-mask-cutout"
                [style.left.%]="draft().l * 100"
                [style.top.%]="draft().t * 100"
                [style.width.%]="visibleWidthPct()"
                [style.height.%]="visibleHeightPct()">
              </div>
            </div>

            <div
              class="bc-crop-box"
              [class.bc-crop-box--movable]="isCropped()"
              [class.bc-crop-box--dragging]="isDragging()"
              [style.left.%]="draft().l * 100"
              [style.top.%]="draft().t * 100"
              [style.width.%]="visibleWidthPct()"
              [style.height.%]="visibleHeightPct()"
              data-bc-image-crop-box
              (pointerdown)="onBoxPointerDown($event)">
              <div class="bc-crop-grid" aria-hidden="true">
                <span class="bc-crop-grid__line bc-crop-grid__line--h1"></span>
                <span class="bc-crop-grid__line bc-crop-grid__line--h2"></span>
                <span class="bc-crop-grid__line bc-crop-grid__line--v1"></span>
                <span class="bc-crop-grid__line bc-crop-grid__line--v2"></span>
              </div>

              @for (item of handles; track item.handle) {
                <button
                  type="button"
                  class="bc-crop-handle bc-crop-handle--{{ item.handle }}"
                  [attr.data-crop-handle]="item.handle"
                  [attr.aria-label]="item.label"
                  (pointerdown)="onHandlePointerDown($event, item.handle)">
                </button>
              }
            </div>
          }
        </div>
      </div>

      <div class="bc-crop-bar">
        <span class="bc-crop-bar__info">
          保留区域：{{ retainedAreaLabel() }}
        </span>
        <button
          type="button"
          class="bc-crop-bar__reset"
          aria-label="恢复原图"
          [disabled]="imageStatus() !== 'loaded' || !isCropped()"
          (click)="reset()">
          恢复原图
        </button>
      </div>
    </div>
  `,
  styles: [`
    :host { display: block; user-select: none; }
    .bc-crop-dialog { display: flex; flex-direction: column; gap: 12px; }

    .bc-crop-canvas {
      display: flex;
      align-items: center;
      justify-content: center;
      min-height: 220px;
      padding: 18px;
      border-radius: var(--bc-radius-lg, 8px);
      background: var(--bc-bg-secondary, #f5f6f8);
      overflow: hidden;
    }

    .bc-crop-stage {
      position: relative;
      display: inline-block;
      line-height: 0;
      touch-action: none;
    }

    .bc-crop-stage__img {
      display: block;
      max-width: 100%;
      max-height: min(58vh, 420px);
      width: auto;
      height: auto;
      pointer-events: none;
    }

    .bc-crop-stage__img--hidden {
      position: absolute;
      width: 0;
      height: 0;
      opacity: 0;
      pointer-events: none;
    }

    .bc-crop-state {
      min-width: 200px;
      padding: 48px 16px;
      text-align: center;
      font-size: var(--bc-fs-sm, 14px);
      line-height: 1.5;
      color: var(--bc-color-light, #5f7184);
    }

    .bc-crop-state--error {
      color: var(--bc-error-color, #e03131);
    }

    .bc-crop-mask-clip { position: absolute; inset: 0; overflow: hidden; pointer-events: none; z-index: 1; }
    .bc-crop-mask-cutout {
      position: absolute;
      box-shadow: 0 0 0 9999px var(--bc-image-crop-mask-bg, var(--bc-table-fullscreen-overlay-bg, rgba(0, 0, 0, 0.55)));
    }

    .bc-crop-box {
      position: absolute;
      z-index: 2;
      box-sizing: border-box;
      outline: 2px solid var(--bc-active-color, #4857e2);
      box-shadow: 0 0 0 1px var(--bc-image-crop-guide-color, var(--bc-image-handle-bg, #ffffff));
    }
    .bc-crop-box--movable { cursor: move; }
    .bc-crop-box--movable.bc-crop-box--dragging { cursor: grabbing; }

    .bc-crop-grid { position: absolute; inset: 0; pointer-events: none; opacity: 0.72; }
    .bc-crop-grid__line {
      position: absolute;
      background: var(--bc-image-crop-guide-color, var(--bc-image-handle-bg, #ffffff));
      box-shadow: 0 0 1px var(--bc-image-crop-guide-shadow, rgba(0, 0, 0, 0.35));
    }
    .bc-crop-grid__line--h1, .bc-crop-grid__line--h2 { inset-inline: 0; height: 1px; }
    .bc-crop-grid__line--h1 { top: 33.3333%; }
    .bc-crop-grid__line--h2 { top: 66.6667%; }
    .bc-crop-grid__line--v1, .bc-crop-grid__line--v2 { inset-block: 0; width: 1px; }
    .bc-crop-grid__line--v1 { left: 33.3333%; }
    .bc-crop-grid__line--v2 { left: 66.6667%; }

    .bc-crop-handle { position: absolute; padding: 0; border: 0; background: transparent; z-index: 3; }
    .bc-crop-handle::after { content: ''; position: absolute; box-sizing: border-box; pointer-events: none; }

    .bc-crop-handle--north-west, .bc-crop-handle--north-east,
    .bc-crop-handle--south-east, .bc-crop-handle--south-west { width: 20px; height: 20px; }
    .bc-crop-handle--north-west::after, .bc-crop-handle--north-east::after,
    .bc-crop-handle--south-east::after, .bc-crop-handle--south-west::after {
      width: 14px; height: 14px; border: 0 solid var(--bc-image-handle-bg, #ffffff);
    }
    .bc-crop-handle--north-west { top: -6px; left: -6px; cursor: nwse-resize; }
    .bc-crop-handle--north-west::after { top: 4px; left: 4px; border-top-width: 3px; border-left-width: 3px; box-shadow: -1px -1px 0 0 var(--bc-active-color, #4857e2); }
    .bc-crop-handle--north-east { top: -6px; right: -6px; cursor: nesw-resize; }
    .bc-crop-handle--north-east::after { top: 4px; right: 4px; border-top-width: 3px; border-right-width: 3px; box-shadow: 1px -1px 0 0 var(--bc-active-color, #4857e2); }
    .bc-crop-handle--south-east { bottom: -6px; right: -6px; cursor: nwse-resize; }
    .bc-crop-handle--south-east::after { bottom: 4px; right: 4px; border-bottom-width: 3px; border-right-width: 3px; box-shadow: 1px 1px 0 0 var(--bc-active-color, #4857e2); }
    .bc-crop-handle--south-west { bottom: -6px; left: -6px; cursor: nesw-resize; }
    .bc-crop-handle--south-west::after { bottom: 4px; left: 4px; border-bottom-width: 3px; border-left-width: 3px; box-shadow: -1px 1px 0 0 var(--bc-active-color, #4857e2); }

    .bc-crop-handle--north::after, .bc-crop-handle--south::after,
    .bc-crop-handle--west::after, .bc-crop-handle--east::after {
      border-radius: var(--bc-radius-sm, 2px);
      background: var(--bc-image-handle-bg, #ffffff);
      border: 1px solid var(--bc-active-color, #4857e2);
    }
    .bc-crop-handle--north, .bc-crop-handle--south { left: 50%; width: 28px; height: 14px; transform: translateX(-50%); cursor: ns-resize; }
    .bc-crop-handle--north { top: -7px; }
    .bc-crop-handle--south { bottom: -7px; }
    .bc-crop-handle--north::after, .bc-crop-handle--south::after { left: 4px; top: 5px; width: 20px; height: 4px; }
    .bc-crop-handle--west, .bc-crop-handle--east { top: 50%; width: 14px; height: 28px; transform: translateY(-50%); cursor: ew-resize; }
    .bc-crop-handle--west { left: -7px; }
    .bc-crop-handle--east { right: -7px; }
    .bc-crop-handle--west::after, .bc-crop-handle--east::after { top: 4px; left: 5px; width: 4px; height: 20px; }

    .bc-crop-bar {
      display: flex;
      align-items: center;
      justify-content: space-between;
      font-size: var(--bc-fs-xs, 12px);
      color: var(--bc-color-light, #5f7184);
    }

    .bc-crop-bar__reset {
      height: 26px;
      padding: 0 10px;
      border-radius: var(--bc-radius-md, 4px);
      border: 1px solid var(--bc-border-color, #e9e9e7);
      background: transparent;
      color: var(--bc-color, #1f2e3c);
      font-size: var(--bc-fs-xs, 12px);
      cursor: pointer;
    }
    .bc-crop-bar__reset:hover:not(:disabled) { background: var(--bc-bg-hover, #f1f1ef); }
    .bc-crop-bar__reset:disabled { opacity: 0.45; cursor: not-allowed; }
  `],
})
export class ImageCropDialogComponent implements AfterViewInit, OnDestroy {
  private readonly data = inject<ImageCropDialogData>(CS_MODAL_DATA);
  private readonly stageEl = viewChild<ElementRef<HTMLElement>>('stageEl');
  private readonly imgEl = viewChild<ElementRef<HTMLImageElement>>('imgEl');

  protected readonly src = this.data.src;
  protected readonly handles = CROP_HANDLES;
  protected readonly draft = signal<ImageCropInsets>(
    normalizeImageCrop(this.data.initialCrop) ?? { ...ZERO_IMAGE_CROP },
  );
  protected readonly isDragging = signal(false);
  readonly imageStatus = signal<ImageCropDialogStatus>('loading');
  protected readonly naturalAr = signal<number | null>(null);
  protected readonly visibleWidthPct = computed(() => Math.max(1, (1 - this.draft().l - this.draft().r) * 100));
  protected readonly visibleHeightPct = computed(() => Math.max(1, (1 - this.draft().t - this.draft().b) * 100));
  protected readonly isCropped = computed(() => isImageCropped(this.draft()));
  protected readonly retainedAreaLabel = computed(
    () => `${Math.round(this.visibleWidthPct())}% × ${Math.round(this.visibleHeightPct())}%`,
  );

  private gestureCleanup: (() => void) | null = null;

  ngAfterViewInit(): void {
    const img = this.imgEl()?.nativeElement;
    if (img?.complete) {
      this.syncLoadedImage(img);
    }
  }

  ngOnDestroy(): void {
    this.gestureCleanup?.();
    this.gestureCleanup = null;
  }

  protected onImageLoad(event: Event): void {
    const img = event.target;
    if (img instanceof HTMLImageElement) {
      this.syncLoadedImage(img);
    }
  }

  protected onImageError(): void {
    this.naturalAr.set(null);
    this.setImageStatus('error');
  }

  private syncLoadedImage(img: HTMLImageElement): void {
    if (img.naturalWidth > 0 && img.naturalHeight > 0) {
      this.naturalAr.set(img.naturalWidth / img.naturalHeight);
      this.setImageStatus('loaded');
    } else {
      this.onImageError();
    }
  }

  private setImageStatus(status: ImageCropDialogStatus): void {
    if (this.imageStatus() === status) return;
    this.imageStatus.set(status);
    this.data.onStatusChange?.(status);
  }

  protected reset(): void {
    this.draft.set({ ...ZERO_IMAGE_CROP });
  }

  buildResult(): ImageCropDialogResult | null {
    if (this.imageStatus() !== 'loaded') return null;
    return {
      crop: normalizeImageCrop(this.draft()),
      naturalAr: this.naturalAr(),
    };
  }

  protected onHandlePointerDown(event: PointerEvent, handle: CropHandle): void {
    if (event.button !== 0) return;
    event.preventDefault();
    event.stopPropagation();
    this.startGesture(event, (start, w, h, dx, dy) => applyModalCropHandleDrag(handle, start, w, h, dx, dy));
  }

  protected onBoxPointerDown(event: PointerEvent): void {
    if (event.button !== 0 || !this.isCropped()) return;
    if ((event.target as Element | null)?.closest('[data-crop-handle]')) return;
    event.preventDefault();
    event.stopPropagation();
    this.startGesture(event, applyModalCropBoxMove);
  }

  private startGesture(
    startEvent: PointerEvent,
    compute: (start: ImageCropInsets, w: number, h: number, dx: number, dy: number) => ImageCropInsets,
  ): void {
    this.gestureCleanup?.();
    const stage = this.stageEl()?.nativeElement;
    const ownerWindow = stage?.ownerDocument.defaultView;
    if (!stage || !ownerWindow) return;

    const rect = stage.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return;

    const pointerId = startEvent.pointerId;
    const captureTarget = startEvent.currentTarget instanceof Element ? startEvent.currentTarget : null;
    const startX = startEvent.clientX;
    const startY = startEvent.clientY;
    const startCrop = this.draft();

    try { captureTarget?.setPointerCapture?.(pointerId); } catch { /* synthetic events */ }
    this.isDragging.set(true);

    const onMove = (moveEvent: PointerEvent) => {
      if (moveEvent.pointerId !== pointerId) return;
      this.draft.set(compute(startCrop, rect.width, rect.height, moveEvent.clientX - startX, moveEvent.clientY - startY));
    };
    const cleanup = () => {
      ownerWindow.removeEventListener('pointermove', onMove, true);
      ownerWindow.removeEventListener('pointerup', onUp, true);
      ownerWindow.removeEventListener('pointercancel', onUp, true);
      try {
        if (captureTarget?.hasPointerCapture?.(pointerId)) captureTarget.releasePointerCapture(pointerId);
      } catch { /* detached element */ }
      this.isDragging.set(false);
      if (this.gestureCleanup === cleanup) this.gestureCleanup = null;
    };
    const onUp = (upEvent: PointerEvent) => {
      if (upEvent.pointerId !== pointerId) return;
      onMove(upEvent);
      cleanup();
    };

    this.gestureCleanup = cleanup;
    ownerWindow.addEventListener('pointermove', onMove, true);
    ownerWindow.addEventListener('pointerup', onUp, true);
    ownerWindow.addEventListener('pointercancel', onUp, true);
  }
}
