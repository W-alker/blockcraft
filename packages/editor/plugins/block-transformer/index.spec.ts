import { Injector, signal } from "@angular/core";
import { TestBed } from "@angular/core/testing";
import { BehaviorSubject, Subject } from "rxjs";
import * as Y from "yjs";
import { BlockNodeType, OneShotCursorAnchor } from "../../framework";
import { LinkEditFloatDialog } from "../inline-link-extension/widgets/link-edit-dialog";
import { BlockTransformerPlugin } from "./index";
import { blockTransforms } from "./const";

async function drainMicrotasks(turns = 4) {
    for (let i = 0; i < turns; i++) {
        await Promise.resolve();
    }
}

describe("BlockTransformerPlugin ordered continuation", () => {
    it("reads virtual root siblings from the model without materializing every component", () => {
        const orderedTransform = blockTransforms.find((transform) => transform.flavour === "ordered")!;
        const parent = {
            getChildrenBlocks: vi.fn().mockName('getChildrenBlocks').mockImplementation(() => {
                throw new Error('offscreen sibling component is not mounted');
            }),
        };
        const from = {
            id: 'current',
            flavour: 'paragraph',
            props: { depth: 0, heading: 0 },
            parentBlock: parent,
            textDeltas: () => [{ insert: '1. current' }],
        };
        const replacement = {
            id: 'replacement',
            flavour: 'ordered',
            props: {} as Record<string, unknown>,
        };
        const chain = {
            replaceWithSnapshots: vi.fn().mockName('replaceWithSnapshots'),
            nextTick: vi.fn().mockName('nextTick'),
            selectOrSetCursorAtBlock: vi.fn().mockName('selectOrSetCursorAtBlock'),
            recalculateSelection: vi.fn().mockName('recalculateSelection'),
            run: vi.fn().mockName('run'),
        };
        Object.values(chain).forEach(spy => spy.mockReturnValue(chain));
        const doc = {
            model: {
                getParentId: (blockId: string) => blockId === 'current' ? 'root' : null,
                getChildrenIds: () => ['offscreen-ordered', 'current'],
                getFlavour: (blockId: string) => blockId === 'offscreen-ordered' ? 'ordered' : 'paragraph',
                getProps: (blockId: string) => blockId === 'offscreen-ordered'
                    ? { depth: 0, heading: 0, order: 7 }
                    : from.props,
            },
            schemas: {
                createSnapshot: vi.fn().mockName('createSnapshot').mockReturnValue(replacement),
            },
            chain: () => chain,
        };

        expect(() => orderedTransform.onConvert!(doc as any, from as any, '1. ')).not.toThrow();

        expect(parent.getChildrenBlocks).not.toHaveBeenCalled();
        expect(replacement.props['order']).toBe(7);
        expect(chain.replaceWithSnapshots).toHaveBeenCalledTimes(1);
        expect(chain.replaceWithSnapshots).toHaveBeenCalledWith('current', [replacement]);
    });
});

