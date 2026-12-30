import { TestBed } from '@angular/core/testing';
import { CS_MODAL_DATA } from '@cses/ui/modal';
import {
  areImageCropsEqual,
  computeCroppedImgCss,
  normalizeImageCrop,
  type ImageCropInsets,
} from '@ccc/blockcraft/snapshot-viewer/specs';
import { Subject } from 'rxjs';
import { describe, expect, it, vi } from 'vitest';
import {
  ImageCropController,
  computeCroppedImageDimensions,
  renderCroppedImageBlob,
} from './image-crop.controller';
import {
  ImageCropDialogComponent,
  applyModalCropBoxMove,
  applyModalCropHandleDrag,
  type ImageCropDialogData,
  type ImageCropDialogResult,
} from './widgets/image-crop-dialog.component';

describe('Image crop (plugin modal)', () => {
  it('normalizes crop insets and computes viewport CSS', () => {
    expect(normalizeImageCrop(null)).toBeNull();
    expect(normalizeImageCrop({ t: 0, r: 0, b: 0, l: 0 })).toBeNull();
    expect(normalizeImageCrop({ t: 0.6, r: 0, b: 0.4, l: 0 })).toBeNull();
    expect(normalizeImageCrop({ t: 0.1, r: 0.2, b: 0.3, l: 0.25 })).toEqual({ t: 0.1, r: 0.2, b: 0.3, l: 0.25 });
    expect(areImageCropsEqual({ t: 0.1, r: 0, b: 0, l: 0 }, { t: 0.10004, r: 0, b: 0, l: 0 })).toBe(true);
    expect(computeCroppedImgCss({ t: 0.2, r: 0.2, b: 0.3, l: 0.3 })).toEqual({
      width: '200%',
      height: '200%',
      left: '-60%',
      top: '-40%',
    });
  });

  it('applies modal handle drag and Feishu-style box move with bounds clamping', () => {
    const start: ImageCropInsets = { t: 0, r: 0, b: 0, l: 0 };
    expect(applyModalCropHandleDrag('north-west', start, 400, 200, 80, 40)).toEqual({
      t: 0.2,
      r: 0,
      b: 0,
      l: 0.2,
    });
    const clamped = applyModalCropHandleDrag('north-west', start, 400, 200, 900, 900);
    expect(1 - clamped.l - clamped.r).toBeCloseTo(24 / 400, 3);
    expect(1 - clamped.t - clamped.b).toBeCloseTo(24 / 200, 3);

    const cropped: ImageCropInsets = { t: 0.2, r: 0.3, b: 0.2, l: 0.1 };
    expect(applyModalCropBoxMove(cropped, 400, 200, 40, -20)).toEqual({
      t: 0.1,
      r: 0.2,
      b: 0.3,
      l: 0.2,
    });
    expect(applyModalCropBoxMove(cropped, 400, 200, 500, 500)).toEqual({
      t: 0.4,
      r: 0,
      b: 0,
      l: 0.4,
    });
  });

  it('computes cropped wr/ar including narrow flow clamping and legacy naturalAr fallback', () => {
    const next = computeCroppedImageDimensions(
      400,
      2,
      null,
      { t: 0, r: 0.5, b: 0, l: 0 },
      800,
      { isAbsolute: false },
    );
    expect(next).not.toBeNull();
    expect(next!.wr).toBeCloseTo(25, 2);
    expect(next!.ar).toBeCloseTo(1, 2);

    const narrow = computeCroppedImageDimensions(
      600,
      2,
      { t: 0, r: 0.5, b: 0, l: 0 },
      null,
      800,
      { isAbsolute: false, maxFlowWidth: 300 },
    );
    expect(narrow!.wr).toBeCloseTo(37.5, 2);
    expect(narrow!.ar).toBeCloseTo(4, 2);

    const legacy = computeCroppedImageDimensions(
      300,
      4 / 3,
      null,
      { t: 0, r: 0.5, b: 0, l: 0 },
      800,
      { isAbsolute: false, exactAr: false, naturalAr: 2 },
    );
    expect(legacy!.ar).toBeCloseTo(1, 2);
    expect(
      computeCroppedImageDimensions(300, 4 / 3, null, { t: 0, r: 0.5, b: 0, l: 0 }, 800, {
        isAbsolute: false,
        exactAr: false,
        naturalAr: null,
      }),
    ).toBeNull();
  });

  it('gates crop handles and buildResult by image load status and supports reset', async () => {
    const mount = async (data: ImageCropDialogData) => {
      await TestBed.configureTestingModule({
        imports: [ImageCropDialogComponent],
        providers: [{ provide: CS_MODAL_DATA, useValue: data }],
      }).compileComponents();
      const fixture = TestBed.createComponent(ImageCropDialogComponent);
      fixture.detectChanges();
      return fixture;
    };

    const fixture = await mount({ src: 'https://example.com/a.png', initialCrop: { t: 0.1, r: 0.2, b: 0.1, l: 0.2 } });
    const host = fixture.nativeElement as HTMLElement;
    const img = host.querySelector<HTMLImageElement>('img')!;

    expect(host.querySelector('[data-bc-image-crop-status="loading"]')).not.toBeNull();
    expect(host.querySelectorAll('[data-crop-handle]').length).toBe(0);
    expect(fixture.componentInstance.buildResult()).toBeNull();

    Object.defineProperty(img, 'naturalWidth', { value: 800, configurable: true });
    Object.defineProperty(img, 'naturalHeight', { value: 400, configurable: true });
    img.dispatchEvent(new Event('load'));
    fixture.detectChanges();

    expect(host.querySelectorAll('[data-crop-handle]').length).toBe(8);
    expect(fixture.componentInstance.buildResult()).toEqual({
      crop: { t: 0.1, r: 0.2, b: 0.1, l: 0.2 },
      naturalAr: 2,
    });

    const resetBtn = host.querySelector<HTMLButtonElement>('button[aria-label="恢复原图"]')!;
    expect(resetBtn.disabled).toBe(false);
    resetBtn.click();
    fixture.detectChanges();
    expect(resetBtn.disabled).toBe(true);
    expect(fixture.componentInstance.buildResult()).toEqual({ crop: null, naturalAr: 2 });

    img.dispatchEvent(new Event('error'));
    fixture.detectChanges();
    expect(host.querySelector('[data-bc-image-crop-status="error"]')).not.toBeNull();
    expect(fixture.componentInstance.buildResult()).toBeNull();

    fixture.destroy();
    TestBed.resetTestingModule();
  });

  it('commits crop via modal onOk, releases lease, and auto-closes on block destruction', () => {
    const createController = () => {
      const afterClose = new Subject<ImageCropDialogResult | null>();
      const close = vi.fn(() => afterClose.next(null));
      const open = vi.fn(() => ({ afterClose, close, componentInstance: null }));
      const onPropsChange = new Subject<void>();
      const onDestroy$ = new Subject<void>();
      const readonlySwitch$ = new Subject<boolean>();
      const stateChange$ = new Subject<void>();
      const updateObjectGeometry = vi.fn();
      const releaseLease = vi.fn();

      const block: any = {
        id: 'img-1',
        flavour: 'image',
        props: { src: 'https://example.com/a.png', wr: 50, ar: 2, crop: null },
        hostElement: document.createElement('div'),
        isPeerUploading: false,
        isAbsolute: false,
        referenceWidth: 800,
        resizeMaxWidthContainer: { clientWidth: 800 },
        objectDimensions: { width: 400, ar: 2, exact: true },
        onPropsChange,
        onDestroy$,
      };
      const doc: any = {
        isReadonly: false,
        readonlySwitch$,
        readonlyManager: { isReadonly: () => false, stateChange$ },
        onDestroy$: new Subject<void>(),
        virtualization: { acquireBlockViewLease: () => releaseLease },
        crud: { transact: (fn: () => void) => fn() },
        placement: { isInObjectGroup: () => false, updateObjectGeometry },
        getBlockById: () => block,
      };
      const controller = new ImageCropController(doc, { open } as any);
      return { controller, block, open, close, afterClose, onDestroy$, updateObjectGeometry, releaseLease };
    };

    const s1 = createController();
    expect(s1.controller.open(s1.block)).toBe(true);
    expect(s1.open).toHaveBeenCalledTimes(1);
    s1.afterClose.next({ crop: { t: 0, r: 0.5, b: 0, l: 0 }, naturalAr: 2 });
    expect(s1.releaseLease).toHaveBeenCalledTimes(1);
    expect(s1.updateObjectGeometry).toHaveBeenCalledTimes(1);
    expect(s1.updateObjectGeometry.mock.calls[0][1].crop).toEqual({ t: 0, r: 0.5, b: 0, l: 0 });

    const s2 = createController();
    expect(s2.controller.open(s2.block)).toBe(true);
    s2.onDestroy$.next();
    expect(s2.close).toHaveBeenCalledTimes(1);
    expect(s2.releaseLease).toHaveBeenCalledTimes(1);
    expect(s2.updateObjectGeometry).not.toHaveBeenCalled();
  });

  it('keeps modal open on unrelated props changes, closes on external src/crop edits, syncs okDisabled, and resets stretched fit', () => {
    const afterClose = new Subject<ImageCropDialogResult | null>();
    const close = vi.fn(() => afterClose.next(null));
    const updateConfig = vi.fn();
    let capturedOptions: any;
    const open = vi.fn((opts: any): any => {
      capturedOptions = opts;
      return {
        afterClose,
        close,
        updateConfig,
        componentInstance: {
          imageStatus: () => 'loading',
          buildResult: () => null,
        },
      };
    });
    const onPropsChange = new Subject<void>();
    const updateObjectGeometry = vi.fn();
    const info = vi.fn();
    const block: any = {
      id: 'img-2',
      flavour: 'image',
      props: { src: 'https://example.com/b.png', wr: 50, ar: 4, fit: 'fill', crop: null },
      hostElement: document.createElement('div'),
      isPeerUploading: false,
      isAbsolute: false,
      referenceWidth: 800,
      resizeMaxWidthContainer: { clientWidth: 800 },
      objectDimensions: { width: 400, ar: 4, exact: true },
      onPropsChange,
      onDestroy$: new Subject<void>(),
    };
    const doc: any = {
      isReadonly: false,
      readonlySwitch$: new Subject<boolean>(),
      readonlyManager: { isReadonly: () => false, stateChange$: new Subject<void>() },
      onDestroy$: new Subject<void>(),
      virtualization: { acquireBlockViewLease: () => vi.fn() },
      crud: { transact: (fn: () => void) => fn() },
      placement: { isInObjectGroup: () => false, updateObjectGeometry },
      messageService: { info },
      getBlockById: () => block,
    };
    const controller = new ImageCropController(doc, { open } as any);
    expect(controller.open(block)).toBe(true);
    expect(capturedOptions.okDisabled).toBe(true);
    expect(capturedOptions.onOk()).toBe(false);

    capturedOptions.data.onStatusChange('loaded');
    expect(updateConfig).toHaveBeenLastCalledWith({ okDisabled: false });

    // Unrelated prop changes (e.g. alignment) must not discard the crop draft.
    block.props = { ...block.props, align: 'center' };
    onPropsChange.next();
    expect(close).not.toHaveBeenCalled();

    // Window resize during modal session uses live geometry/basis consistently.
    block.referenceWidth = 1000;
    block.resizeMaxWidthContainer.clientWidth = 1000;
    block.objectDimensions = { width: 500, ar: 4, exact: true };

    afterClose.next({ crop: { t: 0, r: 0.5, b: 0, l: 0 }, naturalAr: 2 });
    expect(updateObjectGeometry).toHaveBeenCalledTimes(1);
    const patch = updateObjectGeometry.mock.calls[0][1];
    expect(patch.fit).toBeNull();
    expect(patch.ar).toBeCloseTo(1, 2);
    expect(patch.wr).toBeCloseTo(25, 2);

    // External src replacement closes the active modal session.
    const afterClose2 = new Subject<ImageCropDialogResult | null>();
    const close2 = vi.fn(() => afterClose2.next(null));
    open.mockReturnValueOnce({ afterClose: afterClose2, close: close2, updateConfig, componentInstance: null });
    expect(controller.open(block)).toBe(true);
    block.props = { ...block.props, src: 'https://example.com/replaced.png' };
    onPropsChange.next();
    expect(close2).toHaveBeenCalledTimes(1);
    expect(info).toHaveBeenCalledTimes(1);
  });

  it('uses CORS no-store fetch and aligns renderCroppedImageBlob ext with actual canvas.toBlob MIME', async () => {
    const srcCanvas = document.createElement('canvas');
    srcCanvas.width = 40;
    srcCanvas.height = 20;
    srcCanvas.getContext('2d')!.fillStyle = '#e53935';
    srcCanvas.getContext('2d')!.fillRect(0, 0, 40, 20);
    const pngBlob = await new Promise<Blob>(resolve => srcCanvas.toBlob(b => resolve(b!), 'image/png'));
    const webpTypedBlob = new Blob([await pngBlob.arrayBuffer()], { type: 'image/webp; charset=binary' });

    const origToBlob = HTMLCanvasElement.prototype.toBlob;
    vi.spyOn(HTMLCanvasElement.prototype, 'toBlob').mockImplementation(function (
      this: HTMLCanvasElement,
      cb: BlobCallback,
      type?: string,
    ) {
      if (type === 'image/webp') {
        origToBlob.call(this, cb, 'image/png');
        return;
      }
      origToBlob.call(this, cb, type);
    });

    try {
      const mockFetch = vi.fn(async () => ({ ok: true, blob: async () => webpTypedBlob }) as Response);
      const result = await renderCroppedImageBlob(
        'https://example.com/photo.webp',
        { t: 0, r: 0.5, b: 0.5, l: 0 },
        mockFetch,
      );
      expect(mockFetch).toHaveBeenCalledWith('https://example.com/photo.webp', {
        mode: 'cors',
        cache: 'no-store',
      });
      expect(result).not.toBeNull();
      expect(result!.blob.type).toBe('image/png');
      expect(result!.ext).toBe('png');
    } finally {
      vi.restoreAllMocks();
    }
  });
});
