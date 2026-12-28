import {ChangeDetectionStrategy, Component, OnDestroy, OnInit, input, signal} from '@angular/core'
import {
  BlockCraftDoc,
  STICKER_PRESETS,
  getStickerPreset,
  renderStickerDataUrl,
  setStickerColor,
  type StickerBlockProps,
} from '@ccc/blockcraft'
import {Subscription} from 'rxjs'
import {resolveContentInsertionTarget} from './content-block-insertion'

@Component({
  selector: 'sticker-demo-panel',
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <section class="stickers">
      <div class="stickers__head">
        <strong>可编辑贴纸 · 演示</strong>
        <span>SVG 预设 / 稀疏改色</span>
      </div>
      <div class="stickers__catalog">
        @for (preset of presets; track preset.id + '@' + preset.version) {
          <button type="button" [attr.aria-label]="'插入' + preset.label"
                  (mousedown)="$event.preventDefault()" (click)="insert(preset.id, preset.version)">
            <img [src]="preview(preset.id, preset.version)" alt="" />
            <span>{{ preset.label }}</span>
          </button>
        }
      </div>
      @if (selectedProps(); as props) {
        @if (presetOf(props); as preset) {
          <div class="stickers__editor">
            <div class="stickers__subhead">
              <strong>{{ preset.label }}</strong>
              <button type="button" (click)="reset()">恢复默认</button>
            </div>
            @for (slot of colorSlots(props); track slot.key) {
              <label class="stickers__slot">
                <span>{{ slot.key }}</span>
                <input type="color" [value]="slot.value"
                       [attr.aria-label]="'贴纸颜色 ' + slot.key"
                       (input)="changeColor(slot.key, $event)" />
                <code>{{ slot.value }}</code>
              </label>
            }
            <p>文档实例只存预设 ID、版本、尺寸及改动过的颜色。</p>
            <pre>{{ serialized() }}</pre>
          </div>
        } @else {
          <p class="stickers__empty">此贴纸所需的预设版本不可用。</p>
        }
      } @else {
        <p class="stickers__empty">插入或选中贴纸后，可分别调整颜色。</p>
      }
    </section>
  `,
  styles: [`
    :host { display:block; border-bottom:1px solid var(--sp-rule); }
    .stickers { padding:12px 14px; background:var(--sp-paper); font-size:12px; color:var(--sp-ink); }
    .stickers__head,.stickers__subhead { display:flex; align-items:center; justify-content:space-between; gap:8px; }
    .stickers__head strong { font-weight:700; color:var(--sp-ink); }
    .stickers__head span { font-family:var(--sp-font-mono); color:var(--sp-ink-3); font-size:10px; }
    .stickers__catalog { display:grid; grid-template-columns:repeat(3,minmax(0,1fr)); gap:6px; margin-top:10px; }
    .stickers__catalog button { display:flex; flex-direction:column; align-items:center; gap:4px; min-width:0; padding:8px 3px; border:1px solid var(--sp-rule); border-radius:0; background:var(--sp-paper-elevated); cursor:pointer; color:var(--sp-ink-2); font-size:10.5px; transition:border-color 120ms ease, background-color 120ms ease; }
    .stickers__catalog button:hover { border-color:var(--sp-cobalt); background:var(--sp-cobalt-wash); color:var(--sp-ink); }
    .stickers__catalog img { width:40px; height:40px; object-fit:contain; }
    .stickers__editor { margin-top:12px; padding-top:10px; border-top:1px solid var(--sp-rule); }
    .stickers__subhead button { border:0; background:transparent; color:var(--sp-cobalt); cursor:pointer; font-size:11px; font-weight:600; }
    .stickers__slot { display:grid; grid-template-columns:1fr 36px 75px; align-items:center; gap:8px; margin-top:6px; color:var(--sp-ink-2); }
    .stickers__slot input { width:32px; height:25px; padding:0; border:0; background:transparent; cursor:pointer; }
    .stickers__slot code { font-family:var(--sp-font-mono); font-size:10px; color:var(--sp-ink-3); }
    .stickers__editor p,.stickers__empty { margin:9px 0 0; color:var(--sp-ink-3); font-size:10.5px; line-height:1.5; }
    .stickers__editor pre { max-height:95px; margin:5px 0 0; padding:8px; overflow:auto; border:1px solid var(--sp-code-border); border-radius:0; background:var(--sp-code-bg); color:var(--sp-code-text); font-family:var(--sp-font-mono); font-size:10px; white-space:pre-wrap; overflow-wrap:anywhere; }
  `],
})
export class StickerDemoPanelComponent implements OnInit, OnDestroy {
  readonly doc = input.required<BlockCraftDoc>()
  protected readonly presets = STICKER_PRESETS
  protected readonly selectedId = signal<string | null>(null)
  protected readonly selectedProps = signal<StickerBlockProps | null>(null)
  private readonly subscriptions = new Subscription()

  ngOnInit(): void {
    const doc = this.doc()
    this.subscriptions.add(doc.selection.selectionChange$.subscribe(() => this.refresh()))
    this.subscriptions.add(doc.onMetaUpdate$.subscribe(() => this.refresh()))
    this.refresh()
  }

  ngOnDestroy(): void {
    this.subscriptions.unsubscribe()
  }

  protected preview(id: string, version: number): string {
    return renderStickerDataUrl(id, version, null) ?? ''
  }

  protected presetOf(props: StickerBlockProps) {
    return getStickerPreset(props.presetId, props.presetVersion)
  }

  protected colorSlots(props: StickerBlockProps): {key: string; value: string}[] {
    const preset = this.presetOf(props)
    return preset ? Object.entries(preset.colors).map(([key, value]) => ({
      key, value: props.colors?.[key] ?? value,
    })) : []
  }

  protected serialized(): string {
    const props = this.selectedProps()
    return props ? JSON.stringify({
      presetId: props.presetId,
      presetVersion: props.presetVersion,
      ...(props.colors ? {colors: props.colors} : {}),
    }, null, 2) : ''
  }

  protected insert(id: string, version: number): void {
    const doc = this.doc()
    if (doc.isReadonly) return
    const target = resolveContentInsertionTarget(doc, 'sticker')
    if (!target) {
      doc.messageService.warn('当前没有可插入贴纸的位置')
      return
    }
    const snapshot = doc.schemas.createSnapshot('sticker', [id, undefined, version])
    const inserted = doc.crud.insertBlocks(target.parentId!, target.getIndexOfParent() + 1, [snapshot])
    if (inserted.length) {
      this.selectedId.set(inserted[0].id)
      doc.selection.selectOrSetCursorAtBlock(inserted[0], true)
      this.refresh()
    }
  }

  protected changeColor(slot: string, event: Event): void {
    const doc = this.doc()
    const props = this.selectedProps()
    const preset = props && this.presetOf(props)
    const id = this.selectedId()
    if (!preset || !id || doc.isReadonly) return
    const value = (event.target as HTMLInputElement).value
    const colors = setStickerColor(preset, props.colors, slot, value)
    doc.crud.updateBlockProps(id, {colors: Object.keys(colors).length ? colors : null})
    this.refresh()
  }

  protected reset(): void {
    const doc = this.doc()
    const id = this.selectedId()
    if (!id || doc.isReadonly) return
    doc.crud.updateBlockProps(id, {colors: null})
    this.refresh()
  }

  private refresh(): void {
    const selectionId = this.doc().selection.value?.head.blockId
    const selected = selectionId ? this.getSticker(selectionId) : null
    const retained = this.selectedId() ? this.getSticker(this.selectedId()!) : null
    const block = selected ?? retained
    this.selectedId.set(block?.id ?? null)
    this.selectedProps.set(block ? {...block.props as StickerBlockProps} : null)
  }

  private getSticker(id: string): BlockCraft.BlockComponent | null {
    try {
      const block = this.doc().getBlockById(id)
      return block?.flavour === 'sticker' ? block : null
    } catch {
      return null
    }
  }
}
