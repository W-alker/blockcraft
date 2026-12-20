import type { TableColumnSizingContext } from './table-column-sizing-context';
import { TableColumnSizingController } from './table-column-sizing-controller';
import { TableBlockComponent } from './table.block';

function createPendingMeasurement() {
    let resolveFonts!: () => void;
    let rejectFonts!: (error: Error) => void;
    const ready = new Promise<void>((resolve, reject) => {
        resolveFonts = resolve;
        rejectFonts = reject;
    });
    const release = vi.fn().mockName('release');
    const on = vi.fn().mockName('on');
    const off = vi.fn().mockName('off');
    const getModelGrid = vi.fn().mockName('getModelGrid').mockReturnValue(null);
    const updateProps = vi.fn().mockName('updateProps');
    const acquireBlockViewLease = vi.fn().mockName('acquireBlockViewLease').mockReturnValue(release);
    const context = {
        id: 'table-1',
        colLength: 1,
        isReadonly: false,
        hostElement: { isConnected: true, ownerDocument: { fonts: { status: 'loading', ready } } },
        doc: {
            inputManger: { compositionSession: { isActive: false } },
            virtualization: { acquireBlockViewLease },
            yDoc: { on, off },
        },
        getModelGrid,
        updateProps,
    } as unknown as TableColumnSizingContext;
    return {
        controller: new TableColumnSizingController(context), resolveFonts, rejectFonts,
        release, on, off, getModelGrid, updateProps, acquireBlockViewLease
    };
}

describe('TableColumnSizingController asynchronous measurement lifecycle', () => {
    it('keeps pre-view width reads optional but requires the metric query before observing', () => {
        const table = Object.create(TableBlockComponent.prototype) as TableBlockComponent;
        Object.defineProperties(table, {
            hostElement: { value: document.createElement('div') },
            props: { value: { columnSizing: 'auto', colWidths: [120] } },
            parentBlock: { value: null },
            doc: { value: { ngZone: { runOutsideAngular: (run: () => void) => run() } } },
        });
        const controller = Reflect.get(table, 'columnSizing') as TableColumnSizingController;
        try {
            expect(controller.readLayoutColumnWidths()).toEqual([120]);
            expect(() => controller.syncObservation()).toThrowError(TypeError);
        }
        finally {
            controller.disconnectObservation();
        }
    });

    it('cancels pending font measurement on teardown and releases its view lease and listener', async () => {
        const harness = createPendingMeasurement();
        const pending = harness.controller.measureAndFitColumnWidths(0, 1);
        expect(harness.acquireBlockViewLease).toHaveBeenCalledTimes(1);
        expect(harness.acquireBlockViewLease).toHaveBeenCalledWith(['table-1']);
        expect(harness.on).toHaveBeenCalledTimes(1);

        harness.controller.cancelPendingFit();
        harness.resolveFonts();

        await expect(pending).resolves.toEqual(false);
        expect(harness.getModelGrid).not.toHaveBeenCalled();
        expect(harness.updateProps).not.toHaveBeenCalled();
        expect(harness.off).toHaveBeenCalledTimes(1);
        expect(harness.off).toHaveBeenCalledWith('update', vi.mocked(harness.on).mock.lastCall![1]);
        expect(harness.release).toHaveBeenCalledTimes(1);
    });

    it('releases the same listener and lease when font readiness rejects', async () => {
        const harness = createPendingMeasurement();
        const pending = harness.controller.measureAndFitColumnWidths(0, 1);
        const error = new Error('font loading interrupted');
        const rejected = expect(pending).rejects.toEqual(error);
        harness.rejectFonts(error);

        await rejected;
        expect(harness.getModelGrid).not.toHaveBeenCalled();
        expect(harness.updateProps).not.toHaveBeenCalled();
        expect(harness.off).toHaveBeenCalledTimes(1);
        expect(harness.off).toHaveBeenCalledWith('update', vi.mocked(harness.on).mock.lastCall![1]);
        expect(harness.release).toHaveBeenCalledTimes(1);
    });

    it('allows only the newest concurrent request to enter model measurement', async () => {
        const harness = createPendingMeasurement();
        const older = harness.controller.measureAndFitColumnWidths(0, 1);
        const newer = harness.controller.measureAndFitColumnWidths(0, 1);
        harness.resolveFonts();

        await expect(older).resolves.toEqual(false);
        await expect(newer).resolves.toEqual(false);
        expect(harness.getModelGrid).toHaveBeenCalledTimes(1);
        expect(harness.updateProps).not.toHaveBeenCalled();
        expect(vi.mocked(harness.off).mock.calls).toEqual(vi.mocked(harness.on).mock.calls);
        expect(harness.release).toHaveBeenCalledTimes(2);
    });
});
