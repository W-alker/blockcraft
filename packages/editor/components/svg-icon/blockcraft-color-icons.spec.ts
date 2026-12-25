import { Component, provideZonelessChangeDetection } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { CsIconComponent, CsIconRegistry } from '@cses/ui/icon';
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
        expect(BLOCKCRAFT_COLOR_ICONS.some(def => def.name === 'bc_fenyefu')).toBe(true);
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

    it('binds built-in UI duotone icon paths via inline CSS variables while keeping brand icons fixed', () => {
        const brandIconNames = new Set(['bc_shuqian', 'bc_Figma', 'bc_juejin', 'bc_mermaid']);

        for (const def of BLOCKCRAFT_COLOR_ICONS) {
            expect(def.svg).toBeTruthy();
            const svg = def.svg ?? '';
            // Avoid SVG presentation attribute fill="var(...)" for Safari/WKWebView compatibility.
            expect(svg).not.toMatch(/\bfill="var\(/i);

            if (brandIconNames.has(def.name)) {
                expect(svg).not.toContain('--bc-svg-icon-');
                continue;
            }

            const doc = new DOMParser().parseFromString(svg, 'image/svg+xml');
            const paths = Array.from(doc.querySelectorAll('path'));
            expect(paths.length).toBeGreaterThan(0);

            for (const path of paths) {
                const attrFill = (path.getAttribute('fill') ?? '').toUpperCase();
                const inlineStyle = path.getAttribute('style') ?? '';
                if (attrFill === '#333333' || attrFill === '#22282F') {
                    expect(inlineStyle).toContain(`var(--bc-svg-icon-color, var(--bc-color, ${attrFill}))`);
                } else if (attrFill === '#4857E2') {
                    expect(inlineStyle).toContain('var(--bc-svg-icon-accent-color, var(--bc-active-color, #4857E2))');
                }
            }
        }
    });

    it('resolves duotone icon fills dynamically across unthemed, dark-mode, slash-menu color, and custom token overrides', async () => {
        await TestBed.configureTestingModule({
            imports: [IconHostComponent],
            providers: [provideZonelessChangeDetection(), provideBlockCraftIcons()],
        }).compileComponents();

        const fixture = TestBed.createComponent(IconHostComponent);
        fixture.componentInstance.type = 'bc_wuxuliebiao-color';
        await fixture.whenStable();

        const host = fixture.nativeElement as HTMLElement;
        const paths = host.querySelectorAll<SVGPathElement>('cs-icon .cs-icon-inner svg path');
        expect(paths.length).toBe(2);
        const [neutralPath, accentPath] = Array.from(paths);

        // 1. Unthemed fallback (no --bc-* variables set)
        expect(getComputedStyle(neutralPath).fill).toBe('rgb(51, 51, 51)');
        expect(getComputedStyle(accentPath).fill).toBe('rgb(72, 87, 226)');

        // 2. Dark theme via --bc-color / --bc-active-color, even when ancestor sets color: var(--bc-active-color) (like slash menu)
        host.style.setProperty('--bc-color', '#dbe7f2');
        host.style.setProperty('--bc-active-color', '#6b7aff');
        host.style.color = 'var(--bc-active-color)';
        expect(getComputedStyle(neutralPath).fill).toBe('rgb(219, 231, 242)');
        expect(getComputedStyle(accentPath).fill).toBe('rgb(107, 122, 255)');

        // 3. Dedicated --bc-svg-icon-* override takes precedence over --bc-color / --bc-active-color
        host.style.setProperty('--bc-svg-icon-color', '#e3e3e3');
        host.style.setProperty('--bc-svg-icon-accent-color', '#8fa0ff');
        expect(getComputedStyle(neutralPath).fill).toBe('rgb(227, 227, 227)');
        expect(getComputedStyle(accentPath).fill).toBe('rgb(143, 160, 255)');
    });
});
