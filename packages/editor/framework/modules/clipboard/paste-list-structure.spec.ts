import { BehaviorSubject, Subject } from 'rxjs';
import * as Y from 'yjs';
import { BlockNodeType, type DeltaInsert, type IBlockProps } from '../../model';
import { ORIGIN_SYSTEM_REPAIR } from '../../doc/origins';
import type { IBlockSnapshot } from '../../block-std/types/block.type';
import {
  createBulletBlockSnapshot,
  createEditableBlockSnapshot,
  createOrderedBlockSnapshot,
  createParagraphBlockSnapshot,
  createTodoBlockSnapshot,
} from '../../block-std/primitives/snapshot-factories';
import { BlockSelection } from '../selection';
import { CoreClipboardManager } from './clipboard-manager';
import { ClipboardDataType, type ClipboardPasteCompletedEvent, type ClipboardPasteOption } from './types';
import { serializeClipboardSnapshot } from './internal-clipboard';
import { alignOrderedPrependBoundary } from './paste-utils';
import { OrderedBlockPlugin } from '../../../plugins/ordered-extension';

const rootSnapshot = (children: IBlockSnapshot[]): IBlockSnapshot => ({
  id: 'incoming-root',
  flavour: 'root',
  nodeType: BlockNodeType.root,
  props: {},
  meta: {},
  children,
});

const editableSnapshot = (
  flavour: BlockCraft.BlockFlavour,
  text: string,
  props: Record<string, unknown> = {},
  id = 'incoming',
): IBlockSnapshot => ({
  id,
  flavour,
  nodeType: BlockNodeType.editable,
  props: { depth: 0, ...props },
  meta: {},
  children: [{ insert: text }],
});

const waitForAutoOrder = async () => {
  await new Promise(resolve => setTimeout(resolve, 0));
  await new Promise(resolve => setTimeout(resolve, 0));
};

type InitialBlockSpec = {
  id: string;
  flavour: BlockCraft.BlockFlavour;
  text: string;
  props?: Record<string, unknown>;
};

