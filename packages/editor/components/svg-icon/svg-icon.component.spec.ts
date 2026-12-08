import {provideZonelessChangeDetection} from '@angular/core';
import {TestBed} from '@angular/core/testing';
import {CsIconRegistry} from '@cses/ui';
import {BcSvgIconComponent} from './svg-icon.component';

describe('BcSvgIconComponent', () => {
  it('renders registered SVG icon from CsIconRegistry under Zoneless mode', async () => {
    await TestBed.configureTestingModule({
      imports: [BcSvgIconComponent],
      providers: [provideZonelessChangeDetection()],
    }).compileComponents();

    const registry = TestBed.inject(CsIconRegistry);
    registry.register({
      name: 'bc_zoneless_test_icon',
      svg: '<svg viewBox="0 0 16 16"><circle cx="8" cy="8" r="6"/></svg>',
    });

    const fixture = TestBed.createComponent(BcSvgIconComponent);
    fixture.componentRef.setInput('svgIcon', 'bc_zoneless_test_icon');
    await fixture.whenStable();

    const host = fixture.nativeElement as HTMLElement;
    expect(host.getAttribute('data-bc-svg-icon')).toBe('bc_zoneless_test_icon');
    expect(host.querySelector('.bc-svg-icon__inner svg circle')).not.toBeNull();
    expect(host.querySelector('use')).toBeNull();
  });

  it('falls back to symbol <use> reference when icon is not registered', async () => {
    await TestBed.configureTestingModule({
      imports: [BcSvgIconComponent],
      providers: [provideZonelessChangeDetection()],
    }).compileComponents();

    const fixture = TestBed.createComponent(BcSvgIconComponent);
    fixture.componentRef.setInput('svgIcon', 'bc_unregistered_symbol_icon');
    await fixture.whenStable();

    const host = fixture.nativeElement as HTMLElement;
    const use = host.querySelector('svg.bc-svg-icon__use use');
    expect(use?.getAttribute('href')).toBe('#bc_unregistered_symbol_icon');
  });

  it('resolves built-in CsIconRegistry icons asynchronously under Zoneless mode', async () => {
    await TestBed.configureTestingModule({
      imports: [BcSvgIconComponent],
      providers: [provideZonelessChangeDetection()],
    }).compileComponents();

    const registry = TestBed.inject(CsIconRegistry);
    spyOn(registry, 'isBuiltIn').and.returnValue(true);
    spyOn(registry, 'resolveBuiltIn').and.resolveTo('<svg viewBox="0 0 24 24"><rect width="20" height="20"/></svg>');

    const fixture = TestBed.createComponent(BcSvgIconComponent);
    fixture.componentRef.setInput('svgIcon', 'file-pdf');
    await fixture.whenStable();

    const host = fixture.nativeElement as HTMLElement;
    expect(host.querySelector('.bc-svg-icon__inner svg rect')).not.toBeNull();
    expect(host.querySelector('use')).toBeNull();
  });
});
