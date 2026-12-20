import { BlockCraftDoc } from "./index";
import * as Y from "yjs";
import { nextTick } from "../../global";
import { BlockNodeType, NativeBlockModel, YBlock, native2YBlock } from "../block-std";
import { BehaviorSubject, Subject, Subscription } from "rxjs";

describe("BlockCraftDoc initialization state", () => {
    it("publishes configured readonly state before afterInit observers run", async () => {
        const rootDestroy$ = new Subject<void>();
        const readonlySwitch$ = new BehaviorSubject(true);
        let readonlySeenAfterInit: boolean | undefined;
        const root = {
            id: "root",
            hostElement: document.createElement("div"),
            onDestroy$: rootDestroy$,
        };
        const doc = Object.setPrototypeOf({
            _root: null,
            _scrollContainer: null,
            config: { readonly: false, theme: "light" },
            readonlySwitch$,
            afterInit$: new BehaviorSubject<any>(null),
            afterInitFnStack: new Set([
                () => { readonlySeenAfterInit = readonlySwitch$.value; },
            ]),
            _plugins: [],
            onDestroy$: new Subject<void>(),
            vm: { clear: vi.fn().mockName("clear") },
            event: { bindHotkey: vi.fn().mockName("bindHotkey") },
            crud: {
                undoManager: {
                    undo: vi.fn().mockName("undo"),
                    redo: vi.fn().mockName("redo"),
                },
            },
            virtualization: { init: vi.fn().mockName("init") },
            layoutMetrics: { init: vi.fn().mockName("init") },
            toggleTheme: vi.fn().mockName("toggleTheme"),
        }, BlockCraftDoc.prototype);

        (BlockCraftDoc.prototype as any)._initEditor.call(doc, root);

        expect(readonlySeenAfterInit).toBe(false);
        expect(readonlySwitch$.value).toBe(false);
        await nextTick();
        await Promise.resolve();
    });
});

describe("BlockCraftDoc initialization performance timing", () => {
    it("reports Doc init only after the editor has crossed two animation frames", async () => {
        const frameCallbacks: FrameRequestCallback[] = [];
        vi.spyOn(window, "requestAnimationFrame").mockImplementation(callback => {
            frameCallbacks.push(callback);
            return frameCallbacks.length;
        });
        vi.spyOn(performance, "now").mockReturnValue(125);
        const log = vi.spyOn(console, "log").mockReturnValue(undefined);
        const root = {
            hostElement: document.createElement("div"),
        };
        const doc = Object.setPrototypeOf({
            _root: root,
        }, BlockCraftDoc.prototype);

        const completion = (BlockCraftDoc.prototype as any)
            ._reportDocInitAfterFirstVisibleFrame.call(doc, root, "initBySnapshot", 25);

        expect(frameCallbacks.length).toBe(1);
        expect(log).not.toHaveBeenCalled();

        frameCallbacks.shift()!(16);
        expect(frameCallbacks.length).toBe(1);
        expect(log).not.toHaveBeenCalled();

        frameCallbacks.shift()!(32);
        await completion;

        expect(log).toHaveBeenCalledTimes(1);

        expect(log).toHaveBeenCalledWith("%c[Async] initBySnapshot: Doc init took 100ms", "");
    });
});

describe("BlockCraftDoc block navigation facade", () => {
    it("delegates stable block navigation to the document-owned manager", async () => {
        const navigateToBlock = vi.fn().mockName("navigateToBlock").mockResolvedValue(true);
        const doc = Object.setPrototypeOf({
            blockNavigation: { navigateToBlock },
        }, BlockCraftDoc.prototype);

        expect(await doc.navigateToBlock("target")).toBe(true);
        expect(navigateToBlock).toHaveBeenCalledTimes(1);
        expect(navigateToBlock).toHaveBeenCalledWith("target");
    });
});

