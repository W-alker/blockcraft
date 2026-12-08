import {ChangeDetectionStrategy, Component, ElementRef, inject, ViewChild} from '@angular/core';
import {AsyncPipe} from '@angular/common';
import {DomSanitizer, SafeHtml, SafeResourceUrl} from '@angular/platform-browser';
import {
  BaseBlockComponent,
  deriveObjectSizeFromPixels,
  DOC_FILE_SERVICE_TOKEN,
  DocFileService,
} from '../../framework';
import {VideoBlockModel} from './index';
// Avoid the components barrel: snapshot-viewer imports the block registry back.
import {ShapeResizerComponent, type ShapeResizeBox, type ShapeResizeCalculator, type ShapeResizeCommit} from '../shape-block/shape-resizer.component';
import {calculateImageResize} from '../image-block/image-resize';
import type {BlockResizeCommit} from '../../components/block-resizer/resize-container';
import {BcResourcePlaceholderDirective} from '../../components/resource-placeholder/resource-placeholder.directive';
import type {ResourceIntrinsicSize} from '@ccc/blockcraft/global/resource-placeholder';
import {takeUntil} from 'rxjs';
import {getLocalVideoUpload} from './local-video-upload';
import {trackPendingFileUpload} from '../../framework/doc/pending-file-uploads';