describe('BlockTransformerPlugin beforeInput', () => {
    function stubNextTick() {
        const scheduler = (window as any).scheduler;

        if (scheduler?.yield) {
            vi.spyOn(scheduler, 'yield').mockResolvedValue(undefined);
        }
        else if ('requestIdleCallback' in window) {
            vi.spyOn(window as any, 'requestIdleCallback').mockImplementation(((cb: IdleRequestCallback) => {
                cb({ didTimeout: false, timeRemaining: () => 0 } as IdleDeadline);
                return 1;
            }) as any);
        }
    }

    function createPlugin() {
        const block = {
            id: 'block',
            flavour: 'paragraph',
            textContent: () => ' ',
        };
        const plugin = new BlockTransformerPlugin();
        (plugin as any).doc = {
            getBlockById: vi.fn().mockName('getBlockById').mockImplementation((id: string) => {
                const current = (plugin as any).doc.selection.value?.firstBlock;
                if (current?.id === id)
                    return current;
                return id === block.id ? block : undefined;
            }),
            schemas: {
                get: vi.fn().mockName('get').mockReturnValue({ metadata: { isLeaf: false } })
            },
            selection: {
                value: {
                    collapsed: true,
                    start: { type: 'text', offset: 0 },
                    firstBlock: block
                },
                recalculate: vi.fn().mockName('recalculate').mockImplementation(() => ({
                    value: (plugin as any).doc.selection.value
                }))
            }
        };
        return plugin as any;
    }

    it('triggers markdown transform when Safari provides space through dataTransfer', async () => {
        const plugin = createPlugin();
        vi.spyOn(plugin as any, '_mdTransform').mockImplementation(() => true);
        stubNextTick();

        plugin.onBeforeInput({
            getDefaultEvent: () => ({
                data: null,
                dataTransfer: {
                    types: ['text/plain'],
                    getData: () => ' '
                }
            })
        } as any);

        await drainMicrotasks();

        expect(plugin._mdTransform).toHaveBeenCalled();
    });

    it('triggers markdown transform from keyDown fallback when beforeInput text is missing', async () => {
        const plugin = createPlugin();
        vi.spyOn(plugin as any, '_mdTransform').mockImplementation(() => true);
        stubNextTick();

        plugin.onKeyDown({
            get: (name: string) => {
                if (name === 'keyboardState') {
                    return {
                        raw: {
                            key: ' ',
                            metaKey: false,
                            ctrlKey: false,
                            altKey: false
                        }
                    };
                }
                throw new Error(`Unexpected state ${name}`);
            }
        } as any);

        await drainMicrotasks();

        expect(plugin._mdTransform).toHaveBeenCalled();
    });

    it('opens the context menu when Safari provides slash through dataTransfer', async () => {
        const plugin = createPlugin();
        const block = {
            id: 'slash-block',
            flavour: 'paragraph',
            textContent: () => '/',
            textDeltas: () => [{ insert: '/' }],
            textLength: 1,
            nodeType: BlockNodeType.editable,
            plainTextOnly: false,
        };
        plugin.doc.selection.value = {
            collapsed: true,
            start: { type: 'text', offset: 1 },
            firstBlock: block
        };
        vi.spyOn(plugin, 'openContextMenu').mockReturnValue(undefined);
        stubNextTick();

        plugin.onBeforeInput({
            getDefaultEvent: () => ({
                data: null,
                dataTransfer: {
                    types: ['text/plain'],
                    getData: () => '/'
                }
            })
        } as any);

        await drainMicrotasks();

        expect(plugin.openContextMenu).toHaveBeenCalledWith(block, 0);
    });

    it('opens the context menu from keyDown fallback when slash is typed', async () => {
        const plugin = createPlugin();
        const block = {
            id: 'slash-block',
            flavour: 'paragraph',
            textContent: () => '/',
            textDeltas: () => [{ insert: '/' }],
            textLength: 1,
            nodeType: BlockNodeType.editable,
            plainTextOnly: false,
        };
        plugin.doc.selection.value = {
            collapsed: true,
            start: { type: 'text', offset: 1 },
            firstBlock: block
        };
        vi.spyOn(plugin, 'openContextMenu').mockReturnValue(undefined);
        stubNextTick();

        plugin.onKeyDown({
            get: (name: string) => {
                if (name === 'keyboardState') {
                    return {
                        raw: {
                            key: '/',
                            metaKey: false,
                            ctrlKey: false,
                            altKey: false
                        }
                    };
                }
                throw new Error(`Unexpected state ${name}`);
            }
        } as any);

        await drainMicrotasks();

        expect(plugin.openContextMenu).toHaveBeenCalledWith(block, 0);
    });

    it("opens the searchless Emoji picker when a colon is typed", async () => {
        const plugin = createPlugin();
        const block = {
            id: "emoji-block",
            flavour: "paragraph",
            textContent: () => ":",
            textDeltas: () => [{ insert: ":" }],
            textLength: 1,
            nodeType: BlockNodeType.editable,
            plainTextOnly: false,
        };
        plugin.doc.selection.value = {
            collapsed: true,
            start: { type: "text", offset: 1 },
            firstBlock: block,
        };
        vi.spyOn(plugin as any, "openColonEmojiPicker").mockReturnValue(undefined);
        stubNextTick();

        plugin.onKeyDown({
            get: () => ({
                raw: { key: ":", metaKey: false, ctrlKey: false, altKey: false },
            }),
        } as any);
        await drainMicrotasks();

        expect(plugin.openColonEmojiPicker).toHaveBeenCalledTimes(1);

        expect(plugin.openColonEmojiPicker).toHaveBeenCalledWith(block, 0);
    });

    it("opens Emoji after ASCII text without changing the slash trigger path", async () => {
        const plugin = createPlugin();
        const block = {
            id: "inline-emoji-block",
            flavour: "paragraph",
            textContent: () => "abc:",
            textDeltas: () => [{ insert: "abc:" }],
            textLength: 4,
            nodeType: BlockNodeType.editable,
            plainTextOnly: false,
        };
        plugin.doc.selection.value = {
            collapsed: true,
            start: { type: "text", offset: 4 },
            firstBlock: block,
        };
        vi.spyOn(plugin as any, "openColonEmojiPicker").mockReturnValue(undefined);
        vi.spyOn(plugin, "openContextMenu").mockReturnValue(undefined);
        stubNextTick();

        plugin.onKeyDown({
            get: () => ({
                raw: { key: ":", metaKey: false, ctrlKey: false, altKey: false },
            }),
        } as any);
        await drainMicrotasks();

        expect(plugin.openColonEmojiPicker).toHaveBeenCalledTimes(1);

        expect(plugin.openColonEmojiPicker).toHaveBeenCalledWith(block, 3);
        expect(plugin.openContextMenu).not.toHaveBeenCalled();
    });

    it("opens the inline-only slash menu after existing paragraph text", async () => {
        const plugin = createPlugin();
        const block = {
            id: 'rich-slash-block',
            flavour: 'paragraph',
            textContent: () => 'before /',
            textDeltas: () => [{ insert: 'before /' }],
            textLength: 8,
            nodeType: BlockNodeType.editable,
            plainTextOnly: false,
        };
        plugin.doc.selection.value = {
            collapsed: true,
            start: { type: 'text', offset: 8 },
            firstBlock: block,
        };
        vi.spyOn(plugin, 'openContextMenu').mockReturnValue(undefined);
        stubNextTick();

        plugin.onKeyDown({
            get: () => ({
                raw: { key: '/', metaKey: false, ctrlKey: false, altKey: false },
            }),
        } as any);
        await drainMicrotasks();

        expect(plugin.openContextMenu).toHaveBeenCalledTimes(1);

        expect(plugin.openContextMenu).toHaveBeenCalledWith(block, 7);
    });

    for (const flavour of ['todo', 'ordered', 'bullet', 'blockquote', 'caption', 'shape-text', 'custom-rich-text']) {
        for (const prefix of ['', '正文 ', '正文', 'https://example.com']) {
            it(`opens slash by rich-text capability in ${flavour} only at a valid boundary (${prefix})`, async () => {
                const plugin = createPlugin();
                const block = {
                    id: 'rich-text-block', flavour, nodeType: BlockNodeType.editable,
                    textDeltas: () => [{ insert: prefix + '/' }],
                    textLength: prefix.length + 1, plainTextOnly: false,
                };
                plugin.doc.schemas.get.mockReturnValue({ metadata: { isLeaf: ['caption', 'shape-text'].includes(flavour) } });
                plugin.doc.selection.value = {
                    collapsed: true, start: { type: 'text', offset: block.textLength }, firstBlock: block,
                };
                vi.spyOn(plugin, 'openContextMenu').mockReturnValue(undefined);
                stubNextTick();
                plugin.onKeyDown({ get: () => ({ raw: { key: '/' } }) } as any);
                await drainMicrotasks();
                if (!prefix || prefix.endsWith(' ')) {
                    expect(plugin.openContextMenu).toHaveBeenCalledTimes(1);
                    expect(plugin.openContextMenu).toHaveBeenCalledWith(block, prefix.length);
                }
                else {
                    expect(plugin.openContextMenu).not.toHaveBeenCalled();
                }
            });
        }
    }

    for (const flavour of ['code', 'mermaid-textarea', 'word-art', 'custom-plain-text']) {
        it(`does not open slash in plain-text ${flavour}`, async () => {
            const plugin = createPlugin();
            const block = {
                id: 'plain-text-block', flavour, nodeType: BlockNodeType.editable,
                textDeltas: () => [{ insert: '/' }], textLength: 1, plainTextOnly: true,
            };
            plugin.doc.selection.value = {
                collapsed: true, start: { type: 'text', offset: 1 }, firstBlock: block,
            };
            vi.spyOn(plugin, 'openContextMenu').mockReturnValue(undefined);
            stubNextTick();
            plugin.onKeyDown({ get: () => ({ raw: { key: '/' } }) } as any);
            await drainMicrotasks();
            expect(plugin.openContextMenu).not.toHaveBeenCalled();
            expect(plugin.resolveSlashQueryState(block, 0)).toBeNull();
        });
    }

    it('lets a later beforeInput trigger replace an earlier keyDown trigger', async () => {
        const plugin = createPlugin();
        const block = {
            id: 'heading-block',
            flavour: 'paragraph',
            textContent: () => '# ',
        };
        plugin.doc.selection.value = {
            collapsed: true,
            start: { type: 'text', offset: 1 },
            firstBlock: block
        };
        plugin.doc.selection.recalculate.mockImplementation(() => ({
            value: plugin.doc.selection.value
        }));
        vi.spyOn(plugin as any, '_mdTransform').mockImplementation(() => true);
        stubNextTick();

        block.textContent = () => '#';
        plugin.onKeyDown({
            get: (name: string) => {
                if (name === 'keyboardState') {
                    return {
                        raw: {
                            key: ' ',
                            metaKey: false,
                            ctrlKey: false,
                            altKey: false
                        }
                    };
                }
                throw new Error(`Unexpected state ${name}`);
            }
        } as any);

        block.textContent = () => '# ';
        plugin.doc.selection.value = {
            collapsed: true,
            start: { type: 'text', offset: 1 },
            firstBlock: block
        };
        plugin.onBeforeInput({
            getDefaultEvent: () => ({
                data: ' '
            })
        } as any);

        await drainMicrotasks();

        expect(plugin._mdTransform).toHaveBeenCalled();
    });

    it('does not run a queued input trigger after destroy', async () => {
        const plugin = createPlugin();
        vi.spyOn(plugin as any, '_mdTransform').mockImplementation(() => true);
        stubNextTick();

        plugin.onKeyDown({
            get: (name: string) => {
                if (name === 'keyboardState') {
                    return {
                        raw: {
                            key: ' ',
                            metaKey: false,
                            ctrlKey: false,
                            altKey: false
                        }
                    };
                }
                throw new Error(`Unexpected state ${name}`);
            }
        } as any);
        plugin.destroy();

        await drainMicrotasks();

        expect(plugin._mdTransform).not.toHaveBeenCalled();
    });

    it('does not open the slash context menu for a stale block', async () => {
        const plugin = createPlugin();
        const block = {
            id: 'stale-block',
            flavour: 'paragraph',
            textContent: () => '/',
            textDeltas: () => [{ insert: '/' }],
            textLength: 1,
            nodeType: BlockNodeType.editable,
            plainTextOnly: false,
        };
        plugin.doc.selection.value = {
            collapsed: true,
            start: { type: 'text' },
            firstBlock: block
        };
        plugin.doc.getBlockById.mockImplementation(() => {
            throw new Error('missing');
        });
        vi.spyOn(plugin, 'openContextMenu').mockReturnValue(undefined);
        stubNextTick();

        plugin.onBeforeInput({
            getDefaultEvent: () => ({
                data: '/'
            })
        } as any);

        await drainMicrotasks();

        expect(plugin.openContextMenu).not.toHaveBeenCalled();
    });

    it('does not format heading for a stale selected block', () => {
        const plugin = createPlugin();
        const block = {
            id: 'stale-heading',
            flavour: 'paragraph',
            updateProps: vi.fn().mockName('updateProps'),
        };
        plugin.doc.getBlockById.mockImplementation(() => {
            throw new Error('missing');
        });
        const preventDefault = vi.fn().mockName('preventDefault');

        plugin.formatHeading({
            preventDefault,
            get: (name: string) => {
                if (name === 'keyboardState') {
                    return {
                        raw: { key: '1' },
                        selection: {
                            isInSameBlock: true,
                            start: { type: 'text' },
                            firstBlock: block,
                        },
                    };
                }
                throw new Error(`Unexpected state ${name}`);
            },
        } as any);

        expect(preventDefault).not.toHaveBeenCalled();
        expect(block.updateProps).not.toHaveBeenCalled();
    });

    it('does not run transform hotkeys for a stale selected block', () => {
        const plugin = new BlockTransformerPlugin([
            {
                flavour: 'bullet',
                description: 'Bullet',
                hotkey: { key: 'b' },
            } as any,
        ]) as any;
        let hotkeyHandler!: (evt: any) => unknown;
        const block = {
            id: 'stale-transform',
            flavour: 'paragraph',
        };
        plugin.doc = {
            getBlockById: vi.fn().mockName('getBlockById').mockImplementation(() => {
                throw new Error('missing');
            }),
            schemas: {
                get: vi.fn().mockName('get').mockReturnValue({ metadata: {} }),
            },
            event: {
                bindHotkey: vi.fn().mockName('bindHotkey').mockImplementation((_hotkey: any, handler: (evt: any) => unknown) => {
                    hotkeyHandler = handler;
                }),
            },
        };
        const transformEditableBlock = vi.spyOn(BlockTransformerPlugin, 'transformEditableBlock').mockReturnValue(undefined);
        const preventDefault = vi.fn().mockName('preventDefault');

        plugin.init();
        const result = hotkeyHandler({
            preventDefault,
            get: (name: string) => {
                if (name === 'keyboardState') {
                    return {
                        selection: {
                            isInSameBlock: true,
                            start: { type: 'text' },
                            firstBlock: block,
                        },
                    };
                }
                throw new Error(`Unexpected state ${name}`);
            },
        });

        expect(result).toBeUndefined();
        expect(preventDefault).not.toHaveBeenCalled();
        expect(transformEditableBlock).not.toHaveBeenCalled();
    });
});