describe("BlockCraftDoc readonly violation feedback", () => {
    it("warns for user actions, ignores API calls and throttles repeated feedback", () => {
        vi.useFakeTimers();
        vi.setSystemTime(new Date(10000));
        const subscriptions = new Subscription();
        try {
            const violation$ = new Subject<{
                trigger: string;
            }>();
            const warn = vi.fn().mockName("warn");
            const doc = {
                readonlyManager: { violation$ },
                messageService: { warn },
                _subscriptions: subscriptions,
            };

            (BlockCraftDoc.prototype as any)._bindReadonlyViolationFeedback.call(doc);

            violation$.next({ trigger: "input" });
            violation$.next({ trigger: "clipboard" });
            violation$.next({ trigger: "drag" });
            expect(warn).toHaveBeenCalledTimes(1);
            expect(warn).toHaveBeenCalledWith("内容已锁定，无法修改");

            vi.advanceTimersByTime(1000);
            violation$.next({ trigger: "undo" });
            expect(warn).toHaveBeenCalledTimes(2);

            vi.advanceTimersByTime(1000);
            violation$.next({ trigger: "api" });
            expect(warn).toHaveBeenCalledTimes(2);

            subscriptions.unsubscribe();
            violation$.next({ trigger: "menu" });
            expect(warn).toHaveBeenCalledTimes(2);
        }
        finally {
            subscriptions.unsubscribe();
            vi.useRealTimers();
        }
    });
});

describe("BlockCraftDoc block lock facade", () => {
    it("forwards the requested lock kind to the document-owned manager", () => {
        const set = vi.fn().mockName("set");
        const doc = Object.setPrototypeOf({
            readonlyManager: { set },
        }, BlockCraftDoc.prototype);

        doc.setBlockReadonly("p1", true, { kind: "template" });

        expect(set).toHaveBeenCalledTimes(1);

        expect(set).toHaveBeenCalledWith("p1", true, { kind: "template" });
    });

    it("delegates unlock permission queries to the document-owned manager", () => {
        const canUnlock = vi.fn().mockName("canUnlock").mockReturnValue(true);
        const doc = Object.setPrototypeOf({
            readonlyManager: { canUnlock },
        }, BlockCraftDoc.prototype);

        expect(doc.canUnlockBlock("p1")).toBe(true);
        expect(canUnlock).toHaveBeenCalledTimes(1);
        expect(canUnlock).toHaveBeenCalledWith("p1");
    });
});

describe("BlockCraftDoc position contract", () => {
    function component(id: string, hostElement: HTMLElement) {
        return { id, hostElement } as any;
    }

    it("matches compareDocumentPosition for same, sibling and nested blocks", () => {
        const root = document.createElement("div");
        const first = document.createElement("div");
        const nested = document.createElement("div");
        const second = document.createElement("div");
        first.append(nested);
        root.append(first, second);

        const elements: Record<string, HTMLElement> = { first, nested, second };
        const doc = Object.setPrototypeOf({
            model: {
                comparePosition: (aId: string, bId: string) => elements[aId].compareDocumentPosition(elements[bId]),
            },
        }, BlockCraftDoc.prototype);

        const compare = (aId: string, bId: string) => BlockCraftDoc.prototype.compareBlockPosition.call(doc, component(aId, elements[aId]), component(bId, elements[bId]));

        expect(compare("first", "first")).toBe(first.compareDocumentPosition(first));
        expect(compare("first", "second")).toBe(first.compareDocumentPosition(second));
        expect(compare("second", "first")).toBe(second.compareDocumentPosition(first));
        expect(compare("first", "nested")).toBe(first.compareDocumentPosition(nested));
        expect(compare("nested", "first")).toBe(nested.compareDocumentPosition(first));
    });
});

