import { provideZonelessChangeDetection } from '@angular/core';
import { TestBed } from '@angular/core/testing';

function createFloatTextToolbar(): FloatTextToolbarComponent {
    return TestBed.runInInjectionContext(() => new FloatTextToolbarComponent());
}
import { By } from '@angular/platform-browser';
import { BcOverlayTriggerDirective, BUILTIN_BG_COLOR_LIST, BUILTIN_COLOR_LIST } from '../../../components';
import { FloatTextToolbarComponent } from "./toolbar.component";

describe("FloatTextToolbarComponent selection replay", () => {
    const selectionJSON = {
        anchor: { blockId: "p1", type: "text", offset: 0 },
        head: { blockId: "p1", type: "text", offset: 1 },
        commonParent: "root",
    };

    it("does not replay a saved selection after destroy", () => {
        const component = createFloatTextToolbar();
        const doc = {
            selection: {
                value: null,
                replay: vi.fn().mockName("replay"),
            },
        };
        component.doc = doc as any;
        component.ngOnDestroy();

        const result = (component as any).replaySelection(selectionJSON);

        expect(result).toBeNull();
        expect(doc.selection.replay).not.toHaveBeenCalled();
    });

    it("reports replay failure when the restored selection is cleared as stale", () => {
        const component = createFloatTextToolbar();
        const doc = {
            selection: {
                value: null,
                replay: vi.fn().mockName("replay"),
            },
        };
        component.doc = doc as any;

        const result = (component as any).replaySelection(selectionJSON);

        expect(result).toBeNull();
        expect(doc.selection.replay).toHaveBeenCalledWith(selectionJSON);
    });

    it("returns the restored live selection after replay", () => {
        const component = createFloatTextToolbar();
        const block = { id: "p1" };
        const selection = {
            anchor: { blockId: "p1", type: "text", offset: 0 },
            head: { blockId: "p1", type: "text", offset: 1 },
            start: { blockId: "p1", type: "text", offset: 0 },
            end: { blockId: "p1", type: "text", offset: 1 },
            commonParent: "p1",
            firstBlock: block,
            lastBlock: block,
        };
        const doc = {
            getBlockById: vi.fn().mockName("getBlockById").mockReturnValue(block),
            selection: {
                value: selection,
                replay: vi.fn().mockName("replay"),
            },
        };
        component.doc = doc as any;

        const result = (component as any).replaySelection(selectionJSON);

        expect(result).toBe(selection as any);
        expect(doc.selection.replay).toHaveBeenCalledWith(selectionJSON);
    });

    it("returns null when replay restores a selection with missing blocks", () => {
        const component = createFloatTextToolbar();
        const block = { id: "p1" };
        const selection = {
            anchor: { blockId: "p1", type: "text", offset: 0 },
            head: { blockId: "p1", type: "text", offset: 1 },
            start: { blockId: "p1", type: "text", offset: 0 },
            end: { blockId: "p1", type: "text", offset: 1 },
            commonParent: "p1",
            firstBlock: block,
            lastBlock: block,
        };
        const doc = {
            getBlockById: vi.fn().mockName("getBlockById").mockImplementation(() => {
                throw new Error("missing");
            }),
            selection: {
                value: selection,
                replay: vi.fn().mockName("replay"),
            },
        };
        component.doc = doc as any;

        const result = (component as any).replaySelection(selectionJSON);

        expect(result).toBeNull();
        expect(doc.selection.replay).toHaveBeenCalledWith(selectionJSON);
    });

    it("formats picked colors without resampling the native selection", () => {
        const component = createFloatTextToolbar();
        const recalculate = vi.fn().mockName("recalculate");
        const formatText = vi.fn().mockName("formatText");
        component.doc = { selection: { recalculate } } as any;
        component.utils = { formatText } as any;

        component.onColorPicked({ type: "color", color: "#123456", group: {} as any });
        component.onColorPicked({ type: "backColor", color: "transparent", group: {} as any });

        expect(vi.mocked(formatText).mock.calls).toEqual([
            [{ "s:color": "#123456" }],
            [{ "s:background": null }],
        ]);
        expect(recalculate).not.toHaveBeenCalled();
    });

    it("formats picked backgrounds without resampling the native selection", () => {
        const component = createFloatTextToolbar();
        const recalculate = vi.fn().mockName("recalculate");
        const formatText = vi.fn().mockName("formatText");
        component.doc = { selection: { recalculate } } as any;
        component.utils = { formatText } as any;

        component.onBgGraphPicked("grid");

        expect(formatText).toHaveBeenCalledTimes(1);

        expect(formatText).toHaveBeenCalledWith({ "a:bg": "grid" });
        expect(recalculate).not.toHaveBeenCalled();
    });
});


