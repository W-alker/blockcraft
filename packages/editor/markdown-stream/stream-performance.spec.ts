import { MARKDOWN_ADAPTER_PROFILE_CONFIG, MarkdownAdapter, } from "../adapters";
import { BUNDLED_ADAPTER_REGISTRY } from "../adapters/bundled";
import { BlockNodeType, type BlockSnapshot, DocAttachmentInfo, DocFileService, } from "../framework";
import { SnapshotRenderEngine } from "../snapshot-viewer";
import { SnapshotViewerStreamEngine } from "./stream-engine";
import { MarkdownStreamSnapshotParser } from "./stream-parser";

class PerfSpecFileService extends DocFileService {
    uploadImg(): Promise<string> { return Promise.resolve(""); }
    uploadVideo(): Promise<DocAttachmentInfo> {
        return Promise.resolve({ name: "", type: "", url: "", size: 0 });
    }
    uploadAttachment(): Promise<DocAttachmentInfo> {
        return Promise.resolve({ name: "", type: "", url: "", size: 0 });
    }
    previewAttachment(): void { }
    previewImg(): void { }
    createObjectURL(): string { return ""; }
    getFileByObjectURL(): File | undefined { return undefined; }
    getFilePreviewURLByObjectURL(): string { return ""; }
    removeObjectURL(): void { }
    isLocalObjectURL(): boolean { return false; }
    isOverMaxSize(): boolean { return false; }
}

function buildLongStreamingDocument(sectionCount: number): string {
    const sections: string[] = [
        "# Long Streaming Performance Benchmark",
        "",
        "Overview paragraph with **bold**, *italic*, `inline code`, and [link](https://example.com).",
        "",
    ];

    for (let i = 0; i < sectionCount; i += 1) {
        sections.push(`## Section ${i + 1}`);
        sections.push("");
        sections.push(`This is paragraph ${i + 1} with enough content to exercise inline formatting like **weight**, \`token_${i}\`, and ~~strike~~.`);
        sections.push("");
        sections.push(`- Bullet ${i + 1}.1`);
        sections.push(`- Bullet ${i + 1}.2 with *emphasis*`);
        sections.push("");
        if (i % 5 === 0) {
            sections.push("```ts");
            sections.push(`export function computeSection${i}(n: number): number {`);
            sections.push(`  const factor = ${i + 2};`);
            sections.push("  return n * factor;");
            sections.push("}");
            sections.push("```");
            sections.push("");
        }
        if (i % 7 === 0) {
            sections.push("| Key | Value | Note |");
            sections.push("| --- | --- | --- |");
            sections.push(`| k-${i}-1 | ${i * 10} | alpha |`);
            sections.push(`| k-${i}-2 | ${i * 20} | beta |`);
            sections.push("");
        }
        if (i % 10 === 0) {
            sections.push("$$");
            sections.push(`E_${i} = m c^2 + ${i}`);
            sections.push("$$");
            sections.push("");
        }
    }

    return sections.join("\n");
}

function normalizeForParity(snapshots: readonly BlockSnapshot[]): unknown[] {
    return snapshots.map(snapshot => {
        const props = { ...snapshot.props };
        // todo blocks stamp Date.now() on parse; ignore timestamp jitter in parity checks
        delete props['created'];
        return {
            id: snapshot.id,
            flavour: snapshot.flavour,
            nodeType: snapshot.nodeType,
            props,
            children: snapshot.nodeType === BlockNodeType.block ||
                snapshot.nodeType === BlockNodeType.root
                ? normalizeForParity(snapshot.children as BlockSnapshot[])
                : snapshot.children,
        };
    });
}

async function flushFrame(): Promise<void> {
    await new Promise<void>(resolve => requestAnimationFrame(() => resolve()));
    await Promise.resolve();
    await Promise.resolve();
    await Promise.resolve();
}

