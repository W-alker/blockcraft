import {TEXT_TOOLBAR_INTERACTION} from './interaction-config'
import { outputToObservable } from '@angular/core/rxjs-interop';
export {TEXT_TOOLBAR_INTERACTION} from './interaction-config'
import {BindHotKey, DocPlugin, UIEventStateContext} from "../../framework";
import {animationFrameScheduler, auditTime, EMPTY, fromEvent, Subject, Subscription, switchMap, takeUntil, timer} from "rxjs";
import {ComponentRef} from "@angular/core";
import {FloatTextToolbarComponent, IToolbarMenuItem} from "./widgets/toolbar.component";
import {OverlayRef} from "@angular/cdk/overlay";
import {ITextCommonAttrs, TextToolbarUtils} from "./utils";
import {BcFloatToolbarItemComponent} from "../../components";
import {calcFloatToolbarPosition} from "./toolbar-position";
import {isFloatTextToolbarSelection} from "./selection";
import {isSelectionAlive} from "../../framework/modules/selection/liveness";
import type {IBlockModelContentChange} from "../../framework/doc/model-graph";
import {getSelectionFormatBlockIds} from "../../framework/utils/selection-format-blocks";
import {isExternalModalOpen} from "./external-modal";

export interface FloatTextToolbarPluginOptions {
  /** 只控制浮层，保留格式快捷键。默认开启。 */
  enabled?: boolean;
  /**
   * 追加到工具栏末尾的自定义按钮
   */
  extraItems?: IToolbarMenuItem[]

  /** 只读选区专用动作；默认不显示，点击前重新检查 visible。 */
  readonlyExtraItems?: IToolbarMenuItem[]

  /** 默认跟随编辑开关；independent 仅让只读动作独立于 enabled 和 textToolbar.enabled。 */
  readonlyDisplayPolicy?: 'follow-editing' | 'independent';

  /**
   * 自定义按钮点击回调。返回 true 表示已处理。
   */
  onExtraItemClick?: (item: BcFloatToolbarItemComponent, doc: BlockCraft.Doc) => boolean
}

export class FloatTextToolbarPlugin extends DocPlugin {
  override readonly interactionConfigs = [TEXT_TOOLBAR_INTERACTION]
  override name = 'float-text-toolbar';
  override version = 1.0;

  private _sub: Subscription = new Subscription();
  private toolbarOvr?: OverlayRef;
  private _cpr?: ComponentRef<FloatTextToolbarComponent>;
  private _connectElement?: HTMLElement;
  private _originRectGetter?: () => DOMRect | null;
  private _updatePosition?: () => void;
  private _openReadonly = false;
  private _closeCpr$?: Subject<void>;
  private readonly _cancelPendingOpen$ = new Subject<void>();
  private _undoRefreshQueued = false;
  private _destroyed = false;

  protected utils!: TextToolbarUtils;
  private enabled: boolean;
  private activeCommonAttrs: ITextCommonAttrs = {
    attrs: new Map(),
    colors: {},
    props: {}
  };

  constructor(private options?: FloatTextToolbarPluginOptions) {
    super();
    this.enabled = options?.enabled !== false;
  }

  setEnabled(enabled: boolean): void {
    this.enabled = enabled;
    if (!enabled && !this.hasIndependentReadonlyDisplay()) {
      this._cancelPendingOpen$.next();
      this.closeToolbar();
    }
  }

  private _isSelectionReadonly(selection: BlockCraft.Selection) {
    return this.doc.isReadonly || (this.doc.readonlyManager?.isSelectionReadonly(selection) ?? false);
  }

  private hasIndependentReadonlyActions(): boolean {
    return this.options?.readonlyDisplayPolicy === 'independent' && !!this.options.readonlyExtraItems?.length;
  }

  private hasIndependentReadonlyDisplay(): boolean {
    if (!this.hasIndependentReadonlyActions()) return false;
    const selection = this.doc?.selection?.value;
    return isFloatTextToolbarSelection(selection) && this._isSelectionReadonly(selection);
  }

  private isDisplayEnabled(config = this.doc?.interaction?.get(TEXT_TOOLBAR_INTERACTION)): boolean {
    return (this.enabled && config?.enabled !== false) || this.hasIndependentReadonlyDisplay();
  }

