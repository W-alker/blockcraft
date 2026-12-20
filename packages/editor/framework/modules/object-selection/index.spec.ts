import { BehaviorSubject, Subject } from 'rxjs';
import { ObjectSelectionController } from './index';

describe('ObjectSelectionController', () => {
    const controllers: ObjectSelectionController[] = [];
    afterEach(() => controllers.splice(0).forEach(controller => controller.destroy()));
    function harness(proseCount = 1) {
        const nodes = new Map<string, {
            flavour: string;
            parent: string | null;
            children: string[];
            props: Record<string, unknown>;
        }>();
        const add = (id: string, flavour: string, parent: string | null, props: Record<string, unknown> = {}) => {
            nodes.set(id, { flavour, parent, children: [], props });
            if (parent)
                nodes.get(parent)!.children.push(id);
        };
        add('root', 'root', null);
        for (let i = 0; i < proseCount; i++)
            add(`p${i}`, 'paragraph', 'root');
        add('plane', 'placement-layout', 'root');
        add('a', 'shape', 'plane', { name: '背景', placementLayer: 'under' });
        add('b', 'image', 'plane');
        add('group', 'object-group', 'plane');
        add('child', 'shape', 'group');
        const changes = new BehaviorSubject<any>(null);
        const model = {
            structureChange$: new Subject<void>(), contentChange$: new Subject<any>(),
            exists: (id: string) => nodes.has(id),
            getFlavour: (id: string) => nodes.get(id)?.flavour,
            getProps: vi.fn().mockName('getProps').mockImplementation((id: string) => nodes.get(id)?.props),
            getPrimitiveProp: vi.fn().mockName('scalar').mockImplementation((id: string, key: string) => nodes.get(id)?.props[key]),
            getChildrenIds: vi.fn().mockName('children').mockImplementation((id: string) => nodes.get(id)?.children ?? []),
            getParentId: (id: string) => nodes.get(id)?.parent ?? null,
            indexInParent: (id: string) => { const n = nodes.get(id); return n?.parent ? nodes.get(n.parent)!.children.indexOf(id) : -1; },
            getPath: (id: string) => { if (!nodes.has(id))
                return null; const path: string[] = []; let n: string | null = id; while (n) {
                path.unshift(n);
                n = nodes.get(n)?.parent ?? null;
            } return path; },
        };
        const doc: any = {
            rootId: 'root', isInitialized: true, model, onDestroy$: new Subject<void>(), afterInit$: new BehaviorSubject({ id: 'root' }),
            schemas: { get: (flavour: string) => ({ metadata: { label: flavour, icon: 'bc_icon bc_tuxing', ...(['shape', 'image', 'object-group'].includes(flavour) ? { placement: { modes: ['relative', 'absolute'] } } : {}) } }) },
            selection: {
                get value() { return changes.value; }, selectionChange$: changes,
                selectBlock: vi.fn().mockName('selectBlock').mockImplementation((id: string) => changes.next({ anchor: { type: 'selected', blockId: id }, head: { type: 'selected', blockId: id } })),
                replay: vi.fn().mockName('replay').mockImplementation((s: any) => changes.next(s)),
                blur: vi.fn().mockName('blur').mockImplementation(() => changes.next(null)), scrollSelectionIntoView: vi.fn().mockName('reveal'),
            },
            placement: { getAbsoluteObjectSelectionIds: (s: any) => s.anchor.type === 'boundary' ? nodes.get(s.anchor.blockId)!.children.slice(s.anchor.index, s.head.index) : null },
            virtualization: { enabled: false, scrollToBlock: vi.fn().mockName('scrollToBlock').mockResolvedValue(true) },
            getBlockById: vi.fn().mockName('getBlockById').mockImplementation(() => {
                throw new Error('directory must not mount components');
            }),
        };
        const create = (options = {}) => { const c = new ObjectSelectionController(doc, options); controllers.push(c); return c; };
        return { nodes, model, doc, changes, create, add };
    }
    it('安装与一万段正文选区变化均不建立目录或物化组件', () => {
        const h = harness(10000), c = h.create();
        for (let i = 0; i < 100; i++)
            h.changes.next({ anchor: { type: 'text', blockId: 'p0' }, head: { type: 'text', blockId: 'p0' } });
        expect(c.selectedIds).toEqual([]);
        expect(h.model.getChildrenIds).not.toHaveBeenCalled();
        expect(h.model.getProps).not.toHaveBeenCalled();
        expect(h.doc.getBlockById).not.toHaveBeenCalled();
    });
    it('目录按模型构建、缓存且保留组合层级和衬底信息', () => {
        const h = harness(), c = h.create(), objects = c.objects;
        expect(objects.map(item => item.id)).toEqual(['a', 'b', 'group', 'child']);
        expect(objects[0]!.layer).toBe('under');
        expect(objects[3]!.parentObjectId).toBe('group');
        expect(objects[3]!.depth).toBe(1);
        const calls = vi.mocked(h.model.getChildrenIds).mock.calls.length;
        expect(c.objects).toBe(objects);
        expect(vi.mocked(h.model.getChildrenIds).mock.calls.length).toBe(calls);
        expect(Object.isFrozen(objects)).toBe(true);
        expect(h.doc.getBlockById).not.toHaveBeenCalled();
    });
    it('普通文字事务不重建目录；对象属性只刷新一个条目且不发布无变化目录', async () => {
        const h = harness(), c = h.create(), seen: any[] = [];
        c.watchObjects().subscribe(items => seen.push(items));
        h.model.getChildrenIds.mockClear();
        h.model.getProps.mockClear();
        h.model.getPrimitiveProp.mockClear();
        h.model.contentChange$.next({ blockIds: ['p0'], kinds: ['text'] });
        h.nodes.get('a')!.props['position'] = '50 60';
        h.model.contentChange$.next({ blockIds: ['a'], kinds: ['props'] });
        await Promise.resolve();
        expect(seen.length).toBe(1);
        expect(h.model.getProps).not.toHaveBeenCalled();
        expect(vi.mocked(h.model.getPrimitiveProp).mock.calls).toEqual([['a', 'name'], ['a', 'title'], ['a', 'placementLayer']]);
        expect(h.model.getChildrenIds).not.toHaveBeenCalled();
        h.nodes.get('a')!.props['name'] = '新名称';
        h.model.contentChange$.next({ blockIds: ['a'], kinds: ['props'] });
        await Promise.resolve();
        expect(seen.length).toBe(2);
        expect(seen[1][0].label).toBe('新名称');
    });
    it('无人订阅时不主动更新；结构失效与同步查询不会吞掉已排队通知', async () => {
        const h = harness(), c = h.create(), seen: any[] = [];
        const sub = c.watchObjects().subscribe(items => seen.push(items));
        h.add('new', 'shape', 'plane');
        h.model.structureChange$.next();
        expect(c.objects.length).toBe(5);
        await Promise.resolve();
        expect(seen.length).toBe(2);
        sub.unsubscribe();
        h.model.getChildrenIds.mockClear();
        h.add('later', 'shape', 'plane');
        h.model.structureChange$.next();
        await Promise.resolve();
        expect(h.model.getChildrenIds).not.toHaveBeenCalled();
        expect(c.objects.length).toBe(6);
    });
    it('命令复用实际选区，同步外部选择，明确拒绝不连续与跨父级集合', () => {
        const h = harness(), c = h.create();
        expect(c.select('a').ok).toBe(true);
        expect(c.selectedIds).toEqual(['a']);
        expect(c.selectMany(['a', 'b']).ok).toBe(true);
        expect(c.selectedIds).toEqual(['a', 'b']);
        const before = h.changes.value;
        expect(c.selectMany(['a', 'group'])).toEqual({ ok: false, reason: 'unsupported-range' });
        expect(c.selectMany(['a', 'child'])).toEqual({ ok: false, reason: 'unsupported-range' });
        expect(h.changes.value).toBe(before);
        h.doc.selection.selectBlock('child');
        expect(c.selectedIds).toEqual(['child']);
        c.clear();
        expect(c.selectedIds).toEqual([]);
    });
    it('作用域排除其他对象，移除和删除后的命令不会选中失效 ID', () => {
        const h = harness(), c = h.create({ scopeId: 'group' });
        expect(c.select('a')).toEqual({ ok: false, reason: 'outside-scope' });
        expect(c.select('child').ok).toBe(true);
        h.nodes.delete('child');
        h.nodes.get('group')!.children = [];
        h.model.structureChange$.next();
        expect(c.selectedIds).toEqual([]);
        expect(c.select('child')).toEqual({ ok: false, reason: 'unavailable' });
        expect(c.setScope('missing')).toBe(false);
        expect(c.scopeId).toBe('group');
    });
    it('遍历复用缓存，不重复遍历模型；可选择展开组合成员或不循环', () => {
        const h = harness(), c = h.create();
        c.objects;
        h.model.getChildrenIds.mockClear();
        c.select('a');
        expect(c.navigate('next').ok).toBe(true);
        expect(c.selectedIds).toEqual(['b']);
        c.navigate('next');
        expect(c.selectedIds).toEqual(['group']);
        c.navigate('next', { includeGroupMembers: true });
        expect(c.selectedIds).toEqual(['child']);
        expect(c.navigate('next', { includeGroupMembers: true, wrap: false })).toEqual({ ok: false, reason: 'empty' });
        c.navigate('next');
        expect(c.selectedIds).toEqual(['a']);
        expect(h.model.getChildrenIds).not.toHaveBeenCalled();
    });
    it('定位只请求目标，非虚拟模式继续使用原有选区滚动；销毁幂等且关闭通知', async () => {
        const h = harness(), c = h.create();
        expect(await c.locate('b')).toBe(true);
        expect(h.doc.selection.scrollSelectionIntoView).toHaveBeenCalledTimes(1);
        h.doc.virtualization.enabled = true;
        expect(await c.locate('a')).toBe(true);
        expect(h.doc.virtualization.scrollToBlock).toHaveBeenCalledTimes(1);
        expect(h.doc.virtualization.scrollToBlock).toHaveBeenCalledWith('a');
        let complete = false;
        c.watchObjects().subscribe({ complete: () => complete = true });
        c.destroy();
        c.destroy();
        expect(complete).toBe(true);
        expect(c.select('a')).toEqual({ ok: false, reason: 'unavailable' });
    });
});
