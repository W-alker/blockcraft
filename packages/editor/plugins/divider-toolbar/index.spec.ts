import { Subject } from "rxjs";
import { createBlockGapSpace } from "../../framework";
import { DividerExtensionPlugin } from "./index";

describe("DividerExtensionPlugin delayed toolbar", () => {
    const withFakeClock = (fn: () => void) => () => {
        vi.useFakeTimers();
        try {
            fn();
        }
        finally {
            vi.useRealTimers();
        }
    };
    const makeHarness = () => {
        const selection$ = new Subject<any>();
        const policyChanges$ = new Subject<void>();
        const readonlyChanges$ = new Subject<void>();
        const config = { enabled: true, autoOpen: false };
        const selectionValue = { current: null as any };
        const hostElement = document.createElement("div");
        hostElement.setAttribute("data-block-id", "divider-1");
        const dividerBlock = {
            id: "divider-1",
            flavour: "divider",
            hostElement,
            onDestroy$: new Subject<void>(),
        };
        const dividerSelection = {
            anchor: { type: "selected" },
            head: { type: "selected" },
            isInSameBlock: true,
            firstBlock: dividerBlock,
        };
        const doc = {
            isReadonly: false,
            interaction: { get: () => config, policyChanges$ },
            subscribeReadonlyChange: (callback: () => void) => readonlyChanges$.subscribe(callback),
            selection: {
                selectionChange$: selection$,
                selectBlock: vi.fn().mockName("selectBlock"),
                get value() {
                    return selectionValue.current;
                },
            },
            getBlockById: vi.fn().mockName("getBlockById").mockReturnValue(dividerBlock),
            overlayService: {
                createConnectedOverlay: vi.fn().mockName("createConnectedOverlay"),
            },
        };
        const plugin = new DividerExtensionPlugin();
        (plugin as any).doc = doc;
        return { plugin, doc, selection$, selectionValue, hostElement, dividerBlock, dividerSelection,
            config, policyChanges$, readonlyChanges$ };
    };

    const attachOpenToolbar = (plugin: DividerExtensionPlugin, dividerBlock: any) => {
        const overlayElement = document.createElement("div");
        overlayElement.setAttribute("data-divider-toolbar-test", "true");
        const input = document.createElement("input");
        overlayElement.appendChild(input);
        document.body.appendChild(overlayElement);
        const dispose = vi.fn().mockName("dispose");
        dividerBlock.hostElement.classList.add("divider-toolbar-active");
        (plugin as any)._activeBlock = dividerBlock;
        (plugin as any)._toolbarRef = { overlayElement, dispose };
        input.focus();
        return { overlayElement, input, dispose };
    };

    const makeOpeningHarness = (autoOpen = false) => {
        const harness = makeHarness();
        harness.config.autoOpen = autoOpen;
        const toggle = new Subject<void>();
        const toolbarElement = document.createElement('div');
        toolbarElement.setAttribute('data-divider-toolbar-test', 'true');
        toolbarElement.innerHTML = '<bc-divider-toolbar><button type="button">样式</button></bc-divider-toolbar>';
        const settingsElement = document.createElement('div');
        settingsElement.setAttribute('data-divider-toolbar-test', 'true');
        settingsElement.innerHTML = '<input />';
        document.body.append(toolbarElement, settingsElement);
        const toolbar = { overlayElement: toolbarElement, dispose: vi.fn().mockName('disposeToolbar') };
        const settings = { overlayElement: settingsElement, dispose: vi.fn().mockName('disposeSettings') };
        const triggerComponent = { instance: { toggle }, setInput: vi.fn().mockName('setTriggerInput') };
        const settingsComponent = { setInput: vi.fn().mockName('setSettingsInput') };
        harness.doc.overlayService.createConnectedOverlay.mockImplementation((options: {
            origin?: HTMLElement;
        }) => options.origin ? { componentRef: settingsComponent, overlayRef: settings }
            : { componentRef: triggerComponent, overlayRef: toolbar });
        return { ...harness, toggle, toolbar, settings, triggerComponent, settingsComponent };
    };

    afterEach(() => {
        document.querySelectorAll("[data-divider-toolbar-test]").forEach(element => element.remove());
        document.querySelectorAll("[data-divider-color-picker-test]").forEach(element => element.remove());
    });

    it("selects the divider itself on primary mouseDown", () => {
        const { plugin, doc, hostElement, dividerBlock } = makeHarness();
        const content = document.createElement("div");
        content.setAttribute("contenteditable", "false");
        hostElement.appendChild(content);
        const preventDefault = vi.fn().mockName("preventDefault");

        (plugin as any)._handleDividerMouseDown({
            getDefaultEvent: () => ({
                button: 0,
                target: content,
                defaultPrevented: false,
                preventDefault,
            }),
        });

        expect(preventDefault).toHaveBeenCalled();
        expect(doc.selection.selectBlock).toHaveBeenCalledWith(dividerBlock as any);
    });

    it("does not select the divider on secondary mouseDown", () => {
        const { plugin, doc, hostElement } = makeHarness();
        const preventDefault = vi.fn().mockName("preventDefault");

        (plugin as any)._handleDividerMouseDown({
            getDefaultEvent: () => ({
                button: 2,
                target: hostElement,
                defaultPrevented: false,
                preventDefault,
            }),
        });

        expect(preventDefault).not.toHaveBeenCalled();
        expect(doc.selection.selectBlock).not.toHaveBeenCalled();
    });

    it("lets divider gap anchors fall through to the gap cursor path", () => {
        const { plugin, doc, hostElement } = makeHarness();
        const leadingGap = createBlockGapSpace('before');
        const content = document.createElement("div");
        const trailingGap = createBlockGapSpace('after');
        hostElement.append(leadingGap, content, trailingGap);
        const preventDefault = vi.fn().mockName("preventDefault");

        (plugin as any)._handleDividerMouseDown({
            getDefaultEvent: () => ({
                button: 0,
                target: trailingGap.firstChild,
                defaultPrevented: false,
                preventDefault,
            }),
        });

        expect(preventDefault).not.toHaveBeenCalled();
        expect(doc.selection.selectBlock).not.toHaveBeenCalled();
    });

    it("closes an open toolbar when a non-divider selection arrives while the overlay owns focus", () => {
        const { plugin, selection$, dividerBlock, hostElement } = makeHarness();
        const { overlayElement, dispose } = attachOpenToolbar(plugin, dividerBlock);
        plugin.init();
        const paragraph = { id: "paragraph-1", flavour: "paragraph" };
        const textSelection = {
            anchor: { blockId: paragraph.id, type: "text", offset: 0 },
            head: { blockId: paragraph.id, type: "text", offset: 0 },
            commonParent: paragraph.id,
            isInSameBlock: true,
            firstBlock: paragraph,
            lastBlock: paragraph,
        };

        selection$.next(textSelection);

        expect(dispose).toHaveBeenCalledTimes(1);
        expect(hostElement.classList.contains("divider-toolbar-active")).toBe(false);
        overlayElement.remove();
        plugin.destroy();
    });

    it("keeps an open toolbar for a null editor selection while the overlay owns focus", () => {
        const { plugin, selection$, dividerBlock, hostElement } = makeHarness();
        const { overlayElement, dispose } = attachOpenToolbar(plugin, dividerBlock);
        plugin.init();

        selection$.next(null);

        expect(dispose).not.toHaveBeenCalled();
        expect(hostElement.classList.contains("divider-toolbar-active")).toBe(true);
        plugin.destroy();
        overlayElement.remove();
    });

    it("keeps the toolbar while its open CSES color palette owns focus", () => {
        const { plugin, selection$, dividerBlock, hostElement } = makeHarness();
        const { overlayElement, dispose } = attachOpenToolbar(plugin, dividerBlock);
        const colorPicker = document.createElement("cs-color-picker");
        colorPicker.classList.add("cs-color-picker-open");
        overlayElement.appendChild(colorPicker);
        const palettePane = document.createElement("div");
        palettePane.className = "cs-color-picker-overlay-pane";
        palettePane.setAttribute("data-divider-color-picker-test", "true");
        const palette = document.createElement("section");
        palette.className = "cs-color-picker-panel";
        const swatch = document.createElement("button");
        palette.appendChild(swatch);
        palettePane.appendChild(palette);
        document.body.appendChild(palettePane);
        swatch.focus();
        plugin.init();

        selection$.next(null);

        expect(dispose).not.toHaveBeenCalled();
        expect(hostElement.classList.contains("divider-toolbar-active")).toBe(true);
        plugin.destroy();
        overlayElement.remove();
        palettePane.remove();
    });

    it("does not retain the toolbar for an unrelated CSES color palette", () => {
        const { plugin, selection$, dividerBlock, hostElement } = makeHarness();
        const { overlayElement, dispose } = attachOpenToolbar(plugin, dividerBlock);
        const palettePane = document.createElement("div");
        palettePane.className = "cs-color-picker-overlay-pane";
        palettePane.setAttribute("data-divider-color-picker-test", "true");
        const palette = document.createElement("section");
        palette.className = "cs-color-picker-panel";
        const swatch = document.createElement("button");
        palette.appendChild(swatch);
        palettePane.appendChild(palette);
        document.body.appendChild(palettePane);
        swatch.focus();
        plugin.init();

        selection$.next(null);

        expect(dispose).toHaveBeenCalledTimes(1);
        expect(hostElement.classList.contains("divider-toolbar-active")).toBe(false);
        overlayElement.remove();
        palettePane.remove();
        plugin.destroy();
    });

    it("keeps an open toolbar for the active divider selection while the overlay owns focus", () => {
        const { plugin, selection$, dividerBlock, dividerSelection, hostElement } = makeHarness();
        const { overlayElement, dispose } = attachOpenToolbar(plugin, dividerBlock);
        plugin.init();

        selection$.next(dividerSelection);

        expect(dispose).not.toHaveBeenCalled();
        expect(hostElement.classList.contains("divider-toolbar-active")).toBe(true);
        plugin.destroy();
        overlayElement.remove();
    });

    it("rechecks the current selection before opening", withFakeClock(() => {
        const { plugin, doc, selection$, selectionValue, dividerSelection } = makeHarness();
        plugin.init();

        selectionValue.current = dividerSelection;
        selection$.next(dividerSelection);
        selectionValue.current = null;
        vi.advanceTimersByTime(250);

        expect(doc.overlayService.createConnectedOverlay).not.toHaveBeenCalled();
        plugin.destroy();
    }));

    it("does not open for a mixed divider selection endpoint", withFakeClock(() => {
        const { plugin, doc, selection$, selectionValue, dividerSelection } = makeHarness();
        plugin.init();
        const mixedSelection = {
            ...dividerSelection,
            head: { type: "boundary" },
        };

        selectionValue.current = mixedSelection;
        selection$.next(mixedSelection);
        vi.advanceTimersByTime(250);

        expect(doc.overlayService.createConnectedOverlay).not.toHaveBeenCalled();
        plugin.destroy();
    }));

    it("does not open when the captured divider block is stale", withFakeClock(() => {
        const { plugin, doc, selection$, selectionValue, dividerSelection } = makeHarness();
        plugin.init();

        selectionValue.current = dividerSelection;
        selection$.next(dividerSelection);
        doc.getBlockById.mockReturnValue({ ...dividerSelection.firstBlock });
        vi.advanceTimersByTime(250);

        expect(doc.overlayService.createConnectedOverlay).not.toHaveBeenCalled();
        plugin.destroy();
    }));

    it("cancels delayed toolbar open on destroy", withFakeClock(() => {
        const { plugin, doc, selection$, selectionValue, dividerSelection } = makeHarness();
        plugin.init();

        selectionValue.current = dividerSelection;
        selection$.next(dividerSelection);
        plugin.destroy();
        vi.advanceTimersByTime(250);

        expect(doc.overlayService.createConnectedOverlay).not.toHaveBeenCalled();
    }));

    it("cancels a pending open when disabled", withFakeClock(() => {
        const { plugin, doc, selection$, selectionValue, dividerSelection, config, policyChanges$ } = makeHarness();
        plugin.init();
        selectionValue.current = dividerSelection;
        selection$.next(dividerSelection);
        vi.advanceTimersByTime(100);
        config.enabled = false;
        policyChanges$.next();
        vi.advanceTimersByTime(250);
        expect(doc.overlayService.createConnectedOverlay).not.toHaveBeenCalled();
        plugin.destroy();
    }));

    it("disabling closes a focused toolbar and removes its active appearance", () => {
        const { plugin, dividerBlock, hostElement, config, policyChanges$ } = makeHarness();
        const { dispose } = attachOpenToolbar(plugin, dividerBlock);
        plugin.init();
        config.enabled = false;
        policyChanges$.next();
        expect(dispose).toHaveBeenCalledTimes(1);
        expect(hostElement.classList.contains('divider-toolbar-active')).toBe(false);
        plugin.destroy();
    });

    it("rechecks the policy before opening even without a policy event", withFakeClock(() => {
        const { plugin, doc, selection$, selectionValue, dividerSelection, config } = makeHarness();
        plugin.init();
        selectionValue.current = dividerSelection;
        selection$.next(dividerSelection);
        config.enabled = false;
        vi.advanceTimersByTime(250);
        expect(doc.overlayService.createConnectedOverlay).not.toHaveBeenCalled();
        plugin.destroy();
    }));

    it("readonly cancels pending work and cannot be bypassed by the enabled override", withFakeClock(() => {
        const { plugin, doc, selection$, selectionValue, dividerSelection, readonlyChanges$ } = makeHarness();
        plugin.init();
        selectionValue.current = dividerSelection;
        selection$.next(dividerSelection);
        doc.isReadonly = true;
        readonlyChanges$.next();
        vi.advanceTimersByTime(250);
        selection$.next(dividerSelection);
        vi.advanceTimersByTime(250);
        expect(doc.overlayService.createConnectedOverlay).not.toHaveBeenCalled();
        plugin.destroy();
    }));

    it('creates only the button until explicitly toggled, then closes settings without closing the button', withFakeClock(() => {
        const h = makeOpeningHarness();
        h.plugin.init();
        h.selectionValue.current = h.dividerSelection;
        h.selection$.next(h.dividerSelection);
        vi.advanceTimersByTime(250);
        expect(h.doc.overlayService.createConnectedOverlay).toHaveBeenCalledTimes(1);
        h.toggle.next();
        expect(h.doc.overlayService.createConnectedOverlay).toHaveBeenCalledTimes(2);
        expect(h.settingsComponent.setInput).toHaveBeenCalledWith('dividerBlock', h.dividerBlock);
        expect(h.triggerComponent.setInput).toHaveBeenCalledWith('expanded', true);
        h.toggle.next();
        expect(h.settings.dispose).toHaveBeenCalledTimes(1);
        expect(h.toolbar.dispose).not.toHaveBeenCalled();
        expect(h.triggerComponent.setInput).toHaveBeenCalledWith('expanded', false);
        h.plugin.destroy();
    }));

    it('auto-opens settings in design and respects manual dismissal during the same selection', withFakeClock(() => {
        const h = makeOpeningHarness(true);
        h.plugin.init();
        h.selectionValue.current = h.dividerSelection;
        h.selection$.next(h.dividerSelection);
        vi.advanceTimersByTime(250);
        expect(h.doc.overlayService.createConnectedOverlay).toHaveBeenCalledTimes(2);
        h.settings.overlayElement.querySelector('input')!.focus();
        h.selection$.next(null);
        expect(h.toolbar.dispose).not.toHaveBeenCalled();
        document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
        expect(h.settings.dispose).toHaveBeenCalledTimes(1);
        expect(document.activeElement).toBe(h.toolbar.overlayElement.querySelector('button'));
        h.selection$.next(h.dividerSelection);
        vi.advanceTimersByTime(250);
        expect(h.doc.overlayService.createConnectedOverlay).toHaveBeenCalledTimes(2);
        h.plugin.destroy();
    }));

    it('updates the current button when auto-open changes and ignores unrelated policy notifications', withFakeClock(() => {
        const h = makeOpeningHarness();
        h.plugin.init();
        h.selectionValue.current = h.dividerSelection;
        h.selection$.next(h.dividerSelection);
        vi.advanceTimersByTime(250);
        h.config.autoOpen = true;
        h.policyChanges$.next();
        expect(h.doc.overlayService.createConnectedOverlay).toHaveBeenCalledTimes(2);
        h.config.autoOpen = false;
        h.policyChanges$.next();
        expect(h.settings.dispose).toHaveBeenCalledTimes(1);
        expect(h.toolbar.dispose).not.toHaveBeenCalled();
        h.policyChanges$.next();
        expect(h.doc.overlayService.createConnectedOverlay).toHaveBeenCalledTimes(2);
        h.plugin.destroy();
    }));

    it('restores the currently selected divider when re-enabled using the latest auto-open policy', withFakeClock(() => {
        const h = makeOpeningHarness();
        h.config.enabled = false;
        h.plugin.init();
        h.selectionValue.current = h.dividerSelection;
        h.selection$.next(h.dividerSelection);
        vi.advanceTimersByTime(250);
        expect(h.doc.overlayService.createConnectedOverlay).not.toHaveBeenCalled();
        h.config.enabled = true;
        h.config.autoOpen = true;
        h.policyChanges$.next();
        vi.advanceTimersByTime(250);
        expect(h.doc.overlayService.createConnectedOverlay).toHaveBeenCalledTimes(2);
        h.config.enabled = false;
        h.policyChanges$.next();
        expect(h.toolbar.dispose).toHaveBeenCalledTimes(1);
        expect(h.settings.dispose).toHaveBeenCalledTimes(1);
        expect(h.hostElement.classList.contains('divider-toolbar-active')).toBe(false);
        h.plugin.destroy();
    }));
});
