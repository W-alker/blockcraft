import {ChangeDetectionStrategy, Component} from "@angular/core";
import {takeUntil} from "rxjs";
import {
  BaseBlockComponent,
  DOC_FILE_SERVICE_TOKEN,
  DocFileService,
  formatPeerUploadLabel,
  IDLE_DOC_BLOCK_UPLOAD_STATE,
  type DocBlockUploadState,
} from "../../framework";
import { CsIconComponent } from "@cses/ui/icon";
import { CsTooltipDirective } from "@cses/ui/tooltip";
import {AttachmentBlockModel} from "./index";
import {FileSizePipe} from "./file-size.pipe";
import {getAttachmentFileIcon, getAttachmentIcon} from "./icons";
import {splitAttachmentName} from './attachment-name';
import {trackPendingFileUpload} from '../../framework/doc/pending-file-uploads';

@Component({
  selector: 'div.attachment-block',
  template: `
    @if (isEmptyState) {
      <div class="attachment-block__empty" contenteditable="false">
        <cs-icon csType="file-unknown" useSvg />
        <span>上传文件</span>
      </div>
    } @else {
      <div class="attachment-block__icon-wrapper">
        @if (isLocalUploading) {
          <div class="attachment-block__progress">
            <svg viewBox="0 0 36 36" aria-hidden="true">
              <circle cx="18" cy="18" r="15.5" fill="none" stroke="var(--bc-border-color)" stroke-width="3"/>
              <circle cx="18" cy="18" r="15.5" fill="none" stroke="var(--bc-active-color)" stroke-width="3"
                      stroke-dasharray="97.4" [attr.stroke-dashoffset]="97.4 - (97.4 * displayProgress / 100)"
                      stroke-linecap="round" transform="rotate(-90 18 18)"/>
            </svg>
            <span>{{ displayProgress }}%</span>
          </div>
        } @else if (isPeerUploading) {
          <div class="attachment-block__spinner" aria-hidden="true"></div>
        } @else {
          <cs-icon [csType]="fileIcon" useSvg />
        }
      </div>
      <div class="attachment-block__info">
        @let fileName = splitAttachmentName(displayFileName);
        <div class="attachment-block__name" spellcheck="false" [title]="displayFileName"><span class="attachment-block__name-stem">{{ fileName.stem }}</span><span class="attachment-block__name-extension">{{ fileName.extension }}</span></div>
      </div>
      @if (statusText || props.size != null) {
        <div class="attachment-block__size">{{ statusText || (props.size | fileSize) }}</div>
      }
      @if (!isReadonly && ((isLocalUploading && uploadState.canCancel) || isLocalFailed || isInterrupted || isLegacyPeerFallback)) {
        <div class="attachment-block__actions" data-bc-selection-interaction-ignore>
          @if (isLocalUploading && uploadState.canCancel) {
            <button type="button" class="attachment-block__retry attachment-block__cancel"
                    csTooltip="取消上传" csTooltipPlacement="top" #cancelTip="csTooltip"
                    aria-label="取消上传"
                    (pointerdown)="cancelTip.hide()"
                    (mousedown)="$event.stopPropagation()"
                    (click)="$event.stopPropagation(); cancelTip.hide(); cancelUpload()">
              <i class="bc_icon bc_guanbi" aria-hidden="true"></i>
            </button>
          } @else if (isLocalFailed) {
            @if (uploadState.canRetry) {
              <button type="button" class="attachment-block__retry attachment-block__retry--primary"
                      csTooltip="重试上传" csTooltipPlacement="top" #retryTip="csTooltip"
                      aria-label="重试上传"
                      (pointerdown)="retryTip.hide()"
                      (mousedown)="$event.stopPropagation()"
                      (click)="$event.stopPropagation(); retryTip.hide(); retryUpload()">
                <i class="bc_icon bc_huanyige" aria-hidden="true"></i>
              </button>
            }
            <button type="button" class="attachment-block__retry"
                    csTooltip="重新上传" csTooltipPlacement="top" #reuploadTip="csTooltip"
                    aria-label="重新上传"
                    (pointerdown)="reuploadTip.hide()"
                    (mousedown)="$event.stopPropagation()"
                    (click)="$event.stopPropagation(); reuploadTip.hide(); inputLocalFile()">
              <i class="bc_icon bc_shangchuan" aria-hidden="true"></i>
            </button>
            <button type="button" class="attachment-block__retry attachment-block__cancel"
                    csTooltip="取消上传" csTooltipPlacement="top" #cancelTip="csTooltip"
                    aria-label="取消上传"
                    (pointerdown)="cancelTip.hide()"
                    (mousedown)="$event.stopPropagation()"
                    (click)="$event.stopPropagation(); cancelTip.hide(); cancelUpload()">
              <i class="bc_icon bc_guanbi" aria-hidden="true"></i>
            </button>
          } @else if (isInterrupted || isLegacyPeerFallback) {
            <button type="button" class="attachment-block__retry"
                    csTooltip="重新上传" csTooltipPlacement="top" #reuploadTip="csTooltip"
                    aria-label="重新上传"
                    (pointerdown)="reuploadTip.hide()"
                    (mousedown)="$event.stopPropagation()"
                    (click)="$event.stopPropagation(); reuploadTip.hide(); inputLocalFile()">
              <i class="bc_icon bc_shangchuan" aria-hidden="true"></i>
            </button>
          }
        </div>
      }
    }
  `,
  imports: [CsIconComponent, CsTooltipDirective, FileSizePipe],
  changeDetection: ChangeDetectionStrategy.OnPush
})
export class AttachmentBlockComponent extends BaseBlockComponent<AttachmentBlockModel> {
  protected uploadProgress = 100;
  protected failedUrl?: string;
  protected uploadState: DocBlockUploadState = IDLE_DOC_BLOCK_UPLOAD_STATE;
  protected readonly splitAttachmentName = splitAttachmentName;
  protected uploadAttempt?: {url: string};