function createListPasteHarness(
  initialBlocks: InitialBlockSpec[],
  options: {
    targetBlockId?: string;
    startOffset?: number;
    endOffset?: number;
    enableOrderedPlugin?: boolean;
    revisionTracking?: boolean;
  } = {},
) {
  const yDoc = new Y.Doc();
  const host = document.createElement('div');
  host.setAttribute('contenteditable', 'true');
  document.body.append(host);

  const live = new Map<string, any>();
  const order: string[] = [];
  const onChildrenUpdate$ = new Subject<any>();
  const onPropsUpdate$ = new Subject<any>();
  const contentChange$ = new Subject<any>();
  const structureChange$ = new Subject<any>();
  const undoRedoing$ = new BehaviorSubject(false);
  const transactOrigins: unknown[] = [];
  let transactDepth = 0;

  const parent: any = {
    id: 'root',
    flavour: 'root',
    props: {},
    hostElement: host,
    get childrenLength() { return order.length; },
    getChildrenBlocks: () => order.map(id => live.get(id)),
    getChildrenByIndex: (index: number) => live.get(order[index]),
  };

  const makeLiveEditable = (
    id: string,
    flavour: BlockCraft.BlockFlavour,
    text: string,
    props: Record<string, unknown> = {},
  ) => {
    const yText = yDoc.getText(id);
    if (text) yText.insert(0, text);
    const blockProps: Record<string, unknown> = { depth: 0, ...props };
    const block: any = {
      id,
      parentId: 'root',
      parentBlock: parent,
      flavour,
      nodeType: BlockNodeType.editable,
      props: blockProps,
      hostElement: host,
      plainTextOnly: false,
      yText,
      onDestroy$: new Subject<void>(),
      get textLength() { return yText.length; },
      textDeltas: () => yText.toDelta(),
      replaceText: (offset: number, count: number, next: string) => {
        yText.delete(offset, count);
        yText.insert(offset, next);
      },
      insertText: (offset: number, next: string, attributes?: any) => yText.insert(offset, next, attributes),
      formatText: (offset: number, count: number, attributes?: any) => yText.format(offset, count, attributes),
      deleteText: (offset: number, count: number) => yText.delete(offset, count),
      applyDeltaOperations: (ops: any[]) => yText.applyDelta(ops),
      updateProps: vi.fn().mockName(`updateProps:${id}`).mockImplementation((patch: Record<string, unknown>) => {
        const changes = new Map<string, { oldValue: unknown; action: string }>();
        for (const [key, value] of Object.entries(patch)) {
          changes.set(key, { oldValue: blockProps[key], action: value === null ? 'delete' : 'update' });
          if (value === null) {
            delete blockProps[key];
          } else {
            blockProps[key] = value;
          }
        }
        onPropsUpdate$.next({
          local: true,
          isUndoRedo: false,
          transactions: [{ block, changes }],
        });
      }),
    };
    live.set(id, block);
    return block;
  };

  for (const spec of initialBlocks) {
    makeLiveEditable(spec.id, spec.flavour, spec.text, spec.props);
    order.push(spec.id);
  }

  const insertSnapshots = (
    target: { id: string },
    snapshots: IBlockSnapshot[],
    side: 'before' | 'after',
  ) => {
    const idx = order.indexOf(target.id);
    const insertAt = idx >= 0 ? (side === 'after' ? idx + 1 : idx) : order.length;
    const created = snapshots.map(snapshot => {
      if (snapshot.nodeType === BlockNodeType.editable) {
        const text = (snapshot.children as DeltaInsert[])
          .map(d => (typeof d.insert === 'string' ? d.insert : ''))
          .join('');
        return makeLiveEditable(snapshot.id, snapshot.flavour, text, { ...snapshot.props });
      }
      const block = {
        ...snapshot,
        parentId: 'root',
        parentBlock: parent,
        hostElement: host,
        props: { ...snapshot.props },
      };
      live.set(block.id, block);
      return block;
    });
    order.splice(insertAt, 0, ...created.map(b => b.id));
    onChildrenUpdate$.next({
      local: true,
      isUndoRedo: false,
      transactions: [{ block: parent, inserted: created }],
    });
    return created;
  };

  const targetId = options.targetBlockId ?? initialBlocks[0].id;
  const targetBlock = live.get(targetId);
  const startOffset = options.startOffset ?? 0;
  const endOffset = options.endOffset ?? startOffset;
  const selection = new BlockSelection(
    { blockId: targetBlock.id, type: 'text', offset: startOffset, block: targetBlock } as any,
    { blockId: targetBlock.id, type: 'text', offset: endOffset, block: targetBlock } as any,
    targetBlock.id,
    id => live.get(id),
    (a, b) => order.indexOf(a) - order.indexOf(b),
  );

  const revisionHooks = options.revisionTracking
    ? {
        isTracking: true,
        runInGroup: vi.fn().mockName('runInGroup').mockImplementation((fn: () => void) => fn()),
        runWithoutTracking: vi.fn().mockName('runWithoutTracking').mockImplementation((fn: () => void) => fn()),
        prepareBlockSplitTextRevisions: vi.fn().mockName('prepareBlockSplitTextRevisions').mockReturnValue(vi.fn()),
        recordBoundary: vi.fn().mockName('recordBoundary'),
      }
    : undefined;

  const setCursorAt = vi.fn().mockName('setCursorAt');
  const setCursorAtBlock = vi.fn().mockName('setCursorAtBlock');

  let seq = 0;
  const doc: any = {
    config: {},
    isReadonly: false,
    yDoc,
    event: { add() {}, bindHotkey() {} },
    injector: { get: () => ({ clipboardSourceAdapters: [], getAdapter: () => undefined }) },
    root: { hostElement: host },
    logger: { warn: vi.fn().mockName('warn') },
    messageService: { warn: vi.fn().mockName('warn') },
    readonlyManager: { assertInsertable: vi.fn().mockName('assertInsertable') },
    revisions: revisionHooks,
    onChildrenUpdate$,
    onPropsUpdate$,
    isEditable: (block: any) => block?.nodeType === BlockNodeType.editable,
    getBlockById: (id: string) => {
      const found = live.get(id);
      if (!found) throw new Error(`missing block ${id}`);
      return found;
    },
    vm: {
      get: (id: string) => (id === 'root' ? { instance: parent } : live.has(id) ? { instance: live.get(id) } : undefined),
    },
    model: {
      contentChange$,
      structureChange$,
      getParentId: (id: string) => (order.includes(id) ? 'root' : null),
      getChildrenIds: (parentId: string) => (parentId === 'root' ? [...order] : []),
      getFlavour: (id: string) => live.get(id)?.flavour,
      getProps: (id: string) => live.get(id)?.props,
    },
    inputManger: {
      assertSelectionWritable: vi.fn().mockName('assertWritable'),
      deleteByRange: (sel: BlockCraft.Selection) => {
        if (sel.isInSameBlock && sel.start.type === 'text' && sel.end.type === 'text') {
          live.get(sel.start.blockId)?.deleteText(sel.start.offset, sel.end.offset - sel.start.offset);
          return;
        }
        const startIdx = order.indexOf(sel.start.blockId);
        const endIdx = order.indexOf(sel.end.blockId);
        if (sel.start.type === 'text') {
          const first = live.get(sel.start.blockId);
          first?.deleteText(sel.start.offset, first.textLength - sel.start.offset);
        }
        if (startIdx >= 0 && endIdx > startIdx) {
          const removed = order.splice(startIdx + 1, endIdx - startIdx);
          removed.forEach(id => live.delete(id));
          onChildrenUpdate$.next({
            local: true,
            isUndoRedo: false,
            transactions: [{ block: parent, deleted: [{ index: startIdx + 1, length: removed.length }] }],
          });
        }
      },
    },
    selection: {
      value: selection,
      blur: vi.fn().mockName('blur'),
      replay() {},
      setCursorAt,
      setSelection: vi.fn().mockName('setSelection'),
      setCursorAtBlock,
      scrollSelectionIntoView() {},
      createSelection: (json: any) =>
        new BlockSelection(
          { ...json.anchor, block: live.get(json.anchor.blockId) } as any,
          { ...json.head, block: live.get(json.head.blockId) } as any,
          json.commonParent,
          id => live.get(id),
          (a, b) => order.indexOf(a) - order.indexOf(b),
        ),
    },
    crud: {
      undoManager: {
        undoRedoing$,
        stopCapturing() {},
        captureSelectionBeforeChange() {},
      },
      transact: (fn: () => void, origin: unknown = null) => {
        transactDepth++;
        if (transactDepth === 1) transactOrigins.push(origin);
        try {
          return yDoc.transact(fn, origin);
        } finally {
          transactDepth--;
        }
      },
      updateBlockProps: (blockId: string, patch: Partial<IBlockProps>) => {
        live.get(blockId)?.updateProps(patch);
      },
      insertBlocksAfter: (target: { id: string }, snapshots: IBlockSnapshot[]) =>
        insertSnapshots(target, snapshots, 'after'),
      insertBlocksBefore: (target: { id: string }, snapshots: IBlockSnapshot[]) =>
        insertSnapshots(target, snapshots, 'before'),
    },
    schemas: {
      createSnapshot: (flavour: string, args: any[]) => {
        if (flavour === 'root') return { ...rootSnapshot(args[1]), id: `root-${++seq}` };
        const [deltas, props] = args;
        let snapshot: IBlockSnapshot;
        switch (flavour) {
          case 'ordered':
            snapshot = createOrderedBlockSnapshot(deltas, props) as IBlockSnapshot;
            break;
          case 'bullet':
            snapshot = createBulletBlockSnapshot(deltas, props) as IBlockSnapshot;
            break;
          case 'todo':
            snapshot = createTodoBlockSnapshot(deltas, props) as IBlockSnapshot;
            break;
          case 'paragraph':
            snapshot = createParagraphBlockSnapshot(deltas, props) as IBlockSnapshot;
            break;
          default:
            snapshot = createEditableBlockSnapshot(flavour, undefined, deltas, props) as IBlockSnapshot;
            break;
        }
        snapshot.id = `${flavour}-${++seq}`;
        return snapshot;
      },
    },
  };

  let orderedPlugin: OrderedBlockPlugin | null = null;
  if (options.enableOrderedPlugin !== false) {
    orderedPlugin = new OrderedBlockPlugin();
    (orderedPlugin as any).doc = doc;
    orderedPlugin.init();
  }

  const manager = new CoreClipboardManager(doc);
  const events: ClipboardPasteCompletedEvent[] = [];
  manager.pasteFormatData$.subscribe(event => {
    if (event) events.push(event);
  });

  const pasteSnapshot = (
    children: IBlockSnapshot[],
    opts?: { selection?: BlockCraft.Selection; plainText?: string },
  ) => {
    const formats: Record<string, string> = {
      [ClipboardDataType.BLOCKCRAFT_SNAPSHOT]: serializeClipboardSnapshot(rootSnapshot(children)),
    };
    if (opts?.plainText !== undefined) {
      formats[ClipboardDataType.TEXT] = opts.plainText;
    }
    const state = {
      selection: opts?.selection ?? selection,
      dataTypes: Object.keys(formats),
      clipboardData: { getData: (type: string) => formats[type] || '' },
      getData: (type: string) => formats[type] || null,
    };
    return manager.onPaste({ preventDefault() {}, get: () => state } as any);
  };

  const describeBlocks = () =>
    order.map(id => {
      const b = live.get(id);
      return {
        id: b.id,
        flavour: b.flavour,
        text: b.nodeType === BlockNodeType.editable ? b.yText.toString() : null,
        props: { ...b.props },
      };
    });

  return {
    manager,
    doc,
    live,
    order,
    events,
    selection,
    revisionHooks,
    transactOrigins,
    setCursorAt,
    setCursorAtBlock,
    pasteSnapshot,
    describeBlocks,
    cleanup: () => {
      orderedPlugin?.destroy();
      yDoc.destroy();
      host.remove();
    },
  };
}

