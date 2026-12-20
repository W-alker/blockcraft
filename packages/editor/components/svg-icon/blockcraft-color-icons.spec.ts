import { Component, provideZonelessChangeDetection } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { CsIconComponent, CsIconRegistry } from '@cses/ui';
import { BLOCKCRAFT_COLOR_ICONS, provideBlockCraftIcons, registerBlockCraftIcons, } from './blockcraft-color-icons';

@Component({
    standalone: true,
    imports: [CsIconComponent],
    template: `<cs-icon [csType]="type" useSvg></cs-icon>`,
})
class IconHostComponent {
    type = 'bc_daimakuai1';
}

describe('blockcraft-color-icons', () => {
    it('registers all built-in BlockCraft multicolor icons via provideBlockCraftIcons() under Zoneless mode', async () => {
        await TestBed.configureTestingModule({
            imports: [IconHostComponent],
            providers: [provideZonelessChangeDetection(), provideBlockCraftIcons()],
        }).compileComponents();

        const registry = TestBed.inject(CsIconRegistry);
        for (const def of BLOCKCRAFT_COLOR_ICONS) {
            expect(registry.resolveNamespaced(def.name)).toBeTruthy();
        }

        const fixture = TestBed.createComponent(IconHostComponent);
        await fixture.whenStable();

        const host = fixture.nativeElement as HTMLElement;
        expect(host.querySelector('cs-icon .cs-icon-inner svg path')).not.toBeNull();
        expect(host.querySelector('use')).toBeNull();
    });

    it('registers icons idempotently and preserves host overrides', () => {
        TestBed.configureTestingModule({
            providers: [provideZonelessChangeDetection()],
        });

        const registry = TestBed.inject(CsIconRegistry);
        const customSvg = '<svg viewBox="0 0 16 16"><circle cx="8" cy="8" r="6"/></svg>';
        registry.register({ name: 'bc_daimakuai1', svg: customSvg });

        registerBlockCraftIcons(registry);
        registerBlockCraftIcons(registry);

        expect(registry.resolveNamespaced('bc_daimakuai1')).toBe(customSvg);
        expect(registry.resolveNamespaced('bc_mermaid')).toBeTruthy();
    });

    it('falls back to symbol <use> reference in CsIconComponent when icon is unregistered', async () => {
        await TestBed.configureTestingModule({
            imports: [IconHostComponent],
            providers: [provideZonelessChangeDetection(), provideBlockCraftIcons()],
        }).compileComponents();

        const fixture = TestBed.createComponent(IconHostComponent);
        fixture.componentInstance.type = 'bc_unregistered_symbol_icon';
        await fixture.whenStable();

        const host = fixture.nativeElement as HTMLElement;
        const use = host.querySelector('cs-icon svg.cs-icon-symbol use');
        expect(use?.getAttribute('href')).toBe('#bc_unregistered_symbol_icon');
    });
});
