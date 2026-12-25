import { ChangeDetectionStrategy, Component, ElementRef, viewChild } from '@angular/core';
import {takeUntil} from 'rxjs';
import { CsButtonComponent } from '@cses/ui/button';
import { CsTooltipDirective } from '@cses/ui/tooltip';
import {
  BaseBlockComponent,
  DOC_FILE_SERVICE_TOKEN,
  DocFileService,
  formatPeerUploadLabel,
  IDLE_DOC_BLOCK_UPLOAD_STATE,
  type DocBlockUploadState,
} from '../../framework';
import {AudioBlockModel} from './index';
import {trackPendingFileUpload} from '../../framework/doc/pending-file-uploads';

@Component({
  selector: 'div.audio-block',
  template: `
    @if (isPeerUploading) {
      <div class="peer-uploading" contenteditable="false" data-bc-selection-interaction-frame>
        <div class="peer-uploading__spinner"></div>
        <div class="peer-uploading__copy">
          <div class="audio-heading">
            <i class="audio-heading__icon bc_icon bc_yinpin" aria-hidden="true"></i>
            <span class="audio-name">{{ displayFileName }}</span>
          </div>
          <span class="audio-status">{{ peerUploadLabel }}</span>
        </div>
      </div>
    } @else if (!isReady && !hasLocalPreview) {
      <div class="upload-hint" contenteditable="false" data-bc-selection-interaction-frame (click)="!isReadonly && inputLocalFile()">
        <i class="bc_icon bc_yinpin" aria-hidden="true"></i>
        <span>{{ isInterrupted ? '音频上传已中断，点击重新上传' : '点击插入音频' }}</span>
      </div>
    } @else {
      <div
        class="audio-block__wrapper"
        contenteditable="false"
        data-bc-selection-interaction-frame
        [attr.aria-busy]="isUploading ? 'true' : null">
        <div class="audio-heading">
          <i class="audio-heading__icon bc_icon bc_yinpin" aria-hidden="true"></i>
          <span class="audio-name" [title]="displayFileName">{{ displayFileName }}</span>
          <span class="audio-status" [class.audio-status--error]="hasAudioError">
            {{ hasAudioError ? '无法播放' : formatTime(duration) }}
          </span>
        </div>

        <div class="audio-player">
          <button
            class="audio-player__button audio-player__button--primary"
            type="button"
            data-bc-selection-interaction-ignore
            cs-button
            csType="primary"
            csSize="sm"
            csShape="circle"
            [csIcon]="isPlaying ? 'pause-bold' : 'play-bold'"
            [disabled]="playerDisabled"
            [attr.aria-label]="isPlaying ? '暂停音频' : '播放音频'"
            [attr.title]="isPlaying ? '暂停' : '播放'"
            (click)="$event.stopPropagation(); togglePlay()">
          </button>

          <span class="audio-player__time audio-player__time--current">{{ formatTime(currentTime) }}</span>
          <input
            class="audio-player__seek"
            type="range"
            data-bc-selection-interaction-ignore
            min="0"
            step="0.01"
            [max]="duration || 0"
            [value]="currentTime"
            [style.--audio-progress]="playbackPercent + '%'"
            [disabled]="playerDisabled || duration <= 0"
            aria-label="音频播放进度"
            (input)="seekTo($event)" />
          <span class="audio-player__time">{{ formatTime(duration) }}</span>

          <button
            class="audio-player__button audio-player__button--volume"
            type="button"
            data-bc-selection-interaction-ignore
            cs-button
            csType="text"
            csSize="sm"
            csShape="circle"
            [csIcon]="isMuted ? 'volume-off' : 'volume'"
            [disabled]="playerDisabled"
            [attr.aria-label]="isMuted ? '取消静音' : '静音'"
            [attr.title]="isMuted ? '取消静音' : '静音'"
            (click)="$event.stopPropagation(); toggleMuted()">
          </button>

          <audio
            #audioElement
            [src]="resourcePreviewUrl"
            preload="metadata"
            (loadedmetadata)="onAudioReady()"
            (durationchange)="syncAudioState()"
            (timeupdate)="syncAudioState()"
            (play)="syncAudioState()"
            (pause)="syncAudioState()"
            (ended)="syncAudioState()"
            (volumechange)="syncAudioState()"
            (error)="onAudioError()">
            您的浏览器不支持音频播放
          </audio>
        </div>

        @if (isUploading) {
          <div
            class="upload-overlay"
            role="progressbar"
            aria-label="音频上传进度"
            aria-valuemin="0"
            aria-valuemax="100"
            [attr.aria-valuenow]="displayProgress"
            data-bc-selection-interaction-ignore>
            <div class="upload-overlay__content">
              <span class="upload-overlay__spinner" aria-hidden="true"></span>
              <div class="upload-overlay__body">
                <div class="upload-overlay__row">
                  <span>{{ uploadState.phase === 'queued' ? '等待上传音频' : '正在上传音频' }}</span>
                  <div class="upload-overlay__actions">
                    <span>{{ displayProgress }}%</span>
                    @if (!isReadonly && uploadState.canCancel) {
                      <button type="button" class="upload-overlay__action"
                              csTooltip="取消上传" csTooltipPlacement="top" #cancelTip="csTooltip"
                              aria-label="取消上传"
                              (pointerdown)="cancelTip.hide()"
                              (mousedown)="$event.stopPropagation()"
                              (click)="$event.stopPropagation(); cancelTip.hide(); cancelUpload()">
                        <i class="bc_icon bc_guanbi" aria-hidden="true"></i>
                      </button>
                    }
                  </div>
                </div>
                <div class="upload-overlay__track" aria-hidden="true">
                  <span [style.width.%]="displayProgress"></span>
                </div>
              </div>
            </div>
          </div>
        } @else if (isLocalFailed) {
          <div class="upload-overlay upload-overlay--failed" data-bc-selection-interaction-ignore>
            <div class="upload-overlay__content">
              <div class="upload-overlay__body">
                <div class="upload-overlay__row">
                  <span>音频上传失败</span>
                  @if (!isReadonly) {
                    <div class="upload-overlay__actions">
                      @if (uploadState.canRetry) {
                        <button type="button" class="upload-overlay__action upload-overlay__action--primary"
                                csTooltip="重试上传" csTooltipPlacement="top" #retryTip="csTooltip"
                                aria-label="重试上传"
                                (pointerdown)="retryTip.hide()"
                                (mousedown)="$event.stopPropagation()"
                                (click)="$event.stopPropagation(); retryTip.hide(); retryUpload()">
                          <i class="bc_icon bc_huanyige" aria-hidden="true"></i>
                        </button>
                      }
                      <button type="button" class="upload-overlay__action"
                              csTooltip="重新上传" csTooltipPlacement="top" #reuploadTip="csTooltip"
                              aria-label="重新上传"
                              (pointerdown)="reuploadTip.hide()"
                              (mousedown)="$event.stopPropagation()"
                              (click)="$event.stopPropagation(); reuploadTip.hide(); inputLocalFile()">
                        <i class="bc_icon bc_shangchuan" aria-hidden="true"></i>
                      </button>
                      <button type="button" class="upload-overlay__action"
                              csTooltip="取消上传" csTooltipPlacement="top" #cancelTip="csTooltip"
                              aria-label="取消上传"
                              (pointerdown)="cancelTip.hide()"
                              (mousedown)="$event.stopPropagation()"
                              (click)="$event.stopPropagation(); cancelTip.hide(); cancelUpload()">
                        <i class="bc_icon bc_guanbi" aria-hidden="true"></i>
                      </button>
                    </div>
                  }
                </div>
              </div>
            </div>
          </div>
        }
      </div>
    }
  `,
  styleUrls: ['./audio-block.scss'],
  imports: [CsButtonComponent, CsTooltipDirective],
  changeDetection: ChangeDetectionStrategy.OnPush
})
export class AudioBlockComponent extends BaseBlockComponent<AudioBlockModel> {
  readonly audioElement = viewChild<unknown, ElementRef<HTMLAudioElement>>('audioElement', { read: ElementRef });

