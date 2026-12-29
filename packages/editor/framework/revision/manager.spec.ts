import * as Y from 'yjs';
import { BlockNodeType, DeltaInsert, IBlockSnapshot, NativeBlockModel, YBlock, native2YBlock, } from '../block-std';
import { DocumentRevisionManager } from './manager';
import { RevisionActorRequiredError, RevisionConflictError, RevisionOverlapError, } from './errors';
import { setAttributes } from '../block-std/inline/setAttributes';
import { EmbedBlot } from '../block-std/inline/blot';
import { subscribeRevisionPresentationChange } from './presentation-change';

const ROOT_ID = 'root';
const FIRST_ID = 'p1';
const SECOND_ID = 'p2';

describe('DocumentRevisionManager', () => {
    it('emits an empty review state when undo removes a still-mounted inserted batch, and restores it on redo', async () => {
        const harness = createHarness('original', 'keep');
        const insertedId = 'ai-inserted';
        const refresh = vi.fn().mockName('refresh').mockImplementation(() => {
            if (!harness.doc.yBlockMap.has(insertedId))
                throw new Error('Block not found');
        });
        harness.doc.vm.get = (id: string) => id === insertedId
            ? { instance: { applyReadonlyViewState: refresh } } : undefined;
        const changes: string[] = [];
        const subscription = harness.manager.change$.subscribe(change => changes.push(change.kind));
        harness.yDoc.transact(() => {
            harness.doc.yBlockMap.set(insertedId, editableYBlock(insertedId, 'material'));
            const children = harness.doc.yBlockMap.get(ROOT_ID).get('children') as Y.Array<string>;
            children.push([insertedId]);
            harness.manager.recordBlockInsertion([insertedId], ROOT_ID);
        });
        await Promise.resolve();
        expect(harness.manager.state$.value.revisions.length).toBe(1);
        refresh.mockClear();
        changes.length = 0;

        expect(() => harness.undo()).not.toThrow();
        await Promise.resolve();
        expect(harness.doc.yBlockMap.has(insertedId)).toBe(false);
        expect(refresh).not.toHaveBeenCalled();
        expect(harness.manager.list()).toEqual([]);
        expect(harness.manager.state$.value.revisions).toEqual([]);
        expect(changes).toContain('records');
        expect(harness.text(FIRST_ID)).toBe('original');
        expect(harness.text(SECOND_ID)).toBe('keep');

        expect(() => harness.redo()).not.toThrow();
        await Promise.resolve();
        expect(harness.text(insertedId)).toBe('material');
        expect(harness.manager.state$.value.revisions.length).toBe(1);
        expect(refresh).toHaveBeenCalled();
        subscription.unsubscribe();
    });

    for (const decision of ['reject-insert', 'accept-delete'] as const) {
        it(`refreshes surviving views and emits state after ${decision} removes a still-mounted block`, async () => {
            const harness = createHarness('abc', 'keep');
            const removedRefresh = vi.fn().mockName('removedRefresh').mockImplementation(() => {
                if (!harness.doc.yBlockMap.has(FIRST_ID))
                    throw new Error('Block not found');
            });
            const survivingRefresh = vi.fn().mockName('survivingRefresh');
            harness.doc.vm.get = (id: string) => ({ instance: {
                    applyReadonlyViewState: id === FIRST_ID ? removedRefresh : survivingRefresh,
                } });
            const changes: string[] = [];
            const subscription = harness.manager.change$.subscribe(change => changes.push(change.kind));
            const revision = decision === 'reject-insert'
                ? harness.manager.recordBlockInsertion([FIRST_ID], ROOT_ID)!
                : harness.manager.recordBlockDeletion([FIRST_ID], ROOT_ID)!;
            removedRefresh.mockClear();
            expect(() => decision === 'reject-insert'
                ? harness.manager.reject(revision) : harness.manager.accept(revision)).not.toThrow();
            await Promise.resolve();
            expect(harness.doc.yBlockMap.has(FIRST_ID)).toBe(false);
            expect(removedRefresh).not.toHaveBeenCalled();
            expect(survivingRefresh).not.toHaveBeenCalled();
            expect(harness.manager.list()).toEqual([]);
            expect(harness.manager.state$.value.revisions).toEqual([]);
            expect(changes).toContain('records');
            expect(harness.text(SECOND_ID)).toBe('keep');
            harness.manager.insertText(SECOND_ID, 4, '!');
            expect(survivingRefresh).toHaveBeenCalled();
            expect(harness.text(SECOND_ID)).toBe('keep!');
            subscription.unsubscribe();
        });
    }

    it('requires an explicit actor before tracking is enabled', () => {
        const harness = createHarness('abc', '', false);
        expect(() => harness.manager.setMode('track'))
            .toThrowError(RevisionActorRequiredError);
    });

    it('records a scoped revision Diff without enabling global tracking', () => {
        const harness = createHarness('abc', '', false);
        harness.manager.setActor({ actorId: 'reviewer', displayName: 'Reviewer' });
        const modeChanges: string[] = [];
        const subscription = harness.manager.mode$.subscribe(mode => modeChanges.push(mode));

        harness.manager.runAsRevision({ actorId: 'blockcraft-agent', displayName: 'BlockCraft AI' }, () => {
            expect(harness.manager.isTracking).toBe(true);
            expect(harness.manager.currentActor?.actorId).toBe('blockcraft-agent');
            harness.manager.runInGroup(() => {
                harness.manager.replaceText(FIRST_ID, 1, 1, 'X');
            });
        }, { groupId: 'agent-diff' });

        expect(harness.manager.mode).toBe('off');
        expect(harness.manager.isTracking).toBe(false);
        expect(harness.manager.currentActor?.actorId).toBe('reviewer');
        expect(modeChanges).toEqual(['off']);
        expect(harness.manager.listGroup('agent-diff').map(item => item.actor.actorId))
            .toEqual(['blockcraft-agent', 'blockcraft-agent']);
        expect(snapshotText(harness.manager.projectFinalSnapshot(), FIRST_ID)).toBe('aXc');
        subscription.unsubscribe();
    });

    it('restores scoped revision state when the mutation throws', () => {
        const harness = createHarness('abc', '', false);
        expect(() => harness.manager.runAsRevision({ actorId: 'blockcraft-agent' }, () => {
            throw new Error('boom');
        })).toThrowError('boom');

        expect(harness.manager.mode).toBe('off');
        expect(harness.manager.isTracking).toBe(false);
        expect(harness.manager.currentActor).toBeNull();
    });

    it('materializes inline decisions and removes their revision records', () => {
        const harness = createHarness('abc', '');
        const insertId = harness.manager.insertText(FIRST_ID, 1, 'X')!;
        const deleteId = harness.manager.deleteText(FIRST_ID, 3, 1)!;

        expect(harness.text(FIRST_ID)).toBe('aXbc');
        expect(snapshotText(harness.manager.projectFinalSnapshot(), FIRST_ID)).toBe('aXb');
        const inserted = harness.manager.projectInlineDeltas(FIRST_ID, [{ insert: 'aXbc' }])
            .find(operation => operation.insert === 'X');
        const revisionElement = document.createElement('c-element');
        setAttributes(revisionElement, inserted?.attributes ?? {});
        expect(revisionElement.getAttribute('data-bc-revision-kind')).toBe('insert');
        expect(revisionElement.getAttribute('data-bc-revision-state')).toBe('pending');

        harness.manager.accept(insertId);
        harness.manager.reject(deleteId);
        expect(harness.manager.list()).toEqual([]);
        expect(harness.text(FIRST_ID)).toBe('aXbc');
        expect(snapshotText(harness.manager.projectFinalSnapshot(), FIRST_ID)).toBe('aXbc');
        const decidedProjection = harness.manager.projectInlineDeltas(FIRST_ID, [{ insert: 'aXbc' }]);
        expect(decidedProjection.every(operation => operation.attributes?.['a:data-bc-revision-ids'] === undefined &&
            operation.attributes?.['a:data-bc-revision-state'] === undefined)).toBe(true);

        expect(() => harness.manager.reject(insertId)).toThrowError(/修订不存在/);
    });

    it('restores canonical content and pending records when a decision is undone', () => {
        const harness = createHarness('abc', '');
        const deletionId = harness.manager.deleteText(FIRST_ID, 1, 1)!;
        harness.clearUndo();

        harness.manager.accept(deletionId);
        expect(harness.text(FIRST_ID)).toBe('ac');
        expect(harness.manager.list()).toEqual([]);

        harness.undo();
        expect(harness.text(FIRST_ID)).toBe('abc');
        expect(harness.manager.get(deletionId).status).toBe('pending');
    });

    it('materializes a block decision and removes its review presentation', () => {
        const harness = createHarness('first', 'second');
        const deletionId = harness.manager.recordBlockDeletion([FIRST_ID], ROOT_ID)!;

        expect(harness.manager.getBlockPresentation(FIRST_ID)).toEqual({
            revisionIds: [deletionId],
            kind: 'delete',
            state: 'pending',
            hidden: false,
            boundaryBefore: null,
        });

        harness.manager.accept(deletionId);

        expect(harness.manager.list()).toEqual([]);
        expect(snapshotText(harness.manager.projectFinalSnapshot(), FIRST_ID)).toBe('');
        expect(harness.manager.getBlockPresentation(FIRST_ID)).toEqual({
            revisionIds: [],
            kind: null,
            state: null,
            hidden: false,
            boundaryBefore: null,
        });
    });

    it('keeps inline revision markers off the editable block host', () => {
        const harness = createHarness('abc', '');
        harness.manager.deleteText(FIRST_ID, 1, 1);

        expect(harness.manager.getBlockPresentation(FIRST_ID)).toEqual({
            revisionIds: [],
            kind: null,
            state: null,
            hidden: false,
            boundaryBefore: null,
        });
    });

    it('applies an untrackable mixed Delta normally without creating a partial Diff', () => {
        const harness = createHarness('abc', '');

        harness.manager.applyDelta(FIRST_ID, [
            { retain: 1 },
            { delete: 1 },
            { insert: 'X' },
            { retain: 1, attributes: { 'a:bold': true } },
        ]);

        expect(harness.text(FIRST_ID)).toBe('aXc');
        expect(harness.manager.list()).toEqual([]);
        expect(harness.yText(FIRST_ID).toDelta()).toEqual([
            { insert: 'aX' },
            { insert: 'c', attributes: { 'a:bold': true } },
        ]);
    });

    it('tracks an inline Embed insertion and projects the mark onto its c-element', () => {
        const harness = createHarness('abc', '');

        const ids = harness.manager.applyDelta(FIRST_ID, [
            { retain: 1 },
            { insert: { mention: 'member-1' } },
        ]);

        expect(ids).toHaveLength(1);
        expect(harness.manager.list()).toEqual([
            expect.objectContaining({ id: ids[0], kind: 'text-insert' }),
        ]);
        expect(harness.yText(FIRST_ID).toDelta()).toEqual([
            { insert: 'a' },
            { insert: { mention: 'member-1' } },
            { insert: 'bc' },
        ]);
        const projected = harness.manager.projectInlineDeltas(FIRST_ID, harness.yText(FIRST_ID).toDelta() as DeltaInsert[]).find(operation => typeof operation.insert !== 'string');
        const revisionElement = new EmbedBlot(document.createElement('span'), projected?.attributes).cElement;
        expect(revisionElement.getAttribute('data-bc-revision-kind')).toBe('insert');
        expect(revisionElement.getAttribute('data-bc-revision-state')).toBe('pending');

        harness.manager.reject(ids[0]);
        expect(snapshotText(harness.manager.projectFinalSnapshot(), FIRST_ID)).toBe('abc');
    });

    it('tracks an existing Embed semantic update as one replacement group', () => {
        const harness = createHarness('', '');
        harness.yDoc.transact(() => harness.yText(FIRST_ID).applyDelta([
            { insert: 'a' },
            { insert: { mention: 'member-1' }, attributes: { mentionId: 'old' } },
            { insert: 'b' },
        ]));

        const ids = harness.manager.applyDelta(FIRST_ID, [
            { retain: 1 },
            { retain: 1, attributes: { mentionId: 'new' } },
        ]);

        const revisions = ids.map(id => harness.manager.get(id));
        expect(revisions).toHaveLength(2);
        expect(new Set(revisions.map(revision => revision.groupId)).size).toBe(1);
        expect(revisions.map(revision => revision.kind).sort()).toEqual([
            'text-delete',
            'text-insert',
        ]);
        const projectedEmbeds = harness.manager.projectInlineDeltas(FIRST_ID, harness.yText(FIRST_ID).toDelta() as DeltaInsert[]).filter(operation => typeof operation.insert !== 'string');
        expect(projectedEmbeds).toHaveLength(2);
        expect(projectedEmbeds.map(operation => operation.attributes?.['a:data-bc-revision-kind']).sort()).toEqual([
            'delete',
            'insert',
        ]);
        expect(snapshotDeltas(harness.manager.projectFinalSnapshot(), FIRST_ID)).toEqual([
            { insert: 'a' },
            { insert: { mention: 'member-1' }, attributes: { mentionId: 'new' } },
            { insert: 'b' },
        ]);

        harness.manager.rejectGroup(revisions[0].groupId);
        expect(snapshotDeltas(harness.manager.projectFinalSnapshot(), FIRST_ID)).toEqual([
            { insert: 'a' },
            { insert: { mention: 'member-1' }, attributes: { mentionId: 'old' } },
            { insert: 'b' },
        ]);
    });

    it('updates an own pending Embed in place without stacking another Diff', () => {
        const harness = createHarness('', '');
        const [revisionId] = harness.manager.applyDelta(FIRST_ID, [
            { insert: { mention: 'member-1' }, attributes: { mentionId: 'old' } },
        ]);

        const ids = harness.manager.applyDelta(FIRST_ID, [
            { retain: 1, attributes: { mentionId: 'new' } },
        ]);

        expect(ids).toEqual([revisionId]);
        expect(harness.manager.list()).toHaveLength(1);
        expect(harness.yText(FIRST_ID).toDelta()).toEqual([
            { insert: { mention: 'member-1' }, attributes: { mentionId: 'new' } },
        ]);
    });

    it('reads only the canonical content owned by a revision', () => {
        const insertion = createHarness('abc', '');
        const insertionId = insertion.manager.insertText(FIRST_ID, 1, 'XY')!;
        expect(insertion.manager.readRevisionContent(insertionId)).toBe('XY');

        const deletion = createHarness('abc', '');
        const deletionId = deletion.manager.deleteText(FIRST_ID, 1, 1)!;
        expect(deletion.manager.readRevisionContent(deletionId)).toBe('b');

        const wholeBlock = createHarness('first', 'second');
        const toSnapshot = wholeBlock.doc.model.toSnapshot;
        wholeBlock.doc.model.toSnapshot = (id: string) => ({
            ...toSnapshot(id), flavour: 'ordered', props: { depth: 2, order: 8 },
        });
        const blockId = wholeBlock.manager.recordBlockDeletion([FIRST_ID], ROOT_ID)!;
        expect(wholeBlock.manager.readRevisionContent(blockId)).toBe('first');
    });

    it('keeps exact content when consecutive typing expands one insertion', () => {
        const harness = createHarness('abc', '');
        harness.yDoc.transact(() => {
            harness.yText(FIRST_ID).insertEmbed(1, { type: 'test-embed' });
        });
        const revisionId = harness.manager.insertText(FIRST_ID, 4, ' ')!;
        'REVIEW_UI'.split('').forEach(character => {
            harness.manager.insertText(FIRST_ID, harness.yText(FIRST_ID).length, character);
        });

        expect(harness.manager.list({ kind: 'text-insert' })).toHaveLength(1);
        expect(harness.manager.readRevisionContent(revisionId)).toBe(' REVIEW_UI');
    });

    it('publishes affected block ids for revision-only presentation changes', () => {
        const harness = createHarness('abc', '');
        const changes: string[][] = [];
        const unsubscribe = subscribeRevisionPresentationChange(harness.manager, change => changes.push([...change.blockIds]));

        const revisionId = harness.manager.deleteText(FIRST_ID, 1, 1)!;
        expect(changes.at(-1)).toEqual([FIRST_ID]);

        harness.manager.accept(revisionId);
        expect(changes.at(-1)).toEqual([FIRST_ID]);

        harness.manager.setViewMode('final');
        expect(new Set(changes.at(-1))).toEqual(new Set([FIRST_ID, ROOT_ID]));

        unsubscribe();
    });

    it('publishes incremental domain changes and indexes revision groups', () => {
        const harness = createHarness('abc', '');
        const changes: Array<{
            kind: string;
            revisionIds: readonly string[];
            groupIds: readonly string[];
        }> = [];
        harness.manager.change$.subscribe(change => changes.push(change));

        const revisionId = harness.manager.insertText(FIRST_ID, 1, 'X')!;
        const groupId = harness.manager.get(revisionId).groupId;
        expect(changes.at(-1)).toEqual(expect.objectContaining({
            kind: 'records',
            revisionIds: [revisionId],
            groupIds: [groupId],
        }));
        expect(harness.manager.listGroup(groupId).map(item => item.id))
            .toEqual([revisionId]);

        harness.manager.insertText(FIRST_ID, 2, 'Y');
        expect(changes.at(-1)?.groupIds).toEqual([groupId]);
        expect(harness.manager.listGroup(groupId)).toHaveLength(1);

        harness.manager.accept(revisionId);
        expect(changes.at(-1)).toEqual(expect.objectContaining({
            kind: 'records',
            revisionIds: [revisionId],
            groupIds: [groupId],
        }));
        expect(harness.manager.listGroup(groupId)).toEqual([]);
    });

    it('keeps replacement insertion outside the deletion attribution range', () => {
        const harness = createHarness('abc', '');
        harness.manager.replaceText(FIRST_ID, 1, 1, 'X');

        expect(harness.text(FIRST_ID)).toBe('aXbc');
        expect(snapshotText(harness.manager.projectFinalSnapshot(), FIRST_ID)).toBe('aXc');
    });

    it('lets an author resize one pending insertion and stacks another author edit', () => {
        const harness = createHarness('abc', '');
        const revisionId = harness.manager.insertText(FIRST_ID, 1, 'X')!;
        expect(harness.manager.insertText(FIRST_ID, 2, 'Y')).toBe(revisionId);
        expect(harness.manager.list()).toHaveLength(1);
        expect(harness.text(FIRST_ID)).toBe('aXYbc');

        harness.manager.setActor({ actorId: 'author-b' });
        const nestedId = harness.manager.insertText(FIRST_ID, 2, 'Z')!;
        expect(nestedId).not.toBe(revisionId);
        expect(harness.manager.get(nestedId).dependsOn).toEqual([revisionId]);
        expect(harness.text(FIRST_ID)).toBe('aXZYbc');

        harness.manager.reject(revisionId);
        expect(snapshotText(harness.manager.projectFinalSnapshot(), FIRST_ID)).toBe('abc');
    });

    it('keeps continuous text inside a pending deletion as one insertion revision', () => {
        const harness = createHarness('abc', '');
        harness.manager.deleteText(FIRST_ID, 0, 3);
        harness.manager.setActor({ actorId: 'author-b' });
        const insertionId = harness.manager.insertText(FIRST_ID, 1, 'X')!;
        expect(harness.manager.insertText(FIRST_ID, 2, 'Y')).toBe(insertionId);

        const projected = harness.manager.projectInlineDeltas(FIRST_ID, harness.yText(FIRST_ID).toDelta() as DeltaInsert[]);
        const inserted = projected.find(operation => operation.insert === 'XY');
        const deleted = projected.find(operation => operation.insert === 'a');

        expect(harness.manager.list({ kind: 'text-insert' })).toHaveLength(1);
        expect(inserted?.attributes?.['a:data-bc-revision-kind']).toBe('insert');
        expect(deleted?.attributes?.['a:data-bc-revision-kind']).toBe('delete');
    });

    it('does not absorb an unrelated nested revision while extending an insertion', () => {
        const harness = createHarness('abc', '');
        const outerId = harness.manager.insertText(FIRST_ID, 1, 'XY')!;
        harness.manager.setActor({ actorId: 'author-b' });
        const nestedId = harness.manager.insertText(FIRST_ID, 2, 'Z')!;

        harness.manager.setActor({ actorId: 'author-a' });
        const followupId = harness.manager.insertText(FIRST_ID, 2, 'Q')!;

        expect(followupId).not.toBe(outerId);
        expect(followupId).not.toBe(nestedId);
        expect(harness.manager.list({ kind: 'text-insert' })).toHaveLength(3);
    });

    it('cancels an own pending insertion when the author deletes it again', () => {
        const harness = createHarness('abc', '');
        harness.manager.insertText(FIRST_ID, 1, 'XY');

        harness.manager.deleteText(FIRST_ID, 1, 2);

        expect(harness.text(FIRST_ID)).toBe('abc');
        expect(harness.manager.list()).toEqual([]);
        expect(snapshotText(harness.manager.projectFinalSnapshot(), FIRST_ID)).toBe('abc');
    });

    it('consumes the own pending-insert portion and marks only baseline text as deleted', () => {
        const harness = createHarness('abc', '');
        harness.manager.insertText(FIRST_ID, 1, 'X');

        harness.manager.deleteText(FIRST_ID, 1, 2);

        expect(harness.text(FIRST_ID)).toBe('abc');
        expect(harness.manager.list({ kind: 'text-insert' })).toEqual([]);
        expect(harness.manager.list({ kind: 'text-delete' })).toHaveLength(1);
        expect(snapshotText(harness.manager.projectFinalSnapshot(), FIRST_ID)).toBe('ac');
    });

    it('consumes multiple own pending insertions covered by one deletion gesture', () => {
        const harness = createHarness('abc', '');
        harness.manager.insertText(FIRST_ID, 1, 'X');
        harness.manager.insertText(FIRST_ID, 3, 'Y');

        harness.manager.deleteText(FIRST_ID, 1, 3);

        expect(harness.text(FIRST_ID)).toBe('abc');
        expect(harness.manager.list({ kind: 'text-insert' })).toEqual([]);
        expect(harness.manager.list({ kind: 'text-delete' })).toHaveLength(1);
        expect(snapshotText(harness.manager.projectFinalSnapshot(), FIRST_ID)).toBe('ac');
    });

    it('replaces own pending content without leaving an insert-delete overlay', () => {
        const harness = createHarness('abc', '');
        harness.manager.insertText(FIRST_ID, 1, 'X');

        harness.manager.replaceText(FIRST_ID, 1, 2, 'Q');

        expect(harness.text(FIRST_ID)).toBe('aQbc');
        expect(harness.manager.list({ kind: 'text-insert' })).toHaveLength(1);
        expect(harness.manager.list({ kind: 'text-delete' })).toHaveLength(1);
        expect(snapshotText(harness.manager.projectFinalSnapshot(), FIRST_ID)).toBe('aQc');
    });

    it('turns an accepted insertion into baseline content for later edits', () => {
        const harness = createHarness('abc', '');
        const insertionId = harness.manager.insertText(FIRST_ID, 1, 'X')!;
        harness.manager.accept(insertionId);

        harness.manager.deleteText(FIRST_ID, 1, 1);

        expect(harness.text(FIRST_ID)).toBe('aXbc');
        expect(harness.manager.list({ kind: 'text-insert' })).toHaveLength(0);
        expect(harness.manager.list({ kind: 'text-delete' })).toHaveLength(1);
        expect(snapshotText(harness.manager.projectFinalSnapshot(), FIRST_ID)).toBe('abc');
    });

    it('splits an overlapping deletion at dependency boundaries', () => {
        const harness = createHarness('abc', '');
        const insertionId = harness.manager.insertText(FIRST_ID, 1, 'X')!;

        harness.manager.setActor({ actorId: 'author-b' });
        harness.manager.deleteText(FIRST_ID, 1, 2);
        const deletions = harness.manager.list({ kind: 'text-delete' });

        expect(deletions).toHaveLength(2);
        expect(new Set(deletions.map(record => record.groupId)).size).toBe(1);
        expect(deletions.map(record => record.dependsOn)).toContainEqual([insertionId]);
        expect(deletions.map(record => record.dependsOn)).toContainEqual([]);

        harness.manager.rejectGroup(deletions[0].groupId);
        harness.manager.reject(insertionId);
        expect(snapshotText(harness.manager.projectFinalSnapshot(), FIRST_ID)).toBe('abc');
    });

    it('keeps a replacement across inserted and original text in one review group', () => {
        const harness = createHarness('abc', '');
        const outerInsertion = harness.manager.insertText(FIRST_ID, 1, 'X')!;
        harness.manager.setActor({ actorId: 'author-b' });

        const replacementIds = harness.manager.replaceText(FIRST_ID, 1, 2, 'Q');
        const replacement = replacementIds.map(id => harness.manager.get(id));
        expect(replacement).toHaveLength(3);
        expect(new Set(replacement.map(record => record.groupId)).size).toBe(1);
        expect(harness.text(FIRST_ID)).toBe('aQXbc');

        harness.manager.acceptGroup(replacement[0].groupId);
        if (harness.manager.list().some(record => record.id === outerInsertion)) {
            harness.manager.reject(outerInsertion);
        }
        expect(snapshotText(harness.manager.projectFinalSnapshot(), FIRST_ID)).toBe('aQc');
    });

    it('removes an accepted deletion record before a later deletion proposal', () => {
        const harness = createHarness('abc', '');
        const firstDeletion = harness.manager.deleteText(FIRST_ID, 1, 1)!;

        expect(harness.manager.deleteText(FIRST_ID, 1, 1)).toBe(firstDeletion);
        expect(harness.manager.list({ kind: 'text-delete' })).toHaveLength(1);

        harness.manager.accept(firstDeletion);
        expect(harness.manager.list({ kind: 'text-delete' })).toHaveLength(0);
        expect(harness.manager.deleteText(FIRST_ID, 1, 1)).not.toBe(firstDeletion);
        expect(harness.manager.list({ kind: 'text-delete' })).toHaveLength(1);
    });

    it('keeps an adjacent deletion extension in one batch after a pause', () => {
        vi.useFakeTimers();
        try {
            const harness = createHarness('abcde', '');
            const firstDeletion = harness.manager.deleteText(FIRST_ID, 1, 2)!;
            vi.advanceTimersByTime(60000);

            const extensionId = harness.manager.deleteText(FIRST_ID, 1, 3)!;
            const deletions = harness.manager.list({ kind: 'text-delete' });

            expect(extensionId).toBe(firstDeletion);
            expect(deletions).toHaveLength(2);
            expect(new Set(deletions.map(record => record.groupId)).size).toBe(1);
            expect(snapshotText(harness.manager.projectFinalSnapshot(), FIRST_ID)).toBe('ae');
        }
        finally {
            vi.useRealTimers();
        }
    });

    it('creates a fresh deletion after the previous own proposal was rejected', () => {
        const harness = createHarness('abc', '');
        const rejectedId = harness.manager.deleteText(FIRST_ID, 1, 1)!;
        harness.manager.reject(rejectedId);

        const retryId = harness.manager.deleteText(FIRST_ID, 1, 1)!;

        expect(retryId).not.toBe(rejectedId);
        expect(harness.manager.list({ kind: 'text-delete' })).toHaveLength(1);
        expect(snapshotText(harness.manager.projectFinalSnapshot(), FIRST_ID)).toBe('ac');
    });

    it('keeps overlapping deletions independently reviewable', () => {
        const harness = createHarness('abc', '');
        const firstDeletion = harness.manager.deleteText(FIRST_ID, 1, 1)!;

        harness.manager.setActor({ actorId: 'author-b' });
        const secondDeletion = harness.manager.deleteText(FIRST_ID, 1, 1)!;
        expect(harness.manager.get(secondDeletion).dependsOn).toEqual([firstDeletion]);

        harness.manager.reject(firstDeletion);
        harness.manager.accept(secondDeletion);
        expect(snapshotText(harness.manager.projectFinalSnapshot(), FIRST_ID)).toBe('ac');
    });

    it('reuses an active own whole-block deletion and records only new block targets', () => {
        const harness = createHarness('first', 'second');
        const firstDeletion = harness.manager.recordBlockDeletion([FIRST_ID], ROOT_ID)!;

        expect(harness.manager.recordBlockDeletion([FIRST_ID], ROOT_ID)).toBe(firstDeletion);
        const extensionId = harness.manager.recordBlockDeletion([FIRST_ID, SECOND_ID], ROOT_ID)!;
        const deletions = harness.manager.list({ kind: 'block-delete' });

        expect(extensionId).not.toBe(firstDeletion);
        expect(deletions).toHaveLength(2);
        expect(deletions.find(record => record.id === extensionId)?.target).toEqual({
            kind: 'block',
            blockIds: [SECOND_ID],
            parentId: ROOT_ID,
        });
    });

    it('keeps another author whole-block deletion independently reviewable', () => {
        const harness = createHarness('first', 'second');
        const firstDeletion = harness.manager.recordBlockDeletion([FIRST_ID], ROOT_ID)!;
        harness.manager.setActor({ actorId: 'author-b' });

        const secondDeletion = harness.manager.recordBlockDeletion([FIRST_ID], ROOT_ID)!;

        expect(secondDeletion).not.toBe(firstDeletion);
        expect(harness.manager.list({ kind: 'block-delete' })).toHaveLength(2);
        expect(harness.manager.get(secondDeletion).dependsOn).toContain(firstDeletion);
    });

    it('does not let a rejected nested deletion override the pending insertion mark', () => {
        const harness = createHarness('abc', '');
        harness.manager.insertText(FIRST_ID, 1, 'X');
        harness.manager.setActor({ actorId: 'author-b' });
        const deletionId = harness.manager.deleteText(FIRST_ID, 1, 1)!;
        harness.manager.reject(deletionId);

        const inserted = harness.manager.projectInlineDeltas(FIRST_ID, [{ insert: harness.text(FIRST_ID) }]).find(operation => operation.insert === 'X');
        const revisionElement = document.createElement('c-element');
        setAttributes(revisionElement, inserted?.attributes ?? {});

        expect(revisionElement.getAttribute('data-bc-revision-kind')).toBe('insert');
        expect(revisionElement.getAttribute('data-bc-revision-state')).toBe('pending');
    });

    it('does not destructively resize an own insertion across a nested revision', () => {
        const harness = createHarness('abc', '');
        const outerId = harness.manager.insertText(FIRST_ID, 1, 'XY')!;
        harness.manager.setActor({ actorId: 'author-b' });
        const innerId = harness.manager.insertText(FIRST_ID, 2, 'Z')!;

        harness.manager.setActor({ actorId: 'author-a' });
        const deletionId = harness.manager.deleteText(FIRST_ID, 2, 1)!;

        expect(deletionId).not.toBe(outerId);
        expect(deletionId).not.toBe(innerId);
        expect(harness.text(FIRST_ID)).toBe('aXZYbc');
        expect(harness.manager.get(deletionId).dependsOn).toEqual([innerId, outerId].sort());
    });

    it('synchronizes materialized decisions without retaining review records', () => {
        const first = createHarness('abc', '');
        const revisionId = first.manager.insertText(FIRST_ID, 3, '!')!;
        const seed = Y.encodeStateAsUpdate(first.yDoc);
        const second = createHarness('', '');
        Y.applyUpdate(second.yDoc, seed);
        second.manager.setActor({ actorId: 'reviewer-b' });

        first.manager.accept(revisionId);
        expect(first.text(FIRST_ID)).toBe('abc!');
        exchange(first.yDoc, second.yDoc);

        expect(first.manager.list()).toEqual([]);
        expect(second.manager.list()).toEqual([]);
    });

    it('surfaces concurrent destructive structural overlap instead of choosing a winner', () => {
        const first = createHarness('left', 'right');
        const seed = Y.encodeStateAsUpdate(first.yDoc);
        const second = createHarness('', '');
        Y.applyUpdate(second.yDoc, seed);
        second.manager.setActor({ actorId: 'author-b' });

        first.yDoc.transact(() => {
            first.manager.recordBlockDeletion([FIRST_ID], ROOT_ID);
        });
        second.yDoc.transact(() => {
            second.manager.recordBoundary('block-merge', ROOT_ID, FIRST_ID, SECOND_ID);
        });
        exchange(first.yDoc, second.yDoc);

        expect(first.manager.getOverlapConflicts().length).toBe(1);
        expect(() => first.manager.projectFinalSnapshot()).toThrowError(RevisionConflictError);
    });

    it('materializes only fully decided content at a matching checkpoint', () => {
        const harness = createHarness('abc', '');
        const revisionId = harness.manager.deleteText(FIRST_ID, 1, 1)!;
        harness.manager.accept(revisionId);
        const compacted = harness.manager.compactResolved({
            epoch: 0,
            stateVector: Y.encodeStateVector(harness.yDoc),
        });

        expect(harness.text(FIRST_ID)).toBe('ac');
        expect(compacted.revisionEpoch).toBe(1);
        expect(compacted.revisions).toEqual([]);
        expect(compacted.decisions).toEqual([]);
    });

    it('exports materialized decisions as clean document state', () => {
        const source = createHarness('abc', '');
        const revisionId = source.manager.insertText(FIRST_ID, 1, 'X')!;
        source.manager.reject(revisionId);
        const snapshot = source.manager.exportDocumentSnapshot();

        expect(snapshot.revisions).toEqual([]);
        expect(snapshot.decisions).toEqual([]);

        const restored = createHarness('abc', '');
        restored.manager.importDocumentSnapshot(snapshot);

        expect(() => restored.manager.get(revisionId)).toThrowError(/修订不存在/);
        expect(snapshotText(restored.manager.projectFinalSnapshot(), FIRST_ID)).toBe('abc');
    });

    it('does not mutate Y.Doc or serialize bc:revision-meta on idle initialization', () => {
        const yDoc = new Y.Doc({ gc: false });
        const updates: Uint8Array[] = [];
        yDoc.on('update', (update: Uint8Array) => updates.push(update));

        const doc: any = {
            yDoc,
            yBlockMap: yDoc.getMap<YBlock>('blocks'),
            rootId: ROOT_ID,
            isInitialized: false,
            onDestroy: () => undefined,
            vm: { get: () => undefined },
            model: {
                exists: () => false,
                getParentId: () => null,
                getChildrenIds: () => [],
                toSnapshot: () => null,
            },
            crud: {
                undoManager: null,
                transact: (callback: () => void, origin: unknown = null) => yDoc.transact(callback, origin),
                deleteBlockById: () => undefined,
            },
            exportSnapshot: () => null,
        };

        const manager = new DocumentRevisionManager(doc);
        try {
            expect(updates.length).toBe(0);
            expect(Array.from(Y.encodeStateAsUpdate(yDoc))).toEqual([0, 0]);
            expect(manager.epoch).toBe(0);
            expect(manager.state$.value.epoch).toBe(0);

            const peer = new Y.Doc();
            try {
                Y.applyUpdate(peer, Y.encodeStateAsUpdate(yDoc));
                expect(peer.share.has('bc:revision-meta')).toBe(false);
            }
            finally {
                peer.destroy();
            }
        }
        finally {
            manager.destroy();
            yDoc.destroy();
        }
    });

    it('keeps bc:revision-meta clean on epoch-0 snapshot import and resets non-zero epochs', () => {
        const source = createHarness('abc', '', false);
        const snapshot = source.manager.exportDocumentSnapshot();
        expect(snapshot.revisionEpoch).toBe(0);

        const clean = createHarness('abc', '', false);
        clean.manager.importDocumentSnapshot(snapshot);
        const cleanPeer = new Y.Doc();
        try {
            Y.applyUpdate(cleanPeer, Y.encodeStateAsUpdate(clean.yDoc));
            expect(cleanPeer.share.has('bc:revision-meta')).toBe(false);
        }
        finally {
            cleanPeer.destroy();
        }

        const compacted = createHarness('abc', '');
        const revisionId = compacted.manager.deleteText(FIRST_ID, 1, 1)!;
        compacted.manager.accept(revisionId);
        compacted.manager.compactResolved({
            epoch: 0,
            stateVector: Y.encodeStateVector(compacted.yDoc),
        });
        expect(compacted.manager.epoch).toBe(1);

        compacted.manager.importDocumentSnapshot(snapshot);
        expect(compacted.manager.epoch).toBe(0);
    });

    it('keeps local yDoc.share clean and avoids redundant clones/allocations on idle documents', () => {
        const yDoc = new Y.Doc({ gc: false });
        const yBlockMap = yDoc.getMap<YBlock>('blocks');
        const root = containerYBlock(ROOT_ID, [FIRST_ID]);
        const first = editableYBlock(FIRST_ID, 'hello world');
        yDoc.transact(() => {
            yBlockMap.set(ROOT_ID, root);
            yBlockMap.set(FIRST_ID, first);
        });
        const exportedSnapshot = exportRoot(yBlockMap);
        const exportSnapshotSpy = vi.fn().mockName('exportSnapshot').mockReturnValue(exportedSnapshot);
        const doc: any = {
            yDoc,
            yBlockMap,
            rootId: ROOT_ID,
            isInitialized: true,
            onDestroy: () => undefined,
            vm: { get: () => undefined },
            model: {
                exists: (id: string) => yBlockMap.has(id),
                getParentId: (id: string) => id === ROOT_ID ? null : ROOT_ID,
                getChildrenIds: (id: string) => id === ROOT_ID ? [FIRST_ID] : [],
                toSnapshot: () => exportedSnapshot,
            },
            crud: {
                undoManager: null,
                transact: (callback: () => void, origin: unknown = null) => yDoc.transact(callback, origin),
                deleteBlockById: () => undefined,
            },
            exportSnapshot: exportSnapshotSpy,
        };
        const manager = new DocumentRevisionManager(doc);
        try {
            expect(yDoc.share.has('bc:revisions')).toBe(false);
            expect(yDoc.share.has('bc:revision-decisions')).toBe(false);
            expect(yDoc.share.has('bc:revision-meta')).toBe(false);
            expect(manager.peekRevisionMap()).toBeNull();
            expect(manager.hasTextRevisions(FIRST_ID)).toBe(false);

            const pres1 = manager.getBlockPresentation(FIRST_ID);
            const pres2 = manager.getBlockPresentation(FIRST_ID);
            expect(pres1).toBe(pres2);
            expect(pres1).toEqual({
                revisionIds: [],
                kind: null,
                state: null,
                hidden: false,
                boundaryBefore: null,
            });

            const rawDeltas: DeltaInsert[] = [{ insert: 'hello world' }];
            expect(manager.projectInlineDeltas(FIRST_ID, rawDeltas)).toBe(rawDeltas);

            expect(manager.projectFinalSnapshot()).toBe(exportedSnapshot);
            expect(exportSnapshotSpy).toHaveBeenCalledTimes(1);
            expect(yDoc.share.has('bc:revisions')).toBe(false);
        }
        finally {
            manager.destroy();
            yDoc.destroy();
        }
    });

    it('lazily attaches bc:revisions on remote sync and dynamically extends UndoManager scope on first local edit', async () => {
        const peerA = createLazyUndoHarness('abc');
        const peerB = createLazyUndoHarness('abc');
        try {
            expect(peerA.yDoc.share.has('bc:revisions')).toBe(false);
            expect(peerB.yDoc.share.has('bc:revisions')).toBe(false);

            const attachedOnPeerB = vi.fn().mockName('attachedOnPeerB');
            peerB.manager.onRevisionMapAttached(attachedOnPeerB);

            peerA.manager.setActor({ actorId: 'author-a', displayName: 'Author A' });
            peerA.manager.setMode('track');
            expect(peerA.yDoc.share.has('bc:revisions')).toBe(false);

            const revId = peerA.manager.insertText(FIRST_ID, 1, 'X')!;
            expect(peerA.yDoc.share.has('bc:revisions')).toBe(true);
            expect(peerA.yDoc.share.has('bc:revision-decisions')).toBe(false);
            expect(peerA.yDoc.share.has('bc:revision-meta')).toBe(false);
            expect(peerA.text(FIRST_ID)).toBe('aXbc');

            // Undo/redo on very first lazily-attached revision transaction works atomically.
            peerA.undo();
            expect(peerA.text(FIRST_ID)).toBe('abc');
            expect(peerA.manager.list()).toEqual([]);
            peerA.redo();
            expect(peerA.text(FIRST_ID)).toBe('aXbc');
            expect(peerA.manager.list().map(item => item.id)).toEqual([revId]);

            // Remote sync into completely idle peerB auto-attaches bc:revisions and updates state.
            Y.applyUpdate(peerB.yDoc, Y.encodeStateAsUpdate(peerA.yDoc));
            await Promise.resolve();
            expect(attachedOnPeerB).toHaveBeenCalledTimes(1);
            expect(peerB.manager.peekRevisionMap()).not.toBeNull();
            expect(peerB.manager.hasTextRevisions(FIRST_ID)).toBe(true);
            expect(peerB.manager.list().map(item => item.id)).toEqual([revId]);
        }
        finally {
            peerA.destroy();
            peerB.destroy();
        }
    });

    it('merges chained boundary revisions in one transaction, rejects non-adjacent merges, and handles deleted intermediate blocks', () => {
        const THIRD_ID = 'p3';
        const MID_ID = 'mid';
        const setupThree = () => {
            const h = createHarness('one', 'two');
            h.yDoc.transact(() => {
                h.doc.yBlockMap.set(THIRD_ID, editableYBlock(THIRD_ID, 'three'));
                (h.doc.yBlockMap.get(ROOT_ID).get('children') as Y.Array<string>).push([THIRD_ID]);
            });
            h.doc.model.getChildrenIds = (id: string) => id === ROOT_ID
                ? (h.doc.yBlockMap.get(ROOT_ID).get('children') as Y.Array<string>).toArray()
                : [];
            return h;
        };

        // 1. Chained split reject (A|B + B|C) with surviving text revision inside C
        const chained = setupThree();
        const split1 = chained.manager.recordBoundary('block-split', ROOT_ID, FIRST_ID, SECOND_ID, 'chain');
        const split2 = chained.manager.recordBoundary('block-split', ROOT_ID, SECOND_ID, THIRD_ID, 'chain');
        const tailInsert = chained.manager.insertText(THIRD_ID, 5, '!')!;
        expect(snapshotText(chained.manager.projectFinalSnapshot(), FIRST_ID)).toBe('one');
        chained.manager.rejectGroup('chain');
        expect(chained.text(FIRST_ID)).toBe('onetwothree!');
        expect(chained.doc.yBlockMap.has(SECOND_ID)).toBe(false);
        expect(chained.doc.yBlockMap.has(THIRD_ID)).toBe(false);
        const migrated = chained.manager.get(tailInsert);
        expect(migrated.target.kind).toBe('text');
        expect((migrated.target as any).blockId).toBe(FIRST_ID);
        expect(chained.manager.readRevisionContent(tailInsert)).toBe('!');
        chained.manager.destroy();
        chained.yDoc.destroy();

        // 2. Non-adjacent boundary merge throws RevisionOverlapError atomically without mutating blocks
        const nonAdjacent = setupThree();
        const mergeId = nonAdjacent.manager.recordBoundary('block-merge', ROOT_ID, FIRST_ID, SECOND_ID);
        nonAdjacent.yDoc.transact(() => {
            nonAdjacent.doc.yBlockMap.set(MID_ID, editableYBlock(MID_ID, 'X'));
            (nonAdjacent.doc.yBlockMap.get(ROOT_ID).get('children') as Y.Array<string>).insert(1, [MID_ID]);
        });
        expect(() => nonAdjacent.manager.accept(mergeId)).toThrowError(RevisionOverlapError);
        expect(nonAdjacent.text(FIRST_ID)).toBe('one');
        expect(nonAdjacent.text(SECOND_ID)).toBe('two');
        expect(nonAdjacent.doc.yBlockMap.has(SECOND_ID)).toBe(true);
        nonAdjacent.manager.destroy();
        nonAdjacent.yDoc.destroy();

        // 3. Cross-block deletion with intermediate block-delete + boundary merge
        const crossBlock = setupThree();
        crossBlock.manager.runInGroup(() => {
            crossBlock.manager.recordBlockDeletion([SECOND_ID], ROOT_ID);
            crossBlock.manager.recordBoundary('block-merge', ROOT_ID, FIRST_ID, THIRD_ID);
        }, 'cross-delete');
        expect(snapshotText(crossBlock.manager.projectFinalSnapshot(), FIRST_ID)).toBe('onethree');
        crossBlock.manager.acceptGroup('cross-delete');
        expect(crossBlock.text(FIRST_ID)).toBe('onethree');
        expect(crossBlock.doc.yBlockMap.has(SECOND_ID)).toBe(false);
        expect(crossBlock.doc.yBlockMap.has(THIRD_ID)).toBe(false);
        crossBlock.manager.destroy();
        crossBlock.yDoc.destroy();
    });

    it('splits crossing and trailing text revisions cleanly across block splits and restores them on reject', () => {
        const h = createHarness('abcdef', '');
        h.doc.model.getChildrenIds = (id: string) => id === ROOT_ID
            ? (h.doc.yBlockMap.get(ROOT_ID).get('children') as Y.Array<string>).toArray()
            : [];
        const insertId = h.manager.insertText(FIRST_ID, 2, '1234')!;
        // Text is now 'ab1234cdef'; mark 'de' (index 7..9) as text-delete
        const deleteId = h.manager.deleteText(FIRST_ID, 7, 2)!;
        const splitBlockId = 'p-split';
        const splitOffset = 4; // right inside '1234' -> left 'ab12', right '34cdef'
        const migrate = h.manager.prepareBlockSplitTextRevisions(FIRST_ID, splitOffset);
        expect(migrate).not.toBeNull();

        let splitBoundaryId!: string;
        h.yDoc.transact(() => {
            h.manager.runWithoutTracking(() => {
                const tailText = h.yText(FIRST_ID).toString().slice(splitOffset);
                h.yText(FIRST_ID).delete(splitOffset, tailText.length);
                h.doc.yBlockMap.set(splitBlockId, editableYBlock(splitBlockId, tailText));
                (h.doc.yBlockMap.get(ROOT_ID).get('children') as Y.Array<string>).insert(1, [splitBlockId]);
            });
            migrate!(splitBlockId);
            splitBoundaryId = h.manager.recordBoundary('block-split', ROOT_ID, FIRST_ID, splitBlockId);
        });

        expect(h.text(FIRST_ID)).toBe('ab12');
        expect(h.text(splitBlockId)).toBe('34cdef');
        const finalSnap = h.manager.projectFinalSnapshot();
        expect(snapshotText(finalSnap, FIRST_ID)).toBe('ab12');
        expect(snapshotText(finalSnap, splitBlockId)).toBe('34cf');
        expect(h.manager.readRevisionContent(insertId)).toBe('12');
        expect(h.manager.readRevisionContent(deleteId)).toBe('de');

        // Reject split -> merges back and preserves both halves + deletion
        h.manager.reject(splitBoundaryId);
        expect(h.text(FIRST_ID)).toBe('ab1234cdef');
        expect(snapshotText(h.manager.projectFinalSnapshot(), FIRST_ID)).toBe('ab1234cf');
        h.manager.destroy();
        h.yDoc.destroy();
    });

    it('filters pending deletions and rejected insertions from copy helpers', () => {
        const h = createHarness('hello world', 'remove me');
        h.manager.deleteText(FIRST_ID, 5, 6); // pending text-delete ' world'
        h.manager.recordBlockDeletion([SECOND_ID], ROOT_ID);

        const rawDeltas: DeltaInsert[] = [{ insert: 'hello world' }];
        expect(h.manager.filterCopyDeltas(FIRST_ID, rawDeltas, 0, 11)).toEqual([{ insert: 'hello' }]);
        expect(h.manager.isBlockHiddenInFinal(SECOND_ID)).toBe(true);
        expect(h.manager.filterCopySnapshot(h.doc.model.toSnapshot(SECOND_ID)!)).toBeNull();
        const filteredRoot = h.manager.filterCopySnapshot(h.doc.exportSnapshot())!;
        expect(snapshotText(filteredRoot, FIRST_ID)).toBe('hello');
        expect((filteredRoot as any).children.map((c: any) => c.id)).toEqual([FIRST_ID]);
        h.manager.destroy();
        h.yDoc.destroy();
    });

    it('short-circuits getOverlapConflicts for text-only revisions and indexes concurrent structural conflicts accurately', () => {
        const peerA = createHarness('a'.repeat(300), 'b');
        const seed = Y.encodeStateAsUpdate(peerA.yDoc);
        const peerB = createHarness('', '');
        Y.applyUpdate(peerB.yDoc, seed);
        peerB.manager.setActor({ actorId: 'author-b' });

        for (let i = 0; i < 60; i += 1) {
            peerA.manager.startTrackingSession();
            peerA.manager.insertText(FIRST_ID, i * 2, 'x');
        }
        expect(peerA.manager.getOverlapConflicts()).toEqual([]);

        const groupA = peerA.manager.recordBlockDeletion([FIRST_ID], ROOT_ID, 'group-del')!;
        const groupB = peerB.manager.recordBoundary('block-merge', ROOT_ID, FIRST_ID, SECOND_ID, 'group-merge');
        exchange(peerA.yDoc, peerB.yDoc);

        const conflicts = peerA.manager.getOverlapConflicts();
        expect(conflicts.some(c => c.revisionIds.includes(groupA) && c.revisionIds.includes(groupB))).toBe(true);
        // Repeated reads reuse cached result safely without mutating internal cache.
        conflicts[0].blockIds.push('mutated');
        expect(peerA.manager.getOverlapConflicts()[0].blockIds).not.toContain('mutated');

        peerA.manager.destroy();
        peerA.yDoc.destroy();
        peerB.manager.destroy();
        peerB.yDoc.destroy();
    });

    it('supports readonly external diff presentation and active block highlight without mutating Y.Doc', () => {
        const lazy = createLazyUndoHarness('alpha');
        expect(lazy.yDoc.share.has('bc:revisions')).toBe(false);
        const beforeState = Y.encodeStateAsUpdate(lazy.yDoc);

        lazy.manager.setExternalPresentation(new Map([
            [FIRST_ID, { kind: 'modify', hasInlineRevision: true }],
            [SECOND_ID, { kind: 'delete', placeholder: true }],
        ]));

        expect(lazy.yDoc.share.has('bc:revisions')).toBe(false);
        expect(Y.encodeStateAsUpdate(lazy.yDoc)).toEqual(beforeState);
        expect(lazy.manager.hasTextRevisions(FIRST_ID)).toBe(true);
        expect(lazy.manager.hasTextRevisions(SECOND_ID)).toBe(false);
        expect(lazy.manager.getBlockPresentation(FIRST_ID)).toEqual({
            revisionIds: [],
            kind: 'modify',
            state: 'pending',
            hidden: false,
            boundaryBefore: null,
        });
        expect(lazy.manager.getBlockPresentation(SECOND_ID)).toEqual({
            revisionIds: [],
            kind: 'delete',
            state: 'pending',
            hidden: false,
            boundaryBefore: null,
            placeholder: true,
        });

        lazy.manager.setActiveBlock(FIRST_ID);
        expect(lazy.manager.getBlockPresentation(FIRST_ID).active).toBe(true);
        expect(lazy.manager.getBlockPresentation(SECOND_ID).active).toBeUndefined();

        lazy.manager.clearExternalPresentation();
        expect(lazy.manager.hasTextRevisions(FIRST_ID)).toBe(false);
        expect(lazy.manager.getBlockPresentation(FIRST_ID)).toEqual({
            revisionIds: [],
            kind: null,
            state: null,
            hidden: false,
            boundaryBefore: null,
        });

        lazy.destroy();
    });
});

