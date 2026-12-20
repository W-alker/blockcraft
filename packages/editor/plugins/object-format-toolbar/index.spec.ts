import { SelectionSelectedManager } from "../../framework/modules/selection/selected-manager";
import { BlockNodeType } from "../../framework/block-std";
import { ObjectFormatToolbarPlugin } from "./index";

describe("ObjectFormatToolbarPlugin object/edit interaction", () => {
    for (const readonly of [false, true]) {
        it(`leaves WordArt corner selection to its click handler without entering text (readonly=${readonly})`, () => {
            const plugin = new ObjectFormatToolbarPlugin();
            const root = document.createElement('div');
            root.innerHTML = '<div class="word-art-block__surface"><bc-object-corner-controls><button data-bc-object-select-handle data-bc-nodrag></button></bc-object-corner-controls></div>';
            document.body.append(root);
            try {
                const surface = root.firstElementChild!;
                const enterEditing = vi.fn().mockName('enterEditing');
                const selectBlock = vi.fn().mockName('selectBlock');
                const block = { id: 'word-art', flavour: 'word-art', hostElement: surface, enterEditing };
                (plugin as any).doc = { root: { hostElement: root }, selection: { selectBlock, value: null }, readonlyManager: { isReadonly: () => readonly } };
                vi.spyOn(plugin as any, 'resolveBlockFromSurface').mockReturnValue(block);
                const event = new PointerEvent('pointerdown', { button: 0, isPrimary: true, cancelable: true });
                Object.defineProperty(event, 'target', { value: surface.querySelector('button') });
                (plugin as any).handleExistingObjectPointerDown(event);
                expect(enterEditing).not.toHaveBeenCalled();
                expect(selectBlock).not.toHaveBeenCalled();
                expect(event.defaultPrevented).toBe(false);
            }
            finally {
                root.remove();
            }
        });
    }

    for (const [flavour, surfaceClass, handle] of [
        ["shape", "shape-block__shell", '<shape-resizer><span class="shape-resizer__move-edge" data-bc-object-drag-handle></span></shape-resizer>'],
        ["text-box", "text-box-block__surface", '<shape-resizer><span class="shape-resizer__move-edge" data-bc-object-drag-handle></span></shape-resizer>'],
        ["word-art", "word-art-block__surface", '<shape-resizer><span class="shape-resizer__move-edge" data-bc-object-drag-handle></span></shape-resizer>'],
        ["text-box", "text-box-block__surface", '<span data-bc-object-entry-edge="north" data-bc-object-drag-handle></span>'],
        ["word-art", "word-art-block__surface", '<span data-bc-object-entry-edge="north" data-bc-object-drag-handle></span>'],
    ]) {
        for (const mode of ["absolute", "relative"]) {
            for (const readonly of [false, true]) {
                it(`delegates ${flavour} ${handle} to shared dragging (${mode}, readonly=${readonly})`, () => {
                    const plugin = new ObjectFormatToolbarPlugin();
                    const root = document.createElement("div");
                    root.innerHTML = `<div class="${surfaceClass}">${handle}</div>`;
                    document.body.appendChild(root);
                    try {
                        const shell = root.firstElementChild!;
                        const block = { id: "object-1", flavour, hostElement: shell,
                            shapeProps: { shapeType: "diamond" } };
                        const selectBlock = vi.fn().mockName("selectBlock");
                        const placementDrag = vi.fn().mockName("placementDrag");
                        const flowDrag = vi.fn().mockName("flowDrag");
                        (plugin as any).doc = {
                            root: { hostElement: root }, selection: { selectBlock },
                            readonlyManager: { isReadonly: () => readonly },
                            placement: { getState: () => ({ mode }), startDrag: placementDrag },
                            dragController: { state: "idle", startDrag: flowDrag },
                        };
                        vi.spyOn(plugin as any, "resolveBlockFromSurface").mockReturnValue(block);
                        const event = new PointerEvent("pointerdown", { button: 0, cancelable: true });
                        Object.defineProperty(event, "target", { value: shell.querySelector("span") });
                        (plugin as any).handleExistingObjectPointerDown(event);

                        expect(selectBlock).not.toHaveBeenCalled();
                        expect(event.defaultPrevented).toBe(false);
                        expect(placementDrag).not.toHaveBeenCalled();
                        expect(flowDrag).not.toHaveBeenCalled();
                    }
                    finally {
                        root.remove();
                    }
                });
            }
        }
    }

    for (const control of [
        '<shape-resizer><button class="shape-resizer__handle"></button></shape-resizer>',
        '<shape-resizer><button class="shape-resizer__rotate"></button></shape-resizer>',
        '<shape-geometry-editor><button></button></shape-geometry-editor>',
        '<shape-adjustment-editor><button></button></shape-adjustment-editor>',
    ]) {
        it(`leaves Shape controls on their own gesture path: ${control}`, () => {
            const plugin = new ObjectFormatToolbarPlugin();
            const root = document.createElement("div");
            root.innerHTML = `<div class="shape-block__shell">${control}</div>`;
            document.body.appendChild(root);
            try {
                const selectBlock = vi.fn().mockName("selectBlock");
                (plugin as any).doc = { root: { hostElement: root }, selection: { selectBlock } };
                vi.spyOn(plugin as any, "resolveBlockFromSurface").mockReturnValue({ id: "shape-1" });
                const event = new PointerEvent("pointerdown", { button: 0, cancelable: true });
                Object.defineProperty(event, "target", { value: root.querySelector("button") });
                (plugin as any).handleExistingObjectPointerDown(event);
                expect(selectBlock).not.toHaveBeenCalled();
                expect(event.defaultPrevented).toBe(false);
            }
            finally {
                root.remove();
            }
        });
    }

    it("focuses existing text from blank space but never creates text on a single press", () => {
        const plugin = new ObjectFormatToolbarPlugin();
        const root = document.createElement("div");
        const shell = document.createElement("div");
        shell.className = "shape-block__shell";
        const frame = document.createElement("div");
        frame.className = "shape-block__text-frame";
        shell.appendChild(frame);
        root.appendChild(shell);
        document.body.appendChild(root);
        const onEditText = vi.fn().mockName("onEditText");
        const block = {
            id: "shape-1", flavour: "shape", hostElement: shell, onEditText,
            firstChildren: null as {
                id: string;
                flavour: string;
            } | null,
        };
        const selection = { value: null as any, selectBlock: vi.fn().mockName("selectBlock") };
        const startDrag = vi.fn().mockName("startDrag");
        const readonlyManager = { isReadonly: () => false };
        (plugin as any).doc = {
            root: { hostElement: root }, selection, readonlyManager,
            placement: { getState: () => ({ mode: "absolute" }), startDrag },
        };
        vi.spyOn(plugin as any, "resolveBlockFromSurface").mockReturnValue(block);
        const event = new PointerEvent("pointerdown", { button: 0, cancelable: true });
        Object.defineProperty(event, "target", { value: frame });

        (plugin as any).handleExistingObjectPointerDown(event);
        expect(onEditText).not.toHaveBeenCalled();
        expect(startDrag).not.toHaveBeenCalled();

        selection.value = { isInSameBlock: true, anchor: { blockId: block.id } };
        (plugin as any).handleExistingObjectPointerDown(event);
        expect(onEditText).not.toHaveBeenCalled();
        expect(startDrag).not.toHaveBeenCalled();

        block.firstChildren = { id: "shape-text-1", flavour: "shape-text" };
        (plugin as any).handleExistingObjectPointerDown(event);
        expect(onEditText).toHaveBeenCalledTimes(1);
        expect(onEditText).toHaveBeenCalledWith(event);
        expect(startDrag).not.toHaveBeenCalled();

        readonlyManager.isReadonly = () => true;
        (plugin as any).handleExistingObjectPointerDown(event);
        expect(onEditText).toHaveBeenCalledTimes(1);
        root.remove();
    });

    it("delegates Shape shell selection to the shared object plugin", () => {
        const plugin = new ObjectFormatToolbarPlugin();
        const root = document.createElement("div");
        const host = document.createElement("div");
        const shell = document.createElement("div");
        shell.className = "shape-block__shell";
        host.appendChild(shell);
        root.appendChild(host);
        document.body.appendChild(root);
        const block = { id: "shape-1", flavour: "shape", hostElement: host };
        const selectBlock = vi.fn().mockName("selectBlock");
        const startDrag = vi.fn().mockName("startDrag");
        (plugin as any).doc = {
            root: { hostElement: root },
            selection: { selectBlock },
            readonlyManager: { isReadonly: () => false },
            placement: { getState: () => ({ mode: "absolute" }), startDrag },
        };
        vi.spyOn(plugin as any, "resolveBlockFromSurface").mockReturnValue(block);
        const event = new PointerEvent("pointerdown", {
            button: 0,
            pointerId: 7,
            cancelable: true,
        });
        Object.defineProperty(event, "target", { value: shell });
        (plugin as any).handleExistingObjectPointerDown(event);

        expect(selectBlock).not.toHaveBeenCalled();
        expect(startDrag).not.toHaveBeenCalled();
        host.remove();
        root.remove();
    });

    it("leaves Shape text clicks on the existing text-editing path", () => {
        const plugin = new ObjectFormatToolbarPlugin();
        const root = document.createElement("div");
        const shell = document.createElement("div");
        shell.className = "shape-block__shell";
        const text = document.createElement("div");
        text.className = "shape-text-block";
        shell.appendChild(text);
        root.appendChild(shell);
        document.body.appendChild(root);
        const selectBlock = vi.fn().mockName("selectBlock");
        (plugin as any).doc = {
            root: { hostElement: root },
            selection: { selectBlock },
        };
        const event = new PointerEvent("pointerdown", { button: 0 });
        Object.defineProperty(event, "target", { value: text });
        (plugin as any).handleExistingObjectPointerDown(event);

        expect(selectBlock).not.toHaveBeenCalled();
        root.remove();
    });

    it("leaves ordinary TextBox frame clicks to the Schema selection contract", () => {
        const plugin = new ObjectFormatToolbarPlugin();
        const root = document.createElement("div");
        const surface = document.createElement("div");
        surface.className = "text-box-block__surface";
        root.appendChild(surface);
        document.body.appendChild(root);
        const block = {
            id: "text-box-1",
            flavour: "text-box",
            hostElement: surface,
        };
        const selectBlock = vi.fn().mockName("selectBlock");
        (plugin as any).doc = {
            root: { hostElement: root },
            selection: { selectBlock },
        };
        vi.spyOn(plugin as any, "resolveBlockFromSurface").mockReturnValue(block);
        const event = new PointerEvent("pointerdown", {
            button: 0,
            cancelable: true,
        });
        Object.defineProperty(event, "target", { value: surface });
        (plugin as any).handleExistingObjectPointerDown(event);

        expect(selectBlock).not.toHaveBeenCalled();
        expect(event.defaultPrevented).toBe(false);
        root.remove();
    });

    it("keeps WordArt surface clicks on its real plain-text editor", () => {
        const plugin = new ObjectFormatToolbarPlugin();
        const root = document.createElement("div");
        const surface = document.createElement("div");
        surface.className = "word-art-block__surface";
        const editor = document.createElement("div");
        editor.className = "word-art-block__editor";
        surface.appendChild(editor);
        root.appendChild(surface);
        document.body.appendChild(root);
        const enterEditing = vi.fn().mockName("enterEditing");
        const block = {
            id: "word-art-1",
            flavour: "word-art",
            hostElement: surface,
            enterEditing,
        };
        const selectBlock = vi.fn().mockName("selectBlock");
        (plugin as any).doc = {
            root: { hostElement: root },
            selection: { selectBlock, value: null },
            readonlyManager: { isReadonly: () => false },
        };
        vi.spyOn(plugin as any, "resolveBlockFromSurface").mockReturnValue(block);
        const event = new PointerEvent("pointerdown", {
            button: 0,
            cancelable: true,
        });
        Object.defineProperty(event, "target", { value: editor });
        (plugin as any).handleExistingObjectPointerDown(event);

        expect(enterEditing).toHaveBeenCalledTimes(1);
        expect(selectBlock).not.toHaveBeenCalled();
        expect(event.defaultPrevented).toBe(false);
        root.remove();
    });

    it("keeps Escape from Shape text returning to the whole Shape", () => {
        const plugin = new ObjectFormatToolbarPlugin();
        const selectBlock = vi.fn().mockName("selectBlock");
        (plugin as any).doc = {
            model: {
                getParentId: () => "shape-1",
                getFlavour: () => "shape",
            },
            selection: { selectBlock },
        };
        const preventDefault = vi.fn().mockName("preventDefault");
        const context = {
            get: () => ({
                selection: {
                    isInSameBlock: true,
                    anchor: { blockId: "shape-text-1" },
                },
            }),
            preventDefault,
        } as any;

        expect(plugin.onShapeTextEscape(context)).toBe(true);
        expect(preventDefault).toHaveBeenCalledTimes(1);
        expect(selectBlock).toHaveBeenCalledTimes(1);
        expect(selectBlock).toHaveBeenCalledWith("shape-1");
    });

    it("keeps the original secondary-toolbar focus handoff at the editor root", () => {
        const plugin = new ObjectFormatToolbarPlugin();
        const root = document.createElement("div");
        const host = document.createElement("div");
        const overlay = document.createElement("div");
        const input = document.createElement("input");
        const outside = document.createElement("button");
        root.appendChild(host);
        overlay.appendChild(input);
        document.body.append(root, overlay, outside);
        (plugin as any).doc = {
            root: { hostElement: root },
            vm: { get: () => ({ instance: { hostElement: host } }) },
            objectFormat: { getSelectionIds: () => ["shape-1"] },
            selection: {
                retainPresentation: vi.fn().mockName("retainPresentation").mockReturnValue(() => { }),
                blur: vi.fn().mockName("blur"),
            },
        };
        (plugin as any).activeIds = ["shape-1"];
        (plugin as any).overlayRef = { overlayElement: overlay };
        const close = vi.spyOn(plugin, "close").mockReturnValue(undefined);

        (plugin as any).handleFocusIn({ target: input } as unknown as FocusEvent);
        expect((plugin as any).toolbarFocusActive).toBe(true);
        expect((plugin as any).doc.selection.retainPresentation).toHaveBeenCalledTimes(1);
        expect((plugin as any).doc.selection.blur).toHaveBeenCalledTimes(1);
        expect(host.classList.contains("selected")).toBe(false);
        expect(close).not.toHaveBeenCalled();

        (plugin as any).handleFocusIn({ target: root } as unknown as FocusEvent);
        expect(close).not.toHaveBeenCalled();
        (plugin as any).handleFocusIn({ target: outside } as unknown as FocusEvent);
        expect(close).toHaveBeenCalledTimes(1);
        root.remove();
        overlay.remove();
        outside.remove();
    });

    for (const flavour of ["shape", "text-box", "word-art"]) {
        for (const destination of ["gap", "text"]) {
            it(`clears ${flavour} object presentation on ${destination} intent during toolbar focus`, async () => {
                const plugin = new ObjectFormatToolbarPlugin();
                const root = document.createElement("div");
                const host = document.createElement("div");
                const textHost = document.createElement("p");
                const overlay = document.createElement("div");
                host.append(textHost);
                root.append(host);
                document.body.append(root, overlay);
                const block = { id: "object", flavour, hostElement: host,
                    nodeType: flavour === "word-art" ? BlockNodeType.editable : BlockNodeType.block };
                const text = { id: "text", nodeType: BlockNodeType.editable, hostElement: textHost };
                let current: any = { start: { blockId: "object", type: "selected" },
                    end: { blockId: "object", type: "selected" }, collapsed: false,
                    getBoundarySelectedChildIds: () => ["object"] };
                const doc: any = {
                    root: { hostElement: root },
                    getBlockById: (id: string) => id === "object" ? block : text,
                    vm: { get: () => ({ instance: block }) },
                    objectFormat: { readSelection: () => null, getSelectionIds: () => current?.collapsed === false ? ["object"] : null },
                };
                const manager = new SelectionSelectedManager(doc);
                doc.selection = { retainPresentation: () => manager.retainPresentation(current) };
                (plugin as any).doc = doc;
                (plugin as any).overlayRef = { overlayElement: overlay, dispose: () => overlay.remove() };
                (plugin as any).activeIds = ["object"];
                (plugin as any).toolbarFocusActive = true;
                (plugin as any).toolbarPointerGraceUntil = Date.now() + 100;
                vi.spyOn(plugin as any, "resolveGroupToolbarState").mockReturnValue(null);
                vi.spyOn(plugin as any, "restorePreview").mockReturnValue(undefined);
                manager.setSelected(current);
                (plugin as any).retainObjectChrome();
                if (flavour === "word-art") {
                    host.classList.add("word-art-block--object-selected");
                    (plugin as any).activeWordArtHost = host;
                }
                // Real publication order: toolbar subscriber first, manager reconciliation second.
                current = null;
                (plugin as any).sync(current);
                manager.setSelected(current);
                await Promise.resolve();
                expect(host.classList.contains(flavour === "word-art" ? "focused" : "selected")).toBe(true);
                const textId = flavour === "word-art" ? "object" : "text";
                current = { start: { blockId: textId, type: destination, offset: 0 },
                    end: { blockId: textId, type: destination, offset: 0 }, collapsed: true,
                    getBoundarySelectedChildIds: () => destination === "text" ? [textId] : [] };
                (plugin as any).sync(current);
                manager.setSelected(current);
                await Promise.resolve();
                expect(host.classList.contains("selected")).toBe(false);
                expect(host.classList.contains("focused")).toBe(flavour === "word-art" && destination === "text");
                expect(host.classList.contains("word-art-block--object-selected")).toBe(false);
                expect(textHost.classList.contains("focused")).toBe(flavour !== "word-art" && destination === "text");
                expect((plugin as any).overlayRef).toBeUndefined();
                root.remove();
                overlay.remove();
            });
        }
    }

    for (const tag of ["button", "input"]) {
        it(`clears the native object range on toolbar ${tag} focus without clearing manager presentation`, () => {
            const plugin = new ObjectFormatToolbarPlugin();
            const root = document.createElement("div");
            root.contentEditable = "true";
            const host = document.createElement("div");
            host.contentEditable = "false";
            const overlay = document.createElement("div");
            const control = document.createElement(tag);
            root.append(host);
            overlay.append(control);
            document.body.append(root, overlay);
            const block = { id: "object", nodeType: BlockNodeType.block, hostElement: host };
            let current: any = {
                start: { blockId: "object", type: "selected" },
                end: { blockId: "object", type: "selected" },
                collapsed: false, getBoundarySelectedChildIds: () => ["object"],
            };
            const doc: any = {
                root: { hostElement: root },
                getBlockById: () => block,
                objectFormat: { readSelection: () => null },
            };
            const manager = new SelectionSelectedManager(doc);
            doc.selection = {
                retainPresentation: () => manager.retainPresentation(current),
                blur: () => {
                    current = null;
                    (plugin as any).sync(null);
                    manager.setSelected(null);
                    document.getSelection()!.removeAllRanges();
                },
            };
            (plugin as any).doc = doc;
            (plugin as any).overlayRef = { overlayElement: overlay };
            (plugin as any).activeIds = ["object"];
            const close = vi.spyOn(plugin, "close").mockReturnValue(undefined);
            manager.setSelected(current);
            const range = document.createRange();
            range.selectNode(host);
            document.getSelection()!.removeAllRanges();
            document.getSelection()!.addRange(range);
            control.focus();

            (plugin as any).handleFocusIn({ target: control } as unknown as FocusEvent);

            expect(current).toBeNull();
            expect(document.getSelection()!.rangeCount).toBe(0);
            expect(document.activeElement).toBe(control);
            expect(host.classList.contains("selected")).toBe(true);
            expect(close).not.toHaveBeenCalled();
            root.remove();
            overlay.remove();
        });
    }

    it("commits a focused CSES input without treating its selection gap as drift", () => {
        const plugin = new ObjectFormatToolbarPlugin();
        const updateSelection = vi.fn().mockName("updateSelection").mockReturnValue({
            applied: true,
            updatedIds: ["shape-1"],
            skippedReadonlyIds: [],
        });
        (plugin as any).doc = {
            objectFormat: {
                getSelectionIds: () => null,
                getCapabilityForBlock: () => ({ kind: 'shape' }),
                updateSelection,
                readSelection: () => null,
            },
            messageService: { warn: vi.fn().mockName("warn") },
        };
        (plugin as any).activeIds = ["shape-1"];
        (plugin as any).toolbarFocusActive = true;

        (plugin as any).applyPatch({ rotation: 15 });

        expect(updateSelection).toHaveBeenCalledTimes(1);

        expect(updateSelection).toHaveBeenCalledWith(["shape-1"], { rotation: 15 }, { allowDetachedSelection: true });
    });

    it("resolves mixed absolute object selections to the dedicated group toolbar", () => {
        const plugin = new ObjectFormatToolbarPlugin();
        const selection = {} as BlockCraft.Selection;
        const host = document.createElement("div");
        document.body.append(host);
        (plugin as any).doc = {
            vm: { get: () => ({ instance: { hostElement: host } }) },
            placement: {
                getAbsoluteObjectSelectionIds: () => ["image-1", "text-box-1"],
                isObjectGroup: () => false,
                canAlignObjects: (_ids: string[], action?: string) => action !== "horizontal-distribute",
                canGroup: () => true,
            },
        };

        const result = (plugin as any).resolveGroupToolbarState(selection);

        expect(result.mode).toBe("group");
        expect(result.blockIds).toEqual(["image-1", "text-box-1"]);
        expect(result.canGroup).toBe(true);
        expect(result.canDistribute).toBe(false);
        host.remove();
    });

    it("shows the whole flow group's toolbar without treating it as an absolute selection", () => {
        const plugin = new ObjectFormatToolbarPlugin();
        const host = document.createElement("div");
        document.body.append(host);
        const getAbsoluteObjectSelectionIds = vi.fn().mockReturnValue(null);
        const selection = {
            isInSameBlock: true,
            anchor: { blockId: "group", type: "selected" },
            head: { blockId: "group", type: "selected" },
        };
        (plugin as any).doc = {
            vm: { get: () => ({ instance: { hostElement: host } }) },
            placement: {
                getAbsoluteObjectSelectionIds,
                isObjectGroup: (id: string) => id === "group",
                getObjectLayout: () => "top-bottom",
                canUngroup: () => false,
                canMoveForward: () => false,
                canMoveBackward: () => false,
            },
        };
        try {
            expect((plugin as any).resolveGroupToolbarState(selection)).toEqual({
                mode: "ungroup", anchor: host, blockIds: ["group"],
                objectLayout: "top-bottom", canGroup: false, canUngroup: false,
                canDistribute: false, canMoveForward: false, canMoveBackward: false,
            });
            expect(getAbsoluteObjectSelectionIds).not.toHaveBeenCalled();
            for (const type of ["gap", "text"]) {
                expect((plugin as any).resolveGroupToolbarState({
                    ...selection,
                    anchor: { blockId: "group", type },
                    head: { blockId: "group", type },
                })).toBeNull();
            }
            expect((plugin as any).resolveGroupToolbarState({
                ...selection,
                anchor: { blockId: "paragraph", type: "selected" },
                head: { blockId: "paragraph", type: "selected" },
            })).toBeNull();
        }
        finally {
            host.remove();
        }
    });

    it("retains the group toolbar on root focus only while the same group remains selected", () => {
        const plugin = new ObjectFormatToolbarPlugin();
        const root = document.createElement("div");
        const host = document.createElement("div");
        root.append(host);
        const selection = { value: {
                isInSameBlock: true,
                anchor: { blockId: "group", type: "selected" },
                head: { blockId: "group", type: "selected" },
            } };
        (plugin as any).doc = {
            root: { hostElement: root }, selection,
            vm: { get: () => ({ instance: { hostElement: host } }) },
            objectFormat: { getSelectionIds: () => null },
            placement: {
                getAbsoluteObjectSelectionIds: () => null,
                isObjectGroup: (id: string) => id === "group",
            },
        };
        (plugin as any).overlayRef = { overlayElement: document.createElement("div") };
        (plugin as any).activeIds = ["group"];
        vi.spyOn(plugin, "close").mockReturnValue(undefined);
        const event = new FocusEvent("focusin");
        Object.defineProperty(event, "target", { value: root });
        (plugin as any).handleFocusIn(event);
        expect(plugin.close).not.toHaveBeenCalled();
        selection.value.anchor.type = "gap";
        selection.value.head.type = "gap";
        (plugin as any).handleFocusIn(event);
        expect(plugin.close).toHaveBeenCalledTimes(1);
    });

    it("validates flow-group layout actions against the current whole-group selection", async () => {
        const plugin = new ObjectFormatToolbarPlugin();
        const setObjectLayout = vi.fn().mockName("setObjectLayout");
        const selection = { value: {
                isInSameBlock: true,
                anchor: { blockId: "group", type: "selected" },
                head: { blockId: "group", type: "selected" },
            } };
        (plugin as any).doc = {
            selection,
            placement: {
                getAbsoluteObjectSelectionIds: () => null,
                isObjectGroup: (id: string) => id === "group",
                setObjectLayout,
            },
        };
        vi.spyOn(plugin, "close").mockReturnValue(undefined);
        vi.spyOn(plugin as any, "sync").mockReturnValue(undefined);
        (plugin as any).handleGroupAction({ name: "object-layout", value: "over" }, ["group"]);
        expect(setObjectLayout).toHaveBeenCalledTimes(1);
        expect(setObjectLayout).toHaveBeenCalledWith("group", "over");
        setObjectLayout.mockClear();
        (plugin as any).toolbarPointerActive = true;
        selection.value.anchor.type = "gap";
        selection.value.head.type = "gap";
        (plugin as any).handleGroupAction({ name: "object-layout", value: "over" }, ["group"]);
        expect(setObjectLayout).not.toHaveBeenCalled();
        await Promise.resolve();
    });

    it("uses the selected objects' layout capability intersection and rejects partial writes", () => {
        const plugin = new ObjectFormatToolbarPlugin();
        const supportsObjectLayout = vi.fn().mockName("supportsObjectLayout").mockImplementation((id: string, layout: string) => !(id === "text-box-1" && layout === "inline"));
        const setObjectLayout = vi.fn().mockName("setObjectLayout");
        (plugin as any).doc = {
            placement: { supportsObjectLayout, setObjectLayout },
        };
        (plugin as any).activeIds = ["shape-1", "text-box-1"];

        expect((plugin as any).resolveSupportedObjectLayouts((plugin as any).activeIds)).toEqual(["top-bottom", "under", "over"]);
        (plugin as any).handleLayout("wrap");

        expect(setObjectLayout).not.toHaveBeenCalled();
    });

    it("rejects absolute-only arrangement commands while the object is in flow", () => {
        const plugin = new ObjectFormatToolbarPlugin();
        const alignObjectsToPlane = vi.fn().mockName("alignObjectsToPlane");
        const moveForward = vi.fn().mockName("moveForward");
        const moveBackward = vi.fn().mockName("moveBackward");
        const getObjectLayout = vi.fn().mockName("getObjectLayout");
        (plugin as any).doc = {
            placement: {
                getObjectLayout,
                alignObjectsToPlane,
                moveForward,
                moveBackward,
            },
        };
        (plugin as any).activeIds = ["shape-1"];

        getObjectLayout.mockReturnValue("top-bottom");
        (plugin as any).handleLayout("page-left");
        (plugin as any).handleLayout("forward");
        expect(alignObjectsToPlane).not.toHaveBeenCalled();
        expect(moveForward).not.toHaveBeenCalled();

        getObjectLayout.mockReturnValue("over");
        (plugin as any).handleLayout("page-left");
        (plugin as any).handleLayout("backward");
        expect(alignObjectsToPlane).toHaveBeenCalledTimes(1);
        expect(alignObjectsToPlane).toHaveBeenCalledWith(["shape-1"], "left");
        expect(moveBackward).toHaveBeenCalledTimes(1);
        expect(moveBackward).toHaveBeenCalledWith("shape-1");
    });

    it("extends Shift selection across absolute objects without requiring format capability", () => {
        const plugin = new ObjectFormatToolbarPlugin();
        const root = document.createElement("div");
        const target = document.createElement("div");
        target.dataset["blockId"] = "image-1";
        root.append(target);
        document.body.append(root);
        const replay = vi.fn().mockName("replay");
        (plugin as any).doc = {
            isReadonly: false,
            root: { hostElement: root },
            model: {
                getParentId: (id: string) => id === "shape-1" || id === "image-1" ? "layout" : null,
                getChildrenIds: () => ["shape-1", "image-1"],
            },
            placement: { isPlacementLayout: (id: string) => id === "layout", startDrag: vi.fn().mockName("startDrag") },
            selection: {
                value: {
                    anchor: { blockId: "shape-1", type: "selected" },
                    head: { blockId: "shape-1", type: "selected" },
                },
                replay,
            },
        };
        const event = new PointerEvent("pointerdown", {
            button: 0,
            shiftKey: true,
            cancelable: true,
        });
        Object.defineProperty(event, "target", { value: target });

        expect((plugin as any).extendAbsoluteSelection(event)).toBe(true);
        expect(replay).toHaveBeenCalledTimes(1);
        expect(replay).toHaveBeenCalledWith({
            anchor: { blockId: "layout", type: "boundary", index: 0 },
            head: { blockId: "layout", type: "boundary", index: 2 },
            commonParent: "layout",
        });
        root.remove();
    });

    it("selects a group on first click and releases the second click to its member", () => {
        const plugin = new ObjectFormatToolbarPlugin();
        const root = document.createElement("div");
        const groupHost = document.createElement("div");
        groupHost.dataset["blockId"] = "group";
        groupHost.setAttribute("data-bc-object-group", "");
        const child = document.createElement("div");
        child.dataset["blockId"] = "shape";
        child.innerHTML = '<shape-resizer><button data-handle="east"></button></shape-resizer>';
        groupHost.append(child);
        const groupResizer = document.createElement("shape-resizer");
        groupResizer.innerHTML = '<button data-handle="east"></button>';
        groupHost.append(groupResizer);
        root.append(groupHost);
        document.body.append(root);
        const selectBlock = vi.fn().mockName("selectBlock");
        const selection: {
            value: any;
        } = { value: null };
        (plugin as any).doc = {
            isReadonly: false,
            root: { hostElement: root },
            model: {
                getParentId: (id: string) => id === "shape" ? "group" : id === "group" ? "layout" : null,
            },
            placement: { isObjectGroup: (id: string) => id === "group", getAbsoluteObjectSelectionIds: () => null },
            selection: {
                get value() {
                    return selection.value;
                },
                selectBlock,
            },
            readonlyManager: { isReadonly: () => false },
            getBlockById: () => ({ id: "group", hostElement: groupHost }),
        };

        const ownHandle = pointerEventOn(groupResizer.querySelector("button")!);
        expect((plugin as any).handleObjectGroupPointerDown(ownHandle)).toBe(false);
        expect(selectBlock).not.toHaveBeenCalled();
        expect(ownHandle.defaultPrevented).toBe(false);

        const first = pointerEventOn(child.querySelector("button")!);
        expect((plugin as any).handleObjectGroupPointerDown(first)).toBe(true);
        expect(selectBlock).toHaveBeenCalledTimes(1);
        expect(selectBlock).toHaveBeenCalledWith("group");
        expect(first.defaultPrevented).toBe(true);

        selection.value = {
            anchor: { blockId: "group", type: "selected" },
            head: { blockId: "group", type: "selected" },
        };
        const second = pointerEventOn(child);
        expect((plugin as any).handleObjectGroupPointerDown(second)).toBe(false);
        expect(selectBlock).toHaveBeenCalledTimes(1);
        expect(second.defaultPrevented).toBe(false);
        root.remove();
    });

    it("keeps the group frame visible while a nested member owns selection", () => {
        const plugin = new ObjectFormatToolbarPlugin();
        const groupHost = document.createElement("div");
        document.body.append(groupHost);
        const parents: Record<string, string> = {
            "shape-text": "shape",
            shape: "group",
            group: "layout",
            outside: "root",
        };
        (plugin as any).doc = {
            model: { getParentId: (id: string) => parents[id] ?? null },
            placement: { isObjectGroup: (id: string) => id === "group" },
            getBlockById: (id: string) => {
                if (id !== "group")
                    throw new Error("missing block");
                return { id, hostElement: groupHost };
            },
        };

        (plugin as any).syncSelectionWithinGroupFrames({
            anchor: { blockId: "shape-text", type: "text", offset: 0 },
            head: { blockId: "shape-text", type: "text", offset: 2 },
        });
        expect(groupHost.classList).toContain("bc-object-group--selection-within");

        (plugin as any).syncSelectionWithinGroupFrames({
            anchor: { blockId: "outside", type: "selected" },
            head: { blockId: "outside", type: "selected" },
        });
        expect(groupHost.classList).not.toContain("bc-object-group--selection-within");
        groupHost.remove();
    });

    it("executes a group command through an owned toolbar focus gap", async () => {
        const plugin = new ObjectFormatToolbarPlugin();
        const alignObjects = vi.fn().mockName("alignObjects");
        (plugin as any).doc = {
            placement: {
                getAbsoluteObjectSelectionIds: () => null,
                alignObjects,
            },
            selection: { value: null },
        };
        (plugin as any).toolbarPointerActive = true;
        vi.spyOn(plugin, "close").mockReturnValue(undefined);
        vi.spyOn(plugin as any, "sync").mockReturnValue(undefined);

        (plugin as any).handleGroupAction("left", ["shape-1", "image-1"]);

        expect(alignObjects).toHaveBeenCalledTimes(1);

        expect(alignObjects).toHaveBeenCalledWith(["shape-1", "image-1"], "left");
        await Promise.resolve();
    });
});

function pointerEventOn(target: HTMLElement): PointerEvent {
    const event = new PointerEvent("pointerdown", {
        button: 0,
        bubbles: true,
        cancelable: true,
    });
    Object.defineProperty(event, "target", { value: target });
    return event;
}
