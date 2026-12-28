/**
 * `svelte/reactivity/window`: Reactive viewport dimensions, scroll offsets, window position,
 * scale factor, and network status.
 *
 * Forked from `vendor/svelte/packages/svelte/src/reactivity/window/index.js` (`svelte@5.63.0`)
 * with minimal adaptations for `ttunlov`:
 * - Resolves the owning `Window` via `get_current_window()` instead of an ambient global `window`,
 *   scoping `createSubscriber` instances per `Window` via a `WeakMap`.
 * - Subscribes to native `Window` callbacks (`onResize`, `onMove`, `onScaleFactorChange`) instead
 *   of `requestAnimationFrame` polling or `window.matchMedia`.
 * - Subscribes `online` to `"online"` / `"offline"` on `globalThis` and reads `navigator.onLine`.
 */
import { BROWSER } from "esm-env";
import { get_current_window } from "svelte";
import { on } from "svelte/events";
import { createSubscriber } from "svelte/reactivity";

import type { Window } from "ttunlov:app/window";

interface ReactiveWindowValue<T> {
  readonly current: T | undefined;
}

function createWindowEventSubscriber(
  subscribe: (targetWindow: Window, update: () => void) => (() => void) | void,
): (targetWindow: Window) => void {
  const subscribers = new WeakMap<Window, () => void>();
  return (targetWindow: Window): void => {
    let watch = subscribers.get(targetWindow);
    if (watch === undefined) {
      watch = createSubscriber((update) => subscribe(targetWindow, update));
      subscribers.set(targetWindow, watch);
    }
    watch();
  };
}

function createWindowReactiveValue<T>(
  read: (targetWindow: Window) => T,
  watchWindow: (targetWindow: Window) => void,
): ReactiveWindowValue<T> {
  return {
    get current(): T | undefined {
      if (!BROWSER) {
        return undefined;
      }
      const targetWindow = get_current_window() as Window | null | undefined;
      if (targetWindow === null || targetWindow === undefined) {
        return undefined;
      }
      watchWindow(targetWindow);
      return read(targetWindow);
    },
  };
}

function subscribeDisposable(disposable: Disposable): () => void {
  return () => {
    disposable[Symbol.dispose]();
  };
}

function subscribeDocumentScroll(targetWindow: Window, update: () => void): (() => void) | void {
  const root = targetWindow.document?.documentElement as unknown as EventTarget | null | undefined;
  if (root === null || root === undefined || typeof root.addEventListener !== "function") {
    return undefined;
  }
  return on(root, "scroll", update);
}

const watchDocumentScroll = createWindowEventSubscriber(subscribeDocumentScroll);
const watchWindowResize = createWindowEventSubscriber((targetWindow, update) =>
  subscribeDisposable(targetWindow.onResize(update)),
);
const watchWindowMove = createWindowEventSubscriber((targetWindow, update) =>
  subscribeDisposable(targetWindow.onMove(update)),
);
const watchWindowScaleFactor = createWindowEventSubscriber((targetWindow, update) =>
  subscribeDisposable(targetWindow.onScaleFactorChange(update)),
);

/**
 * Owning `Window.document.documentElement` horizontal scroll offset in logical
 * CSS pixels, updated on `"scroll"`.
 */
export const scrollX = createWindowReactiveValue<number>((targetWindow) => {
  const root = targetWindow.document?.documentElement as unknown as
    | { scrollLeft?: number }
    | undefined;
  return typeof root?.scrollLeft === "number" ? root.scrollLeft : 0;
}, watchDocumentScroll);

/**
 * Owning `Window.document.documentElement` vertical scroll offset in logical
 * CSS pixels, updated on `"scroll"`.
 */
export const scrollY = createWindowReactiveValue<number>((targetWindow) => {
  const root = targetWindow.document?.documentElement as unknown as
    | { scrollTop?: number }
    | undefined;
  return typeof root?.scrollTop === "number" ? root.scrollTop : 0;
}, watchDocumentScroll);

/**
 * Owning `Window` viewport width in logical CSS pixels, updated via
 * `win.onResize()`.
 */
export const innerWidth = createWindowReactiveValue<number>(
  (targetWindow) => targetWindow.getSize().width,
  watchWindowResize,
);

/**
 * Owning `Window` viewport height in logical CSS pixels, updated via
 * `win.onResize()`.
 */
export const innerHeight = createWindowReactiveValue<number>(
  (targetWindow) => targetWindow.getSize().height,
  watchWindowResize,
);

/**
 * Owning `Window` outer frame width in logical CSS pixels, updated via
 * `win.onResize()`.
 */
export const outerWidth: { readonly current: number | undefined } = innerWidth;

/**
 * Owning `Window` outer frame height in logical CSS pixels, updated via
 * `win.onResize()`.
 */
export const outerHeight: { readonly current: number | undefined } = innerHeight;

/**
 * Owning `Window` outer X coordinate in logical CSS pixels, updated via
 * `win.onMove()`.
 */
export const screenLeft = createWindowReactiveValue<number>(
  (targetWindow) => targetWindow.getPosition().x,
  watchWindowMove,
);

/**
 * Owning `Window` outer Y coordinate in logical CSS pixels, updated via
 * `win.onMove()`.
 */
export const screenTop = createWindowReactiveValue<number>(
  (targetWindow) => targetWindow.getPosition().y,
  watchWindowMove,
);

const subscribeOnline = createSubscriber((update) => {
  const target = globalThis as unknown as EventTarget;
  if (typeof target.addEventListener !== "function") {
    return undefined;
  }
  const unsubscribeOnline = on(target, "online", update);
  const unsubscribeOffline = on(target, "offline", update);
  return () => {
    unsubscribeOnline();
    unsubscribeOffline();
  };
});

/**
 * Process-wide `navigator.onLine` network connectivity state, updated on
 * `"online"` / `"offline"` events on `globalThis`.
 */
export const online = {
  /** Current network online state. */
  get current(): boolean {
    if (BROWSER) {
      subscribeOnline();
    }
    return typeof navigator !== "undefined" ? navigator.onLine : true;
  },
};

/**
 * Owning `Window` HiDPI `scaleFactor`, updated via `win.onScaleFactorChange()`.
 */
export const devicePixelRatio = createWindowReactiveValue<number>(
  (targetWindow) => targetWindow.scaleFactor,
  watchWindowScaleFactor,
);
