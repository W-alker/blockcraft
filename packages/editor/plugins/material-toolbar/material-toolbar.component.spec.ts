import { TestBed } from '@angular/core/testing';
import { Subject } from 'rxjs';
import { MaterialToolbarComponent } from './material-toolbar.component';

describe('MaterialToolbarComponent', () => {
    function setup() {
        const updates = new Subject<void>();
        const placement = {
            isInObjectGroup: () => false,
            getObjectLayout: () => 'over',
            supportsObjectLayout: () => true,
            getState: () => ({ mode: 'absolute' }),
            canMoveForward: () => true,
            canMoveBackward: () => true,
            moveForward: vi.fn().mockName('moveForward'),
            moveBackward: vi.fn().mockName('moveBackward'),
        };
        const doc = {
            isReadonly: false, model: { exists: () => true },
            vm: { get: () => ({ instance: block }) }, placement,
            onChildrenUpdate$: updates, onPropsUpdate$: new Subject(),
            readonlyManager: { stateChange$: new Subject() },
            crud: { undoManager: { stopCapturing: vi.fn().mockName('stopCapturing') } },
        };
        const block = { id: 'material', flavour: 'person-card', isReadonly: false, doc };
        const fixture = TestBed.createComponent(MaterialToolbarComponent);
        fixture.componentRef.setInput('block', block);
        fixture.detectChanges();
        return { fixture, doc, block, placement, updates };
    }

    beforeEach(() => TestBed.configureTestingModule({ imports: [MaterialToolbarComponent] }));

    it('shows a compact rail with layout in a secondary panel, without inventing person settings', () => {
        const { fixture } = setup();
        expect(getComputedStyle(fixture.nativeElement.querySelector('nav')).display).toBe('flex');
        expect(fixture.nativeElement.querySelector('[aria-label="上移一层"]')).toBeNull();
        fixture.nativeElement.querySelector('[aria-label="布局"]').click();
        fixture.detectChanges();
        expect(fixture.nativeElement.querySelector('[aria-label="上移一层"]')).not.toBeNull();
        expect(fixture.nativeElement.querySelector('[aria-label="日期设置"]')).toBeNull();
    });

    it('refreshes limits after sibling reorder and releases subscriptions on destroy', () => {
        vi.useFakeTimers();
        vi.setSystemTime(new Date());
        let fixture: ReturnType<typeof setup>['fixture'] | undefined;
        try {
            const h = setup();
            fixture = h.fixture;
            const { placement, updates } = h;
            fixture.nativeElement.querySelector('[aria-label="布局"]').click();
            fixture.detectChanges();
            const button = fixture.nativeElement.querySelector('[aria-label="上移一层"]') as HTMLButtonElement;
            expect(button.disabled).toBe(false);
            placement.canMoveForward = () => false;
            updates.next();
            vi.advanceTimersByTime(0);
            fixture.detectChanges();
            expect(button.disabled).toBe(true);
            fixture.destroy();
            fixture = undefined;
            expect(updates.observed).toBe(false);
        }
        finally {
            fixture?.destroy();
            vi.useRealTimers();
        }
    });

    for (const boundary of ['readonly', 'locked', 'deleted', 'replaced', 'grouped', 'flow', 'edge']) {
        it(`rejects a stale action after target becomes ${boundary}`, () => {
            const { fixture, doc, block, placement } = setup();
            if (boundary === 'readonly')
                doc.isReadonly = true;
            if (boundary === 'locked')
                block.isReadonly = true;
            if (boundary === 'deleted')
                doc.model.exists = () => false;
            if (boundary === 'replaced')
                doc.vm.get = () => ({ instance: {} as typeof block });
            if (boundary === 'grouped')
                placement.isInObjectGroup = () => true;
            if (boundary === 'flow')
                placement.getState = () => ({ mode: 'relative' });
            if (boundary === 'edge')
                placement.canMoveForward = () => false;
            (fixture.componentInstance as any).move('forward');
            expect(placement.moveForward).not.toHaveBeenCalled();
            expect(doc.crud.undoManager.stopCapturing).not.toHaveBeenCalled();
        });
    }
});