  protected uploadProgress = 100;
  protected uploadState: DocBlockUploadState = IDLE_DOC_BLOCK_UPLOAD_STATE;
  private uploadInProgress = false;
  protected currentTime = 0;
  protected duration = 0;
  protected isPlaying = false;
  protected isMuted = false;
  protected hasAudioError = false;

  private _fileService?: DocFileService;

  private get fileService() {
    return this._fileService ??= this.doc.injector.get<DocFileService>(DOC_FILE_SERVICE_TOKEN);
  }

  private get hasLegacyLocalUrl(): boolean {
    const url = this.props.url;
    return !!url && this.fileService.isLocalObjectURL(url);
  }

  protected get isReady(): boolean {
    return !!this.props.url && !this.hasLegacyLocalUrl;
  }

  protected get hasLocalPreview(): boolean {
    if (this.isReady) return false;
    if (this.uploadState?.previewUrl) return true;
    return this.hasLegacyLocalUrl && Boolean(this.fileService.getFileByObjectURL(this.props.url));
  }

  protected get isLocalFailed(): boolean {
    return !this.isReady && this.uploadState?.phase === 'failed';
  }

  protected get isInterrupted(): boolean {
    return !this.isReady && !this.hasLocalPreview && !this.isPeerUploading && !!this.props.name;
  }