  protected get fileIcon(): string {
    return getAttachmentFileIcon(this.props.type, this.displayFileName);
  }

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

  protected get isLocalUploading(): boolean {
    if (this.isReady) return false;
    if (this.uploadState?.phase === 'queued' || this.uploadState?.phase === 'uploading') return true;
    return this.uploadAttempt?.url === this.props.url && this.uploadProgress !== 100;
  }

  protected get isLocalFailed(): boolean {
    if (this.isReady) return false;
    return this.uploadState?.phase === 'failed' || (!!this.failedUrl && this.failedUrl === this.props.url);
  }

  protected get isLegacyPeerFallback(): boolean {
    if (this.isReady || (this.uploadState?.phase ?? 'idle') !== 'idle') return false;
    const url = this.props.url;
    return !!url && this.fileService.isLocalObjectURL(url) && !this.fileService.getFileByObjectURL(url);
  }

  get isPeerUploading(): boolean {
    if (this.isReady) return false;
    return this.uploadState?.phase === 'peer-uploading' || this.isLegacyPeerFallback;
  }

  protected get isInterrupted(): boolean {
    return !this.isReady && !this.isLocalUploading && !this.isLocalFailed && !this.isPeerUploading && !!this.props.name;
  }

  protected get isEmptyState(): boolean {
    return !this.isReady && !this.isLocalUploading && !this.isLocalFailed && !this.isPeerUploading && !this.isInterrupted;
  }

  protected get displayFileName(): string {
    return this.props.name || this.uploadState?.fileName || this.uploadState?.peer?.fileName || '';
  }

  protected get displayProgress(): number {
    if (this.uploadState?.phase === 'queued' || this.uploadState?.phase === 'uploading') {
      return this.uploadState.progress;
    }
    return this.uploadProgress;
  }

  protected get statusText(): string {
    if (this.isLocalUploading) {
      return this.uploadState?.phase === 'queued' ? '等待上传...' : '上传中...';
    }
    if (this.isLocalFailed) return '上传失败';
    if (this.uploadState?.phase === 'peer-uploading') {
      return formatPeerUploadLabel(this.uploadState.peer, '附件未就绪');
    }
    if (this.isLegacyPeerFallback) return '附件未就绪';
    if (this.isInterrupted) return '上传已中断';
    return '';
  }

  override ngOnInit() {
    super.ngOnInit();

    this.doc.uploads?.observeBlock(this.id)
      .pipe(takeUntil(this.onDestroy$))
      .subscribe(state => {
        this.uploadState = state;
        this.uploadProgress = state.phase === 'uploading' || state.phase === 'queued' ? state.progress : 100;
        this.changeDetectorRef.markForCheck();
      });

    if (!this.props.url) return;

    if (!this.props.url.startsWith('http') && !this.props.url.startsWith('data:')) {
      const url = this.props.url;
      if (this.fileService.isLocalObjectURL(url) && this.fileService.getFileByObjectURL(url)) {
        if (!this.doc.uploads) {
          trackPendingFileUpload(this.doc, this.id, 'url', url);
        }
      }
      // 初始挂载期间文档暂时只读；等宿主发布最终权限后再恢复本地上传。
      queueMicrotask(() => this.uploadFile(url));
    }
  }

