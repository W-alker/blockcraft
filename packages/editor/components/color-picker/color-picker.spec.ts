import { TestBed } from '@angular/core/testing';
import { ColorPickerComponent } from './color-picker';
import { BUILTIN_BG_COLOR_LIST, BUILTIN_COLOR_LIST } from './const';

describe('ColorPickerComponent active highlight', () => {
    it('highlights default font color and transparent background when activeColors are unset', async () => {
        await TestBed.configureTestingModule({ imports: [ColorPickerComponent] }).compileComponents();
        const fixture = TestBed.createComponent(ColorPickerComponent);
        fixture.componentRef.setInput('activeColors', { color: null, backColor: null });
        fixture.detectChanges();

        const groups = fixture.nativeElement.querySelectorAll('.bc-color-group');
        const fontItems = Array.from<HTMLElement>(groups[0].querySelectorAll('.bc-color-group-list__item'));
        const bgItems = Array.from<HTMLElement>(groups[1].querySelectorAll('.bc-color-group-list__item'));

        expect(fontItems[0].classList.contains('active')).toBe(true);
        expect(fontItems.slice(1).some(el => el.classList.contains('active'))).toBe(false);
        expect(bgItems[0].classList.contains('active')).toBe(true);
        expect(bgItems.slice(1).some(el => el.classList.contains('active'))).toBe(false);
        fixture.destroy();
    });

    it('matches active font and background colors case-insensitively and updates on new input reference', async () => {
        await TestBed.configureTestingModule({ imports: [ColorPickerComponent] }).compileComponents();
        const fixture = TestBed.createComponent(ColorPickerComponent);
        fixture.componentRef.setInput('activeColors', {
            color: BUILTIN_COLOR_LIST[9].value.toLowerCase(),
            backColor: BUILTIN_BG_COLOR_LIST[4].value.toLowerCase(),
        });
        fixture.detectChanges();

        const groups = fixture.nativeElement.querySelectorAll('.bc-color-group');
        const fontItems = Array.from<HTMLElement>(groups[0].querySelectorAll('.bc-color-group-list__item'));
        const bgItems = Array.from<HTMLElement>(groups[1].querySelectorAll('.bc-color-group-list__item'));

        expect(fontItems[0].classList.contains('active')).toBe(false);
        expect(fontItems[9].classList.contains('active')).toBe(true);
        expect(bgItems[0].classList.contains('active')).toBe(false);
        expect(bgItems[4].classList.contains('active')).toBe(true);

        fixture.componentRef.setInput('activeColors', {
            color: 'var(--bc-color)',
            backColor: 'transparent',
        });
        fixture.detectChanges();

        expect(fontItems[0].classList.contains('active')).toBe(true);
        expect(fontItems[9].classList.contains('active')).toBe(false);
        expect(bgItems[0].classList.contains('active')).toBe(true);
        expect(bgItems[4].classList.contains('active')).toBe(false);
        fixture.destroy();
    });

    it('emits picked color on mousedown while keeping selection focus', async () => {
        await TestBed.configureTestingModule({ imports: [ColorPickerComponent] }).compileComponents();
        const fixture = TestBed.createComponent(ColorPickerComponent);
        const picked = vi.fn().mockName('colorPicked');
        fixture.componentInstance.colorPicked.subscribe(picked);
        fixture.detectChanges();

        const groups = fixture.nativeElement.querySelectorAll('.bc-color-group');
        const redItem = groups[0].querySelectorAll('.bc-color-group-list__item')[9] as HTMLElement;
        const event = new MouseEvent('mousedown', { bubbles: true, cancelable: true });
        redItem.dispatchEvent(event);

        expect(event.defaultPrevented).toBe(true);
        expect(picked).toHaveBeenCalledTimes(1);
        expect(picked).toHaveBeenCalledWith(expect.objectContaining({
            type: 'color',
            color: BUILTIN_COLOR_LIST[9].value,
        }));
        fixture.destroy();
    });
});
