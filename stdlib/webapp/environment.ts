/**
 * `ttunlov:webapp/environment`: Isomorphic runtime environment flags
 * (`IS_BROWSER`, `IS_SERVER`, `isHotReloadEnabled`) enabling dead-code
 * elimination between browser bundles and native server binaries.
 *
 * @module
 */

import { IS_HOT_RELOAD_ENABLED } from "ttunlov:platform/hot-reload";
import { isHotReloadScopeActive } from "ttunlov:webapp/_internal/scopes";

declare const $ttunlov_is_browser: boolean;

/**
 * Compile-time `true` inside browser bundles (`Bundler.bundleBrowser()`) and
 * `false` in native server binaries. Enables dead-code elimination of
 * browser-only branches on the server.
 *
 * @example
 * ```ts
 * import { IS_BROWSER } from "ttunlov:webapp/environment";
 *
 * if (IS_BROWSER) {
 *   console.log("Running in the browser");
 * }
 * ```
 */
export const IS_BROWSER: boolean = $ttunlov_is_browser;

/**
 * Compile-time `true` in native server binaries and `false` inside browser
 * bundles (`Bundler.bundleBrowser()`). Enables dead-code elimination of
 * server-only branches in browser bundles.
 *
 * @example
 * ```ts
 * import { IS_SERVER } from "ttunlov:webapp/environment";
 *
 * if (IS_SERVER) {
 *   console.log("Running on the server");
 * }
 * ```
 */
export const IS_SERVER: boolean = !$ttunlov_is_browser;

/**
 * Returns `true` when hot-reload / browser live-reload is active:
 * - In the browser: `true` once the `ttunlov:webapp/hot-reload` script has booted.
 * - On the server: `true` inside a `hotReload: true` webapp (`createSSRWebApp`,
 *   `createSPAWebApp`, `createMPAWebApp`, `withLiveReload`, or
 *   `createLiveReloadMiddleware`).
 *
 * @returns Whether hot-reload is active in the current execution context.
 *
 * @example
 * ```ts
 * import { isHotReloadEnabled } from "ttunlov:webapp/environment";
 *
 * console.log(isHotReloadEnabled());
 * ```
 */
const HOT_RELOAD_GLOBAL_KEY = Symbol.for("ttunlov.webapp.hotReload");

export function isHotReloadEnabled(): boolean {
  if (IS_BROWSER) {
    return (globalThis as Readonly<Record<symbol, unknown>>)[HOT_RELOAD_GLOBAL_KEY] === true;
  }
  return IS_HOT_RELOAD_ENABLED || isHotReloadScopeActive();
}
