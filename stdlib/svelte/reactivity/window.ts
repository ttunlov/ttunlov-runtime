/**
 * Reactive viewport dimensions, scroll offsets, window position,
 * scale factor, and network status.
 *
 * @module svelte/reactivity/window
 * @category Svelte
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
  subscribe: (targetWindow: Readonly<Window>, update: () => void) => (() => void) | void,
): (targetWindow: Readonly<Window>) => void {
  const subscribers = new WeakMap<Readonly<Window>, () => void>();
  return (targetWindow: Readonly<Window>): void => {
    let watch = subscribers.get(targetWindow);
    if (watch === undefined) {
      watch = createSubscriber((update) => subscribe(targetWindow, update));
      subscribers.set(targetWindow, watch);
    }
    watch();
  };
}

function createWindowReactiveValue<T>(
  read: (targetWindow: Readonly<Window>) => T,
  watchWindow: (targetWindow: Readonly<Window>) => void,
): ReactiveWindowValue<T> {
  return {
    get current(): T | undefined {
      if (!BROWSER) {
        return undefined;
      }
      const targetWindow = get_current_window() as Readonly<Window> | null | undefined;
      if (targetWindow === null || targetWindow === undefined) {
        return undefined;
      }
      watchWindow(targetWindow);
      return read(targetWindow);
    },
  };
}

function subscribeDisposable(disposable: Readonly<Disposable>): () => void {
  return () => {
    disposable[Symbol.dispose]();
  };
}

function subscribeDocumentScroll(
  targetWindow: Readonly<Window>,
  update: () => void,
): (() => void) | void {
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
 * Tracks the owning window horizontal scroll offset in logical CSS pixels.
 *
 * @example
 * ```svelte
 * <script lang="ts">
 *   import { scrollX } from "svelte/reactivity/window";
 * </script>
 *
 * <p>Horizontal scroll: {scrollX.current ?? 0}px</p>
 * ```
 */
export const scrollX = createWindowReactiveValue<number>((targetWindow) => {
  const root = targetWindow.document?.documentElement as unknown as
    | { readonly scrollLeft?: number }
    | undefined;
  return typeof root?.scrollLeft === "number" ? root.scrollLeft : 0;
}, watchDocumentScroll);

/**
 * Tracks the owning window vertical scroll offset in logical CSS pixels.
 *
 * @example
 * ```svelte
 * <script lang="ts">
 *   import { scrollY } from "svelte/reactivity/window";
 * </script>
 *
 * <p>Vertical scroll: {scrollY.current ?? 0}px</p>
 * ```
 */
export const scrollY = createWindowReactiveValue<number>((targetWindow) => {
  const root = targetWindow.document?.documentElement as unknown as
    | { readonly scrollTop?: number }
    | undefined;
  return typeof root?.scrollTop === "number" ? root.scrollTop : 0;
}, watchDocumentScroll);

/**
 * Tracks the owning window viewport width in logical CSS pixels.
 *
 * @example
 * ```svelte
 * <script lang="ts">
 *   import { innerWidth } from "svelte/reactivity/window";
 * </script>
 *
 * <p>Viewport width: {innerWidth.current ?? 0}px</p>
 * ```
 */
export const innerWidth = createWindowReactiveValue<number>(
  (targetWindow) => targetWindow.getSize().width,
  watchWindowResize,
);

/**
 * Tracks the owning window viewport height in logical CSS pixels.
 *
 * @example
 * ```svelte
 * <script lang="ts">
 *   import { innerHeight } from "svelte/reactivity/window";
 * </script>
 *
 * <p>Viewport height: {innerHeight.current ?? 0}px</p>
 * ```
 */
export const innerHeight = createWindowReactiveValue<number>(
  (targetWindow) => targetWindow.getSize().height,
  watchWindowResize,
);

/**
 * Tracks the owning window outer frame width in logical CSS pixels.
 *
 * @example
 * ```svelte
 * <script lang="ts">
 *   import { outerWidth } from "svelte/reactivity/window";
 * </script>
 *
 * <p>Outer width: {outerWidth.current ?? 0}px</p>
 * ```
 */
export const outerWidth: { readonly current: number | undefined } = innerWidth;

/**
 * Tracks the owning window outer frame height in logical CSS pixels.
 *
 * @example
 * ```svelte
 * <script lang="ts">
 *   import { outerHeight } from "svelte/reactivity/window";
 * </script>
 *
 * <p>Outer height: {outerHeight.current ?? 0}px</p>
 * ```
 */
export const outerHeight: { readonly current: number | undefined } = innerHeight;

/**
 * Tracks the owning window outer X coordinate in logical CSS pixels.
 *
 * @example
 * ```svelte
 * <script lang="ts">
 *   import { screenLeft } from "svelte/reactivity/window";
 * </script>
 *
 * <p>Window X: {screenLeft.current ?? 0}px</p>
 * ```
 */
export const screenLeft = createWindowReactiveValue<number>(
  (targetWindow) => targetWindow.getPosition().x,
  watchWindowMove,
);

/**
 * Tracks the owning window outer Y coordinate in logical CSS pixels.
 *
 * @example
 * ```svelte
 * <script lang="ts">
 *   import { screenTop } from "svelte/reactivity/window";
 * </script>
 *
 * <p>Window Y: {screenTop.current ?? 0}px</p>
 * ```
 */
export const screenTop = createWindowReactiveValue<number>(
  (targetWindow) => targetWindow.getPosition().y,
  watchWindowMove,
);

const subscribeOnline = createSubscriber((update) => {
  const target = globalThis as unknown as EventTarget;
  if (typeof target.addEventListener !== "function") {
    return;
  }
  const unsubscribeOnline = on(target, "online", update);
  const unsubscribeOffline = on(target, "offline", update);
  return () => {
    unsubscribeOnline();
    unsubscribeOffline();
  };
});

/**
 * Tracks the current network connectivity state from `navigator.onLine`.
 *
 * @example
 * ```svelte
 * <script lang="ts">
 *   import { online } from "svelte/reactivity/window";
 * </script>
 *
 * <p>Status: {online.current ? "Online" : "Offline"}</p>
 * ```
 */
export const online = {
  /** Current network online state. */
  get current(): boolean {
    if (BROWSER) {
      subscribeOnline();
    }
    return typeof navigator === "undefined" ? true : navigator.onLine;
  },
};

/**
 * Tracks the owning window display scale factor.
 *
 * @example
 * ```svelte
 * <script lang="ts">
 *   import { devicePixelRatio } from "svelte/reactivity/window";
 * </script>
 *
 * <p>Scale factor: {devicePixelRatio.current ?? 1}</p>
 * ```
 */
export const devicePixelRatio = createWindowReactiveValue<number>(
  (targetWindow) => targetWindow.scaleFactor,
  watchWindowScaleFactor,
);
