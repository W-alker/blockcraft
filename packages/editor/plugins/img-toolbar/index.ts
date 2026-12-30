import {positionObjectToolbar} from '../object-format-toolbar/object-toolbar-position';
import {IMAGE_TOOLBAR_INTERACTION} from './interaction-config'
export {IMAGE_TOOLBAR_INTERACTION} from './interaction-config'
import {FloatingToolbarState, type FloatingToolbarOptions} from '../../components/floating-toolbar';
import {storeBlockPosition} from '../../framework/modules/object/block-placement/state'
import {resolveObjectToolbarContentTarget} from '../object-layout/object-toolbar-content-target'
import {getElementVisualRect} from '../../framework/utils/visual-rect'
import {
  BindHotKey,
  BlockObjectLayout,
  closetBlockId,
  DOC_FILE_SERVICE_TOKEN,
  DocFileService,
  DocPlugin,
  EditableBlockComponent,
  EventListen,
  getPositionWithOffset,
  IBlockSnapshot,
  IInlineNodeAttrs,
  isFlowMediaBlock,
  isNativeInputTarget,
  measureObjectPlacement,
  ORIGIN_NO_RECORD,
} from "../../framework";
import {
  DEFAULT_INLINE_IMAGE_WRAP_GAP,
  type InlineImageData,
  INLINE_IMAGE_INTRINSIC_SIZE_EVENT,
} from '../../embeds';
import { UIEventStateContext } from "../../framework";
import { fromEvent, merge, Subject, Subscription, take, takeUntil } from "rxjs";
import { outputToObservable } from "@angular/core/rxjs-interop";
import { IImageToolbarItem, ImageToolbar } from "./widgets/image.toolbar";
import {
  type InlineWrapLayoutValue,
  isInlineWrapLayoutValue,
  resolveInlineWrapToolbarLayout,
  snapInlineWrapLayoutByCenter,
  wrapAttributesForLayoutValue,
} from './widgets/inline-image-layout-options';
import {
  BlockCraftError,
  ErrorCode,
  getImageExt,
  nextTick,
} from "../../global";
import { CsModalService } from "@cses/ui/modal";
import { OverlayRef } from "@angular/cdk/overlay";
import { normalizeImageCrop, type ImageCropInsets } from "@ccc/blockcraft/snapshot-viewer/specs";
import {
  ImageCropController,
  renderCroppedImageBlob,
  type CroppedImageRenderResult,
} from "./image-crop.controller";
import {isSelectionAlive} from "../../framework/modules/selection/liveness";
import {imageBlockSnapshotToInlineParagraph} from "./inline-image-conversion";
import {
  calculateInlineImageSize,
  disableInlineImageWrap,
  enableInlineImageWrap,
  inlineImageSnapshotToBlockSnapshots,
  planInlineImageAnchorMove,
  resolveInlineImageDragPreview,
  resolveInlineImageDeltaAtOffset,
  resolveInlineImageAtOffset,
} from './inline-image-interaction';
import {
  InlineImageDragProxy,
  resolveInlineImageDropTarget,
} from './inline-image-drag';
import {
  InlineImageResizeSession,
} from './inline-image-resize';
import type {
  InlineImageResizeCommit,
  InlineImageResizeSide,
} from './inline-image-resize';
import {InlineImageToolbar} from './widgets/inline-image.toolbar';
import {
  InlineImageResizerComponent,
  type InlineImageResizeHandleEvent,
} from './widgets/inline-image-resizer';
import {
  INLINE_FLOAT_PREVIEW_ATTRIBUTE,
  resolveInlineFloatResizeBoundsRect,
} from '../../framework/block-std/inline/runtime/inline-float-layout';
import {
  ApplicationRef,
  ComponentRef,
  createComponent,
  inputBinding,
  outputBinding,
} from '@angular/core';

interface ActiveInlineImageContext {
  block: EditableBlockComponent;
  blockId: string;
  offset: number;
  shell: HTMLElement;
  frame: HTMLElement;
  image: HTMLImageElement;
  data: InlineImageData;
}

interface InlineImageIntrinsicSizeEventDetail {
  src: string
  width: number
  height: number
}

export interface ImgToolbarPluginOptions extends FloatingToolbarOptions {
  /**
   * 追加到工具栏的自定义按钮
   */
  extraItems?: IImageToolbarItem[];

  /**
   * 自定义按钮点击回调。返回 true 表示已处理。
   */
  onExtraItemClick?: (
    itemName: string,
    block: BlockCraft.IBlockComponents["image"],
    doc: BlockCraft.Doc,
  ) => boolean;
}

export class ImgToolbarPlugin extends DocPlugin {
  override readonly interactionConfigs = [IMAGE_TOOLBAR_INTERACTION]
  override name = "img-toolbar";

  fileService!: DocFileService;

  constructor(private options?: ImgToolbarPluginOptions) {
    super();
    this.toolbarState = new FloatingToolbarState(options);
  }

  readonly toolbarState: FloatingToolbarState;
  get collapsed(): boolean { return this.toolbarState.collapsed(); }
  setCollapsed(collapsed: boolean): void { this.toolbarState.setCollapsed(collapsed); }

  private _sub = new Subscription();
  private _toolbarRef?: OverlayRef;
  private _cropController?: ImageCropController;
  private _activeImageBlock?: BlockCraft.IBlockComponents["image"];
  private _openToolbarTimer?: number;
  private _previewedImageClick?: HTMLImageElement;
  private _previewSeq = 0;
  private _destroyed = false;
  private readonly _croppedBlobCache = new Map<string, CroppedImageRenderResult>();
  private readonly _croppedBlobInFlight = new Map<string, Promise<CroppedImageRenderResult | null>>();

  private _closeToolbar$ = new Subject<void>();
  private _inlineClose$ = new Subject<void>();
  private _inlineToolbarRef?: OverlayRef;
  private _inlineResizerRef?: ComponentRef<InlineImageResizerComponent>;
  private _inlineAppRef?: ApplicationRef;
  private _inlineContext?: ActiveInlineImageContext;
  private _inlineWrapDragCancel?: () => void;
  private _inlineResizeSession?: InlineImageResizeSession;
  private _pendingInlineConversions = new Map<string, Subscription>();

  @BindHotKey(
    {
      key: "Enter",
      shortKey: null,
      shiftKey: null,
      ctrlKey: null,
      altKey: null,
    },
    { flavour: "image" },
  )
  onImageTitleEnter(ctx: UIEventStateContext) {
    if (this.doc.isReadonly) return;

    const state = ctx.get("keyboardState");
    const selection = state.selection;
    // Gap input belongs to InputTransformer, which preserves its before/after
    // side. This shortcut only owns the image/caption editing interaction.
    if (selection.collapsed && selection.anchor.type === "gap") return false;

    ctx.preventDefault();
    const blockId = selection.commonParent;
    const block = this._getLiveBlockById(blockId);
    if (!block) return true;

    const np = this.doc.schemas.createSnapshot("paragraph", []);
    const imgBlock = block.flavour === "caption" ? block.parentBlock! : block;
    if (this.doc.readonlyManager?.isReadonly(imgBlock) ?? this.doc.isReadonly) {
      return true;
    }
    void this.doc
      .chain()
      .insertSnapshots(
        imgBlock.parentId!,
        imgBlock.getIndexOfParent() + (state.raw.ctrlKey ? 0 : 1),
        [np],
      )
      .selectOrSetCursorAtBlock(np.id, true)
      .run();
    return true;
  }