  inputLocalFile = async () => {
    if (this.isReadonly || this.uploadState.phase === 'peer-uploading') return;
    const previousUrl = this.props.url;
    try {
      const files = await this.fileService.inputFiles();
      if (this._isGone() || this.isReadonly || this.props.url !== previousUrl) return;
      if (!files || files.length === 0) return;
      const file = files[0];

      if (this.fileService.isOverMaxSize(file.size)) {
        this.doc.messageService.warn('文件过大');
        return;
      }

      if (this.doc.uploads) {
        this.setInitProps({
          name: file.name,
          size: file.size,
          type: file.type,
          icon: getAttachmentIcon(file.type),
          url: ''
        });
        void this.doc.uploads.enqueueBlockUpload({
          blockId: this.id,
          addressKey: 'url',
          kind: 'attachment',
          file,
          expectedAddress: '',
          buildSuccessPatch: info => ({
            url: info.url,
            name: info.name,
            size: info.size,
            type: info.type,
            icon: getAttachmentIcon(info.type),
          }),
        });
        return;
      }

      const url = this.fileService.createObjectURL(file);
      this.setInitProps({
        name: file.name,
        size: file.size,
        type: file.type,
        icon: getAttachmentIcon(file.type),
        url
      });
      this.uploadFile(url);
    } catch (e) {
      console.error('选择文件失败', e);
    }
  };

  retryUpload(): void {
    if (this.isReadonly) return;
    void this.doc.uploads?.retry(this.id);
  }

  cancelUpload(): void {
    if (this.isReadonly) return;
    this.doc.uploads?.cancel(this.id);
  }

  uploadFile(url: string) {
    if (this._isGone() || this.isReadonly || this.props.url !== url || !this.fileService.isLocalObjectURL(url)) return;

    const file = this.fileService.getFileByObjectURL(url);
    // 缺少 File 既可能是协同上传，也可能是重新打开后丢失了本地文件。
    // 仅展示未就绪和重新选择入口，不清空共享数据，仍接收远端完成通知。
    if (!file) return;

    if (this.doc.uploads) {
      void this.doc.uploads.adoptLegacyLocalUpload({
        blockId: this.id,
        addressKey: 'url',
        kind: 'attachment',
        file,
        legacyUrl: url,
        buildSuccessPatch: info => ({
          url: info.url,
          name: info.name,
          size: info.size,
          type: info.type,
          icon: getAttachmentIcon(info.type),
        }),
      }).finally(() => {
        try {
          this.fileService.removeObjectURL(url);
        } catch {
          // ignore
        }
      });
      return;
    }

    if (this.uploadAttempt?.url === url) return;
    const upload = trackPendingFileUpload(this.doc, this.id, 'url', url);
    const attempt = this.uploadAttempt = {url};
    const canApply = () => !upload.cancelled && !this._isGone() && !this.isReadonly &&
      this.uploadAttempt === attempt && this.props.url === url;
    this.failedUrl = undefined;
    this.uploadProgress = 0;
    this.changeDetectorRef.markForCheck();

    Promise.resolve().then(() => this.fileService.uploadAttachment(file, (p) => {
      if (!canApply()) return;
      this.uploadProgress = Math.min(p, 99);
      this.changeDetectorRef.detectChanges();
    }, {signal: upload.signal})).then(info => {
      if (!canApply()) return;
      this.setInitProps({
        url: info.url,
        name: info.name,
        size: info.size,
        type: info.type,
        icon: getAttachmentIcon(info.type),
      });
      upload.complete();
      this.uploadProgress = 100;
      this.changeDetectorRef.markForCheck();
    }).catch(() => {
      if (!canApply()) return;
      this.doc.messageService.warn('上传失败');
      this.failedUrl = url;
      this.uploadProgress = 100;
      this.changeDetectorRef.markForCheck();
    }).finally(() => {
      this.fileService.removeObjectURL(url);
      upload.settle();
      if (this.uploadAttempt === attempt) this.uploadAttempt = undefined;
    });
  }
}
