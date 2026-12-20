import {provideZonelessChangeDetection} from '@angular/core';
import {afterEach, vi} from 'vitest';

// In Vitest 5 browser mode with `isolate: false`, `restoreMocks: true` does not immediately
// restore `window.requestAnimationFrame` / `window.cancelAnimationFrame` spies before the next
// file runs, allowing a queued rAF stub to swallow callbacks in subsequent test files.
const nativeRequestAnimationFrame = window.requestAnimationFrame;
const nativeCancelAnimationFrame = window.cancelAnimationFrame;

afterEach(() => {
  vi.restoreAllMocks();
  if (window.requestAnimationFrame !== nativeRequestAnimationFrame) {
    window.requestAnimationFrame = nativeRequestAnimationFrame;
  }
  if (window.cancelAnimationFrame !== nativeCancelAnimationFrame) {
    window.cancelAnimationFrame = nativeCancelAnimationFrame;
  }
});

export default [provideZonelessChangeDetection()];