describe("BlockTransformerPlugin slash execution", () => {
    it("reads the complete slash query while selection projection is one input behind", () => {
        const plugin = new BlockTransformerPlugin() as any;
        const yDoc = new Y.Doc();
        const yText = yDoc.getText("source");
        yText.insert(0, "/icon");
        const block = {
            id: "source",
            flavour: "paragraph",
            nodeType: BlockNodeType.editable,
            yText,
            get textLength() {
                return yText.length;
            },
            textDeltas: () => yText.toDelta(),
        };
        const selection = {
            collapsed: true,
            start: { type: "text", blockId: block.id, offset: 1 },
            end: { type: "text", blockId: block.id, offset: 1 },
            firstBlock: block,
            lastBlock: block,
        };
        plugin.doc = {
            yDoc,
            isReadonly: false,
            getBlockById: (id: string) => id === block.id ? block : undefined,
            isEditable: (candidate: unknown) => candidate === block,
            selection: {
                value: selection,
                recalculate: () => ({ value: selection }),
            },
        };

        expect(plugin.resolveSlashQueryState(block, 0)).toEqual({
            query: "icon",
            triggerLength: 5,
        });
    });

    for (const flavour of ["paragraph", "todo", "ordered", "bullet", "blockquote", "caption", "shape-text"]) {
        it(`owns only the slash token inside ${flavour} text`, () => {
            const plugin = new BlockTransformerPlugin() as any;
            const block = {
                id: "source",
                flavour,
                nodeType: BlockNodeType.editable,
                textLength: 18,
                textDeltas: () => [{ insert: "before /icon after" }],
            };
            const selection = {
                collapsed: true,
                start: { type: "text", blockId: block.id, offset: 12 },
                end: { type: "text", blockId: block.id, offset: 12 },
                firstBlock: block,
                lastBlock: block,
            };
            plugin.doc = {
                isReadonly: false,
                getBlockById: (id: string) => id === block.id ? block : undefined,
                selection: {
                    value: selection,
                    recalculate: () => ({ value: selection }),
                },
            };

            expect(plugin.resolveSlashQueryState(block, 7)).toEqual({
                query: "icon",
                triggerLength: 5,
            });
        });
    }

    it("closes a secondary command panel when its slash range is deleted", () => {
        const plugin = new BlockTransformerPlugin() as any;
        const yDoc = new Y.Doc();
        const yText = yDoc.getText("source");
        yText.insert(0, "before /emoji after");
        const block = {
            id: "source",
            yText,
            get textLength() {
                return yText.length;
            },
            textDeltas: () => yText.toDelta(),
        };
        plugin.doc = {
            yDoc,
            getBlockById: (id: string) => (id === block.id ? block : undefined),
            isEditable: (candidate: unknown) => candidate === block,
        };
        const close$ = plugin.createCommandPanelClose({
            block,
            query: "emoji",
            triggerIndex: 7,
            triggerLength: 6,
        });
        const closed = vi.fn().mockName("closed");
        close$.subscribe(closed);

        // A collaboration edit before the command moves both relative endpoints;
        // the still-intact slash command must keep its picker open.
        yText.insert(0, "x");
        expect(closed).not.toHaveBeenCalled();

        // Deleting only the slash invalidates the anchored command range.
        yText.delete(8, 1);
        expect(closed).toHaveBeenCalledTimes(1);
    });

    it("splits formatted text around an inserted block and removes only the slash query", async () => {
        const plugin = new BlockTransformerPlugin() as any;
        const block = {
            id: 'source',
            flavour: 'paragraph',
            parentId: 'root',
            props: { depth: 2, align: 'left' },
            textDeltas: () => [
                { insert: 'before ', attributes: { bold: true } },
                { insert: '/table' },
                { insert: ' after', attributes: { italic: true } },
            ],
        };
        const created: any[] = [];
        const chain = {
            replaceWithSnapshots: vi.fn().mockName('replaceWithSnapshots'),
            nextTick: vi.fn().mockName('nextTick'),
            selectOrSetCursorAtBlock: vi.fn().mockName('selectOrSetCursorAtBlock'),
            recalculateSelection: vi.fn().mockName('recalculateSelection'),
            run: vi.fn().mockName('run').mockResolvedValue(undefined),
        };
        Object.values(chain).forEach(value => {
            if (vi.isMockFunction(value) && value !== chain.run)
                value.mockReturnValue(chain);
        });
        plugin.doc = {
            getBlockById: () => block,
            isReadonly: false,
            canInsertChild: () => true,
            schemas: {
                createSnapshot: vi.fn().mockName('createSnapshot').mockImplementation((flavour: string, params: any[]) => {
                    const snapshot = { id: `snapshot-${created.length}`, flavour, children: params[0], props: { ...params[1] } };
                    created.push(snapshot);
                    return snapshot;
                }),
            },
            chain: () => chain,
        };
        const range = {
            consume: () => ({ block, index: 7, length: 6 }),
        };

        await plugin.insertBlockAtQuery({ block }, 'table', [{ rows: 2 }], range);

        expect(created.map(snapshot => snapshot.flavour)).toEqual(['paragraph', 'table', 'paragraph']);
        expect(created[0].children).toEqual([{ insert: 'before ', attributes: { bold: true } }]);
        expect(created[1].props.depth).toBe(2);
        expect(created[2].children).toEqual([{ insert: ' after', attributes: { italic: true } }]);
        expect(chain.replaceWithSnapshots).toHaveBeenCalledTimes(1);
        expect(chain.replaceWithSnapshots).toHaveBeenCalledWith('source', created);
        expect(chain.selectOrSetCursorAtBlock).toHaveBeenCalledTimes(1);
        expect(chain.selectOrSetCursorAtBlock).toHaveBeenCalledWith('snapshot-1', true);
    });

    it('replaces a slash range through one model delta operation', async () => {
        const plugin = new BlockTransformerPlugin() as any;
        const scheduler = (window as any).scheduler;
        if (scheduler?.yield) {
            vi.spyOn(scheduler, 'yield').mockResolvedValue(undefined);
        }
        else if ('requestIdleCallback' in window) {
            vi.spyOn(window as any, 'requestIdleCallback').mockImplementation(((cb: IdleRequestCallback) => {
                cb({ didTimeout: false, timeRemaining: () => 0 } as IdleDeadline);
                return 1;
            }) as any);
        }
        const block = {
            id: 'source',
            applyDeltaOperations: vi.fn().mockName('applyDeltaOperations'),
        };
        plugin.doc = {
            getBlockById: () => block,
            isReadonly: false,
            selection: { setCursorAt: vi.fn().mockName('setCursorAt') },
        };
        const range = {
            consume: vi.fn().mockName('consume').mockReturnValue({ block, index: 3, length: 6 }),
        };

        expect(plugin.replaceCommandRange(range, [{ insert: '😀' }])).toBe(true);
        await drainMicrotasks();

        expect(block.applyDeltaOperations).toHaveBeenCalledTimes(1);

        expect(block.applyDeltaOperations).toHaveBeenCalledWith([
            { retain: 3 },
            { delete: 6 },
            { insert: "😀" },
        ]);
        expect(plugin.doc.selection.setCursorAt).toHaveBeenCalledTimes(1);
        expect(plugin.doc.selection.setCursorAt).toHaveBeenCalledWith(block, 5);
    });
});