describe('FloatTextToolbarComponent readonly surface', () => {
    it('renders one labeled action with no format controls or divider and dispatches its click', async () => {
        await TestBed.configureTestingModule({ imports: [FloatTextToolbarComponent] }).compileComponents();
        const fixture = TestBed.createComponent(FloatTextToolbarComponent);
        fixture.componentRef.setInput('doc', { selection: { value: null } });
        fixture.componentRef.setInput('utils', {});
        fixture.componentRef.setInput('readonly', true);
        fixture.componentRef.setInput('extraItems', [{ name: 'comment', value: 'comment', label: '添加评论' }]);
        const clicked = vi.fn().mockName('clicked');
        fixture.componentInstance.onExtraItemClick.subscribe(clicked);
        fixture.detectChanges();
        const buttons = fixture.nativeElement.querySelectorAll('bc-float-toolbar-item');
        expect(buttons.length).toBe(1);
        expect(buttons[0].textContent).toContain('添加评论');
        expect(fixture.nativeElement.querySelector('.bc-float-toolbar__divider')).toBeNull();
        const event = new MouseEvent('mousedown', { bubbles: true, cancelable: true });
        buttons[0].dispatchEvent(event);
        expect(event.defaultPrevented).toBe(true);
        expect(clicked).toHaveBeenCalledTimes(1);
        fixture.destroy();
    });

    it('rejects direct format commands when readonly', () => {
        const component = createFloatTextToolbar();
        component.readonly = true;
        component.utils = { formatText: vi.fn(), updateBlockProps: vi.fn(), transformBlocks: vi.fn() } as any;
        component.onItemClicked({ name: 'bold', value: true } as any);
        component.onColorPicked({ type: 'color', color: '#123456', group: {} as any });
        component.onBgGraphPicked('r1');
        component.setProps({ heading: 1 });
        component.transformList('bullet');
        component.onLink();
        component.onInlineFormula();
        expect(component.utils.formatText).not.toHaveBeenCalled();
        expect(component.utils.updateBlockProps).not.toHaveBeenCalled();
        expect(component.utils.transformBlocks).not.toHaveBeenCalled();
        expect(component.activeColors).toEqual({});
        expect(component.activeAttrs.size).toBe(0);
    });
});

