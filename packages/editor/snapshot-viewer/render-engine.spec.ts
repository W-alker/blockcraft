import { createSnapshotRenderer } from "./index";
import { createSnapshotRenderer as createMainSnapshotRenderer } from "../editor/snapshot-viewer-assembly";
import { createMaterialRenderers } from "../editor/material-renderers";
import { BlockNodeType, IBlockSnapshot } from "../framework/block-std/types/block.type";
import { InlineModel } from "../framework/block-std/types/inline.type";
import { DEFAULT_OBJECT_EFFECTS, DEFAULT_OBJECT_LINE, DEFAULT_OBJECT_PAINT, DEFAULT_OBJECT_TEXT_FRAME, DEFAULT_OBJECT_TEXT_STYLE, storeObjectEffects, storeObjectLine, storeObjectPaint, storeObjectFormatSection, storeObjectTextFrame, storeObjectTextStyle, } from "../framework";
import { createAllBlocksFixture } from "./testing/fixtures/all-blocks.fixture";

describe("SnapshotRenderEngine", () => {
    it('projects fixed pixels and both scales in the readonly renderer', () => {
        const host = document.createElement('div');
        const renderer = createSnapshotRenderer();
        renderer.render(host, wrapRoot([{ id: 'px', flavour: 'paragraph', nodeType: BlockNodeType.editable,
                props: { fs: 16, pfs: 1.5, heading: 1 }, meta: {}, children: [
                    { insert: 'fixed', attributes: { 't:px': 12.8, 't:fs': 1.25 } },
                ] }]));
        const block = host.querySelector<HTMLElement>('[data-block-id="px"]')!;
        expect(block.style.fontSize).toBe('24px');
        expect(block.style.getPropertyValue('--bc-block-fs-scale')).toBe('1.5');
        const inline = block.querySelector<HTMLElement>('[data-bc-px]')!;
        document.body.append(host);
        expect(getComputedStyle(inline).fontSize).toBe('24px');
        renderer.destroy();
        host.remove();
    });

    it('applies the viewer theme scope to standalone hosts and restores their class on destroy', () => {
        const host = document.createElement('div');
        const renderer = createSnapshotRenderer();
        const snapshot = wrapRoot([createParagraphFixture('scope', 'Theme scope')]);
        renderer.render(host, snapshot);
        expect(host.classList.contains('bc-snapshot-viewer')).toBe(true);
        renderer.render(host, snapshot);
        renderer.destroy();
        expect(host.classList.contains('bc-snapshot-viewer')).toBe(false);

        const wrapped = document.createElement('div');
        wrapped.classList.add('bc-snapshot-viewer');
        renderer.render(wrapped, snapshot);
        renderer.destroy();
        expect(wrapped.classList.contains('bc-snapshot-viewer')).toBe(true);
    });

    it('renders bundled sticker geometry and refreshes its artwork on update', () => {
        const host = document.createElement('div');
        const renderer = createSnapshotRenderer();
        const sticker = (props: IBlockSnapshot['props']): IBlockSnapshot => ({
            id: 'sticker-1', flavour: 'sticker', nodeType: BlockNodeType.void,
            meta: {}, props, children: [],
        });

        renderer.render(host, wrapRoot([sticker({
                presetId: 'sunburst', presetVersion: 1, width: 200, height: 100,
                rotation: 30, colors: { ink: '#123456' },
            })]));
        const block = host.querySelector<HTMLElement>('[data-block-id="sticker-1"]')!;
        const surface = block.querySelector<HTMLElement>('.sticker-block__surface')!;
        const image = surface.querySelector<HTMLImageElement>('img')!;
        expect(surface.style.width).toBe('200px');
        expect(surface.style.aspectRatio).toMatch(/^2(?:\s*\/\s*1)?$/);
        expect(surface.style.transform).toBe('rotate(30deg)');
        expect(decodeURIComponent(image.src)).toContain('#123456');

        renderer.update(wrapRoot([sticker({
                presetId: 'missing', presetVersion: 1, width: 120, height: 80,
            })]));
        expect(host.querySelector('[data-block-id="sticker-1"]')).toBe(block);
        expect(block.querySelector('img')).toBeNull();
        expect(block.querySelector('.sticker-block__missing')?.textContent).toBe('贴纸预设不可用');
        expect(block.querySelector<HTMLElement>('.sticker-block__surface')!.style.width).toBe('120px');
        renderer.destroy();
    });

    it('keeps pure snapshot-viewer Angular-free by default and renders date cards when createMaterialRenderers() is attached', () => {
        const pureHost = document.createElement('div');
        const pureRenderer = createSnapshotRenderer();
        const card = (date: string): IBlockSnapshot => ({
            id: 'date-1', flavour: 'date-card', nodeType: BlockNodeType.void,
            meta: {}, props: { style: 'square', date, width: 148, height: 148 }, children: [],
        });
        pureRenderer.render(pureHost, wrapRoot([card('2026-09-24T10:00')]));
        expect(pureHost.querySelector('.tpl-date-card')).toBeNull();
        pureRenderer.destroy();

        const host = document.createElement('div');
        const renderer = createSnapshotRenderer({ blockRenderers: createMaterialRenderers() });
        renderer.render(host, wrapRoot([card('2026-09-24T10:00')]));
        const block = host.querySelector<HTMLElement>('[data-block-id="date-1"]')!;
        expect(block.querySelector('.tpl-date-card .card__day')?.textContent?.trim()).toBe('24');
        expect(block.style.width).toBe('148px');
        renderer.update(wrapRoot([card('2026-09-26T10:00')]));
        expect(host.querySelector('[data-block-id="date-1"]')).toBe(block);
        expect(block.querySelector('.tpl-date-card .card__day')?.textContent?.trim()).toBe('26');
        renderer.destroy();
    });

    it('renders frozen person cards and weather by default via the main-entry createSnapshotRenderer assembly', () => {
        const host = document.createElement('div');
        const renderer = createMainSnapshotRenderer();
        const person: IBlockSnapshot = {
            id: 'person-1', flavour: 'person-card', nodeType: BlockNodeType.void,
            meta: {}, props: {
                style: 'row', width: 183, height: 42,
                person: JSON.stringify({ name: '测试人员', pinyin: 'CE SHI REN YUAN' }),
            }, children: [],
        };
        const weather = (temp: number): IBlockSnapshot => ({
            id: 'weather-1', flavour: 'weather', nodeType: BlockNodeType.void,
            meta: {}, props: {
                style: 'ledger', date: '2026-09-25', width: 240, height: 80,
                frozen: { tone: 'sunny', temp, condition: '晴', location: '上海', high: 29, low: 20 },
            }, children: [],
        });
        renderer.render(host, wrapRoot([person, weather(25)]));
        const personBlock = host.querySelector<HTMLElement>('[data-block-id="person-1"]')!;
        const weatherBlock = host.querySelector<HTMLElement>('[data-block-id="weather-1"]')!;
        expect(personBlock.querySelector('.tpl-person-card')?.textContent).toContain('测试人员');
        expect(personBlock.style.width).toBe('183px');
        expect(weatherBlock.querySelector('.weather-card')?.textContent).toContain('25');
        expect(weatherBlock.querySelector('.weather-card')?.textContent).toContain('上海');
        renderer.update(wrapRoot([person, weather(28)]));
        expect(host.querySelector('[data-block-id="weather-1"]')).toBe(weatherBlock);
        expect(weatherBlock.querySelector('.weather-card')?.textContent).toContain('28');
        renderer.destroy();
    });

    it('shows the built-in page divider marker', () => {
        const host = document.createElement('div');
        const renderer = createSnapshotRenderer();
        renderer.render(host, wrapRoot([{
                id: 'page-break-1', flavour: 'page-divider', nodeType: BlockNodeType.void,
                meta: {}, props: {}, children: [],
            }]));
        expect(host.querySelector('.page-divider-label')?.textContent).toBe('分页符');
        expect(host.querySelectorAll('.page-divider-seg').length).toBe(2);
        renderer.destroy();
    });

    it('updates Mermaid text in place with the live edit-container structure', () => {
        const host = document.createElement('div');
        const renderer = createSnapshotRenderer({ resourcePolicy: 'off' });
        const textarea = (value: string): IBlockSnapshot => ({
            id: 'mermaid-text-1', flavour: 'mermaid-textarea', nodeType: BlockNodeType.editable,
            meta: {}, props: {}, children: [{ insert: value }],
        });
        renderer.render(host, wrapRoot([textarea('graph TD;A-->B;')]));
        const block = host.querySelector<HTMLElement>('[data-block-id="mermaid-text-1"]')!;
        expect(block.classList.contains('edit-container')).toBe(true);
        expect(block.querySelector('.edit-container')).toBeNull();

        renderer.update(wrapRoot([textarea('graph TD;B-->C;')]));
        expect(host.querySelector('[data-block-id="mermaid-text-1"]')).toBe(block);
        expect(block.textContent).toBe('graph TD;B-->C;');
        renderer.destroy();
    });

    it('projects and removes paragraph decorations and region borders in preview', () => {
        const host = document.createElement('div');
        const renderer = createSnapshotRenderer();
        const paragraph = createParagraphFixture('deco', '可编辑正文');
        paragraph.props['decoration'] = { position: 'after', width: 2, color: '#D4C2A7' };
        const region = createRenderUnitFixture('border-region', { borders: { top: '2px solid #9A7654' } });
        region.children = [paragraph];
        renderer.render(host, wrapRoot([region]));
        const p = host.querySelector<HTMLElement>('[data-block-id="deco"]')!;
        const r = host.querySelector<HTMLElement>('[data-block-id="border-region"]')!;
        expect(p.getAttribute('data-bc-deco-position')).toBe('after');
        expect(p.querySelector('.bc-paragraph-text')!.textContent).toBe('可编辑正文');
        expect(r.style.getPropertyValue('--bc-region-border-top')).toBe('2px solid #9A7654');
        const cleared = createRenderUnitFixture('border-region', {});
        cleared.children = [createParagraphFixture('deco', '可编辑正文')];
        renderer.update(wrapRoot([cleared]));
        expect(host.querySelector('[data-block-id="deco"]')!.hasAttribute('data-bc-deco-position')).toBe(false);
        expect(host.querySelector('[data-block-id="border-region"]')!.hasAttribute('data-bc-region-borders')).toBe(false);
        renderer.destroy();
    });
    it('preserves render-unit responsive sizing and clears it when returning to natural layout', () => {
        const host = document.createElement('div');
        const renderer = createSnapshotRenderer();
        renderer.render(host, wrapRoot([createRenderUnitFixture('region-sized', { wr: 50, ar: 2 })]));
        const block = host.querySelector<HTMLElement>('[data-block-id="region-sized"]')!;
        expect(block.style.width).toBe('50%');
        expect(block.style.aspectRatio).toMatch(/^2(?:\s*\/\s*1)?$/);
        expect(block.classList.contains('render-unit-sized')).toBe(true);
        renderer.update(wrapRoot([createRenderUnitFixture('region-sized', { wr: 50 })]));
        expect(block.style.width).toBe('50%');
        expect(block.style.height).toBe('');
        expect(block.style.aspectRatio).toBe('');
        expect(block.classList.contains('render-unit-sized')).toBe(false);
        expect(block.querySelector<HTMLElement>('.render-unit-content')!.style.position).toBe('');
        renderer.update(wrapRoot([createRenderUnitFixture('region-sized', { width: 320 })]));
        expect(block.style.width).toBe('320px');
        expect(block.style.height).toBe('');
        renderer.update(wrapRoot([createRenderUnitFixture('region-sized', {})]));
        expect(block.style.width).toBe('');
        expect(block.style.aspectRatio).toBe('');
        expect(block.classList.contains('render-unit-sized')).toBe(false);
        renderer.destroy();
    });
    it("renders a root snapshot into a host container", () => {
        const host = document.createElement("div");
        const renderer = createSnapshotRenderer();
        const snapshot = createAllBlocksFixture().minimalParagraphDoc;

        renderer.render(host, snapshot);

        expect(host.querySelector('[data-block-id="paragraph-1"]')).not.toBeNull();
        expect(host.textContent).toContain("hello snapshot viewer");
    });

    it("patches a paragraph in place when only text changes and id stays stable", () => {
        const host = document.createElement("div");
        const renderer = createSnapshotRenderer();
        const first = wrapRoot([createParagraphFixture("paragraph-1", "before")]);
        const second = wrapRoot([createParagraphFixture("paragraph-1", "after")]);

        renderer.render(host, first);
        const oldNode = host.querySelector('[data-block-id="paragraph-1"]');
        renderer.update(second);
        const newNode = host.querySelector('[data-block-id="paragraph-1"]');

        expect(newNode).toBe(oldNode);
        expect(host.textContent).toContain("after");
    });

    it("uses the bundled inline converter through the Snapshot Viewer", () => {
        const host = document.createElement("div");
        const renderer = createSnapshotRenderer();
        const first = createParagraphWithInlineFixture("inline-paragraph", [{
                insert: { date: "2026-08-14T15:54" },
                attributes: { format: "YYYY-MM-DD" },
            }]);
        const second = createParagraphWithInlineFixture("inline-paragraph", [{
                insert: { date: "2026-08-15T15:54" },
                attributes: { format: "YYYY-MM-DD" },
            }]);

        renderer.render(host, wrapRoot([first]));
        expect(host.querySelector(".bc-inline-date .bc-inline-date__value")?.textContent)
            .toBe("2026-08-14");
        expect(host.querySelector(".bc-snapshot-inline-embed")).toBeNull();

        renderer.update(wrapRoot([second]));
        expect(host.querySelector(".bc-inline-date .bc-inline-date__value")?.textContent)
            .toBe("2026-08-15");
        expect(host.querySelector(".bc-snapshot-inline-embed")).toBeNull();
        renderer.destroy();
    });

    it("projects, updates, and clears common block appearance props", () => {
        const host = document.createElement("div");
        const renderer = createSnapshotRenderer();
        const first = createParagraphFixture("paragraph-1", "styled");
        first.props = {
            ...first.props,
            backColor: "#FBF3DB",
            borderColor: "#E9E9E7",
        };

        renderer.render(host, wrapRoot([first]));
        const block = host.querySelector<HTMLElement>('[data-block-id="paragraph-1"]')!;
        expect(block.hasAttribute("data-bc-block-background")).toBe(true);
        expect(block.hasAttribute("data-bc-block-border")).toBe(true);
        expect(block.style.getPropertyValue("--bc-block-background-color"))
            .toBe("#FBF3DB");
        expect(block.style.getPropertyValue("--bc-block-border-color"))
            .toBe("#E9E9E7");

        const cleared = createParagraphFixture("paragraph-1", "styled");
        cleared.props = { ...cleared.props, backColor: null, borderColor: "transparent" };
        renderer.update(wrapRoot([cleared]));

        expect(host.querySelector('[data-block-id="paragraph-1"]')).toBe(block);
        expect(block.hasAttribute("data-bc-block-background")).toBe(false);
        expect(block.hasAttribute("data-bc-block-border")).toBe(false);
        expect(block.style.getPropertyValue("--bc-block-background-color")).toBe("");
        expect(block.style.getPropertyValue("--bc-block-border-color")).toBe("");
    });

    it("ignores persisted appearance colors on non-editable snapshot blocks", () => {
        const host = document.createElement("div");
        const renderer = createSnapshotRenderer();
        const divider: IBlockSnapshot = {
            id: "divider-1",
            flavour: "divider",
            nodeType: BlockNodeType.void,
            meta: {},
            props: { backColor: "#FBF3DB", borderColor: "#E9E9E7" },
            children: [],
        };

        renderer.render(host, wrapRoot([divider]));
        const block = host.querySelector<HTMLElement>('[data-block-id="divider-1"]')!;
        expect(block.hasAttribute("data-bc-block-background")).toBe(false);
        expect(block.hasAttribute("data-bc-block-border")).toBe(false);
        expect(block.style.getPropertyValue("--bc-block-background-color")).toBe("");
        expect(block.style.getPropertyValue("--bc-block-border-color")).toBe("");
    });

    it("projects and updates render-unit appearance without using the editable-block contract", () => {
        const host = document.createElement("div");
        const renderer = createSnapshotRenderer();
        const region = createRenderUnitFixture("region-1", {
            backColor: "#FBF3DB",
            backOpacity: 0.6,
            borderColor: "#DFAB01",
        });

        renderer.render(host, wrapRoot([region]));
        const block = host.querySelector<HTMLElement>('[data-block-id="region-1"]')!;
        expect(block.getAttribute("data-bc-render-unit")).toBe("true");
        expect(block.style.getPropertyValue("--bc-render-unit-background-color"))
            .toBe("#FBF3DB");
        expect(block.style.getPropertyValue("--bc-render-unit-background-opacity"))
            .toBe("60%");
        expect(block.style.getPropertyValue("--bc-render-unit-border-color"))
            .toBe("#DFAB01");

        renderer.update(wrapRoot([
            createRenderUnitFixture("region-1", {
                backColor: "#DDEDEA",
                borderColor: "transparent",
            }),
        ]));

        expect(host.querySelector('[data-block-id="region-1"]')).toBe(block);
        expect(block.style.getPropertyValue("--bc-render-unit-background-color"))
            .toBe("#DDEDEA");
        expect(block.style.getPropertyValue("--bc-render-unit-background-opacity"))
            .toBe("");
        expect(block.style.getPropertyValue("--bc-render-unit-border-color"))
            .toBe("");
    });

    it("projects and clears render-unit padding and background images in place", () => {
        const host = document.createElement("div");
        const renderer = createSnapshotRenderer({
            baseUrl: "https://docs.example.com/manual/",
        });
        const region = createRenderUnitFixture("region-surface", {
            p: [8, 12, 16, 20],
            bgi: "url(\"images/paper.png\") 25% 75% / 100% 100% no-repeat",

            bgo: 0.45,
        });

        renderer.render(host, wrapRoot([region]));
        const block = host.querySelector<HTMLElement>('[data-block-id="region-surface"]')!;
        const paragraph = host.querySelector<HTMLElement>('[data-block-id="region-surface-paragraph"]')!;
        const image = block.querySelector<HTMLImageElement>(".render-unit-background-image")!;

        expect(block.style.getPropertyValue("--bc-render-unit-padding-top"))
            .toBe("8px");
        expect(block.style.getPropertyValue("--bc-render-unit-padding-right"))
            .toBe("12px");
        expect(block.style.getPropertyValue("--bc-render-unit-padding-bottom"))
            .toBe("16px");
        expect(block.style.getPropertyValue("--bc-render-unit-padding-left"))
            .toBe("20px");
        expect(image.src).toBe("https://docs.example.com/manual/images/paper.png");
        expect(image.style.objectFit).toBe("fill");
        expect(image.style.objectPosition).toBe("25% 75%");
        expect(image.style.opacity).toBe("0.45");

        renderer.update(wrapRoot([
            createRenderUnitFixture("region-surface", {}),
        ]));

        expect(host.querySelector('[data-block-id="region-surface"]')).toBe(block);
        expect(host.querySelector('[data-block-id="region-surface-paragraph"]'))
            .toBe(paragraph);
        expect(block.querySelector(".render-unit-background-image")).toBeNull();
        expect(block.style.getPropertyValue("--bc-render-unit-padding-top"))
            .toBe("0px");
        expect(block.style.getPropertyValue("--bc-render-unit-padding-left"))
            .toBe("0px");
    });

    it("projects and clears render-unit text defaults on snapshot updates", () => {
        const host = document.createElement("div");
        const renderer = createSnapshotRenderer();
        renderer.render(host, wrapRoot([createRenderUnitFixture("region-text", {
                textFamily: "serif", textFont: "20px 600 normal", textFill: "#224466",
            })]));
        const block = host.querySelector<HTMLElement>('[data-block-id="region-text"]')!;
        expect(block.style.getPropertyValue("--bc-render-unit-text-font-size")).toBe("20px");
        expect(block.style.getPropertyValue("--bc-render-unit-text-color")).toBe("rgba(34, 68, 102, 1)");
        renderer.update(wrapRoot([createRenderUnitFixture("region-text", {})]));
        expect(host.querySelector('[data-block-id="region-text"]')).toBe(block);
        expect(block.style.getPropertyValue("--bc-render-unit-text-font-size")).toBe("");
        expect(block.style.getPropertyValue("--bc-render-unit-text-color")).toBe("");
    });

    it("does not fetch render-unit background images when resources are off", () => {
        const host = document.createElement("div");
        const renderer = createSnapshotRenderer({ resourcePolicy: "off" });

        renderer.render(host, wrapRoot([
            createRenderUnitFixture("region-off", {
                bgi: "url(\"https://cdn.example.com/paper.png\") 50% 50% / cover no-repeat",
            }),
        ]));

        expect(host.querySelector(".render-unit-background-image")).toBeNull();
    });

    it("patches fixed text-box geometry and surface without remounting children", () => {
        const host = document.createElement("div");
        const renderer = createSnapshotRenderer({
            baseUrl: "https://docs.example.com/manual/",
        });
        const textBox = createTextBoxFixture("text-box-1", {
            width: 320,
            height: 160,
            rotation: 15,
            shape: "rounded-speech-bubble",
            ...storeObjectFormatSection('shapeFill', {
                type: "picture",
                src: "images/paper.png", fit: "stretch", positionX: 25,
                positionY: 75, opacity: .45,
            }),
            ...storeObjectLine({
                ...DEFAULT_OBJECT_LINE, color: "#dfab01", width: 2, dash: "dash",
            }),
            ...storeObjectEffects(DEFAULT_OBJECT_EFFECTS),
            ...storeObjectTextFrame({
                ...DEFAULT_OBJECT_TEXT_FRAME, margins: [8, 12, 16, 20],
            }),
            ...storeObjectTextStyle({
                ...DEFAULT_OBJECT_TEXT_STYLE,
                fill: { ...DEFAULT_OBJECT_PAINT, color: "#2563EB" },
                outline: { type: "line", color: "#FFFFFF", width: 1 },
                effects: { ...DEFAULT_OBJECT_EFFECTS, shadow: {
                        ...DEFAULT_OBJECT_EFFECTS.shadow, enabled: true,
                    } },
            }),
            position: "40 60",
            placementLayer: "under",
        });

        renderer.render(host, wrapRoot([wrapPlacement([textBox])]));
        const block = host.querySelector<HTMLElement>('[data-block-id="text-box-1"]')!;
        let surface = block.querySelector<HTMLElement>(".text-box-block__surface")!;
        const paragraph = block.querySelector<HTMLElement>('[data-block-id="text-box-1-paragraph"]')!;
        const image = block.querySelector<HTMLImageElement>(".text-box-block__background-image")!;

        expect(block.getAttribute("data-bc-text-box")).toBe("true");
        expect(surface.style.width).toBe("320px");
        expect(surface.style.height).toBe("160px");
        expect(surface.style.transform).toBe("rotate(15deg)");
        expect(block.querySelectorAll("[data-bc-print-visual-surface]").length)
            .toBe(1);
        expect(surface.querySelector(".text-box-block__geometry--fill path"))
            .not.toBeNull();
        expect(surface.querySelector("clipPath path")).not.toBeNull();
        expect(surface.querySelector(".text-box-block__geometry--outline path"))
            .not.toBeNull();
        expect(surface.querySelector(".text-box-block__content")
            ?.classList.contains("text-box-block__content--word-art")).toBe(true);
        expect(block.style.getPropertyValue("--bc-text-box-word-art-color"))
            .toBe("rgba(37, 99, 235, 1)");
        expect(block.style.left).toBe("40px");
        expect(block.style.top).toBe("60px");
        expect(block.dataset["bcPlacementLayer"]).toBe("under");
        expect(block.style.zIndex).toBe("-1");
        expect(block.style.getPropertyValue("--bc-text-box-padding-left"))
            .toBe("20px");
        expect(image.src).toBe("https://docs.example.com/manual/images/paper.png");
        expect(image.style.objectFit).toBe("fill");
        expect(image.style.objectPosition).toBe("25% 75%");
        expect(image.style.opacity).toBe("0.45");

        renderer.update(wrapRoot([wrapPlacement([
                createTextBoxFixture("text-box-1", {
                    width: 240,
                    height: 120,
                    rotation: 0,
                    ...storeObjectTextFrame({
                        ...DEFAULT_OBJECT_TEXT_FRAME, margins: [0, 0, 0, 0],
                    }),
                    position: "40 60",
                }),
            ])]));

        expect(host.querySelector('[data-block-id="text-box-1"]')).toBe(block);
        expect(host.querySelector('[data-block-id="text-box-1-paragraph"]'))
            .toBe(paragraph);
        expect(block.querySelector(".text-box-block__background-image")).toBeNull();
        surface = block.querySelector<HTMLElement>(".text-box-block__surface")!;
        expect(surface.style.width).toBe("240px");
        expect(surface.style.height).toBe("120px");
        expect(surface.style.transform).toBe("");
        expect(block.style.getPropertyValue("--bc-text-box-padding-left"))
            .toBe("0px");
        expect(block.dataset["bcPlacementLayer"]).toBe("over");
        expect(block.style.zIndex).toBe("15");
    });

    it("does not fetch text-box background images when resources are off", () => {
        const host = document.createElement("div");
        const renderer = createSnapshotRenderer({ resourcePolicy: "off" });

        renderer.render(host, wrapRoot([
            createTextBoxFixture("text-box-off", {
                width: 240,
                height: 120,
                bgi: "url(\"https://cdn.example.com/paper.png\") 50% 50% / cover no-repeat",
            }),
        ]));

        expect(host.querySelector(".text-box-block__background-image")).toBeNull();
    });

    it("projects ordinary text-box typography and solid text color", () => {
        const host = document.createElement("div");
        const renderer = createSnapshotRenderer();
        const textBox = createTextBoxFixture("text-box-typography", {
            ...storeObjectTextFrame({
                ...DEFAULT_OBJECT_TEXT_FRAME,
                horizontalAlign: "right",
                verticalAlign: "bottom",
            }),
            ...storeObjectTextStyle({
                ...DEFAULT_OBJECT_TEXT_STYLE,
                fontFamily: "Georgia, serif",
                fontSize: 29,
                fontWeight: 800,
                fontStyle: "italic",
                letterSpacingEm: 0.08,
                lineHeight: 1.4,
                fill: { ...DEFAULT_OBJECT_PAINT, color: "#19324A", opacity: 0.8 },
            }),
        });

        renderer.render(host, wrapRoot([textBox]));

        const content = host.querySelector<HTMLElement>(".text-box-block__content")!;
        expect(content.classList).not.toContain("text-box-block__content--word-art");
        expect(content.style.fontFamily).toBe("Georgia, serif");
        expect(content.style.fontSize).toBe("29px");
        expect(content.style.fontWeight).toBe("800");
        expect(content.style.fontStyle).toBe("italic");
        expect(content.style.letterSpacing).toBe("0.08em");
        expect(content.style.lineHeight).toBe("1.4");
        expect(content.style.textAlign).toBe("right");
        expect(content.style.justifyContent).toBe("safe flex-end");
        expect(content.style.color).toBe("rgba(25, 50, 74, 0.8)");
    });

    it("resolves text-box font ids on render and update without rewriting stored fonts", () => {
        const host = document.createElement("div");
        const renderer = createSnapshotRenderer();
        const families = [
            ["cjk-hei", '"PingFang SC", "Microsoft YaHei", SimHei, sans-serif'],
            ["cjk-kai", "Kaiti SC, KaiTi, STKaiti, serif"],
            ["arial", 'Arial, Helvetica, "PingFang SC", "Microsoft YaHei", sans-serif'],
            ["Georgia, serif", "Georgia, serif"],
        ];
        let content: HTMLElement | null = null;
        try {
            for (const [family, stack] of families) {
                const snapshot = wrapRoot([createTextBoxFixture("text-box-font", { textFamily: family })]);
                const before = JSON.stringify(snapshot);
                if (content)
                    renderer.update(snapshot);
                else
                    renderer.render(host, snapshot);
                const next = host.querySelector<HTMLElement>(".text-box-block__content")!;
                if (content)
                    expect(next).toBe(content);
                content = next;
                const reference = document.createElement("span");
                reference.style.fontFamily = stack!;
                expect(content.style.fontFamily).toBe(reference.style.fontFamily);
                expect(JSON.stringify(snapshot)).toBe(before);
            }
        }
        finally {
            renderer.destroy();
        }
    });

    it("projects compact document and editable-block typography", () => {
        const host = document.createElement("div");
        const renderer = createSnapshotRenderer();
        const paragraph = createParagraphFixture("paragraph-typography", "styled");
        paragraph.props = { ...paragraph.props, lh: 1.8 };
        const snapshot = wrapRoot([paragraph]);
        snapshot.props = { ff: "kai", fs: 18, lh: 1.6 };

        renderer.render(host, snapshot);

        const root = host.querySelector<HTMLElement>('[data-blockcraft-root="true"]')!;
        expect(root.dataset["bcFf"]).toBe("kai");
        expect(root.dataset["bcFs"]).toBe("18");
        expect(root.dataset["bcLh"]).toBe("1.6");
        expect(root.style.fontFamily).toContain("Kaiti SC");
        expect(root.style.getPropertyValue("--bc-fs")).toBe("18px");
        expect(root.style.getPropertyValue("--bc-lh")).toBe("1.6");

        const block = host.querySelector<HTMLElement>('[data-block-id="paragraph-typography"]')!;
        expect(block.hasAttribute("data-bc-block-lh")).toBe(true);
        expect(block.style.getPropertyValue("--bc-block-lh")).toBe("1.8");
    });

    it("projects the document text color pair on the root, matching RootBlockComponent", () => {
        const host = document.createElement("div");
        const renderer = createSnapshotRenderer();
        const snapshot = wrapRoot([createParagraphFixture("paragraph-1", "colored")]);
        snapshot.props = { color: "#E9E4D8" };

        renderer.render(host, snapshot);

        const root = host.querySelector<HTMLElement>('[data-blockcraft-root="true"]')!;
        expect(root.style.color).toBe("rgb(233, 228, 216)");
        expect(root.style.getPropertyValue("--bc-color")).toBe("#E9E4D8");
    });

    describe("divider parity with DividerBlockComponent", () => {
        it("ignores obsolete divider label fields and renders a pure line", () => {
            const host = document.createElement("div");
            const renderer = createSnapshotRenderer();
            const divider: IBlockSnapshot = {
                id: "divider-text",
                flavour: "divider",
                nodeType: BlockNodeType.void,
                meta: {},
                props: { text: "记录下来", align: "left", length: "full", thickness: "thin", color: "#DFAB01" },
                children: [],
            };

            renderer.render(host, wrapRoot([divider]));

            const content = host.querySelector<HTMLElement>('[data-block-id="divider-text"] > .bc-block-content')!;
            expect(content).not.toBeNull();
            const line = content.querySelector<HTMLElement>(".divide-line")!;
            expect(line).not.toBeNull();
            expect(line.dataset["length"]).toBe("full");
            expect(line.dataset["thickness"]).toBe("thin");
            expect(content.querySelector('.divide-label')).toBeNull();
            expect(content.textContent).toBe('');
        });

        it("maps the deprecated size prop through the shared resolver", () => {
            const host = document.createElement("div");
            const renderer = createSnapshotRenderer();
            const divider: IBlockSnapshot = {
                id: "divider-legacy",
                flavour: "divider",
                nodeType: BlockNodeType.void,
                meta: {},
                props: { size: "thin", style: "dashed" },
                children: [],
            };

            renderer.render(host, wrapRoot([divider]));

            const line = host.querySelector<HTMLElement>(".divide-line")!;
            expect(line.classList.contains("dashed")).toBe(true);
            expect(line.dataset["length"]).toBe("short");
            expect(line.dataset["thickness"]).toBe("thin");
        });
    });

    describe("always-placeholder projection (meta.plh / plhMode)", () => {
        const placeholderParagraph = (text: string, hint = "请在此填写内容"): IBlockSnapshot => ({
            id: "plh-paragraph",
            flavour: "paragraph",
            nodeType: BlockNodeType.editable,
            meta: { plh: hint, plhMode: "always" },
            props: {},
            children: text ? [{ insert: text }] : [],
        });

        it("projects the editor's placeholder CSS contract on empty editable blocks", () => {
            const host = document.createElement("div");
            const renderer = createSnapshotRenderer();

            renderer.render(host, wrapRoot([placeholderParagraph("")]));

            const block = host.querySelector<HTMLElement>('[data-block-id="plh-paragraph"]')!;
            const content = block.querySelector<HTMLElement>(".edit-container")!;
            expect(content.getAttribute("data-placeholder")).toBe("请在此填写内容");
            expect(content.classList.contains("bc-placeholder-target")).toBe(true);
            expect(block.classList.contains("bc-placeholder-empty")).toBe(true);
            // The hint is an absolutely-positioned ::before — the container needs a
            // real line box (filler <br>) or the block collapses and the hint bleeds.
            expect(content.querySelector("br")).not.toBeNull();
        });

        it("projects meta.plh on an empty blockquote", () => {
            const host = document.createElement("div");
            const renderer = createSnapshotRenderer();
            const quote: IBlockSnapshot = {
                ...placeholderParagraph(""),
                id: "plh-blockquote",
                flavour: "blockquote",
            };

            renderer.render(host, wrapRoot([quote]));

            const block = host.querySelector<HTMLElement>('[data-block-id="plh-blockquote"]')!;
            const content = block.querySelector<HTMLElement>(".edit-container")!;
            expect(block.classList.contains("bc-placeholder-empty")).toBe(true);
            expect(content.getAttribute("data-placeholder")).toBe("请在此填写内容");
            expect(content.classList.contains("bc-placeholder-target")).toBe(true);
        });

        it("clears the placeholder through incremental updates once content arrives", () => {
            const host = document.createElement("div");
            const renderer = createSnapshotRenderer();

            renderer.render(host, wrapRoot([placeholderParagraph("")]));
            renderer.update(wrapRoot([placeholderParagraph("已经填写")]));

            const block = host.querySelector<HTMLElement>('[data-block-id="plh-paragraph"]')!;
            expect(block.textContent).toContain("已经填写");
            expect(block.classList.contains("bc-placeholder-empty")).toBe(false);
            expect(block.querySelector("[data-placeholder]")).toBeNull();
        });

        it("refreshes the hint through incremental updates when only meta.plh changes", () => {
            const host = document.createElement("div");
            const renderer = createSnapshotRenderer();

            renderer.render(host, wrapRoot([placeholderParagraph("", "请填写姓名")]));
            renderer.update(wrapRoot([placeholderParagraph("", "请填写工号")]));

            const content = host.querySelector<HTMLElement>(".edit-container")!;
            expect(content.getAttribute("data-placeholder")).toBe("请填写工号");
        });

        it("projects the hint on empty editable word-art blocks too", () => {
            const host = document.createElement("div");
            const renderer = createSnapshotRenderer();
            const wordArt: IBlockSnapshot = {
                id: "wa-plh",
                flavour: "word-art",
                nodeType: BlockNodeType.editable,
                meta: { plh: "请输入标题", plhMode: "always" },
                props: {},
                children: [],
            };

            renderer.render(host, wrapRoot([wordArt]));

            const block = host.querySelector<HTMLElement>('[data-block-id="wa-plh"]')!;
            expect(block.querySelector("[data-placeholder]")).not.toBeNull();
            expect(block.classList.contains("bc-placeholder-empty")).toBe(true);
        });
    });

    describe("host extensions (options.blockRenderers / options.inlineEmbeds)", () => {
        it("renders a custom flavour through options.blockRenderers and patches it in place", () => {
            const host = document.createElement("div");
            const renderer = createSnapshotRenderer({
                blockRenderers: [{
                        canRender: (snapshot) => `${snapshot.flavour}` === "weather-material",
                        render: (_ctx, snapshot) => {
                            const element = document.createElement("div");
                            element.classList.add("weather-material");
                            element.textContent = `weather:${snapshot.props["city"]}`;
                            return { element };
                        },
                    }],
            });

            renderer.render(host, wrapRoot([createVoidMaterialFixture("weather-1", { city: "北京" })]));
            const block = host.querySelector<HTMLElement>('[data-block-id="weather-1"]');
            expect(block).not.toBeNull();
            expect(block!.textContent).toBe("weather:北京");

            renderer.update(wrapRoot([createVoidMaterialFixture("weather-1", { city: "上海" })]));
            expect(host.querySelector('[data-block-id="weather-1"]')).toBe(block);
            expect(block!.textContent).toBe("weather:上海");
        });

        it("lets a custom renderer take precedence over the builtin registry", () => {
            const host = document.createElement("div");
            const renderer = createSnapshotRenderer({
                blockRenderers: [{
                        canRender: (snapshot) => snapshot.flavour === "paragraph",
                        render: () => {
                            const element = document.createElement("div");
                            element.classList.add("custom-paragraph");
                            return { element };
                        },
                    }],
            });

            renderer.render(host, wrapRoot([createParagraphFixture("paragraph-1", "hi")]));

            expect(host.querySelector(".custom-paragraph")).not.toBeNull();
            expect(host.querySelector("p.paragraph-block")).toBeNull();
        });

        it("renders custom inline embeds on first render and through incremental updates", () => {
            const host = document.createElement("div");
            const renderer = createSnapshotRenderer({
                inlineEmbeds: {
                    person: (delta) => {
                        const span = document.createElement("span");
                        span.classList.add("person-embed");
                        span.textContent = `@${delta.insert["person"]}`;
                        return span;
                    },
                },
            });

            renderer.render(host, wrapRoot([createPersonParagraphFixture("Alice")]));
            expect(host.querySelector(".person-embed")!.textContent).toBe("@Alice");

            renderer.update(wrapRoot([createPersonParagraphFixture("Bob")]));
            expect(host.querySelector(".person-embed")!.textContent).toBe("@Bob");
        });

        it("delegates updates to a custom renderer's patch and stops engine syncing", () => {
            const host = document.createElement("div");
            const patched: string[] = [];
            const renderer = createSnapshotRenderer({
                blockRenderers: [{
                        canRender: (snapshot) => `${snapshot.flavour}` === "weather-material",
                        render: (_ctx, snapshot) => {
                            const element = document.createElement("div");
                            const label = document.createElement("span");
                            label.textContent = `render:${snapshot.props["city"]}`;
                            element.append(label);
                            return { element };
                        },
                        patch: (_ctx, current, next) => {
                            patched.push(`${next.props["city"]}`);
                            current.element.querySelector("span")!.textContent = `patched:${next.props["city"]}`;
                        },
                    }],
            });

            renderer.render(host, wrapRoot([createVoidMaterialFixture("weather-1", { city: "北京" })]));
            const block = host.querySelector('[data-block-id="weather-1"]');
            renderer.update(wrapRoot([createVoidMaterialFixture("weather-1", { city: "上海" })]));

            expect(patched).toEqual(["上海"]);
            expect(host.querySelector('[data-block-id="weather-1"]')).toBe(block);
            // The renderer owns the update — the engine must not overwrite its DOM
            // with a fresh render ("render:上海") via syncElement.
            expect(block!.textContent).toBe("patched:上海");
        });

        it("falls back to the generic inline chip when a custom embed renderer returns a non-element", () => {
            const host = document.createElement("div");
            const renderer = createSnapshotRenderer({
                inlineEmbeds: {
                    person: () => null as unknown as HTMLElement,
                },
            });

            renderer.render(host, wrapRoot([createPersonParagraphFixture("Alice")]));

            const chip = host.querySelector<HTMLElement>(".bc-snapshot-inline-embed");
            expect(chip).not.toBeNull();
            // append(null) would stringify — the literal text "null" must never appear.
            expect(host.textContent).not.toContain("null");
        });

        it("does not let an unmarked wrapper adopt a nested block's marked container", () => {
            const host = document.createElement("div");
            const renderer = createSnapshotRenderer({
                blockRenderers: [{
                        canRender: (snapshot) => `${snapshot.flavour}` === "material-frame",
                        render: (ctx, snapshot) => {
                            const element = document.createElement("div");
                            const body = document.createElement("div");
                            // Deliberately NOT marked with data-bc-snapshot-children.
                            for (const child of snapshot.children as IBlockSnapshot[]) {
                                body.append(ctx.renderBlock(child));
                            }
                            element.append(body);
                            return { element };
                        },
                    }, {
                        canRender: (snapshot) => `${snapshot.flavour}` === "material-card",
                        render: (ctx, snapshot) => {
                            const element = document.createElement("div");
                            const body = document.createElement("div");
                            body.setAttribute("data-bc-snapshot-children", "");
                            for (const child of snapshot.children as IBlockSnapshot[]) {
                                body.append(ctx.renderBlock(child));
                            }
                            element.append(body);
                            return { element };
                        },
                    }],
            });
            const frame = (text: string): IBlockSnapshot => ({
                id: "frame-1",
                flavour: "material-frame" as BlockCraft.BlockFlavour,
                nodeType: BlockNodeType.block,
                meta: {},
                props: {},
                children: [{
                        id: "card-1",
                        flavour: "material-card" as BlockCraft.BlockFlavour,
                        nodeType: BlockNodeType.block,
                        meta: {},
                        props: {},
                        children: [createParagraphFixture("card-paragraph", text)],
                    } as unknown as IBlockSnapshot],
            } as unknown as IBlockSnapshot);

            renderer.render(host, wrapRoot([frame("before")]));
            renderer.update(wrapRoot([frame("after")]));

            // The card must still own exactly its one paragraph — an ownership leak
            // would splice the frame's children into the card and trim its real ones.
            const card = host.querySelector<HTMLElement>('[data-block-id="card-1"]')!;
            const container = card.querySelector<HTMLElement>("[data-bc-snapshot-children]")!;
            expect(container.querySelectorAll('[data-block-id="card-paragraph"]').length).toBe(1);
            expect(container.textContent).toContain("after");
        });

        it("falls back to the generic inline chip when a custom embed renderer throws", () => {
            const host = document.createElement("div");
            const renderer = createSnapshotRenderer({
                inlineEmbeds: {
                    person: () => {
                        throw new Error("boom");
                    },
                },
            });

            renderer.render(host, wrapRoot([createPersonParagraphFixture("Alice")]));

            const chip = host.querySelector<HTMLElement>(".bc-snapshot-inline-embed");
            expect(chip).not.toBeNull();
            expect(chip!.dataset["inlineEmbed"]).toBe("person");
        });

        it("mounts and patches children of a custom container renderer via data-bc-snapshot-children", () => {
            const host = document.createElement("div");
            const renderer = createSnapshotRenderer({
                blockRenderers: [{
                        canRender: (snapshot) => `${snapshot.flavour}` === "material-card",
                        render: (ctx, snapshot) => {
                            const element = document.createElement("div");
                            const body = document.createElement("div");
                            body.setAttribute("data-bc-snapshot-children", "");
                            for (const child of snapshot.children as IBlockSnapshot[]) {
                                body.append(ctx.renderBlock(child));
                            }
                            element.append(body);
                            return { element };
                        },
                    }],
            });
            const card = (text: string): IBlockSnapshot => ({
                id: "card-1",
                flavour: "material-card" as BlockCraft.BlockFlavour,
                nodeType: BlockNodeType.block,
                meta: {},
                props: {},
                children: [createParagraphFixture("card-paragraph", text)],
            });

            renderer.render(host, wrapRoot([card("before")]));
            const child = host.querySelector('[data-block-id="card-paragraph"]');
            expect(child).not.toBeNull();

            renderer.update(wrapRoot([card("after")]));
            expect(host.querySelector('[data-block-id="card-paragraph"]')).toBe(child);
            expect(host.textContent).toContain("after");
        });
    });

    it("syncs data-bc-placement-container on root during initial render and patchNode updates", () => {
        const host = document.createElement("div");
        const renderer = createSnapshotRenderer({ resourcePolicy: "off" });
        const paragraph = createParagraphFixture("p-flow", "body text");
        const underBox = createTextBoxFixture("tb-under", {
            width: 200,
            height: 80,
            position: "10 20",
            placementLayer: "under",
        });
        const overBox = createTextBoxFixture("tb-over", {
            width: 200,
            height: 80,
            position: "30 40",
        });
        const placementA: IBlockSnapshot = {
            ...wrapPlacement([underBox, overBox]),
            id: "placement-layout-a",
        };
        const placementB: IBlockSnapshot = {
            ...wrapPlacement([]),
            id: "placement-layout-b",
        };

        // 1. Initial render without placement-layout: attribute must be absent.
        renderer.render(host, wrapRoot([paragraph]));
        const root = host.querySelector<HTMLElement>('[data-blockcraft-root="true"]')!;
        expect(root.hasAttribute("data-bc-placement-container")).toBe(false);

        // 2. Patching in a placement-layout adds data-bc-placement-container="" and projects -1 / 15 z-index tiers.
        renderer.update(wrapRoot([paragraph, placementA]));
        expect(root.getAttribute("data-bc-placement-container")).toBe("");
        expect(host.querySelector<HTMLElement>('[data-block-id="tb-under"]')!.style.zIndex).toBe("-1");
        expect(host.querySelector<HTMLElement>('[data-block-id="tb-over"]')!.style.zIndex).toBe("15");

        // 3. Updating root's own props (shallow shell path) preserves the attribute.
        renderer.update({
            ...wrapRoot([paragraph, placementA, placementB]),
            props: { fs: 18 },
        });
        expect(root.getAttribute("data-bc-placement-container")).toBe("");

        // 4. Removing one placement-layout while another remains keeps the attribute.
        renderer.update({
            ...wrapRoot([paragraph, placementA]),
            props: { fs: 18 },
        });
        expect(root.getAttribute("data-bc-placement-container")).toBe("");

        // 5. Removing the last placement-layout removes data-bc-placement-container.
        renderer.update({
            ...wrapRoot([paragraph]),
            props: { fs: 18 },
        });
        expect(root.hasAttribute("data-bc-placement-container")).toBe(false);

        // 6. Fresh initial render directly with placement-layout sets the attribute immediately.
        renderer.render(host, wrapRoot([paragraph, placementA]));
        const freshRoot = host.querySelector<HTMLElement>('[data-blockcraft-root="true"]')!;
        expect(freshRoot.getAttribute("data-bc-placement-container")).toBe("");
        renderer.destroy();
    });
});

