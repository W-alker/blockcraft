import { ComponentFixture, TestBed } from '@angular/core/testing';
import { OverlayContainer } from '@angular/cdk/overlay';
import { CsIconRegistry } from '@cses/ui/icon';
import { BlockMenuComponent } from './block-menu';
import { BlockControllerPlugin } from '../index';

describe('BlockMenuComponent svg icons', () => {
    it('opens table width actions on hover and dispatches the existing commands', () => {
        TestBed.configureTestingModule({ imports: [BlockMenuComponent] });
        vi.useFakeTimers();
        let fixture: ComponentFixture<BlockMenuComponent> | undefined;
        try {
            const table = { flavour: 'table', props: {}, isAutoColumnWidth: true,
                fitColumnWidths: vi.fn().mockName('fit'),
                setEqualColumnWidths: vi.fn().mockName('equal'),
                optimizeColumnWidths: vi.fn().mockName('smart'),
            };
            const context = { activeBlock: table, findClosestBlock: () => table };
            const plugin = new BlockControllerPlugin();
            const items = (plugin as any).resolveTableMenu(context)[0].items;
            fixture = TestBed.createComponent(BlockMenuComponent);
            fixture.componentRef.setInput('items', items);
            fixture.componentInstance.itemAction.subscribe(event => (plugin as any).handleTableMenuAction(event, context));
            fixture.detectChanges();
            vi.advanceTimersByTime(0);
            const host = fixture.nativeElement as HTMLElement;
            const overlay = TestBed.inject(OverlayContainer).getContainerElement();
            overlay.style.setProperty('--bc-padding-sm', '4px');
            const trigger = Array.from(host.querySelectorAll('bc-float-toolbar-item'))
                .find(item => item.textContent?.trim() === '列宽调整')!;
            expect(trigger.querySelector('.bc_zidongliekuan')).not.toBeNull();
            expect(host.textContent).not.toContain('均分列宽');
            expect(host.textContent).not.toContain('智能调整列宽');
            expect(overlay.querySelector('bc-float-toolbar')).toBeNull();
            trigger.dispatchEvent(new MouseEvent('mouseenter'));
            vi.advanceTimersByTime(0);
            fixture.detectChanges();
            const actions = Array.from(overlay.querySelectorAll('bc-float-toolbar-item'));
            expect(actions.map(item => item.textContent?.trim())).toEqual(['适应宽度', '均分列宽', '智能调整列宽']);
            expect(overlay.querySelector('.bc_icon, cs-icon')).toBeNull();
            expect(getComputedStyle(actions[0]).display).not.toBe('none');
            expect(getComputedStyle(overlay.querySelector('.bc-float-toolbar__wrapper')!).width).toBe('200px');
            expect(getComputedStyle(overlay.querySelector('.bc-float-toolbar__wrapper')!).padding).toBe('4px');
            for (const action of actions) {
                const label = action.querySelector('span')!;
                expect(label.scrollWidth).toBeLessThanOrEqual(label.clientWidth);
            }
            actions[0].dispatchEvent(new MouseEvent('mousedown', { bubbles: true }));
            actions[1].dispatchEvent(new MouseEvent('mousedown', { bubbles: true }));
            actions[2].dispatchEvent(new MouseEvent('mousedown', { bubbles: true }));
            expect(table.fitColumnWidths).toHaveBeenCalledTimes(1);
            expect(table.setEqualColumnWidths).toHaveBeenCalledTimes(1);
            expect(table.optimizeColumnWidths).toHaveBeenCalledTimes(1);
            fixture.destroy();
            fixture = undefined;
            vi.advanceTimersByTime(0);
        }
        finally {
            fixture?.destroy();
            vi.useRealTimers();
        }
    });

    it('does not add or dispatch table tools for a descendant block', () => {
        const table = { flavour: 'table', setAutoColumnWidths: vi.fn().mockName('setAutoColumnWidths') };
        const context = { activeBlock: { flavour: 'paragraph' }, findClosestBlock: () => table };
        const plugin = new BlockControllerPlugin();
        expect((plugin as any).resolveTableMenu(context)).toEqual([]);
        expect((plugin as any).handleTableMenuAction({ item: { name: 'table-auto-width' } }, context)).toBe(false);
        expect(table.setAutoColumnWidths).not.toHaveBeenCalled();
    });

    it('renders sort action svgIcon through CsIconRegistry', async () => {
        await TestBed.configureTestingModule({
            imports: [BlockMenuComponent],
        }).compileComponents();

        const registry = TestBed.inject(CsIconRegistry);
        registry.register({
            name: 'bc_test_sort_icon',
            svg: '<svg viewBox="0 0 24 24"><path d="M4 7h16v2H4z"/></svg>',
        });

        const fixture = TestBed.createComponent(BlockMenuComponent);
        fixture.componentRef.setInput('items', [{
                type: 'sort',
                name: 'sort',
                label: '排序',
                actions: [{ key: 'asc', svgIcon: 'bc_test_sort_icon' }],
            }]);
        fixture.detectChanges();
        await fixture.whenStable();
        fixture.detectChanges();

        const host = fixture.nativeElement as HTMLElement;
        expect(host.querySelector('cs-icon[data-bc-svg-icon="bc_test_sort_icon"] svg')).not.toBeNull();
        expect(host.querySelector('.sort-action use')).toBeNull();
    });

    it('marks appearance dropdown and picker items for neutral hover styling', async () => {
        await TestBed.configureTestingModule({
            imports: [BlockMenuComponent],
        }).compileComponents();

        vi.useFakeTimers();
        const fixture = TestBed.createComponent(BlockMenuComponent);
        try {
            fixture.componentRef.setInput('items', [
                {
                    type: 'dropdown',
                    name: 'block-appearance',
                    label: '颜色',
                    menuWidth: 240,
                    items: [{ type: 'custom', name: 'block-appearance-colors', label: '色板' }],
                },
                {
                    type: 'custom',
                    name: 'block-appearance-colors',
                    label: '色板',
                },
            ]);
            fixture.detectChanges();

            const host = fixture.nativeElement as HTMLElement;
            expect(host.querySelector('bc-float-toolbar-item.appearance-menu-item'))
                .not.toBeNull();
            expect(host.querySelector('bc-float-toolbar-item.appearance-picker-item'))
                .not.toBeNull();
            const overlay = TestBed.inject(OverlayContainer).getContainerElement();
            overlay.style.setProperty('--bc-padding-sm', '4px');
            host.querySelector('.appearance-menu-item')!.dispatchEvent(new MouseEvent('mouseenter'));
            vi.advanceTimersByTime(0);
            fixture.detectChanges();
            const panel = overlay.querySelector('.bc-float-toolbar__wrapper')!;
            expect(getComputedStyle(panel).width).toBe('240px');
            expect(getComputedStyle(panel).padding).toBe('0px');
        }
        finally {
            fixture.destroy();
            vi.useRealTimers();
        }
    });

    it('prevents mousedown focus theft on switch controls while emitting switch actions once', () => {
        TestBed.configureTestingModule({ imports: [BlockMenuComponent] });
        const table = {
            flavour: 'table',
            props: { rowHead: false, colHead: false },
            isAutoColumnWidth: false,
            toggleHeaderRow: vi.fn().mockName('toggleHeaderRow'),
            toggleHeaderColumn: vi.fn().mockName('toggleHeaderColumn'),
        };
        const context = { activeBlock: table, findClosestBlock: () => table };
        const plugin = new BlockControllerPlugin();
        const items = (plugin as any).resolveTableMenu(context)[0].items;
        const fixture = TestBed.createComponent(BlockMenuComponent);
        fixture.componentRef.setInput('items', items);
        const events: any[] = [];
        fixture.componentInstance.itemAction.subscribe(event => {
            events.push(event);
            (plugin as any).handleTableMenuAction(event, context);
        });
        fixture.detectChanges();

        const host = fixture.nativeElement as HTMLElement;
        const rowSwitch = host.querySelector<HTMLElement>('cs-switch[aria-label="标题行"]')!;
        const colLabel = Array.from(host.querySelectorAll('bc-float-toolbar-item'))
            .find(item => item.textContent?.trim() === '标题列')!
            .querySelector('span')!;

        const down = new MouseEvent('mousedown', { bubbles: true, cancelable: true });
        rowSwitch.dispatchEvent(down);
        expect(down.defaultPrevented).toBe(true);
        expect(table.toggleHeaderRow).not.toHaveBeenCalled();

        rowSwitch.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
        expect(table.toggleHeaderRow).toHaveBeenCalledTimes(1);
        expect(events.map(e => [e.item.name, e.source, e.checked])).toEqual([['table-row-head', 'switch', true]]);

        const labelDown = new MouseEvent('mousedown', { bubbles: true, cancelable: true });
        colLabel.dispatchEvent(labelDown);
        expect(labelDown.defaultPrevented).toBe(true);
        expect(table.toggleHeaderColumn).toHaveBeenCalledTimes(1);
        expect(events.map(e => [e.item.name, e.source, e.checked])).toEqual([
            ['table-row-head', 'switch', true],
            ['table-col-head', 'switch', true],
        ]);

        fixture.destroy();
    });
});