describe("BlockCraftDoc model graph lifecycle", () => {
    function asDoc<T extends object>(doc: T): T {
        return Object.setPrototypeOf(doc, BlockCraftDoc.prototype);
    }

    const rootSnapshot = {
        id: "root",
        flavour: "root",
        nodeType: BlockNodeType.root,
        props: {},
        meta: {},
        children: [],
    } as any;

    it("materializes snapshot data before building the model and mounting the complete root view", () => {
        const calls: string[] = [];
        const yDoc = new Y.Doc();
        const yBlockMap = yDoc.getMap<YBlock>("blocks");
        const nativeElement = document.createElement("div");
        const rootRef = { instance: { id: "root" }, location: { nativeElement } };
        const doc = asDoc({
            _root: null,
            config: {},
            virtualization: { enabled: false },
            yBlockMap,
            vm: {
                createRootOnlyByYBlock: (yRoot: YBlock, options: {
                    sparse: boolean;
                }) => {
                    calls.push(`create-root:${yRoot.get("id")}:${options.sparse}`);
                    return rootRef;
                },
                mountAllRootChildren: vi.fn().mockName("mountAllRootChildren"),
            },
            model: {
                build: (rootId: string) => calls.push(`build-model:${rootId}:${yBlockMap.size}`),
            },
            crud: { pruneChildRefs: vi.fn().mockName("pruneChildRefs") },
            _initEditor: vi.fn().mockName("_initEditor"),
        });
        const runtimeDoc = doc as unknown as BlockCraftDoc;
        doc.vm.mountAllRootChildren.mockImplementation(() => {
            expect(runtimeDoc.rootId).toBe("root");
            calls.push("mount-all");
        });
        doc._initEditor.mockImplementation(() => {
            calls.push("init-editor");
        });
        const container = document.createElement("div");
        const snapshot = {
            ...rootSnapshot,
            children: [{
                    id: "paragraph-1",
                    flavour: "paragraph",
                    nodeType: BlockNodeType.editable,
                    props: {},
                    meta: {},
                    children: [{ insert: "hello" }],
                }],
        } as any;

        BlockCraftDoc.prototype.initBySnapshot.call(doc, snapshot, container);

        expect(calls).toEqual([
            "create-root:root:false",
            "build-model:root:2",
            "mount-all",
            "init-editor",
        ]);
        expect(yBlockMap.get("root")?.get("children").toArray()).toEqual(["paragraph-1"]);
        expect((yBlockMap.get("paragraph-1")?.get("children") as unknown as Y.Text).toDelta())
            .toEqual([{ insert: "hello" }]);
        expect(container.firstElementChild).toBe(nativeElement);
    });

    it("materializes the full snapshot model but creates only root view when virtualization is enabled", () => {
        const yDoc = new Y.Doc();
        const yBlockMap = yDoc.getMap<YBlock>("blocks");
        const snapshot = {
            ...rootSnapshot,
            children: [{
                    id: "paragraph-1",
                    flavour: "paragraph",
                    nodeType: BlockNodeType.editable,
                    props: {},
                    meta: {},
                    children: [{ insert: "hello" }],
                }],
        } as any;
        const nativeElement = document.createElement("div");
        const rootRef = { instance: { id: "root" }, location: { nativeElement } };
        const calls: string[] = [];
        const doc = asDoc({
            _root: null,
            config: {},
            virtualization: { enabled: true },
            yBlockMap,
            vm: {
                createRootOnlyByYBlock: vi.fn().mockName("createRootOnlyByYBlock").mockImplementation((yRoot: YBlock) => {
                    calls.push(`create-root:${yRoot.get("id")}`);
                    return rootRef;
                }),
                mountAllRootChildren: vi.fn().mockName("mountAllRootChildren"),
            },
            model: {
                build: vi.fn().mockName("build").mockImplementation((rootId: string) => {
                    calls.push(`build-model:${rootId}:${yBlockMap.size}`);
                }),
            },
            _initEditor: vi.fn().mockName("_initEditor"),
        });
        const container = document.createElement("div");

        BlockCraftDoc.prototype.initBySnapshot.call(doc, snapshot, container);

        expect(doc.vm.createRootOnlyByYBlock).toHaveBeenCalledTimes(1);

        expect(doc.vm.createRootOnlyByYBlock).toHaveBeenCalledWith(yBlockMap.get("root"), { sparse: true });
        expect(doc.vm.mountAllRootChildren).not.toHaveBeenCalled();
        expect(yBlockMap.size).toBe(2);
        expect(yBlockMap.get("root")?.get("children").toArray()).toEqual(["paragraph-1"]);
        expect((yBlockMap.get("paragraph-1")?.get("children") as unknown as Y.Text).toDelta()).toEqual([{ insert: "hello" }]);
        expect(calls).toEqual(["create-root:root", "build-model:root:2"]);
        expect(container.firstElementChild).toBe(nativeElement);
    });

    it("prunes dangling YBlock references before editor observers are initialized", () => {
        const yDoc = new Y.Doc();
        const yBlockMap = yDoc.getMap<YBlock>("blocks");
        const yRoot = native2YBlock({
            id: "root",
            flavour: "root",
            nodeType: BlockNodeType.root,
            props: {},
            meta: {},
            children: [],
        } as NativeBlockModel);
        yBlockMap.set("root", yRoot);
        const calls: string[] = [];
        const nativeElement = document.createElement("div");
        const rootRef = { instance: { id: "root" }, location: { nativeElement } };
        const doc = asDoc({
            _root: null,
            config: {},
            virtualization: { enabled: false },
            vm: {
                createRootOnlyByYBlock: () => rootRef,
                mountAllRootChildren: (onMissing: (parentId: string, childId: string) => void) => {
                    calls.push("mount-all");
                    onMissing("root", "missing");
                },
            },
            crud: {
                pruneChildRefs: () => calls.push("prune"),
            },
            model: {
                build: (rootId: string) => calls.push(`build-model:${rootId}`),
            },
            _initEditor: () => calls.push("init-editor"),
        });
        const container = document.createElement("div");

        BlockCraftDoc.prototype.initByYBlock.call(doc, yRoot, container);

        expect(calls).toEqual(["build-model:root", "mount-all", "prune", "init-editor"]);
        expect(container.firstElementChild).toBe(nativeElement);
    });

    it("uses root-only component creation when virtualization is enabled", () => {
        const yDoc = new Y.Doc();
        const yRoot = native2YBlock({
            id: "root",
            flavour: "root",
            nodeType: BlockNodeType.root,
            props: {},
            meta: {},
            children: [],
        } as NativeBlockModel);
        yDoc.getMap<YBlock>("blocks").set("root", yRoot);
        const nativeElement = document.createElement("div");
        const rootRef = { instance: { id: "root" }, location: { nativeElement } };
        const doc = asDoc({
            _root: null,
            config: {},
            virtualization: { enabled: true },
            vm: {
                createRootOnlyByYBlock: vi.fn().mockName("createRootOnlyByYBlock").mockReturnValue(rootRef),
                mountAllRootChildren: vi.fn().mockName("mountAllRootChildren"),
            },
            crud: { pruneChildRefs: vi.fn().mockName("pruneChildRefs") },
            model: { build: vi.fn().mockName("build") },
            _initEditor: vi.fn().mockName("_initEditor"),
        });
        const container = document.createElement("div");

        BlockCraftDoc.prototype.initByYBlock.call(doc, yRoot, container);

        expect(doc.vm.createRootOnlyByYBlock).toHaveBeenCalledTimes(1);

        expect(doc.vm.createRootOnlyByYBlock).toHaveBeenCalledWith(yRoot, { sparse: true });
        expect(doc.vm.mountAllRootChildren).not.toHaveBeenCalled();
        expect(doc.model.build).toHaveBeenCalledTimes(1);
        expect(doc.model.build).toHaveBeenCalledWith("root");
        expect(container.firstElementChild).toBe(nativeElement);
    });
});

