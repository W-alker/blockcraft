import { ChangeDetectionStrategy, Component, output, input } from "@angular/core";
import { CsTooltipDirective } from '@cses/ui';
import { BcFloatToolbarComponent, BcFloatToolbarItemComponent } from "../../../components";

export interface IAttachmentToolbarItem {
  name: string
  icon: string
  label: string
  /** 仅在编辑模式下显示，默认 false */
  editOnly?: boolean
  /** 附件尚未就绪（未上传或正在上传）时是否仍显示，默认 false */
  showWhenUnavailable?: boolean
}

@Component({
  selector: "div.attachment-toolbar",
  template: `
    <bc-float-toolbar (onItemClick)="onItemClick.emit($event)">
      @if (canUse() && !isReadonly()) {
        <bc-float-toolbar-item icon="bc_bianji_1" name="rename" csTooltip="重命名" aria-label="重命名"></bc-float-toolbar-item>
      }
      @if (canUse() && showPreview()) {
        <bc-float-toolbar-item [icon]="previewIcon()" name="preview" [csTooltip]="previewLabel()" [attr.aria-label]="previewLabel()"></bc-float-toolbar-item>
      }
      @if (canUse()) {
        <bc-float-toolbar-item icon="bc_xiazai" name="download" csTooltip="下载文件" aria-label="下载文件"></bc-float-toolbar-item>
      }

      @for (item of extraItems(); track item.name) {
        @if ((canUse() || item.showWhenUnavailable) && (!item.editOnly || !isReadonly())) {
          <bc-float-toolbar-item [icon]="item.icon" [name]="item.name" [csTooltip]="item.label" [attr.aria-label]="item.label"></bc-float-toolbar-item>
        }
      }

      @if (!isReadonly()) {
        @if (canUse()) {
          <span class="bc-float-toolbar__divider"></span>
        }
        <bc-float-toolbar-item icon="bc_shanchu" name="delete" csTooltip="删除" aria-label="删除"></bc-float-toolbar-item>
      }
    </bc-float-toolbar>
  `,
  imports: [
    BcFloatToolbarComponent,
    BcFloatToolbarItemComponent,
    CsTooltipDirective
  ],
  changeDetection: ChangeDetectionStrategy.OnPush
})
export class AttachmentBlockToolbar {
  readonly doc = input.required<BlockCraft.Doc
/** 附件是否就绪（已上传完成且可访问），控制 rename/preview/download 的可见性 */
>();

  /** 附件是否就绪（已上传完成且可访问），控制 rename/preview/download 的可见性 */
  readonly canUse = input(true);

  readonly isReadonly = input(false
/** 是否显示预览按钮 */
);

  /** 是否显示预览按钮 */
  readonly showPreview = input(false);

  readonly previewIcon = input('bc_eye-open');

  readonly previewLabel = input('预览');

  readonly extraItems = input<IAttachmentToolbarItem[]>([]);

  readonly onItemClick = output<BcFloatToolbarItemComponent>()
}