describe("BlockTransformerPlugin colon Emoji execution", () => {
    function searchHarness(initialText = ":") {
        const plugin = new BlockTransformerPlugin() as any;
        const yDoc = new Y.Doc();
        const yText = yDoc.getText("source");
        yText.insert(0, initialText);
        const editor = document.createElement("div");
        const block = {
            id: "source", yText, containerElement: editor,
            onDestroy$: new Subject<void>(),
            get textLength() { return yText.length; },
            textDeltas: () => yText.toDelta(),
        };
        const selection = {
            collapsed: true,
            start: { type: "text", blockId: block.id, offset: yText.length },
            end: { type: "text", blockId: block.id, offset: yText.length },
            firstBlock: block, lastBlock: block,
        };
        const picker = {
            csQuery: signal(""), isLoading: signal(false), isUnavailable: signal(false),
            visibleItems: signal<unknown[]>([{}]), csEmojiSelect: new Subject<any>(),
        };
        const componentRef = {
            injector: TestBed.inject(Injector), instance: picker,
            setInput: (name: string, value: string) => {
                if (name === "csQuery")
                    picker.csQuery.set(value);
            },
        };
        plugin.doc = {
            yDoc, isReadonly: false,
            getBlockById: () => block, isEditable: (candidate: unknown) => candidate === block,
            event: { status: { isComposing: false } },
            selection: { value: selection, selectionChange$: new BehaviorSubject(selection) },
            readonlySwitch$: new Subject<boolean>(), onDestroy$: new Subject<void>(),
            overlayService: { createConnectedOverlay: () => ({ componentRef }) },
        };
        const scheduler = (window as any).scheduler;
        if (scheduler?.yield)
            vi.spyOn(scheduler, "yield").mockResolvedValue(undefined);
        else
            vi.spyOn(window as any, "requestIdleCallback").mockImplementation(((cb: Function) => { cb(); return 1; }) as any);
        const settle = async () => {
            TestBed.flushEffects();
            await drainMicrotasks();
            TestBed.flushEffects();
            await drainMicrotasks();
        };
        plugin.openColonEmojiPicker(block, 0);
        return { plugin, picker, settle, yText };
    }

    it("closes an unmatched committed query without deleting text", async () => {
        const h = searchHarness();
        // Preserve the literal trigger so its relative anchor remains valid.
        h.yText.insert(1, "zzzzzzzz");
        h.plugin.doc.selection.value.start.offset = h.yText.length;
        h.picker.visibleItems.set([]);
        await h.settle();
        expect(h.plugin.activePickerSession).toBeUndefined();
        expect(h.yText.toString()).toBe(":zzzzzzzz");
    });

    it("keeps empty queries, loading and unavailable data open", async () => {
        const h = searchHarness();
        h.picker.visibleItems.set([]);
        await h.settle();
        expect(h.plugin.activePickerSession).toBeDefined();
        h.picker.isLoading.set(true);
        h.yText.insert(1, "zzzzzzzz");
        h.plugin.doc.selection.value.start.offset = h.yText.length;
        await h.settle();
        expect(h.plugin.activePickerSession).toBeDefined();
        h.picker.isUnavailable.set(true);
        h.picker.isLoading.set(false);
        await h.settle();
        expect(h.plugin.activePickerSession).toBeDefined();
        // A successful late load must close without requiring another keystroke.
        h.picker.isUnavailable.set(false);
        await h.settle();
        expect(h.plugin.activePickerSession).toBeUndefined();
    });

    it("defers a late empty result through IME and checks the committed query", async () => {
        const h = searchHarness(":zzzzzzzz");
        h.plugin.doc.event.status.isComposing = true;
        h.picker.visibleItems.set([]);
        await h.settle();
        expect(h.plugin.activePickerSession).toBeDefined();
        // Composition commits a matching query before the deferred refresh runs.
        h.yText.delete(1, h.yText.length - 1);
        h.yText.insert(1, "笑");
        h.plugin.doc.selection.value.start.offset = 2;
        h.picker.visibleItems.set([{}]);
        h.plugin.doc.event.status.isComposing = false;
        h.plugin.onCompositionEnd();
        await h.settle();
        expect(h.picker.csQuery()).toBe("笑");
        expect(h.plugin.activePickerSession).toBeDefined();
        h.plugin.closePickerSession();
        await h.settle();
    });

    it("closes after an unmatched IME commit and ignores pending work after disposal", async () => {
        const h = searchHarness();
        h.plugin.doc.event.status.isComposing = true;
        h.yText.insert(1, "找不到的表情");
        h.plugin.doc.selection.value.start.offset = h.yText.length;
        h.picker.visibleItems.set([]);
        await h.settle();
        expect(h.plugin.activePickerSession).toBeDefined();
        h.plugin.doc.event.status.isComposing = false;
        h.plugin.onCompositionEnd();
        await h.settle();
        expect(h.plugin.activePickerSession).toBeUndefined();
        expect(h.yText.toString()).toBe(":找不到的表情");
        h.picker.visibleItems.set([{}]);
        await h.settle();
        expect(h.plugin.activePickerSession).toBeUndefined();
    });

    it("anchors colon emoji picker to live caret geometry with fitToAvailableSpace", () => {
        const plugin = new BlockTransformerPlugin() as any;
        const yDoc = new Y.Doc();
        const yText = yDoc.getText("colon-fit");
        yText.insert(0, ":");
        const editor = document.createElement("div");
        const pickerHost = document.createElement("div");
        document.body.append(editor, pickerHost);
        const block = {
            id: "colon-fit",
            yText,
            containerElement: editor,
            onDestroy$: new Subject<void>(),
            get textLength() { return yText.length; },
            textDeltas: () => yText.toDelta(),
        };
        const selection = {
            collapsed: true,
            start: { type: "text", blockId: block.id, offset: 1 },
            end: { type: "text", blockId: block.id, offset: 1 },
            firstBlock: block,
            lastBlock: block,
        };
        const caretRect = new DOMRect(120, 340, 2, 22);
        const getSelectionRect = vi.fn().mockName("getSelectionRect").mockReturnValue(caretRect);
        const updatePosition = vi.fn().mockName("updatePosition");
        let capturedOptions: any;
        const componentRef = {
            injector: TestBed.inject(Injector),
            location: { nativeElement: pickerHost },
            setInput: vi.fn(),
            changeDetectorRef: { detectChanges: vi.fn() },
            instance: {
                csQuery: signal(""),
                isLoading: signal(false),
                isUnavailable: signal(false),
                visibleItems: signal([{}]),
                csEmojiSelect: new Subject<any>(),
                moveActive: vi.fn().mockReturnValue(true),
                moveCategory: vi.fn().mockReturnValue(true),
                selectActive: vi.fn().mockReturnValue(true),
            },
        };
        plugin.doc = {
            yDoc,
            isReadonly: false,
            getBlockById: () => block,
            isEditable: (candidate: unknown) => candidate === block,
            event: { status: { isComposing: false } },
            selection: { value: selection, selectionChange$: new BehaviorSubject(selection), getSelectionRect },
            readonlySwitch$: new Subject<boolean>(),
            onDestroy$: new Subject<void>(),
            overlayService: {
                createConnectedOverlay: (options: any) => {
                    capturedOptions = options;
                    return { componentRef, updatePosition };
                },
            },
        };
        try {
            plugin.openColonEmojiPicker(block, 0);
            expect(capturedOptions.target).toBe(block);
            expect(capturedOptions.fitToAvailableSpace).toBe(true);
            expect(capturedOptions.flexibleDimensions).toBe(false);
            expect(capturedOptions.getOriginRect()).toBe(caretRect);
            expect(capturedOptions.positions[0]).toMatchObject({ originY: "bottom", overlayY: "top", offsetY: 8 });
            expect(capturedOptions.positions[1]).toMatchObject({ originY: "top", overlayY: "bottom", offsetY: -8 });
        } finally {
            plugin.closePickerSession();
            editor.remove();
            pickerHost.remove();
            yDoc.destroy();
        }
    });

    it("captures arrows for a virtual Emoji selection without moving editor focus", () => {
        const plugin = new BlockTransformerPlugin() as any;
        const yDoc = new Y.Doc();
        const yText = yDoc.getText("source");
        yText.insert(0, ":smile");
        const editor = document.createElement("div");
        editor.contentEditable = "true";
        const host = document.createElement("div");
        const option = document.createElement("button");
        option.className = "cs-emoji-picker__option";
        option.dataset["emojiIndex"] = "0";
        option.tabIndex = 0;
        host.append(option);
        document.body.append(editor, host);
        const blockDestroy$ = new Subject<void>();
        const block = {
            id: "source",
            yText,
            containerElement: editor,
            onDestroy$: blockDestroy$,
            get textLength() {
                return yText.length;
            },
            textDeltas: () => yText.toDelta(),
            setInlineRange: vi.fn().mockName("setInlineRange"),
            runtime: {
                domPointToModel: vi.fn().mockName("domPointToModel").mockReturnValue(6),
            },
        };
        const selectionValue = {
            collapsed: true,
            start: { type: "text", blockId: block.id, offset: 6 },
            end: { type: "text", blockId: block.id, offset: 6 },
            firstBlock: block,
            lastBlock: block,
        };
        const setSuppressRecalculate = vi.fn().mockName("setSuppressRecalculate");
        const emojiSelect$ = new Subject<any>();
        const moveActive = vi.fn().mockName("moveActive").mockReturnValue(true);
        const moveCategory = vi.fn().mockName("moveCategory").mockReturnValue(true);
        const selectActive = vi.fn().mockName("selectActive").mockReturnValue(true);
        const componentRef = {
            injector: TestBed.inject(Injector),
            instance: {
                csQuery: signal("smile"),
                isLoading: () => false,
                isUnavailable: () => false,
                visibleItems: () => [{}],
                csEmojiSelect: emojiSelect$,
                moveActive,
                moveCategory,
                selectActive,
            },
            location: { nativeElement: host },
            changeDetectorRef: { detectChanges: vi.fn().mockName("detectChanges") },
            setInput: vi.fn().mockName("setInput"),
        };
        plugin.doc = {
            yDoc,
            isReadonly: false,
            getBlockById: (id: string) => (id === block.id ? block : undefined),
            isEditable: (candidate: unknown) => candidate === block,
            event: { status: { isComposing: false } },
            selection: {
                value: selectionValue,
                selectionChange$: new BehaviorSubject(selectionValue),
                setSuppressRecalculate,
                setCursorAt: vi.fn().mockName("setCursorAt"),
            },
            readonlySwitch$: new Subject<boolean>(),
            onDestroy$: new Subject<void>(),
            overlayService: {
                createConnectedOverlay: vi.fn().mockName("createConnectedOverlay").mockReturnValue({ componentRef }),
            },
        };

        plugin.openColonEmojiPicker(block, 0);
        editor.focus();
        document.getSelection()?.removeAllRanges();
        const editorRange = document.createRange();
        editorRange.selectNodeContents(editor);
        editorRange.collapse(false);
        document.getSelection()?.addRange(editorRange);
        const event = new KeyboardEvent("keydown", {
            key: "ArrowDown",
            bubbles: true,
            cancelable: true,
        });
        editor.dispatchEvent(event);

        expect(event.defaultPrevented).toBe(true);
        expect(setSuppressRecalculate).toHaveBeenCalledTimes(1);
        expect(setSuppressRecalculate).toHaveBeenCalledWith(true);
        expect(document.activeElement).toBe(editor);
        expect(moveActive).toHaveBeenCalledTimes(1);
        expect(moveActive).toHaveBeenCalledWith("down", {
            preserveFocus: true,
        });

        const searchKey = new KeyboardEvent("keydown", {
            key: "a",
            bubbles: true,
            cancelable: true,
        });
        editor.dispatchEvent(searchKey);
        expect(searchKey.defaultPrevented).toBe(false);
        expect(document.activeElement).toBe(editor);
        expect(vi.mocked(setSuppressRecalculate).mock.calls).toEqual([[true], [false]]);

        const tab = new KeyboardEvent("keydown", {
            key: "Tab",
            bubbles: true,
            cancelable: true,
        });
        editor.dispatchEvent(tab);
        expect(tab.defaultPrevented).toBe(true);
        expect(moveCategory).toHaveBeenCalledWith("next", {
            preserveFocus: true,
        });
        expect(document.activeElement).toBe(editor);

        const shiftTab = new KeyboardEvent("keydown", {
            key: "Tab",
            shiftKey: true,
            bubbles: true,
            cancelable: true,
        });
        editor.dispatchEvent(shiftTab);
        expect(shiftTab.defaultPrevented).toBe(true);
        expect(moveCategory).toHaveBeenCalledWith("previous", {
            preserveFocus: true,
        });
        expect(document.activeElement).toBe(editor);

        plugin.closePickerSession();
        expect(vi.mocked(setSuppressRecalculate).mock.calls).toEqual([
            [true],
            [false],
            [true],
            [false],
        ]);
        emojiSelect$.complete();
        blockDestroy$.complete();
        editor.remove();
        host.remove();
    });

    it("uses the text after colon as query and replaces the full trigger range", () => {
        const plugin = new BlockTransformerPlugin() as any;
        const yDoc = new Y.Doc();
        const yText = yDoc.getText("source");
        yText.insert(0, ":rocket");
        const block = {
            id: "source",
            yText,
            get textLength() {
                return yText.length;
            },
            textDeltas: () => yText.toDelta(),
            applyDeltaOperations: (operations: any[]) => yText.applyDelta(operations),
        };
        plugin.doc = {
            yDoc,
            isReadonly: false,
            getBlockById: (id: string) => (id === block.id ? block : undefined),
            isEditable: (candidate: unknown) => candidate === block,
            selection: {
                value: {
                    collapsed: true,
                    start: { type: "text", blockId: block.id, offset: 7 },
                    end: { type: "text", blockId: block.id, offset: 7 },
                    firstBlock: block,
                    lastBlock: block,
                },
                setCursorAt: vi.fn().mockName("setCursorAt"),
            },
        };
        const anchor = new OneShotCursorAnchor(plugin.doc);
        anchor.capture(block as any, 0);

        const context = plugin.resolveEmojiTriggerContext(anchor);
        expect(context).toEqual(expect.objectContaining({
            query: "rocket",
            triggerIndex: 0,
            triggerLength: 7,
        }));

        expect(context.replace([{ insert: "🚀" }])).toBe(true);
        expect(yText.toString()).toBe("🚀");
    });

    it("invalidates the session after the trigger colon is deleted", () => {
        const plugin = new BlockTransformerPlugin() as any;
        const yDoc = new Y.Doc();
        const yText = yDoc.getText("source");
        yText.insert(0, ":smile");
        const block = {
            id: "source",
            yText,
            get textLength() {
                return yText.length;
            },
            textDeltas: () => yText.toDelta(),
        };
        plugin.doc = {
            yDoc,
            isReadonly: false,
            getBlockById: (id: string) => (id === block.id ? block : undefined),
            isEditable: (candidate: unknown) => candidate === block,
            selection: {
                value: {
                    collapsed: true,
                    start: { type: "text", blockId: block.id, offset: 6 },
                    end: { type: "text", blockId: block.id, offset: 6 },
                    firstBlock: block,
                    lastBlock: block,
                },
            },
        };
        const anchor = new OneShotCursorAnchor(plugin.doc);
        anchor.capture(block as any, 0);

        yText.delete(0, 1);
        plugin.doc.selection.value.start.offset = 5;
        plugin.doc.selection.value.end.offset = 5;

        expect(plugin.resolveEmojiTriggerContext(anchor)).toBeNull();
    });
});

