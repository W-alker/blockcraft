import {Component} from "@angular/core";
import {TestBed} from "@angular/core/testing";
import {By} from "@angular/platform-browser";
import {CsIconRegistry} from "@cses/ui";
import {BlockNodeType, IBlockSnapshot} from "../../framework/block-std/types/block.type";
import {SnapshotViewerComponent} from "./snapshot-viewer.component";

@Component({
  standalone: true,
  imports: [SnapshotViewerComponent],
  template: `<bc-snapshot-viewer [snapshot]="snapshot"></bc-snapshot-viewer>`,
})
class SnapshotViewerHostComponent {
  snapshot: IBlockSnapshot = createRootSnapshot("before")
}

describe("SnapshotViewerComponent", () => {
  it("re-renders when the Angular wrapper input snapshot changes", () => {
    const fixture = TestBed.configureTestingModule({
      imports: [SnapshotViewerHostComponent],
    }).createComponent(SnapshotViewerHostComponent)

    fixture.detectChanges()
    let viewer = fixture.debugElement.query(By.css("bc-snapshot-viewer")).nativeElement as HTMLElement
    expect(viewer.textContent).toContain("before")

    fixture.componentInstance.snapshot = createRootSnapshot("after")
    fixture.detectChanges()

    viewer = fixture.debugElement.query(By.css("bc-snapshot-viewer")).nativeElement as HTMLElement
    expect(viewer.textContent).toContain("after")
  })

  it("resolves SVG icons via CsIconRegistry and DOM symbol fallback without MatIconRegistry", async () => {
    const fixture = TestBed.configureTestingModule({
      imports: [SnapshotViewerComponent],
    }).createComponent(SnapshotViewerComponent)

    const registry = TestBed.inject(CsIconRegistry)
    registry.register({
      name: "bc_snapshot_registered",
      svg: `<svg viewBox="0 0 16 16"><path d="M1 1h14v14H1z"/></svg>`,
    })

    const sprite = document.createElementNS("http://www.w3.org/2000/svg", "svg")
    sprite.innerHTML = `<symbol id="bc_snapshot_symbol" viewBox="0 0 24 24"><circle cx="12" cy="12" r="10"/></symbol>`
    document.body.appendChild(sprite)

    try {
      const resolveSvgIcon = (fixture.componentInstance as any).getResolvedOptions().resolveSvgIcon as (name: string) => Promise<SVGElement | null>

      const fromRegistry = await resolveSvgIcon("bc_snapshot_registered")
      expect(fromRegistry?.tagName.toLowerCase()).toBe("svg")
      expect(fromRegistry?.querySelector("path")).not.toBeNull()

      const fromSymbol = await resolveSvgIcon("bc_snapshot_symbol")
      expect(fromSymbol?.tagName.toLowerCase()).toBe("svg")
      expect(fromSymbol?.getAttribute("viewBox")).toBe("0 0 24 24")
      expect(fromSymbol?.querySelector("circle")).not.toBeNull()

      const missing = await resolveSvgIcon("bc_snapshot_missing_icon")
      expect(missing).toBeNull()
    } finally {
      sprite.remove()
    }
  })
})

function createRootSnapshot(text: string): IBlockSnapshot {
  return {
    id: "root-test",
    flavour: "root",
    nodeType: BlockNodeType.root,
    meta: {},
    props: {},
    children: [{
      id: "paragraph-1",
      flavour: "paragraph",
      nodeType: BlockNodeType.editable,
      meta: {},
      props: {
        depth: 0,
      },
      children: [{insert: text}],
    }],
  }
}
