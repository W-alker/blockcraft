import type { Mock } from "vitest";
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { ObjectCornerControlsComponent } from './object-corner-controls.component';

describe('ObjectCornerControlsComponent', () => {
    let fixture: ComponentFixture<ObjectCornerControlsComponent>;
    let container: HTMLElement;
    let block: {
        isReadonly: boolean;
        doc: {
            selection: {
                selectBlock: Mock;
            };
        };
    };

    beforeEach(async () => {
        await TestBed.configureTestingModule({ imports: [ObjectCornerControlsComponent] }).compileComponents();
        fixture = TestBed.createComponent(ObjectCornerControlsComponent);
        block = { isReadonly: false, doc: { selection: { selectBlock: vi.fn().mockName('selectBlock') } } };
        fixture.componentRef.setInput('block', block);
        fixture.componentRef.setInput('label', '文本框');
        container = document.createElement('div');
        document.body.append(container);
        container.append(fixture.nativeElement);
        fixture.detectChanges();
    });

    afterEach(() => {
        fixture.destroy();
        container.remove();
        TestBed.resetTestingModule();
    });

    const floatingHandle = () => fixture.nativeElement.querySelector('[data-bc-object-floating-handle]') as HTMLButtonElement;

    it('keeps only the floating selection button outside editing and drag handling', () => {
        const host = fixture.nativeElement as HTMLElement;
        expect(host.getAttribute('contenteditable')).toBe('false');
        expect(host.hasAttribute('data-bc-selection-interaction-ignore')).toBe(true);
        expect(host.getAttribute('data-bc-print-exclude')).toBe('true');
        expect(host.querySelectorAll('[data-bc-object-corner]').length).toBe(0);
        expect(host.querySelectorAll('button').length).toBe(1);
        expect(floatingHandle().getAttribute('aria-label')).toBe('选中文本框');
        expect(floatingHandle().getAttribute('aria-description')).toBe('点击选中文本框');
        expect(floatingHandle().hasAttribute('title')).toBe(false);
        for (const button of Array.from(host.querySelectorAll('button'))) {
            expect(button.hasAttribute('data-bc-object-select-handle')).toBe(true);
            expect(button.hasAttribute('data-bc-nodrag')).toBe(true);
            expect(button.hasAttribute('data-bc-object-drag-handle')).toBe(false);
        }
        expect(host.querySelectorAll('[data-bc-object-entry-edge]').length).toBe(0);
        fixture.componentRef.setInput('movable', true);
        fixture.detectChanges();
        expect(host.querySelectorAll('[data-bc-object-entry-edge][data-bc-object-drag-handle]').length).toBe(4);
        expect(floatingHandle().hasAttribute('data-bc-object-drag-handle')).toBe(true);
        expect(floatingHandle().hasAttribute('data-bc-nodrag')).toBe(false);
        expect(floatingHandle().getAttribute('aria-label')).toBe('选中文本框并拖动');
        expect(floatingHandle().getAttribute('aria-description')).toBe('点击选中文本框，拖拽移动');
        fixture.componentRef.setInput('edgeMovable', false);
        fixture.detectChanges();
        expect(host.querySelectorAll('[data-bc-object-entry-edge][data-bc-object-select-handle]').length).toBe(4);
        expect(host.querySelectorAll('[data-bc-object-entry-edge][data-bc-object-drag-handle]').length).toBe(0);
        expect(floatingHandle().hasAttribute('data-bc-object-drag-handle')).toBe(true);
    });

    it('selects from a selection-only edge without delegating movement, respecting readonly and primary pointer guards', () => {
        fixture.componentRef.setInput('movable', true);
        fixture.componentRef.setInput('edgeMovable', false);
        fixture.detectChanges();
        const edge = (fixture.nativeElement as HTMLElement).querySelector<HTMLElement>('[data-bc-object-entry-edge]')!;
        const down = new PointerEvent('pointerdown', { button: 0, isPrimary: true, bubbles: true, cancelable: true });
        edge.dispatchEvent(down);
        expect(down.defaultPrevented).toBe(true);
        expect(block.doc.selection.selectBlock).toHaveBeenCalledTimes(1);
        expect(block.doc.selection.selectBlock).toHaveBeenCalledWith(block);
        for (const init of [{ button: 2, isPrimary: true }, { button: 0, isPrimary: false }]) {
            edge.dispatchEvent(new PointerEvent('pointerdown', { ...init, bubbles: true, cancelable: true }));
        }
        block.isReadonly = true;
        edge.dispatchEvent(new PointerEvent('pointerdown', { button: 0, isPrimary: true, bubbles: true, cancelable: true }));
        expect(block.doc.selection.selectBlock).toHaveBeenCalledTimes(1);
    });

    it('delegates floating-handle pointer gestures to ObjectDrag without reselecting after a drag', () => {
        fixture.componentRef.setInput('movable', true);
        fixture.detectChanges();
        const bubbled = vi.fn().mockName('pointerdown');
        container.addEventListener('pointerdown', bubbled);
        const down = new PointerEvent('pointerdown', { button: 0, isPrimary: true, bubbles: true, cancelable: true });
        floatingHandle().dispatchEvent(down);
        expect(down.defaultPrevented).toBe(false);
        expect(bubbled).toHaveBeenCalled();
        floatingHandle().dispatchEvent(new MouseEvent('click', { button: 0, detail: 1, bubbles: true, cancelable: true }));
        expect(block.doc.selection.selectBlock).not.toHaveBeenCalled();
        floatingHandle().dispatchEvent(new MouseEvent('click', { button: 0, detail: 0, bubbles: true, cancelable: true }));
        expect(block.doc.selection.selectBlock).toHaveBeenCalledTimes(1);
        expect(block.doc.selection.selectBlock).toHaveBeenCalledWith(block);
    });

    it('keeps a non-movable floating handle selection-only', () => {
        const down = new PointerEvent('pointerdown', { button: 0, isPrimary: true, cancelable: true });
        floatingHandle().dispatchEvent(down);
        expect(down.defaultPrevented).toBe(true);
        floatingHandle().dispatchEvent(new MouseEvent('click', { button: 0, detail: 1, cancelable: true }));
        expect(block.doc.selection.selectBlock).toHaveBeenCalledTimes(1);
        expect(block.doc.selection.selectBlock).toHaveBeenCalledWith(block);
    });

    it('preserves the editing selection during pointer press and movement, selecting only on click', () => {
        const bubbled = vi.fn().mockName('bubbled');
        container.addEventListener('pointerdown', bubbled);
        const down = new PointerEvent('pointerdown', { button: 0, isPrimary: true, bubbles: true, cancelable: true });
        floatingHandle().dispatchEvent(down);
        floatingHandle().dispatchEvent(new PointerEvent('pointermove', { isPrimary: true, clientX: 50, clientY: 50, bubbles: true }));
        floatingHandle().dispatchEvent(new PointerEvent('pointerup', { button: 0, isPrimary: true, bubbles: true }));
        expect(down.defaultPrevented).toBe(true);
        expect(bubbled).not.toHaveBeenCalled();
        expect(block.doc.selection.selectBlock).not.toHaveBeenCalled();
        const click = new MouseEvent('click', { button: 0, bubbles: true, cancelable: true });
        floatingHandle().dispatchEvent(click);
        expect(click.defaultPrevented).toBe(true);
        expect(block.doc.selection.selectBlock).toHaveBeenCalledTimes(1);
        expect(block.doc.selection.selectBlock).toHaveBeenCalledWith(block);
    });

    it('does not consume secondary pointer presses or select from secondary clicks', () => {
        for (const properties of [{ button: 2, isPrimary: true }, { button: 0, isPrimary: false }]) {
            const down = new PointerEvent('pointerdown', { ...properties, bubbles: true, cancelable: true });
            floatingHandle().dispatchEvent(down);
            expect(down.defaultPrevented).toBe(false);
        }
        floatingHandle().dispatchEvent(new MouseEvent('click', { button: 2, bubbles: true, cancelable: true }));
        expect(block.doc.selection.selectBlock).not.toHaveBeenCalled();
    });

    it('rejects selection when permissions change before the click', () => {
        floatingHandle().dispatchEvent(new PointerEvent('pointerdown', { button: 0, isPrimary: true, cancelable: true }));
        block.isReadonly = true;
        floatingHandle().click();
        expect(block.doc.selection.selectBlock).not.toHaveBeenCalled();
    });

    for (const key of ['Enter', ' ']) {
        it(`retains native ${key === ' ' ? 'Space' : key} button activation without routing it to editor hotkeys`, () => {
            const bubbled = vi.fn().mockName('keydown');
            container.addEventListener('keydown', bubbled);
            const keydown = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true });
            floatingHandle().dispatchEvent(keydown);
            expect(keydown.defaultPrevented).toBe(false);
            expect(bubbled).not.toHaveBeenCalled();
            expect(block.doc.selection.selectBlock).not.toHaveBeenCalled();
            // 浏览器键盘激活按钮发出 detail=0 的 click；不能依赖坐标或 pointerdown。
            floatingHandle().dispatchEvent(new MouseEvent('click', { button: 0, detail: 0, bubbles: true, cancelable: true }));
            expect(block.doc.selection.selectBlock).toHaveBeenCalledTimes(1);
            expect(block.doc.selection.selectBlock).toHaveBeenCalledWith(block);
        });
    }
});