  init() {
    this._destroyed = false;
    this.utils = new TextToolbarUtils(this.doc);
    let interaction = this.doc.interaction?.get(TEXT_TOOLBAR_INTERACTION);
    this._sub.add(this.doc.interaction?.policyChanges$.subscribe(() => {
      const next = this.doc.interaction.get(TEXT_TOOLBAR_INTERACTION);
      if (next.openDelay !== interaction?.openDelay
        || (next.enabled !== interaction?.enabled && !this.hasIndependentReadonlyDisplay())) {
        this._cancelPendingOpen$.next();
        this.closeToolbar();
      }
      interaction = next;
    }));

    const ownerDocument = this.doc.scrollContainer?.ownerDocument ?? document;
    this._sub.add(fromEvent(ownerDocument, 'focusin').subscribe(() => {
      if (this.toolbarOvr && isExternalModalOpen(this.doc)) this.closeToolbar();
    }));

    this._sub.add(this.doc.overlayService.channelDismissed$.subscribe(channel => {
      if (channel !== 'float-toolbar') return;
      this._cancelPendingOpen$.next();
      if (this.toolbarOvr) this.closeToolbar();
    }));

    this._sub.add(
      this.doc.subscribeReadonlyChange(() => {
        this.toolbarOvr && this.closeToolbar();
      })
    );

    this._sub.add(
      this.doc.selection.changeObserve().pipe(switchMap(sel => {
        if (this.toolbarOvr && this._handleOpenToolbarSelectionChange(sel)) {
          return EMPTY;
        }
        const config = this.doc.interaction?.get(TEXT_TOOLBAR_INTERACTION);
        // 锁定范围可能跨很多块，只在选区停留后检查；高频变化仅判断是否有独立只读动作。
        if ((!this.enabled || config?.enabled === false) && !this.hasIndependentReadonlyActions()) return EMPTY;
        return timer(config?.openDelay ?? TEXT_TOOLBAR_INTERACTION.fields.openDelay.default).pipe(takeUntil(this._cancelPendingOpen$));
      })).subscribe(() => {
        this.closeToolbar();
        this.openToolbar();
      })
    );

    const stateChange$ = this.doc.readonlyManager?.stateChange$;
    if (stateChange$) {
      this._sub.add(stateChange$.subscribe(() => {
        const selection = this.doc.selection.value;
        if (selection && this._isSelectionReadonly(selection) && this.toolbarOvr) {
          this.closeToolbar();
        }
      }));
    }

    // Close the toolbar whenever an internal block drag starts. During drag the
    // framework suppresses selection recalculation (see
    // DocInternalDragController.setSuppressRecalculate), so selectionChange$ no
    // longer fires while pointer is held — without this hook the toolbar would
    // linger over the drag ghost.
    this._sub.add(
      this.doc.dragController.state$
        .pipe(takeUntil(this.doc.onDestroy$))
        .subscribe(state => {
          if (state !== 'idle' && this.toolbarOvr) this.closeToolbar();
        })
    );
  }

  private visibleExtraItems(selection: BlockCraft.Selection, readonly: boolean): IToolbarMenuItem[] {
    const items = readonly ? this.options?.readonlyExtraItems : this.options?.extraItems;
    return (items ?? []).filter(item => !item.visible || item.visible(selection));
  }

  openToolbar() {
    this._openToolbarFor(this.doc?.selection?.value ?? null);
  }

