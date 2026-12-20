import { TestBed } from '@angular/core/testing';
import { InlineImageToolbar } from './inline-image.toolbar';

describe('InlineImageToolbar', () => {
    it('shows inline, left/right float wrap, and the block layout actions', () => {
        const fixture = TestBed.configureTestingModule({
            imports: [InlineImageToolbar],
        }).createComponent(InlineImageToolbar);
        fixture.componentRef.setInput('width', 120);
        fixture.componentRef.setInput('height', 60);
        fixture.detectChanges();

        expect(fixture.nativeElement.querySelector('.bc-inline-image-toolbar__size').textContent.trim())
            .toBe('120 × 60');

        let action: string | undefined;
        let value: unknown;
        fixture.componentInstance.onItemClicked.subscribe(item => {
            action = item.name;
            value = item.value;
        });
        fixture.nativeElement
            .querySelectorAll('bc-float-toolbar-item[name="object-layout"]')[3]
            .dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true }));

        expect(action).toBe('object-layout');
        expect(value).toBe('top-bottom');
        const items = Array.from<HTMLElement>(fixture.nativeElement.querySelectorAll('bc-float-toolbar-item[name="object-layout"]'));
        expect(items.length).toBe(6);
        expect(items.map(item => Array.from(item.querySelector('i.bc_icon')?.classList ?? []).find(className => className !== 'bc_icon'))).toEqual([
            'bc_tuwenraopaiqianrushi',
            'bc_fuwenben-qianruzuo',
            'bc_fuwenben-qianruyou',
            'bc_tuwenraopaishangxiashi',
            'bc_cengji-xia',
            'bc_cengji-shang',
        ]);
    });

    it('highlights the active left or right wrap option directly', () => {
        const fixture = TestBed.configureTestingModule({
            imports: [InlineImageToolbar],
        }).createComponent(InlineImageToolbar);
        fixture.componentRef.setInput('layout', 'wrap-right');
        fixture.detectChanges();

        expect(fixture.nativeElement
            .querySelector('[aria-label="右环绕"]')
            ?.classList.contains('active')).toBe(true);
        expect(fixture.nativeElement
            .querySelector('[aria-label="左环绕"]')
            ?.classList.contains('active')).toBe(false);
    });
});
