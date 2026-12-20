import { ChangeDetectorRef, Injector, runInInjectionContext } from '@angular/core';
import { OrderedPrefixToolbar } from './ordered-prefix-toolbar';
import { BcFloatToolbarItemComponent } from '../../../components';

function createToolbar() {
    const injector = Injector.create({
        providers: [{ provide: ChangeDetectorRef, useValue: { markForCheck: () => { } } as ChangeDetectorRef }],
    });
    return runInInjectionContext(injector, () => new OrderedPrefixToolbar());
}

describe('OrderedPrefixToolbar continuation', () => {
    it('allows the default segment to continue and clears that intent on reset', () => {
        const toolbar = createToolbar();
        const props: any = { order: 0 };
        const updateProps = vi.fn().mockName('updateProps').mockImplementation(patch => Object.assign(props, patch));
        toolbar.orderedBlock = { props, updateProps } as any;
        toolbar.checkMode();
        expect((toolbar as any).activeMode).toBe('');
        toolbar.onItemClicked({ name: 'continue' } as BcFloatToolbarItemComponent);
        expect(updateProps).toHaveBeenCalledWith({ start: 0, continuePrevious: true });
        toolbar.checkMode();
        expect((toolbar as any).activeMode).toBe('continue');
        toolbar.onItemClicked({ name: 'reset' } as BcFloatToolbarItemComponent);
        expect(updateProps).toHaveBeenCalledWith({ start: 1, continuePrevious: false, order: 0 });
        toolbar.ngOnDestroy();
    });

    it('does not write when the target is no longer writable', () => {
        const toolbar = createToolbar();
        const updateProps = vi.fn().mockName('updateProps');
        toolbar.orderedBlock = { props: {}, updateProps } as any;
        toolbar.isBlockAlive = () => false;
        toolbar.onItemClicked({ name: 'reset' } as BcFloatToolbarItemComponent);
        expect(updateProps).not.toHaveBeenCalled();
        toolbar.ngOnDestroy();
    });
});