describe("BlockTransformerPlugin slash picker keyboard execution", () => {
    function createHarness(kind: "emoji" | "icon") {
        const plugin = new BlockTransformerPlugin() as any;
        const root = document.createElement("div");
        root.contentEditable = "true";
        const source = document.createElement("div");
        root.append(source);
        const pickerHost = document.createElement("div");
        const search = document.createElement("input");
        pickerHost.append(search);
        document.body.append(root, pickerHost);

        const close$ = new Subject<void>();
        const selection$ = new Subject<any>();
        const moveActive = vi.fn().mockName("moveActive").mockReturnValue(true);
        const moveCategory = vi.fn().mockName("moveCategory").mockReturnValue(true);
        const selectActive = vi.fn().mockName("selectActive").mockReturnValue(true);
        const pickerOutput = new Subject<any>();
        const instance = {
            moveActive,
            moveCategory,
            selectActive,
            ...(kind === "emoji"
                ? { csEmojiSelect: pickerOutput }
                : { csChange: pickerOutput }),
        };
        const componentRef = {
            instance,
            location: { nativeElement: pickerHost },
            setInput: vi.fn().mockName("setInput"),
        };
        const block = {
            id: "slash-source",
            containerElement: source,
            setInlineRange: vi.fn().mockName("setInlineRange"),
            runtime: {
                domPointToModel: vi.fn().mockName("domPointToModel").mockReturnValue(5),
            },
        };
        const selectionValue = {
            collapsed: true,
            start: { type: "text", offset: 5 },
            firstBlock: block,
        };
        const context = {
            block,
            replace: vi.fn().mockName("replace"),
        };
        plugin.doc = {
            event: { status: { isComposing: false } },
            root: { hostElement: root },
            overlayService: {
                createConnectedOverlay: vi.fn().mockName("createConnectedOverlay").mockReturnValue({ componentRef }),
            },
            getBlockById: () => block,
            selection: {
                value: selectionValue,
                selectionChange$: selection$,
                setSuppressRecalculate: vi.fn().mockName("setSuppressRecalculate"),
            },
        };
        vi.spyOn(plugin as any, "createCommandPanelClose").mockReturnValue(close$);

        if (kind === "emoji")
            plugin.openEmojiPicker(context);
        else
            plugin.openIconPicker(context);

        const dispatch = (key: string, shiftKey = false, target: HTMLElement = search) => {
            const event = new KeyboardEvent("keydown", {
                key,
                shiftKey,
                bubbles: true,
                cancelable: true,
            });
            target.dispatchEvent(event);
            return event;
        };
        const destroy = () => {
            close$.next();
            close$.complete();
            pickerOutput.complete();
            selection$.complete();
            source.remove();
            root.remove();
            pickerHost.remove();
        };

        return {
            plugin,
            close$,
            source,
            root,
            search,
            moveActive,
            moveCategory,
            selectActive,
            block,
            dispatch,
            destroy,
        };
    }

    it("routes IconPicker arrows, categories, and Enter while its search keeps focus", () => {
        const harness = createHarness("icon");
        harness.root.focus();
        expect(harness.dispatch("ArrowLeft", false, harness.root).defaultPrevented).toBe(true);
        harness.search.focus();

        for (const key of ["ArrowRight", "ArrowUp", "ArrowDown"]) {
            expect(harness.dispatch(key).defaultPrevented).toBe(true);
        }
        expect(vi.mocked(harness.moveActive).mock.calls).toEqual([
            ["left", { preserveFocus: true }],
            ["right", { preserveFocus: true }],
            ["up", { preserveFocus: true }],
            ["down", { preserveFocus: true }],
        ]);

        expect(harness.dispatch("Tab").defaultPrevented).toBe(true);
        expect(harness.dispatch("Tab", true).defaultPrevented).toBe(true);
        expect(vi.mocked(harness.moveCategory).mock.calls).toEqual([
            ["next", { preserveFocus: true }],
            ["previous", { preserveFocus: true }],
        ]);

        expect(harness.dispatch("Enter").defaultPrevented).toBe(true);
        expect(harness.selectActive).toHaveBeenCalledTimes(1);
        expect(document.activeElement).toBe(harness.search);

        const text = harness.dispatch("a");
        expect(text.defaultPrevented).toBe(false);
        expect(document.activeElement).toBe(harness.search);
        harness.destroy();
    });

    it("routes slash EmojiPicker through the same editor-owned keyboard session", () => {
        const harness = createHarness("emoji");
        harness.search.focus();

        const enter = harness.dispatch("Enter");
        expect(enter.defaultPrevented).toBe(true);
        expect(harness.moveActive).toHaveBeenCalledTimes(1);
        expect(harness.moveActive).toHaveBeenCalledWith("first", {
            preserveFocus: true,
        });
        expect(harness.selectActive).toHaveBeenCalledTimes(1);

        expect(harness.dispatch("ArrowRight").defaultPrevented).toBe(true);
        expect(harness.moveActive).toHaveBeenCalledWith("right", {
            preserveFocus: true,
        });
        expect(harness.dispatch("Tab").defaultPrevented).toBe(true);
        expect(harness.moveCategory).toHaveBeenCalledTimes(1);
        expect(harness.moveCategory).toHaveBeenCalledWith("next", {
            preserveFocus: true,
        });

        const escape = harness.dispatch("Escape");
        expect(escape.defaultPrevented).toBe(true);
        expect(harness.plugin.activePickerSession).toBeUndefined();
        harness.destroy();
    });

    it("consumes picker navigation before an unavailable action can leak to the browser", () => {
        const harness = createHarness("icon");
        harness.search.focus();
        harness.moveActive.mockReturnValue(false);
        harness.moveCategory.mockReturnValue(false);
        harness.selectActive.mockReturnValue(false);

        for (const key of ["ArrowDown", "Tab", "Enter"]) {
            const event = harness.dispatch(key);
            expect(event.defaultPrevented, key).toBe(true);
        }
        expect(harness.moveActive).toHaveBeenCalledWith("down", {
            preserveFocus: true,
        });
        expect(harness.moveCategory).toHaveBeenCalledWith("next", {
            preserveFocus: true,
        });
        expect(harness.selectActive).toHaveBeenCalledTimes(1);
        expect(document.activeElement).toBe(harness.search);
        harness.destroy();
    });

    it("normalizes legacy WebKit arrow names and keyCode-only events", () => {
        const harness = createHarness("emoji");
        harness.search.focus();

        expect(harness.dispatch("Down").defaultPrevented).toBe(true);
        const keyCodeOnly = new KeyboardEvent("keydown", {
            key: "Unidentified",
            bubbles: true,
            cancelable: true,
        });
        Object.defineProperty(keyCodeOnly, "keyCode", { value: 37 });
        harness.search.dispatchEvent(keyCodeOnly);

        expect(keyCodeOnly.defaultPrevented).toBe(true);
        expect(vi.mocked(harness.moveActive).mock.calls).toEqual([
            ["down", { preserveFocus: true }],
            ["left", { preserveFocus: true }],
        ]);
        harness.destroy();
    });

    it("captures root-targeted keys while the native selection remains in the slash block", () => {
        const harness = createHarness("icon");
        const text = document.createTextNode("/icon");
        harness.source.append(text);
        const range = document.createRange();
        range.setStart(text, text.length);
        range.collapse(true);
        const selection = document.getSelection()!;
        selection.removeAllRanges();
        selection.addRange(range);
        harness.root.focus();

        const rootKeyDown = vi.fn().mockName("rootKeyDown");
        const rootKeyUp = vi.fn().mockName("rootKeyUp");
        const rootBeforeInput = vi.fn().mockName("rootBeforeInput");
        harness.root.addEventListener("keydown", rootKeyDown);
        harness.root.addEventListener("keyup", rootKeyUp);
        harness.root.addEventListener("beforeinput", rootBeforeInput);

        for (const key of ["ArrowDown", "Tab", "Enter"]) {
            const down = harness.dispatch(key, false, harness.root);
            expect(down.defaultPrevented, `${key}:keydown`).toBe(true);
            const up = new KeyboardEvent("keyup", {
                key,
                bubbles: true,
                cancelable: true,
            });
            harness.root.dispatchEvent(up);
            expect(up.defaultPrevented, `${key}:keyup`).toBe(true);
        }

        expect(rootKeyDown).not.toHaveBeenCalled();
        expect(rootKeyUp).not.toHaveBeenCalled();
        expect(rootBeforeInput).not.toHaveBeenCalled();
        expect(selection.focusNode).toBe(text);
        expect(selection.focusOffset).toBe(text.length);
        expect(harness.plugin.doc.selection.setSuppressRecalculate).toHaveBeenCalledWith(true);

        const driftTarget = document.createTextNode("drift");
        harness.root.append(driftTarget);
        const driftRange = document.createRange();
        driftRange.setStart(driftTarget, 0);
        driftRange.collapse(true);
        selection.removeAllRanges();
        selection.addRange(driftRange);
        document.dispatchEvent(new Event("selectionchange"));
        expect(harness.block.setInlineRange).toHaveBeenCalledWith(5);
        harness.destroy();
    });

    it("swallows the Enter event tail after selection closes the picker on keydown", () => {
        const harness = createHarness("emoji");
        harness.search.focus();
        harness.selectActive.mockImplementation(() => {
            harness.close$.next();
            return true;
        });
        const leaked: string[] = [];
        for (const type of ["keydown", "keypress", "keyup", "beforeinput"]) {
            document.body.addEventListener(type, () => leaked.push(type), { once: true });
        }

        expect(harness.dispatch("Enter").defaultPrevented).toBe(true);
        const press = new KeyboardEvent("keypress", {
            key: "Enter",
            bubbles: true,
            cancelable: true,
        });
        harness.search.dispatchEvent(press);
        const beforeInput = new InputEvent("beforeinput", {
            inputType: "insertParagraph",
            bubbles: true,
            cancelable: true,
        });
        harness.search.dispatchEvent(beforeInput);
        const up = new KeyboardEvent("keyup", {
            key: "Enter",
            bubbles: true,
            cancelable: true,
        });
        harness.search.dispatchEvent(up);

        expect(press.defaultPrevented).toBe(true);
        expect(beforeInput.defaultPrevented).toBe(true);
        expect(up.defaultPrevented).toBe(true);
        expect(leaked).toEqual([]);
        harness.destroy();
    });
});

