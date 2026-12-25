import { TestBed } from "@angular/core/testing";
import { Subject } from "rxjs";
import { ClipboardDataType } from "../../framework";
import { nextTick } from "../../global";
import { AttachmentExtensionOptions, AttachmentExtensionPlugin } from "./index";
import { AttachmentBlockToolbar } from "./widgets/attachment-toolbar";
import { RenameInputPad } from "./widgets/rename-input-pad";

async function drainMicrotasks(turns = 4) {
    for (let i = 0; i < turns; i++) {
        await Promise.resolve();
    }
}

describe("AttachmentExtensionPlugin rename highlight", () => {
    function createHarness() {
        const hostElement = document.createElement("div");
        hostElement.setAttribute("data-attachment-extension-test", "true");
        document.body.appendChild(hostElement);

        const block = {
            id: "attachment-1",
            flavour: "attachment",
            props: {
                name: "report.pdf",
            },
            hostElement,
            updateProps: vi.fn().mockName("updateProps"),
        };

        const backdropClick$ = new Subject<void>();
        const componentRef = {
            setInput: vi.fn().mockName("setInput"),
            instance: {
                focus: vi.fn().mockName("focus"),
                cancel: new Subject<void>(),
                valueChange: new Subject<string>(),
            },
        };
        const overlayRef = {
            backdropClick: () => backdropClick$,
        };
        const doc = {
            getBlockById: vi.fn().mockName("getBlockById").mockReturnValue(block),
            selection: {
                selectBlock: vi.fn().mockName("selectBlock"),
            },
            overlayService: {
                createConnectedOverlay: vi.fn().mockName("createConnectedOverlay").mockReturnValue({ componentRef, overlayRef }),
            },
        };
        const plugin = new AttachmentExtensionPlugin();
        (plugin as any).doc = doc;

        return { plugin, doc, block, hostElement, componentRef };
    }

    afterEach(() => {
        document.body.querySelectorAll("[data-attachment-extension-test]").forEach(el => el.remove());
    });

    it("uses a rename-specific class instead of faking selected state", () => {
        const { plugin, block, hostElement, componentRef } = createHarness();
        vi.spyOn(window, "requestAnimationFrame").mockImplementation((callback: FrameRequestCallback) => {
            callback(0);
            return 0;
        });

        plugin.onRename(block as any);

        expect(componentRef.instance.focus).toHaveBeenCalled();
        expect(hostElement.classList.contains("bc-attachment-renaming")).toBe(true);
        expect(hostElement.classList.contains("selected")).toBe(false);
    });

    it("clears the rename-specific class without touching selected state", () => {
        const { plugin, block, hostElement } = createHarness();
        hostElement.classList.add("selected");

        (plugin as any)._setRenamingHighlight(block, true);
        expect(hostElement.classList.contains("bc-attachment-renaming")).toBe(true);

        (plugin as any)._setRenamingHighlight(block, false);

        expect(hostElement.classList.contains("bc-attachment-renaming")).toBe(false);
        expect(hostElement.classList.contains("selected")).toBe(true);
    });

    it("does not restore selection to a deleted block after rename closes", async () => {
        const { plugin, doc, block, componentRef } = createHarness();
        vi.spyOn(window, "requestAnimationFrame").mockImplementation((callback: FrameRequestCallback) => {
            callback(0);
            return 0;
        });
        plugin.onRename(block as any);

        doc.getBlockById.mockImplementation(() => {
            throw new Error("Block not found: attachment-1");
        });
        componentRef.instance.cancel.next();
        await nextTick();
        await drainMicrotasks();

        expect(doc.selection.selectBlock).not.toHaveBeenCalled();
    });

    it("does not rename a deleted block after the value changes", async () => {
        const { plugin, doc, block, componentRef } = createHarness();
        vi.spyOn(window, "requestAnimationFrame").mockImplementation((callback: FrameRequestCallback) => {
            callback(0);
            return 0;
        });
        plugin.onRename(block as any);

        doc.getBlockById.mockImplementation(() => {
            throw new Error("Block not found: attachment-1");
        });
        componentRef.instance.valueChange.next("next.pdf");
        await nextTick();
        await drainMicrotasks();

        expect(block.updateProps).not.toHaveBeenCalled();
        expect(doc.selection.selectBlock).not.toHaveBeenCalled();
    });

    it("cancels pending focus frame when rename closes before animation frame", () => {
        const { plugin, block, hostElement, componentRef } = createHarness();
        const frames: FrameRequestCallback[] = [];
        vi.spyOn(window, "requestAnimationFrame").mockImplementation((callback: FrameRequestCallback) => {
            frames.push(callback);
            return 42;
        });
        const cancelSpy = vi.spyOn(window, "cancelAnimationFrame").mockImplementation(() => {});

        plugin.onRename(block as any);
        componentRef.instance.cancel.next();
        frames.forEach(callback => callback(0));

        expect(cancelSpy).toHaveBeenCalledWith(42);
        expect(componentRef.instance.focus).not.toHaveBeenCalled();
        expect(hostElement.classList.contains("bc-attachment-renaming")).toBe(false);
    });

    it("mounts AttachmentBlockToolbar without doc and guards RenameInputPad.focus after destroy", () => {
        const toolbarFixture = TestBed.createComponent(AttachmentBlockToolbar);
        expect(() => toolbarFixture.detectChanges()).not.toThrow();
        toolbarFixture.destroy();

        const padFixture = TestBed.createComponent(RenameInputPad);
        padFixture.componentRef.setInput("value", "report.pdf");
        padFixture.detectChanges();
        padFixture.destroy();
        expect(() => padFixture.componentInstance.focus()).not.toThrow();
    });
});

