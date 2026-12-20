import { ObjectGroupBlockSchema } from './index';

describe('ObjectGroupBlockSchema', () => {
    it('normalizes fixed geometry and lets the group move between flow and absolute layout', () => {
        const snapshot = ObjectGroupBlockSchema.createSnapshot({
            width: 420,
            height: 180,
        });

        expect(snapshot.props).toEqual({ width: 420, height: 180 });
        expect(snapshot.children).toEqual([]);
        expect(ObjectGroupBlockSchema.metadata.hideInInsertMenu).toBe(true);
        expect(ObjectGroupBlockSchema.metadata.placement?.modes)
            .toEqual(['relative', 'absolute']);
        // 75498cef 改为显式允许成员白名单（includeChildren），禁止嵌套 object-group。
        expect(ObjectGroupBlockSchema.metadata.includeChildren).toContain('shape');
        expect(ObjectGroupBlockSchema.metadata.includeChildren).not.toContain('object-group');
        expect(ObjectGroupBlockSchema.metadata.virtualization?.estimateHeight?.({
            props: snapshot.props,
        } as any)).toBe(180);
    });
});
