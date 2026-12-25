import {ChangeDetectionStrategy, Component, Type, input} from '@angular/core'
import { outputToObservable } from '@angular/core/rxjs-interop';
import {filter, Subject, take, takeUntil} from 'rxjs'
import { CsModalService } from '@cses/ui/modal'
import { CsTooltipDirective } from '@cses/ui/tooltip'
import {BcFloatToolbarComponent, BcFloatToolbarItemComponent, BcOverlayTriggerDirective} from '../../../components'
import {EmbedFrameCreator} from '../../../blocks/embed-blocks/components/embed-source-editor'
import {runLinkViewChange} from '../../link-view-utils'
import {normalizeEmbedUrl} from '../../../blocks/embed-blocks/embed-block/source'
import {captureRelativeSelectionBookmark, type RelativeSelectionBookmark} from '../../../framework/modules/selection/relative-bookmark'

type FrameBlock = BlockCraft.IBlockComponents['embed' | 'figma-embed' | 'juejin-embed']

function isWritable(doc: BlockCraft.Doc, block: FrameBlock) {
  try { return !block.isReadonly && doc.getBlockById(block.id) === block }
  catch { return false }
}

// A source dialog outlives the selection toolbar that opened it. Its lifetime
// belongs to the document and block, since focusing an input clears selection.
function openFrameDialog<T>(doc: BlockCraft.Doc, block: FrameBlock, content: Type<T>, title: string, data: unknown) {
  const release = doc.virtualization.acquireBlockViewLease([block.id])
  const close$ = new Subject<void>()
  let ref: import('@cses/ui/modal').CsModalRef<T>
  try {
    ref = doc.injector.get(CsModalService).open<unknown, unknown, T>({
      content, title, data, injector: doc.injector,
      width: 'min(360px, calc(100vw - 48px))', centered: true, footer: null,
      onCancel: () => close$.next(),
    })
  } catch (error) { release(); throw error }
  // 关闭动画期间立即停止接受写入，视图 lease 在弹窗实际移除后释放。
  const close = () => { close$.next(); ref.close() }
  ref.afterClose.pipe(take(1)).subscribe(() => { close$.next(); close$.complete(); release() })
  block.onDestroy$.pipe(takeUntil(close$)).subscribe(close)
  doc.onDestroy$.pipe(takeUntil(close$)).subscribe(close)
  doc.readonlySwitch$.pipe(filter(Boolean), takeUntil(close$)).subscribe(close)
  return {ref, close, close$}
}

function openSourceEditor(doc: BlockCraft.Doc, block: FrameBlock, bookmark: RelativeSelectionBookmark | null) {
  const schema = doc.schemas.get(block.flavour)
  if (!schema) return
  const {ref, close, close$} = openFrameDialog(doc, block, EmbedFrameCreator, schema.metadata.label, {schema, initialUrl: block.props.url})
  ref.afterClose.pipe(take(1)).subscribe(() => {
    if (bookmark && isWritable(doc, block) && doc.root.hostElement.isConnected) {
      doc.selection.restoreBookmark(bookmark, {reveal: false})
    }
  })
  outputToObservable(ref.componentInstance!.onSubmit).pipe(takeUntil(close$)).subscribe(value => {
    if (isWritable(doc, block)) {
      doc.crud.updateBlockProps(block.id, {url: value})
    }
    close()
  })
  outputToObservable(ref.componentInstance!.onCancel).pipe(takeUntil(close$)).subscribe(close)
}

