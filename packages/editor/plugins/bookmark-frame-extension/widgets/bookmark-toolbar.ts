import { ChangeDetectionStrategy, Component, computed, effect, input, untracked } from "@angular/core";
import { BcFloatToolbarComponent, BcFloatToolbarItemComponent, BcOverlayTriggerDirective } from "../../../components";
import { AsyncPipe } from "@angular/common";
import { HostUrlPipe } from "../../../blocks";
import {LinkBlockMenuState, resolveLinkBlockTarget, runLinkViewChange} from '../../link-view-utils';

@Component({
  selector: "div.iframe-toolbar",
  template: `
    <bc-float-toolbar (onItemClick)="onItemClick($event)" direction="row">
      <a class="link" [href]="block().props.url"
         target="_blank">{{ block().props.url | hostUrl }}</a>
      @if (!(doc().readonlySwitch$ | async) && !block().isReadonly) {
        <span class="bc-float-toolbar__divider"></span>
        <bc-float-toolbar-item [expandable]="true" [bcOverlayTrigger]="viewModeTpl"
                               [positions]="['bottom-left', 'bottom-right', 'top-right', 'top-left']" [offsetY]="8">
          卡片视图
        </bc-float-toolbar-item>
      }
    </bc-float-toolbar>

    <ng-template #viewModeTpl>
      <bc-float-toolbar direction="column" (onItemClick)="switchViewMode($event)">
        @if (blockView.loading()) {
          <bc-float-toolbar-item [disabled]="true">正在解析链接…</bc-float-toolbar-item>
        } @else if (blockView.failed()) {
          <bc-float-toolbar-item [disabled]="true">链接解析失败</bc-float-toolbar-item>
        }
        @for (mode of BOOKMARK_BLOCK_VIEW_MODE_MAP(); track mode[0]) {
          <bc-float-toolbar-item [value]="mode[0]" [name]="mode[0]" [active]="mode[0] === 'card'">
            {{ mode[1] }}
          </bc-float-toolbar-item>
        }
      </bc-float-toolbar>
    </ng-template>
  `,
  styles: [`
    .link {
      display: block;
      color: var(--bc-active-color);
      line-height: 32px;
      max-width: 200px;
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
    }
  `],
  imports: [
    BcFloatToolbarComponent,
    BcFloatToolbarItemComponent,
    BcOverlayTriggerDirective,
    HostUrlPipe,
    AsyncPipe
  ],
  changeDetection: ChangeDetectionStrategy.OnPush
})
export class BookmarkBlockToolbar {
  readonly block = input.required<BlockCraft.IBlockComponents['bookmark']>()

  readonly doc = input.required<BlockCraft.Doc>()

  readonly blockView = new LinkBlockMenuState()
  private conversionAbort?: AbortController
  protected readonly BOOKMARK_BLOCK_VIEW_MODE_MAP = computed(() => {
    const modes = new Map([['inline', '链接视图'], ['card', '卡片视图']])
    const target = this.blockView.target()
    if (target) modes.set('embed', target.label)
    return modes
  })

  private readonly _syncBlockViewEffect = effect(onCleanup => {
    const block = this.block()
    const doc = this.doc()
    untracked(() => {
      this.conversionAbort?.abort()
      if (doc && block && !doc.isReadonly && !block.isReadonly) {
        this.blockView.load(block.props.url, doc)
      } else this.blockView.cancel()
    })
    onCleanup(() => {
      this.conversionAbort?.abort()
      this.blockView.cancel()
    })
  })

  async switchViewMode($event: BcFloatToolbarItemComponent): Promise<void> {
    const block = this.block()
    const doc = this.doc()
    if (!this.isCurrent(block)) return
    const source = block
    const value = $event.value;
    if (value === 'embed') {
      const url = block.props.url
      const expectedFlavour = this.blockView.target()?.flavour
      this.conversionAbort?.abort()
      const controller = new AbortController()
      this.conversionAbort = controller
      try {
        const resolved = await resolveLinkBlockTarget(url, doc, {phase: 'convert', signal: controller.signal})
        if (!resolved || controller.signal.aborted || !this.isCurrent(source) || source.props.url !== url
          || (expectedFlavour && resolved.flavour !== expectedFlavour)) return
        const parent = block.parentBlock
        if (!parent || !doc.canInsertChild(parent.id, resolved.flavour)) {
          doc.messageService.warn('当前位置无法转换为该视图')
          return
        }
        const target = doc.schemas.createSnapshot(resolved.flavour, resolved.params)
        await runLinkViewChange(doc, block, target.id, () => doc.crud.replaceWithSnapshots(block.id, [target]))
      } catch {
        if (!controller.signal.aborted) doc.messageService.warn('链接转换失败，请重试')
      } finally {
        if (this.conversionAbort === controller) this.conversionAbort = undefined
      }
    } else if (value === 'inline') {
      this.conversionAbort?.abort()
      if (!block.parentId || !doc.canInsertChild(block.parentId, 'paragraph')) {
        doc.messageService.warn('当前位置无法插入行内链接')
        return
      }
      const paragraph = doc.schemas.createSnapshot('paragraph', [
        [{ insert: block.props.url, attributes: { 'a:link': block.props.url } }], block.props]
      )
      await runLinkViewChange(doc, block, paragraph.id, () => doc.crud.replaceWithSnapshots(block.id, [paragraph]))
    }
  }

  private isCurrent(source: BlockCraft.BlockComponent): boolean {
    try {
      const doc = this.doc()
      return !doc.isReadonly && this.block() === source
        && !source.isReadonly && doc.getBlockById(source.id) === source
    } catch { return false }
  }

  onItemClick($event: BcFloatToolbarItemComponent) {
    switch ($event.name) {
    }
  }
}