@Component({
  selector: 'div.video-block',
  template: `
    @if (!props.url || isPeerUploading) {
      <div class="video-block__wrapper resizable-container video-block__placeholder-frame"
           [style.width.px]="renderedWidth"
           [style.aspect-ratio]="objectDimensions?.ar ?? 16 / 9">
        @if (!props.url) {
          <div class="upload-hint" contenteditable="false" (click)="!isReadonly && inputLocalFile()">
            <i class="bc_icon bc_shipin"></i>
            <span>点击插入视频</span>
          </div>
        } @else {
          <div class="peer-uploading" contenteditable="false" data-bc-selection-interaction-frame>
            <div class="peer-uploading__spinner"></div>
            <span>同步中...</span>
          </div>
        }
      </div>
    } @else {
      <div class="video-block__wrapper resizable-container" contenteditable="false"
           data-bc-resize-preview-anchor="layout"
           bcResourcePlaceholder
           [resourceKey]="resourcePreviewUrl"
           (resourceIntrinsicSize)="onResourceIntrinsicSize($event)"
           [style.width.px]="renderedWidth"
           [style.aspect-ratio]="renderedAspectRatio"
           [attr.data-bc-object-sizing]="usesRatioSizing ? '' : null"
           #resizeContainer>
        <div class="video-block__container">
          @if (isEmbedPlatformUrl) {
            <div class="embed-container" style="background: #1a1a1a;">
              <iframe
                [src]="embedUrl"
                style="position: absolute; top: 0; left: 0; width: 100%; height: 100%; border: none;"
                allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share; fullscreen"
                allowfullscreen="true"
                referrerpolicy="no-referrer">
              </iframe>
              @if (!isReadonly) {
                <div class="iframe-mask" data-bc-selection-interaction-frame></div>
              }
            </div>
          } @else if (isDirectVideoUrl) {
            <div class="video-wrapper">
              <video [src]="resourcePreviewUrl"
                     [style.--video-view-scale]="(doc.viewScale.scale$ | async) ?? 1"
                     controls
                     [attr.poster]="props.poster || null"
                     preload="metadata"
                     (pointerdown)="onVideoPointerDown($event)">
                您的浏览器不支持视频播放
              </video>
            </div>
          } @else {
            <div class="video-link-preview" data-bc-selection-interaction-frame>
              <div class="link-info">
                <div class="link-title">视频链接</div>
                <a class="link-url" [href]="props.url" target="_blank"
                   rel="noopener noreferrer"
                   data-bc-selection-interaction-ignore>
                  {{ props.url }}
                </a>
                <div class="link-hint">点击链接在新窗口打开视频</div>
              </div>
            </div>
          }
          @if (uploadProgress < 100 && uploadProgress >= 0) {
            <div class="upload-progress">
              <div class="upload-progress-bar">
                <div class="upload-progress-fill" [style.width.%]="uploadProgress"></div>
              </div>
              <span>上传中 {{ uploadProgress }}%</span>
            </div>
          }
        </div>

        @if (!isReadonly) {
          <shape-resizer data-bc-selection-interaction-ignore
                         [target]="resizeContainer" [rotatable]="false"
                         [maxWidthContainer]="sizingContainer"
                         [maxWidthResolver]="resizeMaxWidth" [resizeCalculator]="resizeCalculator"
                         (resizeCommit)="onShapeResized($event)"
                         (resizeStart)="onResizeStart()"
                         (resizeEnd)="resizeContainer.classList.remove('is-resizing')"/>
        }
      </div>
    }
  `,
  standalone: true,
  styleUrls: ['./video-block.scss'],
  imports: [AsyncPipe, ShapeResizerComponent, BcResourcePlaceholderDirective],
  changeDetection: ChangeDetectionStrategy.OnPush
})
export class VideoBlockComponent extends BaseBlockComponent<VideoBlockModel> {
  @ViewChild('resizeContainer', {read: ElementRef}) private resizeContainer?: ElementRef<HTMLElement>;
  private resizeStartBox: ShapeResizeBox | null = null;
  private resizeBasisWidth = 0;
  protected readonly resizeMaxWidth = () => {
    this.resizeBasisWidth = this.rootContentWidth;
    const style = getComputedStyle(this.resizeContainer!.nativeElement);
    this.resizeStartBox = {width: parseFloat(style.width), height: parseFloat(style.height), offsetX: 0, offsetY: 0};
    return Math.min(this.resizeBasisWidth || Infinity, this.sizingContainer.clientWidth || Infinity);
  };
  protected readonly resizeCalculator: ShapeResizeCalculator = (handle, start, dx, dy, maxWidth) => {
    start = this.resizeStartBox ?? start;
    const box = calculateImageResize(handle, start, dx, dy, maxWidth);
    // All video grips retain the original proportional-sizing policy.
    const width = handle === 'north' || handle === 'south'
      ? Math.min(maxWidth ?? Infinity, Math.max(30, box.height * start.width / start.height)) : box.width;
    return {...box, width, height: width * start.height / start.width};
  };
  protected onResizeStart(): void {
    this.resizeContainer!.nativeElement.classList.add('is-resizing');
    this.doc.selection.selectBlock(this);
  }
  protected onVideoPointerDown(event: PointerEvent): void {
    if (this.isReadonly || event.defaultPrevented || !event.isPrimary || event.button !== 0) return;
    this.doc.selection?.selectBlock(this);
  }
  protected onShapeResized(event: ShapeResizeCommit): void {
    this.resizeContainer!.nativeElement.style.height = '';
    const start = this.resizeStartBox;
    if (start && Math.abs(event.width - start.width) < .01 && Math.abs(event.height - start.height) < .01) {
      this.resizeContainer!.nativeElement.style.width = this.renderedWidth == null ? '' : `${this.renderedWidth}px`;
      return;
    }
    this.doc.crud.undoManager.captureUndoItem(() => this.onResized({...event, basisWidth: this.resizeBasisWidth}));
  }
  protected uploadProgress = 100;
  protected sanitizedEmbedCode: SafeHtml = '';
  protected embedUrl: SafeResourceUrl = '';
  protected isEmbedPlatformUrl = false;
  protected isDirectVideoUrl = false;
  private _uploadAttempt?: {url: string};

  private _fileService?: DocFileService;

  private readonly sanitizer = inject(DomSanitizer);

  private get fileService() {
    return this._fileService ??= this.doc.injector.get<DocFileService>(DOC_FILE_SERVICE_TOKEN);
  }

  get isPeerUploading(): boolean {
    const url = this.props.url;
    return !!url && this.fileService.isLocalObjectURL(url) && !this.fileService.getFileByObjectURL(url);
  }

  protected get resourcePreviewUrl(): string {
    const url = this.props.url;
    return url && this.fileService.isLocalObjectURL(url)
      ? this.fileService.getFilePreviewURLByObjectURL(url)
      : url;
  }

  get objectDimensions() {
    return this.doc.objectSizing.resolve(this.flavour, this.props)
  }

