import { focusAfterImageInsertion } from './after-insertion';

describe('explicit image insertion selection', () => {
    it('places the caret after the image through the model selection API', () => {
        const setGapCursor = vi.fn().mockName('setGapCursor');
        const stopCapturing = vi.fn().mockName('stopCapturing');
        const doc = { selection: { setGapCursor }, crud: { undoManager: { stopCapturing } } };
        expect(focusAfterImageInsertion(doc as any, { id: 'image', flavour: 'image' })).toBe(true);
        expect(setGapCursor).toHaveBeenCalledTimes(1);
        expect(setGapCursor).toHaveBeenCalledWith('image', 'after', true);
        expect(stopCapturing).toHaveBeenCalled();
    });

    it('leaves other block insertion policies to their callers', () => {
        const setGapCursor = vi.fn().mockName('setGapCursor');
        const doc = { selection: { setGapCursor } };
        expect(focusAfterImageInsertion(doc as any, { id: 'video', flavour: 'video' })).toBe(false);
        expect(setGapCursor).not.toHaveBeenCalled();
    });
});
