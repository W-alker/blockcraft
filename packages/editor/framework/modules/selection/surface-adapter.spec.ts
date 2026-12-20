import { DOMSelectionSurfaceAdapter } from './surface-adapter';

describe('DOMSelectionSurfaceAdapter', () => {
    let root: HTMLElement;
    let blockHost: HTMLElement;
    let doc: any;
    let surface: DOMSelectionSurfaceAdapter;

    beforeEach(() => {
        root = document.createElement('div');
        root.contentEditable = 'true';
        root.tabIndex = 0;
        blockHost = document.createElement('p');
        blockHost.textContent = 'selection surface';
        root.appendChild(blockHost);
        document.body.appendChild(root);
        doc = {
            root: { hostElement: root },
            getBlockById: (id: string) => {
                if (id !== 'paragraph')
                    throw new Error(`Block not found: ${id}`);
                return { id, hostElement: blockHost };
            },
        };
        surface = new DOMSelectionSurfaceAdapter(doc);
    });

    afterEach(() => {
        surface.clearNativeSelection();
        root.remove();
    });

    it('reads and clears the native selection owned by the editor document', () => {
        const range = surface.createRange();
        range.selectNodeContents(blockHost);
        const selection = surface.getNativeSelection()!;
        selection.removeAllRanges();
        selection.addRange(range);

        expect(surface.ownsNativeSelection()).toBe(true);

        surface.clearNativeSelection();
        expect(selection.rangeCount).toBe(0);
    });

    it('rejects a native selection whose endpoints are outside the editor root', () => {
        const outside = document.createElement('div');
        outside.textContent = 'outside';
        document.body.appendChild(outside);
        const range = surface.createRange();
        range.selectNodeContents(outside);
        const selection = surface.getNativeSelection()!;
        selection.removeAllRanges();
        selection.addRange(range);

        expect(surface.ownsNativeSelection()).toBe(false);
        outside.remove();
    });

    it('focuses the nearest editing host for a restored block', () => {
        const nestedHost = document.createElement('div');
        nestedHost.contentEditable = 'true';
        nestedHost.tabIndex = 0;
        root.replaceChildren(nestedHost);
        nestedHost.appendChild(blockHost);

        surface.focusEditingHost('paragraph');

        expect(document.activeElement).toBe(nestedHost);
        expect(surface.hasEditorFocus()).toBe(true);
    });

    it('falls back to the root while a restored block is not mounted', () => {
        surface.focusEditingHost('missing');

        expect(document.activeElement).toBe(root);
    });

    it('returns to the root editing host instead of retaining focus in an unrelated nested host', () => {
        const frame = document.createElement('div');
        frame.contentEditable = 'false';
        const nestedHost = document.createElement('div');
        nestedHost.contentEditable = 'true';
        frame.appendChild(nestedHost);
        root.appendChild(frame);
        nestedHost.focus();
        expect(document.activeElement).toBe(nestedHost);
        const rootFocus = vi.spyOn(surface, 'focusRoot');

        surface.focusEditingHost('paragraph');

        expect(rootFocus).toHaveBeenCalledTimes(1);
        expect(document.activeElement).toBe(root);
    });

    it('preserves nested scroll positions when native focus ignores preventScroll', () => {
        const outer = document.createElement('div');
        const inner = document.createElement('div');
        outer.style.cssText = 'position:fixed;top:0;left:0;width:100px;height:100px;overflow:auto';
        inner.style.cssText = 'width:300px;height:300px;overflow:auto';
        root.style.cssText = 'width:900px;height:900px';
        document.body.appendChild(outer);
        outer.appendChild(inner);
        inner.appendChild(root);
        outer.scrollTop = 30;
        outer.scrollLeft = 20;
        inner.scrollTop = 60;
        inner.scrollLeft = 40;
        const range = surface.createRange();
        range.selectNodeContents(blockHost);
        surface.getNativeSelection()!.addRange(range);
        root.blur();
        const focus = vi.spyOn(root, 'focus').mockImplementation(() => {
            outer.scrollTop = 190;
            outer.scrollLeft = 180;
            inner.scrollTop = 580;
            inner.scrollLeft = 570;
        });

        try {
            surface.focusRoot();

            expect(focus).toHaveBeenCalledTimes(1);

            expect(focus).toHaveBeenCalledWith({ preventScroll: true });
            expect([outer.scrollLeft, outer.scrollTop, inner.scrollLeft, inner.scrollTop])
                .toEqual([20, 30, 40, 60]);
            expect(surface.getNativeSelection()!.getRangeAt(0)).toBe(range);
        }
        finally {
            outer.remove();
        }
    });

    it('does not write scroll positions when native focus already preserves them', () => {
        root.blur();
        const top = vi.spyOn(root, 'scrollTop', 'set');
        const left = vi.spyOn(root, 'scrollLeft', 'set');
        vi.spyOn(root, 'focus').mockReturnValue(undefined);

        surface.focusRoot();

        expect(top).not.toHaveBeenCalled();
        expect(left).not.toHaveBeenCalled();
    });

    it('does not refocus or measure ancestors while the root already has focus', () => {
        root.focus({ preventScroll: true });
        const focus = vi.spyOn(root, 'focus').mockReturnValue(undefined);
        const scroll = vi.spyOn(root, 'scrollTop', 'get');

        surface.focusRoot();

        expect(focus).not.toHaveBeenCalled();
        expect(scroll).not.toHaveBeenCalled();
    });

    it('preserves ancestor scroll positions when focusing a nested editing host', () => {
        const outer = document.createElement('div');
        outer.style.cssText = 'position:fixed;top:0;left:0;width:120px;height:120px;overflow:auto';
        const nestedHost = document.createElement('div');
        nestedHost.contentEditable = 'true';
        nestedHost.tabIndex = 0;
        nestedHost.style.cssText = 'width:400px;height:800px';
        root.replaceChildren(nestedHost);
        nestedHost.appendChild(blockHost);
        document.body.appendChild(outer);
        outer.appendChild(root);
        outer.scrollTop = 75;
        outer.scrollLeft = 25;
        nestedHost.blur();
        const focus = vi.spyOn(nestedHost, 'focus').mockImplementation(() => {
            outer.scrollTop = 320;
            outer.scrollLeft = 140;
        });

        try {
            surface.focusEditingHost('paragraph');

            expect(focus).toHaveBeenCalledTimes(1);

            expect(focus).toHaveBeenCalledWith({ preventScroll: true });
            expect([outer.scrollLeft, outer.scrollTop]).toEqual([25, 75]);
        }
        finally {
            outer.remove();
        }
    });
});