describe("BlockTransformerPlugin external slash commands", () => {
    function command(id: string, label: string) {
        return {
            id,
            label,
            keywords: ['external'],
            run: vi.fn().mockName(`run:${id}:${label}`),
        };
    }

    it('supports runtime registration, stable-id override, and scoped disposal', () => {
        const original = command('host:insert-ticket', '插入工单');
        const override = command('host:insert-ticket', '插入新版工单');
        const plugin = new BlockTransformerPlugin({ commands: [original] });

        const disposeOverride = plugin.registerCommand(override);
        expect(plugin.commands).toEqual([override]);

        disposeOverride();
        expect(plugin.commands).toEqual([original]);

        expect(plugin.unregisterCommand(original.id)).toBe(true);
        expect(plugin.commands).toEqual([]);
    });

    it('disposes a batch without removing a newer registration from another owner', () => {
        const plugin = new BlockTransformerPlugin();
        const batchCommand = command('host:shared', '批量注册');
        const disposeBatch = plugin.registerCommands([batchCommand]);
        const newerCommand = command('host:shared', '后注册');
        plugin.registerCommand(newerCommand);

        disposeBatch();

        expect(plugin.commands).toEqual([newerCommand]);
    });

    it('routes editor keyboard events to the active menu exactly once', () => {
        const plugin = new BlockTransformerPlugin() as any;
        const activeMenu = {
            handleEditorKey: vi.fn().mockName('handleEditorKey').mockReturnValue(true),
        };
        plugin.activeMenu = activeMenu;
        const preventDefault = vi.fn().mockName('preventDefault');
        const stopPropagation = vi.fn().mockName('stopPropagation');
        const stopImmediatePropagation = vi.fn().mockName('stopImmediatePropagation');

        const handled = plugin.onKeyDown({
            preventDefault,
            get: () => ({
                raw: {
                    key: 'ArrowDown',
                    metaKey: false,
                    ctrlKey: false,
                    altKey: false,
                    stopPropagation,
                    stopImmediatePropagation,
                },
            }),
        } as any);

        expect(handled).toBe(true);
        expect(activeMenu.handleEditorKey).toHaveBeenCalledTimes(1);
        expect(activeMenu.handleEditorKey).toHaveBeenCalledWith('ArrowDown');
        expect(preventDefault).toHaveBeenCalledTimes(1);
        expect(stopPropagation).toHaveBeenCalledTimes(1);
        expect(stopImmediatePropagation).toHaveBeenCalledTimes(1);
    });

    it('hands all arrow keys to the active colon Emoji session', () => {
        const plugin = new BlockTransformerPlugin() as any;
        const activePickerSession = {
            handleEditorKey: vi.fn().mockName('handleEditorKey').mockReturnValue(true),
        };
        const activeMenu = {
            handleEditorKey: vi.fn().mockName('handleEditorKey').mockReturnValue(true),
        };
        plugin.activePickerSession = activePickerSession;
        plugin.activeMenu = activeMenu;
        const preventDefault = vi.fn().mockName('preventDefault');
        const stopPropagation = vi.fn().mockName('stopPropagation');
        const stopImmediatePropagation = vi.fn().mockName('stopImmediatePropagation');

        for (const key of [
            'ArrowUp',
            'ArrowDown',
            'ArrowLeft',
            'ArrowRight',
        ]) {
            expect(plugin.onKeyDown({
                preventDefault,
                get: () => ({
                    raw: {
                        key,
                        metaKey: false,
                        ctrlKey: false,
                        altKey: false,
                        stopPropagation,
                        stopImmediatePropagation,
                    },
                }),
            } as any)).toBe(true);
        }

        expect(vi.mocked(activePickerSession.handleEditorKey).mock.calls.map(args => args[0])).toEqual(['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight']);
        expect(activeMenu.handleEditorKey).not.toHaveBeenCalled();
        expect(preventDefault).toHaveBeenCalledTimes(4);
        expect(stopPropagation).toHaveBeenCalledTimes(4);
        expect(stopImmediatePropagation).toHaveBeenCalledTimes(4);
    });

    it('uses a transform description as a menu-only override and keeps hints separate', () => {
        const schema = {
            flavour: 'callout',
            nodeType: 'block',
            metadata: {
                label: '高亮块',
                description: 'Schema 简介',
            },
        };
        const plugin = new BlockTransformerPlugin({
            transformList: [{
                    flavour: 'callout',
                    description: '宿主覆盖简介',
                    searchAlias: 'gl',
                    markdown: /^!\s$/,
                    markdownHint: '! + 空格',
                    hotkey: { key: 'q', shortKey: true, shiftKey: true },
                }],
        }) as any;
        plugin.doc = {
            canInsertChild: () => true,
            plugins: [],
            schemas: {
                getSchemaList: () => [schema],
                get: () => undefined,
            },
        };

        const item = plugin
            .buildMenuItems({ parentId: "root" })
            .find((candidate: any) => candidate.flavour === "callout");

        expect(item).toEqual(expect.objectContaining({
            description: "宿主覆盖简介",
            markdownHint: "! + 空格",
            shortcutHint: expect.any(String),
            searchHint: "/gl",
        }));
        expect(schema.metadata.description).toBe("Schema 简介");
        expect(item.description).not.toContain("Markdown");
    });

    it("uses /hngs as the inline formula quick-search alias", () => {
        const plugin = new BlockTransformerPlugin() as any;
        plugin.doc = {
            canInsertChild: () => true,
            plugins: [],
            schemas: {
                getSchemaList: () => [],
                get: () => undefined,
            },
        };

        const item = plugin
            .buildMenuItems({ parentId: "root" })
            .find((candidate: any) => candidate.id === "inline:formula");

        expect(item).toEqual(expect.objectContaining({
            searchHint: "/hngs",
            keywords: expect.arrayContaining(["hngs"]),
        }));
    });

    it("offers only inline commands for a slash inside paragraph text", () => {
        const plugin = new BlockTransformerPlugin() as any;
        plugin.doc = {
            canInsertChild: () => true,
            plugins: [],
            schemas: {
                getSchemaList: () => [{
                        flavour: "paragraph",
                        nodeType: "editable",
                        metadata: { label: "正文" },
                    }],
                get: () => undefined,
            },
        };

        const items = plugin.buildMenuItems({ parentId: "root" }, true);

        expect(items.length).toBeGreaterThan(0);
        expect(items.every((item: any) => item.group === "inline")).toBe(true);
        expect(items.some((item: any) => item.kind !== "command")).toBe(false);
    });
});

