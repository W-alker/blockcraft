import type { Mock } from "vitest";
import { ImageBlockSchema } from './index';
import { deriveInitialImageObjectSize, ImageBlockComponent, } from './image.block';

describe('deriveInitialImageObjectSize', () => {
    it('keeps a small image at its intrinsic width', () => {
        expect(deriveInitialImageObjectSize({ width: 320, height: 200, ar: 1.6 }, 600, 800)).toEqual({
            wr: 40,
            ar: 1.6,
        });
    });

    it('caps a large image at the current parent width', () => {
        expect(deriveInitialImageObjectSize({ width: 1200, height: 600, ar: 2 }, 480, 800)).toEqual({
            wr: 60,
            ar: 2,
        });
    });

    it('waits until parent and root widths are measurable', () => {
        const size = { width: 320, height: 200, ar: 1.6 };

        expect(deriveInitialImageObjectSize(size, 0, 800)).toBeNull();
        expect(deriveInitialImageObjectSize(size, 600, 0)).toBeNull();
    });
});

describe('ImageBlockComponent local preview sizing', () => {
    function createComponent(rootWidth: () => number, parentWidth: number): {
        component: ImageBlockComponent;
        setInitProps: Mock;
    } {
        const component = Object.create(ImageBlockComponent.prototype) as any;
        component._native = { id: 'image', flavour: 'image' };
        component._props = { src: 'local://image', wr: 100 };
        component.doc = {
            isReadonly: false,
            readonlyManager: {
                isReadonly: () => false,
            },
            objectSizing: {
                get rootContentWidth() {
                    return rootWidth();
                },
                getReferenceWidth: () => rootWidth(),
            },
        };
        component.hostElement = document.createElement('div');
        Object.defineProperty(component.hostElement, 'clientWidth', {
            value: parentWidth,
        });
        component._awaitingLocalPreviewSize = true;
        component._pendingIntrinsicSize = null;
        vi.spyOn(component, '_isGone').mockReturnValue(false);
        const setInitProps = vi.spyOn(component, 'setInitProps').mockReturnValue(undefined) as unknown as Mock;
        return { component, setInitProps };
    }

    it('persists wr/ar from the first local preview without Undo history', () => {
        const { component, setInitProps } = createComponent(() => 800, 480);

        component.onImageIntrinsicSize({
            width: 1200,
            height: 600,
            ar: 2,
        });

        expect(setInitProps).toHaveBeenCalledTimes(1);

        expect(setInitProps).toHaveBeenCalledWith({ wr: 60, ar: 2 });
        expect((component as any)._awaitingLocalPreviewSize).toBe(false);
    });

    it('defers the write until root width becomes measurable', () => {
        let rootWidth = 0;
        const { component, setInitProps } = createComponent(() => rootWidth, 480);

        component.onImageIntrinsicSize({
            width: 320,
            height: 200,
            ar: 1.6,
        });
        expect(setInitProps).not.toHaveBeenCalled();

        rootWidth = 800;
        expect((component as any).commitPendingIntrinsicSize()).toBe(true);
        expect(setInitProps).toHaveBeenCalledTimes(1);
        expect(setInitProps).toHaveBeenCalledWith({ wr: 40, ar: 1.6 });
    });

    it('caps an inverse-expanded host width at the unscaled root width', () => {
        const { component } = createComponent(() => 800, 1200);

        expect((component as any).initialAvailableWidth).toBe(800);
    });

    it('backfills complete wr/ar for legacy data without responsive sizing', () => {
        const { component, setInitProps } = createComponent(() => 800, 600);
        (component as any)._props = {
            src: 'https://cdn.example.com/legacy.png',
        };
        (component as any)._awaitingLocalPreviewSize = false;

        component.onImageIntrinsicSize({
            width: 320,
            height: 200,
            ar: 1.6,
        });

        expect(setInitProps).toHaveBeenCalledTimes(1);

        expect(setInitProps).toHaveBeenCalledWith({
            wr: 40,
            ar: 1.6,
        });
    });

    it('migrates legacy pixels without changing the current visual width', () => {
        const { component, setInitProps } = createComponent(() => 800, 480);
        (component as any)._props = {
            src: 'https://cdn.example.com/legacy.png',
            width: 640,
            height: 360,
        };
        (component as any)._awaitingLocalPreviewSize = false;

        component.onImageIntrinsicSize({
            width: 1280,
            height: 720,
            ar: 16 / 9,
        });

        expect(setInitProps).toHaveBeenCalledTimes(1);

        expect(setInitProps).toHaveBeenCalledWith({
            wr: 60,
            ar: 16 / 9,
            width: null,
            height: null,
        });
    });

    it('keeps an existing wr and only backfills a missing ar', () => {
        const { component, setInitProps } = createComponent(() => 800, 480);
        (component as any)._props = {
            src: 'https://cdn.example.com/image.png',
            wr: 75,
        };
        (component as any)._awaitingLocalPreviewSize = false;

        component.onImageIntrinsicSize({
            width: 1200,
            height: 600,
            ar: 2,
        });

        expect(setInitProps).toHaveBeenCalledTimes(1);

        expect(setInitProps).toHaveBeenCalledWith({ ar: 2 });
    });

    it('preserves an oversized authored floating width when intrinsic metadata arrives', () => {
        const { component, setInitProps } = createComponent(() => 800, 800);
        (component as any)._props = { src: 'image.png', width: 1200, height: 600 };
        (component as any).doc.placement = { isInAbsoluteLayout: () => true };
        component.onImageIntrinsicSize({ width: 1200, height: 600, ar: 2 });
        expect(setInitProps).toHaveBeenCalledTimes(1);
        expect(setInitProps).toHaveBeenCalledWith({ wr: 150, ar: 2, width: null, height: null });
    });

    it('does not rewrite complete responsive sizing', () => {
        const { component, setInitProps } = createComponent(() => 800, 480);
        (component as any)._props = {
            src: 'https://cdn.example.com/image.png',
            wr: 75,
            ar: 2,
        };
        (component as any)._awaitingLocalPreviewSize = false;

        component.onImageIntrinsicSize({
            width: 1200,
            height: 600,
            ar: 2,
        });

        expect(setInitProps).not.toHaveBeenCalled();
    });

    it('defers intrinsic size Yjs commits while the block view is retained offscreen', () => {
        const { component, setInitProps } = createComponent(() => 800, 480);
        (component as any)._viewState = 'retained';

        component.onImageIntrinsicSize({
            width: 1200,
            height: 600,
            ar: 2,
        });

        expect(setInitProps).not.toHaveBeenCalled();
        (component as any)._viewState = 'mounted';
        expect((component as any).commitPendingIntrinsicSize()).toBe(true);
        expect(setInitProps).toHaveBeenCalledTimes(1);
        expect(setInitProps).toHaveBeenCalledWith({ wr: 60, ar: 2 });
    });
});