  @EventListen("doubleClick", { flavour: "image" })
  onImageMouseDown(ctx: UIEventStateContext) {
    const evt: MouseEvent = ctx.getDefaultEvent();
    const image = this._resolveImagePreviewTarget(evt.target, true);
    if (!image) return;
    const {block, img} = image;
    // The second click of a double click may already have opened the viewer.
    if (this._previewedImageClick === img) return true;

    this._previewImage(img, block as BlockCraft.IBlockComponents["image"]);
    return true;
  }

  private _openImagePreview(
    el: HTMLImageElement,
    options?: { title?: string; hidden?: () => void },
    view: Window | null = el.ownerDocument.defaultView,
  ): void {
    (this.fileService ?? this.doc.injector.get(DOC_FILE_SERVICE_TOKEN)).previewImg({ el, ...options });
    // Some host viewers initialize lazily on the image's click. Pointer capture
    // can retarget the native click to an absolute image's host instead.
    el.dispatchEvent(
      new MouseEvent("click", {
        bubbles: false,
        cancelable: true,
        view: view ?? window,
      }),
    );
  }

  private _resolveCroppedPreviewTitle(src: string, caption: string | undefined, ext: string): string {
    const trimmedCaption = caption?.trim();
    if (trimmedCaption) return trimmedCaption;
    const rawSegment = src.split(/[?#]/, 1)[0]?.split('/').pop()?.trim() ?? '';
    let decoded = rawSegment;
    try { decoded = decodeURIComponent(rawSegment); } catch { /* keep raw segment */ }
    const stem = decoded.replace(/\.[^./\\]+$/, '').trim();
    return stem ? `${stem}.${ext}` : `image.${ext}`;
  }

  private _getCroppedImageBlob(
    src: string,
    crop: ImageCropInsets,
  ): Promise<CroppedImageRenderResult | null> {
    const key = `${src}|${crop.t},${crop.r},${crop.b},${crop.l}`;
    const cached = this._croppedBlobCache.get(key);
    if (cached) {
      this._croppedBlobCache.delete(key);
      this._croppedBlobCache.set(key, cached);
      return Promise.resolve(cached);
    }
    const pending = this._croppedBlobInFlight.get(key);
    if (pending) return pending;

    const request = renderCroppedImageBlob(src, crop).then(rendered => {
      if (rendered && !this._destroyed) {
        this._croppedBlobCache.set(key, rendered);
        if (this._croppedBlobCache.size > 6) {
          this._croppedBlobCache.delete(this._croppedBlobCache.keys().next().value!);
        }
      }
      return rendered;
    }).finally(() => {
      if (this._croppedBlobInFlight.get(key) === request) {
        this._croppedBlobInFlight.delete(key);
      }
    });
    this._croppedBlobInFlight.set(key, request);
    return request;
  }

  private _previewImage(img: HTMLImageElement, block: BlockCraft.IBlockComponents["image"]): void {
    const seq = ++this._previewSeq;
    const crop = normalizeImageCrop(block.props.crop);
    const src = block.props.src || img.getAttribute("src") || "";
    if (!crop || !src) {
      this._openImagePreview(img);
      return;
    }
    void this._getCroppedImageBlob(src, crop).then(rendered => {
      if (seq !== this._previewSeq || this._destroyed || !img.isConnected) return;
      if (!rendered) {
        this._openImagePreview(img);
        return;
      }
      const blobUrl = URL.createObjectURL(rendered.blob);
      const previewEl = new Image();
      const title = this._resolveCroppedPreviewTitle(src, block.firstChildren?.textContent(), rendered.ext);
      let revoked = false;
      const revoke = () => {
        if (revoked) return;
        revoked = true;
        URL.revokeObjectURL(blobUrl);
      };
      const clearHandlers = () => {
        previewEl.onload = null;
        previewEl.onerror = null;
      };
      previewEl.onload = () => {
        clearHandlers();
        if (seq !== this._previewSeq || this._destroyed || !img.isConnected) {
          revoke();
          return;
        }
        try {
          this._openImagePreview(previewEl, { title, hidden: revoke }, img.ownerDocument.defaultView);
        } catch {
          revoke();
        }
      };
      previewEl.onerror = () => {
        clearHandlers();
        revoke();
        if (seq === this._previewSeq && !this._destroyed && img.isConnected) {
          this._openImagePreview(img);
        }
      };
      previewEl.src = blobUrl;
    });
  }

  private async _downloadImage(block: BlockCraft.IBlockComponents["image"]): Promise<void> {
    const src = block.props.src;
    const baseName = block.firstChildren?.textContent() || String(Date.now());
    const fallbackName = `${baseName}.${getImageExt(src)}`;
    const crop = normalizeImageCrop(block.props.crop);
    if (!crop) {
      await this.fileService.downloadAttachment({ url: src, name: fallbackName });
      return;
    }
    const rendered = await this._getCroppedImageBlob(src, crop);
    if (this._destroyed) return;
    if (!rendered) {
      this.doc.messageService.warn("当前图片受跨域限制，已下载原图");
      await this.fileService.downloadAttachment({ url: src, name: fallbackName });
      return;
    }
    const fileName = `${baseName}.${rendered.ext}`;
    const localUrl = typeof this.fileService.createObjectURL === "function"
      ? this.fileService.createObjectURL(new File([rendered.blob], fileName, { type: rendered.blob.type }))
      : "";
    const usesHostLocal = !!localUrl && this.fileService.isLocalObjectURL(localUrl);
    if (localUrl && !usesHostLocal) this.fileService.removeObjectURL?.(localUrl);

    const downloadUrl = usesHostLocal ? localUrl : URL.createObjectURL(rendered.blob);
    try {
      await this.fileService.downloadAttachment({ url: downloadUrl, name: fileName });
    } finally {
      if (usesHostLocal) this.fileService.removeObjectURL(localUrl);
      else URL.revokeObjectURL(downloadUrl);
    }
  }

  private _resolveImagePreviewTarget(target: EventTarget | null, allowAbsoluteHost = false) {
    if (
      !target ||
      !(target instanceof Element) ||
      target.closest(
        "block-resizer, shape-resizer, .upload-hint, .bc-resource-placeholder",
      )
    ) {
      return;
    }
    if (!this.doc.root.hostElement.contains(target)) return;
    const blockId = closetBlockId(target);
    const block = blockId ? this._getLiveBlockById(blockId) : null;
    if (!block || block.flavour !== "image") return;
    // Absolute-object pointer capture can retarget clicks to the block host.
    // Only that exact host may fall back to its image surface; captions and
    // other descendants must keep their own click behavior.
    const wrapper = target.closest<HTMLElement>(".img-wrapper") ?? (
      allowAbsoluteHost && target === block.hostElement &&
      this.doc.placement.getState(block).mode === "absolute"
        ? block.hostElement.querySelector<HTMLElement>(".img-wrapper")
        : null
    );
    if (!wrapper) return;
    const img = wrapper.querySelector("img");
    if (!img || !img.isConnected) return;

    return {block, img};
  }

  private _bindImageClickPreview(): void {
    const ownerWindow = this.doc.root.hostElement.ownerDocument.defaultView;
    if (!ownerWindow) return;
    let cancelGesture: (() => void) | undefined;
    // Window capture observes the original selection before ObjectDrag's
    // document capture listener clears/reselects an already focused object.
    const subscription = fromEvent<PointerEvent>(ownerWindow, 'pointerdown', {capture: true})
      .pipe(takeUntil(this.doc.onDestroy$))
      .subscribe(start => {
        cancelGesture?.();
        this._previewedImageClick = undefined;
        if (start.button !== 0 || start.isPrimary === false ||
          start.shiftKey || start.altKey || start.ctrlKey || start.metaKey || this.doc.isReadonly) return;
        const selected = this.doc.selection.value;
        if (!selected?.isInSameBlock || selected.firstBlock.flavour !== 'image' ||
          selected.anchor.type !== 'selected' || selected.head.type !== 'selected') return;
        const image = this._resolveImagePreviewTarget(start.target);
        if (!image || selected.firstBlockId !== image.block.id ||
          this.doc.dragController.state !== 'idle' || this.doc.placement.state !== 'idle') return;

        const {block, img} = image;
        let released = false;
        // Match the native drag controllers; keep movement sticky even if
        // the pointer returns to its starting point or moving is disabled.
        const threshold = start.pointerType === 'touch' ? 8 : 4;
        const cleanup = () => {
          ownerWindow.removeEventListener('pointermove', onMove, true);
          ownerWindow.removeEventListener('pointerup', onUp, true);
          ownerWindow.removeEventListener('pointercancel', onCancel, true);
          ownerWindow.removeEventListener('keydown', onKey, true);
          ownerWindow.removeEventListener('blur', cleanup, true);
          ownerWindow.removeEventListener('click', onClick, true);
          dragSubscription.unsubscribe();
          if (cancelGesture === cleanup) cancelGesture = undefined;
        };
        const moved = (event: PointerEvent) =>
          Math.hypot(event.clientX - start.clientX, event.clientY - start.clientY) >= threshold;
        const onMove = (event: PointerEvent) => {
          if (event.pointerId === start.pointerId && moved(event)) cleanup();
        };
        const onUp = (event: PointerEvent) => {
          if (event.pointerId !== start.pointerId) return;
          if (event.button !== 0 || moved(event)) cleanup();
          else released = true;
        };
        const onCancel = (event: PointerEvent) => {
          if (event.pointerId === start.pointerId) cleanup();
        };
        const onKey = (event: KeyboardEvent) => {
          if (event.key === 'Escape') cleanup();
        };
        const onClick = (event: MouseEvent) => {
          cleanup();
          const current = this.doc.selection.value;
          if (!released || event.button !== 0 || this.doc.isReadonly ||
            !current?.isInSameBlock || current.firstBlockId !== block.id ||
            current.anchor.type !== 'selected' || current.head.type !== 'selected' ||
            this._getLiveBlockById(block.id) !== block || !img.isConnected ||
            this._resolveImagePreviewTarget(event.target, true)?.img !== img) return;
          this._previewedImageClick = img;
          this._previewImage(img, block as BlockCraft.IBlockComponents["image"]);
        };
        const dragSubscription = merge(this.doc.dragController.state$, this.doc.placement.state$)
          .subscribe(state => {
            if (state === 'dragging' || state === 'dropping') cancelGesture?.();
          });
        cancelGesture = cleanup;
        ownerWindow.addEventListener('pointermove', onMove, true);
        ownerWindow.addEventListener('pointerup', onUp, true);
        ownerWindow.addEventListener('pointercancel', onCancel, true);
        ownerWindow.addEventListener('keydown', onKey, true);
        ownerWindow.addEventListener('blur', cleanup, true);
        // Native click runs after pointerup has completed selection/drag cleanup.
        ownerWindow.addEventListener('click', onClick, true);
      });
    subscription.add(() => cancelGesture?.());
    this._sub.add(subscription);
  }

  init() {
    this.fileService = this.doc.injector.get(DOC_FILE_SERVICE_TOKEN);
    if (!this.fileService) {
      throw new BlockCraftError(
        ErrorCode.PluginError,
        "AttachmentController requires DocFileService",
      );
    }
    this._cropController = new ImageCropController(
      this.doc,
      this.doc.injector.get(CsModalService, null),
    );
    this._bindImageClickPreview();

    this._sub.add(
      this.doc.placement.registerObjectLayoutAdapter('image', {
        toInline: ({block}) => {
          if (block.flavour !== 'image') return false;
          return this._convertImageBlockToInline(
            block as BlockCraft.IBlockComponents['image'],
          );
        },
      }),
    );

    this._sub.add(
      this.doc.subscribeReadonlyChange((readonly) => {
        if (readonly) {
          this.closeToolbar();
          this.closeInlineToolbar();
        }
      }),
    );

    const stateChange$ = this.doc.readonlyManager?.stateChange$;
    if (stateChange$) {
      this._sub.add(stateChange$.subscribe(() => {
        const inlineContext = this._inlineContext;
        if (inlineContext) {
          const liveInlineBlock = this._getLiveBlockById(inlineContext.blockId);
          if (
            this.doc.isReadonly ||
            !liveInlineBlock ||
            liveInlineBlock !== inlineContext.block ||
            this.doc.readonlyManager.isReadonly(liveInlineBlock)
          ) {
            this.closeInlineToolbar();
          }
        }
        const selection = this.doc.selection.value;
        if (!selection || !isSelectionAlive(selection as any, this.doc)) {
          this.closeToolbar();
          return;
        }
        const firstBlock = selection.firstBlock;
        if ((firstBlock.flavour === "image" && this.doc.readonlyManager.isReadonly(firstBlock)) ||
            (this._activeImageBlock && this.doc.readonlyManager.isReadonly(this._activeImageBlock))) {
          this.clearOpenToolbarTimer();
          this.closeToolbar();
        }
      }));
    }

    this._sub.add(
      fromEvent<MouseEvent>(this.doc.root.hostElement, 'mousedown', {capture: true})
        .pipe(takeUntil(this.doc.onDestroy$))
        .subscribe(event => this._onInlineImageMouseDown(event)),
    );

    this._sub.add(
      fromEvent<PointerEvent>(document, 'pointerdown', {capture: true})
        .pipe(takeUntil(this.doc.onDestroy$))
        .subscribe(event => this._onInlineWrapPointerDown(event)),
    );

    this._sub.add(
      fromEvent<CustomEvent<InlineImageIntrinsicSizeEventDetail>>(
        this.doc.root.hostElement,
        INLINE_IMAGE_INTRINSIC_SIZE_EVENT,
      )
        .pipe(takeUntil(this.doc.onDestroy$))
        .subscribe(event => this._backfillInlineImageSize(event)),
    );

    const syncInlineSelection = (selection: BlockCraft.Selection | null) => {
      const inline = this._inlineContext;
      if (!inline) return;
      if (
        !selection ||
        !selection.isInSameBlock ||
        selection.firstBlockId !== inline.blockId ||
        selection.start.type !== 'text' ||
        selection.end.type !== 'text' ||
        selection.start.offset !== inline.offset ||
        selection.end.offset !== inline.offset + 1
      ) {
        this.closeInlineToolbar();
      }
    };

    const syncToolbar = (selection: BlockCraft.Selection | null) => {
      const imgBlock = this.resolveImageToolbarBlock(selection);
      if (!imgBlock || !this.isImageToolbarAllowed(imgBlock)) {
        this.clearOpenToolbarTimer();
        this._toolbarRef && this.closeToolbar();
        return;
      }

      if (this.doc.readonlyManager.isReadonly(imgBlock)) {
        this._toolbarRef && this.closeToolbar();
        return;
      }
      if (this._toolbarRef && this._activeImageBlock === imgBlock) {
        this.clearOpenToolbarTimer();
        return;
      }
      this.closeToolbar();
      this.clearOpenToolbarTimer();
      this._openToolbarTimer = setTimeout(() => {
        this._openToolbarTimer = undefined;
        if (!this.isImageToolbarAllowed(imgBlock) || this.doc.isReadonly || this.doc.readonlyManager.isReadonly(imgBlock)) {
          this.closeToolbar();
          return;
        }

        if (this._toolbarRef) return;
        if (!this._isBlockAlive(imgBlock)) return;
        if (this.resolveImageToolbarBlock(this.doc.selection.value)?.id !== imgBlock.id) {
          return;
        }

        const imgEle = imgBlock.hostElement.querySelector("img");
        if (!imgEle || !imgEle.isConnected) return;
        const { overlayRef, componentRef, updatePosition } =
          this.doc.overlayService.createConnectedOverlay<ImageToolbar>(
            {
              target: imgEle,
              origin: imgBlock.hostElement.querySelector<HTMLElement>("shape-resizer") ?? imgEle,
              getOriginRect: () => this.imageToolbarOriginRect(imgBlock, imgEle),
              positions: [
                getPositionWithOffset("right-top", 6, 0),
                getPositionWithOffset("left-top", 6, 0),
              ],
              fitToAvailableSpace: false,
              clampTo: this.doc.scrollContainer ?? undefined,
              component: ImageToolbar,
            },
            this._closeToolbar$,
            this.closeToolbar,
          );

        this._toolbarRef = overlayRef;
        this._activeImageBlock = imgBlock as
          BlockCraft.IBlockComponents["image"];
        componentRef.setInput("imgBlock", imgBlock);
        componentRef.setInput("toolbarState", this.toolbarState);
        componentRef.setInput("cropAvailable", this._cropController?.hasModalService ?? false);
        const positionToolbar = positionObjectToolbar({overlayRef, updatePosition, origin: imgEle,
          getOriginRect: () => this.imageToolbarOriginRect(imgBlock, imgEle),
          boundary: this.doc.scrollContainer ?? undefined, close$: this._closeToolbar$, gap: 6});

        if (this.options?.extraItems?.length) {
          componentRef.setInput("extraItems", this.options.extraItems);
        }

        imgBlock.onPropsChange
          .pipe(takeUntil(this._closeToolbar$))
          .subscribe((v) => {
            componentRef?.instance.cdr.markForCheck();
            nextTick().then(() => {
              if (this._toolbarRef === overlayRef) positionToolbar();
            });
          });

        outputToObservable(componentRef.instance.onItemClicked)
          .pipe(takeUntil(this._closeToolbar$))
          .subscribe((v) => {
            if (v.disabled) return;
            if (!this._isBlockAlive(imgBlock)) {
              this.closeToolbar();
              return;
            }
            if (this.doc.readonlyManager.isReadonly(imgBlock) && v.name !== "download") {
              this.closeToolbar();
              return;
            }
            switch (v.name) {
              case "align":
                if (this.doc.placement.getState(imgBlock).mode === 'absolute') break;
                imgBlock.updateProps({
                  align: v.value,
                });
                break;
              case "object-layout":
                if (!this.doc.placement.supportsObjectLayout(imgBlock, isInlineWrapLayoutValue(v.value) ? 'inline' : v.value)) break;
                if (isInlineWrapLayoutValue(v.value)) {
                  this._convertImageBlockToInline(
                    imgBlock as BlockCraft.IBlockComponents['image'],
                    v.value === 'wrap' ? true : v.value,
                  );
                } else if (
                  v.value === 'inline' ||
                  v.value === 'top-bottom' ||
                  v.value === 'under' ||
                  v.value === 'over'
                ) {
                  this.doc.placement.setObjectLayout(imgBlock, v.value);
                  if (v.value !== 'inline') this.closeToolbar();
                }
                break;
              case "move-forward":
                this.doc.placement.moveForward(imgBlock);
                componentRef.instance.cdr.markForCheck();
                break;
              case "move-backward":
                this.doc.placement.moveBackward(imgBlock);
                componentRef.instance.cdr.markForCheck();
                break;
              case "caption":
                if (this.doc.placement.getState(imgBlock).mode === 'absolute') break;
                if (imgBlock.childrenLength) {
                  this.doc.crud.deleteBlocks(imgBlock.id, 0, 1, true);
                } else {
                  const title = this.doc.schemas.createSnapshot("caption", []);
                  void this.doc
                    .chain()
                    .insertSnapshots(imgBlock.id, 0, [title])
                    .selectOrSetCursorAtBlock(title.id, true)
                    .run();
                }
                break;
              case "crop":
                this.closeToolbar();
                this._cropController?.open(imgBlock as BlockCraft.IBlockComponents["image"]);
                break;
              case "change":
                break;
              case "download":
                void this._downloadImage(imgBlock as BlockCraft.IBlockComponents["image"]).catch(() => undefined);
                break;
              case "copy-url":
                this.doc.clipboard
                  .copyText(imgBlock.props.src)
                  .then(() => {
                    this.doc.messageService.success("图片链接已复制到剪贴板");
                  });
                break;
              default:
                this.options?.onExtraItemClick?.(
                  v.name,
                  imgBlock as BlockCraft.IBlockComponents["image"],
                  this.doc,
                );
                break;
            }
          });

        const dragSub = merge(
          this.doc.dragController.state$,
          this.doc.placement.state$,
        )
          .pipe(takeUntil(this._closeToolbar$))
          .subscribe(state => {
            if (state === 'dragging') {
              this._closeToolbar$.next();
              dragSub.unsubscribe();
            }
          });

        this.doc.selection.nextChangeObserve()
          .pipe(takeUntil(this._closeToolbar$))
          .subscribe(() => {
            if (resolveObjectToolbarContentTarget(this.doc, this.doc.selection.value, this.doc.interaction?.get(IMAGE_TOOLBAR_INTERACTION).contentSelection ?? false) !== imgBlock.id) {
              this._closeToolbar$.next();
            }
          });

        imgBlock.onDestroy$
          .pipe(takeUntil(this._closeToolbar$))
          .subscribe(() => {
            this._closeToolbar$.next();
          });
      }, 200);
    };
    this._sub.add(this.doc.selection.selectionChange$.subscribe(selection => {
      syncInlineSelection(selection);
      syncToolbar(selection);
    }));
    if (this.doc.interaction) {
      this._sub.add(this.doc.interaction.policyChanges$.subscribe(() => {
        this._syncInlineImageControls();
        syncToolbar(this.doc.selection.value);
      }));
    }
  }

  private get toolbarEnabled(): boolean {
    return this.doc.interaction?.get(IMAGE_TOOLBAR_INTERACTION).enabled !== false;
  }

  private get flowMediaControlsEnabled(): boolean {
    return this.doc.interaction?.policy.native.flowMediaControls !== false;
  }

  private isImageToolbarAllowed(imgBlock: BlockCraft.IBlockComponents['image']): boolean {
    // Floating and grouped images belong to the layout layer; keep them quiet
    // when layout controls are hidden (e.g. focus/immersive mode).
    return this.toolbarEnabled && (
      this.doc.interaction?.policy.native.layoutControls !== false ||
      isFlowMediaBlock(this.doc, imgBlock)
    );
  }

  private resolveImageToolbarBlock(selection: BlockCraft.Selection | null): BlockCraft.IBlockComponents['image'] | null {
    if (this.doc.isReadonly || !selection || !isSelectionAlive(selection as any, this.doc)) return null;
    if (selection.isInSameBlock && selection.firstBlock.flavour === 'image' &&
        selection.anchor.type === 'selected' && selection.head.type === 'selected') {
      return selection.firstBlock as BlockCraft.IBlockComponents['image'];
    }
    const id = resolveObjectToolbarContentTarget(this.doc, selection, this.doc.interaction?.get(IMAGE_TOOLBAR_INTERACTION).contentSelection ?? false);
    const block = id ? this._getLiveBlockById(id) : null;
    return block?.flavour === 'image' ? block as BlockCraft.IBlockComponents['image'] : null;
  }

  private imageToolbarOriginRect(
    block: BlockCraft.BlockComponent,
    image: HTMLImageElement,
  ): DOMRect {
    const frame = block.hostElement.querySelector<HTMLElement>('.shape-resizer__frame');
    const rect = frame ? getElementVisualRect(frame) : undefined;
    if (!frame || !rect?.width || !rect.height) return getElementVisualRect(image);
    let left = rect.left;
    let right = rect.right;
    // The resizer host is a paint-invalidation box, including invisible reserve.
    // Side toolbars follow the visible frame top and clear only real controls.
    for (const control of Array.from(frame.querySelectorAll<HTMLElement>('.shape-resizer__handle, .shape-resizer__rotate'))) {
      const bounds = getElementVisualRect(control);
      if (!bounds.width || !bounds.height) continue;
      left = Math.min(left, bounds.left);
      right = Math.max(right, bounds.right);
    }
    return new DOMRect(left, rect.top, right - left, rect.height);
  }

  closeToolbar = () => {
    this.clearOpenToolbarTimer();
    this._closeToolbar$.next();
    this._toolbarRef?.dispose();
    this._toolbarRef = undefined;
    this._activeImageBlock = undefined;
  };

  closeInlineToolbar = () => {
    this._disposeInlineImageResizer();
    this._disposeInlineImageToolbarOverlay();
    this._inlineContext?.shell.classList.remove('bc-inline-image-shell--selected');
    this._inlineContext = undefined;
  };

  private _disposeInlineImageResizer(): void {
    this._inlineWrapDragCancel?.();
    const resizeSession = this._inlineResizeSession;
    this._inlineResizeSession = undefined;
    resizeSession?.cancel();

    const resizerRef = this._inlineResizerRef;
    const appRef = this._inlineAppRef;
    this._inlineResizerRef = undefined;
    this._inlineAppRef = undefined;
    if (resizerRef) {
      try { appRef?.detachView(resizerRef.hostView); } catch {}
      resizerRef.destroy();
    }
  }

  private _disposeInlineImageToolbarOverlay(): void {
    const overlayRef = this._inlineToolbarRef;
    this._inlineToolbarRef = undefined;
    this._inlineClose$.next();
    overlayRef?.dispose();
  }

  private _visualToLayout(value: number): number {
    return this.doc.viewScale?.visualToLayout(value) ?? value;
  }

  private _syncInlineImageControls(liveData?: InlineImageData): void {
    const context = this._inlineContext;
    if (!context) return;
    if (!this.flowMediaControlsEnabled && !this.toolbarEnabled) {
      this.closeInlineToolbar();
      return;
    }
    const live = liveData ?? this._resolveLiveInlineImage(context);
    if (!live) {
      this.closeInlineToolbar();
      return;
    }
    if (!this.flowMediaControlsEnabled) {
      this._disposeInlineImageResizer();
    } else if (!this._inlineResizerRef) {
      this._mountInlineImageResizer(context);
    }
    if (!this.toolbarEnabled) {
      this._disposeInlineImageToolbarOverlay();
    } else if (!this._inlineToolbarRef) {
      this._openInlineImageToolbar(context, live);
    }
  }

  private _mountInlineImageResizer(context: ActiveInlineImageContext): void {
    const appRef = this.doc.injector.get(ApplicationRef);
    const resizerRef = createComponent(InlineImageResizerComponent, {
      environmentInjector: appRef.injector,
      elementInjector: this.doc.injector,
      bindings: [
        inputBinding('container', () => context.frame),
        outputBinding<InlineImageResizeHandleEvent>('handlePointerDown', ({event: pointerEvent, side}) => {
          this._startInlineImageResize(context, pointerEvent, side);
        }),
      ],
    });
    this._inlineAppRef = appRef;
    this._inlineResizerRef = resizerRef;
    appRef.attachView(resizerRef.hostView);
    context.frame.appendChild(resizerRef.location.nativeElement);
    resizerRef.changeDetectorRef.detectChanges();
  }

  private _openInlineImageToolbar(
    context: ActiveInlineImageContext,
    data: InlineImageData,
  ): void {
    const rect = context.frame.getBoundingClientRect();
    const size = calculateInlineImageSize(
      data.width ?? this._visualToLayout(rect.width),
      data,
      {
        naturalWidth: context.image.naturalWidth,
        naturalHeight: context.image.naturalHeight,
        renderedWidth: this._visualToLayout(rect.width),
        renderedHeight: this._visualToLayout(rect.height),
      },
    );
    const {overlayRef, componentRef} =
      this.doc.overlayService.createConnectedOverlay<InlineImageToolbar>({
        target: context.frame,
        positions: [
          getPositionWithOffset('top-center', 0, 8),
          getPositionWithOffset('bottom-center', 0, 8),
        ],
        component: InlineImageToolbar,
      }, this._inlineClose$, () => {
        if (this._inlineToolbarRef) {
          this.closeInlineToolbar();
        }
      });
    this._inlineToolbarRef = overlayRef;
    componentRef.setInput('width', size.width);
    componentRef.setInput('height', size.height);
    componentRef.setInput('layout', resolveInlineWrapToolbarLayout(data));
    outputToObservable(componentRef.instance.onItemClicked)
      .pipe(takeUntil(this._inlineClose$))
      .subscribe(item => {
        if (item.name === 'object-layout') {
          if (isInlineWrapLayoutValue(item.value)) {
            this._setInlineImageWrap(context, item.value);
            return;
          }
          if (item.value === 'inline') {
            if (data.wrap) this._setInlineImageWrap(context, false);
            return;
          }
          if (
            item.value === 'top-bottom' ||
            item.value === 'under' ||
            item.value === 'over'
          ) {
            this._convertInlineImageToBlock(context, item.value);
          }
          return;
        }
      });
  }

  private _onInlineImageMouseDown(event: MouseEvent) {
    if (event.button !== 0) return;
    this._activateInlineImage(event);
  }

  private _activateInlineImage(
    event: MouseEvent,
    wrapOnly = false,
  ): ActiveInlineImageContext | undefined {
    const target = event.target;
    if (!(target instanceof Element)) return;
    const shell = target.closest<HTMLElement>('.bc-inline-image-shell[data-bc-inline-image]');
    if (!shell || !this.doc.root.hostElement.contains(shell)) {
      this.closeInlineToolbar();
      return;
    }
    if (isNativeInputTarget(target)) return;

    const blockId = closetBlockId(shell);
    if (!blockId) return;
    const block = this._getLiveBlockById(blockId);
    if (
      !block ||
      !this.doc.isEditable(block)
    ) {
      this.closeInlineToolbar();
      return;
    }

    const editable = block as EditableBlockComponent;
    let offset: number;
    try {
      offset = editable.runtime.domPointToModel(shell, 0);
    } catch {
      return;
    }
    const data = resolveInlineImageAtOffset(editable.textDeltas(), offset);
    const frame = shell.querySelector<HTMLElement>('.bc-inline-image-frame');
    const image = shell.querySelector<HTMLImageElement>('img.bc-inline-image');
    if (!data || !frame || !image || (wrapOnly && !data.wrap)) return;

    event.preventDefault();
    event.stopPropagation();
    // The shell's contenteditable=false wrapper prevents the browser from
    // creating a useful native selection, and preventDefault above deliberately
    // suppresses its fallback caret placement. Select the one-character Embed
    // through SelectionManager so the canonical model selection and DOM Range
    // move together; copy/cut can then operate on the image delta.
    try {
      editable.setInlineRange(offset, 1);
    } catch {
      this.closeInlineToolbar();
      return;
    }
    if (
      this.doc.isReadonly ||
      this.doc.readonlyManager.isReadonly(block) ||
      (!this.flowMediaControlsEnabled && !this.toolbarEnabled)
    ) {
      this.closeInlineToolbar();
      return;
    }
    // A repeated click must still restore the Embed selection, but does not
    // need to tear down and rebuild the already connected controls.
    const alreadyActive =
      this._inlineContext?.shell === shell &&
      this._inlineContext.offset === offset;
    if (!alreadyActive) {
      this.closeToolbar();
      this.closeInlineToolbar();
      this._inlineContext = {
        block: editable,
        blockId,
        offset,
        shell,
        frame,
        image,
        data,
      };
      shell.classList.add('bc-inline-image-shell--selected');
    }
    this._syncInlineImageControls(data);
    return this._inlineContext;
  }

  private _resolveLiveInlineImage(
    context: ActiveInlineImageContext,
  ): InlineImageData | null {
    const liveBlock = this._getLiveBlockById(context.blockId);
    if (
      this.doc.isReadonly ||
      liveBlock !== context.block ||
      !this.doc.isEditable(liveBlock) ||
      this.doc.readonlyManager.isReadonly(liveBlock)
    ) {
      return null;
    }
    return resolveInlineImageAtOffset(
      context.block.textDeltas(),
      context.offset,
      context.data.src,
    );
  }

  private _setInlineImageWrap(
    context: ActiveInlineImageContext,
    mode: InlineWrapLayoutValue | 'wrap' | false,
  ): void {
    const current = this._resolveLiveInlineImage(context);
    if (!current) {
      this.closeInlineToolbar();
      return;
    }

    let attributes: ReturnType<typeof wrapAttributesForLayoutValue> |
      ReturnType<typeof disableInlineImageWrap>;
    if (mode) {
      const resolvedMode: InlineWrapLayoutValue = mode === 'wrap'
        ? (() => {
            const ownerRect = context.block.containerElement.getBoundingClientRect();
            const frameRect = context.frame.getBoundingClientRect();
            return snapInlineWrapLayoutByCenter(
              frameRect.left + frameRect.width / 2,
              ownerRect.left,
              ownerRect.width,
            );
          })()
        : mode;
      attributes = wrapAttributesForLayoutValue(
        resolvedMode,
        current.gap ?? DEFAULT_INLINE_IMAGE_WRAP_GAP,
      );
    } else {
      attributes = disableInlineImageWrap();
    }

    this.closeInlineToolbar();
    this.doc.crud.transact(() => {
      context.block.formatText(
        context.offset,
        1,
        attributes as unknown as IInlineNodeAttrs,
      );
    });
  }

  private _onInlineWrapPointerDown(event: PointerEvent): void {
    if (
      !this.flowMediaControlsEnabled ||
      event.button !== 0 ||
      event.isPrimary === false ||
      this.doc.isReadonly ||
      this.doc.event.status.isComposing
    ) {
      return;
    }
    const target = event.target;
    if (
      !(target instanceof Element) ||
      target.closest('block-resizer, [data-bc-inline-image-resizer]')
    ) return;
    const frame = target.closest<HTMLElement>('.bc-inline-image-frame');
    if (!frame || !this.doc.root.hostElement.contains(frame)) return;
    // Pointer capture runs before compatibility mousedown. Activate the same
    // model Embed here so the first gesture can use the existing drag path.
    const context = this._activateInlineImage(event, true);
    if (!context || frame !== context.frame) return;
    const current = this._resolveLiveInlineImage(context);
    if (!current?.wrap) return;

    const frameRect = frame.getBoundingClientRect();
    if (frameRect.width <= 0 || frameRect.height <= 0) return;

    event.preventDefault();
    event.stopPropagation();
    this._inlineWrapDragCancel?.();
    context.shell.setAttribute(INLINE_FLOAT_PREVIEW_ATTRIBUTE, '');
    const releaseLayoutFreeze =
      context.block.runtime.acquireFloatLayoutFreeze?.() ?? (() => undefined);
    let releaseViewLease: () => void = () => undefined;
    try {
      releaseViewLease = this.doc.virtualization.acquireBlockViewLease([
        context.blockId,
      ]);
    } catch {
      context.shell.removeAttribute(INLINE_FLOAT_PREVIEW_ATTRIBUTE);
      releaseLayoutFreeze();
      return;
    }

    let proxy: InlineImageDragProxy;
    try {
      proxy = new InlineImageDragProxy(
        frame,
        frameRect,
        event.clientX,
        event.clientY,
      );
    } catch {
      context.shell.removeAttribute(INLINE_FLOAT_PREVIEW_ATTRIBUTE);
      releaseViewLease();
      releaseLayoutFreeze();
      return;
    }

    const pointerId = event.pointerId;
    const startClientX = event.clientX;
    const startClientY = event.clientY;
    let moved = false;
    let cleaned = false;
    let released = false;
    const toolbarElement = this._inlineToolbarRef?.overlayElement;
    const toolbarVisibility = toolbarElement?.style.visibility ?? '';

    const cleanup = () => {
      if (cleaned) return;
      cleaned = true;
      window.removeEventListener('pointermove', onPointerMove, true);
      window.removeEventListener('pointerup', onPointerUp, true);
      window.removeEventListener('pointercancel', onPointerCancel, true);
      window.removeEventListener('blur', onBlur, true);
      document.removeEventListener('keydown', onKeyDown, true);
      document.removeEventListener('selectstart', onSelectStart, true);
      context.shell.removeAttribute(INLINE_FLOAT_PREVIEW_ATTRIBUTE);
      context.shell.removeAttribute('data-bc-inline-image-dragging');
      if (toolbarElement) toolbarElement.style.visibility = toolbarVisibility;
      proxy.destroy();
      try {
        if (frame.hasPointerCapture(pointerId)) {
          frame.releasePointerCapture(pointerId);
        }
      } catch {}
      if (this._inlineWrapDragCancel === cancel) {
        this._inlineWrapDragCancel = undefined;
      }
    };
    const releaseDragResources = () => {
      if (released) return;
      released = true;
      try {
        releaseViewLease();
      } catch (error) {
        this.doc.logger.warn('inlineImageDragViewLeaseReleaseError: ', error);
      }
      try {
        releaseLayoutFreeze();
      } catch (error) {
        this.doc.logger.warn('inlineImageDragLayoutFreezeReleaseError: ', error);
      }
    };
    const cancel = () => {
      cleanup();
      releaseDragResources();
    };
    const onPointerMove = (moveEvent: PointerEvent) => {
      if (moveEvent.pointerId !== pointerId) return;
      moveEvent.preventDefault();
      // The same threshold owns both the visible drag state and the commit.
      // Click jitter while opening/switching the toolbar must not move anchors.
      if (!moved) {
        moved = Math.hypot(
          moveEvent.clientX - startClientX,
          moveEvent.clientY - startClientY,
        ) >= 5;
        if (!moved) return;
        context.shell.setAttribute('data-bc-inline-image-dragging', '');
        if (toolbarElement) toolbarElement.style.visibility = 'hidden';
      }
      proxy.move(moveEvent.clientX, moveEvent.clientY);
    };
    const onPointerUp = (upEvent: PointerEvent) => {
      if (upEvent.pointerId !== pointerId) return;
      moved = moved || Math.hypot(
        upEvent.clientX - startClientX,
        upEvent.clientY - startClientY,
      ) >= 5;
      if (moved) proxy.move(upEvent.clientX, upEvent.clientY);
      const proxyPosition = proxy.position();
      cleanup();
      if (!moved) {
        releaseDragResources();
        return;
      }
      const live = this._resolveLiveInlineImage(context);
      const sourceDelta = resolveInlineImageDeltaAtOffset(
        context.block.textDeltas(),
        context.offset,
        context.data.src,
      );
      let target = resolveInlineImageDropTarget(
        this.doc,
        upEvent.clientX,
        upEvent.clientY,
      );
      if (!live?.wrap || !sourceDelta) {
        this.closeInlineToolbar();
        releaseDragResources();
        return;
      }
      if (!target) {
        releaseDragResources();
        return;
      }

      const targetRect = target.block.containerElement.getBoundingClientRect();
      const targetWidth = target.block.containerElement.clientWidth ||
        this._visualToLayout(targetRect.width);
      if (targetWidth <= 0) {
        releaseDragResources();
        return;
      }
      if (
        target.block === context.block &&
        Math.abs(proxyPosition.top - frameRect.top) < 4
      ) {
        target = {...target, offset: context.offset};
      }
      const snappedLayout = snapInlineWrapLayoutByCenter(
        proxyPosition.left + frameRect.width / 2,
        targetRect.left,
        targetRect.width,
      );
      const snappedWrap = wrapAttributesForLayoutValue(snappedLayout, live.gap);
      const plan = planInlineImageAnchorMove({
        sourceBlockId: context.blockId,
        sourceOffset: context.offset,
        sourceLength: context.block.textLength,
        targetBlockId: target.block.id,
        targetOffset: target.offset,
        targetLength: target.block.textLength,
        delta: sourceDelta,
        normalizedX: snappedWrap.x,
        side: snappedWrap.side,
      });
      this.closeInlineToolbar();
      try {
        if (plan.kind !== 'noop') {
          const applyMove = () => this.doc.crud.transact(() => {
            this.doc.crud.applyTextDelta(
              context.blockId,
              plan.sourceOperations,
            );
            if (plan.kind === 'cross-block') {
              this.doc.crud.applyTextDelta(
                target.block.id,
                plan.targetOperations,
              );
            }
          });
          if (this.doc.revisions?.isTracking) {
            this.doc.revisions.runWithoutTracking(applyMove);
          } else {
            applyMove();
          }
        }
      } finally {
        releaseDragResources();
      }
    };
    const onPointerCancel = (cancelEvent?: PointerEvent) => {
      if (cancelEvent && cancelEvent.pointerId !== pointerId) return;
      cancel();
    };
    const onBlur = () => cancel();
    const onKeyDown = (keyEvent: KeyboardEvent) => {
      if (keyEvent.key !== 'Escape') return;
      keyEvent.preventDefault();
      cancel();
    };
    const onSelectStart = (selectEvent: Event) => selectEvent.preventDefault();

    this._inlineWrapDragCancel = cancel;
    window.addEventListener('pointermove', onPointerMove, {
      capture: true,
      passive: false,
    });
    window.addEventListener('pointerup', onPointerUp, true);
    window.addEventListener('pointercancel', onPointerCancel, true);
    window.addEventListener('blur', onBlur, true);
    document.addEventListener('keydown', onKeyDown, true);
    document.addEventListener('selectstart', onSelectStart, true);
    try { frame.setPointerCapture(pointerId); } catch {}
  }

  private _startInlineImageResize(
    context: ActiveInlineImageContext,
    event: PointerEvent,
    side: InlineImageResizeSide,
  ): void {
    if (
      !this.flowMediaControlsEnabled ||
      event.button !== 0 ||
      event.isPrimary === false ||
      this.doc.isReadonly ||
      this.doc.event.status.isComposing ||
      this._inlineContext !== context ||
      !context.frame.isConnected ||
      !context.block.containerElement.isConnected
    ) {
      return;
    }
    const current = this._resolveLiveInlineImage(context);
    if (!current) {
      this.closeInlineToolbar();
      return;
    }

    const frameRect = context.frame.getBoundingClientRect();
    if (frameRect.width <= 0 || frameRect.height <= 0) return;
    const startSize = calculateInlineImageSize(
      current.width ?? frameRect.width,
      current,
      {
        naturalWidth: context.image.naturalWidth,
        naturalHeight: context.image.naturalHeight,
        renderedWidth: frameRect.width,
        renderedHeight: frameRect.height,
      },
    );
    const aspectRatio = startSize.width / startSize.height;

    event.preventDefault();
    event.stopPropagation();
    this._inlineWrapDragCancel?.();
    this._inlineResizeSession?.cancel();
    let session: InlineImageResizeSession | undefined;
    try {
      session = new InlineImageResizeSession({
        event,
        side,
        frame: context.frame,
        bounds: context.block.containerElement,
        boundsRect: resolveInlineFloatResizeBoundsRect(
          context.block.containerElement,
          current,
          this.doc.viewScale,
        ),
        aspectRatio,
        acquireLayoutFreeze: () =>
          context.block.runtime.acquireFloatLayoutFreeze?.() ??
          (() => undefined),
        acquireViewLease: () =>
          this.doc.virtualization.acquireBlockViewLease([context.blockId]),
        onCommit: result => {
          this._commitInlineImageResize(context, result);
        },
        onFinish: () => {
          if (session && this._inlineResizeSession === session) {
            this._inlineResizeSession = undefined;
          }
        },
        onError: error => {
          this.doc.logger.warn('inlineImageResizeError: ', error);
        },
      });
      this._inlineResizeSession = session;
    } catch (error) {
      this.doc.logger.warn('inlineImageResizeStartError: ', error);
    }
  }

  private _commitInlineImageResize(
    context: ActiveInlineImageContext,
    result: InlineImageResizeCommit,
  ) {
    const current = this._resolveLiveInlineImage(context);
    if (!current) {
      this.closeInlineToolbar();
      return;
    }

    const rect = context.frame.getBoundingClientRect();
    const size = calculateInlineImageSize(
      this._visualToLayout(result.width),
      current,
      {
        naturalWidth: context.image.naturalWidth,
        naturalHeight: context.image.naturalHeight,
        renderedWidth: this._visualToLayout(rect.width),
        renderedHeight: this._visualToLayout(rect.height),
      },
    );
    let attributes: {width: number; height: number} &
      Partial<ReturnType<typeof wrapAttributesForLayoutValue>> = size;
    if (current.wrap) {
      const currentLayout = resolveInlineWrapToolbarLayout(current);
      attributes = {
        ...size,
        ...wrapAttributesForLayoutValue(
          currentLayout === 'inline' ? 'wrap-left' : currentLayout,
          current.gap,
        ),
      };
    }
    this.closeInlineToolbar();
    context.block.formatText(
      context.offset,
      1,
      attributes as unknown as IInlineNodeAttrs,
    );
  }

  private _backfillInlineImageSize(
    event: CustomEvent<InlineImageIntrinsicSizeEventDetail>,
  ): void {
    if (this.doc.isReadonly) return
    const target = event.target
    const {src, width, height} = event.detail
    if (
      !(target instanceof HTMLElement) ||
      !target.matches('.bc-inline-image-shell[data-bc-inline-image]') ||
      !src ||
      !Number.isFinite(width) ||
      !Number.isFinite(height) ||
      width <= 0 ||
      height <= 0
    ) {
      return
    }

    const blockId = closetBlockId(target)
    if (!blockId) return
    const block = this._getLiveBlockById(blockId)
    if (
      !block ||
      !this.doc.isEditable(block) ||
      this.doc.readonlyManager.isReadonly(block)
    ) {
      return
    }

    let offset: number
    try {
      offset = block.runtime.domPointToModel(target, 0)
    } catch {
      return
    }
    const current = resolveInlineImageAtOffset(block.textDeltas(), offset, src)
    if (!current || (current.width != null && current.height != null)) return

    const attributes = {
      ...(current.width == null ? {width} : {}),
      ...(current.height == null ? {height} : {}),
    }
    const applyIntrinsicSize = () => this.doc.crud.transact(() => {
      block.formatText(offset, 1, attributes)
    }, ORIGIN_NO_RECORD)
    if (this.doc.revisions?.isTracking) {
      this.doc.revisions.runWithoutTracking(applyIntrinsicSize)
    } else {
      applyIntrinsicSize()
    }
  }

  private _convertInlineImageToBlock(
    context: ActiveInlineImageContext,
    layout: Exclude<BlockObjectLayout, 'inline'>,
  ) {
    const current = this._resolveLiveInlineImage(context);
    if (!current) {
      this.closeInlineToolbar();
      return;
    }

    const parentId = this.doc.model.getParentId(context.blockId);
    if (
      !parentId ||
      !this.doc.canInsertChild(parentId, 'image')
    ) {
      this.doc.messageService.warn('当前位置不支持图片块');
      return;
    }
    const snapshot = this.doc.model.toSnapshot(context.blockId);
    if (!snapshot) {
      this.closeInlineToolbar();
      return;
    }
    const result = inlineImageSnapshotToBlockSnapshots(snapshot, context.offset);
    if (!result) {
      this.closeInlineToolbar();
      return;
    }

    if (layout === 'under' || layout === 'over') {
      let targetContainer = context.block.hostElement.parentElement;
      try {
        const parentBlock = this.doc.getBlockById(parentId);
        targetContainer =
          parentBlock.childrenRenderRef?.containerElement ??
          targetContainer;
      } catch {}
      if (!targetContainer) {
        this.doc.messageService.warn('无法确定图片块的定位容器');
        return;
      }
      const measured = measureObjectPlacement(
        context.image,
        targetContainer,
        layout,
      );
      result.image.props = {
        ...result.image.props,
        position: storeBlockPosition({x: measured.x, y: measured.y}),
        ...(layout === 'under' ? {placementLayer: 'under'} : {}),
      };
    }

    this.closeInlineToolbar();
    void this.doc.chain()
      .replaceWithSnapshots(context.blockId, result.snapshots)
      .selectOrSetCursorAtBlock(result.image.id, true)
      .run();
  }

  private _convertImageBlockToInline(
    imgBlock: BlockCraft.IBlockComponents['image'],
    wrap: boolean | InlineWrapLayoutValue = false,
  ): boolean {
    if (
      !this._isBlockAlive(imgBlock) ||
      this.doc.isReadonly ||
      this.doc.readonlyManager.isReadonly(imgBlock)
    ) {
      this.closeToolbar();
      return false;
    }
    const current = this.doc.model.toSnapshot(imgBlock.id);
    if (!current) {
      this.closeToolbar();
      return false;
    }
    const src = current.props['src'];
    if (
      typeof src === 'string' &&
      this.fileService.isLocalObjectURL(src)
    ) {
      this._deferImageBlockToInline(imgBlock, wrap);
      return true;
    }
    return this._commitImageBlockToInline(imgBlock, current, wrap);
  }

  private _deferImageBlockToInline(
    imgBlock: BlockCraft.IBlockComponents['image'],
    wrap: boolean | InlineWrapLayoutValue,
  ) {
    if (this._pendingInlineConversions.has(imgBlock.id)) {
      this.closeToolbar();
      return;
    }

    this.closeToolbar();
    const wrapLabel = wrap === 'wrap-right'
      ? '右环绕'
      : wrap
        ? '左环绕'
        : '嵌入型';
    this.doc.messageService.warn(`图片正在上传，完成后将自动转为${wrapLabel}`);
    const pending = imgBlock.onPropsChange
      .pipe(
        takeUntil(imgBlock.onDestroy$),
        takeUntil(this.doc.onDestroy$),
      )
      .subscribe(() => {
        if (!this._isBlockAlive(imgBlock)) return;
        const current = this.doc.model.toSnapshot(imgBlock.id);
        const src = current?.props['src'];
        if (
          typeof src === 'string' &&
          this.fileService.isLocalObjectURL(src)
        ) {
          return;
        }

        pending.unsubscribe();
        if (typeof src !== 'string' || !src.trim()) {
          this.doc.messageService.warn(`图片上传失败，未转换为${wrapLabel}`);
          return;
        }
        this._convertImageBlockToInline(imgBlock, wrap);
      });

    this._pendingInlineConversions.set(imgBlock.id, pending);
    pending.add(() => {
      if (this._pendingInlineConversions.get(imgBlock.id) === pending) {
        this._pendingInlineConversions.delete(imgBlock.id);
      }
    });
    this._sub.add(pending);
  }

  private _commitImageBlockToInline(
    imgBlock: BlockCraft.IBlockComponents['image'],
    current: IBlockSnapshot,
    wrap: boolean | InlineWrapLayoutValue,
  ): boolean {
    const dimensions = this.doc.objectSizing?.resolve(
      current.flavour,
      current.props,
    );
    const inlineSource = dimensions
      ? {
          ...current,
          props: {
            ...current.props,
            width: dimensions.width,
            height: dimensions.height,
          },
        }
      : current;
    const placement = this.doc.placement.getState(imgBlock);
    const placementWidth = imgBlock.hostElement.parentElement?.clientWidth ?? 0;
    const resolvedWrapLayout: InlineWrapLayoutValue | null = !wrap
      ? null
      : wrap === 'wrap-left' || wrap === 'wrap-right'
        ? wrap
        : snapInlineWrapLayoutByCenter(
            placement.x + (dimensions?.width ?? 0) / 2,
            0,
            placementWidth,
          );
    const paragraph = imageBlockSnapshotToInlineParagraph(
      inlineSource,
      resolvedWrapLayout
        ? wrapAttributesForLayoutValue(
            resolvedWrapLayout,
            DEFAULT_INLINE_IMAGE_WRAP_GAP,
          )
        : undefined,
    );
    if (!paragraph) {
      this.doc.messageService.warn("图片地址为空，无法转换为嵌入型");
      return false;
    }
    const needsReanchor = placement.mode === "absolute";
    const flowAnchor = needsReanchor
      ? this.doc.placement.resolveFlowAnchor(imgBlock)
      : null;
    let converted = false;
    this.closeToolbar();
    this.doc.crud.transact(() => {
      if (
        needsReanchor &&
        !this.doc.placement.reanchorToFlow(imgBlock, flowAnchor)
      ) {
        return;
      }
      this.doc.crud.replaceWithSnapshots(imgBlock.id, [paragraph]);
      converted = true;
    });
    if (!converted) {
      this.doc.messageService.warn("图片无法回到正文位置，未转换为嵌入型");
      return false;
    }
    void this.doc
      .chain()
      .nextTick()
      .selectOrSetCursorAtBlock(paragraph.id, false)
      .run();
    return true;
  }

  private clearOpenToolbarTimer() {
    if (this._openToolbarTimer === undefined) return;
    clearTimeout(this._openToolbarTimer);
    this._openToolbarTimer = undefined;
  }

  private _getLiveBlockById(blockId: string): BlockCraft.BlockComponent | null {
    try {
      const block = this.doc.getBlockById(blockId);
      return this._isBlockAlive(block) ? block : null;
    } catch {
      return null;
    }
  }

  private _isBlockAlive(block: BlockCraft.BlockComponent | null | undefined): block is BlockCraft.BlockComponent {
    if (!block) return false;
    try {
      return this.doc.getBlockById(block.id) === block;
    } catch {
      return false;
    }
  }

  destroy() {
    this._destroyed = true;
    this._previewSeq++;
    this._previewedImageClick = undefined;
    this._croppedBlobCache.clear();
    this._croppedBlobInFlight.clear();
    this._cropController?.destroy();
    this._cropController = undefined;
    this.closeToolbar();
    this.closeInlineToolbar();
    this._sub.unsubscribe();
  }
}
