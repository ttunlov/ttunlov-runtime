/**
 * `ttunlov:shared/listeners`: Provides a listener registry with snapshot iteration
 * and idempotent `Disposable` subscriptions.
 *
 * @module
 */
import type { Disposable } from "ttunlov:shared/types";

/**
 * Lifecycle setup callback invoked when a `ListenerRegistry` transitions from
 * `0` to `1` registered listeners. May return a teardown callback that runs
 * when the registry returns to `0` listeners (via disposal or `clear()`).
 *
 * @example
 * ```ts
 * import type { ListenerRegistrySetup } from "ttunlov:shared/listeners";
 * import { createListenerRegistry } from "ttunlov:shared/listeners";
 *
 * const setup: ListenerRegistrySetup = () => {
 *   console.log("Subscribed");
 *   return () => {
 *     console.log("Unsubscribed");
 *   };
 * };
 * const registry = createListenerRegistry<() => void>(setup);
 * using subscription = registry.add(() => {});
 * console.log(`Disposed: ${subscription.disposed}`);
 * ```
 */
export type ListenerRegistrySetup = () => (() => void) | void;

/**
 * Manages a collection of callback listeners with safe snapshot notification
 * and idempotent `Disposable` subscription handles.
 *
 * @example
 * ```ts
 * import type { ListenerRegistry } from "ttunlov:shared/listeners";
 * import { createListenerRegistry } from "ttunlov:shared/listeners";
 *
 * const registry: ListenerRegistry<(count: number) => void> = createListenerRegistry();
 * using subscription = registry.add((count) => {
 *   console.log(`Updated count: ${count}`);
 * });
 * registry.notify(1);
 * console.log(`Active listeners: ${registry.size()}, disposed=${subscription.disposed}`);
 * ```
 */
// oxlint-disable-next-line typescript/prefer-readonly-parameter-types -- generic listener variance requires mutable never[] rest tuple
export interface ListenerRegistry<Listener extends (...argumentsList: never[]) => void> {
  /**
   * Registers `listener` and returns a `Disposable` handle that unregisters it.
   *
   * @param listener Callback to invoke when `notify()` is called.
   * @returns Idempotent `Disposable` handle removing `listener` on disposal.
   */
  add(listener: Listener): Disposable;
  /**
   * Removes all registered listeners.
   */
  clear(): void;
  /**
   * Invokes a snapshot of currently registered listeners with `argumentsList`.
   *
   * Self-disposal or new registrations performed inside a listener do not skip
   * subsequent listeners in the current notification cycle.
   *
   * @param argumentsList Arguments forwarded to each listener.
   */
  notify(...argumentsList: Parameters<Listener>): void;
  /**
   * Returns the current number of registered listeners.
   *
   * @returns Count of currently registered listeners.
   */
  size(): number;
  /**
   * Returns a shallow snapshot copy of the currently registered listeners.
   *
   * @returns Immutable array copy of registered listeners in insertion order.
   */
  snapshot(): readonly Listener[];
}

/**
 * Creates a listener registry that snapshots before iterating so self-disposal
 * inside a listener never skips subsequent listeners.
 *
 * @param setup Optional lifecycle hook invoked on the `0 -> 1` listener transition.
 *   Its returned teardown callback (if any) runs on the `1 -> 0` transition or `clear()`.
 * @returns Empty `ListenerRegistry` instance.
 *
 * @example
 * ```ts
 * import { createListenerRegistry } from "ttunlov:shared/listeners";
 *
 * const onMessage = createListenerRegistry<(message: string) => void>();
 * const subscription = onMessage.add((message) => {
 *   console.log(`Received: ${message}`);
 *   subscription[Symbol.dispose]();
 * });
 *
 * onMessage.notify("first");
 * onMessage.notify("second");
 * console.log(`Remaining listeners: ${onMessage.size()}`);
 * ```
 */
// oxlint-disable-next-line typescript/prefer-readonly-parameter-types -- generic listener variance requires mutable never[] rest tuple
export function createListenerRegistry<Listener extends (...argumentsList: never[]) => void>(
  setup?: ListenerRegistrySetup,
): ListenerRegistry<Listener> {
  const listeners: Listener[] = [];
  let teardown: (() => void) | undefined;

  return {
    add(listener: Listener): Disposable {
      const wasEmpty = listeners.length === 0;
      listeners.push(listener);
      if (wasEmpty && setup !== undefined) {
        const cleanup = setup();
        if (typeof cleanup === "function") {
          teardown = cleanup;
        }
      }
      let isDisposed = false;
      return {
        get disposed(): boolean {
          return isDisposed;
        },
        [Symbol.dispose](): void {
          if (isDisposed) {
            return;
          }
          isDisposed = true;
          const listenerIndex = listeners.indexOf(listener);
          if (listenerIndex !== -1) {
            listeners.splice(listenerIndex, 1);
            if (listeners.length === 0 && teardown !== undefined) {
              const cleanup = teardown;
              teardown = undefined;
              cleanup();
            }
          }
        },
      };
    },
    notify(...argumentsList: Parameters<Listener>): void {
      const currentSnapshot = listeners.slice();
      for (let index = 0; index < currentSnapshot.length; index += 1) {
        const listener = currentSnapshot[index];
        if (listener !== undefined) {
          listener(...argumentsList);
        }
      }
    },
    clear(): void {
      if (listeners.length === 0) {
        return;
      }
      listeners.length = 0;
      if (teardown !== undefined) {
        const cleanup = teardown;
        teardown = undefined;
        cleanup();
      }
    },
    snapshot(): readonly Listener[] {
      return listeners.slice();
    },
    size(): number {
      return listeners.length;
    },
  };
}
