import { BlockNodeType, DEFAULT_OBJECT_EFFECTS, DEFAULT_OBJECT_LINE, DEFAULT_OBJECT_PAINT, DEFAULT_OBJECT_TEXT_FRAME, DEFAULT_OBJECT_TEXT_STYLE, DocAttachmentInfo, DocFileService, DeltaInsert, IBlockSnapshot, normalizeObjectPaint, normalizeObjectTextFrame, normalizeObjectTextStyle, storeObjectEffects, storeObjectLine, storeObjectPaint, storeObjectFormatSection, storeObjectTextFrame, storeObjectTextStyle, } from '../framework';
import { HtmlAdapter } from '../adapters/html-adapter';
import { AdapterRegistry } from '../adapters/registry';
import { HastUtils } from '../adapters/utils';
import { ORDERED_MARKER_STYLES } from '../blocks/ordered-block';
import { BUNDLED_ADAPTER_REGISTRY, BUNDLED_BLOCK_ADAPTER_CONTRIBUTIONS, BUNDLED_INLINE_EMBED_ADAPTER_CONTRIBUTIONS, } from './bundled-adapter-registry';

class TestDocFileService extends DocFileService {
    uploadImg(): Promise<string> {
        return Promise.resolve('');
    }

    uploadVideo(): Promise<DocAttachmentInfo> {
        return Promise.resolve({
            name: '',
            type: '',
            url: '',
            size: 0,
        });
    }

    uploadAttachment(): Promise<DocAttachmentInfo> {
        return Promise.resolve({
            name: '',
            type: '',
            url: '',
            size: 0,
        });
    }

    previewAttachment(): void { }

    previewImg(): void { }

    createObjectURL(): string {
        return '';
    }

    getFileByObjectURL(): File | undefined {
        return undefined;
    }

    getFilePreviewURLByObjectURL(): string {
        return '';
    }

    removeObjectURL(): void { }

    isLocalObjectURL(): boolean {
        return false;
    }

    isOverMaxSize(): boolean {
        return false;
    }
}

const createVoidSnapshot = (id: string, flavour: IBlockSnapshot['flavour'], props: IBlockSnapshot['props']): IBlockSnapshot => ({
    id,
    flavour,
    nodeType: BlockNodeType.void,
    props,
    meta: {},
    children: [],
});

const createRootSnapshot = (children: IBlockSnapshot[]): IBlockSnapshot => ({
    id: 'root',
    flavour: 'root',
    nodeType: BlockNodeType.root,
    props: {},
    meta: {},
    children,
});

const createParagraphSnapshot = (id: string, text: string): IBlockSnapshot => ({
    id,
    flavour: 'paragraph',
    nodeType: BlockNodeType.editable,
    props: { depth: 0 },
    meta: {},
    children: [{ insert: text }],
});

const createOrderedSnapshot = (id: string, text: string, markerStyle?: string): IBlockSnapshot => ({
    id,
    flavour: 'ordered',
    nodeType: BlockNodeType.editable,
    props: { depth: 0, order: 0, ...(markerStyle ? { ms: markerStyle } : {}) },
    meta: {},
    children: [{ insert: text }],
});

