import {
  createEnvironmentInjector,
  EnvironmentInjector,
  runInInjectionContext,
  type Signal,
} from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { animationFrameSignal } from './animation-frame';

/**
 * Stands in for the browser's frame scheduler. Requests are captured rather than actually
 * scheduled, so a test fires them by hand instead of racing real frame timing.
 */
function installFakeRaf(): { fire: () => void; pending: () => number | null; cancelled: number[] } {
  let nextId = 0;
  let pendingId: number | null = null;
  let pendingCallback: FrameRequestCallback | null = null;
  const cancelled: number[] = [];

  vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback): number => {
    nextId++;
    pendingId = nextId;
    pendingCallback = callback;
    return nextId;
  });

  vi.stubGlobal('cancelAnimationFrame', (handle: number): void => {
    cancelled.push(handle);
    if (handle === pendingId) {
      pendingId = null;
      pendingCallback = null;
    }
  });

  return {
    fire: (): void => {
      const callback = pendingCallback;
      pendingCallback = null;
      callback?.(0);
    },
    pending: () => pendingId,
    cancelled,
  };
}

function setDocumentHidden(hidden: boolean): void {
  Object.defineProperty(document, 'hidden', { configurable: true, get: () => hidden });
}

function fireVisibilityChange(): void {
  document.dispatchEvent(new Event('visibilitychange'));
}

describe('animationFrameSignal', () => {
  let raf: ReturnType<typeof installFakeRaf>;
  let disposers: Array<() => void>;
  let next: number;
  let frame: { value: Signal<number>; destroy: () => void };

  const createFrameSignal = (): { value: Signal<number>; destroy: () => void } => {
    const injector = createEnvironmentInjector([], TestBed.inject(EnvironmentInjector));
    const value = runInInjectionContext(injector, () => animationFrameSignal(() => next++));
    let destroyed = false;
    const destroy = (): void => {
      if (!destroyed) {
        destroyed = true;
        injector.destroy();
      }
    };
    disposers.push(destroy);
    return { value, destroy };
  };

  beforeEach(() => {
    setDocumentHidden(false);
    raf = installFakeRaf();
    next = 0;
    disposers = [];
    frame = createFrameSignal();
  });

  afterEach(() => {
    disposers.forEach((destroy) => destroy());
    vi.unstubAllGlobals();
    Object.defineProperty(document, 'hidden', { configurable: true, value: false });
  });

  it('polls the read function once per driven frame', () => {
    const initial = frame.value();

    raf.fire();
    const afterOne = frame.value();
    raf.fire();
    const afterTwo = frame.value();

    expect(afterOne).toBe(initial + 1);
    expect(afterTwo).toBe(initial + 2);
  });

  it('does not schedule a frame at creation when the document starts hidden', () => {
    vi.unstubAllGlobals();
    setDocumentHidden(true);
    raf = installFakeRaf();

    createFrameSignal();

    expect(raf.pending()).toBeNull();
  });

  it('stops polling and resumes when visibility changes', () => {
    const beforeHide = frame.value();

    setDocumentHidden(true);
    fireVisibilityChange();

    expect(raf.pending()).toBeNull();

    setDocumentHidden(false);
    fireVisibilityChange();

    expect(raf.pending()).not.toBeNull();

    raf.fire();
    expect(frame.value()).toBe(beforeHide + 1);
  });

  it('cancels the pending frame and stops listening for visibility changes on destroy', () => {
    const pendingBeforeDestroy = raf.pending();
    expect(pendingBeforeDestroy).not.toBeNull();

    frame.destroy();

    expect(raf.cancelled).toContain(pendingBeforeDestroy);

    const valueAtDestroy = frame.value();
    setDocumentHidden(true);
    fireVisibilityChange();
    setDocumentHidden(false);
    fireVisibilityChange();

    // No new frame was scheduled after destroy, so nothing is left to fire.
    expect(raf.pending()).toBeNull();
    expect(frame.value()).toBe(valueAtDestroy);
  });
});