describe('BlockTransformerPlugin colon preference', () => {
    it('blocks colon only, including a queued trigger after disabling', () => {
        const plugin = new BlockTransformerPlugin({ enableColonEmoji: false }) as any;
        const selection = vi.spyOn(plugin, 'getCurrentSelection').mockReturnValue(null);
        plugin.tryOpenInputTrigger(':');
        expect(selection).not.toHaveBeenCalled();
        plugin.tryOpenInputTrigger('/');
        expect(selection).toHaveBeenCalledTimes(1);
        plugin.setColonEmojiEnabled(true);
        plugin.tryOpenInputTrigger(':');
        expect(selection).toHaveBeenCalledTimes(2);
        plugin.setColonEmojiEnabled(false);
        plugin.tryOpenInputTrigger(':');
        expect(selection).toHaveBeenCalledTimes(2);
    });

    it('closes only a colon session without changing text or a slash picker', () => {
        const plugin = new BlockTransformerPlugin() as any;
        const close$ = new Subject<void>();
        const close = vi.fn().mockName('close');
        close$.subscribe(close);
        plugin.activePickerSession = { close$ };
        plugin.setColonEmojiEnabled(false);
        expect(close).not.toHaveBeenCalled();
        plugin.activePickerSession = { close$, trigger: 'colon' };
        plugin.setColonEmojiEnabled(false);
        expect(close).toHaveBeenCalledTimes(1);
    });
});

