import { TestBed } from '@angular/core/testing';
import { InlineObjectToolbarComponent, INLINE_OBJECT_LAYOUT_OPTIONS } from './inline-object-toolbar.component';

describe('InlineObjectToolbarComponent', () => {
    it('exposes direct left and right wrap actions for inline objects', () => {
        const fixture = TestBed.configureTestingModule({
            imports: [InlineObjectToolbarComponent],
        }).createComponent(InlineObjectToolbarComponent);
        fixture.componentRef.setInput('layout', 'wrap-right');
        fixture.detectChanges();

        expect(fixture.nativeElement
            .querySelector('[aria-label="右环绕"]')
            ?.classList.contains('active')).toBe(true);
        expect(fixture.nativeElement
            .querySelector('[aria-label="左环绕"]')
            ?.classList.contains('active')).toBe(false);
    });

    it('filters unsupported block layouts while preserving active state and shared actions', () => {
        const fixture = TestBed.configureTestingModule({
            imports: [InlineObjectToolbarComponent],
        }).createComponent(InlineObjectToolbarComponent);
        fixture.componentRef.setInput('label', '');
        fixture.componentRef.setInput('layout', 'top-bottom');
        fixture.componentRef.setInput('layoutOptions', INLINE_OBJECT_LAYOUT_OPTIONS.filter(option => ['inline', 'wrap-left', 'wrap-right', 'top-bottom'].includes(option.value)));
        fixture.detectChanges();
        const host: HTMLElement = fixture.nativeElement;
        expect(host.querySelectorAll('bc-float-toolbar-item').length).toBe(4);
        expect(host.querySelector('[aria-label="上下型"]')?.classList.contains('active')).toBe(true);
        expect(host.querySelector('.bc-inline-object-toolbar__type')).toBeNull();
        expect(host.querySelector('.bc-float-toolbar__divider')).toBeNull();
        const emit = vi.spyOn(fixture.componentInstance.onItemClicked, 'emit').mockReturnValue(undefined);
        host.querySelector<HTMLElement>('[aria-label="左环绕"]')!.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }));
        expect(emit).toHaveBeenCalledWith(expect.objectContaining({ name: 'object-layout', value: 'wrap-left' }));

        fixture.componentRef.setInput('layoutOptions', INLINE_OBJECT_LAYOUT_OPTIONS);
        fixture.componentRef.setInput('label', '形状');
        fixture.detectChanges();
        expect(host.querySelectorAll('bc-float-toolbar-item').length).toBe(6);
        expect(host.querySelector('.bc-inline-object-toolbar__type')?.textContent).toBe('形状');
        expect(host.querySelector('.bc-float-toolbar__divider')).not.toBeNull();
    });
});
