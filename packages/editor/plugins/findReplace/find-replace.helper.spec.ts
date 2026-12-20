import type { Mock } from "vitest";
import { BlockNodeType, DeltaInsert } from "../../framework";
import { FindReplaceHelper } from "./find-replace.helper";
import { BehaviorSubject, Subject } from "rxjs";

describe("FindReplaceHelper virtualized model reads", () => {
    const flushNextTick = async () => {
        await new Promise(resolve => setTimeout(resolve, 0));
        await Promise.resolve();
    };

    const flushMicrotasks = async (turns = 4) => {
        for (let i = 0; i < turns; i++)
            await Promise.resolve();
    };

    const stubAnimationFrame = () => {
        let nextId = 1;
        const callbacks = new Map<number, FrameRequestCallback>();
        vi.spyOn(window, "requestAnimationFrame").mockImplementation((cb: FrameRequestCallback) => {
            const id = nextId++;
            callbacks.set(id, cb);
            return id;
        });
        vi.spyOn(window, "cancelAnimationFrame").mockImplementation((id: number) => {
            callbacks.delete(id);
        });
        return {
            flush: (timestamp = 16) => {
                const pending = [...callbacks.entries()];
                callbacks.clear();
                for (const [, cb] of pending)
                    cb(timestamp);
            },
        };
    };

    const makeModelHarness = () => {
        const textById = new Map<string, DeltaInsert[]>([
            ["p1", [{ insert: "first needle" }]],
            ["p2", [{ insert: "second needle" }]],
        ]);
        const rootOrder = ["p1", "p2"];
        const mounted = new Map<string, any>();
        const ensureViewMounted = vi.fn().mockName("ensureViewMounted").mockImplementation((ids: string[]) => {
            ids.forEach(id => {
                if (mounted.has(id))
                    return;
                const hostElement = document.createElement("p");
                hostElement.dataset["blockId"] = id;
                vi.spyOn(hostElement, "scrollIntoView").mockReturnValue(undefined);
                document.body.appendChild(hostElement);
                mounted.set(id, {
                    id,
                    nodeType: BlockNodeType.editable,
                    hostElement,
                });
            });
        });
        const scrollToBlock = vi.fn().mockName("scrollToBlock").mockResolvedValue(true);
        const textChange$ = new Subject<any>();
        const structureChange$ = new Subject<any>();
        const viewChange$ = new Subject<any>();
        const readonlyStateChange$ = new Subject<void>();
        const scaleChange$ = new BehaviorSubject({ scale: 1, source: 'api' });
        const fakeRanges: Array<{
            fragment: HTMLElement;
        }> = [];
        const createFakeRange = vi.fn().mockName("createFakeRange").mockImplementation((selection: any) => {
            const overlay = document.createElement("span");
            const fragment = document.createElement("span");
            vi.spyOn(fragment, "scrollIntoView").mockReturnValue(undefined);
            overlay.appendChild(fragment);
            mounted.get(selection.from.blockId)?.hostElement.appendChild(overlay);
            fakeRanges.push({ fragment });
            return {
                fakeSpans: [overlay],
                setColor: vi.fn().mockName("setColor"),
                destroy: vi.fn().mockName("destroy"),
            };
        });
        const applyTextDelta = vi.fn().mockName("applyTextDelta");
        const doc = {
            rootId: "root",
            model: {
                textChange$,
                structureChange$,
                exists: (id: string) => id === "root" || textById.has(id),
                getChildrenIds: (id: string) => id === "root" ? [...rootOrder] : [],
                getNodeType: (id: string) => id === "root" ? BlockNodeType.root : BlockNodeType.editable,
                getTextDeltas: (id: string) => textById.get(id),
            },
            vm: {
                get: (id: string) => {
                    const instance = mounted.get(id);
                    return instance ? { instance } : undefined;
                },
                isMounted: (id: string) => mounted.has(id),
                getMountedRootChildIds: () => [...mounted.keys()],
            },
            virtualization: {
                enabled: true,
                ensureViewMounted,
                scrollToBlock,
                viewChange$,
            },
            getBlockById: (id: string) => {
                const block = mounted.get(id);
                if (!block)
                    throw new Error(`unmounted block ${id}`);
                return block;
            },
            selection: { createFakeRange },
            readonlyManager: { isReadonly: (_id: string) => false, stateChange$: readonlyStateChange$ },
            crud: {
                transact: (fn: () => void) => fn(),
                applyTextDelta,
                replaceText: vi.fn().mockName("replaceText"),
            },
            scrollContainer: null,
            viewScale: { change$: scaleChange$ },
        };
        const helper = new FindReplaceHelper(doc as any);

        return {
            helper,
            doc,
            textById,
            rootOrder,
            mounted,
            ensureViewMounted,
            scrollToBlock,
            textChange$,
            structureChange$,
            viewChange$,
            readonlyStateChange$,
            scaleChange$,
            createFakeRange,
            fakeRanges,
            applyTextDelta,
            cleanup: () => mounted.forEach(block => block.hostElement.remove()),
        };
    };

    it("coalesces scale changes and refreshes only rendered matches without navigation", async () => {
        const raf = stubAnimationFrame();
        const h = makeModelHarness();
        try {
            h.helper.listen();
            h.helper.findAll("needle");
            await flushMicrotasks();
            const current = h.helper.matchedList[0];
            const oldRange = current.fakeRange!;
            const previousMatches = [...h.helper.matchedList];
            h.createFakeRange.mockClear();
            h.ensureViewMounted.mockClear();
            h.scrollToBlock.mockClear();

            h.scaleChange$.next({ scale: 0.75, source: 'api' });
            h.scaleChange$.next({ scale: 1.5, source: 'api' });
            expect(h.createFakeRange).not.toHaveBeenCalled();
            raf.flush();

            expect(oldRange.destroy).toHaveBeenCalledTimes(1);
            expect(h.createFakeRange).toHaveBeenCalledTimes(1);
            expect(current.fakeRange!.setColor).toHaveBeenCalledWith({ bgColor: 'rgba(245, 74, 69, .4)' });
            expect(h.helper.matchedList).toEqual(previousMatches);
            expect(h.helper.matchedList[1].fakeRange).toBeNull();
            expect(h.ensureViewMounted).not.toHaveBeenCalled();
            expect(h.scrollToBlock).not.toHaveBeenCalled();

            h.scaleChange$.next({ scale: 2, source: 'api' });
            h.helper.destroy();
            raf.flush();
            expect(h.createFakeRange).toHaveBeenCalledTimes(1);
        }
        finally {
            h.helper.destroy();
            h.cleanup();
            raf.flush();
        }
    });

    it("does not scan ten thousand unrendered matches when the scale changes", async () => {
        const raf = stubAnimationFrame();
        const h = makeModelHarness();
        try {
            h.textById.set("p2", [{ insert: "needle ".repeat(10000) }]);
            h.helper.listen();
            h.helper.findAll("needle");
            await flushMicrotasks();
            expect(h.helper.matchedList.length).toBe(10001);
            expect(h.createFakeRange).toHaveBeenCalledTimes(1);
            let resultReads = 0;
            h.helper.matchedList = new Proxy(h.helper.matchedList, {
                get(target, key, receiver) {
                    if (typeof key === 'string' && /^\d+$/.test(key))
                        resultReads++;
                    return Reflect.get(target, key, receiver);
                },
            });
            h.createFakeRange.mockClear();
            h.ensureViewMounted.mockClear();

            h.scaleChange$.next({ scale: 0.75, source: 'api' });
            raf.flush();

            // Only the active result is read to restore its colour; hidden results are untouched.
            expect(resultReads).toBe(1);
            expect(h.createFakeRange).toHaveBeenCalledTimes(1);
            expect(h.ensureViewMounted).not.toHaveBeenCalled();
        }
        finally {
            h.helper.destroy();
            h.cleanup();
            raf.flush();
        }
    });

    it("removes unmounted highlights from scale refresh and tracks remounted highlights", async () => {
        const raf = stubAnimationFrame();
        const h = makeModelHarness();
        try {
            h.helper.listen();
            h.helper.findAll("needle");
            await flushMicrotasks();
            const match = h.helper.matchedList[0];
            const oldRange = match.fakeRange!;
            h.mounted.get("p1").hostElement.remove();
            h.mounted.delete("p1");
            h.viewChange$.next({ mountedRootIds: [] });
            expect(oldRange.destroy).toHaveBeenCalledTimes(1);
            expect(match.fakeRange).toBeNull();
            h.createFakeRange.mockClear();
            h.scaleChange$.next({ scale: 0.75, source: 'api' });
            raf.flush();
            expect(h.createFakeRange).not.toHaveBeenCalled();
            expect(h.helper.matchedList.length).toBe(2);

            h.ensureViewMounted(["p1"]);
            h.viewChange$.next({ mountedRootIds: ["p1"] });
            h.helper.highlightCurrent(false);
            h.createFakeRange.mockClear();
            h.scaleChange$.next({ scale: 1.5, source: 'api' });
            raf.flush();
            expect(h.createFakeRange).toHaveBeenCalledTimes(1);
        }
        finally {
            h.helper.destroy();
            h.cleanup();
            raf.flush();
        }
    });

    it("forgets old highlights after text changes, query changes and clearing", async () => {
        const h = makeModelHarness();
        const changeScale = async (scale: number) => {
            h.scaleChange$.next({ scale, source: 'api' });
            await new Promise<void>(resolve => requestAnimationFrame(() => resolve()));
        };
        h.helper.listen();
        h.helper.findAll("needle");
        await flushNextTick();
        const oldMatch = h.helper.matchedList[0];
        const oldRange = oldMatch.fakeRange!;
        h.textById.set("p1", [{ insert: "no match" }]);
        h.textChange$.next({ blockIds: ["p1"] });
        await flushNextTick();
        expect(oldRange.destroy).toHaveBeenCalledTimes(1);
        expect(oldMatch.fakeRange).toBeNull();
        expect(h.helper.matchedList.length).toBe(1);
        h.createFakeRange.mockClear();
        await changeScale(0.75);
        expect(h.createFakeRange).toHaveBeenCalledTimes(1);
        expect(vi.mocked(h.createFakeRange).mock.lastCall![0].from.blockId).toBe("p2");

        h.helper.findAll("absent");
        h.createFakeRange.mockClear();
        await changeScale(1.5);
        expect(h.createFakeRange).not.toHaveBeenCalled();
        h.helper.findAll("needle");
        h.helper.clearAll();
        h.createFakeRange.mockClear();
        await changeScale(2);
        expect(h.createFakeRange).not.toHaveBeenCalled();
        h.helper.destroy();
        h.cleanup();
    });

    it("refreshes a replaced stale highlight once and forgets a failed recreation", async () => {
        const raf = stubAnimationFrame();
        const h = makeModelHarness();
        try {
            h.helper.listen();
            h.helper.findAll("needle");
            await flushMicrotasks();
            const oldRange = h.helper.matchedList[0].fakeRange!;
            Object.defineProperty(oldRange, 'hasLostRenderedSpans', { value: true });
            h.helper.highlightCurrent(false);
            expect(oldRange.destroy).toHaveBeenCalledTimes(1);
            const replacement = h.helper.matchedList[0].fakeRange!;
            h.createFakeRange.mockClear();
            h.scaleChange$.next({ scale: 0.75, source: 'api' });
            raf.flush();
            expect(replacement.destroy).toHaveBeenCalledTimes(1);
            expect(h.createFakeRange).toHaveBeenCalledTimes(1);

            h.createFakeRange.mockImplementation(() => {
                throw new Error("stale range");
            });
            h.scaleChange$.next({ scale: 1.5, source: 'api' });
            raf.flush();
            expect(h.helper.matchedList.map(match => match.blockId)).toEqual(["p2"]);
            h.createFakeRange.mockClear();
            h.scaleChange$.next({ scale: 2, source: 'api' });
            raf.flush();
            expect(h.createFakeRange).not.toHaveBeenCalled();
        }
        finally {
            h.helper.destroy();
            h.cleanup();
            raf.flush();
        }
    });

    it("notifies settled results, active index and permissions after batched updates", async () => {
        const h = makeModelHarness();
        const states: Array<{
            count: number;
            index: number;
            protected: number;
        }> = [];
        h.helper.stateChange$.subscribe(() => states.push({
            count: h.helper.matchedList.length,
            index: h.helper.matchIndex,
            protected: h.helper.nonReplaceableCount,
        }));
        h.helper.listen();
        h.helper.findAll("needle");
        h.helper.findNext();
        await Promise.resolve();
        expect(states).toEqual([{ count: 2, index: 1, protected: 0 }]);
        states.length = 0;

        h.textById.set("p1", [{ insert: "needle needle" }, { insert: { mention: "needle" } }]);
        h.textChange$.next({ blockIds: ["p1"] });
        h.textChange$.next({ blockIds: ["p1"] });
        await flushNextTick();
        // The original active p2 moves to index 3; never publish the intermediate old index.
        expect(states).toEqual([{ count: 4, index: 3, protected: 1 }]);
        states.length = 0;

        h.doc.readonlyManager.isReadonly = () => true;
        h.readonlyStateChange$.next();
        await Promise.resolve();
        expect(states).toEqual([{ count: 4, index: 3, protected: 4 }]);
        states.length = 0;

        h.rootOrder.splice(0, 1);
        h.textById.delete("p1");
        h.structureChange$.next({});
        await flushNextTick();
        expect(states).toEqual([{ count: 1, index: 0, protected: 1 }]);
        h.helper.clearAll();
        await Promise.resolve();
        expect(states[states.length - 1]).toEqual({ count: 0, index: 0, protected: 0 });
        h.helper.destroy();
        h.cleanup();
    });

    it("completes state notifications and cancels a queued notification on destroy", async () => {
        const h = makeModelHarness();
        const next = vi.fn().mockName("stateChange");
        const complete = vi.fn().mockName("complete");
        h.helper.stateChange$.subscribe({ next, complete });
        h.helper.findAll("needle");
        h.helper.destroy();
        await Promise.resolve();
        expect(next).not.toHaveBeenCalled();
        expect(complete).toHaveBeenCalledTimes(1);
        h.cleanup();
    });

    it("searches the complete model and materializes only the current match", () => {
        const h = makeModelHarness();

        h.helper.findAll("needle");

        expect(h.helper.matchedList.map(match => match.blockId)).toEqual(["p1", "p2"]);
        expect(h.ensureViewMounted).toHaveBeenCalledTimes(1);
        expect(h.ensureViewMounted).toHaveBeenCalledWith(["p1"]);
        expect(h.mounted.has("p1")).toBe(true);
        expect(h.mounted.has("p2")).toBe(false);
        expect(h.createFakeRange).toHaveBeenCalledTimes(1);
        expect(h.scrollToBlock).toHaveBeenCalledTimes(1);
        expect(h.scrollToBlock).toHaveBeenCalledWith("p1");
        expect(h.mounted.get("p1").hostElement.scrollIntoView).not.toHaveBeenCalled();
        h.cleanup();
    });

    it("navigates to the next unmounted match through stable block navigation", () => {
        const h = makeModelHarness();
        h.helper.findAll("needle");
        h.ensureViewMounted.mockClear();
        h.scrollToBlock.mockClear();

        h.helper.findNext();

        expect(h.helper.matchedList[h.helper.matchIndex].blockId).toBe("p2");
        expect(h.ensureViewMounted).toHaveBeenCalledTimes(1);
        expect(h.ensureViewMounted).toHaveBeenCalledWith(["p2"]);
        expect(h.scrollToBlock).toHaveBeenCalledTimes(1);
        expect(h.scrollToBlock).toHaveBeenCalledWith("p2");
        expect(h.mounted.get("p2").hostElement.scrollIntoView).not.toHaveBeenCalled();
        h.cleanup();
    });

    it("refines virtual block navigation to the active rendered match", async () => {
        const h = makeModelHarness();

        h.helper.findAll("needle");
        await vi.mocked(h.scrollToBlock).mock.results.at(-1)?.value;
        await Promise.resolve();

        expect(h.fakeRanges[0].fragment.scrollIntoView).toHaveBeenCalledTimes(1);

        expect(h.fakeRanges[0].fragment.scrollIntoView).toHaveBeenCalledWith({
            behavior: "smooth",
            block: "center",
            inline: "nearest",
        });
        expect(h.mounted.get("p1").hostElement.scrollIntoView).not.toHaveBeenCalled();
        h.cleanup();
    });

    it("moves directly between matches in the same mounted paragraph", async () => {
        const h = makeModelHarness();
        h.textById.set("p1", [{ insert: "first needle then needle" }]);
        h.textById.set("p2", [{ insert: "second" }]);

        h.helper.findAll("needle");
        await vi.mocked(h.scrollToBlock).mock.results.at(-1)?.value;
        await Promise.resolve();
        h.scrollToBlock.mockClear();

        h.helper.findNext();

        expect(h.helper.matchedList[h.helper.matchIndex].blockId).toBe("p1");
        expect(h.scrollToBlock).not.toHaveBeenCalled();
        expect(h.fakeRanges[1].fragment.scrollIntoView).toHaveBeenCalledTimes(1);
        expect(h.fakeRanges[1].fragment.scrollIntoView).toHaveBeenCalledWith({
            behavior: "smooth",
            block: "center",
            inline: "nearest",
        });
        h.cleanup();
    });

    it("refreshes an unmounted match from model text changes", async () => {
        const h = makeModelHarness();
        h.textById.set("p2", [{ insert: "second" }]);
        h.helper.listen();
        h.helper.findAll("needle");
        expect(h.helper.matchedList.map(match => match.blockId)).toEqual(["p1"]);
        h.ensureViewMounted.mockClear();

        h.textById.set("p2", [{ insert: "second needle" }]);
        h.textChange$.next({ blockIds: ["p2"] });
        await flushNextTick();

        expect(h.helper.matchedList.map(match => match.blockId)).toEqual(["p1", "p2"]);
        expect(h.ensureViewMounted).not.toHaveBeenCalledWith(["p2"]);
        h.helper.destroy();
        h.cleanup();
    });

    it("replaces all model matches without materializing their views", () => {
        const h = makeModelHarness();
        h.helper.findAll("needle");
        h.ensureViewMounted.mockClear();

        h.helper.replaceAll("value");

        expect(h.applyTextDelta).toHaveBeenCalledTimes(2);
        expect(vi.mocked(h.applyTextDelta).mock.calls[0][0]).toBe("p1");
        expect(vi.mocked(h.applyTextDelta).mock.calls[1][0]).toBe("p2");
        expect(h.ensureViewMounted).not.toHaveBeenCalled();
        h.cleanup();
    });

    it("finds formatted text and atomic mention labels in model order", () => {
        const h = makeModelHarness();
        h.textById.set("p1", [
            { insert: "nee" }, { insert: "dle", attributes: { "b:bold": true } },
            { insert: { mention: "needle needle" } },
            { insert: { latex: "needle" } },
            { insert: "needle" },
        ]);
        h.textById.set("p2", [{ insert: { mention: "NEEDLE" } }]);
        h.helper.toggleFlag(h.helper.regFlagList[0]);
        h.helper.findAll("needle");

        expect(h.helper.matchedList.map(m => [m.blockId, m.index, m.length, m.replaceable])).toEqual([
            ["p1", 0, 6, true], ["p1", 6, 1, false], ["p1", 8, 6, true], ["p2", 0, 1, false],
        ]);
        expect(h.mounted.has("p2")).toBe(false);
        h.helper.findNext();
        expect(vi.mocked(h.createFakeRange).mock.lastCall![0].from).toEqual({
            blockId: "p1", index: 6, length: 1, type: "text",
        });
        h.helper.replaceOne("value");
        expect(h.doc.crud.replaceText).not.toHaveBeenCalled();
        h.helper.findNext();
        h.helper.replaceOne("value");
        expect(h.doc.crud.replaceText).toHaveBeenCalledTimes(1);
        expect(h.doc.crud.replaceText).toHaveBeenCalledWith("p1", 8, 6, "value");
        h.helper.destroy();
        h.cleanup();
    });

    it("reports protected counts and reasons and refreshes them when permissions change", () => {
        const h = makeModelHarness();
        h.textById.set("p1", [{ insert: { mention: "needle" } }]);
        h.helper.listen();
        h.helper.findAll("needle");
        expect(h.helper.nonReplaceableCount).toBe(1);
        expect(h.helper.nonReplaceableTooltip).toContain("1 项：Mention 是引用节点");
        expect(h.helper.hasReplaceableMatches).toBe(true);

        h.doc.readonlyManager.isReadonly = id => id === "p2";
        h.readonlyStateChange$.next();
        expect(h.helper.nonReplaceableCount).toBe(2);
        expect(h.helper.nonReplaceableTooltip).toContain("1 项：所在内容为只读或已锁定");
        expect(h.helper.hasReplaceableMatches).toBe(false);
        h.helper.findNext();
        h.helper.replaceOne("x");
        h.helper.replaceAll("x");
        expect(h.doc.crud.replaceText).not.toHaveBeenCalled();
        expect(h.applyTextDelta).not.toHaveBeenCalled();

        h.doc.readonlyManager.isReadonly = () => false;
        h.readonlyStateChange$.next();
        expect(h.helper.nonReplaceableCount).toBe(1);
        expect(h.helper.matchedList[1].replaceDisabledReason).toBeUndefined();
        h.helper.clearAll();
        expect(h.helper.nonReplaceableCount).toBe(0);
        expect(h.helper.nonReplaceableTooltip).toBe("");
        h.helper.destroy();
        h.cleanup();
    });

    it("does not match across mention boundaries or interpret regex characters", () => {
        const h = makeModelHarness();
        h.textById.set("p1", [{ insert: "before" }, { insert: { mention: "A.B" } }, { insert: "after" }]);
        for (const query of ["beforeA", "Bafter", "A+B", "a.b"]) {
            h.helper.findAll(query);
            expect(h.helper.matchedList).toEqual([]);
        }
        h.helper.findAll("A.B");
        expect(h.helper.matchedList.length).toBe(1);
        expect(h.helper.hasReplaceableMatches).toBe(false);
        h.helper.replaceAll("x");
        expect(h.applyTextDelta).not.toHaveBeenCalled();
        expect(h.helper.matchedList.length).toBe(1);
        h.helper.destroy();
        h.cleanup();
    });

    it("replaces text around mentions and keeps unchanged mention-only results", () => {
        const h = makeModelHarness();
        h.textById.set("p1", [{ insert: "needle" }, { insert: { mention: "needle" } }, { insert: "needle" }]);
        h.textById.set("p2", [{ insert: { mention: "needle" } }]);
        h.helper.findAll("needle");
        h.ensureViewMounted.mockClear();
        h.helper.replaceAll("x");
        expect(h.applyTextDelta).toHaveBeenCalledTimes(1);
        expect(h.applyTextDelta).toHaveBeenCalledWith("p1", [
            { delete: 6 }, { insert: "x" }, { retain: 1 }, { delete: 6 }, { insert: "x" },
        ]);
        expect(h.helper.matchedList.map(m => m.blockId)).toEqual(["p2"]);
        expect(h.ensureViewMounted).not.toHaveBeenCalled();
        h.helper.destroy();
        h.cleanup();
    });

    it("protects an embed inserted before the search refresh runs", () => {
        const h = makeModelHarness();
        h.helper.findAll("needle");
        h.textById.set("p1", [{ insert: "first " }, { insert: { mention: "needle" } }, { insert: "....." }]);
        h.helper.replaceOne("x");
        expect(h.doc.crud.replaceText).not.toHaveBeenCalled();
        h.helper.replaceAll("");
        expect(h.applyTextDelta).toHaveBeenCalledTimes(1);
        expect(h.applyTextDelta).toHaveBeenCalledWith("p2", [{ retain: 7 }, { delete: 6 }]);
        h.helper.destroy();
        h.cleanup();
    });

    it("refreshes changed mention labels without mounting their virtual views", async () => {
        const h = makeModelHarness();
        h.textById.set("p2", [{ insert: { mention: "other" } }]);
        h.helper.listen();
        h.helper.findAll("needle");
        h.ensureViewMounted.mockClear();
        h.textById.set("p2", [{ insert: { mention: "needle" } }]);
        h.textChange$.next({ blockIds: ["p2"] });
        await flushNextTick();
        expect(h.helper.matchedList.map(m => [m.blockId, m.replaceable])).toEqual([
            ["p1", true], ["p2", false],
        ]);
        expect(h.ensureViewMounted).not.toHaveBeenCalledWith(["p2"]);
        h.helper.destroy();
        h.cleanup();
    });

    it("observes matched blocks when their virtual root window mounts", () => {
        const h = makeModelHarness();
        const observeBlock = vi.spyOn(h.helper as any, "_observeBlock");
        h.helper.listen();
        h.helper.findAll("needle");
        observeBlock.mockClear();

        h.ensureViewMounted(["p2"]);
        h.viewChange$.next({ mountedRootIds: ["p2"] });

        expect(observeBlock).toHaveBeenCalledTimes(1);

        expect(observeBlock).toHaveBeenCalledWith(h.mounted.get("p2"));
        h.helper.destroy();
        h.cleanup();
    });

    it("keeps the active model match when structure changes before it", async () => {
        const h = makeModelHarness();
        h.helper.listen();
        h.helper.findAll("needle");
        h.helper.matchIndex = 1;

        h.textById.set("p0", [{ insert: "new needle" }]);
        h.rootOrder.unshift("p0");
        h.structureChange$.next({});
        await flushNextTick();

        expect(h.helper.matchedList[h.helper.matchIndex].blockId).toBe("p2");
        h.helper.destroy();
        h.cleanup();
    });
});

