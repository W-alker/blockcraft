import { ChangeDetectionStrategy, ChangeDetectorRef, Component, ElementRef, provideZonelessChangeDetection, ViewChild } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { BehaviorSubject, Subject } from 'rxjs';
import { WeatherSettingsComponent } from '../../blocks/dynamic-material-blocks/weather/weather-settings.component';
import { ResizeContainerComponent } from '../../components/block-resizer/resize-container';
import { ShapeResizerComponent } from '../../blocks/shape-block/shape-resizer.component';
import { FixedToolbarLayoutController } from '../../plugins/fixed-toolbar/widgets/fixed-toolbar-layout.controller';
import { FindReplaceDialog } from '../../plugins/findReplace/widgets/find-replace-dialog';
import { MentionDialog } from '../../plugins/mention/widget/mention-dialog';

@Component({
    standalone: true,
    changeDetection: ChangeDetectionStrategy.OnPush,
    imports: [ResizeContainerComponent],
    template: `
    <div #wrap style="width: 300px; height: 120px; position: relative;">
      <block-resizer
        [container]="wrap"
        [maxWidth]="600"
        (widthChange)="onWidthChange($event)"
        (resizeEnd)="ended = true" />
    </div>
    <span class="committed-width">{{ committedWidth }}</span>
  `,
})
class ZonelessResizeHostComponent {
    @ViewChild('wrap', { static: true })
    wrap!: ElementRef<HTMLElement>;
    committedWidth = 0;
    ended = false;
    constructor(readonly cdr: ChangeDetectorRef) { }
    onWidthChange(width: number) {
        this.committedWidth = width;
        this.cdr.markForCheck();
    }
}