@Component({
  selector: 'div.iframe-toolbar',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [BcFloatToolbarComponent, BcFloatToolbarItemComponent, BcOverlayTriggerDirective, CsTooltipDirective],
  template: `
    <bc-float-toolbar (onItemClick)="onItemClick($event)">
      @if (!frameBlock().isReadonly) {
        <bc-float-toolbar-item [expandable]="true" [bcOverlayTrigger]="viewModeTpl"
          [positions]="['bottom-left', 'bottom-right', 'top-right', 'top-left']" [offsetY]="8">嵌入视图</bc-float-toolbar-item>
        @if (supportsSourceEditor()) {
          <bc-float-toolbar-item icon="bc_bianji" name="edit" csTooltip="修改嵌入来源" aria-label="修改嵌入来源" tabindex="-1"></bc-float-toolbar-item>
        }
        <span class="bc-float-toolbar__divider"></span>
      }
      <bc-float-toolbar-item icon="bc_huanyige" name="reload" csTooltip="重新加载" aria-label="重新加载"></bc-float-toolbar-item>
      <a [attr.href]="externalUrl" target="_blank" rel="noopener noreferrer" csTooltip="外部打开" aria-label="外部打开">
        <bc-float-toolbar-item icon="bc_tiaozhuan"></bc-float-toolbar-item>
      </a>
    </bc-float-toolbar>
    <ng-template #viewModeTpl>
      <bc-float-toolbar direction="column" (onItemClick)="switchViewMode($event)">
        <bc-float-toolbar-item name="inline" value="inline">链接视图</bc-float-toolbar-item>
        <bc-float-toolbar-item name="card" value="card">卡片视图</bc-float-toolbar-item>
        <bc-float-toolbar-item [active]="true">嵌入视图</bc-float-toolbar-item>
      </bc-float-toolbar>
    </ng-template>
  `,
  styles: [`a { display: flex; color: inherit; text-decoration: none; }`],
})
export class EmbedFrameBlockToolbar {
  readonly frameBlock = input.required<FrameBlock>();
  readonly doc = input.required<BlockCraft.Doc>();

  protected get externalUrl(): string | null {
    try {
      const frameBlock = this.frameBlock();
      if (this.doc().getBlockById(frameBlock.id) !== frameBlock) return null
      return normalizeEmbedUrl(frameBlock.props.url)
    } catch {
      return null
    }
  }

  private writable() {
    return isWritable(this.doc(), this.frameBlock())
  }
  protected supportsSourceEditor() {
    const frameBlock = this.frameBlock();
    return frameBlock.flavour === 'embed' || frameBlock.flavour === 'figma-embed' || frameBlock.flavour === 'juejin-embed'
  }
  switchViewMode(item: BcFloatToolbarItemComponent) {
    if (!this.writable()) return
    const url = this.frameBlock().props.url
    const value = item.value;
    const flavour = value === 'card' ? 'bookmark' : value === 'inline' ? 'paragraph' : null
    const doc = this.doc();
    if (!flavour || !doc.schemas.has(flavour)) return
    const frameBlock = this.frameBlock();
    if (!frameBlock.parentId || !doc.canInsertChild(frameBlock.parentId, flavour)) {
      doc.messageService.warn('当前位置无法转换为该视图')
      return
    }
    if (value === 'card') {
      const bookmark = doc.schemas.createSnapshot('bookmark', [url])
      void runLinkViewChange(doc, frameBlock, bookmark.id, () => this.doc().crud.replaceWithSnapshots(this.frameBlock().id, [bookmark]))
    } else if (value === 'inline') {
      const paragraph = doc.schemas.createSnapshot('paragraph', [[{insert: url, attributes: {'a:link': url}}]])
      void runLinkViewChange(doc, frameBlock, paragraph.id, () => this.doc().crud.replaceWithSnapshots(this.frameBlock().id, [paragraph]))
    }
  }

  private editSource(item: BcFloatToolbarItemComponent) {
    if (!this.writable() || !this.supportsSourceEditor()) return
    const bookmark = captureRelativeSelectionBookmark(this.doc().selection.value, this.doc())
    // The toolbar suppresses mousedown focus. Give the modal a local return
    // target so closing it cannot focus the editor root and scroll to its top.
    item.hostEle.focus({preventScroll: true})
    openSourceEditor(this.doc(), this.frameBlock(), bookmark)
  }

  onItemClick(item: BcFloatToolbarItemComponent) {
    const name = item.name;
    if (name === 'reload') this.frameBlock().reloadIframe()
    if (name === 'edit') this.editSource(item)
  }
}
