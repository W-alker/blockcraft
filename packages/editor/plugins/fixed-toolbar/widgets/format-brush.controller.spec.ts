import { FormatBrushController } from "./format-brush.controller";
import { IS_MAC } from "../../../global";

describe('FormatBrushController', () => {
    const makeComponent = () => {
        let doc: any;
        const component = new FormatBrushController(() => doc, {
            getHelper: () => undefined as any,
            canFormatTextSelection: () => false,
            getHost: () => undefined,
            isDestroyed: () => false,
            syncToolbarState: vi.fn().mockName('syncToolbarState'),
            markForCheck: vi.fn().mockName('markForCheck'),
        }) as any;
        const root = document.createElement('div');
        const selection = { toJSON: () => ({ source: true }) };
        const payload = { inlineAttrs: { 'a:bold': true }, blockProps: {} };
        doc = { isInitialized: true, root: { hostElement: root }, selection: { value: selection } };
        vi.spyOn(component, 'canCaptureFormatBrush').mockReturnValue(true);
        vi.spyOn(component, 'buildFormatBrushPayload').mockReturnValue(payload);
        const keydown = (init: KeyboardEventInit, target = root) => {
            const event = new KeyboardEvent('keydown', { bubbles: true, cancelable: true, ...init });
            const handler = (event: KeyboardEvent) => component.handleFormatBrushKeydown(event);
            target.addEventListener('keydown', handler);
            target.dispatchEvent(event);
            target.removeEventListener('keydown', handler);
            return event;
        };
        return { component, root, selection, payload, keydown };
    };

    it('upgrades the second click to continuous mode without re-capturing the source', () => {
        const { component, payload } = makeComponent();
        component.toggleFormatBrush(new MouseEvent('click', { detail: 1 }));
        component.toggleFormatBrush(new MouseEvent('click', { detail: 2 }));
        component.toggleFormatBrush(new MouseEvent('click', { detail: 3 }));
        expect(component.buildFormatBrushPayload).toHaveBeenCalledTimes(1);
        expect(component._formatBrushPayload).toBe(payload);
        expect(component._formatBrushLocked).toBe(true);
        component.toggleFormatBrush(new MouseEvent('click', { detail: 1 }));
        expect(component.formatBrushActive).toBe(false);
        expect(component._copiedFormatPayload).toBe(payload);
    });

    it('keeps locked painting active after applying and cancels it with Escape', async () => {
        const { component, keydown } = makeComponent();
        component.activateFormatBrush(true);
        vi.spyOn(component, 'canApplyFormatBrush').mockReturnValue(true);
        component.context.syncToolbarState.mockClear();
        const apply = vi.spyOn(component, 'applyFormatBrushPayload').mockResolvedValue(undefined);
        await component.tryApplyFormatBrush({ toJSON: () => ({ target: true }) });
        expect(apply).toHaveBeenCalledTimes(1);
        expect(component.formatBrushActive).toBe(true);
        const escape = keydown({ key: 'Escape' });
        expect(escape.defaultPrevented).toBe(true);
        expect(component.formatBrushActive).toBe(false);
    });

    it('does not clear a newly captured session when a previous apply finishes', async () => {
        const { component } = makeComponent();
        component.activateFormatBrush();
        vi.spyOn(component, 'canApplyFormatBrush').mockReturnValue(true);
        component.context.syncToolbarState.mockClear();
        let finish!: () => void;
        vi.spyOn(component, 'applyFormatBrushPayload').mockReturnValue(new Promise<void>(resolve => finish = resolve));
        const pending = component.tryApplyFormatBrush({ toJSON: () => ({ target: true }) });
        component.clearFormatBrush();
        component.buildFormatBrushPayload.mockReturnValue({ inlineAttrs: {}, blockProps: {} });
        component.activateFormatBrush(true);
        finish();
        await pending;
        expect(component.formatBrushActive).toBe(true);
        expect(component._formatBrushLocked).toBe(true);
    });

    it('matches physical Option/Alt keys and leaves plain paste, inputs, IME and other editors alone', () => {
        const { component, root, keydown, payload } = makeComponent();
        const modifiers = IS_MAC ? { metaKey: true } : { ctrlKey: true };
        const copy = { key: 'ç', code: 'KeyC', altKey: true, ...modifiers };
        expect(keydown(copy).defaultPrevented).toBe(true);
        expect(component._copiedFormatPayload).toBe(payload);
        expect(component.formatBrushActive).toBe(false);
        expect(keydown({ key: 'V', code: 'KeyV', shiftKey: true, ...modifiers }).defaultPrevented).toBe(false);
        const input = document.createElement('input');
        root.append(input);
        expect(keydown(copy, input).defaultPrevented).toBe(false);
        expect(keydown(copy, document.createElement('div')).defaultPrevented).toBe(false);
        expect(keydown({ ...copy, isComposing: true }).defaultPrevented).toBe(false);
        expect(keydown({ ...copy, keyCode: 229 }).defaultPrevented).toBe(false);
        expect(component.buildFormatBrushPayload).toHaveBeenCalledTimes(1);
    });

    it('rejects applying copied formatting to invalid or readonly selections', () => {
        const { component, keydown, payload } = makeComponent();
        component._copiedFormatPayload = payload;
        vi.spyOn(component, 'canApplyFormatBrush').mockReturnValue(false);
        const paste = vi.spyOn(component, 'pasteCopiedFormat').mockReturnValue(undefined);
        keydown({ key: 'v', code: 'KeyV', altKey: true, ...(IS_MAC ? { metaKey: true } : { ctrlKey: true }) });
        expect(paste).not.toHaveBeenCalled();
    });

    it('ignores keys before the document root is initialized and after destruction', () => {
        const { component, keydown } = makeComponent();
        component.doc.isInitialized = false;
        Object.defineProperty(component.doc, 'root', { get: () => { throw new Error('Doc not init yet'); } });
        expect(() => keydown({ key: 'Escape' })).not.toThrow();
        component.doc.isInitialized = true;
        component.context.isDestroyed = () => true;
        expect(() => keydown({ key: 'Escape' })).not.toThrow();
    });

    it('copies lh and lhf atomically and omits both when source line-height is mixed', () => {
        const makeBrush = (paragraph: Record<string, unknown>) => {
            const helper = {
                getCurrentCommonAttrs: () => ({
                    attrs: new Map(),
                    colors: {},
                    props: {},
                    typography: { ff: null, fs: null, ls: null },
                    paragraph,
                }),
            };
            const doc: any = { isInitialized: true, selection: { value: null } };
            return new FormatBrushController(() => doc, {
                getHelper: () => helper as any,
                canFormatTextSelection: () => true,
                getHost: () => undefined,
                isDestroyed: () => false,
                syncToolbarState: vi.fn(),
                markForCheck: vi.fn(),
            }) as any;
        };

        const textSel = { start: { type: 'text' } };

        const fixedPayload = makeBrush({ lh: null, lhf: 28, fli: null }).buildFormatBrushPayload(textSel);
        expect(fixedPayload.blockProps).toEqual({ lh: null, lhf: 28, fli: null });

        const multiplePayload = makeBrush({ lh: 1.5, lhf: null, fli: null }).buildFormatBrushPayload(textSel);
        expect(multiplePayload.blockProps).toEqual({ lh: 1.5, lhf: null, fli: null });

        // Mixed multiple source (1.5x + 2x) must NOT emit { lhf: null } and wipe a fixed target
        const mixedMultiple = makeBrush({ lh: undefined, lhf: null, fli: null }).buildFormatBrushPayload(textSel);
        expect(mixedMultiple.blockProps).toEqual({ fli: null });
        expect('lh' in mixedMultiple.blockProps).toBe(false);
        expect('lhf' in mixedMultiple.blockProps).toBe(false);

        // Mixed fixed source (20pt + 28pt) must NOT emit { lh: null } and wipe a multiple target
        const mixedFixed = makeBrush({ lh: null, lhf: undefined, fli: null }).buildFormatBrushPayload(textSel);
        expect(mixedFixed.blockProps).toEqual({ fli: null });
        expect('lh' in mixedFixed.blockProps).toBe(false);
        expect('lhf' in mixedFixed.blockProps).toBe(false);
    });
});