function createLazyUndoHarness(firstText: string) {
    const yDoc = new Y.Doc({ gc: false });
    const yBlockMap = yDoc.getMap<YBlock>('blocks');
    const root = containerYBlock(ROOT_ID, [FIRST_ID]);
    const first = editableYBlock(FIRST_ID, firstText);
    yDoc.transact(() => {
        yBlockMap.set(ROOT_ID, root);
        yBlockMap.set(FIRST_ID, first);
    });
    const doc: any = {
        yDoc,
        yBlockMap,
        rootId: ROOT_ID,
        isInitialized: true,
        onDestroy: () => undefined,
        vm: { get: () => undefined },
        model: {
            exists: (id: string) => yBlockMap.has(id),
            getParentId: (id: string) => id === ROOT_ID ? null : ROOT_ID,
            getChildrenIds: (id: string) => id === ROOT_ID ? [FIRST_ID] : [],
            toSnapshot: () => exportRoot(yBlockMap),
        },
        crud: {
            undoManager: null,
            transact: (callback: () => void, origin: unknown = null) => yDoc.transact(callback, origin),
            deleteBlockById: () => undefined,
        },
        exportSnapshot: () => exportRoot(yBlockMap),
    };
    const manager = new DocumentRevisionManager(doc);
    doc.revisions = manager;
    const revisionUndo = new Y.UndoManager([yBlockMap], {
        captureTimeout: 0,
        trackedOrigins: new Set([null]),
    });
    manager.onRevisionMapAttached(map => revisionUndo.addToScope(map));
    doc.crud.undoManager = {
        captureSelectionBeforeChange: () => undefined,
        stopCapturing: () => revisionUndo.stopCapturing(),
        addToScope: (type: any) => revisionUndo.addToScope(type),
    };
    return {
        doc,
        yDoc,
        manager,
        text: (id: string) => (yBlockMap.get(id)!.get('children') as unknown as Y.Text).toString(),
        undo: () => revisionUndo.undo(),
        redo: () => revisionUndo.redo(),
        destroy: () => {
            revisionUndo.destroy();
            manager.destroy();
            yDoc.destroy();
        },
    };
}

