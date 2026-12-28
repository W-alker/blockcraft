import { DocumentViewScaleManager } from './document-view-scale.manager';
import { acquireOverflowAnchorNone } from '../../utils/scroll-anchoring';

describe('DocumentViewScaleManager', () => {
    it('owns and restores the attached surface transform without writing CSS zoom or touching document data', () => {
        const surface = document.createElement('section');
        surface.style.setProperty('transform', 'translateX(12px)');
        surface.style.setProperty('transform-origin', 'center center');
        surface.setAttribute('data-bc-view-scale', 'legacy');
        Object.defineProperty(surface, 'offsetWidth', { value: 400 });
        vi.spyOn(surface, 'getBoundingClientRect').mockImplementation(() => {
            const match = /scale\(([^)]+)\)/.exec(surface.style.getPropertyValue('transform'));
            const scale = match ? Number(match[1]) : 1;
            return {
                width: 400 * scale,
                height: 200 * scale,
            } as DOMRect;
        });
        const manager = new DocumentViewScaleManager();

        const detach = manager.attach(surface);
        expect(surface.style.getPropertyValue('zoom')).toBe('');
        expect(surface.style.getPropertyValue('transform')).toBe('translateX(12px)');
        expect(surface.style.getPropertyValue('transform-origin')).toBe('center center');
        expect(surface.getAttribute('data-bc-view-scale')).toBe('1');

        const observedInScale$: Array<{
            scale: number;
            geometryScale: number;
            transform: string;
        }> = [];
        const observedInChange$: Array<{
            scale: number;
            geometryScale: number;
            attr: string | null;
        }> = [];
        manager.scale$.subscribe(scale => {
            observedInScale$.push({
                scale,
                geometryScale: manager.geometryScale,
                transform: surface.style.getPropertyValue('transform'),
            });
        });
        manager.change$.subscribe(change => {
            observedInChange$.push({
                scale: change.scale,
                geometryScale: manager.geometryScale,
                attr: surface.getAttribute('data-bc-view-scale'),
            });
        });

        manager.setScale(1.5);

        expect(surface.style.getPropertyValue('zoom')).toBe('');
        expect(surface.style.getPropertyValue('transform')).toBe('translateX(12px) scale(1.5)');
        expect(surface.style.getPropertyValue('transform-origin')).toBe('left top');
        expect(surface.getAttribute('data-bc-view-scale')).toBe('1.5');
        expect(manager.geometryScale).toBe(1.5);
        expect(manager.visualToLayout(150)).toBe(100);
        expect(observedInScale$.at(-1)).toEqual({
            scale: 1.5,
            geometryScale: 1.5,
            transform: 'translateX(12px) scale(1.5)',
        });
        expect(observedInChange$.at(-1)).toEqual({
            scale: 1.5,
            geometryScale: 1.5,
            attr: '1.5',
        });

        manager.reset();
        expect(surface.style.getPropertyValue('transform')).toBe('translateX(12px)');
        expect(surface.style.getPropertyValue('transform-origin')).toBe('center center');
        expect(surface.getAttribute('data-bc-view-scale')).toBe('1');
        expect(manager.geometryScale).toBe(1);

        detach();
        expect(surface.style.getPropertyValue('transform')).toBe('translateX(12px)');
        expect(surface.style.getPropertyValue('transform-origin')).toBe('center center');
        expect(surface.getAttribute('data-bc-view-scale')).toBe('legacy');
        manager.destroy();
    });

    it('removes inline transform and transform-origin cleanly when reset to 1x or detached', () => {
        const surface = document.createElement('section');
        const manager = new DocumentViewScaleManager();
        const detach = manager.attach(surface);

        expect(surface.style.getPropertyValue('transform')).toBe('');
        expect(surface.style.getPropertyValue('transform-origin')).toBe('');

        manager.setScale(0.7);
        expect(surface.style.getPropertyValue('transform')).toBe('scale(0.7)');
        expect(surface.style.getPropertyValue('transform-origin')).toBe('left top');

        manager.setScale(1);
        expect(surface.style.getPropertyValue('transform')).toBe('');
        expect(surface.style.getPropertyValue('transform-origin')).toBe('');

        manager.setScale(1.2);
        detach();
        expect(surface.style.getPropertyValue('transform')).toBe('');
        expect(surface.style.getPropertyValue('transform-origin')).toBe('');
        expect(surface.getAttribute('data-bc-view-scale')).toBeNull();
        manager.destroy();
    });

    it('handles Ctrl/Cmd + wheel only inside an explicitly enabled surface', () => {
        const surface = document.createElement('section');
        const manager = new DocumentViewScaleManager();
        manager.attach(surface, { wheel: true });

        const wheel = new WheelEvent('wheel', {
            ctrlKey: true,
            deltaY: -10,
            cancelable: true,
        });
        surface.dispatchEvent(wheel);

        expect(wheel.defaultPrevented).toBe(true);
        expect(manager.value).toBe(1.05);
        expect(manager.change$.value).toEqual({ scale: 1.05, source: 'wheel' });

        // 触控板连续捏合微小 deltaY 累加达阈值后步进一档（1.05 -> 1）
        surface.dispatchEvent(new WheelEvent('wheel', { ctrlKey: true, deltaY: 4, cancelable: true }));
        surface.dispatchEvent(new WheelEvent('wheel', { ctrlKey: true, deltaY: 4, cancelable: true }));
        expect(manager.value).toBe(1.05);
        surface.dispatchEvent(new WheelEvent('wheel', { ctrlKey: true, deltaY: 4, cancelable: true }));
        expect(manager.value).toBe(1);

        const ordinaryWheel = new WheelEvent('wheel', { deltaY: 10, cancelable: true });
        surface.dispatchEvent(ordinaryWheel);
        expect(ordinaryWheel.defaultPrevented).toBe(false);
        expect(manager.value).toBe(1);
        manager.destroy();
    });

    it('invokes onBeforeChange before mutating transform and supports custom wheelTarget with pointer coordinates', () => {
        const viewport = document.createElement('div');
        const surface = document.createElement('section');
        viewport.appendChild(surface);
        const manager = new DocumentViewScaleManager();
        const events: Array<{
            stage: 'before' | 'after';
            previousScale?: number;
            scale: number;
            domTransform: string;
            pointer?: {
                readonly clientX: number;
                readonly clientY: number;
            };
        }> = [];

        const detach = manager.attach(surface, {
            wheel: true,
            wheelTarget: viewport,
            onBeforeChange: change => {
                events.push({
                    stage: 'before',
                    previousScale: change.previousScale,
                    scale: change.scale,
                    domTransform: surface.style.getPropertyValue('transform'),
                    pointer: change.pointer,
                });
            },
        });
        manager.change$.subscribe(change => {
            if (change.scale === 1)
                return;
            events.push({
                stage: 'after',
                scale: change.scale,
                domTransform: surface.style.getPropertyValue('transform'),
            });
        });

        const wheel = new WheelEvent('wheel', {
            ctrlKey: true,
            deltaY: -10,
            clientX: 320,
            clientY: 240,
            cancelable: true,
        });
        viewport.dispatchEvent(wheel);

        expect(wheel.defaultPrevented).toBe(true);
        expect(events).toEqual([
            {
                stage: 'before',
                previousScale: 1,
                scale: 1.05,
                domTransform: '',
                pointer: { clientX: 320, clientY: 240 },
            },
            {
                stage: 'after',
                scale: 1.05,
                domTransform: 'scale(1.05)',
            },
        ]);

        detach();
        const afterDetach = new WheelEvent('wheel', { ctrlKey: true, deltaY: -10, cancelable: true });
        viewport.dispatchEvent(afterDetach);
        expect(afterDetach.defaultPrevented).toBe(false);
        expect(manager.value).toBe(1.05);
        manager.destroy();
    });

    it('clamps all public writes to the supported 50%–200% range and aligns zoomIn/zoomOut to 5% marks', () => {
        const manager = new DocumentViewScaleManager();
        expect(manager.step).toBe(0.05);
        expect(manager.setScale(1.03)).toBe(1.03);
        expect(manager.zoomIn()).toBe(1.05);
        expect(manager.zoomOut()).toBe(1);
        expect(manager.setScale(1.03)).toBe(1.03);
        expect(manager.zoomOut()).toBe(1);
        expect(manager.setScale(1.98)).toBe(1.98);
        expect(manager.zoomIn()).toBe(2);
        expect(manager.setScale(0.52)).toBe(0.52);
        expect(manager.zoomOut()).toBe(0.5);
        expect(manager.setScale(99)).toBe(2);
        expect(manager.setScale(-1)).toBe(0.5);
        expect(manager.setScale(Number.NaN)).toBe(1);
        manager.destroy();
    });

    it('manages stage visual dimensions, horizontal centering, scroll anchor, and full inline cleanup when viewport and stage are provided', () => {
        const viewport = document.createElement('div');
        const stage = document.createElement('div');
        const surface = document.createElement('section');
        stage.appendChild(surface);
        viewport.appendChild(stage);
        document.body.appendChild(viewport);

        let vpWidth = 1000;
        let vpHeight = 600;
        let vpOuterWidth = 1000;
        let vpOuterHeight = 600;
        let surfaceHeight = 2000;
        let scrollLeft = 0;
        let scrollTop = 400;

        Object.defineProperties(viewport, {
            clientWidth: { get: () => vpWidth, configurable: true },
            clientHeight: { get: () => vpHeight, configurable: true },
            offsetWidth: { get: () => vpOuterWidth, configurable: true },
            offsetHeight: { get: () => vpOuterHeight, configurable: true },
            clientLeft: { value: 0, configurable: true },
            clientTop: { value: 0, configurable: true },
            scrollLeft: {
                get: () => scrollLeft,
                set: (v: number) => {
                    scrollLeft = v;
                },
                configurable: true,
            },
            scrollTop: {
                get: () => scrollTop,
                set: (v: number) => {
                    scrollTop = v;
                },
                configurable: true,
            },
        });
        Object.defineProperties(surface, {
            offsetWidth: { get: () => parseFloat(surface.style.width) || 1000, configurable: true },
            offsetHeight: { get: () => surfaceHeight, configurable: true },
            scrollHeight: { get: () => surfaceHeight, configurable: true },
        });
        vi.spyOn(viewport, 'getBoundingClientRect').mockImplementation(() => ({ left: 0, top: 0, width: vpWidth, height: vpHeight }) as DOMRect);
        vi.spyOn(surface, 'getBoundingClientRect').mockImplementation(() => {
            const match = /scale\(([^)]+)\)/.exec(surface.style.getPropertyValue('transform'));
            const scale = match ? Number(match[1]) : 1;
            const leftOffset = parseFloat(surface.style.left) || 0;
            const baseW = parseFloat(surface.style.width) || 1000;
            return {
                left: leftOffset - scrollLeft,
                top: -scrollTop,
                width: baseW * scale,
                height: surfaceHeight * scale,
            } as DOMRect;
        });

        const manager = new DocumentViewScaleManager();
        const detach = manager.attach(surface, {
            wheel: true,
            viewport,
            stage,
            flowMinHeightCssVar: '--document-flow-min-height',
        });

        expect(viewport.style.getPropertyValue('overflow-anchor')).toBe('');
        expect(surface.style.position).toBe('absolute');
        expect(surface.style.width).toBe('1000px');
        expect(stage.style.width).toBe('1000px');
        expect(stage.style.height).toBe('2000px');
        expect(surface.style.getPropertyValue('--document-flow-min-height')).toBe('600px');

        // 缩小到 50%：stage 视觉高度同步收缩到 1000px，surface 水平居中于 250px
        // 默认无指针 API 缩放锁定水平居中 + 视口顶缘：layoutY = 400 / 1 = 400 -> 新 scrollTop = 400 * 0.5 = 200
        manager.setScale(0.5);
        expect(viewport.style.getPropertyValue('overflow-anchor')).toBe('none');
        expect(surface.style.left).toBe('250px');
        expect(stage.style.width).toBe('1000px');
        expect(stage.style.height).toBe('1000px');
        expect(surface.style.getPropertyValue('--document-flow-min-height')).toBe('1200px');
        expect(scrollTop).toBe(200);

        // 放大到 150%：stage 撑出 1500px 宽与 3000px 高，顶缘精确往返、水平保持中心对齐
        // layoutY = 200 / 0.5 = 400 -> 新 scrollTop = 400 * 1.5 = 600
        // layoutX = (500 - 250) / 0.5 = 500 -> 新 scrollLeft = 500 * 1.5 - 500 = 250
        manager.setScale(1.5);
        expect(surface.style.left).toBe('0px');
        expect(stage.style.width).toBe('1500px');
        expect(stage.style.height).toBe('3000px');
        expect(scrollLeft).toBe(250);
        expect(scrollTop).toBe(600);

        // Ctrl + 滚轮缩放：精确锁定鼠标指针坐标 (clientX=600, clientY=200)
        // 当前 1.5x, scrollLeft=250, scrollTop=600:
        // layoutX = (250 + 600) / 1.5 = 566.6667, layoutY = (600 + 200) / 1.5 = 533.3333
        // 放大到 1.55x: nextScrollLeft = round(566.6667 * 1.55 - 600) = 278, nextScrollTop = round(533.3333 * 1.55 - 200) = 627
        viewport.dispatchEvent(new WheelEvent('wheel', {
            ctrlKey: true,
            deltaY: -10,
            clientX: 600,
            clientY: 200,
            cancelable: true,
        }));
        expect(manager.value).toBe(1.55);
        expect(scrollLeft).toBe(278);
        expect(scrollTop).toBe(627);

        // 仅正文高度变化并调用 syncLayout(true) 时，stage 高度同步跟随
        surfaceHeight = 2400;
        manager.syncLayout(true);
        expect(stage.style.height).toBe('3720px');

        // detach 完整还原所有内联样式
        detach();
        expect(viewport.style.getPropertyValue('overflow-anchor')).toBe('');
        expect(stage.style.cssText).toBe('');
        expect(surface.style.cssText).toBe('');
        viewport.remove();
        manager.destroy();
    });

    it('respects isActive guard and supports intrinsic surfaceSizing for fixed-paper previews', () => {
        const viewport = document.createElement('div');
        const stage = document.createElement('div');
        const paper = document.createElement('div');
        stage.appendChild(paper);
        viewport.appendChild(stage);
        document.body.appendChild(viewport);

        Object.defineProperties(viewport, {
            clientWidth: { value: 712, configurable: true },
            clientHeight: { value: 600, configurable: true },
        });
        Object.defineProperties(paper, {
            offsetWidth: { value: 794, configurable: true },
            scrollWidth: { value: 794, configurable: true },
            offsetHeight: { value: 1123, configurable: true },
            scrollHeight: { value: 1123, configurable: true },
        });

        let active = true;
        const manager = new DocumentViewScaleManager();
        const detach = manager.attach(paper, {
            wheel: true,
            viewport,
            stage,
            surfaceSizing: 'intrinsic',
            preserveScrollAnchor: false,
            isActive: () => active,
        });

        manager.setScale(0.89);
        expect(paper.style.width).toBe('');
        expect(paper.style.minHeight).toBe('');
        expect(paper.style.position).toBe('absolute');
        expect(paper.style.left).toBe('2.67px');
        expect(stage.style.width).toBe('712px');
        expect(stage.style.height).toBe('999.47px');

        active = false;
        const wheel = new WheelEvent('wheel', { ctrlKey: true, deltaY: -10, cancelable: true });
        viewport.dispatchEvent(wheel);
        expect(wheel.defaultPrevented).toBe(false);
        expect(manager.value).toBe(0.89);

        detach();
        expect(stage.style.cssText).toBe('');
        expect(paper.style.cssText).toBe('');
        viewport.remove();
        manager.destroy();
    });

    it('coordinates overflow-anchor: none leases with other viewport owners across scale and reset', () => {
        const viewport = document.createElement('div');
        const stage = document.createElement('div');
        const surface = document.createElement('div');
        stage.appendChild(surface);
        viewport.appendChild(stage);
        document.body.appendChild(viewport);

        Object.defineProperties(viewport, {
            clientWidth: { value: 800, configurable: true },
            clientHeight: { value: 600, configurable: true },
        });
        Object.defineProperties(surface, {
            offsetWidth: { value: 800, configurable: true },
            offsetHeight: { value: 1200, configurable: true },
            scrollHeight: { value: 1200, configurable: true },
        });

        const manager = new DocumentViewScaleManager();
        const detach = manager.attach(surface, { viewport, stage });
        expect(viewport.style.getPropertyValue('overflow-anchor')).toBe('');

        // Simulate RootVirtualizationManager holding an anchor lease while continuous virtualization is active.
        const releaseExternal = acquireOverflowAnchorNone(viewport);
        expect(viewport.style.getPropertyValue('overflow-anchor')).toBe('none');

        // Zooming acquires a second lease; releasing external lease (e.g. switching to pagination while zoomed) keeps 'none'.
        manager.setScale(0.5);
        expect(viewport.style.getPropertyValue('overflow-anchor')).toBe('none');
        releaseExternal();
        expect(viewport.style.getPropertyValue('overflow-anchor')).toBe('none');

        // Returning to 100% releases the stage lease and restores native scroll anchoring for pagination.
        manager.reset();
        expect(viewport.style.getPropertyValue('overflow-anchor')).toBe('');

        detach();
        // Attaching while already zoomed acquires immediately and restores on detach.
        manager.setScale(1.5);
        const detachZoomed = manager.attach(surface, { viewport, stage });
        expect(viewport.style.getPropertyValue('overflow-anchor')).toBe('none');
        detachZoomed();
        expect(viewport.style.getPropertyValue('overflow-anchor')).toBe('');

        viewport.remove();
        manager.destroy();
    });

    it('converges viewport surface and stage width when vertical scrollbar appears or disappears at 100% zoom without oscillating', () => {
        const viewport = document.createElement('div');
        const stage = document.createElement('div');
        const surface = document.createElement('section');
        viewport.style.paddingLeft = '16px';
        stage.appendChild(surface);
        viewport.appendChild(stage);
        document.body.appendChild(viewport);

        let outerWidth = 1000;
        const outerHeight = 600;
        let contentHeight = 400;
        let aspectRatioBounce = false;

        const hasVerticalScrollbar = () => {
            const stageH = parseFloat(stage.style.height) || 0;
            return stageH > outerHeight - 32;
        };

        Object.defineProperties(viewport, {
            offsetWidth: { get: () => outerWidth, configurable: true },
            offsetHeight: { get: () => outerHeight, configurable: true },
            clientWidth: { get: () => outerWidth - (hasVerticalScrollbar() ? 8 : 0), configurable: true },
            clientHeight: { get: () => outerHeight, configurable: true },
            clientLeft: { value: 0, configurable: true },
            clientTop: { value: 0, configurable: true },
        });
        Object.defineProperties(surface, {
            offsetWidth: { get: () => parseFloat(surface.style.width) || 984, configurable: true },
            offsetHeight: {
                get: () => {
                    if (aspectRatioBounce) {
                        const width = parseFloat(surface.style.width) || 984;
                        return width > 976 ? 600 : 560;
                    }
                    return contentHeight;
                },
                configurable: true,
            },
            scrollHeight: {
                get: () => {
                    if (aspectRatioBounce) {
                        const width = parseFloat(surface.style.width) || 984;
                        return width > 976 ? 600 : 560;
                    }
                    return contentHeight;
                },
                configurable: true,
            },
        });
        viewport.style.paddingTop = '16px';
        viewport.style.paddingBottom = '16px';
        vi.spyOn(viewport, 'getBoundingClientRect').mockImplementation(() => ({
            left: 0,
            top: 0,
            width: outerWidth,
            height: outerHeight,
        }) as DOMRect);

        const manager = new DocumentViewScaleManager();
        const detach = manager.attach(surface, { viewport, stage });

        // 初始无纵向滚动条：可用宽 1000 - 16 = 984px
        expect(surface.style.width).toBe('984px');
        expect(stage.style.width).toBe('984px');

        // 正文变高触发 8px 纵向滚动条，outerWidth 保持 1000px，100% 缩放下 stage 应收敛到 976px（无 8px 横向溢出）
        contentHeight = 1400;
        manager.syncLayout(true);
        expect(surface.style.width).toBe('976px');
        expect(stage.style.width).toBe('976px');

        // 正文删短后纵向滚动条消失，宽度自动恢复到 984px
        contentHeight = 400;
        manager.syncLayout(true);
        expect(surface.style.width).toBe('984px');
        expect(stage.style.width).toBe('984px');

        // 等比元素边界：984px 时撑出纵向滚动条（600 > 568）、976px 时不溢出（560 <= 568）
        // 控制器锁窄宽为 976px，多次重排均不再反复震荡
        aspectRatioBounce = true;
        manager.syncLayout(true);
        expect(surface.style.width).toBe('976px');
        manager.syncLayout(true);
        expect(surface.style.width).toBe('976px');
        expect(stage.style.width).toBe('984px');
        manager.syncLayout(true);
        expect(surface.style.width).toBe('976px');
        expect(stage.style.width).toBe('984px');

        // 外层窗口尺寸变化后解除窄宽锁
        aspectRatioBounce = false;
        contentHeight = 400;
        outerWidth = 1080;
        manager.syncLayout(true);
        expect(surface.style.width).toBe('1064px');
        expect(stage.style.width).toBe('1064px');

        detach();
        viewport.remove();
        manager.destroy();
    });

    it('floors subpixel HiDPI viewport dimensions to avoid 0.5px overflow at 100% zoom', () => {
        const viewport = document.createElement('div');
        const stage = document.createElement('div');
        const surface = document.createElement('section');
        viewport.style.paddingLeft = '16px';
        stage.appendChild(surface);
        viewport.appendChild(stage);
        document.body.appendChild(viewport);

        Object.defineProperties(viewport, {
            offsetWidth: { value: 1000, configurable: true },
            offsetHeight: { value: 600, configurable: true },
            clientWidth: { value: 1000, configurable: true },
            clientHeight: { value: 600, configurable: true },
            clientLeft: { value: 0, configurable: true },
            clientTop: { value: 0, configurable: true },
        });
        Object.defineProperties(surface, {
            offsetWidth: { get: () => parseFloat(surface.style.width) || 983, configurable: true },
            offsetHeight: { value: 400, configurable: true },
            scrollHeight: { value: 400, configurable: true },
        });
        vi.spyOn(viewport, 'getBoundingClientRect').mockReturnValue({
            left: 0,
            top: 0,
            width: 999.5,
            height: 599.5,
        } as DOMRect);

        const manager = new DocumentViewScaleManager();
        const detach = manager.attach(surface, { viewport, stage });

        expect(surface.style.width).toBe('983px');
        expect(stage.style.width).toBe('983px');
        expect(stage.style.height).toBe('599px');

        detach();
        viewport.remove();
        manager.destroy();
    });
});
