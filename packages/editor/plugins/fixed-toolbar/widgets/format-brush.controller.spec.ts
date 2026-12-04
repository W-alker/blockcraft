import {FormatBrushController} from "./format-brush.controller";
import {IS_MAC} from "../../../global";

describe('FormatBrushController', () => {
  const makeComponent = () => {
    let doc: any;
    const component = new FormatBrushController(() => doc, {
      getHelper: () => undefined as any,
      canFormatTextSelection: () => false,
      getHost: () => undefined,
      isDestroyed: () => false,
      syncToolbarState: jasmine.createSpy('syncToolbarState'),
      markForCheck: jasmine.createSpy('markForCheck'),
    }) as any;
    const root = document.createElement('div');
    const selection = {toJSON: () => ({source: true})};
    const payload = {inlineAttrs: {'a:bold': true}, blockProps: {}};
    doc = {isInitialized: true, root: {hostElement: root}, selection: {value: selection}};
    spyOn(component, 'canCaptureFormatBrush').and.returnValue(true);
    spyOn(component, 'buildFormatBrushPayload').and.returnValue(payload);
    const keydown = (init: KeyboardEventInit, target = root) => {
      const event = new KeyboardEvent('keydown', {bubbles: true, cancelable: true, ...init});
      const handler = (event: KeyboardEvent) => component.handleFormatBrushKeydown(event);
      target.addEventListener('keydown', handler);
      target.dispatchEvent(event);
      target.removeEventListener('keydown', handler);
      return event;
    };
    return {component, root, selection, payload, keydown};
  };

  it('upgrades the second click to continuous mode without re-capturing the source', () => {
    const {component, payload} = makeComponent();
    component.toggleFormatBrush(new MouseEvent('click', {detail: 1}));
    component.toggleFormatBrush(new MouseEvent('click', {detail: 2}));
    component.toggleFormatBrush(new MouseEvent('click', {detail: 3}));
    expect(component.buildFormatBrushPayload).toHaveBeenCalledTimes(1);
    expect(component._formatBrushPayload).toBe(payload);
    expect(component._formatBrushLocked).toBeTrue();
    component.toggleFormatBrush(new MouseEvent('click', {detail: 1}));
    expect(component.formatBrushActive).toBeFalse();
    expect(component._copiedFormatPayload).toBe(payload);
  });

  it('keeps locked painting active after applying and cancels it with Escape', async () => {
    const {component, keydown} = makeComponent();
    component.activateFormatBrush(true);
    spyOn(component, 'canApplyFormatBrush').and.returnValue(true);
    component.context.syncToolbarState.calls.reset();
    const apply = spyOn(component, 'applyFormatBrushPayload').and.resolveTo();
    await component.tryApplyFormatBrush({toJSON: () => ({target: true})});
    expect(apply).toHaveBeenCalledTimes(1);
    expect(component.formatBrushActive).toBeTrue();
    const escape = keydown({key: 'Escape'});
    expect(escape.defaultPrevented).toBeTrue();
    expect(component.formatBrushActive).toBeFalse();
  });

  it('does not clear a newly captured session when a previous apply finishes', async () => {
    const {component} = makeComponent();
    component.activateFormatBrush();
    spyOn(component, 'canApplyFormatBrush').and.returnValue(true);
    component.context.syncToolbarState.calls.reset();
    let finish!: () => void;
    spyOn(component, 'applyFormatBrushPayload').and.returnValue(new Promise<void>(resolve => finish = resolve));
    const pending = component.tryApplyFormatBrush({toJSON: () => ({target: true})});
    component.clearFormatBrush();
    component.buildFormatBrushPayload.and.returnValue({inlineAttrs: {}, blockProps: {}});
    component.activateFormatBrush(true);
    finish();
    await pending;
    expect(component.formatBrushActive).toBeTrue();
    expect(component._formatBrushLocked).toBeTrue();
  });

  it('matches physical Option/Alt keys and leaves plain paste, inputs, IME and other editors alone', () => {
    const {component, root, keydown, payload} = makeComponent();
    const modifiers = IS_MAC ? {metaKey: true} : {ctrlKey: true};
    const copy = {key: 'ç', code: 'KeyC', altKey: true, ...modifiers};
    expect(keydown(copy).defaultPrevented).toBeTrue();
    expect(component._copiedFormatPayload).toBe(payload);
    expect(component.formatBrushActive).toBeFalse();
    expect(keydown({key: 'V', code: 'KeyV', shiftKey: true, ...modifiers}).defaultPrevented).toBeFalse();
    const input = document.createElement('input');
    root.append(input);
    expect(keydown(copy, input).defaultPrevented).toBeFalse();
    expect(keydown(copy, document.createElement('div')).defaultPrevented).toBeFalse();
    expect(keydown({...copy, isComposing: true}).defaultPrevented).toBeFalse();
    expect(keydown({...copy, keyCode: 229}).defaultPrevented).toBeFalse();
    expect(component.buildFormatBrushPayload).toHaveBeenCalledTimes(1);
  });

  it('rejects applying copied formatting to invalid or readonly selections', () => {
    const {component, keydown, payload} = makeComponent();
    component._copiedFormatPayload = payload;
    spyOn(component, 'canApplyFormatBrush').and.returnValue(false);
    const paste = spyOn(component, 'pasteCopiedFormat');
    keydown({key: 'v', code: 'KeyV', altKey: true, ...(IS_MAC ? {metaKey: true} : {ctrlKey: true})});
    expect(paste).not.toHaveBeenCalled();
  });

  it('ignores keys before the document root is initialized and after destruction', () => {
    const {component, keydown} = makeComponent();
    component.doc.isInitialized = false;
    Object.defineProperty(component.doc, 'root', {get: () => { throw new Error('Doc not init yet'); }});
    expect(() => keydown({key: 'Escape'})).not.toThrow();
    component.doc.isInitialized = true;
    component.context.isDestroyed = () => true;
    expect(() => keydown({key: 'Escape'})).not.toThrow();
  });
});
