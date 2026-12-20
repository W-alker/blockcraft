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
        expect(manager.value).toBe(1.1);
        expect(manager.change$.value).toEqual({ scale: 1.1, source: 'wheel' });

        const ordinaryWheel = new WheelEvent('wheel', { deltaY: 10, cancelable: true });
        surface.dispatchEvent(ordinaryWheel);
        expect(ordinaryWheel.defaultPrevented).toBe(false);
        expect(manager.value).toBe(1.1);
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
                scale: 1.1,
                domTransform: '',
                pointer: { clientX: 320, clientY: 240 },
            },
            {
                stage: 'after',
                scale: 1.1,
                domTransform: 'scale(1.1)',
            },
        ]);

        detach();
        const afterDetach = new WheelEvent('wheel', { ctrlKey: true, deltaY: -10, cancelable: true });
        viewport.dispatchEvent(afterDetach);
        expect(afterDetach.defaultPrevented).toBe(false);
        expect(manager.value).toBe(1.1);
        manager.destroy();
    });

    it('clamps all public writes to the supported 50%–200% range', () => {
        const manager = new DocumentViewScaleManager();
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
        // 放大到 1.6x: nextScrollLeft = round(566.6667 * 1.6 - 600) = 307, nextScrollTop = round(533.3333 * 1.6 - 200) = 653
        viewport.dispatchEvent(new WheelEvent('wheel', {
            ctrlKey: true,
            deltaY: -10,
            clientX: 600,
            clientY: 200,
            cancelable: true,
        }));
        expect(manager.value).toBe(1.6);
        expect(scrollLeft).toBe(307);
        expect(scrollTop).toBe(653);

        // 仅正文高度变化并调用 syncLayout(true) 时，stage 高度同步跟随
        surfaceHeight = 2400;
        manager.syncLayout(true);
        expect(stage.style.height).toBe('3840px');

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
});
