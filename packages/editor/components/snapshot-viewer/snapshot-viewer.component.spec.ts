import { Component, signal } from "@angular/core";
import { TestBed } from "@angular/core/testing";
import { By } from "@angular/platform-browser";
import { CsIconRegistry } from "@cses/ui/icon";
import { BlockNodeType, type BlockSnapshot } from "@ccc/blockcraft/framework/model";
import type { SnapshotBlockRenderer, SnapshotViewerOptions } from "@ccc/blockcraft/snapshot-viewer";
import { SnapshotViewerComponent } from "./snapshot-viewer.component";
import { provideSnapshotViewerAsyncBlockRenderers, provideSnapshotViewerExtensions, snapshotContainsFlavour, type SnapshotAsyncBlockRendererLoader, } from "./snapshot-viewer.extensions";

@Component({
    standalone: true,
    imports: [SnapshotViewerComponent],
    template: `<bc-snapshot-viewer [snapshot]="snapshot()" [options]="options()"></bc-snapshot-viewer>`,
})
class SnapshotViewerHostComponent {
    snapshot = signal<BlockSnapshot | null>(createRootSnapshot("before"));
    options = signal<SnapshotViewerOptions>({});
}

describe("SnapshotViewerComponent", () => {
    it("re-renders when the Angular wrapper input snapshot changes and clears when null", () => {
        const fixture = TestBed.configureTestingModule({
            imports: [SnapshotViewerHostComponent],
        }).createComponent(SnapshotViewerHostComponent);

        fixture.detectChanges();
        let viewer = fixture.debugElement.query(By.css("bc-snapshot-viewer")).nativeElement as HTMLElement;
        expect(viewer.textContent).toContain("before");

        fixture.componentInstance.snapshot.set(createRootSnapshot("after"));
        fixture.detectChanges();

        viewer = fixture.debugElement.query(By.css("bc-snapshot-viewer")).nativeElement as HTMLElement;
        expect(viewer.textContent).toContain("after");

        fixture.componentInstance.snapshot.set(null);
        fixture.detectChanges();
        expect(viewer.childNodes.length).toBe(0);
    });

    it("resolves SVG icons via CsIconRegistry and DOM symbol fallback without MatIconRegistry", async () => {
        const fixture = TestBed.configureTestingModule({
            imports: [SnapshotViewerComponent],
        }).createComponent(SnapshotViewerComponent);

        const registry = TestBed.inject(CsIconRegistry);
        registry.register({
            name: "bc_snapshot_registered",
            svg: `<svg viewBox="0 0 16 16"><path d="M1 1h14v14H1z"/></svg>`,
        });

        const sprite = document.createElementNS("http://www.w3.org/2000/svg", "svg");
        sprite.innerHTML = `<symbol id="bc_snapshot_symbol" viewBox="0 0 24 24"><circle cx="12" cy="12" r="10"/></symbol>`;
        document.body.appendChild(sprite);

        try {
            const resolveSvgIcon = (fixture.componentInstance as any).getResolvedOptions().resolveSvgIcon as (name: string) => Promise<SVGElement | null>;

            const fromRegistry = await resolveSvgIcon("bc_snapshot_registered");
            expect(fromRegistry?.tagName.toLowerCase()).toBe("svg");
            expect(fromRegistry?.querySelector("path")).not.toBeNull();

            const fromSymbol = await resolveSvgIcon("bc_snapshot_symbol");
            expect(fromSymbol?.tagName.toLowerCase()).toBe("svg");
            expect(fromSymbol?.getAttribute("viewBox")).toBe("0 0 24 24");
            expect(fromSymbol?.querySelector("circle")).not.toBeNull();

            const missing = await resolveSvgIcon("bc_snapshot_missing_icon");
            expect(missing).toBeNull();
        }
        finally {
            sprite.remove();
        }
    });

    it("merges host DI extensions (custom blocks & inline embeds) and lets component options override", () => {
        const diBlockRenderer: SnapshotBlockRenderer = {
            canRender: s => s.flavour === "host-card",
            render: (_ctx, s) => {
                const el = document.createElement("div");
                el.className = "di-host-card";
                el.textContent = `di:${String(s.props["title"] ?? "")}`;
                return { element: el };
            },
        };
        const instanceBlockRenderer: SnapshotBlockRenderer = {
            canRender: s => s.flavour === "host-card",
            render: (_ctx, s) => {
                const el = document.createElement("div");
                el.className = "instance-host-card";
                el.textContent = `instance:${String(s.props["title"] ?? "")}`;
                return { element: el };
            },
        };

        const fixture = TestBed.configureTestingModule({
            imports: [SnapshotViewerHostComponent],
            providers: [
                provideSnapshotViewerExtensions({
                    blockRenderers: [diBlockRenderer],
                    inlineEmbeds: {
                        hostBadge: delta => {
                            const span = document.createElement("span");
                            span.className = "di-host-badge";
                            span.textContent = String(delta.insert["hostBadge"] ?? "");
                            return span;
                        },
                    },
                }),
            ],
        }).createComponent(SnapshotViewerHostComponent);

        fixture.componentInstance.snapshot.set({
            id: "root-ext",
            flavour: "root",
            nodeType: BlockNodeType.root,
            meta: {},
            props: {},
            children: [
                {
                    id: "card-1",
                    flavour: "host-card",
                    nodeType: BlockNodeType.void,
                    meta: {},
                    props: { title: "Alpha" },
                    children: [],
                },
                {
                    id: "p-1",
                    flavour: "paragraph",
                    nodeType: BlockNodeType.editable,
                    meta: {},
                    props: { depth: 0 },
                    children: [{ insert: { hostBadge: "Beta" } }],
                },
            ],
        });
        fixture.detectChanges();

        const viewer = fixture.debugElement.query(By.css("bc-snapshot-viewer")).nativeElement as HTMLElement;
        expect(viewer.querySelector(".di-host-card")?.textContent).toBe("di:Alpha");
        expect(viewer.querySelector(".di-host-badge")?.textContent).toBe("Beta");

        // Instance [options] overrides DI blockRenderer while preserving DI inlineEmbeds
        fixture.componentInstance.options.set({ blockRenderers: [instanceBlockRenderer] });
        fixture.detectChanges();
        expect(viewer.querySelector(".instance-host-card")?.textContent).toBe("instance:Alpha");
        expect(viewer.querySelector(".di-host-badge")?.textContent).toBe("Beta");
    });

    it("loads async block renderers lazily only when matches() returns true", async () => {
        let loadCalls = 0;
        const loader: SnapshotAsyncBlockRendererLoader = {
            matches: snap => snapshotContainsFlavour(snap, ["lazy-card"]),
            load: async () => {
                loadCalls++;
                return [{
                        canRender: s => s.flavour === "lazy-card",
                        render: (_ctx, s) => {
                            const el = document.createElement("div");
                            el.className = "lazy-card-rendered";
                            el.textContent = String(s.props["label"] ?? "");
                            return { element: el };
                        },
                    }];
            },
        };

        const fixture = TestBed.configureTestingModule({
            imports: [SnapshotViewerHostComponent],
            providers: [provideSnapshotViewerAsyncBlockRenderers(loader)],
        }).createComponent(SnapshotViewerHostComponent);

        fixture.detectChanges();
        expect(loadCalls).toBe(0);

        fixture.componentInstance.snapshot.set({
            id: "root-lazy",
            flavour: "root",
            nodeType: BlockNodeType.root,
            meta: {},
            props: {},
            children: [{
                    id: "lazy-1",
                    flavour: "lazy-card",
                    nodeType: BlockNodeType.void,
                    meta: {},
                    props: { label: "Loaded" },
                    children: [],
                }],
        });
        fixture.detectChanges();
        await new Promise(resolve => setTimeout(resolve, 0));

        const viewer = fixture.debugElement.query(By.css("bc-snapshot-viewer")).nativeElement as HTMLElement;
        expect(loadCalls).toBe(1);
        expect(viewer.querySelector(".lazy-card-rendered")?.textContent).toBe("Loaded");
    });
});

function createRootSnapshot(text: string): BlockSnapshot {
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
                children: [{ insert: text }],
            }],
    };
}
