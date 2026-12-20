import { Component, CUSTOM_ELEMENTS_SCHEMA, input } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { Overlay } from '@angular/cdk/overlay';
import { ComponentPortal } from '@angular/cdk/portal';
import { Subject } from 'rxjs';
import { getPositionWithOffset } from '../../framework/angular/overlay.service';
import { positionObjectToolbar } from './object-toolbar-position';

@Component({
    standalone: true,
    schemas: [CUSTOM_ELEMENTS_SCHEMA],
    template: `@if (ready()) {
    <bc-floating-toolbar style="display:block;width:34px;height:160px"></bc-floating-toolbar>
  }`,
})
class PendingObjectToolbar {
    readonly ready = input(true);
}

describe('对象工具栏首次定位的显示时序', () => {
    let frames: Map<number, FrameRequestCallback>;
    let nextFrame: number;
    const cleanups: Array<() => void> = [];

    beforeEach(() => {
        TestBed.configureTestingModule({ imports: [PendingObjectToolbar] });
        frames = new Map();
        nextFrame = 0;
        vi.spyOn(window, 'requestAnimationFrame').mockImplementation(callback => {
            frames.set(++nextFrame, callback);
            return nextFrame;
        });
        vi.spyOn(window, 'cancelAnimationFrame').mockImplementation(id => { frames.delete(id); });
    });
    afterEach(() => { cleanups.splice(0).reverse().forEach(cleanup => cleanup()); });

    function flushFrame(): void {
        const callbacks = [...frames.values()];
        frames.clear();
        callbacks.forEach(callback => callback(performance.now()));
    }

    function create(ready = true, visibility = '') {
        const origin = document.createElement('div');
        origin.style.cssText = 'position:fixed;left:160px;top:140px;width:120px;height:70px';
        document.body.append(origin);
        cleanups.push(() => origin.remove());
        const overlay = TestBed.inject(Overlay);
        const strategy = overlay.position().flexibleConnectedTo(origin)
            .withPositions([getPositionWithOffset('right-top', 8)]);
        const overlayRef = overlay.create({ positionStrategy: strategy });
        const component = overlayRef.attach(new ComponentPortal(PendingObjectToolbar));
        component.setInput('ready', ready);
        component.changeDetectorRef.detectChanges();
        const pane = overlayRef.overlayElement;
        if (visibility)
            pane.style.setProperty('visibility', visibility, 'important');
        const close$ = new Subject<void>();
        cleanups.push(() => { close$.next(); close$.complete(); overlayRef.dispose(); });
        const updatePosition = vi.fn().mockName('updatePosition').mockImplementation(() => overlayRef.updatePosition());
        const schedule = positionObjectToolbar({ overlayRef,
            updatePosition, origin, close$ });
        return { pane, component, close$, updatePosition, schedule };
    }

    it('在内容和首次定位完成前不绘制，定位完成后沿用原来的可见性', () => {
        const h = create();
        expect(getComputedStyle(h.pane).visibility).toBe('hidden');
        expect(h.updatePosition).not.toHaveBeenCalled();
        flushFrame();
        expect(h.updatePosition).toHaveBeenCalled();
        expect(h.pane.style.visibility).toBe('');
        expect(getComputedStyle(h.pane).visibility).toBe('visible');
    });

    it('Angular 内容尚未创建时持续等待，内容就绪再定位显示', () => {
        const h = create(false);
        flushFrame();
        expect(getComputedStyle(h.pane).visibility).toBe('hidden');
        expect(h.updatePosition).not.toHaveBeenCalled();
        h.component.setInput('ready', true);
        h.component.changeDetectorRef.detectChanges();
        h.schedule();
        flushFrame();
        expect(h.updatePosition).toHaveBeenCalled();
        expect(getComputedStyle(h.pane).visibility).toBe('visible');
    });

    it('快速切换关闭尚未定位的旧工具栏，取消待执行帧并归还原样式', () => {
        const h = create(true, 'visible');
        expect(getComputedStyle(h.pane).visibility).toBe('hidden');
        h.close$.next();
        flushFrame();
        expect(h.updatePosition).not.toHaveBeenCalled();
        expect(h.pane.style.visibility).toBe('visible');
        expect(h.pane.style.getPropertyPriority('visibility')).toBe('important');
    });

    it('工具栏节点仍为零尺寸时不显示，尺寸就绪后再提交位置', () => {
        const h = create();
        const shell = h.pane.querySelector<HTMLElement>('bc-floating-toolbar')!;
        shell.style.width = '0';
        shell.style.height = '0';
        flushFrame();
        expect(getComputedStyle(h.pane).visibility).toBe('hidden');
        expect(h.updatePosition).not.toHaveBeenCalled();
        shell.style.width = '34px';
        shell.style.height = '160px';
        h.schedule();
        flushFrame();
        expect(h.updatePosition).toHaveBeenCalled();
        expect(getComputedStyle(h.pane).visibility).toBe('visible');
    });
});