  private _openToolbarFor(selection: BlockCraft.Selection | null) {
    if (
      !this.isDisplayEnabled() ||
      isExternalModalOpen(this.doc) ||
      this.doc.overlayService.hasActiveChannel('context-menu')
    ) return;
    if (!isFloatTextToolbarSelection(selection) || !isSelectionAlive(selection as any, this.doc)) return;
    const readonly = this._isSelectionReadonly(selection);
    const visibleExtras = this.visibleExtraItems(selection, readonly);
    if (readonly && !visibleExtras.length) return;
    if (!readonly && (selection.firstBlock as any).plainTextOnly && (selection.lastBlock as any).plainTextOnly) return;

    const position = this._calcPosition(selection);
    if (!position) return;
    const { connectElement, connectPositions, getOriginRect } = position;
    this._originRectGetter = getOriginRect;

    const close$ = new Subject<void>();
    this._closeCpr$ = close$;
    const { componentRef, overlayRef, updatePosition } = this.doc.overlayService.createConnectedOverlay<FloatTextToolbarComponent>({
      target: connectElement,
      getOriginRect: typeof getOriginRect === 'function' ? () => this._originRectGetter?.() ?? null : undefined,
      component: FloatTextToolbarComponent,
      positions: connectPositions,
      allowReadonly: readonly,
      channel: 'float-toolbar',
    }, close$, () => {
      if (this._closeCpr$ !== close$) return;
      this._clearToolbarState();
    });
    if (this._closeCpr$ !== close$) return;
    this._cpr = componentRef;
    this.toolbarOvr = overlayRef;
    this._connectElement = connectElement;
    this._updatePosition = updatePosition;
    this._openReadonly = readonly;
    // CSS zoom 不一定触发 ResizeObserver；等视图缩放落到 DOM 后按帧重新测量。
    this.doc.viewScale?.change$.pipe(auditTime(0, animationFrameScheduler), takeUntil(close$))
      .subscribe(updatePosition);

    this._applyToolbarInputs(selection, readonly, visibleExtras);

    if (!readonly && this.doc.model?.contentChange$) {
      this.doc.model.contentChange$
        .pipe(takeUntil(close$))
        .subscribe(change => this._handleOpenToolbarContentChange(change));
    }

    if (this.options?.onExtraItemClick) {
      const handler = this.options.onExtraItemClick;
      outputToObservable(this._cpr.instance.onExtraItemClick).pipe(takeUntil(close$)).subscribe(item => {
        // 权限或锁状态可能在展示后变化；不允许旧按钮继续执行。
        const current = this.doc.selection.value;
        if (!isFloatTextToolbarSelection(current) || !isSelectionAlive(current, this.doc)
          || this._isSelectionReadonly(current) !== readonly || !this.isDisplayEnabled()
          || !this.visibleExtraItems(current, readonly).some(candidate => candidate.name === item.name && candidate.value === item.value)) {
          this.closeToolbar();
          return;
        }
        handler(item, this.doc);
        if (readonly) this.closeToolbar();
      });
    }

    if (readonly) {
      const ownerDocument = connectElement.ownerDocument;
      fromEvent<KeyboardEvent>(ownerDocument, 'keydown').pipe(takeUntil(close$)).subscribe(event => {
        if (event.key === 'Escape') this.closeToolbar();
      });
      fromEvent<PointerEvent>(ownerDocument, 'pointerdown', {capture: true}).pipe(takeUntil(close$)).subscribe(event => {
        if (!overlayRef.overlayElement.contains(event.target as Node)) this.closeToolbar();
      });
      if (ownerDocument.defaultView) fromEvent(ownerDocument.defaultView, 'blur')
        .pipe(takeUntil(close$)).subscribe(() => this.closeToolbar());
    }
  }

  private _applyToolbarInputs(
    sel: BlockCraft.Selection,
    readonly: boolean,
    visibleExtras: IToolbarMenuItem[],
  ): void {
    if (!this._cpr) return;
    this.activeCommonAttrs = readonly ? {attrs: new Map(), colors: {}, props: {}} : this.utils.getCurrentCommonAttrs(sel);
    this._cpr.setInput('doc', this.doc);
    this._cpr.setInput('readonly', readonly);
    this._cpr.setInput('utils', this.utils);
    this._cpr.setInput('activeAttrs', this.activeCommonAttrs.attrs);
    this._cpr.setInput('activeColors', this.activeCommonAttrs.colors);
    this._cpr.setInput('activeProps', this.activeCommonAttrs.props);
    this._cpr.setInput('activeFlavour', this.activeCommonAttrs.flavour);
    this._cpr.setInput('extraItems', visibleExtras);
  }

  private _handleOpenToolbarContentChange(change: IBlockModelContentChange): void {
    if (!this._cpr || !this.toolbarOvr || this._openReadonly) return;
    if (!change.kinds.includes('text') && !change.kinds.includes('props')) return;
    const sel = this.doc?.selection?.value;
    if (!isFloatTextToolbarSelection(sel) || !isSelectionAlive(sel as any, this.doc)) return;
    if (!this._doesContentChangeAffectSelection(change.blockIds, sel)) return;
    this._syncToolbarFormatInputs(sel);
  }

  private _doesContentChangeAffectSelection(blockIds: readonly string[], sel: BlockCraft.Selection): boolean {
    if (!blockIds.length) return false;
    if (sel.isInSameBlock) {
      return blockIds.includes(sel.firstBlock.id);
    }
    const targetIds = new Set(getSelectionFormatBlockIds(sel, this.doc));
    return blockIds.some(id => targetIds.has(id));
  }

  private _syncToolbarFormatInputs(sel: BlockCraft.Selection): void {
    if (!this._cpr || this._openReadonly) return;
    this.activeCommonAttrs = this.utils.getCurrentCommonAttrs(sel);
    this._cpr.setInput('activeAttrs', this.activeCommonAttrs.attrs);
    this._cpr.setInput('activeColors', this.activeCommonAttrs.colors);
    this._cpr.setInput('activeProps', this.activeCommonAttrs.props);
    this._cpr.setInput('activeFlavour', this.activeCommonAttrs.flavour);
  }

