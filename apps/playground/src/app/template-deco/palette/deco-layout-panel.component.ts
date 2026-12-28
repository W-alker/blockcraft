import { ChangeDetectionStrategy, ChangeDetectorRef, Component, OnDestroy, OnInit, inject, input, signal } from '@angular/core'
import {
  BlockCraftDoc,
  BlockLockError,
  BlockPlacementLayer,
} from '@ccc/blockcraft'
import { Subscription } from 'rxjs'
import { ActiveDecoService, DecoBlockRef } from '../core/active-deco.service'
import { applyPlacement, flowPlacementModeFromProps, isPlaceableDeco, PlacementMode, PlaceableProps } from '../core/placement'
import { pageColumnContentWidth } from '../decos/_shared/page-size'

/** 面板视图模型：选中物料的一次完整解析结果。一组同源派生数据收成一个对象（P1 单一真源），不拆散 signal。 */
interface PanelVM {
  frozen: boolean
  explicitFrozen: boolean
  canToggleFreeze: boolean
  freezeHint: string | null
  mode: PlacementMode
  floatSide: 'left' | 'right'
  align: 'left' | 'center' | 'right'
  x: number | null
  y: number | null
  layer: BlockPlacementLayer
  deg: number | null
  mb: number | null
  ml: number | null
  mr: number | null
  /** 边距占位符 = 未设值时的**真实生效数**（用户裁定：别写"默认"两个字，直接给数）。 */
  ph: { y: string; mb: string; ml: string; mr: string }
}

/**
 * 未设值时各边距的真实生效数（做占位符）：独占 上/左/右=0、下=主题段间距（就地量 host 的
 * computed marginBottom）；环绕 = 绕排预设（上4 下8 px；文字侧 16px 按列宽换算成%、外侧 0）。
 */
const placeholdersOf = (b: DecoBlockRef): PanelVM['ph'] => {
  const el = (b as unknown as { hostElement?: HTMLElement }).hostElement
  const p = b.props as PlaceableProps | undefined
  if (flowPlacementModeFromProps(p) === 'float') {
    const side = p?.float === 'right' ? 'right' : 'left'
    let sidePct = '2'
    try { const w = pageColumnContentWidth(el!); if (w) sidePct = String(Math.round((16 / w) * 1000) / 10) } catch { /* 量不到列宽就用近似值 */ }
    return { y: '4', mb: '8', ml: side === 'left' ? '0' : sidePct, mr: side === 'left' ? sidePct : '0' }
  }
  let gap = '16'
  try { if (el && p?.mb == null) gap = String(Math.round(parseFloat(getComputedStyle(el).marginBottom) || 16)) } catch { /* 同上 */ }
  return { y: '0', mb: gap, ml: '0', mr: '0' }
}

/**
 * 框架锁状态 → 模板面板语义。冻结真源始终是 readonlyManager；面板不复制锁状态，
 * 只把 self / ancestor / document 与所有权权限翻译成一次性 VM。
 */
const freezeVM = (
  doc: BlockCraftDoc,
  blockId: string,
): Pick<PanelVM, 'frozen' | 'explicitFrozen' | 'canToggleFreeze' | 'freezeHint'> => {
  const manager = doc.readonlyManager
  const resolution = manager.resolve(blockId)
  const explicitFrozen = manager.isExplicitReadonly(blockId)
  const canToggleFreeze = explicitFrozen
    ? manager.canUnlock(blockId)
    : manager.canLock(blockId)
  let freezeHint: string | null = null
  if (resolution.source?.kind === 'document') {
    freezeHint = '文档当前为只读'
  } else if (resolution.source?.kind === 'ancestor') {
    freezeHint = '由上级内容块冻结'
  } else if (resolution.readonly && explicitFrozen && !canToggleFreeze) {
    freezeHint = '只有创建人可以解除冻结'
  } else if (resolution.readonly && explicitFrozen) {
    freezeHint = '块已冻结，解除冻结后可调整排版（含浮于/衬于文字）'
  } else if (!resolution.readonly && !canToggleFreeze) {
    freezeHint = '未识别当前用户，无法冻结'
  }
  return {
    frozen: resolution.readonly,
    explicitFrozen,
    canToggleFreeze,
    freezeHint,
  }
}

