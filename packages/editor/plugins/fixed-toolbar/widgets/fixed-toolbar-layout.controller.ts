import {
  ChangeDetectorRef,
  ElementRef,
  NgZone
} from "@angular/core";

/** @internal 管理响应式布局及其观察器、动画帧生命周期。 */
export class FixedToolbarLayoutController {
  private _destroyed = false;
  constructor(private readonly cdr: ChangeDetectorRef, private readonly hostRef?: ElementRef<HTMLElement>, private readonly zone?: NgZone) { }

  overflowedGroups = new Set<string>();

  private _overflowStep = 0;

  // Collapse specialist commands first; link remains independent of formula.
  private readonly simpleOverflowGroups = [
    ["spacing", "formula"],
    ["media"],
    ["wordart"],
    ["columns"],
    ["shape"],
    ["textbox"],
    ["script"],
    ["utilities"],
    ["style"],
  ];

  private readonly fullOverflowGroups = [
    ["spacing", "formula"],
    ["media", "wordart"],
    ["shape", "columns"],
    ["reference"],
    ["utilities", "script", "style"],
  ];

  private _resizeObserver?: ResizeObserver;

  private _layoutFitFrame: number | null = null;

  private _observedToolbarWidth = -1;

  toolbarLayout: "wide" | "balanced" | "compact" | "narrow" = "wide";

  private _toolbarMode: "simple" | "full" = "full";

  get toolbarMode(): "simple" | "full" { return this._toolbarMode; }

  set toolbarMode(mode: "simple" | "full") {
    if (mode === this._toolbarMode) return;
    this._toolbarMode = mode;
    this.resetToolbarLayout();
    this.scheduleToolbarFit();
  }

  observeToolbarWidth(): void {
    const host = this.hostRef?.nativeElement;
    if (!host || typeof ResizeObserver === "undefined") return;
    const observe = () => {
      this._resizeObserver = new ResizeObserver((entries) => {
        const hostEntry = entries.find((entry) => entry.target === host);
        const width = hostEntry?.contentRect.width;
        if (
          width !== undefined &&
          Math.abs(width - this._observedToolbarWidth) > 0.5
        ) {
          this._observedToolbarWidth = width;
          this.resetToolbarLayout();
        }
        this.scheduleToolbarFit();
      });
      this._resizeObserver.observe(host);
      // Projected content, extension actions and font labels can resize independently of the host.
      host
        .querySelectorAll<HTMLElement>(".toolbar-section")
        .forEach((section) => this._resizeObserver!.observe(section));
    };
    this.zone ? this.zone.runOutsideAngular(observe) : observe();
  }

  private resetToolbarLayout(): void {
    const reset = () => {
      this.toolbarLayout = "wide";
      this.overflowedGroups = new Set();
      this._overflowStep = 0;
      this.cdr.markForCheck();
    };
    this.zone ? this.zone.run(reset) : reset();
  }

  private collapseNextPriorityGroup(): boolean {
    const groups =
      this.toolbarMode === "full"
        ? this.fullOverflowGroups
        : this.simpleOverflowGroups;
    const next = groups[this._overflowStep];
    if (!next || this.toolbarLayout !== "wide") return false;
    const collapse = () => {
      this._overflowStep++;
      this.overflowedGroups = new Set([...this.overflowedGroups, ...next]);
      this.cdr.markForCheck();
    };
    this.zone ? this.zone.run(collapse) : collapse();
    return true;
  }

  private updateToolbarLayout(
    layout: "wide" | "balanced" | "compact" | "narrow",
  ): void {
    if (layout === this.toolbarLayout) return;
    const update = () => {
      this.toolbarLayout = layout;
      this.overflowedGroups = new Set();
      this.cdr.markForCheck();
    };
    this.zone ? this.zone.run(update) : update();
  }

  private scheduleToolbarFit(): void {
    const host = this.hostRef?.nativeElement;
    const view = host?.ownerDocument.defaultView;
    if (!host || !view || this._destroyed || this._layoutFitFrame !== null)
      return;
    const schedule = () => {
      this._layoutFitFrame = view.requestAnimationFrame(() => {
        this._layoutFitFrame = null;
        if (this._destroyed || !this.hasVisibleToolbarOverflow(host)) return;
        if (this.collapseNextPriorityGroup()) {
          this.scheduleToolbarFit();
          return;
        }
        const nextLayout = this.nextToolbarLayout(this.toolbarLayout);
        if (!nextLayout) return;
        this.updateToolbarLayout(nextLayout);
        this.scheduleToolbarFit();
      });
    };
    this.zone ? this.zone.runOutsideAngular(schedule) : schedule();
  }

  private hasVisibleToolbarOverflow(host: HTMLElement): boolean {
    // Only command content participates; CDK template hosts are outside the surface.
    const body = host.querySelector<HTMLElement>(".toolbar-body");
    return !!body && body.scrollWidth > body.clientWidth + 1;
  }

  nextToolbarLayout(
    layout: "wide" | "balanced" | "compact" | "narrow",
  ): "balanced" | "compact" | "narrow" | null {
    if (layout === "wide") return "balanced";
    if (layout === "balanced") return "compact";
    if (layout === "compact") return "narrow";
    return null;
  }

  destroy(): void {
    this._destroyed = true;
    const view = this.hostRef?.nativeElement.ownerDocument.defaultView;
    if (view && this._layoutFitFrame !== null) {
      view.cancelAnimationFrame(this._layoutFitFrame);
      this._layoutFitFrame = null;
    }
    this._resizeObserver?.disconnect();
    this._resizeObserver = undefined;
  }
}
