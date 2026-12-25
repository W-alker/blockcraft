import {
  AfterViewChecked,
  AfterViewInit,
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  ElementRef,
  EventEmitter,
  Input,
  Output,
  inject,
  signal,
} from "@angular/core";
import { CsIconRegistry } from "@cses/ui/icon";
import {registerBlockCraftIcons} from "@ccc/blockcraft/components/svg-icon";
import type {BlockSnapshot} from "@ccc/blockcraft/framework/model";
import {
  createSnapshotRenderer,
  type SnapshotBlockRenderer,
  type SnapshotRenderer,
  type SnapshotViewerOptions,
} from "@ccc/blockcraft/snapshot-viewer";
import {
  SNAPSHOT_VIEWER_ASYNC_BLOCK_RENDERERS,
  SNAPSHOT_VIEWER_EXTENSIONS,
  createSnapshotSvgIconResolver,
  mergeSnapshotViewerOptions,
  resolveAsyncSnapshotBlockRenderers,
} from "./snapshot-viewer.extensions";

@Component({
  selector: "bc-snapshot-viewer",
  template: ``,
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: {
    "class": "bc-snapshot-viewer",
  },
})
export class SnapshotViewerComponent implements AfterViewInit, AfterViewChecked {
  private readonly elementRef = inject<ElementRef<HTMLElement>>(ElementRef);
  private readonly destroyRef = inject(DestroyRef);

  private readonly _snapshot = signal<BlockSnapshot | BlockSnapshot[] | null>(null);
  @Input()
  set snapshot(value: BlockSnapshot | BlockSnapshot[] | null) {
    if (Object.is(this._snapshot(), value)) return;
    this._snapshot.set(value);
    this._pendingRender = true;
  }
  get snapshot(): BlockSnapshot | BlockSnapshot[] | null {
    return this._snapshot();
  }

  private readonly _options = signal<SnapshotViewerOptions>({});
  @Input()
  set options(value: SnapshotViewerOptions) {
    if (Object.is(this._options(), value)) return;
    this._options.set(value);
    this._pendingRender = true;
    this._pendingOptionsChange = true;
  }
  get options(): SnapshotViewerOptions {
    return this._options();
  }

  @Output() renderError = new EventEmitter<unknown>();

  private readonly csIconRegistry = inject(CsIconRegistry, {optional: true});
  private readonly diExtensions = inject(SNAPSHOT_VIEWER_EXTENSIONS, {optional: true});
  private readonly asyncLoaders = inject(SNAPSHOT_VIEWER_ASYNC_BLOCK_RENDERERS, {optional: true});

  private renderer: SnapshotRenderer | null = null;
  private mountedAsyncRenderers: readonly SnapshotBlockRenderer[] = [];
  private isViewInit = false;
  private _pendingRender = true;
  private _pendingOptionsChange = true;
  private destroyed = false;
  private renderEpoch = 0;

  constructor() {
    registerBlockCraftIcons(this.csIconRegistry);
    this.destroyRef.onDestroy(() => {
      this.destroyed = true;
      ++this.renderEpoch;
      this.disposeRenderer();
    });
  }

  ngAfterViewInit(): void {
    this.isViewInit = true;
    this.flushPendingRender();
  }

  ngAfterViewChecked(): void {
    if (this.isViewInit && this._pendingRender) {
      this.flushPendingRender();
    }
  }

  private flushPendingRender(): void {
    const forceRecreate = this._pendingOptionsChange;
    this._pendingRender = false;
    this._pendingOptionsChange = false;
    this.syncRender(forceRecreate, this._snapshot());
  }

  private disposeRenderer(): void {
    this.renderer?.destroy();
    this.renderer = null;
    this.mountedAsyncRenderers = [];
  }

  private syncRender(forceRecreate: boolean, snap: BlockSnapshot | BlockSnapshot[] | null = this._snapshot()): void {
    const epoch = ++this.renderEpoch;
    const host = this.elementRef.nativeElement;

    if (!snap) {
      this.disposeRenderer();
      host.replaceChildren();
      return;
    }

    const {immediate, pending} = resolveAsyncSnapshotBlockRenderers(this.asyncLoaders, snap);
    const asyncChanged = !sameRendererList(this.mountedAsyncRenderers, immediate);
    const mustRecreate = forceRecreate || !this.renderer || asyncChanged;

    try {
      if (mustRecreate) {
        this.disposeRenderer();
        host.replaceChildren();
        this.mountedAsyncRenderers = immediate;
        this.renderer = createSnapshotRenderer(this.getResolvedOptions(immediate));
        this.renderer.render(host, snap);
      } else {
        this.renderer!.update(snap);
      }
    } catch (error) {
      this.disposeRenderer();
      host.replaceChildren();
      if (this.renderError.observed) {
        this.renderError.emit(error);
        return;
      }
      throw error;
    }

    if (pending) {
      void pending.then(loaded => {
        if (this.destroyed || epoch !== this.renderEpoch || this.snapshot !== snap || loaded.length === 0) {
          return;
        }
        if (sameRendererList(this.mountedAsyncRenderers, loaded)) {
          return;
        }
        try {
          this.disposeRenderer();
          host.replaceChildren();
          this.mountedAsyncRenderers = loaded;
          this.renderer = createSnapshotRenderer(this.getResolvedOptions(loaded));
          this.renderer.render(host, snap);
        } catch (error) {
          this.disposeRenderer();
          host.replaceChildren();
          if (this.renderError.observed) {
            this.renderError.emit(error);
          }
        }
      });
    }
  }

  private resolveDiExtensions(): SnapshotViewerOptions[] {
    if (!this.diExtensions?.length) {
      return [];
    }
    return this.diExtensions
      .map(ext => (typeof ext === "function" ? ext() : ext))
      .filter((ext): ext is SnapshotViewerOptions => Boolean(ext));
  }

  private getResolvedOptions(
    asyncBlockRenderers: readonly SnapshotBlockRenderer[] = this.mountedAsyncRenderers,
  ): SnapshotViewerOptions {
    return mergeSnapshotViewerOptions(
      {
        resolveSvgIcon: createSnapshotSvgIconResolver(
          this.csIconRegistry,
          this.elementRef.nativeElement.ownerDocument,
        ),
      },
      asyncBlockRenderers.length ? {blockRenderers: [...asyncBlockRenderers]} : undefined,
      ...this.resolveDiExtensions(),
      this.options,
    );
  }
}

function sameRendererList(
  a: readonly SnapshotBlockRenderer[],
  b: readonly SnapshotBlockRenderer[],
): boolean {
  if (a.length !== b.length) {
    return false;
  }
  for (let i = 0; i < a.length; i++) {
    if (a[i] !== b[i]) {
      return false;
    }
  }
  return true;
}
