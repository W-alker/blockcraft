import { Subject } from 'rxjs';
import { MaterialToolbarPlugin } from '.';

function withClock(run: () => void) {
    vi.useFakeTimers();
    vi.setSystemTime(new Date());
    try {
        run();
    }
    finally {
        vi.useRealTimers();
    }
}

type MaterialFlavour = 'date-card' | 'weather' | 'person-card';
interface FixtureBlock {
    id: string;
    flavour: MaterialFlavour;
    hostElement: HTMLElement;
    isReadonly: boolean;
}
interface FixtureSelection {
    anchor: {
        blockId: string;
        type: 'selected';
    };
    head: {
        blockId: string;
        type: 'selected';
    };
    commonParent: string;
    isInSameBlock: boolean;
    firstBlock: FixtureBlock;
}

describe('MaterialToolbarPlugin selection lifecycle', () => {
    function setup(flavour: MaterialFlavour = 'date-card') {
        const owner = document.implementation.createHTMLDocument('material toolbar');
        const root = owner.createElement('div');
        owner.body.append(root);
        const createBlock = (id: string, kind: MaterialFlavour): FixtureBlock => {
            const hostElement = owner.createElement('div');
            hostElement.dataset['blockId'] = id;
            hostElement.append(owner.createElement('span'));
            root.append(hostElement);
            return { id, flavour: kind, hostElement, isReadonly: false };
        };
        const first = createBlock('first', flavour);
        const second = createBlock('second', 'weather');
        const live = new Map([[first.id, first], [second.id, second]]);
        const outside = owner.createElement('button');
        owner.body.append(outside);
        const selectionChange$ = new Subject<FixtureSelection | null>();
        const readonly$ = new Subject<boolean>();
        const stateChange$ = new Subject<void>();
        const policyChanges$ = new Subject<void>();
        const releasePresentation = vi.fn().mockName('release presentation');
        const selection = {
            value: null as FixtureSelection | null,
            selectionChange$,
            blur: vi.fn().mockName('blur'),
            retainPresentation: vi.fn().mockName('retain presentation').mockReturnValue(releasePresentation),
        };
        const clearSelection = () => {
            selection.value = null;
            selectionChange$.next(null);
        };
        selection.blur.mockImplementation(clearSelection);
        const choose = (block: FixtureBlock) => {
            selection.value = {
                anchor: { blockId: block.id, type: 'selected' },
                head: { blockId: block.id, type: 'selected' },
                commonParent: block.id, isInSameBlock: true, firstBlock: block,
            };
            selectionChange$.next(selection.value);
        };
        // 模拟同一次指针事件中，选区先更新，物料插件的外部点击监听随后执行。
        const selectFromPointer = (event: Event) => {
            if (!(event.target instanceof Node))
                return;
            const block = [first, second].find(candidate => candidate.hostElement.contains(event.target as Node));
            if (block && selection.value?.firstBlock !== block)
                choose(block);
        };
        owner.addEventListener('pointerdown', selectFromPointer, true);
        const policy = { enabled: true };
        const doc = {
            root: { hostElement: root }, selection, isReadonly: false,
            model: { exists: (id: string) => live.has(id) },
            getBlockById: (id: string) => live.get(id),
            interaction: { get: () => policy, policyChanges$ },
            readonlyManager: { stateChange$ },
            placement: { isInObjectGroup: () => false },
            subscribeReadonlyChange: (callback: (readonly: boolean) => void) => readonly$.subscribe(callback),
        };
        const plugin = new MaterialToolbarPlugin();
        Object.assign(plugin, { doc });
        const overlayElement = owner.createElement('div');
        const overlayControl = owner.createElement('input');
        overlayElement.append(overlayControl);
        const overlay = {
            overlayElement,
            dispose: vi.fn().mockName('dispose').mockImplementation(() => overlayElement.remove()),
        };
        const open = vi.spyOn(plugin as any, 'open').mockImplementation(((block: FixtureBlock) => {
            owner.body.append(overlayElement);
            Object.assign(plugin, { active: block, overlay });
        }) as any);
        plugin.init();
        const press = (target: Element) => target.dispatchEvent(new PointerEvent('pointerdown', {
            button: 0, isPrimary: true, bubbles: true, cancelable: true,
        }));
        const focus = (target: Element) => target.dispatchEvent(new FocusEvent('focusin', { bubbles: true }));
        return {
            plugin, doc, first, second, live, outside, choose, clearSelection, press, focus, open, readonly$,
            overlay, overlayControl, releasePresentation,
            selectionChange$, policy, policyChanges$, stateChange$,
            destroy: () => {
                plugin.destroy();
                owner.removeEventListener('pointerdown', selectFromPointer, true);
                root.remove();
                outside.remove();
            },
        };
    }

    it('仅模型整块选区变化即可触发打开，不需要任何指针事件', () => withClock(() => {
        const h = setup();
        try {
            h.choose(h.first);
            vi.advanceTimersByTime(119);
            expect(h.open).not.toHaveBeenCalled();
            vi.advanceTimersByTime(1);
            expect(h.open).toHaveBeenCalledTimes(1);
            expect(h.open).toHaveBeenCalledWith(h.first);
        }
        finally {
            h.destroy();
        }
    }));

    it('等待期间清空模型选区会取消打开，不需要外部点击', () => withClock(() => {
        const h = setup();
        try {
            h.choose(h.first);
            vi.advanceTimersByTime(60);
            h.clearSelection();
            vi.advanceTimersByTime(120);
            expect(h.open).not.toHaveBeenCalled();
        }
        finally {
            h.destroy();
        }
    }));

    for (const flavour of ['date-card', 'weather', 'person-card'] as const) {
        it(`${flavour} 的同次 pointerdown 不取消刚安排的打开`, () => withClock(() => {
            const h = setup(flavour);
            try {
                h.press(h.first.hostElement.firstElementChild!);
                vi.advanceTimersByTime(119);
                expect(h.open).not.toHaveBeenCalled();
                vi.advanceTimersByTime(1);
                expect(h.open).toHaveBeenCalledTimes(1);
                expect(h.open).toHaveBeenCalledWith(h.first);
            }
            finally {
                h.destroy();
            }
        }));
    }

    it('模型选区未改变时外部点击不取消原定的 120ms 打开', () => withClock(() => {
        const h = setup();
        try {
            h.choose(h.first);
            vi.advanceTimersByTime(60);
            h.press(h.outside);
            expect(h.doc.selection.value?.firstBlock).toBe(h.first);
            vi.advanceTimersByTime(59);
            expect(h.open).not.toHaveBeenCalled();
            vi.advanceTimersByTime(1);
            expect(h.open).toHaveBeenCalledTimes(1);
            expect(h.open).toHaveBeenCalledWith(h.first);
        }
        finally {
            h.destroy();
        }
    }));

    it('模型选区仍有效时外部 focusin 不取消等待，也不关闭已打开的工具栏', () => withClock(() => {
        const h = setup();
        try {
            h.choose(h.first);
            vi.advanceTimersByTime(60);
            h.focus(h.outside);
            vi.advanceTimersByTime(60);
            expect(h.open).toHaveBeenCalledTimes(1);
            expect(h.open).toHaveBeenCalledWith(h.first);
            h.focus(h.outside);
            expect(h.overlay.dispose).not.toHaveBeenCalled();
            expect(h.doc.selection.value?.firstBlock).toBe(h.first);
            expect(h.doc.selection.blur).not.toHaveBeenCalled();
        }
        finally {
            h.destroy();
        }
    }));

    it('模型选区仍有效时外部 pointerdown 不关闭已打开的工具栏', () => withClock(() => {
        const h = setup();
        try {
            h.choose(h.first);
            vi.advanceTimersByTime(120);
            h.press(h.outside);
            expect(h.overlay.dispose).not.toHaveBeenCalled();
            expect(h.doc.selection.value?.firstBlock).toBe(h.first);
        }
        finally {
            h.destroy();
        }
    }));

    it('没有浮层接管时清空模型选区会立即关闭已打开的工具栏', () => withClock(() => {
        const h = setup();
        try {
            h.choose(h.first);
            vi.advanceTimersByTime(120);
            h.clearSelection();
            expect(h.overlay.dispose).toHaveBeenCalledTimes(1);
            expect(h.doc.selection.retainPresentation).not.toHaveBeenCalled();
            vi.advanceTimersByTime(120);
            expect(h.open).toHaveBeenCalledTimes(1);
        }
        finally {
            h.destroy();
        }
    }));

    it('模型选区移到另一物料块时立即关闭旧工具栏，再为新选区延迟打开', () => withClock(() => {
        const h = setup();
        try {
            h.choose(h.first);
            vi.advanceTimersByTime(120);
            h.choose(h.second);
            expect(h.overlay.dispose).toHaveBeenCalledTimes(1);
            vi.advanceTimersByTime(119);
            expect(h.open).toHaveBeenCalledTimes(1);
            vi.advanceTimersByTime(1);
            expect(h.open).toHaveBeenCalledTimes(2);
            expect(vi.mocked(h.open).mock.lastCall).toEqual([h.second]);
        }
        finally {
            h.destroy();
        }
    }));

    for (const entry of ['pointer', 'focus'] as const) {
        for (const exit of ['pointer', 'focus'] as const) {
            it(`浮层经 ${entry} 接管保留 null 选区，外部 ${exit} 退出后关闭并释放外观`, () => withClock(() => {
                const h = setup();
                try {
                    h.choose(h.first);
                    vi.advanceTimersByTime(120);
                    if (entry === 'pointer')
                        h.press(h.overlayControl);
                    else
                        h.focus(h.overlayControl);
                    expect(h.doc.selection.retainPresentation).toHaveBeenCalledTimes(1);
                    expect(h.doc.selection.blur).toHaveBeenCalledTimes(1);
                    expect(h.doc.selection.value).toBeNull();
                    expect(h.overlay.dispose).not.toHaveBeenCalled();
                    expect(h.releasePresentation).not.toHaveBeenCalled();

                    // blur 后的 null 发布和浮层内后续焦点仍归同一个工具栏所有。
                    h.clearSelection();
                    h.focus(h.overlayControl);
                    expect(h.overlay.dispose).not.toHaveBeenCalled();
                    expect(h.doc.selection.retainPresentation).toHaveBeenCalledTimes(1);
                    expect(h.doc.selection.blur).toHaveBeenCalledTimes(1);

                    if (exit === 'pointer')
                        h.press(h.outside);
                    else
                        h.focus(h.outside);
                    expect(h.overlay.dispose).toHaveBeenCalledTimes(1);
                    expect(h.releasePresentation).toHaveBeenCalledTimes(1);
                }
                finally {
                    h.destroy();
                }
            }));
        }
    }

    it('延迟期间再次点击同一目标，选区去重不发事件也保留原定时器', () => withClock(() => {
        const h = setup();
        try {
            h.choose(h.first);
            vi.advanceTimersByTime(60);
            const changed = vi.fn().mockName('selection change');
            const subscription = h.selectionChange$.subscribe(changed);
            h.press(h.first.hostElement.firstElementChild!);
            expect(changed).not.toHaveBeenCalled();
            vi.advanceTimersByTime(60);
            expect(h.open).toHaveBeenCalledTimes(1);
            expect(h.open).toHaveBeenCalledWith(h.first);
            subscription.unsubscribe();
        }
        finally {
            h.destroy();
        }
    }));

    it('切换目标后仅为最新目标完成延迟打开', () => withClock(() => {
        const h = setup();
        try {
            h.press(h.first.hostElement);
            vi.advanceTimersByTime(60);
            h.press(h.second.hostElement);
            vi.advanceTimersByTime(119);
            expect(h.open).not.toHaveBeenCalled();
            vi.advanceTimersByTime(1);
            expect(h.open).toHaveBeenCalledTimes(1);
            expect(h.open).toHaveBeenCalledWith(h.second);
        }
        finally {
            h.destroy();
        }
    }));

    for (const boundary of ['readonly', 'disabled', 'destroyed'] as const) {
        it(`${boundary} 在延迟期间清理打开任务`, () => withClock(() => {
            const h = setup();
            try {
                h.choose(h.first);
                vi.advanceTimersByTime(60);
                if (boundary === 'readonly') {
                    h.doc.isReadonly = true;
                    h.readonly$.next(true);
                }
                else if (boundary === 'disabled') {
                    h.policy.enabled = false;
                    h.policyChanges$.next();
                }
                else
                    h.plugin.destroy();
                vi.advanceTimersByTime(120);
                expect(h.open).not.toHaveBeenCalled();
                if (boundary === 'destroyed') {
                    expect(h.selectionChange$.observed).toBe(false);
                    expect(h.readonly$.observed).toBe(false);
                    expect(h.stateChange$.observed).toBe(false);
                    expect(h.policyChanges$.observed).toBe(false);
                }
            }
            finally {
                h.destroy();
            }
        }));
    }

    for (const boundary of ['deleted', 'replaced', 'locked'] as const) {
        it(`延迟结束时重新验证 ${boundary} 目标，不打开失效对象`, () => withClock(() => {
            const h = setup();
            try {
                h.choose(h.first);
                vi.advanceTimersByTime(60);
                if (boundary === 'deleted')
                    h.live.delete(h.first.id);
                else if (boundary === 'replaced')
                    h.live.set(h.first.id, { ...h.first });
                else
                    h.first.isReadonly = true;
                vi.advanceTimersByTime(60);
                expect(h.open).not.toHaveBeenCalled();
            }
            finally {
                h.destroy();
            }
        }));
    }
});
