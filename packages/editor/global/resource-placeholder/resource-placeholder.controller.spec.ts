import {
    imageResourcePlaceholderAdapter,
    ResourcePlaceholderAdapter,
    ResourcePlaceholderController,
} from './index';

describe('ResourcePlaceholderController', () => {
    it('coordinates loading, error, retry, ready, and cleanup on one stable frame', () => {
        const frame = document.createElement('div');
        const image = document.createElement('img');
        frame.append(image);
        const handlers: {
            ready?: () => void;
            error?: () => void;
        } = {};
        const retry = vi.fn().mockName('retry');
        const states: string[] = [];
        const adapter: ResourcePlaceholderAdapter<HTMLImageElement> = {
            kind: 'test-image',
            subscribe: (_element, nextHandlers) => {
                handlers.ready = nextHandlers.ready;
                handlers.error = nextHandlers.error;
                return () => {
                    handlers.ready = undefined;
                    handlers.error = undefined;
                };
            },
            isReady: () => false,
            readIntrinsicSize: () => ({ width: 640, height: 360, ar: 16 / 9 }),
            retry,
        };
        const intrinsicSize = vi.fn().mockName('intrinsicSize');
        const controller = new ResourcePlaceholderController(frame, {
            onStateChange: state => states.push(state),
            onIntrinsicSize: intrinsicSize,
        });

        controller.bind({
            element: image,
            adapter,
            resourceKey: 'image-a',
        });
        expect(controller.state).toBe('loading');

        handlers.error?.();
        expect(controller.state).toBe('error');

        frame.querySelector<HTMLButtonElement>('.bc-resource-placeholder__retry')!
            .click();
        expect(retry).toHaveBeenCalledTimes(1);
        expect(retry).toHaveBeenCalledWith(image);
        expect(controller.state).toBe('loading');

        handlers.ready?.();
        expect(controller.state).toBe('ready');
        expect(intrinsicSize).toHaveBeenCalledTimes(1);
        expect(intrinsicSize).toHaveBeenCalledWith({
            width: 640,
            height: 360,
            ar: 16 / 9,
        });

        controller.destroy();
        expect(frame.classList.contains('bc-resource-placeholder-frame')).toBe(false);
        expect(frame.querySelector('.bc-resource-placeholder')).toBeNull();
        expect(states).toContain('error');
    });

    it('enters ready immediately without flashing loading state when the bound element is already ready', async () => {
        const frame = document.createElement('div');
        const image = document.createElement('img');
        frame.append(image);
        const states: string[] = [];
        const subscribe = vi.fn().mockName('subscribe').mockReturnValue(() => undefined);
        const intrinsicSize = vi.fn().mockName('intrinsicSize');
        const adapter: ResourcePlaceholderAdapter<HTMLImageElement> = {
            kind: 'cached-image',
            subscribe,
            isReady: () => true,
            readIntrinsicSize: () => ({ width: 320, height: 180, ar: 16 / 9 }),
            retry: vi.fn(),
        };
        const controller = new ResourcePlaceholderController(frame, {
            onStateChange: state => states.push(state),
            onIntrinsicSize: intrinsicSize,
        });

        controller.bind({
            element: image,
            adapter,
            resourceKey: 'https://cdn.example.com/cached.png',
        });

        expect(controller.state).toBe('ready');
        expect(frame.dataset['bcResourceState']).toBe('ready');
        expect(states).toEqual(['idle', 'ready']);
        expect(states).not.toContain('loading');
        expect(subscribe).not.toHaveBeenCalled();
        expect(intrinsicSize).not.toHaveBeenCalled();

        await Promise.resolve();
        expect(intrinsicSize).toHaveBeenCalledTimes(1);
        expect(intrinsicSize).toHaveBeenCalledWith({
            width: 320,
            height: 180,
            ar: 16 / 9,
        });
        controller.destroy();
    });

    it('enters error immediately instead of hanging in loading when a bound image has already failed', () => {
        const frame = document.createElement('div');
        const image = document.createElement('img');
        image.setAttribute('src', './missing-relative.png');
        Object.defineProperty(image, 'complete', { value: true, configurable: true });
        Object.defineProperty(image, 'naturalWidth', { value: 0, configurable: true });
        Object.defineProperty(image, 'naturalHeight', { value: 0, configurable: true });
        frame.append(image);

        const states: string[] = [];
        const controller = new ResourcePlaceholderController(frame, {
            onStateChange: state => states.push(state),
        });

        controller.bind({
            element: image,
            adapter: imageResourcePlaceholderAdapter,
            resourceKey: './missing-relative.png',
        });

        expect(imageResourcePlaceholderAdapter.isError?.(image)).toBe(true);
        expect(controller.state).toBe('error');
        expect(frame.dataset['bcResourceState']).toBe('error');
        expect(states).toEqual(['idle', 'error']);
        expect(states).not.toContain('loading');
        controller.destroy();
    });
});