describe("BlockTransformerPlugin link picker focus lifecycle", () => {
    it("cancels pending focus frame when link picker closes before animation frame", () => {
        const plugin = new BlockTransformerPlugin() as any;
        const close$ = new Subject<void>();
        const focus = vi.fn().mockName("focus");
        plugin.createCommandPanelClose = vi.fn().mockReturnValue(close$);
        plugin.doc = {
            overlayService: {
                createConnectedOverlay: vi.fn().mockReturnValue({
                    componentRef: {
                        setInput: vi.fn(),
                        instance: {
                            focus,
                            close: new Subject<void>(),
                            update: new Subject<{ text: string; href: string }>(),
                        },
                    },
                }),
            },
        };

        const frames: FrameRequestCallback[] = [];
        vi.spyOn(window, "requestAnimationFrame").mockImplementation((callback: FrameRequestCallback) => {
            frames.push(callback);
            return 99;
        });
        const cancelSpy = vi.spyOn(window, "cancelAnimationFrame").mockImplementation(() => {});

        plugin.openLinkPicker({ block: {}, replace: vi.fn() });
        close$.next();
        frames.forEach(callback => callback(0));

        expect(cancelSpy).toHaveBeenCalledWith(99);
        expect(focus).not.toHaveBeenCalled();
    });

    it("does not throw when LinkEditFloatDialog.focus is called after destroy", () => {
        const fixture = TestBed.createComponent(LinkEditFloatDialog);
        fixture.componentRef.setInput("text", "示例");
        fixture.componentRef.setInput("href", "https://example.com");
        fixture.detectChanges();
        fixture.destroy();

        expect(() => fixture.componentInstance.focus()).not.toThrow();
    });
});
