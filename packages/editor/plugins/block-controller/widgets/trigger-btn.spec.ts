import type { Mock } from "vitest";
import { ChangeDetectorRef, ElementRef, Injector, runInInjectionContext } from "@angular/core";

function createTriggerBtn(cdr: ChangeDetectorRef, host: ElementRef<HTMLElement>): TriggerBtn {
    const injector = Injector.create({
        providers: [
            { provide: ChangeDetectorRef, useValue: cdr },
            { provide: ElementRef, useValue: host },
        ],
    });
    return runInInjectionContext(injector, () => new TriggerBtn());
}
import { BlockLockError, BlockNodeType, BlockReadonlyOperation, } from "../../../framework";
import { BlockSelection } from "../../../framework/modules/selection/blockSelection";
import { TriggerBtn } from "./trigger-btn";

describe("TriggerBtn multi-selection state", () => {
    const makeHarness = () => {
        const rootHost = document.createElement("div");
        const p1Host = document.createElement("p");
        const p2Host = document.createElement("p");
        const outsideHost = document.createElement("p");
        rootHost.append(p1Host, p2Host, outsideHost);
        document.body.appendChild(rootHost);

        const root = {
            id: "root",
            flavour: "root",
            nodeType: BlockNodeType.root,
            hostElement: rootHost,
            childrenIds: ["p1", "p2", "outside"],
            childrenLength: 3,
        };
        const makeBlock = (id: string, hostElement: HTMLElement, index: number) => ({
            id,
            flavour: "paragraph",
            nodeType: BlockNodeType.editable,
            hostElement,
            parentId: "root",
            parentBlock: root,
            props: { depth: 0 },
            textLength: 1,
            getIndexOfParent: () => index,
        });
        const p1 = makeBlock("p1", p1Host, 0);
        const p2 = makeBlock("p2", p2Host, 1);
        const outside = makeBlock("outside", outsideHost, 2);
        const blocks: Record<string, any> = { root, p1, p2, outside };
        const queryBlocksBetween = vi.fn().mockName("queryBlocksBetween").mockImplementation((from: {
            id: string;
        }, to: {
            id: string;
        }, contain = false) => {
            const fromIndex = root.childrenIds.indexOf(from.id);
            const toIndex = root.childrenIds.indexOf(to.id);
            return root.childrenIds.slice(Math.min(fromIndex, toIndex) + (contain ? 0 : 1), Math.max(fromIndex, toIndex) + (contain ? 1 : 0));
        });
        const selection = (from: number, to: number) => new BlockSelection({ blockId: "root", type: "boundary", index: from, block: root } as any, { blockId: "root", type: "boundary", index: to, block: root } as any, "root", id => blocks[id], (a, b) => blocks[a].hostElement.compareDocumentPosition(blocks[b].hostElement));
        const cdr = {
            markForCheck: vi.fn().mockName("ChangeDetectorRef.markForCheck"),
            detectChanges: vi.fn().mockName("ChangeDetectorRef.detectChanges")
        };
        const host = new ElementRef(document.createElement("div"));
        const component = createTriggerBtn(cdr as any, host);
        const doc = {
            selection: { value: null as BlockSelection | null },
            queryBlocksBetween,
        };
        component.doc = doc as any;

        return { component, doc, p1, p2, outside, rootHost, selection, queryBlocksBetween };
    };

    it("does not treat a boundary range covering one block as multi-selection", () => {
        const { component, doc, p1, rootHost, selection, queryBlocksBetween } = makeHarness();
        doc.selection.value = selection(0, 1);
        (component as any)._activeBlock = p1;

        expect((component as any).computeIsMultiSelection()).toBe(false);
        expect(queryBlocksBetween).not.toHaveBeenCalled();
        rootHost.remove();
    });

    it('pins the handle before selection publication and opens the refreshed menu immediately', () => {
        const { component, doc, p1, rootHost } = makeHarness();
        (doc as any).getBlockById = () => p1;
        (component as any)._activeBlock = p1;
        const menu = { openOverlay: vi.fn().mockName('openOverlay') };
        (component as any)._menuTriggerQuery = () => menu;
        const refresh = vi.spyOn(component, 'setValidBlockList').mockReturnValue(undefined);
        const select = vi.fn().mockName('select').mockImplementation(() => {
            expect(component.menuPinned).toBe(true);
            expect(menu.openOverlay).not.toHaveBeenCalled();
        });
        component.openPinnedMenu(select);
        expect(select).toHaveBeenCalledTimes(1);
        expect(refresh).toHaveBeenCalledTimes(1);
        expect(menu.openOverlay).toHaveBeenCalledTimes(1);
        expect(menu.openOverlay).toHaveBeenCalledWith(true);

        const openStates: boolean[] = [];
        component.menuOpenChange.subscribe(open => openStates.push(open));
        component.onMenuOpened();
        expect(component.menuOpen).toBe(true);
        expect(openStates).toEqual([true]);

        component.onMenuClosed();
        expect(component.menuPinned).toBe(false);
        expect(component.menuOpen).toBe(false);
        expect(openStates).toEqual([true, false]);
        rootHost.remove();
    });

    it("treats a boundary range covering multiple blocks as multi-selection", () => {
        const { component, doc, p1, rootHost, selection, queryBlocksBetween } = makeHarness();
        doc.selection.value = selection(0, 2);
        (component as any)._activeBlock = p1;

        expect((component as any).computeIsMultiSelection()).toBe(true);
        expect(queryBlocksBetween).not.toHaveBeenCalled();
        rootHost.remove();
    });

    it("keeps a block outside the selected range in single-block mode", () => {
        const { component, doc, outside, rootHost, selection } = makeHarness();
        doc.selection.value = selection(0, 2);
        (component as any)._activeBlock = outside;

        expect((component as any).computeIsMultiSelection()).toBe(false);
        rootHost.remove();
    });

    it("keeps only the appearance section beside multi-block actions", () => {
        const { component, doc, p1, rootHost, selection } = makeHarness();
        doc.selection.value = selection(0, 2);
        (doc as any).getBlockById = vi.fn().mockName("getBlockById").mockImplementation((id: string) => id === "p1" ? p1 : null);
        component.blockMenuResolver = () => [
            {
                key: "block-appearance",
                items: [{ type: "dropdown", name: "block-appearance", label: "颜色", items: [] }],
            },
            {
                key: "custom",
                items: [{ type: "simple", name: "custom", label: "Custom" }],
            },
        ];
        (component as any)._activeBlock = p1;
        (component as any)._isMultiSelection = true;

        const sections = (component as any).resolveBlockMenuSections();

        expect(sections.map((section: {
            key: string;
        }) => section.key))
            .toEqual(["block-appearance"]);
        expect(sections[0].items.map((item: {
            name: string;
        }) => item.name))
            .toEqual(["block-appearance"]);
        rootHost.remove();
    });

    it("does not resolve neighbouring ids for a collapsed boundary cursor", () => {
        const { component, doc, rootHost, selection, queryBlocksBetween } = makeHarness();
        doc.selection.value = selection(1, 1);

        expect((component as any).getSelectedBlockIds()).toEqual([]);
        expect(queryBlocksBetween).not.toHaveBeenCalled();
        rootHost.remove();
    });

    it("cuts the block that was active when the async copy started", async () => {
        const cdr = {
            markForCheck: vi.fn().mockName("ChangeDetectorRef.markForCheck"),
            detectChanges: vi.fn().mockName("ChangeDetectorRef.detectChanges")
        };
        const component = createTriggerBtn(cdr as any, new ElementRef(document.createElement("div")));
        const p1 = {
            id: "p1",
            toSnapshot: vi.fn().mockName("toSnapshot").mockReturnValue({ id: "p1" }),
        };
        const p2 = {
            id: "p2",
            toSnapshot: vi.fn().mockName("toSnapshot").mockReturnValue({ id: "p2" }),
        };
        let resolveCopy!: () => void;
        const copyPromise = new Promise<void>(resolve => {
            resolveCopy = resolve;
        });
        const chain = {
            deleteById: vi.fn().mockName("deleteById").mockImplementation(() => chain),
            animationFrame: vi.fn().mockName("animationFrame").mockImplementation(() => chain),
            recalculateSelection: vi.fn().mockName("recalculateSelection").mockImplementation(() => chain),
            tap: vi.fn().mockName("tap").mockImplementation(() => chain),
            run: vi.fn().mockName("run"),
        };
        component.doc = {
            getBlockById: vi.fn().mockName("getBlockById").mockImplementation((id: string) => ({ p1, p2 } as Record<string, any>)[id]),
            clipboard: {
                copyBlocksModel: vi.fn().mockName("copyBlocksModel").mockReturnValue(copyPromise),
            },
            chain: vi.fn().mockName("chain").mockReturnValue(chain),
            messageService: {
                success: vi.fn().mockName("success"),
            },
        } as any;
        (component as any)._activeBlock = p1;

        component.handleToolItemClick({ name: "cut" } as any);
        (component as any)._activeBlock = p2;
        resolveCopy();
        await copyPromise;
        await Promise.resolve();

        expect(chain.deleteById).toHaveBeenCalledTimes(1);

        expect(chain.deleteById).toHaveBeenCalledWith("p1");
        expect(chain.deleteById).not.toHaveBeenCalledWith("p2");
    });

    it("does not cut a block deleted before the async copy resolves", async () => {
        const cdr = {
            markForCheck: vi.fn().mockName("ChangeDetectorRef.markForCheck"),
            detectChanges: vi.fn().mockName("ChangeDetectorRef.detectChanges")
        };
        const component = createTriggerBtn(cdr as any, new ElementRef(document.createElement("div")));
        const p1 = {
            id: "p1",
            toSnapshot: vi.fn().mockName("toSnapshot").mockReturnValue({ id: "p1" }),
        };
        let resolveCopy!: () => void;
        const copyPromise = new Promise<void>(resolve => {
            resolveCopy = resolve;
        });
        const chain = {
            deleteById: vi.fn().mockName("deleteById").mockImplementation(() => chain),
            animationFrame: vi.fn().mockName("animationFrame").mockImplementation(() => chain),
            recalculateSelection: vi.fn().mockName("recalculateSelection").mockImplementation(() => chain),
            tap: vi.fn().mockName("tap").mockImplementation(() => chain),
            run: vi.fn().mockName("run"),
        };
        const getBlockById = vi.fn().mockName("getBlockById").mockReturnValue(p1);
        component.doc = {
            getBlockById,
            clipboard: {
                copyBlocksModel: vi.fn().mockName("copyBlocksModel").mockReturnValue(copyPromise),
            },
            chain: vi.fn().mockName("chain").mockReturnValue(chain),
            messageService: {
                success: vi.fn().mockName("success"),
            },
        } as any;
        (component as any)._activeBlock = p1;

        component.handleToolItemClick({ name: "cut" } as any);
        getBlockById.mockImplementation(() => {
            throw new Error("missing");
        });
        resolveCopy();
        await copyPromise;
        await Promise.resolve();

        expect(chain.deleteById).not.toHaveBeenCalled();
    });

    it("does not call custom tool handlers with a stale active block", () => {
        const cdr = {
            markForCheck: vi.fn().mockName("ChangeDetectorRef.markForCheck"),
            detectChanges: vi.fn().mockName("ChangeDetectorRef.detectChanges")
        };
        const component = createTriggerBtn(cdr as any, new ElementRef(document.createElement("div")));
        const p1 = { id: "p1" };
        const customToolHandler = vi.fn().mockName("customToolHandler");
        component.doc = {
            getBlockById: vi.fn().mockName("getBlockById").mockImplementation(() => {
                throw new Error("missing");
            }),
        } as any;
        component.customToolHandler = customToolHandler;
        (component as any)._activeBlock = p1;

        component.handleToolItemClick({ name: "custom" } as any);

        expect(customToolHandler).not.toHaveBeenCalled();
    });

    it("does not call block menu action handlers with a stale active block", () => {
        const cdr = {
            markForCheck: vi.fn().mockName("ChangeDetectorRef.markForCheck"),
            detectChanges: vi.fn().mockName("ChangeDetectorRef.detectChanges")
        };
        const component = createTriggerBtn(cdr as any, new ElementRef(document.createElement("div")));
        const p1 = { id: "p1" };
        const blockMenuActionHandler = vi.fn().mockName("blockMenuActionHandler");
        component.doc = {
            getBlockById: vi.fn().mockName("getBlockById").mockImplementation(() => {
                throw new Error("missing");
            }),
        } as any;
        component.blockMenuActionHandler = blockMenuActionHandler;
        (component as any)._activeBlock = p1;

        component.handleMenuAction({
            item: { type: "simple", name: "custom", label: "Custom" } as any,
            source: "simple",
            path: [],
        });

        expect(blockMenuActionHandler).not.toHaveBeenCalled();
    });

    it("copies a virtualized multi-block selection from the model graph", async () => {
        const cdr = {
            markForCheck: vi.fn().mockName("ChangeDetectorRef.markForCheck"),
            detectChanges: vi.fn().mockName("ChangeDetectorRef.detectChanges")
        };
        const component = createTriggerBtn(cdr as any, new ElementRef(document.createElement("div")));
        const activeBlock = { id: "p1", isReadonly: false };
        const snapshots = [
            { id: "p1", flavour: "paragraph" },
            { id: "p2", flavour: "paragraph" },
            { id: "p3", flavour: "paragraph" },
        ];
        const getBlockById = vi.fn().mockName("getBlockById").mockImplementation((id: string) => {
            if (id === activeBlock.id)
                return activeBlock;
            throw new Error(`view not mounted: ${id}`);
        });
        component.doc = {
            model: {
                exists: vi.fn().mockName("exists").mockReturnValue(true),
                toSnapshot: vi.fn().mockName("toSnapshot").mockImplementation((id: string) => snapshots.find(snapshot => snapshot.id === id) ?? null),
            },
            getBlockById,
            clipboard: {
                copyBlocksModel: vi.fn().mockName("copyBlocksModel").mockResolvedValue(undefined),
            },
            messageService: {
                success: vi.fn().mockName("success"),
            },
        } as any;
        (component as any)._activeBlock = activeBlock;
        (component as any)._isMultiSelection = true;
        vi.spyOn(component as any, "resolveMultiActionIds").mockReturnValue(["p1", "p2", "p3"]);

        component.handleToolItemClick({ name: "copy" } as any);
        await Promise.resolve();

        expect(component.doc.clipboard.copyBlocksModel).toHaveBeenCalledTimes(1);

        expect(component.doc.clipboard.copyBlocksModel).toHaveBeenCalledWith(snapshots as any);
        expect(component.doc.model.toSnapshot).toHaveBeenCalledTimes(3);
        expect(getBlockById).not.toHaveBeenCalledWith("p2");
        expect(getBlockById).not.toHaveBeenCalledWith("p3");
    });
});

