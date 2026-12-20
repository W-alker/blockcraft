import { BehaviorSubject } from 'rxjs';
import { HostedTableExpansionController } from './table-fullscreen-controller';

describe('HostedTableExpansionController', () => {
    let host: HTMLElement;
    let controller: HostedTableExpansionController;
    let expanded: BehaviorSubject<boolean>;
    let delegate: any;
    beforeEach(() => {
        host = document.createElement('div');
        document.body.append(host);
        expanded = new BehaviorSubject(false);
        delegate = { state$: expanded, get isExpanded() { return expanded.value; },
            set: vi.fn().mockName('set').mockImplementation((value: boolean) => expanded.next(value)),
            toggle: vi.fn().mockName('toggle').mockImplementation(() => expanded.next(!expanded.value)),
            destroy: vi.fn().mockName('destroy').mockImplementation(() => { expanded.next(false); expanded.complete(); }) };
        controller = new HostedTableExpansionController(host, delegate);
    });
    afterEach(() => { controller.destroy(); host.remove(); });
    it('delegates expansion and does not install the fallback fullscreen isolation', () => {
        controller.toggle();
        expect(delegate.toggle).toHaveBeenCalledTimes(1);
        expect(controller.isFullscreen).toBe(true);
        expect(document.body.classList.contains('bc-table-fullscreen-lock')).toBe(false);
        controller.set(false);
        expect(delegate.set).toHaveBeenCalledWith(false);
    });
    it('owns modifier wheel only inside the expanded table and resets on collapse', () => {
        const wheel = (target: HTMLElement, ctrlKey = true) => {
            const event = new WheelEvent('wheel', { bubbles: true, cancelable: true, ctrlKey, deltaY: -120 });
            target.dispatchEvent(event);
            return event.defaultPrevented;
        };
        expect(wheel(host)).toBe(false);
        controller.set(true);
        expect(wheel(host, false)).toBe(false);
        expect(wheel(document.body)).toBe(false);
        expect(wheel(host)).toBe(true);
        expect(controller.zoom$.value).toBeCloseTo(1.1);
        controller.set(false);
        expect(controller.zoom$.value).toBe(1);
        expect(wheel(host)).toBe(false);
    });
    it('clamps zoom, ignores invalid values and releases listeners on destroy', () => {
        controller.set(true);
        controller.setZoom(99);
        expect(controller.zoom$.value).toBe(3);
        controller.setZoom(NaN);
        expect(controller.zoom$.value).toBe(3);
        controller.setZoom(0);
        expect(controller.zoom$.value).toBe(.5);
        controller.zoomIn();
        controller.zoomOut();
        expect(controller.zoom$.value).toBe(.5);
        controller.destroy();
        const event = new WheelEvent('wheel', { bubbles: true, cancelable: true, metaKey: true, deltaY: -120 });
        host.dispatchEvent(event);
        expect(event.defaultPrevented).toBe(false);
    });
});
