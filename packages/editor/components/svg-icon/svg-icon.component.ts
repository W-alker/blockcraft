import {
  ChangeDetectionStrategy,
  Component,
  ViewEncapsulation,
  computed,
  effect,
  inject,
  input,
  signal,
} from '@angular/core';
import {DomSanitizer, SafeHtml} from '@angular/platform-browser';
import {CsIconRegistry} from '@cses/ui';

@Component({
  selector: 'bc-svg-icon',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  encapsulation: ViewEncapsulation.None,
  host: {
    class: 'bc-svg-icon',
    '[attr.data-bc-svg-icon]': 'iconName() || null',
    '[attr.aria-hidden]': '"true"',
  },
  template: `
    @if (svgContent(); as svg) {
      <span class="bc-svg-icon__inner" [innerHTML]="svg"></span>
    } @else if (iconName(); as name) {
      @if (!isBuiltIn()) {
        <svg class="bc-svg-icon__use" aria-hidden="true" focusable="false">
          <use [attr.href]="'#' + name" [attr.xlink:href]="'#' + name"></use>
        </svg>
      }
    }
  `,
  styles: [`
    bc-svg-icon {
      display: inline-flex;
      align-items: center;
      justify-content: center;
      width: 1em;
      height: 1em;
      line-height: 1;
      flex: none;
      vertical-align: middle;
      fill: currentColor;
      overflow: visible;
    }

    bc-svg-icon > .bc-svg-icon__inner {
      display: inline-flex;
      align-items: center;
      justify-content: center;
      width: 100%;
      height: 100%;
      line-height: 1;
    }

    bc-svg-icon svg {
      display: block;
      width: 100%;
      height: 100%;
      fill: currentColor;
      overflow: visible;
    }
  `],
})
export class BcSvgIconComponent {
  private readonly registry = inject(CsIconRegistry, {optional: true});
  private readonly sanitizer = inject(DomSanitizer);

  readonly svgIcon = input<string | null | undefined>(undefined);

  private readonly loadedBuiltIn = signal<{name: string; svg: string} | null>(null);
  private loadRevision = 0;

  protected readonly iconName = computed(() => this.svgIcon()?.trim() ?? '');

  protected readonly isBuiltIn = computed(() => {
    const name = this.iconName();
    return !!name && !!this.registry?.isBuiltIn(name);
  });

  protected readonly svgContent = computed<SafeHtml | null>(() => {
    const name = this.iconName();
    if (!name) return null;

    const registered = this.registry?.resolveNamespaced(name);
    if (registered) {
      return this.sanitizer.bypassSecurityTrustHtml(registered);
    }

    const loaded = this.loadedBuiltIn();
    if (loaded?.name === name) {
      return this.sanitizer.bypassSecurityTrustHtml(loaded.svg);
    }

    return null;
  });

  constructor() {
    effect(() => {
      const name = this.iconName();
      const registry = this.registry;
      const revision = ++this.loadRevision;
      this.loadedBuiltIn.set(null);

      if (!name || !registry || !registry.isBuiltIn(name) || registry.resolveNamespaced(name)) {
        return;
      }

      void registry.resolveBuiltIn(name).then(svg => {
        if (revision === this.loadRevision && svg) {
          this.loadedBuiltIn.set({name, svg});
        }
      });
    });
  }
}
