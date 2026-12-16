import {
  AfterViewInit,
  ChangeDetectionStrategy,
  Component,
  ElementRef,
  EventEmitter,
  Input,
  OnChanges,
  OnDestroy,
  Output,
  SimpleChanges,
  inject,
} from "@angular/core";
import {CsIconRegistry} from "@cses/ui";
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
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: {
    "class": "bc-snapshot-viewer",
  },
})
export class SnapshotViewerComponent implements AfterViewInit, OnChanges, OnDestroy {
  @Input() snapshot: BlockSnapshot | BlockSnapshot[] | null = null;
  @Input() options: SnapshotViewerOptions = {};
  @Output() renderError = new EventEmitter<unknown>();

  private readonly csIconRegistry = inject(CsIconRegistry, {optional: true});
  private readonly diExtensions = inject(SNAPSHOT_VIEWER_EXTENSIONS, {optional: true});
  private readonly asyncLoaders = inject(SNAPSHOT_VIEWER_ASYNC_BLOCK_RENDERERS, {optional: true});

  private renderer: SnapshotRenderer | null = null;
  private mountedAsyncRenderers: readonly SnapshotBlockRenderer[] = [];
  private viewReady = false;
  private destroyed = false;
  private renderEpoch = 0;

  constructor(private readonly elementRef: ElementRef<HTMLElement>) {
    registerBlockCraftIcons(this.csIconRegistry);
  }

  ngAfterViewInit(): void {
    this.viewReady = true;
    this.syncRender(true);
  }

  ngOnChanges(changes: SimpleChanges): void {
    if (!this.viewReady) {
      return;
    }

    if (changes["options"]) {
      this.syncRender(true);
      return;
    }

    if (changes["snapshot"]) {
      this.syncRender(false);
    }
  }

  ngOnDestroy(): void {
    this.destroyed = true;
    ++this.renderEpoch;
    this.disposeRenderer();
  }

  private disposeRenderer(): void {
    this.renderer?.destroy();
    this.renderer = null;
    this.mountedAsyncRenderers = [];
  }

  private syncRender(forceRecreate: boolean): void {
    const epoch = ++this.renderEpoch;
    const snap = this.snapshot;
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
