import { TestBed } from '@angular/core/testing';
import { CsIconRegistry } from '@cses/ui/icon';
import { BcFloatToolbarItemComponent } from './float-toolbar-item';

describe('BcFloatToolbarItemComponent', () => {
    it('renders svgIcon through CsIconRegistry without a global symbol sprite', async () => {
        await TestBed.configureTestingModule({
            imports: [BcFloatToolbarItemComponent],
        }).compileComponents();

        const registry = TestBed.inject(CsIconRegistry);
        registry.register({
            name: 'bc_test_toolbar_icon',
            svg: '<svg viewBox="0 0 24 24"><path d="M2 2h20v20H2z"/></svg>',
        });

        const fixture = TestBed.createComponent(BcFloatToolbarItemComponent);
        fixture.componentRef.setInput('svgIcon', 'bc_test_toolbar_icon');
        fixture.detectChanges();
        await fixture.whenStable();
        fixture.detectChanges();

        const host = fixture.nativeElement as HTMLElement;
        expect(host.querySelector('cs-icon[data-bc-svg-icon="bc_test_toolbar_icon"] svg')).not.toBeNull();
        expect(host.querySelector('use')).toBeNull();
    });

    it('falls back to a symbol use reference when svgIcon is not in CsIconRegistry', async () => {
        await TestBed.configureTestingModule({
            imports: [BcFloatToolbarItemComponent],
        }).compileComponents();

        const fixture = TestBed.createComponent(BcFloatToolbarItemComponent);
        fixture.componentRef.setInput('svgIcon', 'bc_test_sprite_only_icon');
        fixture.detectChanges();

        const host = fixture.nativeElement as HTMLElement;
        const use = host.querySelector('cs-icon[data-bc-svg-icon="bc_test_sprite_only_icon"] svg use');
        expect(use).not.toBeNull();
        expect(use?.getAttribute('href')).toBe('#bc_test_sprite_only_icon');
    });
});
