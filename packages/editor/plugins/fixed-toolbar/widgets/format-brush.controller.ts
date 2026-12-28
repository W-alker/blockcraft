import {
  createInlineTypographyPatch,
  IEditableBlockProps,
  IInlineNodeAttrs,
  TextToolbarHelper
} from "../../../framework";
import { IS_MAC, nextTick } from "../../../global";
interface IFormatBrushPayload {
  inlineAttrs: IInlineNodeAttrs;
  fontScale?: number | null;
  fontSize?: number;
  blockProps: Partial<Pick<IEditableBlockProps, "lh" | "lhf" | "fli">>;
}

interface FormatBrushContext {
  getHelper(): TextToolbarHelper;
  canFormatTextSelection(selection: BlockCraft.Selection | null): boolean;
  getHost(): HTMLElement | undefined;
  isDestroyed(): boolean;
  syncToolbarState(selection: BlockCraft.Selection | null): void;
  markForCheck(): void;
}
/** @internal 管理本工具栏的格式副本与单次、连续刷格式会话。 */
export class FormatBrushController {
  private get doc(): BlockCraft.Doc { return this.getDoc(); }
  constructor(private readonly getDoc: () => BlockCraft.Doc, private readonly context: FormatBrushContext) { }
  private get toolbarHelper() { return this.context.getHelper(); }
  get locked(): boolean { return this._formatBrushLocked; }

  private _formatBrushPayload: IFormatBrushPayload | null = null;

  private _copiedFormatPayload: IFormatBrushPayload | null = null;

  private _formatBrushLocked = false;

  private _formatBrushSourceKey: string | null = null;

  private _formatBrushLastAppliedKey: string | null = null;

  private _isApplyingFormatBrush = false;

  formatBrushActive = false;

  toggleFormatBrush(event?: MouseEvent) {
    // The second click must upgrade the first click's captured source, not toggle it off.
    if (event?.detail === 2) {
      this.activateFormatBrush(true);
      return;
    }
    if (event && event.detail > 2) return;
    if (this.formatBrushActive) {
      this.clearFormatBrush();
      this.context.markForCheck();
      return;
    }

    this.activateFormatBrush();
  }

  activateFormatBrush(locked = false) {
    if (this.formatBrushActive) {
      this._formatBrushLocked ||= locked;
      this.context.markForCheck();
      return;
    }

    const selection = this.doc.selection.value;
    if (!this.canCaptureFormatBrush(selection)) return;
    if (!selection) return;

    const payload = this.buildFormatBrushPayload(selection);
    if (!payload) return;

    this._formatBrushPayload = payload;
    this._copiedFormatPayload = payload;
    this._formatBrushLocked = locked;
    this._formatBrushSourceKey = this.getSelectionKey(selection);
    this._formatBrushLastAppliedKey = null;
    this.formatBrushActive = true;
    this.context.markForCheck();
  }

  clearFormatBrush() {
    this.formatBrushActive = false;
    this._formatBrushLocked = false;
    this._formatBrushPayload = null;
    this._formatBrushSourceKey = null;
    this._formatBrushLastAppliedKey = null;
    this._isApplyingFormatBrush = false;
  }

  private isNativeInputTarget(target: EventTarget | null) {
    return (
      target instanceof HTMLElement && !!target.closest("input,textarea,select")
    );
  }

  handleFormatBrushKeydown(evt: KeyboardEvent): void {
    if (!this.doc.isInitialized || this.context.isDestroyed() || evt.defaultPrevented || evt.isComposing || evt.keyCode === 229 ||
      this.isNativeInputTarget(evt.target) || !(evt.target instanceof Node)) return;
    // A saved model selection can survive focus moving to another editor.
    if (!this.doc.root.hostElement.contains(evt.target) &&
      !this.context.getHost()?.contains(evt.target)) return;

    const key = evt.code || `Key${evt.key.toUpperCase()}`;
    const shortKey = IS_MAC ? evt.metaKey && !evt.ctrlKey : evt.ctrlKey && !evt.metaKey;
    const wordShortcut = shortKey && evt.altKey && !evt.shiftKey;
    const legacyShortcut = shortKey && evt.shiftKey && !evt.altKey && key === "KeyC";
    if (evt.key === "Escape" && this.formatBrushActive) {
      this.clearFormatBrush();
      this.context.markForCheck();
    } else if (wordShortcut && key === "KeyC") {
      const selection = this.doc.selection.value;
      if (!selection || !this.canCaptureFormatBrush(selection)) return;
      const payload = this.buildFormatBrushPayload(selection);
      if (!payload) return;
      this.clearFormatBrush();
      this._copiedFormatPayload = payload;
      this.context.markForCheck();
    } else if (wordShortcut && key === "KeyV") {
      const selection = this.doc.selection.value;
      if (!selection || !this._copiedFormatPayload || this._isApplyingFormatBrush ||
        !this.canApplyFormatBrush(selection)) return;
      void this.pasteCopiedFormat(selection, this._copiedFormatPayload);
    } else if (legacyShortcut) {
      if (!this.canCaptureFormatBrush()) return;
      this.activateFormatBrush();
    } else {
      return;
    }
    evt.preventDefault();
    evt.stopPropagation();
  }

  private async pasteCopiedFormat(selection: BlockCraft.Selection, payload: IFormatBrushPayload) {
    this._isApplyingFormatBrush = true;
    try {
      await this.applyFormatBrushPayload(selection, payload);
      this.context.syncToolbarState(this.doc.selection.value);
    } finally {
      this._isApplyingFormatBrush = false;
    }
  }