  get renderedWidth(): number | null {
    return this.objectDimensions?.width ?? null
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

  get sizingContainer(): HTMLElement {
    return this.doc.objectSizing.rootContentElement ?? this.hostElement
  }

  override ngOnInit() {
    super.ngOnInit();
    this.processEmbedContent();

    if (this.props.url && this.props.sourceType === 'local') {
      if (!this.props.url.startsWith('http')) {
        const url = this.props.url;
        if (this.fileService.isLocalObjectURL(url) && this.fileService.getFileByObjectURL(url)) {
          trackPendingFileUpload(this.doc, this.id, 'url', url);
        }
        queueMicrotask(() => {
          if (this.props.url === url) void this.uploadFile(url);
        });
      }
    }

    this.changeDetectorRef.markForCheck();
  }

  override ngAfterViewInit() {
    super.ngAfterViewInit()
    this.doc.objectSizing.widthChange$
      .pipe(takeUntil(this.onDestroy$))
      .subscribe(() => this.changeDetectorRef.markForCheck())
  }

  onResized(event: BlockResizeCommit) {
    if (this.isReadonly) return
    const derived = deriveObjectSizeFromPixels(
      event.width,
      event.height,
      event.basisWidth,
    )
    if (!derived) return
    const currentAr =
      typeof this.props.ar === 'number' &&
      Number.isFinite(this.props.ar) &&
      this.props.ar > 0
        ? this.props.ar
        : derived.ar
    this.updateProps({
      wr: derived.wr,
      ar: currentAr,
      width: null,
      height: null,
    });
    this.changeDetectorRef.markForCheck();
  }

  onResourceIntrinsicSize(size: ResourceIntrinsicSize) {
    if (this.props.ar != null || this.isReadonly || this._isGone()) return
    this.setInitProps({ar: size.ar})
  }

  processEmbedContent() {
    if (this.props.url) {
      this.checkAndConvertToEmbed(this.props.url);

      if (!this.isEmbedPlatformUrl) {
        this.isDirectVideoUrl = this.checkIsDirectVideoUrl(this.props.url);
      }
    }
  }

  checkIsDirectVideoUrl(url: string): boolean {
    const videoExtensions = ['.mp4', '.webm', '.ogg', '.mov', '.avi', '.mkv', '.m4v', '.3gp'];
    const lowerUrl = url.toLowerCase();

    if (videoExtensions.some(ext => lowerUrl.includes(ext))) {
      return true;
    }

    if (this.props.sourceType === 'local') {
      return true;
    }

    if (this.props.type && this.props.type.startsWith('video/')) {
      return true;
    }

    return false;
  }

  checkAndConvertToEmbed(url: string) {
    // YouTube
    const youtubeMatch = url.match(/(?:youtube\.com\/(?:watch\?v=|embed\/|v\/|shorts\/)|youtu\.be\/)([a-zA-Z0-9_-]+)/);
    if (youtubeMatch) {
      this.isEmbedPlatformUrl = true;
      this.embedUrl = this.sanitizer.bypassSecurityTrustResourceUrl(
        `https://www.youtube.com/embed/${youtubeMatch[1]}?rel=0`
      );
      return;
    }

    // Bilibili BV
    const bilibiliMatch = url.match(/(?:bilibili\.com\/video\/|b23\.tv\/)(BV[a-zA-Z0-9]+)/);
    if (bilibiliMatch) {
      this.isEmbedPlatformUrl = true;
      this.embedUrl = this.sanitizer.bypassSecurityTrustResourceUrl(
        `https://player.bilibili.com/player.html?bvid=${bilibiliMatch[1]}&page=1&high_quality=1&danmaku=0&autoplay=0`
      );
      return;
    }

    // Bilibili AV
    const bilibiliAidMatch = url.match(/bilibili\.com\/video\/av(\d+)/);
    if (bilibiliAidMatch) {
      this.isEmbedPlatformUrl = true;
      this.embedUrl = this.sanitizer.bypassSecurityTrustResourceUrl(
        `https://player.bilibili.com/player.html?aid=${bilibiliAidMatch[1]}&page=1&high_quality=1&danmaku=0&autoplay=0`
      );
      return;
    }

    // Vimeo
    const vimeoMatch = url.match(/(?:vimeo\.com\/|player\.vimeo\.com\/video\/)(\d+)/);
    if (vimeoMatch) {
      this.isEmbedPlatformUrl = true;
      this.embedUrl = this.sanitizer.bypassSecurityTrustResourceUrl(
        `https://player.vimeo.com/video/${vimeoMatch[1]}`
      );
      return;
    }

    // 优酷
    const youkuMatch = url.match(/youku\.com\/v_show\/id_([a-zA-Z0-9=]+)/);
    if (youkuMatch) {
      this.isEmbedPlatformUrl = true;
      this.embedUrl = this.sanitizer.bypassSecurityTrustResourceUrl(
        `https://player.youku.com/embed/${youkuMatch[1].replace('.html', '')}`
      );
      return;
    }

    // 腾讯视频
    const qqVideoMatch = url.match(/v\.qq\.com\/x\/(?:cover\/[a-zA-Z0-9]+\/|page\/)([a-zA-Z0-9]+)/);
    if (qqVideoMatch) {
      this.isEmbedPlatformUrl = true;
      this.embedUrl = this.sanitizer.bypassSecurityTrustResourceUrl(
        `https://v.qq.com/txp/iframe/player.html?vid=${qqVideoMatch[1]}`
      );
      return;
    }

    // 爱奇艺
    const iqiyiMatch = url.match(/iqiyi\.com\/v_([a-zA-Z0-9]+)/);
    if (iqiyiMatch) {
      this.isEmbedPlatformUrl = true;
      this.embedUrl = this.sanitizer.bypassSecurityTrustResourceUrl(
        `https://open.iqiyi.com/developer/player_js/co498/?vid=${iqiyiMatch[1]}&autoplay=false`
      );
      return;
    }

    // 西瓜视频
    const xiguaMatch = url.match(/ixigua\.com\/(\d+)/);
    if (xiguaMatch) {
      this.isEmbedPlatformUrl = true;
      this.embedUrl = this.sanitizer.bypassSecurityTrustResourceUrl(
        `https://www.ixigua.com/iframe/${xiguaMatch[1]}?autoplay=0`
      );
      return;
    }

    // Dailymotion
    const dailymotionMatch = url.match(/dailymotion\.com\/video\/([a-zA-Z0-9]+)/);
    if (dailymotionMatch) {
      this.isEmbedPlatformUrl = true;
      this.embedUrl = this.sanitizer.bypassSecurityTrustResourceUrl(
        `https://www.dailymotion.com/embed/video/${dailymotionMatch[1]}`
      );
      return;
    }

    // TikTok
    const tiktokMatch = url.match(/tiktok\.com\/@[^\/]+\/video\/(\d+)/);
    if (tiktokMatch) {
      this.isEmbedPlatformUrl = true;
      this.embedUrl = this.sanitizer.bypassSecurityTrustResourceUrl(
        `https://www.tiktok.com/embed/v2/${tiktokMatch[1]}`
      );
      return;
    }

    // 微博视频
    const weiboMatch = url.match(/weibo\.com\/tv\/show\/(\d+:\d+)/);
    if (weiboMatch) {
      this.isEmbedPlatformUrl = true;
      this.embedUrl = this.sanitizer.bypassSecurityTrustResourceUrl(
        `https://weibo.com/tv/embed?mid=${weiboMatch[1].replace(':', '_')}`
      );
      return;
    }

    // 搜狐视频
    const sohuMatch = url.match(/tv\.sohu\.com\/v\/([a-zA-Z0-9=]+)/);
    if (sohuMatch) {
      this.isEmbedPlatformUrl = true;
      this.embedUrl = this.sanitizer.bypassSecurityTrustResourceUrl(
        `https://tv.sohu.com/upload/static/share/share_play.html#${sohuMatch[1]}`
      );
      return;
    }

    // 抖音
    const douyinMatch = url.match(/douyin\.com\/video\/(\d+)/);
    if (douyinMatch) {
      this.isEmbedPlatformUrl = true;
      this.embedUrl = this.sanitizer.bypassSecurityTrustResourceUrl(
        `https://www.douyin.com/embed/video/${douyinMatch[1]}`
      );
      return;
    }

    // AcFun
    const acfunMatch = url.match(/acfun\.cn\/v\/ac(\d+)/);
    if (acfunMatch) {
      this.isEmbedPlatformUrl = true;
      this.embedUrl = this.sanitizer.bypassSecurityTrustResourceUrl(
        `https://www.acfun.cn/player/ac${acfunMatch[1]}`
      );
      return;
    }

    this.isEmbedPlatformUrl = false;
  }

  async inputLocalFile() {
    if (this.isReadonly) return;
    try {
      const files = await this.fileService.inputFiles('video/*');
      if (this._isGone() || this.isReadonly) return;
      if (!files || files.length === 0) return;
      const file = files[0];

      const maxSize = 100 * 1024 * 1024; // 100MB
      if (file.size > maxSize) {
        this.doc.messageService.warn('视频文件过大，最大支持 100MB');
        return;
      }

      const url = this.fileService.createObjectURL(file);
      this.setInitProps({
        name: file.name,
        size: file.size,
        type: file.type,
        sourceType: 'local',
        poster: undefined,
        url
      });
      this.uploadFile(url);
    } catch (e) {
      console.error('选择视频文件失败', e);
    }
  }

  async uploadFile(url: string) {
    if (this.isReadonly || this._isGone() || !this.fileService.isLocalObjectURL(url)) return;
    if (this._uploadAttempt?.url === url) return;
    const file = this.fileService.getFileByObjectURL(url);
    if (!file) return; // 协同端没有本地 File，不提帧、不上传

    const upload = trackPendingFileUpload(this.doc, this.id, 'url', url);
    const attempt = this._uploadAttempt = {url};
    const initialPoster = this.props.poster;
    let expectedUrl = url;
    let sourceChanged = false;
    let posterChanged = false;
    let writingVideo = false;
    const canApplyVideo = () => !upload.cancelled && !this._isGone() && !this.isReadonly &&
      this._uploadAttempt === attempt && !sourceChanged && this.props.url === expectedUrl;
    const canApplyPoster = () => canApplyVideo() && !posterChanged &&
      this.props.poster === initialPoster && !initialPoster;
    const changes = this.onPropsChange.subscribe(keys => {
      if (keys.has('url') && !writingVideo && this.props.url !== expectedUrl) sourceChanged = true;
      if (keys.has('poster') && this.props.poster !== initialPoster) posterChanged = true;
    });
    const task = getLocalVideoUpload(this.fileService, file, {signal: upload.signal});
    // 可选任务与视频上传并行；已指定封面的文件不再提帧。
    const posterFile = initialPoster ? Promise.resolve(undefined) : task.preparePoster();
    const unsubscribeProgress = task.subscribeProgress(progress => {
      if (!canApplyVideo()) return;
      this.uploadProgress = progress;
      this.changeDetectorRef.markForCheck();
    });
    const destroy = this.onDestroy$.subscribe(() => {
      unsubscribeProgress();
      changes.unsubscribe();
    });
    try {
      let info;
      try {
        info = await task.video;
      } catch {
        if (canApplyVideo()) {
          this.doc.messageService.warn('视频上传失败');
          this.setInitProps({url: '', name: '', size: 0, type: ''});
          this.uploadProgress = 100;
          this.changeDetectorRef.markForCheck();
        }
        return;
      } finally {
        this.fileService.removeObjectURL(url);
        unsubscribeProgress();
      }
      if (!canApplyVideo()) return;
      writingVideo = true;
      this.setInitProps({url: info.url, name: info.name, size: info.size, type: info.type});
      upload.complete();
      expectedUrl = info.url;
      writingVideo = false;
      this.uploadProgress = 100;
      this.processEmbedContent();
      this.changeDetectorRef.markForCheck();

      const poster = await posterFile;
      if (!poster || !canApplyPoster()) return;
      const posterUrl = await task.uploadPoster(poster);
      if (!posterUrl || !canApplyPoster()) return;
      this.setInitProps({poster: posterUrl});
      this.changeDetectorRef.markForCheck();
    } finally {
      upload.settle();
      changes.unsubscribe();
      destroy.unsubscribe();
      unsubscribeProgress();
      if (this._uploadAttempt === attempt) this._uploadAttempt = undefined;
    }
  }
}