  protected get displayFileName(): string {
    return this.props.name || this.uploadState?.fileName || this.uploadState?.peer?.fileName || '音频';
  }

  protected get displayProgress(): number {
    if (this.uploadState?.phase === 'queued' || this.uploadState?.phase === 'uploading') {
      return this.uploadState.progress;
    }
    return this.uploadProgress;
  }

  protected get peerUploadLabel(): string {
    return formatPeerUploadLabel(this.uploadState?.peer, '正在同步音频');
  }

  get isPeerUploading(): boolean {
    if (this.isReady) return false;
    if (this.uploadState?.phase === 'peer-uploading') return true;
    const url = this.props.url;
    return !!url && this.fileService.isLocalObjectURL(url) && !this.fileService.getFileByObjectURL(url);
  }

  protected get resourcePreviewUrl(): string {
    if (this.isReady) return this.props.url;
    if (this.uploadState?.previewUrl) return this.uploadState.previewUrl;
    const url = this.props.url;
    return url && this.fileService.isLocalObjectURL(url)
      ? this.fileService.getFilePreviewURLByObjectURL(url)
      : url;
  }

  protected get isUploading(): boolean {
    if (this.isReady) return false;
    return this.uploadState?.phase === 'queued' || this.uploadState?.phase === 'uploading' || this.uploadInProgress;
  }

  protected get playerDisabled(): boolean {
    return this.isUploading || this.isLocalFailed || this.hasAudioError;
  }

  protected get playbackPercent(): number {
    if (!Number.isFinite(this.duration) || this.duration <= 0) return 0;
    return Math.min(100, Math.max(0, this.currentTime / this.duration * 100));
  }

  protected formatTime(seconds: number): string {
    if (!Number.isFinite(seconds) || seconds < 0) return '0:00';
    const minutes = Math.floor(seconds / 60);
    return `${minutes}:${Math.floor(seconds % 60).toString().padStart(2, '0')}`;
  }

  protected togglePlay(): void {
    if (this.playerDisabled) return;
    const audio = this.audioElement()?.nativeElement;
    if (!audio) return;
    if (!audio.paused) {
      audio.pause();
      return;
    }
    void audio.play().catch(() => {
      this.isPlaying = false;
      this.changeDetectorRef.markForCheck();
    });
  }

  protected toggleMuted(): void {
    if (this.playerDisabled) return;
    const audio = this.audioElement()?.nativeElement;
    if (!audio) return;
    audio.muted = !audio.muted;
  }

  protected seekTo(event: Event): void {
    if (this.playerDisabled) return;
    const audio = this.audioElement()?.nativeElement;
    if (!audio || !Number.isFinite(audio.duration)) return;
    const input = event.currentTarget as HTMLInputElement;
    audio.currentTime = Math.min(audio.duration, Math.max(0, input.valueAsNumber));
    this.syncAudioState();
  }

  protected syncAudioState(): void {
    const audio = this.audioElement()?.nativeElement;
    if (!audio) return;
    this.duration = Number.isFinite(audio.duration) ? audio.duration : 0;
    this.currentTime = Number.isFinite(audio.currentTime) ? audio.currentTime : 0;
    this.isPlaying = !audio.paused && !audio.ended;
    this.isMuted = audio.muted;
  }

  protected onAudioReady(): void {
    this.hasAudioError = false;
    this.syncAudioState();
  }