describe('HtmlAdapter', () => {
    const adapter = new HtmlAdapter(new TestDocFileService(), new Map(), BUNDLED_ADAPTER_REGISTRY);

    describe('paste text preservation', () => {
        const text = (block: IBlockSnapshot): string => (block.children as DeltaInsert[])
            .map(child => typeof child.insert === 'string' ? child.insert : '').join('');

        it('keeps text before and after block children in a mixed wrapper', async () => {
            const root = await adapter.toBlockSnapshot('<div>前文<p>段落</p>后文</div>');
            expect((root.children as IBlockSnapshot[]).map(text)).toEqual(['前文', '段落', '后文']);
        });

        it('keeps adjacent formatted text in semantic wrappers without duplication', async () => {
            const root = await adapter.toBlockSnapshot('<article><section>前文 <strong>加粗</strong> <a href="https://example.com">链接</a> 后文</section></article>');
            const blocks = root.children as IBlockSnapshot[];
            expect(blocks.map(text)).toEqual(['前文 加粗 链接 后文']);
            expect(blocks[0]?.children).toContainEqual(expect.objectContaining({
                insert: '加粗', attributes: expect.objectContaining({ 'a:bold': true }),
            }));
            expect(blocks[0]?.children).toContainEqual(expect.objectContaining({
                insert: '链接', attributes: expect.objectContaining({ 'a:link': 'https://example.com' }),
            }));
        });

        it('keeps nested lists after an inline first child', async () => {
            const root = await adapter.toBlockSnapshot('<ul><li><span>父项</span><ul><li>子项</li></ul></li><li>末项</li></ul>');
            const blocks = root.children as IBlockSnapshot[];
            expect(blocks.map(text)).toEqual(['父项', '子项', '末项']);
            expect(blocks.map(block => block.flavour)).toEqual(['bullet', 'bullet', 'bullet']);
            expect(blocks.map(block => block.props.depth)).toEqual([0, 1, 0]);
        });

        it('keeps task-list text wrapped after a separate checkbox span', async () => {
            const items = ['第一项任务', '第二项任务', '第三项任务'].map((label, index) => `<li data-task-list-item="true" data-checked="${index === 1}">` +
                '<span class="task-list-item-checkbox" contenteditable="false">' +
                `<input type="checkbox" tabindex="-1"${index === 1 ? ' checked' : ''}></span>` +
                `<div class="task-list-item-content"><p><span>${label}</span>` +
                '<span data-appearance="inline-mention" contenteditable="false">' +
                '<span class="mention-icon"></span><span>任务讨论</span></span></p></div></li>');
            const root = await adapter.toBlockSnapshot(`<ul data-spread="true">${items.join('')}</ul>`);
            const blocks = root.children as IBlockSnapshot[];
            expect(blocks.map(block => block.flavour)).toEqual(['todo', 'todo', 'todo']);
            expect(blocks.map(block => block.props['checked'])).toEqual([false, true, false]);
            expect(blocks.map(text)).toEqual(['第一项任务任务讨论', '第二项任务任务讨论', '第三项任务任务讨论']);
        });

        it('does not duplicate inline content while visiting a list item paragraph', async () => {
            const root = await adapter.toBlockSnapshot('<ul><li>前文<strong>加粗</strong><p>末段</p></li></ul>');
            expect((root.children as IBlockSnapshot[]).map(text)).toEqual(['前文加粗末段']);
        });

        it('keeps mixed direct text and paragraphs inside a table cell', async () => {
            const root = await adapter.toBlockSnapshot('<table><tr><td>前文<p>段落</p>后文</td><td><strong>加粗</strong>尾文</td></tr></table>');
            const table = root.children[0] as IBlockSnapshot;
            const row = table.children[0] as IBlockSnapshot;
            expect(((row.children[0] as IBlockSnapshot).children as IBlockSnapshot[]).map(text))
                .toEqual(['前文', '段落', '后文']);
            expect(((row.children[1] as IBlockSnapshot).children as IBlockSnapshot[]).map(text))
                .toEqual(['加粗尾文']);
        });

        it('keeps lists inside flex wrappers instead of flattening them away', async () => {
            const root = await adapter.toBlockSnapshot('<div style="display:flex"><p>前文</p><ul><li>列表</li></ul><p>后文</p></div>');
            const blocks = root.children as IBlockSnapshot[];
            expect(blocks.map(text)).toEqual(['前文', '列表', '后文']);
            expect(blocks.map(block => block.flavour)).toEqual(['paragraph', 'bullet', 'paragraph']);
        });

        it('keeps anchor text when the source link has no href', async () => {
            const root = await adapter.toBlockSnapshot('<p>前文<a name="bookmark"><strong>锚点正文</strong></a>后文</p>');
            const blocks = root.children as IBlockSnapshot[];
            expect(blocks.map(text)).toEqual(['前文锚点正文后文']);
            expect(blocks[0].children).toContainEqual(expect.objectContaining({
                insert: '锚点正文', attributes: expect.objectContaining({ 'a:bold': true }),
            }));
        });

        it('keeps collapsed newline whitespace between adjacent inline elements', async () => {
            const root = await adapter.toBlockSnapshot('<section><strong>前文</strong>\n<em>后文</em></section>');
            expect((root.children as IBlockSnapshot[]).map(text)).toEqual(['前文 后文']);
        });

        it('keeps inline images inside a list paragraph', async () => {
            const root = await adapter.toBlockSnapshot('<ul><li><p>前文<img src="https://example.com/image.png">后文</p></li></ul>');
            const blocks = root.children as IBlockSnapshot[];
            expect(blocks.map(text)).toEqual(['前文后文']);
            expect(blocks[0].flavour).toBe('bullet');
            expect(blocks[0].children).toContainEqual({ insert: { image: 'https://example.com/image.png' } });
        });

        it('ignores document metadata and layout whitespace around unwrapped content', async () => {
            const root = await adapter.toBlockSnapshot('<html><head><title>标题</title><style>.x { color:red }</style></head>' +
                '<body>\n<article>\n前文<strong>加粗</strong>后文\n</article>\n' +
                '<script>ignored()</script><p>末段</p></body></html>');
            expect((root.children as IBlockSnapshot[]).map(text)).toEqual([' 前文加粗后文 ', '末段']);
        });

        it('leaves media fallback content to the media matcher', async () => {
            const root = await adapter.toBlockSnapshot('<article><video src="https://example.com/video.mp4">视频后备文字</video>' +
                '<audio src="https://example.com/audio.mp3">音频后备文字</audio></article>');
            expect((root.children as IBlockSnapshot[]).map(block => block.flavour)).toEqual(['video', 'audio']);
        });

        it('does not insert anonymous paragraphs into structural table nodes', async () => {
            const root = await adapter.toBlockSnapshot('<table><caption>表格标题</caption><tr><td>正文</td></tr></table>');
            const table = root.children[0] as IBlockSnapshot;
            expect((table.children as IBlockSnapshot[]).map(block => block.flavour)).toEqual(['table-row']);
            const cell = (table.children[0] as IBlockSnapshot).children[0] as IBlockSnapshot;
            expect((cell.children as IBlockSnapshot[]).map(text)).toEqual(['正文']);
        });

        it('treats null and undefined safely in HastUtils.isElement during list item leave matching', async () => {
            expect(HastUtils.isElement(undefined)).toBe(false);
            expect(HastUtils.isElement(null)).toBe(false);

            const customListMatcher = {
                id: 'test-li-tail-check',
                flavours: ['test-li-tail-check'],
                html: [{
                        priority: 240,
                        consumes: true,
                        toMatch: ({ node }: {
                            node: any;
                        }) => {
                            if (!HastUtils.isElement(node) || node.tagName !== 'li')
                                return false;
                            const last = node.children[node.children.length - 1];
                            return HastUtils.isElement(last) && last.tagName === 'a' && last.properties?.['title'] === 'custom:task';
                        },
                        fromMatch: () => false,
                        toBlockSnapshot: {},
                        fromBlockSnapshot: {},
                    }],
            };
            const customAdapter = new HtmlAdapter(new TestDocFileService(), new Map(), new AdapterRegistry([...BUNDLED_BLOCK_ADAPTER_CONTRIBUTIONS, customListMatcher], BUNDLED_INLINE_EMBED_ADAPTER_CONTRIBUTIONS));
            const root = await customAdapter.toBlockSnapshot('<head><meta charset="UTF-8"></head><ul><li><strong>标题</strong>：<ul><li>第一项 <code>code</code></li><li></li></ul></li></ul>');
            const blocks = root.children as IBlockSnapshot[];
            expect(blocks.map(block => block.flavour)).toEqual(['bullet', 'bullet', 'bullet']);
            expect(blocks.map(block => block.props.depth)).toEqual([0, 1, 1]);
            expect(blocks.map(text)).toEqual(['标题：', '第一项code', '']);
            expect(blocks[0]?.children).toContainEqual(expect.objectContaining({
                insert: '标题', attributes: expect.objectContaining({ 'a:bold': true }),
            }));
            expect(blocks[1]?.children).toContainEqual(expect.objectContaining({
                insert: 'code', attributes: expect.objectContaining({ 'a:code': true }),
            }));
        });

        it('preserves block descendants inside inline and inline-flex wrappers', async () => {
            const spanWrapped = await adapter.toBlockSnapshot('<meta charset="utf-8"><span style="color: rgb(31, 35, 40); font-size: 14px;">' +
                '<h2>标题</h2><p>正文 <strong>加粗</strong> <code>inline</code></p>' +
                '<ul><li>项1</li><li>项2</li></ul><pre><code class="language-ts">const a = 1;</code></pre></span>');
            const spanBlocks = spanWrapped.children as IBlockSnapshot[];
            expect(spanBlocks.map(block => block.flavour)).toEqual(['paragraph', 'paragraph', 'bullet', 'bullet', 'code']);
            expect(spanBlocks[0]?.props['heading']).toBe(1);
            expect(spanBlocks.map(text)).toEqual(['标题', '正文加粗inline', '项1', '项2', 'const a = 1;']);

            const bWrapped = await adapter.toBlockSnapshot('<b style="font-weight:normal;"><h2>标题</h2><p>正文</p><ul><li>项1</li></ul></b>');
            const bBlocks = bWrapped.children as IBlockSnapshot[];
            expect(bBlocks.map(block => block.flavour)).toEqual(['paragraph', 'paragraph', 'bullet']);
            expect(bBlocks[0]?.props['heading']).toBe(1);
            expect(bBlocks[1]?.children).not.toContainEqual(expect.objectContaining({
                attributes: expect.objectContaining({ 'a:bold': true }),
            }));

            const inlineFlexWrapped = await adapter.toBlockSnapshot('<div style="display: inline-flex; flex-direction: column;"><h2>标题</h2><p>正文</p><ul><li>项1</li></ul></div>');
            expect((inlineFlexWrapped.children as IBlockSnapshot[]).map(block => block.flavour))
                .toEqual(['paragraph', 'paragraph', 'bullet']);

            const nestedSpanInDiv = await adapter.toBlockSnapshot('<div><span><h2>标题</h2><p>正文</p></span></div>');
            expect((nestedSpanInDiv.children as IBlockSnapshot[]).map(block => block.flavour))
                .toEqual(['paragraph', 'paragraph']);
            expect((nestedSpanInDiv.children as IBlockSnapshot[]).map(text)).toEqual(['标题', '正文']);
        });

        it('keeps atomic inline svg/math inside paragraphs while still allowing block math inside inline wrappers', async () => {
            const svgInDiv = await adapter.toBlockSnapshot('<div>前文<span class="icon"><svg><path d="M0 0"></path></svg></span>后文</div>');
            expect((svgInDiv.children as IBlockSnapshot[]).map(text)).toEqual(['前文后文']);

            const blockMathInSpan = await adapter.toBlockSnapshot('<span><math display="block">x^2</math></span>');
            expect((blockMathInSpan.children as IBlockSnapshot[]).map(block => block.flavour)).toEqual(['formula']);
        });
    });

    it('exports html without blockcraft-json metadata on the root element', async () => {
        const html = await adapter.toHtml(createRootSnapshot([]));

        expect(html).not.toContain('blockcraft-json');
    });

    it('uses only portable ol types and emits no private marker-style attribute', async () => {
        const portableTypes = new Map([
            ['n1', '1'],
            ['a1', 'a'],
            ['a2', 'A'],
            ['r1', 'i'],
            ['r2', 'I'],
        ]);
        for (const style of ORDERED_MARKER_STYLES) {
            const html = await adapter.toHtml(createRootSnapshot([
                createOrderedSnapshot(`ordered-${style.id}`, style.label, style.id),
            ]));
            expect(html).not.toContain('data-bc-ms');

            const imported = await adapter.toBlockSnapshot(html);
            const ordered = (imported.children as IBlockSnapshot[])[0]!;
            expect(ordered.flavour, style.id).toBe('ordered');
            const portableType = portableTypes.get(style.id);
            if (portableType) {
                expect(html, style.id).toContain(`type="${portableType}"`);
                expect(ordered.props['ms'], style.id).toBe(style.id);
            }
            else {
                expect(ordered.props['ms'], style.id).toBeUndefined();
            }
        }
    });

    it('maps portable external ol types and ignores private marker data', async () => {
        const importedRoman = await adapter.toBlockSnapshot('<ol type="I"><li>Roman</li></ol>');
        const roman = (importedRoman.children as IBlockSnapshot[])[0]!;
        expect(roman.props['ms']).toBe('r2');

        const importedPrivate = await adapter.toBlockSnapshot('<ol><li data-bc-ms="o1">Private</li></ol>');
        const privateItem = (importedPrivate.children as IBlockSnapshot[])[0]!;
        expect(privateItem.props['ms']).toBeUndefined();
    });

    it('round-trips object-group fixed geometry and local child placement', async () => {
        const group: IBlockSnapshot = {
            id: 'group-1',
            flavour: 'object-group',
            nodeType: BlockNodeType.block,
            props: {
                width: 420,
                height: 240,
                position: "100 80",
                placementLayer: 'under',
            },
            meta: {},
            children: [{
                    id: 'shape-1',
                    flavour: 'shape',
                    nodeType: BlockNodeType.block,
                    props: {
                        shapeType: 'rectangle',
                        width: 160,
                        height: 80,
                        rotation: 0,
                        position: "30 40",
                    },
                    meta: {},
                    children: [],
                }],
        };

        const html = await adapter.toHtml(createRootSnapshot([group]));
        expect(html).toContain('data-bc-block="object-group"');
        expect(html).toContain('data-object-group-width="420"');

        const imported = await adapter.toBlockSnapshot(html);
        const importedGroup = (imported.children as IBlockSnapshot[])[0]!;
        expect(importedGroup.flavour).toBe('object-group');
        expect(importedGroup.props).toEqual(expect.objectContaining({
            width: 420,
            height: 240,
            position: "100 80",
            placementLayer: 'under',
        }));
        const importedShape = (importedGroup.children as IBlockSnapshot[])[0]!;
        expect(importedShape.flavour).toBe('shape');
        expect(importedShape.props['position']).toEqual("30 40");
    });

    it('round-trips render-unit padding, typography and background image props', async () => {
        const region: IBlockSnapshot = {
            id: 'region-1',
            flavour: 'render-unit',
            nodeType: BlockNodeType.block,
            props: {
                wr: 50,
                ar: 2,
                backColor: '#fff7d6',
                backOpacity: 0.6,
                borderColor: '#dfab01',
                textFamily: 'serif',
                textFont: '24px 600 normal',
                textSpacing: '0.05em 1.5',
                textFill: '#224466',
                p: [8, 12, 16, 20],
                bgi: "url(\"https://cdn.example.com/paper.png\") 30% 70% / contain no-repeat",

                bgo: 0.5,
            },
            meta: {},
            children: [createParagraphSnapshot('paragraph-1', 'inside region')],
        };

        const html = await adapter.toHtml(createRootSnapshot([region]));
        expect(html).toContain('<section data-bc-block="render-unit"');
        expect(html).toContain('data-bc-p="8 12 16 20"');
        expect(html).toContain('data-bc-wr="50"');
        expect(html).toContain('data-bc-ar="2"');
        expect(html).toContain('data-bc-text-font="24px 600 normal"');
        expect(html).toContain('data-bc-back-opacity="0.6"');
        expect(new DOMParser().parseFromString(html, 'text/html')
            .querySelector('[data-bc-block="render-unit"]')?.getAttribute('data-bc-bgi'))
            .toBe(region.props['bgi'] as string);

        const imported = await adapter.toBlockSnapshot(html);
        const importedRegion = (imported.children as IBlockSnapshot[])[0]!;
        expect(importedRegion.flavour).toBe('render-unit');
        expect(importedRegion.props).toEqual(region.props);
        expect((importedRegion.children as IBlockSnapshot[])[0]?.flavour)
            .toBe('paragraph');
        const importedParagraph = (importedRegion.children as IBlockSnapshot[])[0];
        const importedDelta = importedParagraph?.children as Array<{
            insert: unknown;
        }>;
        expect(importedDelta[0]?.insert).toBe('inside region');
    });

    it('drops active background image schemes on render-unit import', async () => {
        const imported = await adapter.toBlockSnapshot('<section data-bc-block="render-unit" data-bc-bgi="javascript:alert(1)"><p>safe text</p></section>');
        const region = (imported.children as IBlockSnapshot[])[0]!;

        expect(region.flavour).toBe('render-unit');
        expect(region.props['bgi']).toBeUndefined();
        expect((region.children as IBlockSnapshot[])[0]?.flavour).toBe('paragraph');
    });

    it('round-trips text-box geometry, placement, surface, and text children', async () => {
        const textBox: IBlockSnapshot = {
            id: 'text-box-1',
            flavour: 'text-box',
            nodeType: BlockNodeType.block,
            props: {
                width: 320,
                height: 160,
                rotation: 15,
                shape: 'rounded-speech-bubble',
                ...storeObjectFormatSection('shapeFill', {
                    type: 'picture',
                    opacity: .5, src: 'https://cdn.example.com/paper.png',
                    fit: 'contain', positionX: 30, positionY: 70,
                }),
                ...storeObjectLine({
                    ...DEFAULT_OBJECT_LINE, color: '#dfab01', width: 2, dash: 'dash',
                }),
                ...storeObjectEffects(DEFAULT_OBJECT_EFFECTS),
                ...storeObjectTextFrame({
                    ...DEFAULT_OBJECT_TEXT_FRAME,
                    margins: [8, 12, 16, 20],
                    direction: 'vertical-rl',
                }),
                ...storeObjectTextStyle({
                    ...DEFAULT_OBJECT_TEXT_STYLE,
                    fill: { ...DEFAULT_OBJECT_PAINT, color: '#2563EB' },
                    outline: { type: 'line', color: '#FFFFFF', width: 1 },
                    effects: { ...DEFAULT_OBJECT_EFFECTS, shadow: {
                            ...DEFAULT_OBJECT_EFFECTS.shadow, enabled: true,
                        } },
                }),
                position: "40 60",
                placementLayer: 'under',
            },
            meta: {},
            children: [
                createParagraphSnapshot('text-box-paragraph', 'inside text box'),
                {
                    id: 'text-box-bullet',
                    flavour: 'bullet',
                    nodeType: BlockNodeType.editable,
                    props: { depth: 0 },
                    meta: {},
                    children: [{ insert: 'list item' }],
                },
            ],
        };

        const html = await adapter.toHtml(createRootSnapshot([textBox]));
        expect(html).toContain('<figure data-bc-block="text-box"');
        expect(html).toContain('data-bc-object-width="320"');
        expect(html).toContain('data-bc-object-height="160"');
        expect(html).toContain('data-bc-object-rotation="15"');
        expect(html).toContain('data-text-box-placement-mode="absolute"');
        expect(html).not.toContain('data-text-box-placement-unit');
        expect(html).toContain('data-bc-object-shape="rounded-speech-bubble"');
        expect(html).toContain('data-bc-object-fill=');
        expect(html).toContain('data-bc-object-outline=');
        expect(html).toContain('data-bc-object-text-padding=');
        expect(html).toContain('data-bc-object-text-fill=');

        const imported = await adapter.toBlockSnapshot(html);
        const importedTextBox = (imported.children as IBlockSnapshot[])[0]!;
        expect(importedTextBox.flavour).toBe('text-box');
        expect(normalizeObjectPaint(importedTextBox.props['fill']))
            .toEqual(expect.objectContaining({
            type: 'picture', src: 'https://cdn.example.com/paper.png',
            fit: 'contain', positionX: 30, positionY: 70,
        }));
        expect(normalizeObjectTextFrame(importedTextBox.props))
            .toEqual(expect.objectContaining({
            margins: [8, 12, 16, 20], direction: 'vertical-rl',
        }));
        const importedFill = normalizeObjectTextStyle(importedTextBox.props).fill;
        expect(importedFill.type).toBe('solid');
        expect(importedFill.type === 'solid' ? importedFill.color : null)
            .toBe('#2563EB');
        expect((importedTextBox.children as IBlockSnapshot[]).map(child => child.flavour)).toEqual(['paragraph', 'bullet']);
    });

    it('omits the default text-box rotation in HTML and stores whole degrees', async () => {
        const textBox: IBlockSnapshot = {
            id: 'text-box-rotation', flavour: 'text-box', nodeType: BlockNodeType.block,
            props: { width: 240, height: 120, rotation: 0 }, meta: {},
            children: [createParagraphSnapshot('text-box-rotation-p', 'text')],
        };
        const plainHtml = await adapter.toHtml(createRootSnapshot([textBox]));
        expect(plainHtml).not.toContain('data-bc-object-rotation=');
        textBox.props['rotation'] = 12.3456;
        const rotatedHtml = await adapter.toHtml(createRootSnapshot([textBox]));
        expect(rotatedHtml).toContain('data-bc-object-rotation="12"');
        const imported = await adapter.toBlockSnapshot(rotatedHtml);
        expect((imported.children as IBlockSnapshot[])[0]!.props['rotation']).toBe(12);
    });

    it('does not migrate removed text-box surface fields', async () => {
        const textBox: IBlockSnapshot = {
            id: 'text-box-artwork',
            flavour: 'text-box',
            nodeType: BlockNodeType.block,
            props: { width: 360, height: 240, bgi: 'bc:bubble-r-blob-halo' },
            meta: {},
            children: [createParagraphSnapshot('text-box-art-p', 'framed')],
        };

        const html = await adapter.toHtml(createRootSnapshot([textBox]));

        expect(html).not.toContain('data:image/svg+xml');
        expect(html).not.toContain('bubble-r-blob-halo');

        const imported = await adapter.toBlockSnapshot(html);
        const importedTextBox = (imported.children as IBlockSnapshot[])[0]!;

        expect(importedTextBox.props['bgi']).toBeUndefined();
        expect(normalizeObjectPaint(importedTextBox.props['fill']).type)
            .toBe('solid');
    });

    it('keeps a default paragraph when no supported text-box children survive', async () => {
        const imported = await adapter.toBlockSnapshot('<figure data-bc-block="text-box" data-bc-bgi="javascript:alert(1)"><hr></figure>');
        const textBox = (imported.children as IBlockSnapshot[])[0]!;

        expect(textBox.flavour).toBe('text-box');
        expect(textBox.props['bgi']).toBeUndefined();
        expect((textBox.children as IBlockSnapshot[]).map(child => child.flavour))
            .toEqual(['paragraph']);
    });

    describe('media blocks', () => {
        it('exports video and audio blocks as native media tags', async () => {
            const snapshot = createRootSnapshot([
                createVoidSnapshot('video-1', 'video', {
                    url: 'https://cdn.example.com/demo.mp4',
                    name: 'Demo clip',
                    sourceType: 'embed',
                    width: 640,
                    poster: 'https://cdn.example.com/poster.jpg',
                    type: 'video/mp4',
                }),
                createVoidSnapshot('audio-1', 'audio', {
                    url: 'https://cdn.example.com/theme.mp3',
                    name: 'Theme song',
                    sourceType: 'link',
                    size: 2048,
                }),
            ]);

            const html = await adapter.toHtml(snapshot);

            expect(html).toMatch(/<video[^>]*src="https:\/\/cdn\.example\.com\/demo\.mp4"/);
            expect(html).toMatch(/<video[^>]*poster="https:\/\/cdn\.example\.com\/poster\.jpg"/);
            expect(html).toMatch(/<video[^>]*width="640"/);
            expect(html).toMatch(/<audio[^>]*src="https:\/\/cdn\.example\.com\/theme\.mp3"/);
            expect(html).toContain('data-source-type="embed"');
            expect(html).toContain('data-source-type="link"');
        });

        it('imports native media tags as media blocks', async () => {
            const html = [
                '<!doctype html>',
                '<html>',
                '<body>',
                '<figure><video src="https://cdn.example.com/demo.mp4" width="640" poster="https://cdn.example.com/poster.jpg" data-source-type="embed" data-type="video/mp4"></video></figure>',
                '<figure><audio src="https://cdn.example.com/theme.mp3" title="Theme song" data-size="2048"></audio></figure>',
                '</body>',
                '</html>',
            ].join('');

            const snapshot = await adapter.toBlockSnapshot(html);
            const children = snapshot.children as IBlockSnapshot[];

            expect(children[0]?.flavour).toBe('video');
            expect(children[0]?.props['url']).toBe('https://cdn.example.com/demo.mp4');
            expect(children[0]?.props['width']).toBe(640);
            expect(children[0]?.props['poster']).toBe('https://cdn.example.com/poster.jpg');
            expect(children[0]?.props['sourceType']).toBe('embed');
            expect(children[0]?.props['type']).toBe('video/mp4');

            expect(children[1]?.flavour).toBe('audio');
            expect(children[1]?.props['url']).toBe('https://cdn.example.com/theme.mp3');
            expect(children[1]?.props['name']).toBe('Theme song');
            expect(children[1]?.props['size']).toBe(2048);
        });

        it('round-trips responsive video wr/ar while keeping legacy width support', async () => {
            const snapshot = createRootSnapshot([
                createVoidSnapshot('video-responsive', 'video', {
                    url: 'https://cdn.example.com/responsive.mp4',
                    sourceType: 'link',
                    wr: 62.5,
                    ar: 16 / 9,
                }),
            ]);

            const html = await adapter.toHtml(snapshot);
            expect(html).toContain('data-bc-wr="62.5"');
            expect(html).toContain(`data-bc-ar="${16 / 9}"`);
            expect(html).toContain('width: 62.5%');

            const imported = await adapter.toBlockSnapshot(html);
            const video = (imported.children as IBlockSnapshot[])[0];
            expect(video.props['wr']).toBe(62.5);
            expect(video.props['ar']).toBeCloseTo(16 / 9);
            expect(video.props['width']).toBeUndefined();
        });

        it('exports responsive image sizing without legacy pixel attributes', async () => {
            const image: IBlockSnapshot = {
                id: 'image-responsive',
                flavour: 'image',
                nodeType: BlockNodeType.block,
                props: {
                    src: 'https://cdn.example.com/image.png',
                    wr: 45,
                    ar: 3 / 2,
                },
                meta: {},
                children: [],
            };

            const html = await adapter.toHtml(createRootSnapshot([image]));
            expect(html).toContain('data-bc-wr="45"');
            expect(html).toContain('data-bc-ar="1.5"');
            expect(html).toContain('width: 45%');
            expect(html).not.toMatch(/<img[^>]*width="45"/);
        });
    });

    describe('code, list, and formula identity', () => {
        it('round-trips the code language through portable HTML', async () => {
            const code: IBlockSnapshot = {
                id: 'code-typescript',
                flavour: 'code',
                nodeType: BlockNodeType.editable,
                props: { depth: 0, lang: 'TypeScript' },
                meta: {},
                children: [{ insert: 'const answer: number = 42' }],
            };

            const html = await adapter.toHtml(createRootSnapshot([code]));
            const imported = await adapter.toBlockSnapshot(html);
            const restored = (imported.children as IBlockSnapshot[])[0];

            expect(html).toContain('data-bc-lang="TypeScript"');
            expect(html).toContain('class="language-typescript"');
            expect(restored.flavour).toBe('code');
            expect(restored.props['lang']).toBe('TypeScript');
        });

        it('round-trips a checked todo without degrading it to bullet', async () => {
            const todo: IBlockSnapshot = {
                id: 'todo-checked',
                flavour: 'todo',
                nodeType: BlockNodeType.editable,
                props: { depth: 0, checked: true },
                meta: {},
                children: [{ insert: '完成适配' }],
            };

            const html = await adapter.toHtml(createRootSnapshot([todo]));
            const imported = await adapter.toBlockSnapshot(html);
            const restored = (imported.children as IBlockSnapshot[])[0];

            expect(html).toContain('type="checkbox"');
            expect(restored.flavour).toBe('todo');
            expect(restored.props['checked']).toBe(true);
            expect(restored.children).toEqual([{ insert: '完成适配', attributes: {} }]);
        });

        it('lets the formula matcher consume its HTML envelope before paragraph', async () => {
            const formula = createVoidSnapshot('formula-html', 'formula', {
                latex: 'E = mc^2',
            });

            const html = await adapter.toHtml(createRootSnapshot([formula]));
            const imported = await adapter.toBlockSnapshot(html);
            const children = imported.children as IBlockSnapshot[];

            expect(children.length).toBe(1);
            expect(children[0].flavour).toBe('formula');
            expect(children[0].props['latex']).toBe('E = mc^2');
        });

        it('round-trips pure Divider props and drops ignored legacy text fields', async () => {
            const props = {
                style: 'double',
                size: 'legacy-large',
                length: 'long',
                thickness: 'thick',
                opacity: 0.65,
                text: 'OR',
                align: 'center',
                color: '#1f2937',
                lineColor: '#94a3b8',
                fontSize: 14,
                fontWeight: 'bold',
                fontStyle: 'italic',
                letterSpacing: 1.5,
            };
            const divider = createVoidSnapshot('divider-html', 'divider', props);

            const html = await adapter.toHtml(createRootSnapshot([divider]));
            const imported = await adapter.toBlockSnapshot(html);
            const restored = (imported.children as IBlockSnapshot[])[0];

            expect(html).toContain('<hr data-bc-props=');
            expect(restored.flavour).toBe('divider');
            expect(restored.props).toEqual({ style: 'double', size: 'legacy-large', length: 'long', thickness: 'thick', opacity: .65, lineColor: '#94a3b8' });
        });

        it('keeps an ordinary external hr as a default Divider', async () => {
            const imported = await adapter.toBlockSnapshot('<p>Before</p><hr><p>After</p>');
            const divider = (imported.children as IBlockSnapshot[])
                .find(child => child.flavour === 'divider')!;

            expect(divider.props).toEqual({});
        });
    });

    it('round-trips decorated rich paragraphs and independent region borders', async () => {
        const paragraph: IBlockSnapshot = { id: 'decorated', flavour: 'paragraph', nodeType: BlockNodeType.editable,
            props: { heading: 1, decoration: { position: 'after', after: '25%', color: '#D4C2A7' } }, meta: {},
            children: [{ insert: '感悟', attributes: { 's:color': '#724D36' } }] };
        const region: IBlockSnapshot = { id: 'region', flavour: 'render-unit', nodeType: BlockNodeType.block,
            props: { borders: { top: '2px solid #9A7654', left: 'none' } }, meta: {}, children: [paragraph] };
        const html = await adapter.toHtml(createRootSnapshot([region]));
        expect(html).toContain('data-bc-decoration=');
        expect(html).toContain('data-bc-border=');
        expect(html).toContain('data-bc-border-top="2px solid #9A7654"');
        const restored = (await adapter.toBlockSnapshot(html)).children[0] as IBlockSnapshot;
        expect(restored.props).toEqual(expect.objectContaining({
            border: 'none', borderTop: '2px solid #9A7654',
        }));
        const child = restored.children[0] as IBlockSnapshot;
        expect(child.props['heading']).toBe(1);
        expect(child.props['decoration']).toEqual(expect.objectContaining({ position: 'after', after: '25%', color: '#D4C2A7' }));
        expect(child.children[0]).toEqual(expect.objectContaining({ insert: '感悟' }));
    });

    it('imports the old encoded borders object as base and side props', async () => {
        const oldBorders = encodeURIComponent(JSON.stringify({ top: '2px solid #123456', left: 'none' }));
        const restored = (await adapter.toBlockSnapshot(`<section data-bc-block="render-unit" data-bc-borders="${oldBorders}"></section>`)).children[0] as IBlockSnapshot;
        expect(restored.props).toEqual(expect.objectContaining({ border: 'none', borderTop: '2px solid #123456' }));
    });

    it('round-trips compact uniform region borders and font IDs', async () => {
        const region: IBlockSnapshot = { id: 'uniform-region', flavour: 'render-unit', nodeType: BlockNodeType.block,
            props: { border: '2px dashed #123456', textFamily: 'arial' }, meta: {}, children: [] };
        const html = await adapter.toHtml(createRootSnapshot([region]));
        expect(html).toContain('data-bc-border="2px dashed #123456"');
        expect(html).toContain('data-bc-text-family="arial"');
        const restored = (await adapter.toBlockSnapshot(html)).children[0] as IBlockSnapshot;
        expect(restored.props['border']).toBe('2px dashed #123456');
        expect(restored.props['textFamily']).toBe('arial');
    });

    describe('typography', () => {
        it('round-trips compact root, block, and inline typography with portable styles', async () => {
            const root = createRootSnapshot([{
                    id: 'paragraph-typography',
                    flavour: 'paragraph',
                    nodeType: BlockNodeType.editable,
                    props: {
                        depth: 0,
                        pfs: 1.5,
                        lh: 1.8,
                        psb: 6,
                        psa: 12,
                        // Dormant legacy indent props must not re-enter HTML/CSS projection.
                        pis: 18,
                        pie: 9,
                        pti: -24,
                    },
                    meta: {},
                    children: [{
                            insert: '排版示例',
                            attributes: { 't:ff': 'kai', 't:fs': 1.25, 't:ls': 0.08 },
                        }],
                }]);
            root.props = { ff: 'serif', fs: 18, lh: 1.6 };

            const html = await adapter.toHtml(root);
            const document = new DOMParser().parseFromString(html, 'text/html');
            const body = document.body;
            const paragraph = document.querySelector('p')!;
            const inline = paragraph.querySelector('span')!;

            expect(body.getAttribute('data-bc-ff')).toBe('serif');
            expect(body.getAttribute('data-bc-fs')).toBe('18');
            expect(body.getAttribute('data-bc-lh')).toBe('1.6');
            expect(body.style.fontFamily).toContain('Songti SC');
            expect(body.style.fontSize).toBe('18px');
            expect(body.style.lineHeight).toBe('1.6');
            expect(paragraph.getAttribute('data-bc-lh')).toBe('1.8');
            expect(paragraph.getAttribute('data-bc-pfs')).toBe('1.5');
            expect(paragraph.getAttribute('data-bc-sb')).toBe('6');
            expect(paragraph.getAttribute('data-bc-sa')).toBe('12');
            expect(paragraph.hasAttribute('data-bc-is')).toBe(false);
            expect(paragraph.hasAttribute('data-bc-ie')).toBe(false);
            expect(paragraph.hasAttribute('data-bc-ti')).toBe(false);
            expect(paragraph.style.lineHeight).toBe('1.8');
            expect(paragraph.style.fontSize).toBe('150%');
            expect(paragraph.style.marginTop).toBe('6pt');
            expect(paragraph.style.marginBottom).toBe('12pt');
            expect(paragraph.style.paddingInlineStart).toBe('');
            expect(paragraph.style.paddingInlineEnd).toBe('');
            expect(paragraph.style.textIndent).toBe('');
            expect(inline.getAttribute('data-bc-ff')).toBe('kai');
            expect(inline.getAttribute('data-bc-fs')).toBe('1.25');
            expect(inline.getAttribute('data-bc-ls')).toBe('0.08');
            expect(inline.style.fontFamily).toContain('Kaiti SC');
            expect(inline.style.fontSize).toBe('1.25em');
            expect(inline.style.letterSpacing).toBe('0.08em');

            const imported = await adapter.toBlockSnapshot(html);
            expect(imported.props).toEqual(expect.objectContaining({
                ff: 'serif',
                fs: 18,
                lh: 1.6,
            }));
            const importedParagraph = (imported.children as IBlockSnapshot[])[0];
            expect(importedParagraph.props).toEqual(expect.objectContaining({
                pfs: 1.5,
                lh: 1.8,
                psb: 6,
                psa: 12,
            }));
            expect(importedParagraph.children).toEqual([{
                    insert: '排版示例',
                    attributes: { 't:ff': 'kai', 't:fs': 1.25, 't:ls': 0.08 },
                }]);
        });

        it('normalizes supported legacy inline styles into compact typography', async () => {
            const root = createRootSnapshot([{
                    id: 'paragraph-legacy-typography',
                    flavour: 'paragraph',
                    nodeType: BlockNodeType.editable,
                    props: { depth: 0 },
                    meta: {},
                    children: [{
                            insert: 'Legacy',
                            attributes: {
                                's:fontFamily': 'serif',
                                's:fontSize': '1.2em',
                                's:letterSpacing': '0.05em',
                            },
                        }],
                }]);

            const html = await adapter.toHtml(root);
            const inline = new DOMParser().parseFromString(html, 'text/html')
                .querySelector('span[data-bc-ff]')!;
            expect(inline.getAttribute('data-bc-ff')).toBe('serif');
            expect(inline.getAttribute('data-bc-fs')).toBe('1.2');
            expect(inline.getAttribute('data-bc-ls')).toBe('0.05');

            const imported = await adapter.toBlockSnapshot(html);
            const paragraph = (imported.children as IBlockSnapshot[])[0];
            expect(paragraph.children).toEqual([{
                    insert: 'Legacy',
                    attributes: { 't:ff': 'serif', 't:fs': 1.2, 't:ls': 0.05 },
                }]);
        });

        it('imports only allowlisted typography from external styles', async () => {
            const html = [
                '<html><body style="font-family: Kaiti SC, KaiTi, serif; font-size: 20px; line-height: 1.7">',
                '<p style="line-height: 1.9">',
                '<span style="font-family: Kaiti SC, KaiTi, serif; font-size: 1.4em; letter-spacing: .1em">safe</span>',
                '<span style="font-family: url(javascript:bad), serif; font-size: 99em; letter-spacing: 2em">unsafe</span>',
                '</p></body></html>',
            ].join('');

            const imported = await adapter.toBlockSnapshot(html);
            expect(imported.props).toEqual(expect.objectContaining({
                ff: 'kai',
                fs: 20,
                lh: 1.7,
            }));
            const paragraph = (imported.children as IBlockSnapshot[])[0];
            expect(paragraph.props).toEqual(expect.objectContaining({ lh: 1.9 }));
            expect(paragraph.children).toEqual([
                {
                    insert: 'safe',
                    attributes: { 't:ff': 'kai', 't:fs': 1.4, 't:ls': 0.1 },
                },
                { insert: 'unsafe', attributes: {} },
            ]);
        });

        it('round-trips a safe legacy root font stack', async () => {
            const root = createRootSnapshot([
                createParagraphSnapshot('paragraph-root-legacy', 'Legacy root'),
            ]);
            root.props = { ff: 'Georgia, serif', fs: 17, lh: 1.45 };

            const html = await adapter.toHtml(root);
            const body = new DOMParser().parseFromString(html, 'text/html').body;
            expect(body.getAttribute('data-bc-ff')).toBe('Georgia, serif');
            expect(body.style.fontFamily).toBe('Georgia, serif');

            const imported = await adapter.toBlockSnapshot(html);
            expect(imported.props).toEqual(expect.objectContaining({
                ff: 'Georgia, serif',
                fs: 17,
                lh: 1.45,
            }));
        });

        it('imports root typography when body text creates a fallback paragraph', async () => {
            const imported = await adapter.toBlockSnapshot('<html><body style="font-family:KaiTi, serif;font-size:20px;line-height:1.7">Direct text</body></html>');

            expect(imported.props).toEqual(expect.objectContaining({
                ff: 'kai',
                fs: 20,
                lh: 1.7,
            }));
            const paragraph = (imported.children as IBlockSnapshot[])[0];
            expect(paragraph.children).toEqual([{ insert: 'Direct text', attributes: {} }]);
            expect(paragraph.props['lh']).toBeUndefined();
        });

        it('rejects malicious typography styles at root, block, and inline levels', async () => {
            const imported = await adapter.toBlockSnapshot([
                '<html><body style="font-family:url(javascript:root);font-size:999px;line-height:calc(1 + 1)">',
                '<p style="line-height:99">',
                '<span style="font-family:expression(alert(1));font-size:99em;letter-spacing:2em">safe text</span>',
                '</p></body></html>',
            ].join(''));

            expect(imported.props['ff']).toBeUndefined();
            expect(imported.props['fs']).toBeUndefined();
            expect(imported.props['lh']).toBeUndefined();
            const paragraph = (imported.children as IBlockSnapshot[])[0];
            expect(paragraph.props['lh']).toBeUndefined();
            expect(paragraph.children).toEqual([{ insert: 'safe text', attributes: {} }]);
        });
    });
});