describe('FloatTextToolbarComponent color and background graph active highlight', () => {
    for (const zoneless of [false, true]) {
        it(`highlights picked font color, background color, and background graph in overlay DOM (${zoneless ? 'zoneless' : 'zone'})`, async () => {
            await TestBed.configureTestingModule({
                imports: [FloatTextToolbarComponent],
                providers: zoneless ? [provideZonelessChangeDetection()] : [],
            }).compileComponents();

            const fixture = TestBed.createComponent(FloatTextToolbarComponent);
            const state = {
                attrs: new Map<string, any>(),
                colors: { color: null as string | null, backColor: null as string | null },
            };
            const selection = {
                isInSameBlock: true,
                collapsed: false,
                start: { blockId: 'p1', type: 'text', offset: 0 },
                end: { blockId: 'p1', type: 'text', offset: 4 },
            };
            const formatText = vi.fn().mockName('formatText').mockImplementation((patch: Record<string, any>) => {
                if ('s:color' in patch)
                    state.colors.color = patch['s:color'];
                if ('s:background' in patch)
                    state.colors.backColor = patch['s:background'];
                if ('a:bg' in patch) {
                    if (patch['a:bg'] == null)
                        state.attrs.delete('bg');
                    else
                        state.attrs.set('bg', patch['a:bg']);
                }
            });
            const getCurrentCommonAttrs = vi.fn().mockName('getCurrentCommonAttrs').mockImplementation(() => ({
                attrs: new Map(state.attrs),
                colors: { ...state.colors },
                props: {},
            }));

            fixture.componentRef.setInput('doc', { selection: { value: selection } });
            fixture.componentRef.setInput('utils', { formatText, getCurrentCommonAttrs });
            fixture.componentRef.setInput('activeAttrs', new Map());
            fixture.componentRef.setInput('activeColors', { color: null, backColor: null });
            fixture.componentRef.setInput('activeProps', {});
            fixture.detectChanges();

            const triggers = fixture.debugElement.queryAll(By.directive(BcOverlayTriggerDirective));
            const colorTrigger = triggers
                .map(de => de.injector.get(BcOverlayTriggerDirective))
                .find((_, idx) => triggers[idx].nativeElement.querySelector('.bc_bianji') !== null)!;
            expect(colorTrigger).toBeDefined();

            colorTrigger.openOverlay(true);
            fixture.detectChanges();

            const picker = document.body.querySelector('bc-color-picker') as HTMLElement;
            expect(picker).not.toBeNull();
            const groups = picker.querySelectorAll('.bc-color-group');
            const fontItems = Array.from<HTMLElement>(groups[0].querySelectorAll('.bc-color-group-list__item'));
            const bgItems = Array.from<HTMLElement>(groups[1].querySelectorAll('.bc-color-group-list__item'));
            const bgGraphItems = Array.from<HTMLElement>(picker.querySelectorAll('.bg-graph-item'));

            // Initial unset state highlights default font color, transparent background, and none bg-graph.
            expect(fontItems[0].classList.contains('active')).toBe(true);
            expect(bgItems[0].classList.contains('active')).toBe(true);
            expect(bgGraphItems[0].classList.contains('active')).toBe(true);

            // Pick red font color via real mousedown event.
            fontItems[9].dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true }));
            await fixture.whenStable();
            fixture.detectChanges();

            expect(formatText).toHaveBeenCalledWith({ 's:color': BUILTIN_COLOR_LIST[9].value });
            expect(fontItems[9].classList.contains('active')).toBe(true);
            expect(fontItems[0].classList.contains('active')).toBe(false);

            // Pick yellow background color via real mousedown event.
            bgItems[4].dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true }));
            await fixture.whenStable();
            fixture.detectChanges();

            expect(formatText).toHaveBeenCalledWith({ 's:background': BUILTIN_BG_COLOR_LIST[4].value });
            expect(bgItems[4].classList.contains('active')).toBe(true);
            expect(bgItems[0].classList.contains('active')).toBe(false);

            // Pick rounded background graph via real click event.
            bgGraphItems[1].click();
            await fixture.whenStable();
            fixture.detectChanges();

            expect(formatText).toHaveBeenCalledWith({ 'a:bg': 'r1' });
            expect(bgGraphItems[1].classList.contains('bg-graph-item')).toBe(true);
            expect(bgGraphItems[1].classList.contains('radius-1')).toBe(true);
            expect(bgGraphItems[1].classList.contains('active')).toBe(true);
            expect(bgGraphItems[0].classList.contains('active')).toBe(false);

            // Reset background color to transparent and background graph to none.
            bgItems[0].dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true }));
            bgGraphItems[0].click();
            await fixture.whenStable();
            fixture.detectChanges();

            expect(bgItems[0].classList.contains('active')).toBe(true);
            expect(bgItems[4].classList.contains('active')).toBe(false);
            expect(bgGraphItems[0].classList.contains('active')).toBe(true);
            expect(bgGraphItems[1].classList.contains('active')).toBe(false);

            fixture.destroy();
        });
    }
});
