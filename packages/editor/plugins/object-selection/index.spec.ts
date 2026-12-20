import { BehaviorSubject, Subject } from 'rxjs';
import { ObjectSelectionPlugin, type ObjectSelectionPluginOptions } from './index';

describe('ObjectSelectionPlugin', () => {
    const cleanups: Array<() => void> = [];
    afterEach(() => cleanups.splice(0).forEach(cleanup => cleanup()));
    function harness(options: ObjectSelectionPluginOptions = {}) {
        const root = document.createElement('div');
        root.tabIndex = 0;
        root.innerHTML = '<p data-block-id="p">正文</p><div data-block-id="a"></div><div data-block-id="b"></div><input aria-label="原生输入">';
        document.body.append(root);
        const nodes = new Map([
            ['root', { flavour: 'root', parent: null, children: ['p', 'plane'] }], ['p', { flavour: 'paragraph', parent: 'root', children: [] }],
            ['plane', { flavour: 'placement-layout', parent: 'root', children: ['a', 'b'] }], ['a', { flavour: 'shape', parent: 'plane', children: [] }], ['b', { flavour: 'shape', parent: 'plane', children: [] }],
        ]);
        const changes = new BehaviorSubject<any>(null);
        let handler: ((ctx: any) => unknown) | undefined;
        const remove = vi.fn().mockName('removeTab');
        const doc: any = { rootId: 'root', root: { id: 'root', hostElement: root }, isInitialized: true, isReadonly: false,
            afterInit$: new BehaviorSubject({ id: 'root', hostElement: root }), readonlySwitch$: new BehaviorSubject(false), onDestroy$: new Subject(),
            ngZone: { runOutsideAngular: (fn: () => void) => fn() }, config: { scrollContainer: root },
            model: { structureChange$: new Subject(), contentChange$: new Subject(), exists: (id: string) => nodes.has(id), getFlavour: (id: string) => nodes.get(id)?.flavour,
                getChildrenIds: (id: string) => nodes.get(id)?.children ?? [], getParentId: (id: string) => nodes.get(id)?.parent ?? null, indexInParent: (id: string) => id === 'a' ? 0 : 1,
                getPath: (id: string) => id === 'a' || id === 'b' ? ['root', 'plane', id] : nodes.has(id) ? ['root', id] : null, getProps: () => ({}), getPrimitiveProp: () => undefined },
            schemas: { get: (flavour: string) => ({ metadata: { label: flavour, ...(flavour === 'shape' ? { placement: { modes: ['absolute'] } } : {}) } }) },
            selection: { get value() { return changes.value; }, selectionChange$: changes,
                selectBlock: vi.fn().mockName('select').mockImplementation((id: string) => changes.next({ anchor: { type: 'selected', blockId: id }, head: { type: 'selected', blockId: id } })),
                replay: vi.fn().mockName('replay').mockImplementation((value: any) => changes.next(value)), blur: vi.fn().mockName('blur').mockImplementation(() => changes.next(null)) },
            event: { status: { isComposing: false }, bindHotkey: vi.fn().mockName('bindTab').mockImplementation((_binding: any, fn: (ctx: any) => unknown) => { handler = fn; return remove; }) },
            placement: { state: 'idle', getAbsoluteObjectSelectionIds: (s: any) => s.anchor.type === 'boundary' ? ['a', 'b'] : null }, dragController: { state: 'idle' },
            vm: { isMounted: (id: string) => id !== 'b' }, getBlockById: vi.fn().mockName('getBlock').mockImplementation((id: string) => ({ id, hostElement: root.querySelector(`[data-block-id="${id}"]`) })),
        };
        const elements = new Map(['a', 'b'].map(id => [id, root.querySelector(`[data-block-id="${id}"]`)!]));
        vi.spyOn(root, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 600, 600));
        const reads = vi.spyOn(elements.get('a')!, 'getBoundingClientRect').mockReturnValue(new DOMRect(20, 20, 80, 60));
        vi.spyOn(root, 'setPointerCapture').mockImplementation(() => {
        });
        vi.spyOn(root, 'hasPointerCapture').mockReturnValue(false);
        const plugin = new ObjectSelectionPlugin(options);
        (plugin as any).doc = doc;
        plugin.init();
        const down = (x = 30, y = 30) => root.querySelector('p')!.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, cancelable: true, pointerId: 1, isPrimary: true, button: 0, clientX: x, clientY: y }));
        const up = (x = 30, y = 30) => root.dispatchEvent(new PointerEvent('pointerup', { bubbles: true, cancelable: true, pointerId: 1, isPrimary: true, button: 0, clientX: x, clientY: y }));
        cleanups.push(() => { plugin.destroy(); root.remove(); });
        return { plugin, root, doc, changes, reads, down, up, remove, tab: (event: KeyboardEvent) => { const ctx = { get: () => ({ raw: event }), preventDefault: vi.fn().mockName('preventDefault') }; return { result: handler?.(ctx), ctx }; } };
    }
    it('普通模式不测量对象，不安装活跃指针捕获，不影响正文手势', () => {
        const h = harness();
        expect(h.plugin.mode).toBe('normal');
        expect(h.down()).toBe(true);
        expect(h.reads).not.toHaveBeenCalled();
        expect(h.doc.getBlockById).not.toHaveBeenCalled();
    });
    it('默认 Tab 只消费对象上下文，原生输入、正文和 IME 均放行', () => {
        const h = harness();
        const target = h.root.querySelector('p')!;
        const event = new KeyboardEvent('keydown', { key: 'Tab' });
        Object.defineProperty(event, 'target', { value: target });
        expect(h.tab(event).result).toBeUndefined();
        h.plugin.objects.select('a');
        expect(h.tab(event).result).toBe(true);
        expect(h.plugin.objects.selectedIds).toEqual(['b']);
        const inputEvent = new KeyboardEvent('keydown', { key: 'Tab' });
        Object.defineProperty(inputEvent, 'target', { value: h.root.querySelector('input') });
        expect(h.tab(inputEvent).result).toBeUndefined();
        h.doc.event.status.isComposing = true;
        expect(h.tab(event).result).toBeUndefined();
    });
    it('Tab 可以关闭或替换；事件只有在插件确认消费时阻止默认行为', () => {
        const disabled = harness({ tab: false });
        expect(disabled.doc.event.bindHotkey).not.toHaveBeenCalled();
        const custom = vi.fn().mockName('customTab').mockReturnValue(false), h = harness({ tab: custom });
        h.plugin.objects.select('a');
        const event = new KeyboardEvent('keydown', { key: 'Tab' });
        Object.defineProperty(event, 'target', { value: h.root });
        expect(h.tab(event).ctx.preventDefault).not.toHaveBeenCalled();
        expect(custom).toHaveBeenCalledTimes(1);
        custom.mockReturnValue(true);
        expect(h.tab(event).result).toBe(true);
    });
    it('只在显式模式手势开始测量已挂载对象一次；移动事件不重新测量', () => {
        const h = harness();
        expect(h.plugin.setMode('objects')).toBe(true);
        expect(h.down()).toBe(false);
        expect(h.reads).toHaveBeenCalledTimes(1);
        expect(h.doc.getBlockById).toHaveBeenCalledTimes(1);
        for (let i = 0; i < 50; i++)
            h.root.dispatchEvent(new PointerEvent('pointermove', { bubbles: true, cancelable: true, pointerId: 1, clientX: 40 + i, clientY: 70 }));
        expect(h.reads).toHaveBeenCalledTimes(1);
        h.up(110, 100);
        expect(h.reads).toHaveBeenCalledTimes(1);
    });
    it('取消/滚动/只读/失焦/销毁不提交手势且清理模式监听', () => {
        const h = harness();
        h.plugin.setMode('objects');
        h.down();
        window.dispatchEvent(new Event('scroll'));
        h.up();
        expect(h.doc.selection.selectBlock).not.toHaveBeenCalled();
        h.down();
        h.doc.readonlySwitch$.next(true);
        h.up();
        expect(h.plugin.mode).toBe('normal');
        expect(h.doc.selection.selectBlock).not.toHaveBeenCalled();
        h.doc.readonlySwitch$.next(false);
        h.plugin.setMode('objects');
        window.dispatchEvent(new Event('blur'));
        expect(h.plugin.mode).toBe('normal');
        h.plugin.setMode('objects');
        h.plugin.destroy();
        h.reads.mockClear();
        h.down();
        expect(h.reads).not.toHaveBeenCalled();
        expect(h.remove).toHaveBeenCalled();
        expect(h.root.hasAttribute('data-bc-object-selection-mode')).toBe(false);
    });
    it('宿主按钮与编辑器内部的焦点切换保持模式，仅真正窗口失焦退出', () => {
        const h = harness(), button = document.createElement('button');
        document.body.append(button);
        cleanups.push(() => button.remove());
        h.plugin.setMode('objects');
        button.dispatchEvent(new FocusEvent('blur', { relatedTarget: h.root }));
        expect(h.plugin.mode).toBe('objects');
        h.root.querySelector('input')!.dispatchEvent(new FocusEvent('blur', { relatedTarget: h.root }));
        expect(h.plugin.mode).toBe('objects');
        window.dispatchEvent(new FocusEvent('blur'));
        expect(h.plugin.mode).toBe('normal');
    });
    it('原生 dialog 上层中的文字不拾取其下方对象', () => {
        const h = harness(), dialog = document.createElement('dialog');
        dialog.setAttribute('open', '');
        dialog.innerHTML = '<p>展开内容</p>';
        h.root.append(dialog);
        h.plugin.setMode('objects');
        dialog.firstElementChild!.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, cancelable: true, pointerId: 1, isPrimary: true, button: 0, clientX: 30, clientY: 30 }));
        h.up();
        expect(h.doc.selection.selectBlock).not.toHaveBeenCalled();
        expect(h.reads).not.toHaveBeenCalled();
    });
});
