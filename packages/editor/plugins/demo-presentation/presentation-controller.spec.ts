import { BlockNodeType, IBlockSnapshot, SchemaManager } from "../../framework";
import { ORIGIN_READONLY_VIEW_PROJECTION } from "../../framework/doc/origins";
import { PaginationPlugin } from "../pagination";
import { PresentationController } from "./presentation-controller";

function paragraph(id = "page-block"): IBlockSnapshot {
    return {
        id,
        flavour: "paragraph",
        nodeType: BlockNodeType.editable,
        props: { depth: 0 },
        meta: {},
        children: [{ insert: "demo" }],
    } as IBlockSnapshot;
}

function cover(url?: string): IBlockSnapshot {
    return {
        id: 'cover', flavour: 'demo-cover', nodeType: BlockNodeType.void,
        props: { title: '封面', ...(url ? { banner: { url } } : {}) }, meta: {}, children: [],
    } as IBlockSnapshot;
}

describe("PresentationController", () => {
    function createHarness(options: {
        readonly?: boolean;
        failInsert?: boolean;
    } = {}) {
        const calls: string[] = [];
        let insertedPage: IBlockSnapshot[] | null = null;
        let readonly = options.readonly ?? true;
        let projectionDepth = 0;
        const demoDoc = {
            get isReadonly() {
                return readonly;
            },
            rootId: "demo-root",
            root: { childrenLength: 1 },
            crud: {
                transact(fn: () => void, origin: unknown) {
                    expect(origin).toBe(ORIGIN_READONLY_VIEW_PROJECTION);
                    calls.push("projection:start");
                    projectionDepth++;
                    try {
                        fn();
                    }
                    finally {
                        projectionDepth--;
                        calls.push("projection:end");
                    }
                },
                deleteBlocks() {
                    calls.push("delete");
                    if (readonly && projectionDepth === 0) {
                        throw new Error("delete rejected by readonly guard");
                    }
                },
                insertBlocks(_parentId?: string, _index?: number, blocks?: IBlockSnapshot[]) {
                    calls.push("insert");
                    insertedPage = blocks ?? null;
                    if (readonly && projectionDepth === 0) {
                        throw new Error("insert rejected by readonly guard");
                    }
                    if (options.failInsert)
                        throw new Error("insert failed");
                },
            },
        };
        const controller = new PresentationController({} as BlockCraft.Doc, {});
        (controller as any)._demoDoc = demoDoc;
        (controller as any).pages = [[paragraph()]];

        return {
            calls,
            controller,
            get readonly() {
                return readonly;
            },
            get projectionDepth() {
                return projectionDepth;
            },
            get insertedPage() {
                return insertedPage;
            },
            demoDoc,
        };
    }

    it("replaces a page through an internal projection while remaining readonly", () => {
        const harness = createHarness();

        (harness.controller as any).updatePageContent(0);

        expect(harness.calls).toEqual([
            "projection:start",
            "delete",
            "insert",
            "projection:end",
        ]);
        expect(harness.readonly).toBe(true);
        expect(harness.projectionDepth).toBe(0);
        expect(() => harness.demoDoc.crud.insertBlocks()).toThrowError("insert rejected by readonly guard");
    });

    it("closes the internal projection scope when page insertion fails", () => {
        const harness = createHarness({ failInsert: true });

        expect(() => (harness.controller as any).updatePageContent(0))
            .toThrowError("insert failed");

        expect(harness.calls).toEqual([
            "projection:start",
            "delete",
            "insert",
            "projection:end",
        ]);
        expect(harness.readonly).toBe(true);
        expect(harness.projectionDepth).toBe(0);
    });

    it('封面背景挂在舞台层，翻页隐藏并在返回时复用', () => {
        const harness = createHarness();
        const stage = document.createElement('div');
        const root = document.createElement('div');
        root.style.zoom = '1.5';
        stage.appendChild(root);
        (harness.controller as any).presentationContainer = stage;
        (harness.controller as any).pages = [[cover('cover.png')], [paragraph()]];

        (harness.controller as any).updatePageContent(0);
        const background = stage.querySelector<HTMLElement>('.presentation-cover-background')!;
        expect(background.parentElement).toBe(stage);
        expect(root.querySelector('img')).toBeNull();
        expect(background.getAttribute('aria-hidden')).toBe('true');
        expect(background.hidden).toBe(false);
        expect(stage.classList.contains('presentation-cover-active')).toBe(true);

        (harness.controller as any).updatePageContent(1);
        expect(background.hidden).toBe(true);
        expect(stage.classList.contains('presentation-cover-active')).toBe(false);

        (harness.controller as any).updatePageContent(0);
        expect(stage.querySelectorAll('.presentation-cover-background').length).toBe(1);
        expect(stage.querySelector('.presentation-cover-background')).toBe(background);
        expect(background.hidden).toBe(false);
    });

    it('无封面图时清除旧图片地址，保留舞台底色', () => {
        const controller = new PresentationController({} as BlockCraft.Doc, {});
        const stage = document.createElement('div');
        (controller as any).presentationContainer = stage;
        (controller as any).updateCoverBackground([cover('cover.png')]);
        const image = stage.querySelector('img')!;
        expect(image.getAttribute('src')).toBe('cover.png');

        (controller as any).updateCoverBackground([cover()]);
        expect(image.hasAttribute('src')).toBe(false);
        expect(image.hidden).toBe(true);
        expect(stage.classList.contains('presentation-cover-active')).toBe(true);
    });

    it('销毁演示时移除舞台并清理封面背景引用', () => {
        const controller = new PresentationController({} as BlockCraft.Doc, {});
        const stage = document.createElement('div');
        document.body.appendChild(stage);
        (controller as any).presentationContainer = stage;
        (controller as any).updateCoverBackground([cover()]);
        controller.destroy();
        expect(stage.isConnected).toBe(false);
        expect((controller as any).coverBackground).toBeNull();
    });

    it("preserves an already writable demo document", () => {
        const harness = createHarness({ readonly: false });

        (harness.controller as any).updatePageContent(0);

        expect(harness.calls).toEqual([
            "projection:start",
            "delete",
            "insert",
            "projection:end",
        ]);
        expect(harness.readonly).toBe(false);
    });

    it("resumes the saved page through the public layout-independent API", () => {
        const controller = new PresentationController({} as BlockCraft.Doc, {});
        const beginPresentation = vi.spyOn(controller as any, "beginPresentation").mockReturnValue(undefined);
        (controller as any).sessionStarted = true;
        (controller as any).currentPageIndex = 4;

        expect(controller.canResume).toBe(true);
        expect(controller.resume()).toBe(true);
        expect(beginPresentation).toHaveBeenCalledTimes(1);
        expect(beginPresentation).toHaveBeenCalledWith(4);
    });

    it("does not resume a controller without history or over an active runtime", () => {
        const controller = new PresentationController({} as BlockCraft.Doc, {});
        const beginPresentation = vi.spyOn(controller as any, "beginPresentation").mockReturnValue(undefined);

        expect(controller.canResume).toBe(false);
        expect(controller.resume()).toBe(false);

        (controller as any).sessionStarted = true;
        (controller as any)._demoDoc = {};
        expect(controller.resume()).toBe(false);
        expect(beginPresentation).not.toHaveBeenCalled();
    });

    it("keeps the page position on presentation exit and clears it on destroy", () => {
        const controller = new PresentationController({} as BlockCraft.Doc, {});
        (controller as any).sessionStarted = true;
        (controller as any).currentPageIndex = 3;
        (controller as any).pages = [[paragraph("page-1")]];
        vi.spyOn(controller as any, "teardownPresentationRuntime").mockReturnValue(undefined);

        (controller as any).exitPresentation();

        expect(controller.canResume).toBe(true);
        expect((controller as any).currentPageIndex).toBe(3);
        expect((controller as any).pages.length).toBe(1);

        controller.destroy();

        expect(controller.canResume).toBe(false);
        expect((controller as any).currentPageIndex).toBe(0);
        expect((controller as any).pages).toEqual([]);
    });

    it("prepares and restores the saved paginated sheet before rendering it", async () => {
        const surface = document.createElement("div");
        for (let index = 0; index < 5; index++) {
            const sheet = document.createElement("div");
            sheet.className = "bc-page-sheet";
            surface.appendChild(sheet);
        }
        const controller = new PresentationController({} as BlockCraft.Doc, {});
        (controller as any).layoutMode = "paginated";
        (controller as any).presentationSurface = surface;
        const createRuntime = vi.spyOn(controller as any, "createDemoDocAndContainer").mockReturnValue(undefined);
        const ensureLookahead = vi.spyOn(controller as any, "ensurePaginatedLookahead").mockResolvedValue(true);
        vi.spyOn(controller as any, "applyPresentationViewScale").mockReturnValue(undefined);
        vi.spyOn(controller as any, "bindPaginatedPageCount").mockReturnValue(undefined);
        vi.spyOn(controller as any, "bindPaginatedReadinessInvalidation").mockReturnValue(undefined);
        vi.spyOn(controller as any, "enterFullscreen").mockReturnValue(undefined);
        vi.spyOn(controller as any, "renderControlBar").mockReturnValue(undefined);
        vi.spyOn(controller as any, "bindEvents").mockReturnValue(undefined);
        const renderPage = vi.spyOn(controller as any, "renderPage").mockReturnValue(undefined);
        const lifecycleRevision = (controller as any).lifecycleRevision;

        await (controller as any).startPresentation(paragraph("root"), lifecycleRevision, 3);

        expect(createRuntime).toHaveBeenCalled();
        expect(vi.mocked(ensureLookahead).mock.calls).toEqual([
            [0, lifecycleRevision],
            [3, lifecycleRevision],
        ]);
        expect(renderPage).toHaveBeenCalledTimes(1);
        expect(renderPage).toHaveBeenCalledWith(3);
    });

    it("projects the original page snapshots without presentation-only table rewrites", () => {
        const harness = createHarness();
        const page = [{
                id: "table-1",
                flavour: "table",
                nodeType: BlockNodeType.block,
                props: { colWidths: [120, 240] },
                meta: {},
                children: [],
            } as unknown as IBlockSnapshot];
        (harness.controller as any).pages = [page];

        (harness.controller as any).updatePageContent(0);

        expect(harness.insertedPage).toBe(page);
        expect((page[0].props as any).colWidths).toEqual([120, 240]);
    });

    it("applies one whole-page view scale and keeps fontScale as a fallback alias", () => {
        const sourceHost = document.createElement("div");
        const hostElement = document.createElement("div");
        const setScale = vi.fn().mockName("setScale");
        const attach = vi.fn().mockName("attach");
        const controller = new PresentationController({
            root: { hostElement: sourceHost },
        } as unknown as BlockCraft.Doc, {
            viewScale: 1.25,
            fontScale: 1.8,
        });
        (controller as any)._demoDoc = {
            root: { hostElement },
            viewScale: { setScale, attach },
        };

        (controller as any).applyPresentationViewScale();

        expect(setScale).toHaveBeenCalledTimes(1);

        expect(setScale).toHaveBeenCalledWith(1.25);
        expect(attach).toHaveBeenCalledTimes(1);
        expect(attach).toHaveBeenCalledWith(hostElement);
        expect(hostElement.style.width).toBe("");

        const legacyController = new PresentationController({} as BlockCraft.Doc, { fontScale: 1.8 });
        expect((legacyController as any).getViewScale()).toBe(1.8);
        const clampedController = new PresentationController({} as BlockCraft.Doc, { viewScale: 9 });
        expect((clampedController as any).getViewScale()).toBe(2);
    });

    it("copies source layout tokens without scaling their values", () => {
        const sourceRoot = document.createElement("div");
        sourceRoot.style.setProperty("--bc-fs", "18px");
        sourceRoot.style.setProperty("--bc-lh", "1.75");
        sourceRoot.style.setProperty("--bc-segments-gap", "12px");
        const target = document.createElement("div");
        const controller = new PresentationController({
            root: { hostElement: sourceRoot },
        } as unknown as BlockCraft.Doc, {});

        (controller as any).copySourceLayoutTokens(target);

        expect(target.style.getPropertyValue("--bc-fs")).toBe("18px");
        expect(target.style.getPropertyValue("--bc-lh")).toBe("1.75");
        expect(target.style.getPropertyValue("--bc-segments-gap")).toBe("12px");
    });

    it("projects document appearance onto the flow presentation root", () => {
        const root = document.createElement("div");
        const container = document.createElement("div");
        const controller = new PresentationController({} as BlockCraft.Doc, {});
        (controller as any)._demoDoc = { root: { hostElement: root } };
        (controller as any).presentationContainer = container;
        (controller as any).layoutMode = "flow";

        (controller as any).applyDocumentAppearance({
            background: 'rgb(247, 247, 247) url("paper.png") center / cover no-repeat',
            color: "#182230",
        });

        expect(root.style.background).toContain("paper.png");
        expect(root.style.background).toContain("rgb(247, 247, 247)");
        expect(root.style.color).toBe("rgb(24, 34, 48)");
        expect(root.style.getPropertyValue("--bc-color")).toBe("#182230");
        expect(container.style.getPropertyValue("--bc-page-sheet-bg")).toBe("");
    });

    it("projects document background onto paginated paper sheets", () => {
        const root = document.createElement("div");
        root.style.background = "red";
        const container = document.createElement("div");
        const controller = new PresentationController({} as BlockCraft.Doc, {});
        (controller as any)._demoDoc = { root: { hostElement: root } };
        (controller as any).presentationContainer = container;
        (controller as any).layoutMode = "paginated";

        (controller as any).applyDocumentAppearance({
            background: "linear-gradient(white, #f0f0f0)",
            color: "#223344",
        });

        expect(root.style.background).toBe("");
        expect(container.style.getPropertyValue("--bc-page-sheet-bg"))
            .toBe("linear-gradient(white, #f0f0f0)");
        expect(root.style.getPropertyValue("--bc-color")).toBe("#223344");
    });

    it("keeps explicit legacy spacing scales as opt-in compatibility corrections", () => {
        const target = document.createElement("div");
        target.style.setProperty("--bc-lh", "1.5");
        target.style.setProperty("--bc-segments-gap", "10px");
        const controller = new PresentationController({} as BlockCraft.Doc, {
            viewScale: 1.5,
            lineHeightScale: 1.2,
            segmentsGapScale: 0.9,
        });

        (controller as any).applyLegacySpacingOverrides(target);

        expect(target.style.getPropertyValue("--bc-lh"))
            .toBe("calc(1.5 * 0.8)");
        expect(target.style.getPropertyValue("--bc-segments-gap"))
            .toBe("calc(10px * 0.6)");
    });

    it("disables inherited virtualization and uses the presentation stage as scroller", () => {
        const authoringScroller = document.createElement("div");
        const presentationStage = document.createElement("div");
        const controller = new PresentationController({
            config: {
                virtualization: { enabled: true, overscanViewports: 1 },
                scrollContainer: authoringScroller,
                theme: "dark",
            },
        } as unknown as BlockCraft.Doc, {});

        const config = (controller as any).createDemoDocConfig({} as SchemaManager, presentationStage);

        expect(config.virtualization).toEqual({ enabled: false });
        expect(config.scrollContainer).toBe(presentationStage);
        expect(config.plugins).toEqual([]);
        expect(config.readonly).toBe(true);
    });

    it("keeps a fresh pagination plugin in the isolated demo config", () => {
        const pagination = new PaginationPlugin({ enabled: true });
        const controller = new PresentationController({
            config: { theme: "light" },
        } as unknown as BlockCraft.Doc, {});

        const config = (controller as any).createDemoDocConfig({} as SchemaManager, document.createElement("div"), [pagination]);

        expect(config.plugins).toEqual([pagination]);
    });

    it("selects the paginated path only when the source pagination plugin is enabled", () => {
        const disabled = new PaginationPlugin();
        const enabled = new PaginationPlugin({ enabled: true });
        const paginated = new PresentationController({
            plugins: [disabled, enabled],
        } as unknown as BlockCraft.Doc, {});
        const flow = new PresentationController({
            plugins: [disabled],
        } as unknown as BlockCraft.Doc, {});

        expect((paginated as any).findEnabledPaginationPlugin()).toBe(enabled);
        expect((flow as any).findEnabledPaginationPlugin()).toBeNull();
    });

    it("waits until the current page and two following pages share one exact rendered layout", async () => {
        const surface = document.createElement("div");
        for (let index = 0; index < 3; index++) {
            const sheet = document.createElement("div");
            sheet.className = "bc-page-sheet";
            surface.appendChild(sheet);
        }
        for (const id of ["page-0", "page-1"]) {
            const block = document.createElement("div");
            block.setAttribute("data-block-id", id);
            surface.appendChild(block);
        }
        const layout = {
            result: {
                pages: ["page-0", "page-1", "page-2"].map((id, index) => ({
                    index,
                    usedHeight: 100,
                    slots: [{ id }],
                })),
                byBlock: new Map(),
            },
        } as any;
        const recompute = vi.fn().mockName("recompute");
        let captures = 0;
        const captureStableLayout = vi.fn().mockName("captureStableLayout").mockImplementation(() => {
            captures++;
            if (captures === 2) {
                const block = document.createElement("div");
                block.setAttribute("data-block-id", "page-2");
                surface.appendChild(block);
            }
            return layout;
        });
        const controller = new PresentationController({} as BlockCraft.Doc, {});
        (controller as any).layoutMode = "paginated";
        (controller as any).presentationSurface = surface;
        (controller as any).demoPaginationPlugin = { recompute, captureStableLayout };
        vi.spyOn(controller as any, "waitForPresentationFrame").mockResolvedValue(undefined);

        const ready = await (controller as any).ensurePaginatedLookahead(0);

        expect(ready).toBe(true);
        expect(recompute).toHaveBeenCalledTimes(2);
        expect(captureStableLayout).toHaveBeenCalledTimes(2);
    });

    it("does not turn a paginated page until its two-page lookahead is ready", async () => {
        const surface = document.createElement("div");
        for (let index = 0; index < 3; index++) {
            const sheet = document.createElement("div");
            sheet.className = "bc-page-sheet";
            surface.appendChild(sheet);
        }
        let release!: (ready: boolean) => void;
        const readiness = new Promise<boolean>(resolve => release = resolve);
        const controller = new PresentationController({} as BlockCraft.Doc, {});
        (controller as any).layoutMode = "paginated";
        (controller as any).presentationSurface = surface;
        vi.spyOn(controller as any, "ensurePaginatedLookahead").mockReturnValue(readiness);
        const renderPage = vi.spyOn(controller as any, "renderPage").mockReturnValue(undefined);

        controller.next();
        expect(renderPage).not.toHaveBeenCalled();

        release(true);
        await readiness;
        await Promise.resolve();

        expect(renderPage).toHaveBeenCalledTimes(1);

        expect(renderPage).toHaveBeenCalledWith(1);
    });

    it("clones the pagination document header as a non-interactive visual copy", () => {
        const source = document.createElement("section");
        source.id = "source-header";
        source.innerHTML = '<label for="source-input">Title</label><input id="source-input" aria-describedby="hint"><span id="hint">Hint</span>';
        const surface = document.createElement("div");
        const controller = new PresentationController({} as BlockCraft.Doc, {});

        const result = (controller as any).clonePaginationDocumentHeader({ element: source, gap: 12 }, surface);
        const clone = result.element as HTMLElement;

        expect(clone).not.toBe(source);
        expect(surface.firstElementChild).toBe(clone);
        expect(clone.querySelector('[id]')).toBeNull();
        expect(clone.querySelector('[for]')).toBeNull();
        expect(clone.querySelector('[aria-describedby]')).toBeNull();
        expect(clone.getAttribute('aria-hidden')).toBe('true');
        expect(clone.hasAttribute('inert')).toBe(true);
        expect(source.id).toBe('source-header');
    });

    it("fits a real page into the paginated viewport and scales the shared surface", () => {
        const viewport = document.createElement("div");
        const surface = document.createElement("div");
        const scaleProbe = document.createElement("div");
        const sheet = document.createElement("div");
        sheet.className = "bc-page-sheet";
        surface.appendChild(sheet);
        Object.defineProperty(viewport, "clientWidth", { value: 720 });
        Object.defineProperty(viewport, "clientHeight", { value: 846 });
        Object.defineProperty(sheet, "offsetWidth", { value: 800 });
        Object.defineProperty(sheet, "offsetHeight", { value: 1000 });
        const setScale = vi.fn().mockName("setScale").mockReturnValue(0.84);
        const attach = vi.fn().mockName("attach");
        const controller = new PresentationController({} as BlockCraft.Doc, {});
        (controller as any).layoutMode = "paginated";
        (controller as any).presentationViewport = viewport;
        (controller as any).presentationSurface = surface;
        (controller as any).presentationScaleProbe = scaleProbe;
        (controller as any)._demoDoc = {
            root: { hostElement: document.createElement("div") },
            viewScale: { setScale, attach },
        };

        (controller as any).applyPresentationViewScale();

        expect(setScale).toHaveBeenCalledTimes(1);

        expect(setScale).toHaveBeenCalledWith(0.84);
        expect(attach).toHaveBeenCalledTimes(1);
        expect(attach).toHaveBeenCalledWith(scaleProbe);
        expect(surface.style.width).toBe("800px");
        expect(surface.style.transform).toBe("scale(0.84)");
        expect(surface.style.transformOrigin).toBe("left top");
    });

    it("supports manual paginated zoom and restores the fit-page scale", () => {
        const viewport = document.createElement("div");
        const surface = document.createElement("div");
        const scaleProbe = document.createElement("div");
        const sheet = document.createElement("div");
        sheet.className = "bc-page-sheet";
        surface.appendChild(sheet);
        Object.defineProperty(viewport, "clientWidth", { value: 800 });
        Object.defineProperty(viewport, "clientHeight", { value: 900 });
        Object.defineProperty(sheet, "offsetWidth", { value: 800 });
        Object.defineProperty(sheet, "offsetHeight", { value: 1000 });
        let scale = 0.9;
        const setScale = vi.fn().mockName("setScale").mockImplementation((next: number) => {
            scale = Math.round(Math.min(2, Math.max(0.5, next)) * 100) / 100;
            return scale;
        });
        const controller = new PresentationController({} as BlockCraft.Doc, {});
        (controller as any).layoutMode = "paginated";
        (controller as any).presentationViewport = viewport;
        (controller as any).presentationSurface = surface;
        (controller as any).presentationScaleProbe = scaleProbe;
        (controller as any)._demoDoc = {
            root: { hostElement: document.createElement("div") },
            viewScale: {
                get value() { return scale; },
                setScale,
                attach: vi.fn().mockName("attach"),
            },
        };

        (controller as any).zoomPaginatedPage(0.1);
        expect(surface.style.transform).toBe("scale(1)");
        expect((controller as any).paginatedScaleMode).toBe("manual");

        (controller as any).fitPaginatedPage();
        expect(surface.style.transform).toBe("scale(0.9)");
        expect((controller as any).paginatedFitScale).toBe(0.9);
        expect((controller as any).paginatedScaleMode).toBe("fit");
    });

    it("coalesces Ctrl/Cmd-wheel into paginated zoom without browser zoom", () => {
        const viewport = document.createElement("div");
        const surface = document.createElement("div");
        const scaleProbe = document.createElement("div");
        let scale = 0.9;
        let frameCallback: FrameRequestCallback | undefined;
        vi.spyOn(window, "requestAnimationFrame").mockImplementation(callback => {
            frameCallback = callback;
            return 17;
        });
        const controller = new PresentationController({} as BlockCraft.Doc, {});
        (controller as any).layoutMode = "paginated";
        (controller as any).presentationViewport = viewport;
        (controller as any).presentationSurface = surface;
        (controller as any).presentationScaleProbe = scaleProbe;
        (controller as any)._demoDoc = {
            root: { hostElement: document.createElement("div") },
            viewScale: {
                get value() { return scale; },
                setScale(next: number) {
                    scale = Math.round(next * 100) / 100;
                    return scale;
                },
                attach: vi.fn().mockName("attach"),
            },
        };
        (controller as any).bindPaginatedZoomWheel();
        const event = new WheelEvent("wheel", {
            ctrlKey: true,
            deltaY: -120,
            cancelable: true,
        });

        viewport.dispatchEvent(event);
        frameCallback?.(0);

        expect(event.defaultPrevented).toBe(true);
        expect(scale).toBe(1);
        expect(surface.style.transform).toBe("scale(1)");
        (controller as any).eventCleanups.forEach((cleanup: () => void) => cleanup());
    });

    it("projects the current paginated sheet into a scrollable page-sized canvas", () => {
        const viewport = document.createElement("div");
        const track = document.createElement("div");
        const surface = document.createElement("div");
        const backdrop = document.createElement("div");
        backdrop.className = "bc-pagination-backdrop";
        const first = document.createElement("div");
        const second = document.createElement("div");
        first.className = second.className = "bc-page-sheet";
        backdrop.append(first, second);
        surface.appendChild(backdrop);
        Object.defineProperty(viewport, "clientWidth", { value: 600 });
        Object.defineProperty(viewport, "clientHeight", { value: 800 });
        Object.defineProperty(backdrop, "offsetTop", { value: 24 });
        Object.defineProperty(backdrop, "offsetParent", { value: surface });
        Object.defineProperty(first, "offsetTop", { value: 0 });
        Object.defineProperty(second, "offsetTop", { value: 1120 });
        Object.defineProperty(second, "offsetWidth", { value: 800 });
        Object.defineProperty(second, "offsetHeight", { value: 1000 });
        Object.defineProperty(first, "offsetParent", { value: backdrop });
        Object.defineProperty(second, "offsetParent", { value: backdrop });
        const controller = new PresentationController({} as BlockCraft.Doc, {});
        (controller as any).layoutMode = "paginated";
        (controller as any).presentationViewport = viewport;
        (controller as any).presentationTrack = track;
        (controller as any).presentationSurface = surface;
        (controller as any)._demoDoc = {
            root: { hostElement: document.createElement("div") },
            viewScale: { value: 0.75 },
        };

        (controller as any).renderPage(1);

        expect((controller as any).currentPageIndex).toBe(1);
        expect(track.style.width).toBe("600px");
        expect(track.style.height).toBe("800px");
        expect(surface.style.left).toBe("0px");
        expect(surface.style.top).toBe("-833px");
        expect(track.style.transform).toBe("");
    });

    it("expands the paginated canvas beyond the viewport for manual zoom scrolling", () => {
        const viewport = document.createElement("div");
        const track = document.createElement("div");
        const surface = document.createElement("div");
        const sheet = document.createElement("div");
        sheet.className = "bc-page-sheet";
        surface.appendChild(sheet);
        Object.defineProperty(viewport, "clientWidth", { value: 800 });
        Object.defineProperty(viewport, "clientHeight", { value: 900 });
        Object.defineProperty(sheet, "offsetWidth", { value: 800 });
        Object.defineProperty(sheet, "offsetHeight", { value: 1000 });
        Object.defineProperty(sheet, "offsetParent", { value: surface });
        const controller = new PresentationController({} as BlockCraft.Doc, {});
        (controller as any).layoutMode = "paginated";
        (controller as any).presentationViewport = viewport;
        (controller as any).presentationTrack = track;
        (controller as any).presentationSurface = surface;
        (controller as any)._demoDoc = {
            root: { hostElement: document.createElement("div") },
            viewScale: { value: 1.2 },
        };

        (controller as any).positionPaginatedPage(0);

        expect(track.style.width).toBe("960px");
        expect(track.style.height).toBe("1200px");
        expect(viewport.scrollTop).toBe(0);
    });

    it("restores only the body theme owned by the presentation runtime", () => {
        const originalTheme = document.body.getAttribute("blockcraft-theme");
        const controller = new PresentationController({
            config: { theme: "dark" },
        } as unknown as BlockCraft.Doc, {});

        try {
            document.body.removeAttribute("blockcraft-theme");
            (controller as any).captureBodyTheme();
            const config = (controller as any).createDemoDocConfig({} as SchemaManager, document.createElement("div"));
            document.body.setAttribute("blockcraft-theme", config.theme);

            (controller as any).restoreBodyTheme();

            expect(document.body.hasAttribute("blockcraft-theme")).toBe(false);
        }
        finally {
            if (originalTheme === null)
                document.body.removeAttribute("blockcraft-theme");
            else
                document.body.setAttribute("blockcraft-theme", originalTheme);
        }
    });

    it("cancels an in-flight lazy drawing runtime load when drawing is disabled before resolve", async () => {
        const container = document.createElement("div");
        const hostElement = document.createElement("div");
        const mount = vi.fn().mockName("mount");
        let resolveRuntime!: (value: any) => void;
        const runtimePromise = new Promise(resolve => { resolveRuntime = resolve; });
        const controller = new PresentationController({} as BlockCraft.Doc, {});
        (controller as any).presentationContainer = container;
        (controller as any)._demoDoc = { root: { hostElement } };
        vi.spyOn(controller as any, "loadDrawingRuntime").mockReturnValue(runtimePromise);

        controller.toggleDrawing();
        expect((controller as any).isDrawingMode).toBe(true);

        controller.toggleDrawing();
        expect((controller as any).isDrawingMode).toBe(false);

        resolveRuntime({
            DrawingCanvas: class {
                mount = mount;
                restorePageState = vi.fn();
                setEnabled = vi.fn();
                setTool = vi.fn();
            },
            DrawingToolbarComponent: class {},
            createDrawingTools: () => new Map([["pen", { name: "pen" }]]),
        });
        await runtimePromise;
        await Promise.resolve();

        expect(mount).not.toHaveBeenCalled();
        expect((controller as any).drawingCanvas).toBeNull();
        expect((controller as any).drawingToolbarRef).toBeNull();
    });

    it("resets drawing mode and logs a warning if lazy drawing runtime fails to load", async () => {
        const warn = vi.fn().mockName("warn");
        const controller = new PresentationController({ logger: { warn } } as unknown as BlockCraft.Doc, {});
        (controller as any).presentationContainer = document.createElement("div");
        (controller as any)._demoDoc = { root: { hostElement: document.createElement("div") } };
        vi.spyOn(controller as any, "loadDrawingRuntime").mockRejectedValue(new Error("chunk failed"));

        controller.toggleDrawing();
        await Promise.resolve();
        await Promise.resolve();

        expect((controller as any).isDrawingMode).toBe(false);
        expect(warn).toHaveBeenCalledWith("demoPresentationDrawingLoadError", expect.any(Error));
    });

    it("does not overwrite a host theme change made during presentation", () => {
        const originalTheme = document.body.getAttribute("blockcraft-theme");
        const controller = new PresentationController({
            config: { theme: "light" },
        } as unknown as BlockCraft.Doc, {});

        try {
            document.body.setAttribute("blockcraft-theme", "light");
            (controller as any).captureBodyTheme();
            (controller as any).createDemoDocConfig({} as SchemaManager, document.createElement("div"));
            document.body.setAttribute("blockcraft-theme", "dark");

            (controller as any).restoreBodyTheme();

            expect(document.body.getAttribute("blockcraft-theme")).toBe("dark");
        }
        finally {
            if (originalTheme === null)
                document.body.removeAttribute("blockcraft-theme");
            else
                document.body.setAttribute("blockcraft-theme", originalTheme);
        }
    });
});
