import type { ComponentRef } from '@angular/core';
import type { OverlayRef } from '@angular/cdk/overlay';
import { BehaviorSubject, Subject, take } from 'rxjs';
import type { RevisionReviewItem, RevisionReviewState, } from '../../plugins/revision-review';
import { RevisionReviewPopoverComponent } from './revision-review-popover.component';
import { RevisionReviewUiController } from './revision-review-ui.controller';

describe('RevisionReviewUiController', () => {
    function createHarness() {
        const scrollContainer = document.createElement('div');
        const blockHost = document.createElement('div');
        const plainText = document.createElement('c-element');
        const marker = document.createElement('c-element');
        blockHost.dataset['blockId'] = 'block-1';
        // Simulate a stale/legacy paragraph host carrying an inline Revision ID.
        // The controller must still prefer and require the exact inline marker.
        blockHost.setAttribute('data-bc-revision-ids', 'revision-1');
        marker.setAttribute('data-bc-revision-ids', 'revision-1');
        blockHost.append(plainText, marker);
        scrollContainer.append(blockHost);
        document.body.append(scrollContainer);

        const item: RevisionReviewItem = {
            id: 'group-1',
            revisionIds: ['revision-1'],
            kinds: ['text-insert'],
            actors: [{ actorId: 'actor-1', displayName: '评审人' }],
            createdAt: '2026-08-27T00:00:00.000Z',
            updatedAt: '2026-08-27T00:00:00.000Z',
            status: 'pending',
            blockIds: ['block-1'],
            dependsOn: [],
            activeDecisionIds: [],
            overlapConflictIds: [],
        };
        const state: RevisionReviewState = {
            mode: 'track',
            viewMode: 'markup',
            epoch: 1,
            items: [item],
            activeItemId: item.id,
            activeItem: item,
            activeIndex: 0,
            pendingItemCount: 1,
            pendingRevisionCount: 1,
            conflicts: [],
        };
        const state$ = new BehaviorSubject(state);
        const intent = new Subject<any>();
        const componentRef = {
            instance: { intent },
            setInput: vi.fn().mockName('setInput'),
        } as unknown as ComponentRef<RevisionReviewPopoverComponent>;
        const keydown$ = new Subject<KeyboardEvent>();
        const outside$ = new Subject<MouseEvent>();
        const overlayRef = {
            keydownEvents: () => keydown$,
            outsidePointerEvents: () => outside$,
            updatePosition: vi.fn().mockName('updatePosition'),
        } as unknown as OverlayRef;
        const disposeOverlay = vi.fn().mockName('disposeOverlay');
        const releaseLease = vi.fn().mockName('releaseLease');
        const acquireBlockViewLease = vi.fn().mockName('acquireBlockViewLease').mockReturnValue(releaseLease);
        const createConnectedOverlay = vi.fn().mockName('createConnectedOverlay').mockImplementation((_options: unknown, close$: Subject<void>) => {
            close$.pipe(take(1)).subscribe(() => disposeOverlay());
            return { componentRef, overlayRef };
        });
        const navigateToBlock = vi.fn().mockName('navigateToBlock').mockResolvedValue(true);
        let destroyCallback: () => void = () => undefined;
        const doc = {
            scrollContainer,
            model: {
                exists: vi.fn().mockName('exists').mockReturnValue(true),
            },
            virtualization: { acquireBlockViewLease },
            navigateToBlock,
            vm: { get: () => ({ instance: { hostElement: blockHost } }) },
            overlayService: { createConnectedOverlay },
            logger: { warn: vi.fn().mockName('warn') },
            messageService: { error: vi.fn().mockName('error') },
            onDestroy: (callback: () => void) => { destroyCallback = callback; },
        };
        const review = {
            state$,
            activate: vi.fn().mockName('activate').mockReturnValue(item),
            keep: vi.fn().mockName('keep'),
            revert: vi.fn().mockName('revert'),
            keepAll: vi.fn().mockName('keepAll'),
            revertAll: vi.fn().mockName('revertAll'),
            resolveOverlap: vi.fn().mockName('resolveOverlap'),
            previous: vi.fn().mockName('previous').mockReturnValue(null),
            next: vi.fn().mockName('next').mockReturnValue(null),
        };
        const controller = new RevisionReviewUiController(doc as any, review as any);
        const cleanup = () => {
            controller.destroy();
            state$.complete();
            intent.complete();
            keydown$.complete();
            outside$.complete();
            scrollContainer.remove();
        };
        return {
            acquireBlockViewLease,
            blockHost,
            cleanup,
            controller,
            createConnectedOverlay,
            disposeOverlay,
            destroy: () => destroyCallback(),
            marker,
            navigateToBlock,
            plainText,
            releaseLease,
            review,
            state$,
        };
    }

    it('reveals an offscreen item with one block lease and anchors to its exact marker', async () => {
        const h = createHarness();

        expect(await h.controller.reveal('group-1')).toBe(true);
        expect(h.review.activate).toHaveBeenCalledTimes(1);
        expect(h.review.activate).toHaveBeenCalledWith('group-1');
        expect(h.acquireBlockViewLease).toHaveBeenCalledTimes(1);
        expect(h.acquireBlockViewLease).toHaveBeenCalledWith(['block-1']);
        expect(h.navigateToBlock).toHaveBeenCalledTimes(1);
        expect(h.navigateToBlock).toHaveBeenCalledWith('block-1');
        expect(h.createConnectedOverlay).toHaveBeenCalled();
        expect(vi.mocked(h.createConnectedOverlay).mock.lastCall![0].target).toBe(h.marker);

        h.controller.close();
        expect(h.releaseLease).toHaveBeenCalledTimes(1);
        h.cleanup();
    });

    it('uses one delegated marker listener and releases UI state on document destroy', () => {
        const h = createHarness();
        expect(h.controller.attach()).toBe(true);

        h.marker.click();
        expect(h.review.activate).toHaveBeenCalledTimes(1);
        expect(h.review.activate).toHaveBeenCalledWith('group-1');
        expect(h.acquireBlockViewLease).toHaveBeenCalledTimes(1);
        expect(h.acquireBlockViewLease).toHaveBeenCalledWith(['block-1']);

        h.destroy();
        expect(h.releaseLease).toHaveBeenCalledTimes(1);
        h.marker.click();
        expect(h.review.activate).toHaveBeenCalledTimes(1);
        h.cleanup();
    });

    it('does not open a text Revision popover from an unmodified paragraph area', () => {
        const h = createHarness();
        expect(h.controller.attach()).toBe(true);

        h.plainText.click();

        expect(h.review.activate).not.toHaveBeenCalled();
        expect(h.createConnectedOverlay).not.toHaveBeenCalled();
        h.cleanup();
    });

    it('still opens a block Revision popover from its block host', () => {
        const h = createHarness();
        expect(h.controller.attach()).toBe(true);
        const current = h.state$.value;
        const blockItem = {
            ...current.items[0],
            kinds: ['block-delete'] as const,
        };
        h.state$.next({
            ...current,
            items: [blockItem],
            activeItem: blockItem,
        });

        h.blockHost.click();

        expect(h.review.activate).toHaveBeenCalledTimes(1);

        expect(h.review.activate).toHaveBeenCalledWith('group-1');
        expect(h.createConnectedOverlay).toHaveBeenCalled();
        expect(vi.mocked(h.createConnectedOverlay).mock.lastCall![0].target)
            .toBe(h.blockHost);
        h.cleanup();
    });

    it('does not open an inline popover for a resolved review item', () => {
        const h = createHarness();
        expect(h.controller.attach()).toBe(true);
        const current = h.state$.value;
        const accepted = { ...current.items[0], status: 'accepted' as const };
        h.state$.next({
            ...current,
            items: [accepted],
            activeItem: accepted,
            pendingItemCount: 0,
            pendingRevisionCount: 0,
        });

        h.marker.click();

        expect(h.review.activate).not.toHaveBeenCalled();
        expect(h.createConnectedOverlay).not.toHaveBeenCalled();
        h.cleanup();
    });

    it('disposes the previous popover before opening the next review item', async () => {
        const h = createHarness();

        expect(await h.controller.reveal('group-1')).toBe(true);
        expect(await h.controller.reveal('group-1')).toBe(true);

        expect(h.createConnectedOverlay).toHaveBeenCalledTimes(2);
        expect(h.disposeOverlay).toHaveBeenCalledTimes(1);
        expect(h.releaseLease).toHaveBeenCalledTimes(1);

        h.controller.close();
        expect(h.disposeOverlay).toHaveBeenCalledTimes(2);
        expect(h.releaseLease).toHaveBeenCalledTimes(2);
        h.cleanup();
    });
});
