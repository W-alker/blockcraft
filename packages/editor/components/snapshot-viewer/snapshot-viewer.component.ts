import {
  AfterViewInit,
  ChangeDetectionStrategy,
  Component,
  ElementRef,
  Input,
  OnChanges,
  OnDestroy,
  SimpleChanges,
  inject,
} from "@angular/core";
import {CsIconRegistry} from "@cses/ui";
import {registerBlockCraftIcons} from "@ccc/blockcraft/components/svg-icon";
import type {BlockSnapshot} from "@ccc/blockcraft/framework/model";
import {
  createSnapshotRenderer,
  type SnapshotRenderer,
  type SnapshotViewerOptions,
} from "@ccc/blockcraft/snapshot-viewer";
import {createMaterialRenderers} from "./material-renderers";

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
  @Input() snapshot: BlockSnapshot | BlockSnapshot[] | null = null
  @Input() options: SnapshotViewerOptions = {}

  private readonly csIconRegistry = inject(CsIconRegistry, {optional: true})
  private renderer: SnapshotRenderer | null = null
  private viewReady = false

  constructor(private readonly elementRef: ElementRef<HTMLElement>) {
    registerBlockCraftIcons(this.csIconRegistry)
  }

  ngAfterViewInit(): void {
    this.viewReady = true
    this.renderer = createSnapshotRenderer(this.getResolvedOptions())
    this.renderSnapshot()
  }

  ngOnChanges(changes: SimpleChanges): void {
    if (!this.viewReady) {
      return
    }

    if (changes["options"]) {
      this.renderer?.destroy()
      this.renderer = createSnapshotRenderer(this.getResolvedOptions())
      this.renderSnapshot()
      return
    }

    if (changes["snapshot"]) {
      this.renderSnapshot(true)
    }
  }

  ngOnDestroy(): void {
    this.renderer?.destroy()
    this.renderer = null
  }

  private renderSnapshot(useUpdate = false) {
    if (!this.renderer || !this.snapshot) {
      return
    }

    if (useUpdate) {
      this.renderer.update(this.snapshot)
      return
    }

    this.renderer.render(this.elementRef.nativeElement, this.snapshot)
  }

  private getResolvedOptions(): SnapshotViewerOptions {
    return {
      ...this.options,
      blockRenderers: [
        ...(this.options.blockRenderers ?? []),
        ...createMaterialRenderers(),
      ],
      resolveSvgIcon: this.options.resolveSvgIcon ?? (async (name: string) => {
        try {
          const registered = this.csIconRegistry?.resolveNamespaced(name)
          if (registered) {
            return new DOMParser().parseFromString(registered, 'image/svg+xml').querySelector('svg')
          }
          if (this.csIconRegistry?.isBuiltIn(name)) {
            const svg = await this.csIconRegistry.resolveBuiltIn(name)
            return svg ? new DOMParser().parseFromString(svg, 'image/svg+xml').querySelector('svg') : null
          }
          return this.resolveDomSymbolSvgIcon(name)
        } catch {
          return null
        }
      }),
    }
  }

  private resolveDomSymbolSvgIcon(name: string): SVGElement | null {
    if (!name) {
      return null
    }
    const ownerDocument = this.elementRef.nativeElement.ownerDocument
    const symbol = ownerDocument.getElementById(name)
    if (!symbol || symbol.tagName.toLowerCase() !== 'symbol') {
      return null
    }
    const svg = ownerDocument.createElementNS('http://www.w3.org/2000/svg', 'svg')
    const viewBox = symbol.getAttribute('viewBox')
    if (viewBox) {
      svg.setAttribute('viewBox', viewBox)
    }
    svg.setAttribute('width', '100%')
    svg.setAttribute('height', '100%')
    svg.setAttribute('preserveAspectRatio', 'xMidYMid meet')
    svg.setAttribute('focusable', 'false')
    for (const child of Array.from(symbol.childNodes)) {
      svg.appendChild(child.cloneNode(true))
    }
    return svg
  }
}