describe("AttachmentExtensionPlugin click hit area", () => {
    const makeHarness = (props: {
        url?: string;
        name?: string;
    } = {}) => {
        const hostElement = document.createElement("div");
        hostElement.setAttribute("data-block-id", "attachment-1");
        hostElement.setAttribute("data-attachment-click-test", "true");
        const content = document.createElement("div");
        content.className = props.url ? "attachment-block__info" : "attachment-block__empty";
        hostElement.appendChild(content);
        document.body.appendChild(hostElement);

        const block = {
            id: "attachment-1",
            flavour: "attachment",
            props: {
                name: props.name ?? "report.pdf",
                url: props.url ?? "",
            },
            hostElement,
            inputLocalFile: vi.fn().mockName("inputLocalFile"),
        };
        const doc = {
            isReadonly: false,
            getBlockById: vi.fn().mockName("getBlockById").mockReturnValue(block),
            selection: {
                selectBlock: vi.fn().mockName("selectBlock"),
            },
            messageService: {
                warn: vi.fn().mockName("warn"),
            },
        };
        const plugin = new AttachmentExtensionPlugin();
        (plugin as any).doc = doc;
        const preventDefault = vi.fn().mockName("preventDefault");

        return { plugin, doc, block, hostElement, content, preventDefault };
    };

    afterEach(() => {
        document.body.querySelectorAll("[data-attachment-click-test]").forEach(el => el.remove());
    });

    it("keeps empty attachment upload behavior from the content area", () => {
        const { plugin, block, content, preventDefault } = makeHarness();

        const consumed = plugin.onClick({
            getDefaultEvent: () => ({ target: content }),
            preventDefault,
        } as any);

        expect(consumed).toBe(true);
        expect(preventDefault).toHaveBeenCalled();
        expect(block.inputLocalFile).toHaveBeenCalled();
    });

    it("ignores attachment host whitespace so gap selection can handle it", () => {
        const { plugin, doc, block, hostElement, preventDefault } = makeHarness();

        const consumed = plugin.onClick({
            getDefaultEvent: () => ({ target: hostElement }),
            preventDefault,
        } as any);

        expect(consumed).toBeUndefined();
        expect(preventDefault).not.toHaveBeenCalled();
        expect(block.inputLocalFile).not.toHaveBeenCalled();
        expect(doc.selection.selectBlock).not.toHaveBeenCalled();
    });

    it("ignores stale attachment content clicks without throwing", () => {
        const { plugin, doc, block, content, preventDefault } = makeHarness();
        doc.getBlockById.mockImplementation(() => {
            throw new Error("missing");
        });

        expect(() => plugin.onClick({
            getDefaultEvent: () => ({ target: content }),
            preventDefault,
        } as any)).not.toThrow();

        expect(preventDefault).not.toHaveBeenCalled();
        expect(block.inputLocalFile).not.toHaveBeenCalled();
        expect(doc.selection.selectBlock).not.toHaveBeenCalled();
    });
});

