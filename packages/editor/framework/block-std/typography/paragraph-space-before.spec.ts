import { normalizeParagraphSpacing, paragraphPointsToPixels } from './core';
import { resolveNextParagraphStyle } from './paragraph-style';
import { editableBlockCreateSnapShotFn } from '../schema/block-schema';
import { native2YBlock, yBlock2Native } from '../reactive';
import { HtmlAdapter } from '../../../adapters/html-adapter/html-adapter';
import { BUNDLED_ADAPTER_REGISTRY } from '../../../editor/bundled-adapter-registry';
import { editableTypographyFromHtml } from '../../../adapters/html-adapter/typography';
import { createBlockShell, projectParagraphSiblingSpacing } from '../../../snapshot-viewer/dom/create-block-shell';
import { BlockNodeType, type IBlockSnapshot } from '../types';
import * as Y from 'yjs';

describe('浮动头部所需的段前距', () => {
    it('段前段后共用 0–240pt 校验，保持无效值语义', () => {
        for (const value of [0, 120, 200, 240])
            expect(normalizeParagraphSpacing(value)).toBe(value);
        expect(normalizeParagraphSpacing('200.1234')).toBe(200.123);
        for (const value of [-1, 240.001, NaN, Infinity, null, undefined, '', '200px']) {
            expect(normalizeParagraphSpacing(value)).toBeNull();
        }
        expect(paragraphPointsToPixels(200)).toBeCloseTo(266.667, 3);
    });

    it('200pt 首段保存重开后仍保留避让，段末回车回到普通正文', () => {
        const snapshot = editableBlockCreateSnapShotFn('paragraph')('', { psb: 200, psa: 200, nextParagraphStyle: 'body' });
        const original = new Y.Doc();
        const reopened = new Y.Doc();
        try {
            original.getMap('blocks').set(snapshot.id, native2YBlock(snapshot as never));
            Y.applyUpdate(reopened, Y.encodeStateAsUpdate(original));
            const restored = yBlock2Native(reopened.getMap('blocks').get(snapshot.id) as any);
            expect(restored.props).toEqual({ depth: 0, psb: 200, psa: 200, nextParagraphStyle: 'body' });
            expect(resolveNextParagraphStyle('paragraph', restored.props, true)).toEqual({
                flavour: 'paragraph', props: { depth: 0 }, continueTextFormat: false,
            });
            expect(resolveNextParagraphStyle('paragraph', restored.props, false).props.psb).toBe(200);
        }
        finally {
            original.destroy();
            reopened.destroy();
        }
    });

    it('HTML 往返保留 200pt 段前和段后距', async () => {
        const child = editableBlockCreateSnapShotFn('paragraph')('正文', { psb: 200, psa: 200, nextParagraphStyle: 'body' });
        const source = { id: 'root', flavour: 'root', nodeType: BlockNodeType.root, props: {}, meta: {}, children: [child] } as IBlockSnapshot;
        const adapter = new HtmlAdapter({} as any, new Map(), BUNDLED_ADAPTER_REGISTRY);
        const html = await adapter.toHtml(source);
        expect(html).toContain('margin-top: 200pt');
        expect(html).toContain('margin-bottom: 200pt');
        const restored = await adapter.toBlockSnapshot(html);
        expect((restored.children[0] as IBlockSnapshot).props).toEqual(expect.objectContaining({ psb: 200, psa: 200, nextParagraphStyle: 'body' }));
        expect(editableTypographyFromHtml({ type: 'element', tagName: 'p', children: [],
            properties: { style: 'margin-top:200pt; margin-bottom:200pt' } })).toEqual({ psb: 200, psa: 200 });
    });

    it('只读快照和相邻块投影都保留大段前距，且不重复叠加间距', () => {
        const first = editableBlockCreateSnapShotFn('paragraph')('', { psb: 200, psa: 200 }) as IBlockSnapshot;
        const second = editableBlockCreateSnapShotFn('paragraph')('正文', { psb: 240 }) as IBlockSnapshot;
        const nodes = [first, second].map(createBlockShell);
        projectParagraphSiblingSpacing([first, second], nodes);
        expect(nodes[0].style.getPropertyValue('--bc-block-leading-sb')).toBe('200pt');
        expect(nodes[0].style.getPropertyValue('--bc-next-block-sb')).toBe('240pt');
        expect(nodes[0].style.getPropertyValue('--bc-block-sa')).toBe('200pt');
        expect(nodes[1].style.getPropertyValue('--bc-block-leading-sb')).toBe('');
    });
});
