import type { Mock } from "vitest";
import { IdlePrefetchScheduler } from './idle-prefetch-scheduler';

interface FakeWindowHarness {
    ownerWindow: Window;
    setTimeoutSpy: Mock;
    clearTimeoutSpy: Mock;
    requestIdleCallbackSpy: Mock;
    cancelIdleCallbackSpy: Mock;
    timeoutIds(): number[];
    idleIds(): number[];
    timeoutCallback(id: number): () => void;
    idleCallback(id: number): IdleRequestCallback;
    runTimeout(id: number): void;
    runIdle(id: number, deadline?: IdleDeadline): void;
    advanceTime(ms: number): void;
}

function createWindowHarness(withIdleCallback = true): FakeWindowHarness {
    let nextHandle = 0;
    let now = 0;
    const timeouts = new Map<number, () => void>();
    const idleCallbacks = new Map<number, IdleRequestCallback>();

    const setTimeoutSpy = vi.fn().mockName('setTimeout').mockImplementation((handler: TimerHandler) => {
        if (typeof handler !== 'function')
            throw new TypeError('Timer handler must be a function');
        const handle = ++nextHandle;
        timeouts.set(handle, handler as () => void);
        return handle;
    });
    const clearTimeoutSpy = vi.fn().mockName('clearTimeout').mockImplementation((handle: number) => timeouts.delete(handle));
    const requestIdleCallbackSpy = vi.fn().mockName('requestIdleCallback').mockImplementation((callback: IdleRequestCallback) => {
        const handle = ++nextHandle;
        idleCallbacks.set(handle, callback);
        return handle;
    });
    const cancelIdleCallbackSpy = vi.fn().mockName('cancelIdleCallback').mockImplementation((handle: number) => idleCallbacks.delete(handle));

    const ownerWindow = {
        setTimeout: setTimeoutSpy,
        clearTimeout: clearTimeoutSpy,
        performance: { now: () => now },
    } as unknown as Window;
    if (withIdleCallback) {
        Object.assign(ownerWindow, {
            requestIdleCallback: requestIdleCallbackSpy,
            cancelIdleCallback: cancelIdleCallbackSpy,
        });
    }

    return {
        ownerWindow,
        setTimeoutSpy,
        clearTimeoutSpy,
        requestIdleCallbackSpy,
        cancelIdleCallbackSpy,
        timeoutIds: () => [...timeouts.keys()],
        idleIds: () => [...idleCallbacks.keys()],
        timeoutCallback: id => timeouts.get(id)!,
        idleCallback: id => idleCallbacks.get(id)!,
        runTimeout: id => {
            const callback = timeouts.get(id);
            if (!callback)
                throw new Error(`Unknown timeout: ${id}`);
            timeouts.delete(id);
            callback();
        },
        runIdle: (id, deadline = {
            didTimeout: false,
            timeRemaining: () => 8,
        }) => {
            const callback = idleCallbacks.get(id);
            if (!callback)
                throw new Error(`Unknown idle callback: ${id}`);
            idleCallbacks.delete(id);
            callback(deadline);
        },
        advanceTime: ms => {
            now += ms;
        },
    };
}