describe('alignOrderedPrependBoundary', () => {
  it('resets source numbering overrides on same-counter ordered snapshots', () => {
    const snapshots = [
      editableSnapshot('ordered', 'P1', { depth: 1, order: 0, start: 1, continuePrevious: false }, 'p1'),
      editableSnapshot('ordered', 'P2', { depth: 1, order: 1 }, 'p2'),
    ];
    const patch = alignOrderedPrependBoundary(
      { flavour: 'ordered', props: { depth: 1, order: 3 } },
      snapshots,
    );
    expect(patch).toBeNull();
    expect(snapshots[0].props).toEqual({ depth: 1, order: 0 });
  });

  it('inherits target marker style and transfers explicit start/continuePrevious on prepend', () => {
    const snapshots = [
      editableSnapshot('ordered', 'P1', { depth: 0, order: 0, start: 1 }, 'p1'),
    ];
    const patch = alignOrderedPrependBoundary(
      { flavour: 'ordered', props: { depth: 0, order: 4, start: 5, continuePrevious: false, ms: 'a2' } },
      snapshots,
    );
    expect(patch).toEqual({ start: null, continuePrevious: null });
    expect(snapshots[0].props).toEqual({
      depth: 0,
      order: 0,
      ms: 'a2',
      start: 5,
      continuePrevious: false,
    });
  });

  it('respects explicit source marker style and ignores different ordered counters', () => {
    const styled = [editableSnapshot('ordered', 'P1', { depth: 0, ms: 'r1' }, 'p1')];
    alignOrderedPrependBoundary({ flavour: 'ordered', props: { depth: 0, ms: 'a2' } }, styled);
    expect(styled[0].props['ms']).toBe('r1');

    const headingMismatch = [editableSnapshot('ordered', 'P1', { depth: 0, start: 1 }, 'p1')];
    const patch = alignOrderedPrependBoundary(
      { flavour: 'ordered', props: { depth: 0, heading: 1, start: 5, ms: 'a2' } },
      headingMismatch,
    );
    expect(patch).toBeNull();
    expect(headingMismatch[0].props['start']).toBe(1);
    expect(headingMismatch[0].props['ms']).toBeUndefined();
  });
});