describe("TriggerBtn block readonly menu", () => {
    const makeHarness = (state: {
        explicit?: boolean;
        ancestor?: boolean;
        descendant?: boolean;
        lockUserId?: string;
        lockKind?: "user" | "template";
        currentUserId?: string | null;
        canUnlock?: boolean;
    } = {}) => {
        const cdr = {
            markForCheck: vi.fn().mockName("ChangeDetectorRef.markForCheck"),
            detectChanges: vi.fn().mockName("ChangeDetectorRef.detectChanges")
        };
        const component = createTriggerBtn(cdr as any, new ElementRef(document.createElement("div")));
        const snapshot = {
            id: "p1",
            flavour: "paragraph",
            nodeType: BlockNodeType.editable,
            meta: {},
            props: { depth: 0 },
            children: [],
        } as any;
        const block = {
            id: "p1",
            flavour: "paragraph",
            nodeType: BlockNodeType.editable,
            props: { depth: 0 },
            parentId: "root",
            parentBlock: { id: "root", flavour: "root" },
            toSnapshot: vi.fn().mockName("toSnapshot").mockReturnValue(snapshot),
        };
        const currentUserId = state.currentUserId === undefined
            ? "user-1"
            : state.currentUserId;
        const resolution = () => state.explicit
            ? {
                readonly: true,
                source: { kind: "self", blockId: "p1" },
                lockUserId: state.lockUserId ?? "user-1",
                lockKind: state.lockKind ?? "user",
            }
            : state.ancestor
                ? {
                    readonly: true,
                    source: { kind: "ancestor", blockId: "parent" },
                    lockUserId: state.lockUserId ?? "ancestor-user",
                    lockKind: state.lockKind ?? "user",
                }
                : { readonly: false, source: null, lockUserId: null, lockKind: null };
        const readonlyManager = {
            currentUserId,
            resolve: vi.fn().mockName("resolve").mockImplementation(resolution),
            isReadonly: vi.fn().mockName("isReadonly").mockImplementation(() => resolution().readonly),
            isExplicitReadonly: vi.fn().mockName("isExplicitReadonly").mockImplementation(() => !!state.explicit),
            containsReadonly: vi.fn().mockName("containsReadonly").mockImplementation(() => !!state.descendant),
            canLock: vi.fn().mockName("canLock").mockImplementation(() => !!currentUserId && !state.explicit && !state.ancestor),
            canUnlock: vi.fn().mockName("canUnlock").mockImplementation(() => state.canUnlock ??
                (state.lockKind !== "template"
                    && !!state.explicit
                    && !!currentUserId
                    && resolution().lockUserId === currentUserId)),
        };
        component.doc = {
            config: currentUserId ? { currentUserId } : {},
            selection: { value: null },
            readonlyManager,
            getBlockById: vi.fn().mockName("getBlockById").mockReturnValue(block),
            setBlockReadonly: vi.fn().mockName("setBlockReadonly"),
            clipboard: {
                copyBlocksModel: vi.fn().mockName("copyBlocksModel").mockResolvedValue(undefined),
            },
            messageService: {
                success: vi.fn().mockName("success"),
                warn: vi.fn().mockName("warn"),
            },
        } as any;
        (component as any)._activeBlock = block;
        (component as any).isEmpty = false;
        (component as any).refreshMenuData();
        return { component, block, snapshot, state, readonlyManager };
    };

    const findPrimary = (component: TriggerBtn, name: string) => ((component as any).primaryToolMenuItems as any[]).find(item => item.name === name);

    it("notifies the owner when the trigger closes", () => {
        const { component } = makeHarness();
        const closed = vi.fn().mockName("closed");
        const closePanel = vi.fn().mockName("closePanel");
        (component as any)._menuTriggerQuery = () => ({ closePanel });
        (component as any).closed.subscribe(closed);

        component.close();

        expect(closePanel).toHaveBeenCalledTimes(1);
        expect(closed).toHaveBeenCalledTimes(1);
    });

    it("shows enabled unlock for a self lock and disabled lock for an inherited lock", () => {
        const self = makeHarness({ explicit: true });
        expect(findPrimary(self.component, "block-readonly")).toEqual(expect.objectContaining({
            checked: true,
            disabled: false,
        }));

        const inherited = makeHarness({ ancestor: true });
        expect(findPrimary(inherited.component, "block-readonly")).toEqual(expect.objectContaining({
            checked: true,
            disabled: true,
            desc: "由上级内容块锁定",
        }));
    });

    it("disables lock control without identity and for another user's lock", () => {
        const anonymous = makeHarness({ currentUserId: null });
        expect(findPrimary(anonymous.component, "block-readonly")).toEqual(expect.objectContaining({
            checked: false,
            disabled: true,
            desc: "未识别当前用户",
        }));

        const other = makeHarness({
            explicit: true,
            lockUserId: "user-2",
            currentUserId: "user-1",
        });
        expect(findPrimary(other.component, "block-readonly")).toEqual(expect.objectContaining({
            checked: true,
            disabled: true,
            desc: "由其他用户锁定",
        }));
    });

    it("identifies a template lock when owner identity matches but the host grants no unlock", () => {
        const template = makeHarness({
            explicit: true,
            lockKind: "template",
            lockUserId: "user-1",
            currentUserId: "user-1",
        });

        expect(findPrimary(template.component, "block-readonly")).toEqual(expect.objectContaining({
            checked: true,
            disabled: true,
            desc: "模板内容已锁定",
        }));
    });

    it("enables another user's lock when the host grants override permission", () => {
        const admin = makeHarness({
            explicit: true,
            lockUserId: "user-2",
            currentUserId: "admin-1",
            canUnlock: true,
        });

        expect(findPrimary(admin.component, "block-readonly")).toEqual(expect.objectContaining({
            checked: true,
            disabled: false,
        }));
    });

    it("lets a self+ancestor locked block remove its own marker", () => {
        const { component, block, state } = makeHarness({ explicit: true, ancestor: true });
        const item = findPrimary(component, "block-readonly");

        component.handleMenuAction({ item, source: "switch", checked: false, path: [] });

        expect(component.doc.setBlockReadonly).toHaveBeenCalledWith(block as any, false);
        state.explicit = false;
    });

    it("reports a lock permission failure and keeps the menu stable", () => {
        const { component } = makeHarness({
            explicit: true,
            lockUserId: "user-2",
            currentUserId: "user-1",
        });
        (component.doc.setBlockReadonly as Mock).mockImplementation(() => {
            throw new BlockLockError({
                operation: BlockReadonlyOperation.Unlock,
                reason: "unauthorized",
                blockId: "p1",
                lockUserId: "user-2",
            });
        });
        const item = findPrimary(component, "block-readonly");

        component.handleMenuAction({ item, source: "switch", checked: false, path: [] });

        expect(component.doc.messageService.warn).toHaveBeenCalledTimes(1);

        expect(component.doc.messageService.warn).toHaveBeenCalledWith("无权解除其他用户的锁");
    });

    it("keeps copy and lock controls, and applies readonlyBehavior to custom actions", () => {
        const { component } = makeHarness({ explicit: true });
        component.blockMenuResolver = () => [{
                key: "custom",
                items: [
                    { type: "simple", name: "inspect", label: "Inspect", readonlyBehavior: "allow" },
                    { type: "simple", name: "rename", label: "Rename" },
                    { type: "simple", name: "secret", label: "Secret", readonlyBehavior: "hide" },
                ],
            }];

        (component as any).refreshMenuData();

        expect(((component as any).primaryToolMenuItems as any[]).map(item => item.name))
            .toEqual(["copy", "block-readonly"]);
        const customItems = ((component as any).blockMenuSections[0].items as any[]);
        expect(customItems.map(item => item.name)).toEqual(["inspect", "rename"]);
        expect(customItems.find(item => item.name === "inspect").disabled).toBeFalsy();
        expect(customItems.find(item => item.name === "rename").disabled).toBe(true);
    });

    it("copies a protected block through the block menu", async () => {
        const { component, block, snapshot } = makeHarness({ explicit: true });
        const copyItem = findPrimary(component, "copy");

        component.handleMenuAction({ item: copyItem, source: "simple", path: [] });
        await Promise.resolve();

        expect(component.doc.clipboard.copyBlocksModel).toHaveBeenCalledTimes(1);

        expect(component.doc.clipboard.copyBlocksModel).toHaveBeenCalledWith([snapshot]);
        expect(block.toSnapshot).toHaveBeenCalledTimes(1);
        expect(component.doc.messageService.success).toHaveBeenCalledTimes(1);
        expect(component.doc.messageService.success).toHaveBeenCalledWith("已复制");
    });

    it("hides cut/delete for an unlocked ancestor containing a locked descendant", () => {
        const { component } = makeHarness({ descendant: true });

        expect(((component as any).primaryToolMenuItems as any[]).map(item => item.name))
            .toEqual(["copy", "block-readonly"]);
    });

    it("closes instead of resolving readonly state for a stale active block", () => {
        const { component, readonlyManager } = makeHarness();
        (component.doc as any).model = { exists: () => false };
        readonlyManager.resolve.mockImplementation(() => {
            throw new Error("Block not found: p1");
        });

        expect(() => (component as any).refreshMenuData()).not.toThrow();
        expect(component.activeBlock).toBeNull();
        expect((component as any).primaryToolMenuItems).toEqual([]);
    });
});
