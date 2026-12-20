import { inlineTypographyToHtmlProperties } from './typography';
import { HtmlAdapter } from './html-adapter';
import { BUNDLED_ADAPTER_REGISTRY } from '../../editor/bundled-adapter-registry';
import { BlockNodeType, type IBlockSnapshot } from '../../framework';
import { ShapeBlockSchema } from '../../blocks/shape-block';

const fills = [
    { type: 'none' }, { type: 'solid', color: '#E5484D', opacity: 0.4 },
    { type: 'linear-gradient', opacity: 0.5, angle: 90, stops: [
            { color: '#123456', offset: 0, opacity: 1 }, { color: '#654321', offset: 1, opacity: 0.5 },
        ] },
];

describe('character fill HTML roundtrip', () => {
    it('normalizes an explicit color before adding export CSS declarations', () => {
        const properties = inlineTypographyToHtmlProperties({ 't:fill': JSON.stringify(fills[1]), 's:color': 'red;position:fixed' });
        expect(properties?.['style']).not.toContain('position:fixed');
    });
    for (const fill of fills)
        it(`preserves ${fill.type} inside rich shape text`, async () => {
            const adapter = new HtmlAdapter({} as any, new Map(), BUNDLED_ADAPTER_REGISTRY);
            const shape = ShapeBlockSchema.createSnapshot('rectangle', [
                { insert: '填充', attributes: { 't:fill': JSON.stringify(fill), 'a:bold': true, 't:px': 28 } },
                { insert: '默认', attributes: {} },
            ]);
            const source: IBlockSnapshot = { id: 'root', flavour: 'root', nodeType: BlockNodeType.root,
                props: {}, meta: {}, children: [shape] };
            const html = await adapter.toHtml(source);
            expect(html).toContain('data-bc-text-fill=');
            const restored = await adapter.toBlockSnapshot(html);
            expect(((restored.children[0] as IBlockSnapshot).children[0] as IBlockSnapshot).children)
                .toEqual((shape.children[0] as IBlockSnapshot).children);
        });
});