describe("BlockCraftDoc model-backed reads", () => {
    function asDoc<T extends object>(doc: T): T {
        return Object.setPrototypeOf(doc, BlockCraftDoc.prototype);
    }

    it("gets an unmounted block path without resolving a component", () => {
        const doc = asDoc({
            model: {
                exists: vi.fn().mockName("exists").mockReturnValue(true),
                getPath: vi.fn().mockName("getPath").mockReturnValue(["root", "offscreen"]),
            },
            getBlockById: vi.fn().mockName("getBlockById").mockImplementation(() => {
                throw new Error("component lookup is forbidden");
            }),
            queryAncestor: BlockCraftDoc.prototype.queryAncestor,
        });

        const path = BlockCraftDoc.prototype.getBlockPath.call(doc, "offscreen");

        expect(path).toEqual(["root", "offscreen"]);
        expect(doc.model.getPath).toHaveBeenCalledTimes(1);
        expect(doc.model.getPath).toHaveBeenCalledWith("offscreen");
        expect(doc.getBlockById).not.toHaveBeenCalled();
    });

    it("reads sibling ids from the model for an unmounted block", () => {
        const doc = asDoc({
            model: {
                exists: vi.fn().mockName("exists").mockReturnValue(true),
                getParentId: vi.fn().mockName("getParentId").mockReturnValue("root"),
                getChildrenIds: vi.fn().mockName("getChildrenIds").mockReturnValue(["a", "offscreen", "b"]),
            },
            getBlockById: vi.fn().mockName("getBlockById").mockImplementation(() => {
                throw new Error("component lookup is forbidden");
            }),
        });

        const siblings = BlockCraftDoc.prototype.getBlockSiblingIds.call(doc, "offscreen");

        expect(siblings).toEqual(["a", "offscreen", "b"]);
        expect(doc.getBlockById).not.toHaveBeenCalled();
    });

    it("resolves sibling components only at the mounted API boundary", () => {
        const previous = { id: "previous" };
        const next = { id: "next" };
        const doc = asDoc({
            model: {
                exists: vi.fn().mockName("exists").mockReturnValue(true),
                getPreviousSiblingId: vi.fn().mockName("getPreviousSiblingId").mockReturnValue("previous"),
                getNextSiblingId: vi.fn().mockName("getNextSiblingId").mockReturnValue("next"),
            },
            getBlockById: vi.fn().mockName("getBlockById").mockImplementation((id: string) => {
                if (id === "previous")
                    return previous;
                if (id === "next")
                    return next;
                throw new Error(`unexpected component lookup: ${id}`);
            }),
        });

        expect(BlockCraftDoc.prototype.prevSibling.call(doc, "offscreen")).toBe(previous as any);
        expect(BlockCraftDoc.prototype.nextSibling.call(doc, "offscreen")).toBe(next as any);
        expect(doc.getBlockById).toHaveBeenCalledTimes(2);
    });

    it("mounts an adjacent virtual view before resolving its component", () => {
        const next = { id: "next" };
        let mounted = false;
        const doc = asDoc({
            model: {
                exists: vi.fn().mockName("exists").mockReturnValue(true),
                getNextSiblingId: vi.fn().mockName("getNextSiblingId").mockReturnValue("next"),
            },
            virtualization: {
                ensureViewMounted: vi.fn().mockName("ensureViewMounted").mockImplementation(() => {
                    mounted = true;
                }),
            },
            getBlockById: vi.fn().mockName("getBlockById").mockImplementation(() => {
                if (!mounted)
                    throw new Error("view is not mounted");
                return next;
            }),
        });

        expect(BlockCraftDoc.prototype.nextSibling.call(doc, "offscreen")).toBe(next as any);
        expect(doc.virtualization.ensureViewMounted).toHaveBeenCalledTimes(1);
        expect(doc.virtualization.ensureViewMounted).toHaveBeenCalledWith(["next"]);
        expect(doc.getBlockById).toHaveBeenCalledTimes(1);
        expect(doc.getBlockById).toHaveBeenCalledWith("next");
    });

    it("skips the root placement layout during ordinary sibling navigation", () => {
        const previous = { id: "previous" };
        const next = { id: "next" };
        const nextById: Record<string, string | null> = {
            previous: "placement",
            placement: "next",
            next: null,
        };
        const previousById: Record<string, string | null> = {
            previous: null,
            placement: "previous",
            next: "placement",
        };
        const doc = asDoc({
            model: {
                exists: vi.fn().mockName("exists").mockReturnValue(true),
                getNextSiblingId: (id: string) => nextById[id] ?? null,
                getPreviousSiblingId: (id: string) => previousById[id] ?? null,
            },
            placement: {
                isPlacementLayout: (id: string) => id === "placement",
            },
            getBlockById: vi.fn().mockName("getBlockById").mockImplementation((id: string) => {
                if (id === "previous")
                    return previous;
                if (id === "next")
                    return next;
                throw new Error(`infrastructure block must not be mounted: ${id}`);
            }),
        });

        expect(BlockCraftDoc.prototype.nextSibling.call(doc, "previous")).toBe(next as any);
        expect(BlockCraftDoc.prototype.prevSibling.call(doc, "next")).toBe(previous as any);
        expect(doc.getBlockById).not.toHaveBeenCalledWith("placement");
    });

    it("delegates position and interval calculations to the model", () => {
        const doc = asDoc({
            model: {
                exists: vi.fn().mockName("exists").mockReturnValue(true),
                comparePosition: vi.fn().mockName("comparePosition").mockReturnValue(4),
                queryBetween: vi.fn().mockName("queryBetween").mockReturnValue(["middle"]),
            },
            getBlockById: vi.fn().mockName("getBlockById").mockImplementation(() => {
                throw new Error("component lookup is forbidden");
            }),
        });

        expect(BlockCraftDoc.prototype.compareBlockPosition.call(doc, "from", "to")).toBe(4);
        expect(BlockCraftDoc.prototype.queryBlocksBetween.call(doc, "from", "to", true)).toEqual(["middle"]);
        expect(doc.model.comparePosition).toHaveBeenCalledTimes(1);
        expect(doc.model.comparePosition).toHaveBeenCalledWith("from", "to");
        expect(doc.model.queryBetween).toHaveBeenCalledTimes(1);
        expect(doc.model.queryBetween).toHaveBeenCalledWith("from", "to", true);
        expect(doc.getBlockById).not.toHaveBeenCalled();
    });

    it("exports the model snapshot and preserves the undefined fallback", () => {
        const snapshot = { id: "root" };
        const doc = asDoc({
            rootId: "root",
            model: {
                toSnapshot: vi.fn().mockName("toSnapshot").mockReturnValueOnce(snapshot).mockReturnValueOnce(null),
            },
            vm: {
                get: vi.fn().mockName("get").mockImplementation(() => {
                    throw new Error("component lookup is forbidden");
                }),
            },
        });

        expect(BlockCraftDoc.prototype.exportSnapshot.call(doc)).toBe(snapshot as any);
        expect(BlockCraftDoc.prototype.exportSnapshot.call(doc)).toBeUndefined();
        expect(doc.model.toSnapshot).toHaveBeenCalledTimes(2);
        expect(doc.vm.get).not.toHaveBeenCalled();
    });
});

