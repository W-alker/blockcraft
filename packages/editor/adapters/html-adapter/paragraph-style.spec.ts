import { HtmlAdapter } from './html-adapter';
import { BUNDLED_ADAPTER_REGISTRY } from '../../editor/bundled-adapter-registry';
import { BlockNodeType, type IBlockSnapshot } from '../../framework';
import { editableTypographyFromHtml, editableTypographyToHtmlProperties } from './typography';

describe('段落标记格式序列化', () => {
    const props = { depth: 0, pfs: 1.5, lh: 2, psb: 6, psa: 12, fli: 2.5,
        textDefaults: { 't:px': 24, 't:ff': 'times', 'a:bold': true }, nextParagraphStyle: 'same' };
    const source: IBlockSnapshot = { id: 'root', flavour: 'root', nodeType: BlockNodeType.root,
        props: {}, meta: {}, children: [{ id: 'p', flavour: 'paragraph', nodeType: BlockNodeType.editable,
                props, meta: {}, children: [] }] };

    it('空段落的 HTML 往返不丢默认字符格式或重复字号倍率', async () => {
        const adapter = new HtmlAdapter({} as any, new Map(), BUNDLED_ADAPTER_REGISTRY);
        const html = await adapter.toHtml(source);
        const imported = await adapter.toBlockSnapshot(html);
        expect((imported.children[0] as IBlockSnapshot).props).toEqual(expect.objectContaining(props));
        expect((imported.children[0] as IBlockSnapshot).props['fs']).toBeUndefined();
    });

    it('忽略外部 HTML 中损坏的格式元数据', () => {
        expect(editableTypographyFromHtml({ type: 'element', tagName: 'p', children: [],
            properties: { dataBcTextDefaults: '{broken', dataBcNextStyle: 'invalid' } })).toEqual({});
    });

    it('识别外部字符缩进，忽略悬挂、无效单位与代码块/列表项缩进', () => {
        const element = (style: string, tagName = 'p') => ({ type: 'element' as const, tagName, children: [], properties: { style } });
        expect(editableTypographyFromHtml(element('text-indent:2.5em')).fli).toBe(2.5);
        expect(editableTypographyFromHtml(element('mso-char-indent-count:2; text-indent:21pt')).fli).toBe(2);
        for (const style of ['text-indent:-2em', 'text-indent:2ch', 'text-indent:var(--x)', 'text-indent:999em']) {
            expect(editableTypographyFromHtml(element(style)).fli).toBeUndefined();
        }
        expect(editableTypographyFromHtml(element('text-indent:2em', 'pre')).fli).toBeUndefined();
        expect(editableTypographyFromHtml(element('text-indent:2em', 'li')).fli).toBeUndefined();
    });

    const indentExcludedFlavours = new Set(['bullet', 'ordered', 'todo', 'code']);
    for (const [flavour, tag, extra] of [
        ['paragraph', 'p', {}], ['paragraph', 'h2', { heading: 2 }],
        ['blockquote', 'blockquote', {}], ['bullet', 'li', {}],
        ['ordered', 'li', {}], ['todo', 'li', {}], ['code', 'pre', { lang: 'PlainText' }],
    ] as const) {
        it(`保留 ${flavour}/${tag} 的层级与内容，仅支持首行缩进的块往返 fli`, async () => {
            const adapter = new HtmlAdapter({} as any, new Map(), BUNDLED_ADAPTER_REGISTRY);
            const snapshot: IBlockSnapshot = { ...source, children: [{
                        id: 'indented', flavour, nodeType: BlockNodeType.editable,
                        props: { depth: 2, fli: 2.5, ...extra }, meta: {}, children: [{ insert: '缩进内容' }],
                    }] };
            const before = JSON.stringify(snapshot);
            const html = await adapter.toHtml(snapshot);
            const host = document.createElement('div');
            host.innerHTML = html;
            document.body.appendChild(host);
            try {
                const element = host.querySelector(tag)!;
                expect(getComputedStyle(element).marginLeft).toBe('64px');
                expect(element.textContent).toContain('缩进内容');
                expect(element.getAttribute('data-bc-depth')).toBe('2');
                if (indentExcludedFlavours.has(flavour)) {
                    expect(element.getAttribute('data-bc-fli')).toBeNull();
                    expect(element.getAttribute('style') ?? '').not.toContain('text-indent');
                }
            }
            finally {
                host.remove();
            }
            const restored = await adapter.toBlockSnapshot(html);
            const block = restored.children[0] as IBlockSnapshot;
            expect(block.props['depth']).toBe(2);
            expect(block.props['fli']).toBe(indentExcludedFlavours.has(flavour) ? undefined : 2.5);
            expect(JSON.stringify(snapshot)).toBe(before);
        });
    }

    it('HTML 不再导入或导出段落方向，仍保留对齐和首行缩进', () => {
        const element = (dir: string, style = '', tagName = 'p') => ({
            type: 'element' as const, tagName, children: [], properties: { dir, style },
        });
        for (const dir of ['rtl', 'ltr', 'RTL', 'auto', 'broken', '']) {
            expect(editableTypographyFromHtml(element(dir, 'direction: rtl; text-align: right; text-indent: 2em')))
                .toEqual({ textAlign: 'right', fli: 2 });
        }
        const exported = editableTypographyToHtmlProperties({ dir: 'rtl', textAlign: 'right', fli: 2 });
        expect(exported['dir']).toBeUndefined();
        expect(exported['style']).not.toContain('direction');
        expect(exported['style']).not.toContain('unicode-bidi');
        expect(exported['style']).toContain('text-align: right');
        expect(exported['style']).toContain('text-indent: 2em');
    });

    it('忽略非法缩进元数据，不把外部 margin 擅自转换为层级', () => {
        for (const dataBcDepth of ['-1', '1.5', 'Infinity', 'broken', '']) {
            expect(editableTypographyFromHtml({ type: 'element', tagName: 'p', children: [],
                properties: { dataBcDepth, style: 'margin-left:64px' } })['depth']).toBeUndefined();
        }
    });
});