describe("FindReplaceHelper stale fake range handling", () => {
    const makeHarness = (createFakeRange: Mock) => {
        const hostElement = document.createElement("p");
        hostElement.setAttribute("data-block-id", "p1");
        vi.spyOn(hostElement, "scrollIntoView").mockReturnValue(undefined);
        document.body.appendChild(hostElement);

        const block = {
            id: "p1",
            nodeType: BlockNodeType.editable,
            hostElement,
            childrenIds: [],
            textDeltas: () => [{ insert: "aba" }],
        };
        const structureChange$ = new Subject<any>();
        const textChange$ = new Subject<any>();
        const doc = {
            rootId: "root",
            root: {
                childrenIds: ["p1"],
                getChildrenBlocks: () => [block],
            },
            getBlockById: (id: string) => {
                if (id !== "p1")
                    throw new Error(`unknown block ${id}`);
                return block;
            },
            model: {
                structureChange$,
                textChange$,
                exists: (id: string) => id === "root" || id === "p1",
                getChildrenIds: (id: string) => id === "root" ? ["p1"] : [],
                getNodeType: (id: string) => id === "root" ? BlockNodeType.root : BlockNodeType.editable,
                getTextDeltas: (id: string) => id === "p1" ? block.textDeltas() : undefined,
            },
            vm: {
                get: (id: string) => id === "p1" ? { instance: block } : undefined,
            },
            virtualization: {
                enabled: false,
                ensureViewMounted: vi.fn().mockName("ensureViewMounted"),
            },
            selection: {
                createFakeRange,
            },
        };
        const helper = new FindReplaceHelper(doc as any);

        return { helper, block, hostElement };
    };

    it("drops matches whose fake range can no longer be created", () => {
        const createFakeRange = vi.fn().mockName("createFakeRange").mockImplementation(() => {
            throw new Error("stale block");
        });
        const { helper, hostElement } = makeHarness(createFakeRange);

        expect(() => helper.findAll("a")).not.toThrow();

        expect(createFakeRange).toHaveBeenCalledTimes(2);
        expect(helper.matchedList).toEqual([]);
        expect(helper.matchedBlockMap.size).toBe(0);
        expect(hostElement.scrollIntoView).not.toHaveBeenCalled();
        hostElement.remove();
    });

    it("continues to the next match when the current fake range is stale", () => {
        const overlay = document.createElement("span");
        const fragments = Array.from({ length: 3 }, () => {
            const fragment = document.createElement("span");
            vi.spyOn(fragment, "scrollIntoView").mockReturnValue(undefined);
            overlay.appendChild(fragment);
            return fragment;
        });
        const fakeRange = {
            fakeSpans: [overlay],
            setColor: vi.fn().mockName("setColor"),
            destroy: vi.fn().mockName("destroy"),
        };
        let callCount = 0;
        const createFakeRange = vi.fn().mockName("createFakeRange").mockImplementation(() => {
            callCount++;
            if (callCount === 1)
                throw new Error("stale block");
            return fakeRange;
        });
        const { helper, hostElement } = makeHarness(createFakeRange);
        hostElement.appendChild(overlay);

        expect(() => helper.findAll("a")).not.toThrow();

        expect(helper.matchedList.length).toBe(1);
        expect(helper.matchedBlockMap.get("p1")?.length).toBe(1);
        expect(fakeRange.setColor).toHaveBeenCalledTimes(1);
        expect(fakeRange.setColor).toHaveBeenCalledWith({ bgColor: "rgba(245, 74, 69, .4)" });
        expect(fragments[1].scrollIntoView).toHaveBeenCalledTimes(1);
        expect(fragments[1].scrollIntoView).toHaveBeenCalledWith({
            behavior: "smooth",
            block: "center",
            inline: "nearest",
        });
        expect(fragments[0].scrollIntoView).not.toHaveBeenCalled();
        expect(fragments[2].scrollIntoView).not.toHaveBeenCalled();
        expect(hostElement.scrollIntoView).not.toHaveBeenCalled();
        hostElement.remove();
    });

    it("does not recreate fake ranges from a pending text update after destroy", async () => {
        const hostElement = document.createElement("p");
        vi.spyOn(hostElement, "scrollIntoView").mockReturnValue(undefined);
        document.body.appendChild(hostElement);

        const fakeRange = {
            setColor: vi.fn().mockName("setColor"),
            destroy: vi.fn().mockName("destroy"),
        };
        const createFakeRange = vi.fn().mockName("createFakeRange").mockReturnValue(fakeRange);
        const textChange$ = new Subject<any>();
        const structureChange$ = new Subject<any>();
        const viewChange$ = new Subject<any>();
        const block = {
            id: "p1",
            nodeType: BlockNodeType.editable,
            hostElement,
            parentId: "root",
            childrenIds: [],
            textDeltas: () => [{ insert: "aba" }],
        };
        const doc = {
            rootId: "root",
            root: {
                id: "root",
                childrenIds: ["p1"],
                getChildrenBlocks: () => [block],
            },
            getBlockById: (id: string) => {
                if (id !== "p1")
                    throw new Error(`unknown block ${id}`);
                return block;
            },
            model: {
                structureChange$,
                textChange$,
                exists: (id: string) => id === "root" || id === "p1",
                getChildrenIds: (id: string) => id === "root" ? ["p1"] : [],
                getNodeType: (id: string) => id === "root" ? BlockNodeType.root : BlockNodeType.editable,
                getTextDeltas: (id: string) => id === "p1" ? block.textDeltas() : undefined,
            },
            vm: {
                get: (id: string) => id === "p1" ? { instance: block } : undefined,
                isMounted: (id: string) => id === "p1",
                getMountedRootChildIds: () => ["p1"],
            },
            virtualization: {
                enabled: false,
                ensureViewMounted: vi.fn().mockName("ensureViewMounted"),
                viewChange$,
            },
            isEditable: (target: any) => target === block,
            selection: {
                createFakeRange,
            },
        };
        const helper = new FindReplaceHelper(doc as any);
        helper.listen();
        helper.findAll("a");
        createFakeRange.mockClear();

        textChange$.next({ blockIds: ["p1"] });
        helper.destroy();
        await new Promise(resolve => setTimeout(resolve, 0));
        await Promise.resolve();

        expect(createFakeRange).not.toHaveBeenCalled();
        hostElement.remove();
    });

    it("does not replace one match when the matched block became stale", () => {
        const block = {
            id: "p1",
            yText: {
                delete: vi.fn().mockName("delete"),
                insert: vi.fn().mockName("insert"),
            },
        };
        const doc = {
            model: {
                exists: () => false,
                getNodeType: () => undefined,
            },
            vm: { get: () => undefined },
            virtualization: { enabled: true, ensureViewMounted: vi.fn().mockName("ensureViewMounted") },
            getBlockById: vi.fn().mockName("getBlockById").mockImplementation(() => {
                throw new Error("missing");
            }),
            isEditable: vi.fn().mockName("isEditable").mockReturnValue(true),
            crud: {
                transact: vi.fn().mockName("transact").mockImplementation((fn: () => void) => fn()),
                replaceText: vi.fn().mockName("replaceText"),
            },
            selection: {
                createFakeRange: vi.fn().mockName("createFakeRange"),
            },
        };
        const helper = new FindReplaceHelper(doc as any);
        const match = {
            block: block as any,
            index: 0,
            length: 1,
            fakeRange: null,
        };
        helper.matchedList = [match];
        helper.matchedBlockMap.set("p1", [match]);

        expect(() => helper.replaceOne("x")).not.toThrow();

        expect(doc.crud.transact).not.toHaveBeenCalled();
        expect(block.yText.delete).not.toHaveBeenCalled();
        expect(block.yText.insert).not.toHaveBeenCalled();
        expect(helper.matchedList).toEqual([]);
        expect(helper.matchedBlockMap.size).toBe(0);
    });

    it("does not throw while replacing all when a matched block became stale", () => {
        const block = {
            id: "p1",
            applyDeltaOperations: vi.fn().mockName("applyDeltaOperations"),
        };
        const doc = {
            model: {
                exists: () => false,
                getNodeType: () => undefined,
            },
            vm: { get: () => undefined },
            virtualization: { enabled: true, ensureViewMounted: vi.fn().mockName("ensureViewMounted") },
            getBlockById: vi.fn().mockName("getBlockById").mockImplementation(() => {
                throw new Error("missing");
            }),
            isEditable: vi.fn().mockName("isEditable").mockReturnValue(true),
            crud: {
                transact: vi.fn().mockName("transact").mockImplementation((fn: () => void) => fn()),
                applyTextDelta: vi.fn().mockName("applyTextDelta"),
            },
        };
        const helper = new FindReplaceHelper(doc as any);
        const match = {
            block: block as any,
            index: 0,
            length: 1,
            fakeRange: null,
        };
        helper.matchedList = [match];
        helper.matchedBlockMap.set("p1", [match]);

        expect(() => helper.replaceAll("x")).not.toThrow();

        expect(doc.crud.transact).toHaveBeenCalled();
        expect(doc.isEditable).not.toHaveBeenCalled();
        expect(block.applyDeltaOperations).not.toHaveBeenCalled();
        expect(helper.matchedList).toEqual([]);
        expect(helper.matchedBlockMap.size).toBe(0);
    });
});