describe("AttachmentExtensionPlugin delayed toolbar", () => {
    const makeHarness = (options?: AttachmentExtensionOptions) => {
        const selection$ = new Subject<any>();
        const policyChanges$ = new Subject<void>();
        const readonlyChanges$ = new Subject<void>();
        const policy = { hoverOpen: true, selectionOpen: true };
        const root = document.createElement('div');
        root.setAttribute('data-attachment-hover-test', 'true');
        root.setAttribute('data-blockcraft-root', 'true');
        const hostElement = document.createElement('div');
        hostElement.setAttribute('data-block-id', 'attachment-1');
        const content = document.createElement('div');
        content.className = 'attachment-block__info';
        hostElement.append(content);
        root.append(hostElement);
        document.body.append(root);
        const pointer = (type: string, options: PointerEventInit = {}, target: HTMLElement = content) => target.dispatchEvent(new PointerEvent(type, { bubbles: true, pointerType: 'mouse', pointerId: 1, isPrimary: true, ...options }));
        const hover = () => pointer('pointerover');
        const readonlyStateChange$ = new Subject<void>();
        const selectionValue = { current: null as any };
        const attachmentBlock = {
            hostElement,
            id: "attachment-1",
            flavour: "attachment",
            props: {
                name: "report.pdf",
                url: "https://example.com/report.pdf",
            },
            onDestroy$: new Subject<void>(),
        };
        const attachmentSelection = {
            isInSameBlock: true,
            anchor: { type: "selected" },
            head: { type: "selected" },
            firstBlock: attachmentBlock,
        };
        const attachmentGapSelection = {
            isInSameBlock: true,
            anchor: { type: "gap", side: "after" },
            head: { type: "gap", side: "after" },
            firstBlock: attachmentBlock,
        };
        const doc = {
            root: { hostElement: root },
            onPropsUpdate$: new Subject<any>(),
            logger: { warn: vi.fn().mockName("warn") },
            messageService: { warn: vi.fn().mockName("warn") },
            interaction: { get: () => ({ ...policy }), policyChanges$ },
            subscribeReadonlyChange: (fn: () => void) => readonlyChanges$.subscribe(fn),
            injector: {
                get: vi.fn().mockName("get").mockReturnValue({}),
            },
            selection: {
                selectionChange$: selection$,
                get value() {
                    return selectionValue.current;
                },
            },
            overlayService: {
                createConnectedOverlay: vi.fn().mockName("createConnectedOverlay").mockReturnValue({
                    componentRef: {
                        setInput: vi.fn().mockName("setInput"),
                        instance: {
                            onItemClick: new Subject<any>(),
                        },
                    },
                    overlayRef: {
                        dispose: vi.fn().mockName("dispose"),
                        overlayElement: document.createElement("div"),
                    },
                }),
            },
            getBlockById: vi.fn().mockName("getBlockById").mockReturnValue(attachmentBlock),
            isReadonly: false,
            readonlyManager: {
                stateChange$: readonlyStateChange$,
                isReadonly: vi.fn().mockName("isReadonly").mockReturnValue(false),
            },
        };
        const plugin = new AttachmentExtensionPlugin(options);
        (plugin as any).doc = doc;
        return {
            plugin,
            doc, policy, policyChanges$, readonlyChanges$, pointer, hover, hostElement,
            selection$,
            readonlyStateChange$,
            selectionValue,
            attachmentSelection,
            attachmentGapSelection,
        };
    };

    afterEach(() => document.querySelectorAll('[data-attachment-hover-test]').forEach(el => el.remove()));

    it("does not open from selection changes without hover", () => {
        vi.useFakeTimers();
        const { plugin, doc, selection$, selectionValue, attachmentSelection } = makeHarness();
        try {
            (doc.interaction.get as any) = () => ({ hoverOpen: true, selectionOpen: false });
            plugin.init();

            selectionValue.current = attachmentSelection;
            selection$.next(attachmentSelection);
            selectionValue.current = null;
            vi.advanceTimersByTime(250);

            expect(doc.overlayService.createConnectedOverlay).not.toHaveBeenCalled();
        }
        finally {
            plugin.destroy();
            vi.useRealTimers();
        }
    });

    it("opens toolbar after hovering attachment blocks", () => {
        vi.useFakeTimers();
        const { plugin, doc, selectionValue, attachmentSelection, hover } = makeHarness();
        try {
            plugin.init();

            selectionValue.current = attachmentSelection;
            hover();
            vi.advanceTimersByTime(250);

            expect(doc.overlayService.createConnectedOverlay).toHaveBeenCalled();
        }
        finally {
            plugin.destroy();
            vi.useRealTimers();
        }
    });

    it("does not open delayed toolbar when the selected attachment block is stale", () => {
        vi.useFakeTimers();
        const { plugin, doc, selectionValue, attachmentSelection, hover } = makeHarness();
        try {
            plugin.init();

            selectionValue.current = attachmentSelection;
            hover();
            doc.getBlockById.mockImplementation(() => {
                throw new Error("missing");
            });
            vi.advanceTimersByTime(250);

            expect(doc.overlayService.createConnectedOverlay).not.toHaveBeenCalled();
        }
        finally {
            plugin.destroy();
            vi.useRealTimers();
        }
    });

    it("does not run toolbar actions when the attachment block becomes stale", () => {
        vi.useFakeTimers();
        const { plugin, doc, selectionValue, attachmentSelection, hover } = makeHarness();
        try {
            plugin.init();

            selectionValue.current = attachmentSelection;
            hover();
            vi.advanceTimersByTime(250);
            const onItemClick = (vi.mocked(doc.overlayService.createConnectedOverlay).mock.results.at(-1)?.value).componentRef.instance.onItemClick as Subject<any>;
            const fileService = vi.mocked(doc.injector.get).mock.results.at(-1)?.value;
            fileService.downloadAttachment = vi.fn().mockName("downloadAttachment");

            doc.getBlockById.mockImplementation(() => {
                throw new Error("missing");
            });
            onItemClick.next({ name: "download" });

            expect(fileService.downloadAttachment).not.toHaveBeenCalled();
        }
        finally {
            plugin.destroy();
            vi.useRealTimers();
        }
    });

    it("closes a selected attachment toolbar before querying readonly state for a removed block", () => {
        vi.useFakeTimers();
        const { plugin, doc, readonlyStateChange$, selectionValue, attachmentSelection, hover, } = makeHarness();
        try {
            plugin.init();

            selectionValue.current = attachmentSelection;
            hover();
            vi.advanceTimersByTime(250);
            const { overlayRef } = vi.mocked(doc.overlayService.createConnectedOverlay).mock.results.at(-1)?.value;

            doc.readonlyManager.isReadonly.mockClear();
            doc.getBlockById.mockImplementation(() => {
                throw new Error("Block not found: attachment-1");
            });
            doc.readonlyManager.isReadonly.mockImplementation(() => {
                throw new Error("readonly lookup received a removed block");
            });

            expect(() => readonlyStateChange$.next()).not.toThrow();
            expect(doc.readonlyManager.isReadonly).not.toHaveBeenCalled();
            expect(overlayRef.dispose).toHaveBeenCalled();
        }
        finally {
            plugin.destroy();
            vi.useRealTimers();
        }
    });

    it("cancels delayed toolbar open on destroy", () => {
        vi.useFakeTimers();
        const { plugin, doc, selectionValue, attachmentSelection, hover } = makeHarness();
        try {
            plugin.init();

            selectionValue.current = attachmentSelection;
            hover();
            plugin.destroy();
            vi.advanceTimersByTime(250);

            expect(doc.overlayService.createConnectedOverlay).not.toHaveBeenCalled();
        }
        finally {
            plugin.destroy();
            vi.useRealTimers();
        }
    });

    it('shows a selected attachment once and retains it after pointer leave', () => {
        vi.useFakeTimers();
        const t = makeHarness();
        try {
            t.plugin.init();
            t.selectionValue.current = t.attachmentSelection;
            t.selection$.next(t.attachmentSelection);
            expect(t.doc.overlayService.createConnectedOverlay).toHaveBeenCalledTimes(1);
            t.hover();
            t.pointer('pointerout', { relatedTarget: document.body });
            vi.advanceTimersByTime(250);
            const overlay = (vi.mocked(t.doc.overlayService.createConnectedOverlay).mock.results.at(-1)?.value).overlayRef;
            expect(overlay.dispose).not.toHaveBeenCalled();
            t.selection$.next(t.attachmentSelection);
            expect(t.doc.overlayService.createConnectedOverlay).toHaveBeenCalledTimes(1);
            t.selectionValue.current = null;
            t.selection$.next(null);
            expect(overlay.dispose).toHaveBeenCalled();
        }
        finally {
            t.plugin.destroy();
            vi.useRealTimers();
        }
    });

    for (const readonly of [false, true]) {
        it(`only hover opens the toolbar when selection is disabled (readonly=${readonly})`, () => {
            vi.useFakeTimers();
            const t = makeHarness();
            try {
                t.policy.selectionOpen = readonly;
                t.doc.isReadonly = readonly;
                t.plugin.init();
                t.selectionValue.current = t.attachmentSelection;
                t.selection$.next(t.attachmentSelection);
                vi.advanceTimersByTime(250);
                expect(t.doc.overlayService.createConnectedOverlay).not.toHaveBeenCalled();
                t.hover();
                vi.advanceTimersByTime(250);
                expect(t.doc.overlayService.createConnectedOverlay).toHaveBeenCalledTimes(1);
                t.pointer('pointerout', { relatedTarget: document.body });
                vi.advanceTimersByTime(250);
                expect((vi.mocked(t.doc.overlayService.createConnectedOverlay).mock.results.at(-1)?.value).overlayRef.dispose).toHaveBeenCalled();
            }
            finally {
                t.plugin.destroy();
                vi.useRealTimers();
            }
        });
    }

    it('reconciles the existing selection when mode or readonly changes', () => {
        const t = makeHarness();
        t.policy.selectionOpen = false;
        t.plugin.init();
        t.selectionValue.current = t.attachmentSelection;
        t.selection$.next(t.attachmentSelection);
        t.policy.selectionOpen = true;
        t.policyChanges$.next();
        expect(t.doc.overlayService.createConnectedOverlay).toHaveBeenCalledTimes(1);
        const overlay = (vi.mocked(t.doc.overlayService.createConnectedOverlay).mock.results.at(-1)?.value).overlayRef;
        t.policy.selectionOpen = false;
        t.policyChanges$.next();
        expect(overlay.dispose).toHaveBeenCalled();
        t.policy.selectionOpen = true;
        t.policyChanges$.next();
        expect(t.doc.overlayService.createConnectedOverlay).toHaveBeenCalledTimes(2);
        overlay.dispose.mockClear();
        t.doc.isReadonly = true;
        t.readonlyChanges$.next();
        expect(overlay.dispose).toHaveBeenCalled();
        t.plugin.destroy();
    });

    it('does not show selection tools for a multi-block range', () => {
        const t = makeHarness();
        t.plugin.init();
        t.selectionValue.current = { ...t.attachmentSelection, isInSameBlock: false };
        t.selection$.next(t.selectionValue.current);
        expect(t.doc.overlayService.createConnectedOverlay).not.toHaveBeenCalled();
        t.plugin.destroy();
    });

    it('keeps an actual hover when selection display is switched off', () => {
        vi.useFakeTimers();
        const t = makeHarness();
        try {
            t.plugin.init();
            t.hover();
            t.selectionValue.current = t.attachmentSelection;
            t.selection$.next(t.attachmentSelection);
            const overlay = (vi.mocked(t.doc.overlayService.createConnectedOverlay).mock.results.at(-1)?.value).overlayRef;
            t.policy.selectionOpen = false;
            t.policyChanges$.next();
            expect(overlay.dispose).not.toHaveBeenCalled();
            t.pointer('pointerout', { relatedTarget: document.body });
            vi.advanceTimersByTime(250);
            expect(overlay.dispose).toHaveBeenCalled();
        }
        finally {
            t.plugin.destroy();
            vi.useRealTimers();
        }
    });

    it('does not reopen a dismissed selection toolbar for unrelated policy updates', () => {
        const t = makeHarness();
        t.plugin.init();
        t.selectionValue.current = t.attachmentSelection;
        t.selection$.next(t.attachmentSelection);
        t.plugin.closeToolbar();
        t.policyChanges$.next();
        expect(t.doc.overlayService.createConnectedOverlay).toHaveBeenCalledTimes(1);
        t.plugin.destroy();
    });

    it('retains touch access when selection opening is disabled', () => {
        const t = makeHarness();
        t.policy.selectionOpen = false;
        t.plugin.init();
        t.pointer('pointerup', { pointerType: 'touch' });
        expect(t.doc.overlayService.createConnectedOverlay).toHaveBeenCalledTimes(1);
        t.plugin.destroy();
    });

    it('refreshes an open toolbar after upload without closing it or changing selection', () => {
        vi.useFakeTimers();
        const t = makeHarness();
        try {
            const block = t.attachmentSelection.firstBlock;
            block.props.url = 'blob:pending';
            t.plugin.init();
            t.hover();
            vi.advanceTimersByTime(250);
            const { componentRef, overlayRef } = vi.mocked(t.doc.overlayService.createConnectedOverlay).mock.results.at(-1)?.value;
            expect(componentRef.setInput).toHaveBeenCalledWith('canUse', false);
            componentRef.setInput.mockClear();
            block.props.url = 'https://example.com/complete.pdf';
            t.doc.onPropsUpdate$.next({ transactions: [{ block, changes: new Map([['url', {}]]) }] });
            expect(componentRef.setInput).toHaveBeenCalledWith('canUse', true);
            expect(overlayRef.dispose).not.toHaveBeenCalled();
            expect(t.doc.overlayService.createConnectedOverlay).toHaveBeenCalledTimes(1);
            expect(t.selectionValue.current).toBeNull();
            t.plugin.destroy();
            expect(t.doc.onPropsUpdate$.observed).toBe(false);
        }
        finally {
            t.plugin.destroy();
            vi.useRealTimers();
        }
    });

    it('keeps item handlers and legacy dispatch compatible and rechecks visibility and permissions', async () => {
        vi.useFakeTimers();
        let visible = true;
        const click = vi.fn().mockName('click');
        const legacy = vi.fn().mockName('legacy').mockReturnValue(true);
        const action = { name: 'web', icon: 'bc_wangluo', label: '网页', editOnly: true,
            visible: () => visible, onClick: click };
        const t = makeHarness({ extraItems: [action, { name: 'old', icon: 'bc_eye-open', label: '旧入口' }], onExtraItemClick: legacy });
        try {
            t.plugin.init();
            t.hover();
            vi.advanceTimersByTime(250);
            const { componentRef } = vi.mocked(t.doc.overlayService.createConnectedOverlay).mock.results.at(-1)?.value;
            componentRef.instance.onItemClick.next({ name: 'web' });
            expect(click).toHaveBeenCalledTimes(1);
            expect(click).toHaveBeenCalledWith(t.attachmentSelection.firstBlock as any, t.doc as any);
            expect(legacy).not.toHaveBeenCalled();
            componentRef.instance.onItemClick.next({ name: 'old' });
            expect(legacy).toHaveBeenCalledTimes(1);
            expect(legacy).toHaveBeenCalledWith('old', t.attachmentSelection.firstBlock as any, t.doc as any);
            click.mockClear();
            legacy.mockClear();
            visible = false;
            componentRef.instance.onItemClick.next({ name: 'web' });
            expect(click).not.toHaveBeenCalled();
            visible = true;
            t.doc.readonlyManager.isReadonly.mockReturnValue(true);
            t.readonlyStateChange$.next();
            expect(componentRef.setInput).toHaveBeenCalledWith('extraItems', [{ name: 'old', icon: 'bc_eye-open', label: '旧入口' }]);
            componentRef.instance.onItemClick.next({ name: 'web' });
            expect(click).not.toHaveBeenCalled();
            t.attachmentSelection.firstBlock.props.url = 'blob:pending';
            componentRef.instance.onItemClick.next({ name: 'old' });
            expect(legacy).not.toHaveBeenCalled();
            t.plugin.destroy();
            await drainMicrotasks();
        }
        finally {
            t.plugin.destroy();
            vi.useRealTimers();
        }
    });

    it('handles async action failures and does not notify after destruction', async () => {
        vi.useFakeTimers();
        let reject!: (error: Error) => void;
        const t = makeHarness({ extraItems: [{ name: 'fail', icon: 'bc_eye-open', label: '失败',
                    onClick: () => new Promise<void>((_resolve, fail) => reject = fail) }] });
        try {
            t.plugin.init();
            t.hover();
            vi.advanceTimersByTime(250);
            const { componentRef } = vi.mocked(t.doc.overlayService.createConnectedOverlay).mock.results.at(-1)?.value;
            componentRef.instance.onItemClick.next({ name: 'fail' });
            reject(new Error('failure'));
            await drainMicrotasks();
            expect(t.doc.messageService.warn).toHaveBeenCalledTimes(1);
            componentRef.instance.onItemClick.next({ name: 'fail' });
            t.plugin.destroy();
            reject(new Error('late failure'));
            await drainMicrotasks();
            expect(t.doc.messageService.warn).toHaveBeenCalledTimes(1);
        }
        finally {
            t.plugin.destroy();
            vi.useRealTimers();
        }
    });

    it('ignores nested document pointer events before resolving block IDs', () => {
        vi.useFakeTimers();
        const t = makeHarness();
        try {
            const nested = document.createElement('div');
            nested.setAttribute('data-blockcraft-root', 'true');
            nested.setAttribute('data-block-id', 'inner-attachment');
            t.doc.root.hostElement.append(nested);
            t.plugin.init();
            t.doc.getBlockById.mockClear();
            t.pointer('pointerover', {}, nested);
            t.pointer('pointerup', { pointerType: 'touch' }, nested);
            vi.advanceTimersByTime(250);
            expect(t.doc.getBlockById).not.toHaveBeenCalled();
            expect(t.doc.overlayService.createConnectedOverlay).not.toHaveBeenCalled();
        }
        finally {
            t.plugin.destroy();
            vi.useRealTimers();
        }
    });

    it("does not open toolbar for attachment gap cursor", () => {
        vi.useFakeTimers();
        const { plugin, doc, selection$, selectionValue, attachmentGapSelection } = makeHarness();
        try {
            plugin.init();

            selectionValue.current = attachmentGapSelection;
            selection$.next(attachmentGapSelection);
            vi.advanceTimersByTime(250);

            expect(doc.overlayService.createConnectedOverlay).not.toHaveBeenCalled();
        }
        finally {
            plugin.destroy();
            vi.useRealTimers();
        }
    });
});