function createHarness(firstText: string, secondText: string, withActor = true) {
    const yDoc = new Y.Doc({ gc: false });
    const yBlockMap = yDoc.getMap<YBlock>('blocks');
    const root = containerYBlock(ROOT_ID, [FIRST_ID, SECOND_ID]);
    const first = editableYBlock(FIRST_ID, firstText);
    const second = editableYBlock(SECOND_ID, secondText);
    yDoc.transact(() => {
        yBlockMap.set(ROOT_ID, root);
        yBlockMap.set(FIRST_ID, first);
        yBlockMap.set(SECOND_ID, second);
    });

    let manager!: DocumentRevisionManager;
    const doc: any = {
        yDoc,
        yBlockMap,
        rootId: ROOT_ID,
        isInitialized: true,
        onDestroy: () => undefined,
        vm: { get: () => undefined },
        model: {
            exists: (id: string) => yBlockMap.has(id),
            getParentId: (id: string) => id === ROOT_ID ? null : ROOT_ID,
            getChildrenIds: (id: string) => id === ROOT_ID ? [FIRST_ID, SECOND_ID] : [],
            toSnapshot: (id: string) => {
                if (id === ROOT_ID)
                    return exportRoot(yBlockMap);
                const block = yBlockMap.get(id);
                if (!block)
                    return null;
                return {
                    id,
                    flavour: 'paragraph',
                    nodeType: BlockNodeType.editable,
                    props: {},
                    meta: {},
                    children: (block.get('children') as unknown as Y.Text).toDelta(),
                } as IBlockSnapshot;
            },
        },
        crud: {
            undoManager: null,
            transact: (callback: () => void, origin: unknown = null) => yDoc.transact(callback, origin),
            deleteBlockById: (id: string) => {
                const children = root.get('children') as Y.Array<string>;
                const index = children.toArray().indexOf(id);
                if (index >= 0)
                    children.delete(index, 1);
                yBlockMap.delete(id);
            },
        },
        exportSnapshot: () => exportRoot(yBlockMap),
    };
    manager = new DocumentRevisionManager(doc, withActor ? {
        actor: { actorId: 'author-a', displayName: 'Author A' },
        mode: 'track',
    } : undefined);
    doc.revisions = manager;
    const revisionUndo = new Y.UndoManager([yBlockMap, manager.yRevisionMap], { captureTimeout: 0, trackedOrigins: new Set([null]) });
    doc.crud.undoManager = {
        captureSelectionBeforeChange: () => undefined,
        stopCapturing: () => revisionUndo.stopCapturing(),
    };
    return {
        doc,
        yDoc,
        manager,
        text: (id: string) => (yBlockMap.get(id)!.get('children') as unknown as Y.Text).toString(),
        yText: (id: string) => yBlockMap.get(id)!.get('children') as unknown as Y.Text,
        clearUndo: () => revisionUndo.clear(),
        undo: () => revisionUndo.undo(),
        redo: () => revisionUndo.redo(),
    };
}