describe('IdlePrefetchScheduler', () => {
    it('waits for the quiet period and prefers requestIdleCallback', () => {
        const harness = createWindowHarness();
        const scheduler = new IdlePrefetchScheduler(harness.ownerWindow);
        const callback = vi.fn().mockName('callback');

        scheduler.schedule(callback);

        expect(harness.setTimeoutSpy).toHaveBeenCalledTimes(1);

        expect(harness.setTimeoutSpy).toHaveBeenCalledWith(expect.any(Function), 150);
        expect(harness.requestIdleCallbackSpy).not.toHaveBeenCalled();
        expect(callback).not.toHaveBeenCalled();

        harness.runTimeout(harness.timeoutIds()[0]);
        expect(harness.requestIdleCallbackSpy).toHaveBeenCalledTimes(1);
        expect(callback).not.toHaveBeenCalled();

        const deadline: IdleDeadline = {
            didTimeout: true,
            timeRemaining: () => 3,
        };
        harness.runIdle(harness.idleIds()[0], deadline);

        expect(callback).toHaveBeenCalledTimes(1);
        const [received] = vi.mocked(callback).mock.lastCall as [
            IdleDeadline
        ];
        expect(received.didTimeout).toBe(true);
        expect(received.timeRemaining()).toBe(3);
        harness.advanceTime(2);
        expect(received.timeRemaining()).toBe(2);
        harness.advanceTime(3);
        expect(received.timeRemaining()).toBe(0);
        expect(harness.timeoutIds()).toEqual([]);
        expect(harness.idleIds()).toEqual([]);
        expect(harness.requestIdleCallbackSpy).toHaveBeenCalledTimes(1);
        scheduler.dispose();
    });

    it('replaces quiet and idle work without letting stale callbacks run', () => {
        const harness = createWindowHarness();
        const scheduler = new IdlePrefetchScheduler(harness.ownerWindow, 25);
        const first = vi.fn().mockName('first');
        const second = vi.fn().mockName('second');
        const third = vi.fn().mockName('third');

        scheduler.schedule(first);
        const firstQuietId = harness.timeoutIds()[0];
        const staleQuietCallback = harness.timeoutCallback(firstQuietId);
        scheduler.schedule(second);

        expect(harness.clearTimeoutSpy).toHaveBeenCalledWith(firstQuietId);
        staleQuietCallback();
        expect(harness.requestIdleCallbackSpy).not.toHaveBeenCalled();

        harness.runTimeout(harness.timeoutIds()[0]);
        const secondIdleId = harness.idleIds()[0];
        const staleIdleCallback = harness.idleCallback(secondIdleId);
        scheduler.schedule(third);

        expect(harness.cancelIdleCallbackSpy).toHaveBeenCalledTimes(1);

        expect(harness.cancelIdleCallbackSpy).toHaveBeenCalledWith(secondIdleId);
        staleIdleCallback({ didTimeout: false, timeRemaining: () => 4 });
        expect(second).not.toHaveBeenCalled();

        harness.runTimeout(harness.timeoutIds()[0]);
        harness.runIdle(harness.idleIds()[0]);

        expect(first).not.toHaveBeenCalled();
        expect(second).not.toHaveBeenCalled();
        expect(third).toHaveBeenCalledTimes(1);
        scheduler.dispose();
    });

    it('schedules a continuation directly and cancels the previous idle slice', () => {
        const harness = createWindowHarness();
        const scheduler = new IdlePrefetchScheduler(harness.ownerWindow);
        const first = vi.fn().mockName('first');
        const second = vi.fn().mockName('second');

        scheduler.scheduleContinuation(first);
        const firstIdleId = harness.idleIds()[0];
        const staleIdleCallback = harness.idleCallback(firstIdleId);

        expect(harness.setTimeoutSpy).not.toHaveBeenCalled();
        expect(harness.requestIdleCallbackSpy).toHaveBeenCalledTimes(1);

        scheduler.scheduleContinuation(second);

        expect(harness.cancelIdleCallbackSpy).toHaveBeenCalledTimes(1);

        expect(harness.cancelIdleCallbackSpy).toHaveBeenCalledWith(firstIdleId);
        expect(harness.setTimeoutSpy).not.toHaveBeenCalled();
        expect(harness.requestIdleCallbackSpy).toHaveBeenCalledTimes(2);

        staleIdleCallback({ didTimeout: false, timeRemaining: () => 4 });
        harness.runIdle(harness.idleIds()[0]);

        expect(first).not.toHaveBeenCalled();
        expect(second).toHaveBeenCalledTimes(1);
        scheduler.dispose();
    });

    it('uses a bounded synthetic deadline when requestIdleCallback is unavailable', () => {
        const harness = createWindowHarness(false);
        const scheduler = new IdlePrefetchScheduler(harness.ownerWindow, 30, 6);
        let receivedDeadline: IdleDeadline | undefined;

        scheduler.schedule(deadline => {
            receivedDeadline = deadline;
        });
        harness.runTimeout(harness.timeoutIds()[0]);

        expect(vi.mocked(harness.setTimeoutSpy).mock.calls.map(args => args[1]))
            .toEqual([30, 0]);
        expect(receivedDeadline).toBeUndefined();

        harness.runTimeout(harness.timeoutIds()[0]);

        expect(receivedDeadline?.didTimeout).toBe(false);
        expect(receivedDeadline?.timeRemaining()).toBe(6);
        harness.advanceTime(2.5);
        expect(receivedDeadline?.timeRemaining()).toBe(3.5);
        harness.advanceTime(10);
        expect(receivedDeadline?.timeRemaining()).toBe(0);
        expect(harness.timeoutIds()).toEqual([]);
        expect(harness.setTimeoutSpy).toHaveBeenCalledTimes(2);
        scheduler.dispose();
    });

    it('uses the fallback budget for a continuation without another quiet delay', () => {
        const harness = createWindowHarness(false);
        const scheduler = new IdlePrefetchScheduler(harness.ownerWindow, 30, 5);
        const stale = vi.fn().mockName('stale');
        let receivedDeadline: IdleDeadline | undefined;

        scheduler.scheduleContinuation(stale);
        const firstFallbackId = harness.timeoutIds()[0];
        const staleFallbackCallback = harness.timeoutCallback(firstFallbackId);

        scheduler.scheduleContinuation(deadline => {
            receivedDeadline = deadline;
        });

        expect(harness.clearTimeoutSpy).toHaveBeenCalledTimes(1);

        expect(harness.clearTimeoutSpy).toHaveBeenCalledWith(firstFallbackId);
        expect(vi.mocked(harness.setTimeoutSpy).mock.calls.map(args => args[1]))
            .toEqual([0, 0]);

        staleFallbackCallback();
        expect(stale).not.toHaveBeenCalled();
        harness.runTimeout(harness.timeoutIds()[0]);

        expect(receivedDeadline?.didTimeout).toBe(false);
        expect(receivedDeadline?.timeRemaining()).toBe(5);
        harness.advanceTime(1.5);
        expect(receivedDeadline?.timeRemaining()).toBe(3.5);
        harness.advanceTime(10);
        expect(receivedDeadline?.timeRemaining()).toBe(0);
        expect(harness.timeoutIds()).toEqual([]);
        scheduler.dispose();
    });

    it('makes cancel and dispose idempotent and rejects scheduling after disposal', () => {
        const harness = createWindowHarness();
        const scheduler = new IdlePrefetchScheduler(harness.ownerWindow);
        const callback = vi.fn().mockName('callback');

        scheduler.schedule(callback);
        harness.runTimeout(harness.timeoutIds()[0]);
        const idleId = harness.idleIds()[0];
        const staleIdleCallback = harness.idleCallback(idleId);

        scheduler.cancel();
        scheduler.cancel();
        expect(harness.cancelIdleCallbackSpy).toHaveBeenCalledTimes(1);
        expect(harness.cancelIdleCallbackSpy).toHaveBeenCalledWith(idleId);
        staleIdleCallback({ didTimeout: false, timeRemaining: () => 4 });
        expect(callback).not.toHaveBeenCalled();

        scheduler.schedule(callback);
        const quietId = harness.timeoutIds()[0];
        scheduler.dispose();
        scheduler.dispose();
        expect(harness.clearTimeoutSpy).toHaveBeenCalledWith(quietId);

        const timeoutCallCount = vi.mocked(harness.setTimeoutSpy).mock.calls.length;
        scheduler.schedule(callback);
        expect(harness.setTimeoutSpy).toHaveBeenCalledTimes(timeoutCallCount);
        expect(callback).not.toHaveBeenCalled();
    });
});