describe("AttachmentExtensionPlugin file paste selection handling", () => {
    const makeSnapshot = (flavour: string, props: Record<string, any> = {}) => ({
        id: `${flavour}-${Math.random().toString(36).slice(2)}`,
        flavour,
        nodeType: 0,
        props,
        children: [],
    });

    const makeHarness = (selection: any, docPatch: Record<string, any> = {}, files: File[] = [new File(["hello"], "report.txt", { type: "text/plain" })], deferPaste = false) => {
        const snapshots: any[] = [];
        const fileService = {
            isOverMaxSize: vi.fn().mockName("isOverMaxSize").mockReturnValue(false),
            createObjectURL: vi.fn().mockName("createObjectURL").mockImplementation((file: File) => `blob:${file.name}`),
            removeObjectURL: vi.fn().mockName("removeObjectURL"),
        };
        const doc = {
            messageService: {
                warn: vi.fn().mockName("warn"),
            },
            logger: {
                warn: vi.fn().mockName("warn"),
            },
            schemas: {
                createSnapshot: vi.fn().mockName("createSnapshot").mockImplementation((flavour: string, args: any[] = []) => {
                    const snapshot = makeSnapshot(flavour, flavour === "attachment" ? args[0] : { src: args[0] });
                    snapshots.push(snapshot);
                    return snapshot;
                }),
            },
            clipboard: {
                deleteContentFromSelection: vi.fn().mockName("deleteContentFromSelection"),
            },
            selection: { setGapCursor: vi.fn().mockName('setGapCursor') },
            crud: {
                undoManager: { stopCapturing: vi.fn().mockName('stopCapturing') },
                transact: vi.fn().mockName("transact").mockImplementation((run: () => void) => run()),
                insertBlocks: vi.fn().mockName("insertBlocks"),
                insertBlocksAfter: vi.fn().mockName("insertBlocksAfter"),
                deleteBlocks: vi.fn().mockName("deleteBlocks"),
            },
            ...docPatch,
        };
        const plugin = new AttachmentExtensionPlugin();
        (plugin as any).doc = doc;
        (plugin as any).fileService = fileService;
        const preventDefault = vi.fn().mockName("preventDefault");
        const paste = () => plugin.onPaste({
            preventDefault,
            get: (name: string) => {
                if (name !== "clipboardState")
                    throw new Error(`Unexpected state ${name}`);
                return {
                    dataTypes: [ClipboardDataType.FILES],
                    clipboardData: { files },
                    selection,
                };
            },
        } as any);
        const consumed = deferPaste ? undefined : paste();
        return { plugin, doc, snapshots, fileService, preventDefault, paste, consumed };
    };

    it("inserts pasted files at a gap-before cursor", () => {
        const gapBlock = {
            id: "table-1",
            props: { depth: 2 },
            parentId: "root",
            getIndexOfParent: () => 1,
        };
        const selection = {
            collapsed: true,
            isAllSelected: false,
            start: { type: "gap", side: "before", block: gapBlock },
            end: { type: "gap", side: "before", block: gapBlock },
            getTableCellSelection: () => null,
        };

        const { doc, snapshots, preventDefault, consumed } = makeHarness(selection);

        expect(consumed).toBe(true);
        expect(preventDefault).toHaveBeenCalled();
        expect(snapshots[0].props.depth).toBe(2);
        expect(doc.crud.insertBlocks).toHaveBeenCalledTimes(1);
        expect(doc.crud.insertBlocks).toHaveBeenCalledWith("root", 1, snapshots);
        expect(doc.clipboard.deleteContentFromSelection).not.toHaveBeenCalled();
    });

    it("replaces a boundary range with pasted file blocks at the boundary start", () => {
        const host = {
            id: "root",
            childrenLength: 3,
        };
        const firstBlock = {
            id: "p1",
            props: { depth: 1 },
        };
        const selection = {
            isAllSelected: false,
            firstBlock,
            start: { type: "boundary", blockId: "root", index: 1, block: host },
            end: { type: "boundary", blockId: "root", index: 2, block: host },
            getTableCellSelection: () => null,
        };

        const { doc, snapshots } = makeHarness(selection);

        expect(snapshots[0].props.depth).toBe(1);
        expect(doc.crud.deleteBlocks).toHaveBeenCalledTimes(1);
        expect(doc.crud.deleteBlocks).toHaveBeenCalledWith("root", 1, 1, true);
        expect(doc.crud.insertBlocks).toHaveBeenCalledTimes(1);
        expect(doc.crud.insertBlocks).toHaveBeenCalledWith("root", 1, snapshots);
        expect(doc.clipboard.deleteContentFromSelection).not.toHaveBeenCalled();
    });

    it("keeps text selection file paste on the existing delete-then-insert-after path", () => {
        const textBlock = {
            id: "p1",
            props: { depth: 3 },
        };
        const selection = {
            isAllSelected: false,
            firstBlock: textBlock,
            start: { type: "text", offset: 0 },
            end: { type: "text", offset: 2 },
            getTableCellSelection: () => null,
        };

        const { doc, snapshots } = makeHarness(selection);

        expect(snapshots[0].props.depth).toBe(3);
        expect(doc.clipboard.deleteContentFromSelection).toHaveBeenCalledTimes(1);
        expect(doc.clipboard.deleteContentFromSelection).toHaveBeenCalledWith(selection);
        expect(doc.crud.insertBlocksAfter).toHaveBeenCalledTimes(1);
        expect(doc.crud.insertBlocksAfter).toHaveBeenCalledWith(textBlock, snapshots);
    });

    it("keeps every object URL after a successful batch insertion", () => {
        const gapBlock = {
            id: "paragraph-1",
            props: { depth: 1 },
            parentId: "root",
            getIndexOfParent: () => 0,
        };
        const selection = {
            collapsed: true,
            isAllSelected: false,
            start: { type: "gap", side: "after", block: gapBlock },
            end: { type: "gap", side: "after", block: gapBlock },
            getTableCellSelection: () => null,
        };
        const files = [
            new File(["image"], "screen.png", { type: "image/png" }),
            new File(["attachment"], "report.txt", { type: "text/plain" }),
        ];

        const { doc, snapshots, fileService, consumed } = makeHarness(selection, {}, files);

        expect(consumed).toBe(true);
        expect(doc.crud.insertBlocks).toHaveBeenCalledTimes(1);
        expect(doc.crud.insertBlocks).toHaveBeenCalledWith("root", 1, snapshots);
        expect(fileService.createObjectURL).toHaveBeenCalledTimes(2);
        expect(fileService.removeObjectURL).not.toHaveBeenCalled();
    });

    it("releases every object URL when the prepared batch cannot be inserted", () => {
        const gapBlock = {
            id: "detached-block",
            props: { depth: 0 },
            parentId: null,
            getIndexOfParent: () => 0,
        };
        const selection = {
            collapsed: true,
            isAllSelected: false,
            start: { type: "gap", side: "after", block: gapBlock },
            end: { type: "gap", side: "after", block: gapBlock },
            getTableCellSelection: () => null,
        };
        const files = [
            new File(["image"], "screen.png", { type: "image/png" }),
            new File(["attachment"], "report.txt", { type: "text/plain" }),
        ];

        const { doc, fileService, consumed } = makeHarness(selection, {}, files);

        expect(consumed).toBe(true);
        expect(doc.crud.insertBlocks).not.toHaveBeenCalled();
        expect(vi.mocked(fileService.removeObjectURL).mock.calls).toEqual([
            ["blob:screen.png"],
            ["blob:report.txt"],
        ]);
    });

    it("releases every object URL and preserves the error when insertion throws", () => {
        const gapBlock = {
            id: "paragraph-1",
            props: { depth: 0 },
            parentId: "root",
            getIndexOfParent: () => 0,
        };
        const selection = {
            collapsed: true,
            isAllSelected: false,
            start: { type: "gap", side: "after", block: gapBlock },
            end: { type: "gap", side: "after", block: gapBlock },
            getTableCellSelection: () => null,
        };
        const files = [
            new File(["image"], "screen.png", { type: "image/png" }),
            new File(["attachment"], "report.txt", { type: "text/plain" }),
        ];
        const insertError = new Error("insert failed");
        const insertBlocks = vi.fn().mockName("insertBlocks").mockImplementation(() => {
            throw insertError;
        });
        const { fileService, paste } = makeHarness(selection, { crud: { insertBlocks } }, files, true);

        expect(paste).toThrowError("insert failed");
        expect(vi.mocked(fileService.removeObjectURL).mock.calls).toEqual([
            ["blob:screen.png"],
            ["blob:report.txt"],
        ]);
    });

    it("does not create object URLs for table-cell file paste", () => {
        const selection = {
            isAllSelected: false,
            getTableCellSelection: () => ({
                tableId: "table-1",
                anchorCellId: "cell-1",
                headCellId: "cell-2",
            }),
        };

        const { doc, snapshots, preventDefault, consumed } = makeHarness(selection);

        expect(consumed).toBe(true);
        expect(preventDefault).toHaveBeenCalled();
        expect(doc.messageService.warn).toHaveBeenCalled();
        expect(snapshots).toEqual([]);
        expect(doc.crud.insertBlocks).not.toHaveBeenCalled();
        expect(doc.crud.insertBlocksAfter).not.toHaveBeenCalled();
    });

    it("does not create object URLs for stale file paste selections", () => {
        const textBlock = {
            id: "p1",
            props: { depth: 3 },
        };
        const selection = {
            isAllSelected: false,
            firstBlock: textBlock,
            lastBlock: textBlock,
            commonParent: "p1",
            isInSameBlock: true,
            start: { type: "text", blockId: "p1", offset: 0 },
            end: { type: "text", blockId: "p1", offset: 0 },
            anchor: { type: "text", blockId: "p1", offset: 0 },
            head: { type: "text", blockId: "p1", offset: 0 },
            getTableCellSelection: () => null,
        };
        const { doc, snapshots, fileService, consumed } = makeHarness(selection, {
            getBlockById: vi.fn().mockName("getBlockById").mockImplementation(() => {
                throw new Error("missing");
            }),
        });

        expect(consumed).toBe(true);
        expect(doc.logger.warn).toHaveBeenCalledWith('attachment paste target selection is stale, abort');
        expect(fileService.createObjectURL).not.toHaveBeenCalled();
        expect(snapshots).toEqual([]);
    });
});