/** 纯函数：块 + 锁解析 → 面板 VM。所有同源派生数据一次重建，避免散 signal 状态不一致。 */
const toVM = (doc: BlockCraftDoc, blockId: string, b: DecoBlockRef): PanelVM => {
  const position = doc.placement.getState(blockId)
  const mode = position.mode === 'absolute'
    ? 'absolute'
    : flowPlacementModeFromProps(b.props)
  return {
    ...freezeVM(doc, blockId),
    mode,
    floatSide: b.props?.float === 'right' ? 'right' : 'left',
    align: b.props?.align ?? 'left',
    x: mode === 'absolute' ? Math.round(position.x) : null,
    y: mode === 'absolute' ? position.y : b.props?.y ?? null,
    layer: position.layer,
    deg: (b.props as PlaceableProps | undefined)?.deg ?? null,
    mb: b.props?.mb ?? null,
    ml: b.props?.ml ?? null,
    mr: b.props?.mr ?? null,
    ph: placeholdersOf(b),
  }
}

/**
 * 右侧「排版 / 位置」面板（在"插入装饰"上方）。点中一个装饰物料后：
 * - 「排版方式」使用与编辑器对象一致的文字环绕文案；浮于/衬于文字会自动进入绝对定位，
 *   上下型会自动回到相对定位；模板特有的四周型继续使用 float；
 * - 独占出「对齐 左/中/右」、环绕出「图在左 / 右」，两者共用四向边距盒（上/下 px、左/右列宽%；
 *   独占的左右仅对齐锚定侧可改，x 是悬浮判别位、独占不用 x，见 PlaceableProps 注释）；
 * - 浮于/衬于文字时显示 Figma 检查器式字段格：x/y 均为相对 root 原点的固定 px 与旋转；
 * - 「删除物料」收在标题行右上角图标（悬浮物料绕开了框架选区、键盘删不着，这是唯一删除入口）。
 *
 * 数据源：订阅 `ActiveDecoService.active$`（物料点/拖时 next 自己的 id）+ yDoc `afterAllTransactions`。
 * 两处都走 resolve() → 整体重建一个 vm 对象塞进 signal——新对象引用必变、永不触发 Object.is 判等吞更新
 * （此前 5 个散 signal 逐字段 set 的写法就是为绕开这个坑，现在收敛成 VM 后天然成立）。
 * 写只走 `updateProps` / `applyPlacement`（进 Yjs+撤销），不碰底层。
 */