describe('ClipboardManager – list paste structure preservation', () => {
  const cleanups: Array<() => void> = [];
  afterEach(() => {
    while (cleanups.length) cleanups.pop()!();
  });

  it('prepends pasted ordered items before item beta at offset 0 and keeps continuous numbering', async () => {
    const h = createListPasteHarness(
      [
        { id: 'item-1', flavour: 'ordered', text: 'A', props: { order: 0 } },
        { id: 'item-2', flavour: 'ordered', text: 'beta', props: { order: 1 } },
        { id: 'item-3', flavour: 'ordered', text: 'C', props: { order: 2 } },
      ],
      { targetBlockId: 'item-2', startOffset: 0 },
    );
    cleanups.push(h.cleanup);

    await h.pasteSnapshot([
      editableSnapshot('ordered', 'P1', { order: 0 }),
      editableSnapshot('ordered', 'P2', { order: 1 }),
      editableSnapshot('ordered', 'P3', { order: 2 }),
    ]);
    await waitForAutoOrder();

    const blocks = h.describeBlocks();
    expect(blocks.map(b => [b.flavour, b.text, b.props['order']])).toEqual([
      ['ordered', 'A', 0],
      ['ordered', 'P1', 1],
      ['ordered', 'P2', 2],
      ['ordered', 'P3', 3],
      ['ordered', 'beta', 4],
      ['ordered', 'C', 5],
    ]);
    // Original item beta keeps its identity instead of being flattened or replaced.
    expect(blocks[4].id).toBe('item-2');
    // Entire paste executes in one top-level user transaction (single undo step);
    // OrderedBlockPlugin renumbering runs separately under ORIGIN_SYSTEM_REPAIR.
    expect(h.transactOrigins.filter(origin => origin !== ORIGIN_SYSTEM_REPAIR)).toHaveLength(1);
    expect(h.transactOrigins).toContain(ORIGIN_SYSTEM_REPAIR);
    // Caret lands at the end of the last inserted block (P3).
    expect(h.setCursorAt).toHaveBeenCalledWith(h.live.get(blocks[3].id), 2);
    // PasteFormatSelector anchors to the first inserted block (P1).
    expect(h.events[h.events.length - 1]?.anchorBlockId).toBe(blocks[1].id);
  });

  it('strips Markdown default start=1 when pasting ordered items at offset 0 of an existing list', async () => {
    const h = createListPasteHarness(
      [
        { id: 'item-1', flavour: 'ordered', text: 'A', props: { order: 0 } },
        { id: 'item-2', flavour: 'ordered', text: 'beta', props: { order: 1 } },
      ],
      { targetBlockId: 'item-2', startOffset: 0 },
    );
    cleanups.push(h.cleanup);

    await h.pasteSnapshot([
      editableSnapshot('ordered', 'M1', { order: 0, start: 1 }),
      editableSnapshot('ordered', 'M2', { order: 1 }),
    ]);
    await waitForAutoOrder();

    const blocks = h.describeBlocks();
    expect(blocks.map(b => [b.flavour, b.text, b.props['order'], b.props['start']])).toEqual([
      ['ordered', 'A', 0, undefined],
      ['ordered', 'M1', 1, undefined],
      ['ordered', 'M2', 2, undefined],
      ['ordered', 'beta', 3, undefined],
    ]);
  });

  it('inherits target marker style and transfers explicit start when prepending at list head', async () => {
    const h = createListPasteHarness(
      [
        { id: 'item-1', flavour: 'ordered', text: 'beta', props: { order: 4, start: 5, ms: 'a2' } },
        { id: 'item-2', flavour: 'ordered', text: 'gamma', props: { order: 5, ms: 'a2' } },
      ],
      { targetBlockId: 'item-1', startOffset: 0 },
    );
    cleanups.push(h.cleanup);

    await h.pasteSnapshot([
      editableSnapshot('ordered', 'P1', { order: 0 }),
      editableSnapshot('ordered', 'P2', { order: 1 }),
    ]);
    await waitForAutoOrder();

    const blocks = h.describeBlocks();
    expect(blocks.map(b => [b.flavour, b.text, b.props['order'], b.props['ms'], b.props['start']])).toEqual([
      ['ordered', 'P1', 4, 'a2', 5],
      ['ordered', 'P2', 5, 'a2', undefined],
      ['ordered', 'beta', 6, 'a2', undefined],
      ['ordered', 'gamma', 7, 'a2', undefined],
    ]);
    expect(blocks[2].id).toBe('item-1');
    expect(h.transactOrigins.filter(origin => origin !== ORIGIN_SYSTEM_REPAIR)).toHaveLength(1);
  });

  it('rebases nested ordered list depths and keeps sub-list numbering intact at offset 0', async () => {
    const h = createListPasteHarness(
      [
        { id: 'top-1', flavour: 'ordered', text: 'Top', props: { depth: 0, order: 0 } },
        { id: 'sub-1', flavour: 'ordered', text: 'beta', props: { depth: 1, order: 0, ms: 'a1' } },
      ],
      { targetBlockId: 'sub-1', startOffset: 0 },
    );
    cleanups.push(h.cleanup);

    await h.pasteSnapshot([
      editableSnapshot('ordered', 'P1', { depth: 0, order: 0, start: 1 }),
      editableSnapshot('ordered', 'P1-1', { depth: 1, order: 0, start: 1 }),
      editableSnapshot('ordered', 'P2', { depth: 0, order: 1 }),
    ]);
    await waitForAutoOrder();

    const blocks = h.describeBlocks();
    expect(blocks.map(b => [b.text, b.props['depth'], b.props['order'], b.props['ms']])).toEqual([
      ['Top', 0, 0, undefined],
      ['P1', 1, 0, 'a1'],
      ['P1-1', 2, 0, undefined],
      ['P2', 1, 1, 'a1'],
      ['beta', 1, 2, 'a1'],
    ]);
  });

  it('preserves checked state of original todo item when prepending unchecked todos at offset 0', async () => {
    const h = createListPasteHarness(
      [{ id: 'todo-1', flavour: 'todo', text: 'done item', props: { checked: 1 } }],
      { targetBlockId: 'todo-1', startOffset: 0 },
    );
    cleanups.push(h.cleanup);

    await h.pasteSnapshot([
      editableSnapshot('todo', 'T1', { checked: 0 }),
      editableSnapshot('todo', 'T2', { checked: 0 }),
    ]);

    const blocks = h.describeBlocks();
    expect(blocks.map(b => [b.flavour, b.text, b.props['checked']])).toEqual([
      ['todo', 'T1', 0],
      ['todo', 'T2', 0],
      ['todo', 'done item', 1],
    ]);
    expect(blocks[2].id).toBe('todo-1');
  });

  it('prepends cross-type blocks at offset 0 without leaving an empty ghost list item', async () => {
    const h = createListPasteHarness(
      [
        { id: 'item-1', flavour: 'ordered', text: 'A', props: { order: 0 } },
        { id: 'item-2', flavour: 'ordered', text: 'beta', props: { order: 1 } },
      ],
      { targetBlockId: 'item-2', startOffset: 0 },
    );
    cleanups.push(h.cleanup);

    await h.pasteSnapshot([
      editableSnapshot('bullet', 'B1'),
      editableSnapshot('bullet', 'B2'),
    ]);
    await waitForAutoOrder();

    const blocks = h.describeBlocks();
    expect(blocks.map(b => [b.flavour, b.text])).toEqual([
      ['ordered', 'A'],
      ['bullet', 'B1'],
      ['bullet', 'B2'],
      ['ordered', 'beta'],
    ]);
    expect(blocks[3].id).toBe('item-2');
  });

  it('still merges a single compatible block inline at offset 0', async () => {
    const h = createListPasteHarness(
      [{ id: 'item-1', flavour: 'ordered', text: 'beta', props: { order: 0 } }],
      { targetBlockId: 'item-1', startOffset: 0 },
    );
    cleanups.push(h.cleanup);

    await h.pasteSnapshot([editableSnapshot('ordered', 'prefix-')]);

    expect(h.describeBlocks().map(b => [b.flavour, b.text])).toEqual([
      ['ordered', 'prefix-beta'],
    ]);
  });

  it('preserves ordered flavour and strips explicit start when splitting mid-item', async () => {
    const h = createListPasteHarness(
      [
        { id: 'item-1', flavour: 'ordered', text: 'headtail', props: { order: 4, start: 5, ms: 'a2' } },
        { id: 'item-2', flavour: 'ordered', text: 'next', props: { order: 5, ms: 'a2' } },
      ],
      { targetBlockId: 'item-1', startOffset: 4 },
    );
    cleanups.push(h.cleanup);

    await h.pasteSnapshot([
      editableSnapshot('ordered', 'P1', { order: 0 }),
      editableSnapshot('ordered', 'P2', { order: 1 }),
    ]);
    await waitForAutoOrder();

    const blocks = h.describeBlocks();
    expect(blocks.map(b => [b.flavour, b.text, b.props['order'], b.props['ms'], b.props['start']])).toEqual([
      ['ordered', 'headP1', 4, 'a2', 5],
      ['ordered', 'P2', 5, 'a2', undefined],
      ['ordered', 'tail', 6, 'a2', undefined],
      ['ordered', 'next', 7, 'a2', undefined],
    ]);
  });

  it('preserves bullet, todo (unchecked tail), and blockquote flavours when splitting mid-item', async () => {
    for (const [flavour, initialProps, expectedTailProp] of [
      ['bullet', { depth: 1 }, undefined],
      ['todo', { depth: 1, checked: 1 }, 0],
      ['blockquote', { depth: 0 }, undefined],
    ] as const) {
      const h = createListPasteHarness(
        [{ id: 'b1', flavour, text: 'headtail', props: { ...initialProps } }],
        { targetBlockId: 'b1', startOffset: 4 },
      );
      cleanups.push(h.cleanup);

      await h.pasteSnapshot([
        editableSnapshot(flavour, 'P1'),
        editableSnapshot(flavour, 'P2'),
      ]);

      const blocks = h.describeBlocks();
      expect(blocks.map(b => [b.flavour, b.text, b.props['depth']])).toEqual([
        [flavour, 'headP1', initialProps.depth],
        [flavour, 'P2', initialProps.depth],
        [flavour, 'tail', initialProps.depth],
      ]);
      if (flavour === 'todo') {
        expect(blocks[2].props['checked']).toBe(expectedTailProp);
      }
    }
  });

  it('preserves ordered tail flavour when replacing a partial prefix range inside an item', async () => {
    const h = createListPasteHarness(
      [{ id: 'item-1', flavour: 'ordered', text: 'headtail', props: { order: 0 } }],
      { targetBlockId: 'item-1', startOffset: 0, endOffset: 4 },
    );
    cleanups.push(h.cleanup);

    await h.pasteSnapshot([
      editableSnapshot('ordered', 'P1'),
      editableSnapshot('ordered', 'P2'),
    ]);
    await waitForAutoOrder();

    expect(h.describeBlocks().map(b => [b.flavour, b.text, b.props['order']])).toEqual([
      ['ordered', 'P1', 0],
      ['ordered', 'P2', 1],
      ['ordered', 'tail', 2],
    ]);
  });

  it('stays idempotent across PasteFormatSelector plain-text / rich switches after offset-0 and mid-item paste', async () => {
    const h = createListPasteHarness(
      [
        { id: 'item-1', flavour: 'ordered', text: 'A', props: { order: 0 } },
        { id: 'item-2', flavour: 'ordered', text: 'beta', props: { order: 1 } },
      ],
      { targetBlockId: 'item-2', startOffset: 0 },
    );
    cleanups.push(h.cleanup);

    await h.pasteSnapshot(
      [
        editableSnapshot('ordered', 'P1', { order: 0 }),
        editableSnapshot('ordered', 'P2', { order: 1 }),
      ],
      { plainText: '1. P1\n2. P2' },
    );
    await waitForAutoOrder();

    const completed = h.events[h.events.length - 1]!;
    expect(completed.region).toBeTruthy();

    const plainOption: ClipboardPasteOption = {
      type: 'plain-text',
      label: '纯文本',
      payload: { kind: 'text', text: '1. P1\n2. P2' },
    };
    const richOption: ClipboardPasteOption = {
      type: 'html',
      label: '保留格式',
      payload: { kind: 'snapshot', snapshot: completed.htmlSnapshot! },
    };

    const toPlain = await h.manager.replacePasteRegion(completed.region!, plainOption, true);
    expect(toPlain?.region).toBeTruthy();
    expect(h.live.get('item-2').flavour).toBe('ordered');
    expect(h.live.get('item-2').yText.toString()).toBe('beta');

    const backToRich = await h.manager.replacePasteRegion(toPlain!.region!, richOption, true);
    expect(backToRich?.region).toBeTruthy();
    await waitForAutoOrder();

    expect(h.describeBlocks().map(b => [b.flavour, b.text, b.props['order']])).toEqual([
      ['ordered', 'A', 0],
      ['ordered', 'P1', 1],
      ['ordered', 'P2', 2],
      ['ordered', 'beta', 3],
    ]);
    expect(h.order[3]).toBe('item-2');
  });

  it('supports direct applyPasteOption at offset 0 and mid-item without flattening ordered items', async () => {
    const hHead = createListPasteHarness(
      [{ id: 'item-1', flavour: 'ordered', text: 'beta', props: { order: 0 } }],
      { targetBlockId: 'item-1', startOffset: 0 },
    );
    cleanups.push(hHead.cleanup);

    const headResult = await hHead.manager.applyPasteOption(
      {
        type: 'html',
        label: '保留格式',
        payload: {
          kind: 'snapshot',
          snapshot: rootSnapshot([
            editableSnapshot('ordered', 'P1'),
            editableSnapshot('ordered', 'P2'),
          ]),
        },
      },
      hHead.selection,
    );
    await waitForAutoOrder();

    expect(headResult?.region).toBeTruthy();
    expect(hHead.describeBlocks().map(b => [b.flavour, b.text, b.props['order']])).toEqual([
      ['ordered', 'P1', 0],
      ['ordered', 'P2', 1],
      ['ordered', 'beta', 2],
    ]);

    const hMid = createListPasteHarness(
      [{ id: 'item-1', flavour: 'ordered', text: 'headtail', props: { order: 0 } }],
      { targetBlockId: 'item-1', startOffset: 4 },
    );
    cleanups.push(hMid.cleanup);

    await hMid.manager.applyPasteOption(
      {
        type: 'html',
        label: '保留格式',
        payload: {
          kind: 'snapshot',
          snapshot: rootSnapshot([
            editableSnapshot('ordered', 'P1'),
            editableSnapshot('ordered', 'P2'),
          ]),
        },
      },
      hMid.selection,
    );
    await waitForAutoOrder();

    expect(hMid.describeBlocks().map(b => [b.flavour, b.text, b.props['order']])).toEqual([
      ['ordered', 'headP1', 0],
      ['ordered', 'P2', 1],
      ['ordered', 'tail', 2],
    ]);
  });

  it('tracks offset-0 paste as block-insert without fake block-split in revision mode, and preserves ordered flavour on mid-item block-split', async () => {
    const hHead = createListPasteHarness(
      [{ id: 'item-1', flavour: 'ordered', text: 'beta', props: { order: 0 } }],
      { targetBlockId: 'item-1', startOffset: 0, revisionTracking: true },
    );
    cleanups.push(hHead.cleanup);

    await hHead.pasteSnapshot([
      editableSnapshot('ordered', 'P1'),
      editableSnapshot('ordered', 'P2'),
    ]);

    expect(hHead.revisionHooks!.runInGroup).toHaveBeenCalledTimes(1);
    expect(hHead.revisionHooks!.prepareBlockSplitTextRevisions).not.toHaveBeenCalled();
    expect(hHead.revisionHooks!.recordBoundary).not.toHaveBeenCalled();
    expect(hHead.describeBlocks().map(b => [b.id === 'item-1' ? 'item-1' : 'new', b.flavour, b.text])).toEqual([
      ['new', 'ordered', 'P1'],
      ['new', 'ordered', 'P2'],
      ['item-1', 'ordered', 'beta'],
    ]);

    const hMid = createListPasteHarness(
      [{ id: 'item-1', flavour: 'ordered', text: 'headtail', props: { order: 4, start: 5, ms: 'a2' } }],
      { targetBlockId: 'item-1', startOffset: 4, revisionTracking: true },
    );
    cleanups.push(hMid.cleanup);

    await hMid.pasteSnapshot([
      editableSnapshot('ordered', 'P1'),
      editableSnapshot('ordered', 'P2'),
    ]);

    expect(hMid.revisionHooks!.prepareBlockSplitTextRevisions).toHaveBeenCalledWith('item-1', 4);
    expect(hMid.revisionHooks!.recordBoundary).toHaveBeenCalledWith(
      'block-split',
      'root',
      'item-1',
      hMid.order[2],
    );
    expect(hMid.describeBlocks().map(b => [b.flavour, b.text, b.props['ms'], b.props['start']])).toEqual([
      ['ordered', 'headP1', 'a2', 5],
      ['ordered', 'P2', undefined, undefined],
      ['ordered', 'tail', 'a2', undefined],
    ]);
  });

  it('空段落粘贴单段或多段固定行距快照时首段继承 lhf（且互斥清理 lh），非空段落粘贴不覆盖目标行距', async () => {
    const hSingle = createListPasteHarness(
      [{ id: 'empty-1', flavour: 'paragraph', text: '', props: { lh: 1.5 } }],
      { targetBlockId: 'empty-1', startOffset: 0 },
    );
    cleanups.push(hSingle.cleanup);
    await hSingle.pasteSnapshot([editableSnapshot('paragraph', '固定行距正文', { lhf: 28 })]);
    expect(hSingle.describeBlocks().map(b => [b.text, b.props['lhf'], b.props['lh']])).toEqual([
      ['固定行距正文', 28, undefined],
    ]);

    const hMulti = createListPasteHarness(
      [{ id: 'empty-2', flavour: 'paragraph', text: '' }],
      { targetBlockId: 'empty-2', startOffset: 0 },
    );
    cleanups.push(hMulti.cleanup);
    await hMulti.pasteSnapshot([
      editableSnapshot('paragraph', '第一段', { lhf: 28 }),
      editableSnapshot('paragraph', '第二段', { lhf: 20 }),
    ]);
    expect(hMulti.describeBlocks().map(b => [b.text, b.props['lhf']])).toEqual([
      ['第一段', 28],
      ['第二段', 20],
    ]);

    const hNonEmpty = createListPasteHarness(
      [{ id: 'body-1', flavour: 'paragraph', text: '已有正文', props: { lh: 1.5 } }],
      { targetBlockId: 'body-1', startOffset: 2 },
    );
    cleanups.push(hNonEmpty.cleanup);
    await hNonEmpty.pasteSnapshot([editableSnapshot('paragraph', '插入', { lhf: 28 })]);
    expect(hNonEmpty.describeBlocks().map(b => [b.text, b.props['lhf'], b.props['lh']])).toEqual([
      ['已有插入正文', undefined, 1.5],
    ]);

    const hReverse = createListPasteHarness(
      [{ id: 'empty-3', flavour: 'paragraph', text: '', props: { lhf: 28 } }],
      { targetBlockId: 'empty-3', startOffset: 0 },
    );
    cleanups.push(hReverse.cleanup);
    await hReverse.pasteSnapshot([editableSnapshot('paragraph', '倍数行距正文', { lh: 1.5 })]);
    expect(hReverse.describeBlocks().map(b => [b.text, b.props['lh'], b.props['lhf']])).toEqual([
      ['倍数行距正文', 1.5, undefined],
    ]);
  });
});