describe('Zoneless compatibility', () => {
    it('updates WeatherSettingsComponent view on external onPropsChange without NgZone', async () => {
        await TestBed.configureTestingModule({
            imports: [WeatherSettingsComponent],
            providers: [provideZonelessChangeDetection()],
        }).compileComponents();

        const onPropsChange = new Subject<Map<string, unknown>>();
        const onMetaUpdate$ = new Subject<{
            transactions: Array<{
                blockId: string;
            }>;
        }>();
        const block: any = {
            id: 'weather-1',
            isReadonly: false,
            props: { style: 'classic', bg: '#ffffff' },
            meta: {},
            onPropsChange,
            doc: {
                onMetaUpdate$,
                subscribeReadonlyChange: () => ({ unsubscribe() { } }),
                model: { exists: () => true },
                crud: { undoManager: { stopCapturing() { } }, transact: (fn: () => void) => fn() },
            },
            updateProps: vi.fn().mockName('updateProps'),
            updateMeta: vi.fn().mockName('updateMeta'),
        };

        const fixture = TestBed.createComponent(WeatherSettingsComponent);
        fixture.componentRef.setInput('block', block);
        await fixture.whenStable();

        block.props = { style: 'classic', bg: 'transparent' };
        onPropsChange.next(new Map([['bg', {}]]));
        await fixture.whenStable();

        expect(fixture.componentInstance.props.bg).toBe('transparent');
    });

    it('collapses FixedToolbarLayoutController groups via markForCheck without NgZone', () => {
        const cdr = { markForCheck: vi.fn().mockName('markForCheck') } as unknown as ChangeDetectorRef;
        const controller = new FixedToolbarLayoutController(cdr);
        expect(controller.toolbarLayout).toBe('wide');
        expect((controller as any).collapseNextPriorityGroup()).toBe(true);
        expect(controller.overflowedGroups.size).toBeGreaterThan(0);
        expect(cdr.markForCheck).toHaveBeenCalledTimes(1);
        (controller as any).updateToolbarLayout('balanced');
        expect(controller.toolbarLayout).toBe('balanced');
        expect(cdr.markForCheck).toHaveBeenCalledTimes(2);
        controller.destroy();
    });

    it('emits ResizeContainerComponent commit and end outputs without ngZone.run', async () => {
        await TestBed.configureTestingModule({
            imports: [ZonelessResizeHostComponent],
            providers: [provideZonelessChangeDetection()],
        }).compileComponents();

        const fixture = TestBed.createComponent(ZonelessResizeHostComponent);
        await fixture.whenStable();

        const handle = fixture.nativeElement.querySelector('.block-resizer__bar--right') as HTMLElement;
        expect(handle).not.toBeNull();
        handle.setPointerCapture = () => { };
        handle.releasePointerCapture = () => { };
        handle.dispatchEvent(new PointerEvent('pointerdown', {
            pointerId: 1, button: 0, isPrimary: true, clientX: 300, clientY: 50, bubbles: true,
        }));
        window.dispatchEvent(new PointerEvent('pointermove', {
            pointerId: 1, isPrimary: true, clientX: 360, clientY: 50, bubbles: true,
        }));
        window.dispatchEvent(new PointerEvent('pointerup', {
            pointerId: 1, button: 0, isPrimary: true, clientX: 360, clientY: 50, bubbles: true,
        }));
        await fixture.whenStable();

        expect(fixture.componentInstance.committedWidth).toBe(360);
        expect(fixture.componentInstance.ended).toBe(true);
        expect(fixture.nativeElement.querySelector('.committed-width')?.textContent?.trim()).toBe('360');
    });

    it('emits ShapeResizerComponent resizeCommit without ngZone.run under Zoneless', async () => {
        await TestBed.configureTestingModule({
            imports: [ShapeResizerComponent],
            providers: [provideZonelessChangeDetection()],
        }).compileComponents();

        const target = document.createElement('div');
        target.style.width = '120px';
        target.style.height = '80px';
        document.body.appendChild(target);

        try {
            const fixture = TestBed.createComponent(ShapeResizerComponent);
            fixture.componentRef.setInput('target', target);
            const commits: Array<{
                width: number;
                height: number;
            }> = [];
            fixture.componentInstance.resizeCommit.subscribe(event => commits.push(event));
            await fixture.whenStable();

            const eastHandle = fixture.nativeElement.querySelector('[data-handle="east"]') as HTMLElement;
            expect(eastHandle).not.toBeNull();
            eastHandle.setPointerCapture = () => { };
            eastHandle.releasePointerCapture = () => { };
            eastHandle.dispatchEvent(new PointerEvent('pointerdown', {
                pointerId: 2, button: 0, isPrimary: true, clientX: 120, clientY: 40, bubbles: true,
            }));
            window.dispatchEvent(new PointerEvent('pointerup', {
                pointerId: 2, button: 0, isPrimary: true, clientX: 170, clientY: 40, bubbles: true,
            }));
            await fixture.whenStable();

            expect(commits.length).toBe(1);
            expect(Math.round(commits[0].width)).toBe(170);
        }
        finally {
            target.remove();
        }
    });

    it('updates FindReplaceDialog match count under OnPush + Zoneless', async () => {
        await TestBed.configureTestingModule({
            imports: [FindReplaceDialog],
            providers: [provideZonelessChangeDetection()],
        }).compileComponents();

        const stateChange$ = new Subject<void>();
        const helper: any = {
            stateChange$,
            regFlagList: [{ name: 'i', value: 'i', checked: false, title: '忽略大小写' }],
            matchedList: [],
            matchIndex: 0,
            nonReplaceableCount: 0,
            nonReplaceableTooltip: '',
            hasReplaceableMatches: false,
            clearAll: vi.fn().mockName('clearAll'),
            findAll: vi.fn().mockName('findAll'),
            findNext: vi.fn().mockName('findNext'),
            findPrev: vi.fn().mockName('findPrev'),
            replaceOne: vi.fn().mockName('replaceOne'),
            replaceAll: vi.fn().mockName('replaceAll'),
            toggleFlag: vi.fn().mockName('toggleFlag'),
        };
        const doc: any = { readonlySwitch$: new BehaviorSubject(false) };

        const fixture = TestBed.createComponent(FindReplaceDialog);
        fixture.componentRef.setInput('doc', doc);
        fixture.componentRef.setInput('helper', helper);
        await fixture.whenStable();

        const host = fixture.nativeElement as HTMLElement;
        expect(host.querySelector('.match-info')?.hasAttribute('hidden')).toBe(true);

        helper.matchedList = [{ replaceable: true }, { replaceable: true }];
        helper.matchIndex = 1;
        helper.hasReplaceableMatches = true;
        stateChange$.next();
        await fixture.whenStable();

        expect(host.querySelector('.match-info')?.hasAttribute('hidden')).toBe(false);
        expect(host.querySelector('.match-info')?.textContent?.trim()).toBe('2/2');
    });

    it('renders and switches MentionDialog @for tabs under Zoneless', async () => {
        await TestBed.configureTestingModule({
            imports: [MentionDialog],
            providers: [provideZonelessChangeDetection()],
        }).compileComponents();

        const fixture = TestBed.createComponent(MentionDialog);
        fixture.componentRef.setInput('list', [{ id: '1', name: 'Alice' }]);
        await fixture.whenStable();

        const host = fixture.nativeElement as HTMLElement;
        const tabs = host.querySelectorAll<HTMLElement>('.tab-btn-list__item');
        expect(tabs.length).toBe(2);
        expect(tabs[0].classList.contains('active')).toBe(true);

        tabs[1].dispatchEvent(new MouseEvent('mousedown', { bubbles: true }));
        await fixture.whenStable();

        expect(tabs[1].classList.contains('active')).toBe(true);
        expect(host.textContent).toContain("'doc' ---> Alice");
    });
});