@Component({
  selector: 'deco-layout-panel',
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <section class="tpl-layout">
      <!-- 标题行：删除收成右上角图标按钮（幽灵态、hover 才变危险色）——不再是底部一整条红按钮 -->
      <div class="tpl-layout__head">
        <span class="tpl-layout__title">排版 / 位置</span>
        @if (vm(); as v) {
          <button class="tpl-layout__del" type="button" title="删除物料" [disabled]="v.frozen" (click)="removeCurrent()"><i class="bc_icon bc_shanchu"></i></button>
        }
      </div>
      @if (vm(); as v) {
        <div class="tpl-layout__freeze">
          <button type="button" [class.is-on]="v.frozen" [disabled]="!v.canToggleFreeze" (click)="toggleFreeze()">
            <i class="bc_icon bc_quanxian"></i>
            {{ v.explicitFrozen ? '解除冻结' : '冻结块' }}
          </button>
          @if (v.freezeHint) {
            <span>{{ v.freezeHint }}</span>
          }
        </div>

        <fieldset class="tpl-layout__controls" [disabled]="v.frozen">
          <div class="tpl-layout__modes">
            <button type="button" [class.is-on]="v.mode==='block'" (click)="setLayout('top-bottom')">
              <i class="bc_icon bc_fuwenben-shangxia"></i><span>上下型</span>
            </button>
            <button type="button" [class.is-on]="v.mode==='float'" (click)="setLayout('float')">
              <i class="bc_icon bc_fuwenben-qianruyou"></i><span>四周型</span>
            </button>
            <button type="button" [class.is-on]="v.mode==='absolute' && v.layer==='under'" (click)="setLayout('under')">
              <i class="bc_icon bc_cengji-xia"></i><span>衬于文字下方</span>
            </button>
            <button type="button" [class.is-on]="v.mode==='absolute' && v.layer==='over'" (click)="setLayout('over')">
              <i class="bc_icon bc_cengji-shang"></i><span>浮于文字上方</span>
            </button>
          </div>

          @if (v.mode==='block') {
            <div class="tpl-layout__seg">
              <span class="tpl-layout__seg-label">对齐</span>
              <span class="tpl-layout__seg-track">
                <button type="button" [class.is-on]="v.align==='left'" (click)="setAlign('left')">左</button>
                <button type="button" [class.is-on]="v.align==='center'" (click)="setAlign('center')">中</button>
                <button type="button" [class.is-on]="v.align==='right'" (click)="setAlign('right')">右</button>
              </span>
            </div>
          }
          @if (v.mode==='float') {
            <div class="tpl-layout__seg">
              <span class="tpl-layout__seg-label">图在</span>
              <span class="tpl-layout__seg-track">
                <button type="button" [class.is-on]="v.floatSide==='left'" (click)="setSide('left')">左侧</button>
                <button type="button" [class.is-on]="v.floatSide==='right'" (click)="setSide('right')">右侧</button>
              </span>
            </div>
          }

          @if (v.mode!=='absolute') {
            <!-- 四向边距盒（独占 + 环绕共用）：上/下 px、左/右 %（随列宽适配）。
                 独占：左右仅对齐锚定侧可改（另一侧 auto 吃剩余，CSS 物理约束）；环绕：float 盒四向全生效 -->
            <div class="tpl-margin-box">
              <label class="tpl-cell tpl-cell--box tpl-margin-box__t"><input type="number" [value]="v.y ?? ''" [placeholder]="v.ph.y" title="上边距" (focus)="clearZero($event)" (change)="setMargin('y', $event)" /><span class="u">px</span></label>
              <label class="tpl-cell tpl-cell--box tpl-margin-box__l" [class.is-off]="v.mode==='block' && v.align!=='left'"><input type="number" [value]="v.ml ?? ''" [placeholder]="v.ph.ml" title="左边距（占列宽%）" [disabled]="v.mode==='block' && v.align!=='left'" (focus)="clearZero($event)" (change)="setMargin('ml', $event)" /><span class="u">%</span></label>
              <span class="tpl-margin-box__icon" title="物料"></span>
              <label class="tpl-cell tpl-cell--box tpl-margin-box__r" [class.is-off]="v.mode==='block' && v.align!=='right'"><input type="number" [value]="v.mr ?? ''" [placeholder]="v.ph.mr" title="右边距（占列宽%）" [disabled]="v.mode==='block' && v.align!=='right'" (focus)="clearZero($event)" (change)="setMargin('mr', $event)" /><span class="u">%</span></label>
              <label class="tpl-cell tpl-cell--box tpl-margin-box__b"><input type="number" [value]="v.mb ?? ''" [placeholder]="v.ph.mb" title="下边距" (focus)="clearZero($event)" (change)="setMargin('mb', $event)" /><span class="u">px</span></label>
            </div>
            <div class="tpl-layout__hint">{{ v.mode==='block' ? '左右边距按列宽百分比、跟随对齐侧生效；切换对齐会清空左右' : '边距控制图文间距；左右按列宽百分比自适应' }}</div>
          }

          @if (v.mode==='absolute') {
            <!-- 悬浮：Figma 检查器式字段格——标签/数值/单位装进同一个描边格，focus 整格点亮 -->
            <div class="tpl-layout__grid">
              <label class="tpl-cell"><span class="k">X</span><input type="number" [value]="v.x ?? ''" (focus)="clearZero($event)" (change)="setX($event)" /><span class="u">px</span></label>
              <label class="tpl-cell"><span class="k">Y</span><input type="number" [value]="v.y ?? ''" (focus)="clearZero($event)" (change)="setY($event)" /><span class="u">px</span></label>
            </div>
            <div class="tpl-layout__grid">
              <label class="tpl-cell"><span class="k">旋转</span><input type="number" [value]="v.deg ?? ''" placeholder="0" (focus)="clearZero($event)" (change)="setDeg($event)" /><span class="u">°</span></label>
            </div>
            <div class="tpl-layout__hint">衬于文字下方仍高于页面背景；浮于文字上方位于普通内容上方。</div>
          }
        </fieldset>
      } @else {
        <div class="tpl-layout__empty">点中一个物料，调它的排版 / 位置</div>
      }
    </section>
  `,
  styles: [`
    /* ── 结构节奏：标题行(含删除) → 模式分段器 → 情境控件组；间距 12/8 两级 ── */
    .tpl-layout{ display:flex; flex-direction:column; gap:12px; padding:14px; border-bottom:1px solid var(--sp-rule); background:var(--sp-paper); color:var(--sp-ink) }
    .tpl-layout__head{ display:flex; align-items:center; justify-content:space-between }
    .tpl-layout__title{ font-size:12px; font-weight:700; color:var(--sp-ink); letter-spacing:.01em }
    .tpl-layout__empty{ font-size:12px; color:var(--sp-ink-3); padding:2px 0 4px }
    .tpl-layout__hint{ font-size:11px; color:var(--sp-ink-3); line-height:1.55 }
    .tpl-layout__controls{ min-width:0; display:flex; flex-direction:column; gap:12px; margin:0; padding:0; border:0 }
    .tpl-layout__controls:disabled{ opacity:.5 }
    .tpl-layout__controls:disabled button,
    .tpl-layout__controls:disabled label{ cursor:not-allowed }

    /* ── 冻结：锁操作独立于布局 fieldset，冻结后创建人仍可在这里解除。 ── */
    .tpl-layout__freeze{ display:flex; flex-direction:column; align-items:stretch; gap:5px }
    .tpl-layout__freeze button{ display:flex; align-items:center; justify-content:center; gap:6px; height:30px; border:1px solid var(--sp-rule); border-radius:0; background:var(--sp-paper-elevated); color:var(--sp-ink); font-size:12px; font-weight:600; cursor:pointer; transition:border-color 120ms ease, color 120ms ease, background-color 120ms ease }
    .tpl-layout__freeze button:hover:not(:disabled){ border-color:var(--sp-cobalt); color:var(--sp-cobalt); background:var(--sp-cobalt-wash) }
    .tpl-layout__freeze button.is-on{ border-color:var(--sp-cobalt); color:var(--sp-cobalt); background:var(--sp-cobalt-wash); font-weight:700 }
    .tpl-layout__freeze button:disabled{ border-color:var(--sp-rule); color:var(--sp-ink-3); background:var(--sp-paper-recessed); cursor:not-allowed }
    .tpl-layout__freeze span{ font-size:11px; color:var(--sp-ink-3); line-height:1.5 }

    /* ── 模式分段器：零圆角精密槽 + 激活反色/钴蓝 ── */
    .tpl-layout__modes{ display:grid; grid-template-columns:repeat(2, minmax(0,1fr)); gap:2px; padding:2px; background:var(--sp-paper-recessed); border:1px solid var(--sp-rule); border-radius:0 }
    .tpl-layout__modes button{ display:flex; align-items:center; justify-content:flex-start; gap:6px; min-width:0; padding:6px 8px; border:1px solid transparent; border-radius:0; background:transparent; font-size:12px; color:var(--sp-ink-2); cursor:pointer; white-space:nowrap; transition:background-color 120ms ease, color 120ms ease, border-color 120ms ease }
    .tpl-layout__modes button i{ flex:none; font-size:15px }
    .tpl-layout__modes button span{ min-width:0; overflow:hidden; text-overflow:ellipsis }
    .tpl-layout__modes button:hover:not(.is-on){ color:var(--sp-ink); background:var(--sp-paper-elevated) }
    .tpl-layout__modes button.is-on{ background:var(--sp-seg-active-bg); border-color:var(--sp-seg-active-border); color:var(--sp-seg-active-text); font-weight:700 }
    .tpl-layout__modes button:focus-visible{ outline:2px solid var(--sp-cobalt); outline-offset:-2px }

    /* ── 行内小分段（对齐 / 图在左右） ── */
    .tpl-layout__seg{ display:flex; align-items:center; gap:8px; font-size:12px }
    .tpl-layout__seg-label{ flex:none; width:3em; color:var(--sp-ink-3) }
    .tpl-layout__seg-track{ flex:1 1 auto; min-width:0; display:flex; gap:2px; padding:2px; background:var(--sp-paper-recessed); border:1px solid var(--sp-rule); border-radius:0 }
    .tpl-layout__seg button{ flex:1 1 0; min-width:0; padding:4px 0; border:1px solid transparent; border-radius:0; background:transparent; font-size:12px; color:var(--sp-ink-2); cursor:pointer; transition:background-color 120ms ease, color 120ms ease }
    .tpl-layout__seg button:hover:not(.is-on){ color:var(--sp-ink) }
    .tpl-layout__seg button.is-on{ background:var(--sp-seg-active-bg); border-color:var(--sp-seg-active-border); color:var(--sp-seg-active-text); font-weight:700 }
    .tpl-layout__seg button:focus-visible{ outline:2px solid var(--sp-cobalt); outline-offset:-2px }

    /* ── 输入统一形制 ── */
    .tpl-layout input[type=number]{ appearance:textfield; -moz-appearance:textfield }
    .tpl-layout input[type=number]::-webkit-inner-spin-button,
    .tpl-layout input[type=number]::-webkit-outer-spin-button{ -webkit-appearance:none; margin:0 }
    .tpl-layout input{ height:26px; border:1px solid var(--sp-rule); border-radius:0; background:var(--sp-paper-elevated); font-family:var(--sp-font-mono); font-size:11.5px; color:var(--sp-ink); box-sizing:border-box; transition:border-color 120ms ease }
    .tpl-layout input:hover:not(:disabled){ border-color:var(--sp-ink-3) }
    .tpl-layout input:focus{ outline:none; border-color:var(--sp-cobalt) }
    .tpl-layout input:disabled{ background:var(--sp-paper-recessed); border-color:var(--sp-rule); color:var(--sp-ink-3); cursor:not-allowed }

    /* ── 检查器字段格 ── */
    .tpl-layout__grid{ display:grid; grid-template-columns:repeat(2, minmax(0,1fr)); gap:8px }
    .tpl-cell{ display:flex; align-items:center; gap:5px; height:28px; padding:0 8px; border:1px solid var(--sp-rule); border-radius:0; background:var(--sp-paper-elevated); box-sizing:border-box; cursor:text; transition:border-color 120ms ease }
    .tpl-cell:hover{ border-color:var(--sp-ink-3) }
    .tpl-cell:focus-within{ border-color:var(--sp-cobalt) }
    .tpl-cell .k{ flex:none; font-family:var(--sp-font-mono); font-size:10.5px; color:var(--sp-ink-3); user-select:none }
    .tpl-cell .u{ flex:none; font-family:var(--sp-font-mono); font-size:10px; color:var(--sp-ink-3); user-select:none }
    .tpl-cell input{ flex:1 1 auto; min-width:0; width:100%; height:auto; padding:0; border:0; background:transparent }
    .tpl-cell input:focus{ outline:none; border:0; box-shadow:none }
    .tpl-cell.is-off{ background:var(--sp-paper-recessed); border-color:var(--sp-rule); cursor:not-allowed; opacity:.6 }
    .tpl-cell--box{ padding:0 6px; gap:2px }
    .tpl-cell--box input{ text-align:center }
    .tpl-margin-box{ display:grid; grid-template-columns:minmax(0,1fr) auto minmax(0,1fr); gap:6px 8px; justify-items:center; align-items:center; padding:10px 8px; background:var(--sp-paper-recessed); border:1px solid var(--sp-rule); border-radius:0 }
    .tpl-margin-box .tpl-cell{ width:100%; max-width:82px }
    .tpl-margin-box__t{ grid-area:1 / 2 }
    .tpl-margin-box__l{ grid-area:2 / 1; justify-self:end }
    .tpl-margin-box__icon{ grid-area:2 / 2; width:20px; height:20px; border:2px solid var(--sp-ink-3); border-radius:0; background:var(--sp-paper-elevated) }
    .tpl-margin-box__r{ grid-area:2 / 3; justify-self:start }
    .tpl-margin-box__b{ grid-area:3 / 2 }

    /* ── 删除按钮 ── */
    .tpl-layout__del{ width:24px; height:24px; display:inline-flex; align-items:center; justify-content:center; border:1px solid transparent; border-radius:0; background:transparent; color:var(--sp-ink-3); font-size:14px; cursor:pointer; transition:color 120ms ease, background-color 120ms ease, border-color 120ms ease }
    .tpl-layout__del:hover:not(:disabled){ color:var(--sp-danger); background:var(--sp-danger-bg); border-color:var(--sp-danger) }
    .tpl-layout__del:focus-visible{ outline:2px solid var(--sp-danger); outline-offset:1px }
    .tpl-layout__del:disabled{ opacity:.35; cursor:not-allowed }
  `],
})
export class DecoLayoutPanelComponent implements OnInit, OnDestroy {
  readonly doc = input.required<BlockCraftDoc>()

  private readonly active = inject(ActiveDecoService)
  /** 视图状态只有这一个 signal（VM 整体重建）；块引用是私有字段，模板不直接碰块。 */
  protected readonly vm = signal<PanelVM | null>(null)
  private currentBlock: DecoBlockRef | null = null
  private currentId: string | null = null
  private readonly sub = new Subscription()
  private readonly onYUpdate = (): void => { this.resolve(); this.cdr.markForCheck() }
  private readonly cdr = inject(ChangeDetectorRef)

  ngOnInit(): void {
    const doc = this.doc()
    this.sub.add(this.active.active$.subscribe(id => {
      this.currentId = id
      this.resolve()
      this.cdr.markForCheck()
    }))
    this.sub.add(doc.readonlyManager.stateChange$.subscribe(() => {
      this.resolve()
      this.cdr.markForCheck()
    }))
    this.sub.add(doc.selection.changeObserve().subscribe(selection => {
      const id =
        selection?.isInSameBlock &&
        selection.anchor.type === 'selected' &&
        selection.head.type === 'selected'
          ? selection.anchor.blockId
          : null
      if (id && isPlaceableDeco(this.safeFlavour(id))) {
        this.active.set(id)
      } else if (selection) {
        this.active.set(null)
      }
    }))
    doc.yDoc.on('afterAllTransactions', this.onYUpdate)   // 迁移/拖动改了 props → 重解析回显
  }
  ngOnDestroy(): void {
    this.sub.unsubscribe()
    this.doc().yDoc.off('afterAllTransactions', this.onYUpdate)
  }

  // 按当前 id 解析出装饰物料 → 存块引用（写入口用）+ 整体重建 VM（回显用）
  private resolve(): void {
    const doc = this.doc()
    let b: DecoBlockRef | null = null
    if (this.currentId) { try { b = doc.getBlockById(this.currentId) as unknown as DecoBlockRef } catch { b = null } }
    this.currentBlock = b && isPlaceableDeco(b.flavour) ? b : null
    this.vm.set(this.currentBlock && this.currentId ? toVM(doc, this.currentId, this.currentBlock) : null)
  }

  // 对象布局切换：浮于/衬于自动绝对定位，上下型自动回流；四周型是模板特有的 float。
  protected setLayout(layout: 'top-bottom' | 'float' | BlockPlacementLayer): void {
    if (!this.canEditCurrent()) return
    const doc = this.doc()
    if (layout === 'top-bottom') {
      applyPlacement(doc, this.currentId!, 'block')
      return
    }
    if (layout === 'float') {
      applyPlacement(doc, this.currentId!, 'float')
      return
    }
    doc.crud.transact(() => {
      this.currentBlock!.updateProps({float: null})
      doc.placement.setObjectLayout(this.currentId!, layout)
    })
  }
  // 环绕换边：已在 float 模式，改 float 值即可
  protected setSide(s: 'left' | 'right'): void {
    if (this.canEditCurrent()) this.currentBlock!.updateProps({ float: s })
  }

  // ── 独占：对齐 + 四向边距（不碰 x——x 一有值就变悬浮，独占的水平位置语义是对齐） ──
  /** 切对齐同时清空左右边距：左右的"锚定侧"换了，旧值的参照基准已失义，留着会在新侧莫名顶开一块。 */
  protected setAlign(a: 'left' | 'center' | 'right'): void {
    if (this.canEditCurrent()) this.currentBlock!.updateProps({ align: a, ml: null, mr: null })
  }
  /**
   * 四向边距统一入口（独占 + 环绕共用）：y=上 px、mb=下 px、ml/mr=左右（**列宽百分比**）。
   * 留空 = 传 null 删 prop → 回落默认（独占下=主题段间距；环绕=绕排预设）。⚠️ 别复用 setY——那个会连带写 x（把独占顶成悬浮）。
   */
  protected setMargin(key: 'y' | 'mb' | 'ml' | 'mr', e: Event): void {
    if (!this.canEditCurrent()) return
    const raw = (e.target as HTMLInputElement).value.trim()
    this.currentBlock!.updateProps({ [key]: raw === '' ? null : Math.round(Number(raw) || 0) })
  }
  /** 数字输入聚焦时值为 0 → 清空：直接输新数不用先删"0"（失焦没输入会走 change 的空值分支回落默认，恰与 0 等效）。 */
  protected clearZero(e: Event): void {
    const input = e.target as HTMLInputElement
    if (input.value === '0') input.value = ''
  }

  // 输入框改 x/y（仅悬浮态显示）：两个一起写，避免只设一个 → 另一个 top/left 变 auto 的怪状态
  protected setX(e: Event): void {
    if (this.canEditCurrent()) {
      this.doc().placement.updateAbsolute(this.currentId!, {x: this.num(e)})
    }
  }
  protected setY(e: Event): void {
    if (this.canEditCurrent()) {
      this.doc().placement.updateAbsolute(this.currentId!, {y: this.num(e)})
    }
  }

  /** 旋转角度°（悬浮域专属，同 layer；回流由 applyPlacement 清除）。留空 = 不旋转（删 prop）。 */
  protected setDeg(e: Event): void {
    if (!this.canEditCurrent()) return
    const raw = (e.target as HTMLInputElement).value.trim()
    this.currentBlock!.updateProps({ deg: raw === '' ? null : Math.round(Number(raw) || 0) })
  }

  /** 冻结状态不进普通内容 undo；所有权、继承锁和缺失身份错误统一翻译成模板文案。 */
  protected toggleFreeze(): void {
    if (!this.currentId) return
    const doc = this.doc()
    const manager = doc.readonlyManager
    const explicit = manager.isExplicitReadonly(this.currentId)
    const allowed = explicit
      ? manager.canUnlock(this.currentId)
      : manager.canLock(this.currentId)
    if (!allowed) return
    try {
      doc.setBlockReadonly(
        this.currentId,
        !explicit,
        explicit ? undefined : {kind: 'template'},
      )
    } catch (error) {
      if (!(error instanceof BlockLockError)) throw error
      doc.messageService.warn(this.lockErrorMessage(error))
    }
  }

  // 删除当前物料（悬浮物料键盘删不着，这是它唯一删除入口）
  protected removeCurrent(): void {
    if (!this.canEditCurrent()) return
    this.doc().crud.deleteBlockById(this.currentId!)
    this.active.set(null)
  }

  private canEditCurrent(): boolean {
    return !!this.currentId
      && !!this.currentBlock
      && !this.doc().isBlockReadonly(this.currentId)
  }

  private lockErrorMessage(error: BlockLockError): string {
    switch (error.reason) {
      case 'missing-user': return '未识别当前用户，无法操作冻结'
      case 'inherited': return '请在上级内容块解除冻结'
      case 'root': return '根内容块不能冻结'
      case 'owned-by-other': return '无法覆盖其他创建人的冻结'
      case 'unauthorized': return '只有创建人可以解除冻结'
    }
  }

  private safeFlavour(blockId: string): string | undefined {
    try {
      return this.doc().getBlockById(blockId).flavour
    } catch {
      return undefined
    }
  }

  private num(e: Event): number { return Math.round(Number((e.target as HTMLInputElement).value) || 0) }
}