  canCaptureFormatBrush(
    selection: BlockCraft.Selection | null = this.doc.selection.value,
  ) {
    return (
      this.context.canFormatTextSelection(selection) && selection?.start.type === "text"
    );
  }

  private canApplyFormatBrush(selection: BlockCraft.Selection | null) {
    return (
      this.context.canFormatTextSelection(selection) &&
      !!selection &&
      !selection.collapsed &&
      !selection.isEmpty
    );
  }

  private buildFormatBrushPayload(selection: BlockCraft.Selection) {
    const common = this.toolbarHelper.getCurrentCommonAttrs(selection);
    if (selection.start.type !== "text") return null;

    const inlineAttrs: IInlineNodeAttrs = {
      "a:bold": this.readFormatBrushAttr(common.attrs, "bold"),
      "a:italic": this.readFormatBrushAttr(common.attrs, "italic"),
      "a:underline": this.readFormatBrushAttr(common.attrs, "underline"),
      "a:strike": this.readFormatBrushAttr(common.attrs, "strike"),
      "a:code": this.readFormatBrushAttr(common.attrs, "code"),
      "a:sup": this.readFormatBrushAttr(common.attrs, "sup"),
      "a:sub": this.readFormatBrushAttr(common.attrs, "sub"),
      "a:bg": this.readFormatBrushAttr(common.attrs, "bg"),
      "s:color": common.colors["color"] ?? null,
      "s:background": common.colors["backColor"] ?? null,
      ...(common.fontWeight !== undefined ? {
        "s:fontWeight": common.fontWeight === null ? null : String(common.fontWeight),
      } : {}),
    } as IInlineNodeAttrs;

    if ('fontWeight' in common && common.fontWeight === undefined) delete inlineAttrs['a:bold'];
    const typography = common.typography;
    if (typography?.ff !== undefined) {
      Object.assign(
        inlineAttrs,
        createInlineTypographyPatch("ff", typography.ff),
      );
    }
    const fontScale = typography?.fs === undefined ? undefined : typography.fs;
    if (typography?.ls !== undefined) {
      Object.assign(
        inlineAttrs,
        createInlineTypographyPatch("ls", typography.ls),
      );
    }

    const blockProps: Partial<Pick<IEditableBlockProps, "lh" | "lhf" | "fli">> = {};
    const paragraph = common.paragraph;
    const lh = paragraph?.lh;
    const lhf = paragraph && Object.prototype.hasOwnProperty.call(paragraph, "lhf")
      ? paragraph.lhf
      : null;
    if (paragraph && lh !== undefined && lhf !== undefined) {
      blockProps.lh = lh;
      blockProps.lhf = lhf;
    }
    if (paragraph?.fli !== undefined) blockProps.fli = paragraph.fli;

    return {
      inlineAttrs,
      ...(common.hasFixedFontSize && common.fontSize !== undefined ? { fontSize: common.fontSize } : {}),
      ...(fontScale !== undefined ? { fontScale } : {}),
      blockProps,
    } satisfies IFormatBrushPayload;
  }

  private readFormatBrushAttr(attrs: Map<string, any>, key: string) {
    return attrs.has(key) ? attrs.get(key) : null;
  }

  private getSelectionKey(selection: BlockCraft.Selection | null) {
    return selection ? JSON.stringify(selection.toJSON()) : null;
  }

  async tryApplyFormatBrush(selection: BlockCraft.Selection | null) {
    if (
      !this.formatBrushActive ||
      !this._formatBrushPayload ||
      this._isApplyingFormatBrush ||
      !this.canApplyFormatBrush(selection)
    ) {
      return false;
    }

    const selectionKey = this.getSelectionKey(selection);
    if (
      !selectionKey ||
      selectionKey === this._formatBrushSourceKey ||
      selectionKey === this._formatBrushLastAppliedKey
    ) {
      return false;
    }

    this._isApplyingFormatBrush = true;
    this._formatBrushLastAppliedKey = selectionKey;
    const payload = this._formatBrushPayload;

    try {
      if (!selection) return false;
      await this.applyFormatBrushPayload(selection, payload);
      if (this._formatBrushPayload === payload && !this._formatBrushLocked) this.clearFormatBrush();
      this.context.syncToolbarState(this.doc.selection.value);
      this.context.markForCheck();
      return true;
    } finally {
      void nextTick().then(() => {
        this._isApplyingFormatBrush = false;
      });
    }
  }

  private async applyFormatBrushPayload(
    selection: BlockCraft.Selection,
    payload: IFormatBrushPayload,
  ) {
    this.doc.crud.undoManager.captureUndoItem(() => this.doc.crud.transact(() => {
      this.toolbarHelper.formatTypography(
        {
          attrs: payload.inlineAttrs,
          ...(Object.prototype.hasOwnProperty.call(payload, "fontScale")
            ? { fontScale: payload.fontScale }
            : {}),
        },
        selection,
      );
      if (payload.fontSize !== undefined) this.toolbarHelper.formatFontSizePixels(payload.fontSize, selection);
      if (Object.keys(payload.blockProps).length) {
        this.toolbarHelper.updateBlockProps(payload.blockProps, selection);
      }
    }));
  }

  destroy(): void {
    this.clearFormatBrush();
    this._copiedFormatPayload = null;
  }
}