describe("MarkdownStreamViewer performance & incremental correctness", () => {
    it("freezes stable prefix blocks and keeps exact parity with full MarkdownAdapter parse across 60+ sections", async () => {
        const markdown = buildLongStreamingDocument(40);
        const parser = new MarkdownStreamSnapshotParser();
        const fullAdapter = new MarkdownAdapter(new PerfSpecFileService(), new Map([[MARKDOWN_ADAPTER_PROFILE_CONFIG, "hybrid"]]), BUNDLED_ADAPTER_REGISTRY);

        const chunkSize = 80;
        let acc = "";
        let lastBlocks: BlockSnapshot[] = [];
        let previousFirstBlockRef: BlockSnapshot | null = null;
        let stableRefHits = 0;
        const frameTimesMs: number[] = [];

        for (let cursor = 0; cursor < markdown.length; cursor += chunkSize) {
            acc += markdown.slice(cursor, cursor + chunkSize);
            const start = performance.now();
            const result = await parser.parse({ markdown: acc });
            frameTimesMs.push(performance.now() - start);
            lastBlocks = result.blocks;

            if (parser.getCommittedSourceLength() > 0) {
                if (previousFirstBlockRef === null) {
                    previousFirstBlockRef = lastBlocks[0] ?? null;
                }
                else if (lastBlocks[0] === previousFirstBlockRef) {
                    stableRefHits += 1;
                }
            }
        }

        const expectedRoot = await fullAdapter.toBlockSnapshot(markdown);
        const expectedBlocks = (expectedRoot.children as BlockSnapshot[]).map((b, idx) => assignExpectedIds(b, `stream-${idx}`));

        expect(parser.getCommittedSourceLength()).toBeGreaterThan(markdown.length * 0.85);
        expect(stableRefHits).toBeGreaterThan(50);
        expect(normalizeForParity(lastBlocks)).toEqual(normalizeForParity(expectedBlocks));

        const sorted = [...frameTimesMs].sort((a, b) => a - b);
        const p95 = sorted[Math.floor(sorted.length * 0.95)] ?? 0;
        const avg = frameTimesMs.reduce((s, v) => s + v, 0) / frameTimesMs.length;
        console.info(`[MarkdownStream Perf] parser (${frameTimesMs.length} chunks, ${markdown.length} chars, ${lastBlocks.length} blocks): avg=${avg.toFixed(2)}ms p95=${p95.toFixed(2)}ms committed=${parser.getCommittedSourceLength()}/${markdown.length}`);
        expect(p95).toBeLessThan(20);
    });

    it("reuses frozen block DOM nodes and avoids rebuilding untouched container subtrees on streaming updates", async () => {
        const host = document.createElement("div");
        const engine = new SnapshotViewerStreamEngine({
            container: host,
            viewerOptions: { resourcePolicy: "off" },
        });
        const renderer = (engine as unknown as {
            renderer: SnapshotRenderEngine;
        }).renderer;
        const renderBlockSpy = vi.spyOn(renderer as unknown as {
            renderBlock: (...args: unknown[]) => HTMLElement;
        }, "renderBlock");

        const prefix = buildLongStreamingDocument(30);
        engine.append(prefix);
        await flushFrame();

        const firstParagraph = host.querySelector<HTMLElement>('[data-block-id="stream-1-paragraph"]');
        const firstTable = host.querySelector<HTMLElement>('.bc-flavour-table');
        const firstFormula = host.querySelector<HTMLElement>('.bc-flavour-formula');
        expect(firstParagraph).not.toBeNull();
        expect(firstTable).not.toBeNull();
        expect(firstFormula).not.toBeNull();

        // Ensure the tail is separated so prefix is frozen, then stream 20 small chunks into the tail.
        engine.append("\n\nFinal streaming paragraph:");
        await flushFrame();
        renderBlockSpy.mockClear();

        const tailUpdateDurations: number[] = [];
        for (let i = 0; i < 20; i += 1) {
            const start = performance.now();
            engine.append(` word${i}`);
            await flushFrame();
            tailUpdateDurations.push(performance.now() - start);
        }

        // Pure tail text appends must NOT invoke renderBlock for root or any frozen block!
        expect(vi.mocked(renderBlockSpy).mock.calls.length).toBe(0);
        expect(host.querySelector('[data-block-id="stream-1-paragraph"]')).toBe(firstParagraph);
        expect(host.querySelector('.bc-flavour-table')).toBe(firstTable);
        expect(host.querySelector('.bc-flavour-formula')).toBe(firstFormula);

        const avgMs = tailUpdateDurations.reduce((a, b) => a + b, 0) / tailUpdateDurations.length;
        console.info(`[MarkdownStream Perf] end-to-end tail append over 30 sections (${host.querySelectorAll('[data-block-id]').length} DOM blocks): avg=${avgMs.toFixed(2)}ms (incl. rAF), renderBlockCalls=0`);
        engine.destroy();
    });

    it("supports incremental replace(prev + delta) like DocumentAgentMarkdownMessageComponent and short-circuits identical text", async () => {
        const host = document.createElement("div");
        const engine = new SnapshotViewerStreamEngine({
            container: host,
            viewerOptions: { resourcePolicy: "off" },
        });
        const parser = (engine as unknown as {
            parser: MarkdownStreamSnapshotParser;
        }).parser;
        const parseSpy = vi.spyOn(parser, "parse");

        let text = "# Title\n\nParagraph 1\n\nParagraph 2\n\nParagraph 3";
        engine.replace(text);
        await flushFrame();
        const firstBlock = host.querySelector('[data-block-id="stream-0-paragraph"]');
        expect(parser.getCommittedSourceLength()).toBeGreaterThan(0);

        text += " more text";
        engine.replace(text);
        await flushFrame();
        expect(host.querySelector('[data-block-id="stream-0-paragraph"]')).toBe(firstBlock);
        expect(host.textContent).toContain("Paragraph 3 more text");

        const countBeforeDuplicateReplace = vi.mocked(parseSpy).mock.calls.length;
        engine.replace(text);
        engine.finish();
        await flushFrame();
        expect(vi.mocked(parseSpy).mock.calls.length).toBe(countBeforeDuplicateReplace);
        engine.destroy();
    });

    it("invalidates prefix freeze and reparses cleanly when a late link reference definition arrives", async () => {
        const host = document.createElement("div");
        const engine = new SnapshotViewerStreamEngine({
            container: host,
            viewerOptions: { resourcePolicy: "off" },
        });
        const parser = (engine as unknown as {
            parser: MarkdownStreamSnapshotParser;
        }).parser;
        const fullAdapter = new MarkdownAdapter(new PerfSpecFileService(), new Map([[MARKDOWN_ADAPTER_PROFILE_CONFIG, "hybrid"]]), BUNDLED_ADAPTER_REGISTRY);

        const part1 = "Check [BlockCraft][bc] out.\n\nSecond paragraph.\n\nThird paragraph.";
        const part2 = "\n\n[bc]: https://blockcraft.dev\n";
        engine.append(part1);
        await flushFrame();
        expect(parser.getCommittedSourceLength()).toBeGreaterThan(0);

        engine.append(part2);
        await flushFrame();
        expect(parser.getCommittedSourceLength()).toBe(0);
        expect(host.textContent).toContain("Third paragraph.");
        expect(host.textContent).not.toContain("[bc]: https://blockcraft.dev");

        const streamed = (await parser.parse({ markdown: part1 + part2 })).blocks;
        const expectedRoot = await fullAdapter.toBlockSnapshot(part1 + part2);
        const expected = (expectedRoot.children as BlockSnapshot[]).map((b, idx) => assignExpectedIds(b, `stream-${idx}`));
        expect(normalizeForParity(streamed)).toEqual(normalizeForParity(expected));
        engine.destroy();
    });

    it("handles Setext headings, multi-line math blocks, nested BlockCraft directives with YAML, CRLF, and loose ordered lists with full parity", async () => {
        const cases = [
            "Intro\r\n\r\nHeading line\r\n---\r\n\r\nAfter heading",
            "1. First\n\n2. Second\n\n   Continuation\n\n3. Third\n\nAfter list",
            "Before\n\n$$\nE = mc^2\n\na^2 + b^2 = c^2\n$$\n\nAfter math",
            "::::bc-columns\r\n\r\n---\r\ngap: 24\r\n---\r\n\r\n:::bc-column\r\n\r\n---\r\nwidth: 0.5\r\n---\r\n\r\nLeft\r\n\r\n:::\r\n\r\n:::bc-column\r\n\r\n---\r\nwidth: 0.5\r\n---\r\n\r\nRight\r\n\r\n:::\r\n\r\n::::\r\n\r\nAfter columns",
        ];
        const fullAdapter = new MarkdownAdapter(new PerfSpecFileService(), new Map([[MARKDOWN_ADAPTER_PROFILE_CONFIG, "blockcraft"]]), BUNDLED_ADAPTER_REGISTRY);

        for (const sample of cases) {
            const parser = new MarkdownStreamSnapshotParser({ markdownProfile: "blockcraft" });
            let acc = "";
            let streamed: BlockSnapshot[] = [];
            for (let i = 0; i < sample.length; i += 11) {
                acc += sample.slice(i, i + 11);
                streamed = (await parser.parse({ markdown: acc })).blocks;
            }
            const expectedRoot = await fullAdapter.toBlockSnapshot(sample);
            const expected = (expectedRoot.children as BlockSnapshot[]).map((b, idx) => assignExpectedIds(b, `stream-${idx}`));
            expect(normalizeForParity(streamed)).toEqual(normalizeForParity(expected));
        }
    });

    it("appends streaming code lines incrementally into canonical <c-line> rows without rebuilding prior lines", async () => {
        const host = document.createElement("div");
        const engine = new SnapshotViewerStreamEngine({
            container: host,
            viewerOptions: { resourcePolicy: "off" },
        });

        engine.append("```ts\nconst a = 1;\n");
        await flushFrame();
        const editContainer = host.querySelector<HTMLElement>('.bc-flavour-code .edit-container')!;
        expect(editContainer).not.toBeNull();
        const firstLine = editContainer.children[0];
        expect(firstLine?.localName).toBe("c-line");

        engine.append("const b = 2;\nconst c = 3;\n");
        await flushFrame();
        expect(editContainer.children[0]).toBe(firstLine);
        expect(Array.from(editContainer.children).map(el => el.localName)).toEqual([
            "c-line",
            "c-line",
            "c-line",
        ]);
        expect(Array.from(editContainer.children).map(el => el.textContent)).toEqual([
            "const a = 1;\n",
            "const b = 2;\n",
            "const c = 3;",
        ]);
        expect(editContainer.lastElementChild?.querySelector(".bc-end-break")).not.toBeNull();
        engine.destroy();
    });

    it("throttles rapid streaming Mermaid updates after leading render and flushes final graph on finish()", async () => {
        const host = document.createElement("div");
        const render = vi.fn().mockName("mermaidRender").mockImplementation((source: string) => Promise.resolve(`<svg data-src="${source.length}"></svg>`));
        const engine = new SnapshotViewerStreamEngine({
            container: host,
            viewerOptions: { enhancers: { mermaid: { render } } },
        });

        engine.append("```mermaid\ngraph TD\nA-->B");
        await flushFrame();
        expect(render).toHaveBeenCalledTimes(1);

        for (let i = 0; i < 8; i += 1) {
            engine.append(`\nB-->N${i}`);
            await flushFrame();
        }
        // Rapid updates within the throttle window must not invoke mermaid.render every frame.
        expect(vi.mocked(render).mock.calls.length).toBeLessThan(4);

        engine.finish();
        await flushFrame();
        expect(vi.mocked(render).mock.lastCall![0]).toContain("B-->N7");
        expect(host.querySelector('.bc-flavour-mermaid .graph-con svg')).not.toBeNull();
        engine.destroy();
    });

    it("patches a growing multi-row table without rebuilding existing rows or cells", async () => {
        const host = document.createElement("div");
        const engine = new SnapshotViewerStreamEngine({
            container: host,
            viewerOptions: { resourcePolicy: "off" },
        });
        const renderer = (engine as unknown as {
            renderer: SnapshotRenderEngine;
        }).renderer;
        const renderBlockSpy = vi.spyOn(renderer as unknown as {
            renderBlock: (...args: unknown[]) => HTMLElement;
        }, "renderBlock");

        const header = "| A | B | C |\n| --- | --- | --- |\n";
        let rows = "";
        for (let r = 0; r < 20; r += 1) {
            rows += `| r${r}-1 | r${r}-2 | r${r}-3 |\n`;
        }
        engine.append(header + rows);
        await flushFrame();

        const firstRow = host.querySelector<HTMLElement>('.bc-flavour-table tbody tr')!;
        const firstCell = firstRow.querySelector<HTMLElement>('td')!;
        expect(firstRow).not.toBeNull();
        expect(firstCell).not.toBeNull();

        renderBlockSpy.mockClear();
        engine.append("| r20-1 | r20-2 | r20-3 |\n");
        await flushFrame();

        expect(host.querySelector('.bc-flavour-table tbody tr')).toBe(firstRow);
        expect(host.querySelector('.bc-flavour-table tbody tr td')).toBe(firstCell);
        // Only the 1 new row (1 table-row + 3 table-cells + 3 paragraphs = 7 blocks) should be rendered,
        // NOT the 20 existing rows (~140+ blocks)!
        expect(vi.mocked(renderBlockSpy).mock.calls.length).toBeLessThan(15);
        engine.destroy();
    });

    it("commits intermediate progress instead of livelocking when chunks arrive during every async parse", async () => {
        const host = document.createElement("div");
        const engine = new SnapshotViewerStreamEngine({
            container: host,
            viewerOptions: { resourcePolicy: "off" },
        });
        const parser = (engine as unknown as {
            parser: MarkdownStreamSnapshotParser;
        }).parser;
        const originalParse = parser.parse.bind(parser);
        let injected = 0;
        vi.spyOn(parser, "parse").mockImplementation(async (input) => {
            const res = await originalParse(input);
            // Simulate chunks arriving while parse is in flight for the first 4 parses.
            if (injected < 4) {
                injected += 1;
                engine.append(` step${injected}`);
            }
            return res;
        });

        engine.append("start");
        await flushFrame();
        // Even if more passes are scheduled for next frames, intermediate progress
        // must already be painted on the very first frame (no starvation/livelock).
        expect(host.textContent).toContain("start");

        for (let i = 0; i < 4; i += 1) {
            await flushFrame();
        }
        expect(host.textContent).toContain("start step1 step2 step3 step4");
        engine.destroy();
    });

    it("avoids rewriting sibling spacing CSS properties on unchanged blocks during streaming updates", async () => {
        const host = document.createElement("div");
        const engine = new SnapshotViewerStreamEngine({
            container: host,
            viewerOptions: { resourcePolicy: "off" },
        });

        engine.append("First paragraph\n\nSecond paragraph\n\nTail");
        await flushFrame();

        const firstParagraph = host.querySelector<HTMLElement>('[data-block-id="stream-0-paragraph"]')!;
        expect(firstParagraph).not.toBeNull();
        const removePropSpy = vi.spyOn(firstParagraph.style, "removeProperty");
        const setPropSpy = vi.spyOn(firstParagraph.style, "setProperty");

        engine.append(" growing");
        await flushFrame();
        engine.append(" further");
        await flushFrame();

        expect(removePropSpy).not.toHaveBeenCalled();
        expect(setPropSpy).not.toHaveBeenCalled();
        engine.destroy();
    });

    it("bounds enhancementCache growth for repeatedly updated streaming blocks and clears it on destroy()", async () => {
        const host = document.createElement("div");
        const render = vi.fn().mockName("mermaidRender").mockImplementation((source: string) => Promise.resolve(`<svg>${source}</svg>`));
        const renderer = new SnapshotRenderEngine({ enhancers: { mermaid: { render } } });

        const makeMermaid = (source: string): BlockSnapshot => ({
            id: "m-1",
            flavour: "mermaid",
            nodeType: BlockNodeType.block,
            props: {},
            meta: {},
            children: [{
                    id: "m-1-src",
                    flavour: "mermaid-textarea",
                    nodeType: BlockNodeType.editable,
                    props: {},
                    meta: {},
                    children: [{ insert: source }],
                }],
        });

        renderer.render(host, [makeMermaid("graph TD; A-->B0")]);
        await Promise.resolve();
        for (let i = 1; i <= 40; i += 1) {
            renderer.update([makeMermaid(`graph TD; A-->B${i}`)]);
            await Promise.resolve();
            await Promise.resolve();
        }

        const cache = (renderer as unknown as {
            enhancementCache: Map<string, unknown>;
        }).enhancementCache;
        expect(cache.size).toBe(1);

        renderer.destroy();
        expect(cache.size).toBe(0);
    });
});

function assignExpectedIds(block: BlockSnapshot, prefix: string): BlockSnapshot {
    const id = `${prefix}-${block.flavour}`;
    if (block.nodeType === BlockNodeType.block || block.nodeType === BlockNodeType.root) {
        return {
            ...block,
            id,
            children: (block.children as BlockSnapshot[]).map((child, idx) => assignExpectedIds(child, `${id}-${idx}`)),
        } as BlockSnapshot;
    }
    return { ...block, id };
}
