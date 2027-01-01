/**
 * `ttunlov:platform/hot-reload`: Compile-time hot-reload mode detection and
 * runtime hot-reload event subscription (`IS_HOT_RELOAD_ENABLED`, `onHotReload`).
 *
 * @module
 */

import type { Disposable } from "ttunlov:shared/types";
import { createListenerRegistry } from "ttunlov:shared/listeners";

declare const $ttunlov_is_hot_reload_enabled: boolean;

/**
 * Structured hot-reload update delivered from `ttunlov run --hot-reload` to
 * listeners registered via `onHotReload()`.
 *
 * @example
 * ```ts
 * import type { HotReloadEvent } from "ttunlov:platform/hot-reload";
 *
 * function handleUpdate(event: HotReloadEvent): void {
 *   if (event.type === "css") {
 *     console.log(event.paths.length, event.stylesheets.length);
 *   }
 * }
 * console.log(typeof handleUpdate);
 * ```
 */
export type HotReloadEvent =
  | {
      /** Event discriminant (`"css"` for in-place stylesheet updates). */
      readonly type: "css";
      /** Changed source file paths that triggered this stylesheet update. */
      readonly paths: readonly string[];
      /** Complete list of updated CSS stylesheet texts. */
      readonly stylesheets: readonly string[];
    }
  | {
      /** Event discriminant (`"error"` for rebuild or type-check failures). */
      readonly type: "error";
      /** Human-readable diagnostic message describing the build failure. */
      readonly message: string;
    }
  | {
      /** Event discriminant (`"reload"` for full module/application reload notifications). */
      readonly type: "reload";
      /** Changed source file paths that triggered this reload. */
      readonly paths: readonly string[];
    };

/**
 * Callback invoked when a hot-reload event is delivered to the running host.
 *
 * @example
 * ```ts
 * import type { HotReloadHandler } from "ttunlov:platform/hot-reload";
 *
 * const handler: HotReloadHandler = (event) => {
 *   console.log(event.type);
 * };
 * console.log(typeof handler);
 * ```
 */
export type HotReloadHandler = (event: HotReloadEvent) => void;

/**
 * Whether this binary was compiled with `ttunlov run --hot-reload` enabled.
 *
 * Always `false` in normal `ttunlov run`, `ttunlov compile`, `ttunlov test`,
 * and browser bundles so hot-reload branches are eliminated in production builds.
 *
 * @example
 * ```ts
 * import { IS_HOT_RELOAD_ENABLED } from "ttunlov:platform/hot-reload";
 *
 * if (IS_HOT_RELOAD_ENABLED) {
 *   console.log("Running under ttunlov run --hot-reload");
 * }
 * ```
 */
export const IS_HOT_RELOAD_ENABLED: boolean = $ttunlov_is_hot_reload_enabled;

const HOT_RELOAD_DISPATCH_KEY = "__ttunlov_dispatch_hot_reload";

const hotReloadListeners = createListenerRegistry<HotReloadHandler>();
let isDispatcherInstalled = false;

function ensureHotReloadDispatcherInstalled(): void {
  if (isDispatcherInstalled) {
    return;
  }
  isDispatcherInstalled = true;
  Reflect.set(globalThis, HOT_RELOAD_DISPATCH_KEY, (event: HotReloadEvent): void => {
    hotReloadListeners.notify(event);
  });
}

/**
 * Subscribes to runtime hot-reload events delivered by the `ttunlov run --hot-reload`
 * development host.
 *
 * @param handler Callback invoked for each incoming `HotReloadEvent`.
 * @returns `Disposable` handle that unsubscribes `handler`.
 * @throws `TypeError` When `handler` is not a function.
 *
 * @example
 * ```ts
 * import { onHotReload } from "ttunlov:platform/hot-reload";
 *
 * using subscription = onHotReload((event) => {
 *   console.log(event.type);
 * });
 * console.log(subscription.disposed);
 * ```
 */
export function onHotReload(handler: HotReloadHandler): Disposable {
  if (typeof handler !== "function") {
    throw new TypeError("onHotReload() handler must be a function");
  }
  ensureHotReloadDispatcherInstalled();
  return hotReloadListeners.add(handler);
}