describe('ImageBlockComponent rendered width', () => {
    function createComponent(width: number, referenceWidth: number) {
        const component = Object.create(ImageBlockComponent.prototype) as any;
        component._native = { id: 'image', flavour: 'image' };
        component._props = { src: 'https://cdn.example.com/image.png' };
        component.doc = {
            objectSizing: {
                rootContentWidth: referenceWidth,
                getReferenceWidth: () => referenceWidth,
                resolveForBlock: () => ({ width }),
            },
        };
        return component as ImageBlockComponent;
    }

    it('caps legacy and responsive image widths at the root content width', () => {
        expect(createComponent(1200, 800).renderedWidth).toBe(800);
    });

    it('keeps narrower image widths unchanged', () => {
        expect(createComponent(480, 800).renderedWidth).toBe(480);
    });

    it('leaves floating widths beyond the root content width intact', () => {
        const component = createComponent(1200, 800);
        (component as any).doc.placement = { isInAbsoluteLayout: () => true };
        expect(component.renderedWidth).toBe(1200);
    });
});


describe('image rotation property', () => {
    it('normalizes creation angles while leaving old snapshots sparse', () => {
        expect(ImageBlockSchema.createSnapshot({ src: 'image.png', wr: 50, ar: 2, rotation: -90 }).props)
            .toEqual({ src: 'image.png', wr: 50, ar: 2, rotation: 270 });
        expect(ImageBlockSchema.createSnapshot('image.png').props.rotation).toBeUndefined();
        expect(ImageBlockSchema.createSnapshot({ src: 'image.png', rotation: NaN }).props.rotation).toBeUndefined();
    });
});