  protected onAudioError(): void {
    this.isPlaying = false;
    this.hasAudioError = true;
  }

  override ngOnInit() {
    super.ngOnInit();

    this.doc.uploads?.observeBlock(this.id)
      .pipe(takeUntil(this.onDestroy$))
      .subscribe(state => {
        this.uploadState = state;
        this.uploadProgress = state.phase === 'queued' || state.phase === 'uploading' ? state.progress : 100;
        this.changeDetectorRef.markForCheck();
      });

    if (this.props.url && this.props.sourceType === 'local') {
      if (!this.props.url.startsWith('http')) {
        this.uploadFile(this.props.url);
      }
    }
  }

  async inputLocalFile() {
    if (this.isReadonly || this.uploadState.phase === 'peer-uploading') return;
    try {
      const files = await this.fileService.inputFiles('audio/*');
      if (this._isGone() || this.isReadonly) return;
      if (!files || files.length === 0) return;
      const file = files[0];

      const maxSize = 50 * 1024 * 1024; // 50MB
      if (file.size > maxSize || this.fileService.isOverMaxSize(file.size)) {
        this.doc.messageService.warn('音频文件过大，最大支持 50MB');
        return;
      }

      if (this.doc.uploads) {
        this.setInitProps({
          name: file.name,
          size: file.size,
          sourceType: 'local',
          url: ''
        });
        void this.doc.uploads.enqueueBlockUpload({
          blockId: this.id,
          addressKey: 'url',
          kind: 'audio',
          file,
          expectedAddress: '',
        });
        return;
      }

      const url = this.fileService.createObjectURL(file);
      this.setInitProps({
        name: file.name,
        size: file.size,
        sourceType: 'local',
        url
      });
      this.uploadFile(url);
    } catch (e) {
      console.error('选择音频文件失败', e);
    }
  }

  retryUpload(): void {
    if (this.isReadonly) return;
    void this.doc.uploads?.retry(this.id);
  }

  cancelUpload(): void {
    if (this.isReadonly) return;
    this.doc.uploads?.cancel(this.id);
  }

  uploadFile(url: string) {
    if (!this.fileService.isLocalObjectURL(url)) return;

    const file = this.fileService.getFileByObjectURL(url);
    if (!file) return; // 协同端上传，不处理

    if (this.doc.uploads) {
      void this.doc.uploads.adoptLegacyLocalUpload({
        blockId: this.id,
        addressKey: 'url',
        kind: 'audio',
        file,
        legacyUrl: url,
      }).finally(() => {
        try {
          this.fileService.removeObjectURL(url);
        } catch {
          // ignore
        }
      });
      return;
    }

    const upload = trackPendingFileUpload(this.doc, this.id, 'url', url);
    const canApply = () => !upload.cancelled && !this._isGone() && !this.isReadonly && this.props.url === url;
    this.uploadInProgress = true;
    this.uploadProgress = 0;
    this.changeDetectorRef.markForCheck();

    Promise.resolve().then(() => this.fileService.uploadAttachment(file, (p) => {
      // 上传期间块可能被本地/远端删除：detectChanges on destroyed view 会抛错
      if (!canApply()) return;
      const nextProgress = Math.min(100, Math.max(0, Math.round(p)));
      if (nextProgress === this.uploadProgress) return;
      this.uploadProgress = nextProgress;
      this.changeDetectorRef.detectChanges();
    }, {signal: upload.signal})).then(info => {
      this.fileService.removeObjectURL(url);
      this.uploadInProgress = false;
      // 块已删：跳过 setInitProps（否则写入 detached Y.Map，undo 时复活孤儿块）
      if (!canApply()) return;
      this.setInitProps({
        url: info.url,
        name: info.name,
        size: info.size,
      });
      upload.complete();
      this.uploadProgress = 100;
      this.changeDetectorRef.markForCheck();
    }).catch(() => {
      this.fileService.removeObjectURL(url);
      this.uploadInProgress = false;
      if (!canApply()) return;
      this.doc.messageService.warn('音频上传失败');
      this.setInitProps({url: '', name: '', size: 0});
      this.uploadProgress = 100;
      this.changeDetectorRef.markForCheck();
    }).finally(() => upload.settle());
  }
}
