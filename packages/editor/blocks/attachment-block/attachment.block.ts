import {ChangeDetectionStrategy, Component} from "@angular/core";
import {BaseBlockComponent, DOC_FILE_SERVICE_TOKEN, DocFileService} from "../../framework";
import {CsIconComponent} from "@cses/ui";
import {AttachmentBlockModel} from "./index";
import {FileSizePipe} from "./file-size.pipe";
import {getAttachmentFileIcon, getAttachmentIcon} from "./icons";
import {splitAttachmentName} from './attachment-name';
import {trackPendingFileUpload} from '../../framework/doc/pending-file-uploads';

@Component({
  selector: 'div.attachment-block',
  template: `
    @if (!props.url) {
      <div class="attachment-block__empty" contenteditable="false">
        <cs-icon csType="file-unknown" useSvg />
        <span>上传文件</span>
      </div>
    } @else {
      @let unavailable = isPeerUploading || failedUrl === props.url;
      @let uploading = uploadAttempt?.url === props.url && uploadProgress !== 100;
      <div class="attachment-block__icon-wrapper">
        @if (!unavailable && uploading) {
          <div class="attachment-block__progress">
            <svg viewBox="0 0 36 36" aria-hidden="true">
              <circle cx="18" cy="18" r="15.5" fill="none" stroke="var(--bc-border-color)" stroke-width="3"/>
              <circle cx="18" cy="18" r="15.5" fill="none" stroke="var(--bc-active-color)" stroke-width="3"
                      stroke-dasharray="97.4" [attr.stroke-dashoffset]="97.4 - (97.4 * uploadProgress / 100)"
                      stroke-linecap="round" transform="rotate(-90 18 18)"/>
            </svg>
            <span>{{ uploadProgress }}%</span>
          </div>
        } @else {
          <cs-icon [csType]="fileIcon" useSvg />
        }
      </div>
      <div class="attachment-block__info">
        @let fileName = splitAttachmentName(props.name);
        <div class="attachment-block__name" spellcheck="false" [title]="props.name"><span class="attachment-block__name-stem">{{ fileName.stem }}</span><span class="attachment-block__name-extension">{{ fileName.extension }}</span></div>
      </div>
      @if (unavailable || uploading || props.size != null) {
        <div class="attachment-block__size">{{ unavailable ? (failedUrl === props.url ? '上传失败' : '附件未就绪') : uploading ? '上传中...' : (props.size | fileSize) }}</div>
      }
      @if (unavailable && !isReadonly) {
        <button type="button" class="attachment-block__retry"
                (mousedown)="$event.stopPropagation()"
                (click)="$event.stopPropagation(); inputLocalFile()">重新上传</button>
      }
    }
  `,
  standalone: true,
  imports: [CsIconComponent, FileSizePipe],
  changeDetection: ChangeDetectionStrategy.OnPush
})
export class AttachmentBlockComponent extends BaseBlockComponent<AttachmentBlockModel> {
  protected uploadProgress = 100;
  protected failedUrl?: string;
  protected readonly splitAttachmentName = splitAttachmentName;
  protected uploadAttempt?: {url: string};

  protected get fileIcon(): string {
    return getAttachmentFileIcon(this.props.type, this.props.name);
  }

  private _fileService?: DocFileService;

  private get fileService() {
    return this._fileService ??= this.doc.injector.get<DocFileService>(DOC_FILE_SERVICE_TOKEN);
  }

  get isPeerUploading(): boolean {
    const url = this.props.url;
    return !!url && this.fileService.isLocalObjectURL(url) && !this.fileService.getFileByObjectURL(url);
  }

  override ngOnInit() {
    super.ngOnInit();
    if (!this.props.url) return;

    if (!this.props.url.startsWith('http') && !this.props.url.startsWith('data:')) {
      const url = this.props.url;
      if (this.fileService.isLocalObjectURL(url) && this.fileService.getFileByObjectURL(url)) {
        trackPendingFileUpload(this.doc, this.id, 'url', url);
      }
      // 初始挂载期间文档暂时只读；等宿主发布最终权限后再恢复本地上传。
      queueMicrotask(() => this.uploadFile(url));
    }
  }

  inputLocalFile = async () => {
    if (this.isReadonly) return;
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

  uploadFile(url: string) {
    if (this._isGone() || this.isReadonly || this.props.url !== url || !this.fileService.isLocalObjectURL(url)) return;
    if (this.uploadAttempt?.url === url) return;

    const file = this.fileService.getFileByObjectURL(url);
    // 缺少 File 既可能是协同上传，也可能是重新打开后丢失了本地文件。
    // 仅展示未就绪和重新选择入口，不清空共享数据，仍接收远端完成通知。
    if (!file) return;

    const upload = trackPendingFileUpload(this.doc, this.id, 'url', url);
    const attempt = this.uploadAttempt = {url};
    const canApply = () => !upload.cancelled && !this._isGone() && !this.isReadonly &&
      this.uploadAttempt === attempt && this.props.url === url;
    this.failedUrl = undefined;
    this.uploadProgress = 0;
    this.changeDetectorRef.markForCheck();

    Promise.resolve().then(() => this.fileService.uploadAttachment(file, (p) => {
      // 上传期间块可能被本地/远端删除：detectChanges on destroyed view 会抛错
      if (!canApply()) return;
      this.uploadProgress = Math.min(p, 99);
      this.changeDetectorRef.detectChanges();
    }, {signal: upload.signal})).then(info => {
      // 块已删：跳过 setInitProps（否则写入 detached Y.Map，undo 时复活孤儿块）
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
