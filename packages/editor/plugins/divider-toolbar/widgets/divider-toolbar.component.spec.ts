import { TestBed } from '@angular/core/testing';
import { DividerToolbarComponent } from './divider-toolbar.component';

describe('DividerToolbarComponent', () => {
    it('provides a single accessible style button and reports explicit activation', () => {
        const fixture = TestBed.configureTestingModule({ imports: [DividerToolbarComponent] })
            .createComponent(DividerToolbarComponent);
        const toggle = vi.spyOn(fixture.componentInstance.toggle, 'emit').mockReturnValue(undefined);
        fixture.detectChanges();
        const buttons = fixture.nativeElement.querySelectorAll('button') as NodeListOf<HTMLButtonElement>;
        expect(buttons.length).toBe(1);
        expect(buttons[0].getAttribute('aria-label')).toBe('分割线样式');
        expect(buttons[0].getAttribute('aria-expanded')).toBe('false');
        buttons[0].click();
        expect(toggle).toHaveBeenCalledTimes(1);
        fixture.componentRef.setInput('expanded', true);
        fixture.detectChanges();
        expect(buttons[0].getAttribute('aria-expanded')).toBe('true');
        fixture.destroy();
    });

    it('keeps transparent button background before initial change detection so cs-btn-text causes no flash', () => {
        const fixture = TestBed.configureTestingModule({ imports: [DividerToolbarComponent] })
            .createComponent(DividerToolbarComponent);
        const button = fixture.nativeElement.querySelector('button') as HTMLButtonElement;
        expect(getComputedStyle(button).backgroundColor).toBe('rgba(0, 0, 0, 0)');
        fixture.detectChanges();
        expect(button.classList.contains('cs-btn-text')).toBe(true);
        expect(getComputedStyle(button).backgroundColor).toBe('rgba(0, 0, 0, 0)');
        fixture.destroy();
    });
});
