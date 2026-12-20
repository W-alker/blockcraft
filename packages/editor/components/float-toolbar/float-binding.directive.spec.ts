import { ElementRef, Injector, runInInjectionContext, ViewContainerRef } from "@angular/core";
import { Overlay } from "@angular/cdk/overlay";
import { BcOverlayTriggerDirective } from "./float-binding.directive";

function createAnimationFrameQueue() {
    let nextFrameId = 1;
    const frames = new Map<number, FrameRequestCallback>();
    vi.spyOn(window, "requestAnimationFrame").mockImplementation((callback: FrameRequestCallback) => {
        const id = nextFrameId++;
        frames.set(id, callback);
        return id;
    });
    vi.spyOn(window, "cancelAnimationFrame").mockImplementation((id: number) => {
        frames.delete(id);
    });
    return {
        flush(count = 1) {
            for (let step = 0; step < count; step++) {
                const queued = [...frames.entries()];
                frames.clear();
                queued.forEach(([, callback]) => callback(16 * (step + 1)));
            }
        },
    };
}

describe("BcOverlayTriggerDirective lifecycle", () => {
    const makeDirective = () => {
        const host = document.createElement("div");
        document.body.appendChild(host);
        const injector = Injector.create({
            providers: [
                { provide: Overlay, useValue: {} },
                { provide: ElementRef, useValue: new ElementRef(host) },
                { provide: ViewContainerRef, useValue: {} },
            ],
        });
        const directive = runInInjectionContext(injector, () => new BcOverlayTriggerDirective());
        directive.contentTemplate = {} as any;
        return { directive, host };
    };

    it("cancels a delayed open when the trigger is disabled before being re-enabled", () => {
        vi.useFakeTimers();
        const { directive, host } = makeDirective();
        try {
            directive.delay = 50;
            const openOverlay = vi.spyOn(directive, "openOverlay").mockReturnValue(undefined);

            directive.showOverlay();
            directive.overlayDisabled = true;
            directive.overlayDisabled = false;
            vi.advanceTimersByTime(50);

            expect(openOverlay).not.toHaveBeenCalled();
        }
        finally {
            directive.ngOnDestroy();
            vi.useRealTimers();
            host.remove();
        }
    });

    it("disposes an attached child overlay when its trigger is destroyed", () => {
        const { directive, host } = makeDirective();
        const overlayRef = {
            dispose: vi.fn().mockName("dispose"),
        };
        (directive as any).overlayRef = overlayRef;

        expect(typeof (directive as any).ngOnDestroy).toBe("function");
        (directive as any).ngOnDestroy();

        expect(overlayRef.dispose).toHaveBeenCalledTimes(1);
        host.remove();
    });

    it('cancels pending hover opening when switching to explicit-only interaction', () => {
        vi.useFakeTimers();
        const { directive, host } = makeDirective();
        try {
            directive.delay = 50;
            const open = vi.spyOn(directive, 'openOverlay').mockReturnValue(undefined);
            directive.showOverlay();
            directive.hoverEnabled = false;
            vi.advanceTimersByTime(60);
            directive.showOverlay();
            vi.advanceTimersByTime(60);
            expect(open).not.toHaveBeenCalled();
            directive.hoverEnabled = true;
            directive.showOverlay();
            vi.advanceTimersByTime(50);
            expect(open).toHaveBeenCalledTimes(1);
        }
        finally {
            directive.ngOnDestroy();
            vi.useRealTimers();
            host.remove();
        }
    });

    it("does not attach a duplicate overlay when click follows hover", () => {
        const { directive, host } = makeDirective();
        const overlayRef = {
            dispose: vi.fn().mockName("dispose"),
        };
        (directive as any).overlayRef = overlayRef;

        expect(() => directive.openOverlay()).not.toThrow();
        expect((directive as any).overlayRef).toBe(overlayRef);
        host.remove();
    });

    const makeOpenDirective = () => {
        const { directive, host } = makeDirective();
        host.setAttribute('data-float-binding', 'true');
        host.setAttribute('data-float-id', (directive as any)._dataFloatBindingId);
        host.setAttribute('data-float-index', '0');
        const overlayRef = { dispose: vi.fn().mockName('dispose'), updatePosition: vi.fn().mockName('updatePosition') };
        (directive as any).overlayRef = overlayRef;
        return { directive, host, overlayRef };
    };

    it('closes an existing hover panel but still allows explicit persistent opening', () => {
        const { directive, host, overlayRef } = makeOpenDirective();
        directive.hoverEnabled = false;
        expect(overlayRef.dispose).toHaveBeenCalledTimes(1);
        (directive as any).overlayRef = overlayRef;
        directive.openOverlay(true);
        expect((directive as any).persistentListeners).toBeDefined();
        directive.ngOnDestroy();
        host.remove();
    });

    it('promotes a hovered panel to persistent and cancels a pending leave', () => {
        vi.useFakeTimers();
        const { directive, host, overlayRef } = makeOpenDirective();
        try {
            directive.hideOverlay(new Event('pointerover'));
            directive.openOverlay(true);
            directive.hideOverlay(new Event('pointerover'));
            vi.advanceTimersByTime(30);
            expect(overlayRef.dispose).not.toHaveBeenCalled();
        }
        finally {
            directive.ngOnDestroy();
            vi.useRealTimers();
            host.remove();
        }
    });

    it('keeps ordinary hover panels closing after leave', () => {
        vi.useFakeTimers();
        const { directive, host, overlayRef } = makeOpenDirective();
        try {
            directive.hideOverlay(new Event('pointerover'));
            vi.advanceTimersByTime(30);
            expect(overlayRef.dispose).toHaveBeenCalledTimes(1);
        }
        finally {
            directive.ngOnDestroy();
            vi.useRealTimers();
            host.remove();
        }
    });

    it('keeps persistent menus open for their trigger and nested panes but closes outside', () => {
        const { directive, host, overlayRef } = makeOpenDirective();
        const child = document.createElement('div');
        child.setAttribute('data-float-binding', 'true');
        child.setAttribute('data-float-id', host.getAttribute('data-float-id')!);
        child.setAttribute('data-float-index', '2');
        document.body.appendChild(child);
        directive.openOverlay(true);
        host.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }));
        child.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }));
        expect(overlayRef.dispose).not.toHaveBeenCalled();
        document.body.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }));
        expect(overlayRef.dispose).toHaveBeenCalledTimes(1);
        expect((directive as any).persistentListeners).toBeUndefined();
        child.remove();
        host.remove();
    });

    for (const reason of ['escape', 'blur', 'disabled', 'destroy'] as const) {
        it(`releases the persistent panel on ${reason}`, () => {
            const { directive, host, overlayRef } = makeOpenDirective();
            directive.openOverlay(true);
            if (reason === 'escape')
                document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
            if (reason === 'blur')
                window.dispatchEvent(new Event('blur'));
            if (reason === 'disabled')
                directive.overlayDisabled = true;
            if (reason === 'destroy')
                directive.ngOnDestroy();
            expect(overlayRef.dispose).toHaveBeenCalledTimes(1);
            expect((directive as any).persistentListeners).toBeUndefined();
            host.remove();
        });
    }

    it('follows unregistered scroll ancestors once per frame and ignores unrelated scrolls', () => {
        const frames = createAnimationFrameQueue();
        const { directive, host, overlayRef } = makeOpenDirective();
        const unrelated = document.createElement('div');
        document.body.appendChild(unrelated);
        try {
            (directive as any).observeScroll();
            unrelated.dispatchEvent(new Event('scroll'));
            frames.flush();
            expect(overlayRef.updatePosition).not.toHaveBeenCalled();
            document.body.dispatchEvent(new Event('scroll'));
            document.body.dispatchEvent(new Event('scroll'));
            frames.flush();
            expect(overlayRef.updatePosition).toHaveBeenCalledTimes(1);
            document.body.dispatchEvent(new Event('scroll'));
            directive.closePanel();
            frames.flush();
            expect(overlayRef.updatePosition).toHaveBeenCalledTimes(1);
            document.body.dispatchEvent(new Event('scroll'));
            frames.flush();
            expect(overlayRef.updatePosition).toHaveBeenCalledTimes(1);
        }
        finally {
            directive.ngOnDestroy();
            unrelated.remove();
            host.remove();
        }
    });

    it('repositions a child pane when the root trigger ancestor scrolls', () => {
        const frames = createAnimationFrameQueue();
        const { directive, host, overlayRef } = makeOpenDirective();
        const root = document.createElement('div');
        root.setAttribute('data-float-id', host.getAttribute('data-float-id')!);
        root.setAttribute('data-float-index', '0');
        host.setAttribute('data-float-index', '2');
        const scroller = document.createElement('div');
        scroller.appendChild(root);
        document.body.appendChild(scroller);
        try {
            (directive as any).observeScroll();
            scroller.dispatchEvent(new Event('scroll'));
            frames.flush();
            expect(overlayRef.updatePosition).toHaveBeenCalledTimes(1);
        }
        finally {
            directive.ngOnDestroy();
            scroller.remove();
            host.remove();
        }
    });

    it('tracks content ancestry for a portaled trigger and cancels queued work on destroy', () => {
        const frames = createAnimationFrameQueue();
        const { directive, host, overlayRef } = makeOpenDirective();
        const scroller = document.createElement('div'), content = document.createElement('div'), inner = document.createElement('div');
        scroller.appendChild(content);
        content.appendChild(inner);
        document.body.appendChild(scroller);
        try {
            directive.scrollOrigin = content;
            (directive as any).observeScroll();
            scroller.dispatchEvent(new Event('scroll'));
            scroller.dispatchEvent(new Event('scroll'));
            frames.flush();
            expect(overlayRef.updatePosition).toHaveBeenCalledTimes(1);
            inner.dispatchEvent(new Event('scroll'));
            frames.flush();
            expect(overlayRef.updatePosition).toHaveBeenCalledTimes(2);
            scroller.dispatchEvent(new Event('scroll'));
            directive.ngOnDestroy();
            frames.flush();
            expect(overlayRef.updatePosition).toHaveBeenCalledTimes(2);
        }
        finally {
            directive.ngOnDestroy();
            scroller.remove();
            host.remove();
        }
    });

    it('inherits the content scroll origin through a menu family and updates the parent first', () => {
        const frames = createAnimationFrameQueue();
        const root = makeOpenDirective(), child = makeOpenDirective();
        const scroller = document.createElement('div'), content = document.createElement('div');
        scroller.appendChild(content);
        document.body.appendChild(scroller);
        try {
            root.directive.scrollOrigin = content;
            (child.directive as any)._dataFloatBindingId = root.host.getAttribute('data-float-id');
            const calls: string[] = [];
            root.overlayRef.updatePosition.mockImplementation(() => calls.push('root'));
            child.overlayRef.updatePosition.mockImplementation(() => calls.push('child'));
            (root.directive as any).observeScroll();
            (child.directive as any).observeScroll();
            scroller.dispatchEvent(new Event('scroll'));
            frames.flush();
            expect(calls).toEqual(['root', 'child']);
        }
        finally {
            root.directive.ngOnDestroy();
            child.directive.ngOnDestroy();
            scroller.remove();
            root.host.remove();
            child.host.remove();
        }
    });

});
