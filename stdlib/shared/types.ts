/**
 * Defines shared resource disposal, immutability, and color types.
 *
 * @module ttunlov:shared/types
 */

/**
 * Extends `globalThis.AsyncDisposable`. Calling `[Symbol.asyncDispose]()`
 * immediately sets `disposed` to `true`, drains and closes the underlying
 * resource (listener, socket, worker, window, or tray icon), and resolves.
 * Repeated calls are no-ops.
 *
 * Inherited methods:
 * - `[Symbol.asyncDispose](): Promise<void>`: Closes the resource and releases
 *   all handles.
 *
 * @example
 * ```ts
 * import type { AsyncDisposable } from "ttunlov:shared/types";
 *
 * class ScopedAsyncQueue implements AsyncDisposable {
 *   #disposed = false;
 *
 *   get disposed(): boolean {
 *     return this.#disposed;
 *   }
 *
 *   async [Symbol.asyncDispose](): Promise<void> {
 *     if (this.#disposed) {
 *       return;
 *     }
 *     this.#disposed = true;
 *     await Promise.resolve();
 *   }
 * }
 *
 * async function closeAll(resources: readonly AsyncDisposable[]): Promise<void> {
 *   for (const resource of resources) {
 *     if (!resource.disposed) {
 *       await resource[Symbol.asyncDispose]();
 *     }
 *   }
 * }
 *
 * await using queue = new ScopedAsyncQueue();
 * console.log(`Queue active: ${!queue.disposed}`);
 * await closeAll([]);
 * ```
 */
export interface AsyncDisposable extends globalThis.AsyncDisposable {
  /** `true` once disposal begins or the resource closes. */
  readonly disposed: boolean;
  /** Closes the resource and releases all handles. */
  readonly [Symbol.asyncDispose]: () => Promise<void>;
}

/**
 * Extends `globalThis.Disposable`. Calling `[Symbol.dispose]()` sets `disposed`
 * to `true` and releases the subscription or native handle. Repeated calls are
 * no-ops.
 *
 * Inherited methods:
 * - `[Symbol.dispose](): void`: Releases the resource or unregisters the
 *   subscription.
 *
 * @example
 * ```ts
 * import type { Disposable } from "ttunlov:shared/types";
 *
 * class ScopedTimer implements Disposable {
 *   #disposed = false;
 *   readonly #timerId: ReturnType<typeof setInterval>;
 *
 *   constructor(intervalMilliseconds: number, onTick: () => void) {
 *     this.#timerId = setInterval(onTick, intervalMilliseconds);
 *   }
 *
 *   get disposed(): boolean {
 *     return this.#disposed;
 *   }
 *
 *   [Symbol.dispose](): void {
 *     if (this.#disposed) {
 *       return;
 *     }
 *     clearInterval(this.#timerId);
 *     this.#disposed = true;
 *   }
 * }
 *
 * {
 *   using heartbeat = new ScopedTimer(1000, () => {
 *     console.log("tick");
 *   });
 *   console.log(`Heartbeat active: ${!heartbeat.disposed}`);
 * }
 * ```
 */
export interface Disposable extends globalThis.Disposable {
  /** `true` after `[Symbol.dispose]()`. */
  readonly disposed: boolean;
  /** Releases the resource or unregisters the subscription. */
  readonly [Symbol.dispose]: () => void;
}

/**
 * 24-bit RGB color channel values (`0` to `255`).
 *
 * @example
 * ```ts
 * import type { RGBColor } from "ttunlov:shared/types";
 *
 * const surface: RGBColor = { red: 30, green: 34, blue: 42 };
 * console.log(surface.red, surface.green, surface.blue);
 * ```
 */
export interface RGBColor {
  /** Blue channel (`0` to `255`). */
  readonly blue: number;
  /** Green channel (`0` to `255`). */
  readonly green: number;
  /** Red channel (`0` to `255`). */
  readonly red: number;
}

/**
 * 32-bit RGBA color channel values (`0` to `255`).
 *
 * @example
 * ```ts
 * import type { RGBAColor } from "ttunlov:shared/types";
 *
 * const accent: RGBAColor = { red: 97, green: 175, blue: 239, alpha: 255 };
 * console.log(accent.alpha);
 * ```
 */
export interface RGBAColor extends RGBColor {
  /** Alpha channel (`0` to `255`). */
  readonly alpha: number;
}