  private _handleOpenToolbarSelectionChange(sel: BlockCraft.Selection | null | undefined): boolean {
    if (!this.toolbarOvr) return false;
    if (!sel && this.doc?.crud?.undoManager?.undoRedoing$?.value) {
      if (!this._undoRefreshQueued) {
        this._undoRefreshQueued = true;
        queueMicrotask(() => {
          this._undoRefreshQueued = false;
          if (!this._destroyed && this.toolbarOvr) {
            this._refreshOrCloseOpenToolbar(this.doc?.selection?.value ?? null);
          }
        });
      }
      return true;
    }
    this._refreshOrCloseOpenToolbar(sel ?? null);
    return true;
  }

  private _refreshOrCloseOpenToolbar(sel: BlockCraft.Selection | null): void {
    this._cancelPendingOpen$.next();
    if (
      !this.isDisplayEnabled() ||
      isExternalModalOpen(this.doc) ||
      this.doc.overlayService.hasActiveChannel('context-menu') ||
      !isFloatTextToolbarSelection(sel) ||
      !isSelectionAlive(sel as any, this.doc)
    ) {
      this.closeToolbar();
      return;
    }
    const readonly = this._isSelectionReadonly(sel);
    const visibleExtras = this.visibleExtraItems(sel, readonly);
    if (
      (readonly && !visibleExtras.length) ||
      (!readonly && (sel.firstBlock as any).plainTextOnly && (sel.lastBlock as any).plainTextOnly)
    ) {
      this.closeToolbar();
      return;
    }
    const position = this._calcPosition(sel);
    if (!position) {
      this.closeToolbar();
      return;
    }
    if (this._cpr && position.connectElement === this._connectElement && readonly === this._openReadonly) {
      this._originRectGetter = position.getOriginRect;
      this._applyToolbarInputs(sel, readonly, visibleExtras);
      this._updatePosition?.();
      return;
    }
    this.closeToolbar();
    this._openToolbarFor(sel);
  }

  private _calcPosition(selection: BlockCraft.Selection) {
    return calcFloatToolbarPosition(this.doc, selection);
  }

  private _clearToolbarState(): void {
    this._closeCpr$ = undefined;
    this._connectElement = undefined;
    this._originRectGetter = undefined;
    this._updatePosition = undefined;
    this.toolbarOvr = undefined;
    this._cpr = undefined;
  }

  closeToolbar() {
    const close$ = this._closeCpr$;
    const overlay = this.toolbarOvr;
    this._clearToolbarState();
    if (close$) {
      close$.next();
      close$.complete();
    } else {
      overlay?.dispose();
    }
  }

  @BindHotKey({ key: 'b', shortKey: true })
  formatBold(ctx: UIEventStateContext) {
    return this.toggleFormatAttr(ctx, 'bold');
  }

  @BindHotKey({ key: 'i', shortKey: true })
  formatItalic(ctx: UIEventStateContext) {
    return this.toggleFormatAttr(ctx, 'italic');
  }

  @BindHotKey({ key: 'u', shortKey: true })
  formatUnderline(ctx: UIEventStateContext) {
    return this.toggleFormatAttr(ctx, 'underline');
  }

  @BindHotKey({ key: 'd', shortKey: true })
  formatStrike(ctx: UIEventStateContext) {
    return this.toggleFormatAttr(ctx, 'strike');
  }

  @BindHotKey({ key: 'e', shortKey: true })
  formatCode(ctx: UIEventStateContext) {
    return this.toggleFormatAttr(ctx, 'code');
  }

  toggleFormatAttr = (ctx: UIEventStateContext, attrName: string) => {
    ctx.preventDefault();
    const selection = this.doc.selection.value;
    if (!selection || this._isSelectionReadonly(selection)) return true;
    // Keyboard actions must not depend on the debounced floating toolbar state.
    this.activeCommonAttrs = this.utils.getCurrentCommonAttrs(selection);
    const value = this.activeCommonAttrs.attrs.has(attrName);
    // @ts-ignore
    this.utils.formatText({ [`a:${attrName}`]: value ? null : true });
    if (this._cpr) {
      value ? this.activeCommonAttrs.attrs.delete(attrName) : this.activeCommonAttrs.attrs.set(attrName, true);
      this._cpr.setInput('activeAttrs', this.activeCommonAttrs.attrs);
      this._cpr.changeDetectorRef.markForCheck();
    }
    return true;
  };

  destroy() {
    this._destroyed = true;
    this._undoRefreshQueued = false;
    // 插件销毁（含文档销毁/远端删块导致选区清空连锁）时必须同时关闭 overlay，
    // 否则 CDK overlay 残留在 body 下继续监听 scroll/resize，造成内存泄漏。
    // 对齐 ImgToolbar 的正确实现。
    this.closeToolbar();
    this._sub?.unsubscribe();
    this._cancelPendingOpen$.complete();
  }
}

export * from './widgets/comment-pad'