function containerYBlock(id: string, children: string[]): YBlock {
    return native2YBlock({
        id,
        flavour: 'root',
        nodeType: BlockNodeType.root,
        props: {},
        meta: {},
        children,
    } as NativeBlockModel);
}

function editableYBlock(id: string, text: string): YBlock {
    return native2YBlock({
        id,
        flavour: 'paragraph',
        nodeType: BlockNodeType.editable,
        props: {},
        meta: {},
        children: text ? [{ insert: text }] : [],
    } as NativeBlockModel);
}

function exportRoot(yBlockMap: Y.Map<YBlock>): IBlockSnapshot {
    const root = yBlockMap.get(ROOT_ID)!;
    const childIds = (root.get('children') as Y.Array<string>).toArray();
    return {
        id: ROOT_ID,
        flavour: 'root',
        nodeType: BlockNodeType.root,
        props: {},
        meta: {},
        children: childIds.map(id => {
            const block = yBlockMap.get(id)!;
            return {
                id,
                flavour: 'paragraph',
                nodeType: BlockNodeType.editable,
                props: {},
                meta: {},
                children: (block.get('children') as unknown as Y.Text).toDelta(),
            } as IBlockSnapshot;
        }),
    };
}

function snapshotText(snapshot: IBlockSnapshot, blockId: string): string {
    if (snapshot.nodeType !== BlockNodeType.root && snapshot.nodeType !== BlockNodeType.block) {
        return '';
    }
    const block = snapshot.children.find(child => child.id === blockId);
    if (!block || block.nodeType !== BlockNodeType.editable)
        return '';
    return block.children.map(delta => typeof delta.insert === 'string' ? delta.insert : '\ufffc').join('');
}

function snapshotDeltas(snapshot: IBlockSnapshot, blockId: string): DeltaInsert[] {
    if (snapshot.nodeType !== BlockNodeType.root && snapshot.nodeType !== BlockNodeType.block) {
        return [];
    }
    const block = snapshot.children.find(child => child.id === blockId);
    if (!block || block.nodeType !== BlockNodeType.editable)
        return [];
    return structuredClone(block.children);
}

function exchange(left: Y.Doc, right: Y.Doc): void {
    const leftUpdate = Y.encodeStateAsUpdate(left);
    const rightUpdate = Y.encodeStateAsUpdate(right);
    Y.applyUpdate(left, rightUpdate);
    Y.applyUpdate(right, leftUpdate);
}