describe("BlockCraftDoc path queries", () => {
    function block(id: string, parentId: string | null, childrenIds: string[] = []) {
        return {
            id,
            parentId,
            childrenIds,
        } as any;
    }

    function createDoc(blocks: Record<string, any>) {
        return {
            getBlockById: (id: string) => blocks[id],
            getBlockPath: (target: any) => {
                const result: string[] = [];
                let current = typeof target === "string" ? blocks[target] : target;
                while (current) {
                    result.unshift(current.id);
                    current = current.parentId ? blocks[current.parentId] : null;
                }
                return result;
            },
        };
    }

    function expectSegment(through: ReturnType<BlockCraftDoc["queryBlocksThroughPathDeeply"]>, parent: string, index: number, group: string[]) {
        expect(through).toContainEqual(expect.objectContaining({
            parent,
            index,
            length: group.length,
            group,
        }));
    }

    function expectSegmentsHaveConsistentLength(through: ReturnType<BlockCraftDoc["queryBlocksThroughPathDeeply"]>) {
        through.forEach(segment => {
            expect(segment.length).toBe(segment.group.length);
            expect(segment.length).toBeGreaterThanOrEqual(0);
        });
    }

    it("includes nested siblings on both endpoints and the middle ancestor group", () => {
        const root = block("root", null, ["columns-1"]);
        const columns = block("columns-1", "root", ["column-1", "column-2", "column-3"]);
        const column1 = block("column-1", "columns-1", ["start-p", "after-start-a", "after-start-b"]);
        const column2 = block("column-2", "columns-1", ["middle-p"]);
        const column3 = block("column-3", "columns-1", ["before-end-a", "before-end-b", "end-p"]);
        const startParagraph = block("start-p", "column-1");
        const afterStartA = block("after-start-a", "column-1");
        const afterStartB = block("after-start-b", "column-1");
        const middleParagraph = block("middle-p", "column-2");
        const beforeEndA = block("before-end-a", "column-3");
        const beforeEndB = block("before-end-b", "column-3");
        const endParagraph = block("end-p", "column-3");
        const blocks: Record<string, any> = {
            root,
            "columns-1": columns,
            "column-1": column1,
            "column-2": column2,
            "column-3": column3,
            "start-p": startParagraph,
            "after-start-a": afterStartA,
            "after-start-b": afterStartB,
            "middle-p": middleParagraph,
            "before-end-a": beforeEndA,
            "before-end-b": beforeEndB,
            "end-p": endParagraph,
        };
        const doc = createDoc(blocks);

        const through = BlockCraftDoc.prototype.queryBlocksThroughPathDeeply.call(doc, startParagraph, endParagraph);

        expectSegmentsHaveConsistentLength(through);
        expectSegment(through, "column-1", 1, ["after-start-a", "after-start-b"]);
        expectSegment(through, "column-3", 0, ["before-end-a", "before-end-b"]);
        expectSegment(through, "columns-1", 1, ["column-2"]);
    });

    it("keeps adjacent endpoint paths as empty non-negative segments", () => {
        const root = block("root", null, ["columns-1"]);
        const columns = block("columns-1", "root", ["column-1", "column-2"]);
        const column1 = block("column-1", "columns-1", ["start-p"]);
        const column2 = block("column-2", "columns-1", ["end-p"]);
        const startParagraph = block("start-p", "column-1");
        const endParagraph = block("end-p", "column-2");
        const blocks: Record<string, any> = {
            root,
            "columns-1": columns,
            "column-1": column1,
            "column-2": column2,
            "start-p": startParagraph,
            "end-p": endParagraph,
        };
        const doc = createDoc(blocks);

        const through = BlockCraftDoc.prototype.queryBlocksThroughPathDeeply.call(doc, startParagraph, endParagraph);

        expectSegmentsHaveConsistentLength(through);
        expectSegment(through, "columns-1", 1, []);
    });
});
