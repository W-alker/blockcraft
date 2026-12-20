import type { MockedObject } from "vitest";
import { nextTick } from '../../../global';
import { SelectionHistoryRestorer, SelectionHistoryRestoreHost } from './history-restorer';
import { RelativeSelectionBookmark } from './relative-bookmark';
import { SelectionSurfaceAdapter } from './surface-adapter';
import { ISelectionJSON } from './types';

const selected = (blockId: string): ISelectionJSON => ({
    anchor: { type: 'selected', blockId },
    head: { type: 'selected', blockId },
    commonParent: blockId,
});

const bookmark = (selection: ISelectionJSON): RelativeSelectionBookmark => ({
    anchor: selection.anchor.type === 'selected'
        ? { type: 'selected', blockId: selection.anchor.blockId }
        : { type: 'table-cell', blockId: selection.anchor.blockId, tableId: selection.anchor.tableId! },
    head: selection.head.type === 'selected'
        ? { type: 'selected', blockId: selection.head.blockId }
        : { type: 'table-cell', blockId: selection.head.blockId, tableId: selection.head.tableId! },
    source: selection,
    dependencyBlockIds: new Set([selection.anchor.blockId, selection.head.blockId]),
    structuralPositions: [],
});

const waitFrames = async (count: number) => {
    for (let i = 0; i < count; i++) {
        await new Promise<void>(resolve => requestAnimationFrame(() => resolve()));
    }
};