function createParagraphFixture(id: string, text: string): IBlockSnapshot {
    return {
        id,
        flavour: "paragraph",
        nodeType: BlockNodeType.editable,
        meta: {},
        props: {
            depth: 0,
        },
        children: [{ insert: text }],
    };
}

function createParagraphWithInlineFixture(id: string, children: InlineModel): IBlockSnapshot {
    return {
        id,
        flavour: "paragraph",
        nodeType: BlockNodeType.editable,
        meta: {},
        props: {
            depth: 0,
        },
        children,
    };
}

function createRenderUnitFixture(id: string, props: IBlockSnapshot["props"]): IBlockSnapshot {
    return {
        id,
        flavour: "render-unit",
        nodeType: BlockNodeType.block,
        meta: {},
        props,
        children: [createParagraphFixture(`${id}-paragraph`, "region content")],
    };
}

function createTextBoxFixture(id: string, props: IBlockSnapshot["props"]): IBlockSnapshot {
    return {
        id,
        flavour: "text-box",
        nodeType: BlockNodeType.block,
        meta: {},
        props,
        children: [createParagraphFixture(`${id}-paragraph`, "text box content")],
    };
}

function createVoidMaterialFixture(id: string, props: IBlockSnapshot["props"]): IBlockSnapshot {
    return {
        id,
        // Host flavours live in the consumer's IBlockComponents augmentation.
        flavour: "weather-material" as BlockCraft.BlockFlavour,
        nodeType: BlockNodeType.void,
        meta: {},
        props,
        children: [],
    };
}

function createPersonParagraphFixture(person: string): IBlockSnapshot {
    return {
        id: "person-paragraph",
        flavour: "paragraph",
        nodeType: BlockNodeType.editable,
        meta: {},
        props: {},
        children: [
            { insert: "hi " },
            { insert: { person } },
        ],
    };
}

function wrapRoot(children: IBlockSnapshot[]): IBlockSnapshot {
    return {
        id: "root-test",
        flavour: "root",
        nodeType: BlockNodeType.root,
        meta: {},
        props: {},
        children,
    };
}

function wrapPlacement(children: IBlockSnapshot[]): IBlockSnapshot {
    return {
        id: "placement-layout-test",
        flavour: "placement-layout",
        nodeType: BlockNodeType.block,
        meta: {},
        props: {},
        children,
    };
}