describe('SelectionHistoryRestorer', () => {
    let blocks: Record<string, any>;
    let doc: any;
    let host: MockedObject<SelectionHistoryRestoreHost>;
    let surface: any;
    let restorer: SelectionHistoryRestorer;

    beforeEach(() => {
        vi.spyOn(window, 'requestAnimationFrame').mockImplementation((callback: FrameRequestCallback) => {
            return window.setTimeout(() => callback(performance.now()), 0);
        });
        blocks = {
            first: { id: 'first' },
            second: { id: 'second' },
            late: { id: 'late' },
        };
        doc = {
            getBlockById: (id: string) => {
                const block = blocks[id];
                if (!block)
                    throw new Error(`Block not found: ${id}`);
                return block;
            },
        };
        host = {
            replay: vi.fn().mockName("SelectionHistoryRestoreHost.replay"),
            readModelSelection: vi.fn().mockName("SelectionHistoryRestoreHost.readModelSelection"),
            readDomSelection: vi.fn().mockName("SelectionHistoryRestoreHost.readDomSelection"),
            isProjectionPending: vi.fn().mockName("SelectionHistoryRestoreHost.isProjectionPending"),
            isSelectionVisible: vi.fn().mockName("SelectionHistoryRestoreHost.isSelectionVisible"),
            ensureViewMounted: vi.fn().mockName("SelectionHistoryRestoreHost.ensureViewMounted"),
            scrollToBlock: vi.fn().mockName("SelectionHistoryRestoreHost.scrollToBlock"),
            scrollSelectionIntoView: vi.fn().mockName("SelectionHistoryRestoreHost.scrollSelectionIntoView")
        };
        surface = {
            focusEditingHost: vi.fn().mockName("SelectionSurfaceAdapter.focusEditingHost"),
            hasEditorFocus: vi.fn().mockName("SelectionSurfaceAdapter.hasEditorFocus"),
            isRootConnected: vi.fn().mockName("SelectionSurfaceAdapter.isRootConnected"),
            requestFrame: vi.fn().mockName("SelectionSurfaceAdapter.requestFrame"),
            cancelFrame: vi.fn().mockName("SelectionSurfaceAdapter.cancelFrame")
        };
        surface.hasEditorFocus.mockReturnValue(true);
        surface.isRootConnected.mockReturnValue(true);
        host.isProjectionPending.mockReturnValue(false);
        host.readModelSelection.mockReturnValue(null);
        host.readDomSelection.mockReturnValue(null);
        host.isSelectionVisible.mockReturnValue(false);
        host.ensureViewMounted.mockImplementation(() => {
        });
        host.scrollToBlock.mockReturnValue(false);
        surface.requestFrame.mockImplementation((callback: FrameRequestCallback) => requestAnimationFrame(callback));
        surface.cancelFrame.mockImplementation((frame: number) => cancelAnimationFrame(frame));
        host.replay.mockImplementation((selection: ISelectionJSON | null) => {
            host.readModelSelection.mockReturnValue(selection);
            host.readDomSelection.mockReturnValue(selection);
        });
        restorer = new SelectionHistoryRestorer(doc, host, surface as any);
    });

    afterEach(() => restorer.destroy());

    it('restores an already resolvable bookmark synchronously for the next history capture', async () => {
        const expected = selected('first');

        restorer.restore(bookmark(expected));

        expect(surface.focusEditingHost).toHaveBeenCalledWith('first');
        expect(host.replay).toHaveBeenCalledTimes(1);
        expect(host.replay).toHaveBeenCalledWith(expected);
        expect(host.readModelSelection()).toEqual(expected);
        await nextTick();
        expect(host.replay).toHaveBeenCalledTimes(1);
        expect(host.replay).toHaveBeenCalledWith(expected);
        expect(host.scrollToBlock).toHaveBeenCalledTimes(1);
        expect(host.scrollToBlock).toHaveBeenCalledWith('first');
        expect(host.scrollSelectionIntoView).toHaveBeenCalledTimes(1);
    });

    it('retries until a restored block component becomes available', async () => {
        const expected = selected('late');
        let mounted = false;
        doc.getBlockById = (id: string) => {
            if (id !== 'late' || !mounted)
                throw new Error('not mounted yet');
            return blocks['late'];
        };

        restorer.restore(bookmark(expected));
        await nextTick();
        expect(host.replay).not.toHaveBeenCalled();
        mounted = true;
        await waitFrames(1);

        expect(host.replay).toHaveBeenCalledWith(expected);
    });

    it('mounts bookmark endpoints before resolving an evicted selection', async () => {
        const expected = selected('late');
        let mounted = false;
        doc.getBlockById = (id: string) => {
            if (id !== 'late' || !mounted)
                throw new Error('view is not mounted');
            return blocks['late'];
        };
        host.ensureViewMounted.mockImplementation(() => {
            mounted = true;
        });

        restorer.restore(bookmark(expected));
        await nextTick();

        expect(host.ensureViewMounted).toHaveBeenCalledTimes(1);

        expect(host.ensureViewMounted).toHaveBeenCalledWith(['late']);
        expect(host.replay).toHaveBeenCalledTimes(1);
        expect(host.replay).toHaveBeenCalledWith(expected);
    });

    it('does not restart replay while the matching DOM projection is pending', async () => {
        const expected = selected('first');
        host.isProjectionPending.mockReturnValue(true);
        host.replay.mockImplementation((selection: ISelectionJSON | null) => {
            host.readModelSelection.mockReturnValue(selection);
            host.readDomSelection.mockReturnValue(null);
        });

        restorer.restore(bookmark(expected));
        await nextTick();
        await waitFrames(2);

        expect(host.replay).toHaveBeenCalledTimes(1);

        expect(host.replay).toHaveBeenCalledWith(expected);

        host.isProjectionPending.mockReturnValue(false);
        host.readDomSelection.mockReturnValue(expected);
        await waitFrames(1);

        expect(host.replay).toHaveBeenCalledTimes(1);
    });

    it('reprojects when focus is dropped after the first replay', async () => {
        const expected = selected('first');
        let replayCount = 0;
        host.replay.mockImplementation((selection: ISelectionJSON | null) => {
            host.readModelSelection.mockReturnValue(selection);
            host.readDomSelection.mockReturnValue(selection);
            replayCount += selection ? 1 : 0;
            surface.hasEditorFocus.mockReturnValue(replayCount > 1);
        });

        restorer.restore(bookmark(expected));
        await nextTick();
        await waitFrames(2);

        expect(replayCount).toBe(2);
    });

    it('reprojects when the DOM selection does not match the model selection', async () => {
        const expected = selected('first');
        const stale = selected('second');
        let replayCount = 0;
        host.replay.mockImplementation((selection: ISelectionJSON | null) => {
            host.readModelSelection.mockReturnValue(selection);
            host.readDomSelection.mockReturnValue(replayCount++ === 0 ? stale : selection);
        });

        restorer.restore(bookmark(expected));
        await nextTick();
        await waitFrames(2);

        expect(host.replay).toHaveBeenCalledTimes(2);
    });

    it('does not steal a newer model selection during a delayed verification frame', async () => {
        const expected = selected('first');
        const newer = selected('second');

        restorer.restore(bookmark(expected));
        await nextTick();
        host.readModelSelection.mockReturnValue(newer);
        host.readDomSelection.mockReturnValue(newer);
        await waitFrames(2);

        expect(host.replay).toHaveBeenCalledTimes(1);

        expect(host.replay).toHaveBeenCalledWith(expected);
    });

    it('keeps only the newest history verification after consecutive synchronous restores', async () => {
        restorer.restore(bookmark(selected('first')));
        restorer.restore(bookmark(selected('second')));

        await nextTick();
        await waitFrames(2);

        expect(host.replay).toHaveBeenCalledTimes(2);
        expect(host.replay).toHaveBeenCalledWith(selected('second'));
        expect(host.readModelSelection()).toEqual(selected('second'));
    });

    it('does not replay an unresolved bookmark over a newer selection before its first task', async () => {
        delete blocks['late'];
        restorer.restore(bookmark(selected('late')));
        const newer = selected('second');
        host.readModelSelection.mockReturnValue(newer);
        host.readDomSelection.mockReturnValue(newer);
        blocks['late'] = { id: 'late' };

        await nextTick();
        await waitFrames(2);

        expect(host.replay).not.toHaveBeenCalled();
        expect(host.ensureViewMounted).not.toHaveBeenCalled();
        expect(host.readModelSelection()).toEqual(newer);
    });

    it('does not clear or replace a newer selection during an unresolved mount retry', async () => {
        delete blocks['late'];
        restorer.restore(bookmark(selected('late')));
        await nextTick();
        const newer = selected('second');
        host.readModelSelection.mockReturnValue(newer);
        host.readDomSelection.mockReturnValue(newer);
        blocks['late'] = { id: 'late' };

        await waitFrames(4);

        expect(host.replay).not.toHaveBeenCalled();
        expect(host.readModelSelection()).toEqual(newer);
    });

    it('does not retry a failed projection after a newer model selection', async () => {
        host.replay.mockImplementation(() => {
            throw new Error('view is rebuilding');
        });
        restorer.restore(bookmark(selected('first')));
        const newer = selected('second');
        host.readModelSelection.mockReturnValue(newer);
        host.readDomSelection.mockReturnValue(newer);

        await waitFrames(4);

        expect(host.replay).toHaveBeenCalledTimes(1);

        expect(host.replay).toHaveBeenCalledWith(selected('first'));
        expect(host.readModelSelection()).toEqual(newer);
    });

    it('a newer resolved restore supersedes an unresolved initial task', async () => {
        delete blocks['late'];
        restorer.restore(bookmark(selected('late')));
        restorer.restore(bookmark(selected('second')));
        blocks['late'] = { id: 'late' };

        await nextTick();
        await waitFrames(2);

        expect(host.replay).toHaveBeenCalledTimes(1);

        expect(host.replay).toHaveBeenCalledWith(selected('second'));
    });

    it('restores a genuinely empty bookmark synchronously and cancels prior work', async () => {
        restorer.restore(bookmark(selected('first')));
        restorer.restore(null);

        expect(vi.mocked(host.replay).mock.calls).toEqual([[selected('first')], [null]]);
        expect(host.readModelSelection()).toBeNull();
        await nextTick();
        await waitFrames(2);
        expect(host.replay).toHaveBeenCalledTimes(2);
        expect(host.readModelSelection()).toBeNull();
    });

    it('an empty bookmark cancels an unresolved initial task', async () => {
        delete blocks['late'];
        restorer.restore(bookmark(selected('late')));
        restorer.restore(null);
        blocks['late'] = { id: 'late' };

        await nextTick();
        await waitFrames(2);

        expect(host.replay).toHaveBeenCalledTimes(1);

        expect(host.replay).toHaveBeenCalledWith(null);
    });

    it('destroy cancels unresolved work without clearing a newer selection', async () => {
        delete blocks['late'];
        restorer.restore(bookmark(selected('late')));
        restorer.destroy();
        const newer = selected('second');
        host.readModelSelection.mockReturnValue(newer);
        blocks['late'] = { id: 'late' };

        await nextTick();
        await waitFrames(2);

        expect(host.replay).not.toHaveBeenCalled();
        expect(host.readModelSelection()).toEqual(newer);
    });

    it('ignores new restore requests after destruction', () => {
        restorer.destroy();
        restorer.restore(bookmark(selected('first')));
        restorer.restore(null);

        expect(host.replay).not.toHaveBeenCalled();
        expect(surface.focusEditingHost).not.toHaveBeenCalled();
    });

    it('fails closed when the bookmark can no longer resolve', async () => {
        const missing = selected('missing');

        restorer.restore(bookmark(missing));
        await nextTick();
        await waitFrames(3);

        expect(host.replay).toHaveBeenCalledTimes(1);

        expect(host.replay).toHaveBeenCalledWith(null);
        expect(host.readDomSelection).not.toHaveBeenCalled();
    });

    it('does not require a native DOM selection for table-cell history', async () => {
        const tableSelection: ISelectionJSON = {
            anchor: { type: 'table-cell', blockId: 'cell-2', tableId: 'table' },
            head: { type: 'table-cell', blockId: 'cell-1', tableId: 'table' },
            commonParent: 'table',
        };
        blocks['table'] = { id: 'table', childrenIds: ['cell-1', 'cell-2'] };
        blocks['cell-1'] = { id: 'cell-1', parentId: 'table' };
        blocks['cell-2'] = { id: 'cell-2', parentId: 'table' };

        restorer.restore(bookmark(tableSelection));
        await nextTick();
        await waitFrames(1);

        expect(host.replay).toHaveBeenCalledWith(tableSelection);
        expect(host.readDomSelection).not.toHaveBeenCalled();
    });

    it('delegates viewport placement to virtual block navigation only once', async () => {
        const expected = selected('first');
        host.scrollToBlock.mockReturnValue(true);
        let replayCount = 0;
        host.replay.mockImplementation((selection: ISelectionJSON | null) => {
            host.readModelSelection.mockReturnValue(selection);
            host.readDomSelection.mockReturnValue(replayCount++ === 0 ? selected('second') : selection);
        });

        restorer.restore(bookmark(expected));
        await nextTick();
        await waitFrames(2);

        expect(host.scrollToBlock).toHaveBeenCalledTimes(1);

        expect(host.scrollToBlock).toHaveBeenCalledWith('first');
        expect(host.scrollSelectionIntoView).not.toHaveBeenCalled();
        expect(host.replay).toHaveBeenCalledTimes(2);
    });

    it('keeps the viewport stable when the restored selection was already visible', async () => {
        const expected = selected('first');
        const callOrder: string[] = [];
        host.isSelectionVisible.mockImplementation(() => {
            callOrder.push('visibility');
            return true;
        });
        host.replay.mockImplementation((selection: ISelectionJSON | null) => {
            callOrder.push('replay');
            host.readModelSelection.mockReturnValue(selection);
            host.readDomSelection.mockReturnValue(selection);
        });

        restorer.restore(bookmark(expected));
        await nextTick();

        expect(host.isSelectionVisible).toHaveBeenCalledTimes(1);

        expect(host.isSelectionVisible).toHaveBeenCalledWith(expected);
        expect(host.replay).toHaveBeenCalledTimes(1);
        expect(host.replay).toHaveBeenCalledWith(expected);
        expect(callOrder.slice(0, 2)).toEqual(['visibility', 'replay']);
        expect(host.scrollToBlock).not.toHaveBeenCalled();
        expect(host.scrollSelectionIntoView).not.toHaveBeenCalled();
    });

    it('skips viewport reveal and block navigation when reveal is explicitly disabled', async () => {
        const expected = selected('first');
        host.isSelectionVisible.mockReturnValue(false);
        host.scrollToBlock.mockReturnValue(true);

        restorer.restore(bookmark(expected), { reveal: false });
        await nextTick();

        expect(host.replay).toHaveBeenCalledTimes(1);

        expect(host.replay).toHaveBeenCalledWith(expected);
        expect(host.isSelectionVisible).not.toHaveBeenCalled();
        expect(host.scrollToBlock).not.toHaveBeenCalled();
        expect(host.scrollSelectionIntoView).not.toHaveBeenCalled();
    });

    it('tracks isRestorePending across async mount resolution and clears it on cancel', async () => {
        delete blocks['late'];
        const expected = selected('late');
        host.ensureViewMounted.mockImplementation(() => {
            blocks['late'] = { id: 'late' };
        });

        restorer.restore(bookmark(expected));
        expect(restorer.isRestorePending).toBe(true);

        await nextTick();
        expect(restorer.isRestorePending).toBe(false);
        expect(host.replay).toHaveBeenCalledTimes(1);
        expect(host.replay).toHaveBeenCalledWith(expected);

        delete blocks['late'];
        host.replay.mockClear();
        restorer.restore(bookmark(expected));
        expect(restorer.isRestorePending).toBe(true);
        restorer.cancel();
        expect(restorer.isRestorePending).toBe(false);

        await nextTick();
        expect(host.replay).not.toHaveBeenCalled();
    });
});
