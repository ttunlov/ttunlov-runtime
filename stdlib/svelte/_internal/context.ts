/**
 * `ttunlov:svelte/_internal/context`: Internal Svelte context helpers shared
 * across `ttunlov:svelte/*` modules.
 *
 * @module
 * @internal
 */
import { SvelteContextError } from "ttunlov:svelte/errors";

/**
 * Executes a Svelte lifecycle or effect registration callback and converts any
 * thrown context error into a `SvelteContextError`.
 *
 * @param callback Callback invoking Svelte component-context APIs such as `onDestroy` or `effect`.
 * @returns Return value of `callback`.
 * @throws `SvelteContextError` When `callback` throws.
 */
export function runInSvelteContext<Value>(callback: () => Value): Value {
  try {
    return callback();
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : "Missing Svelte component context";
    throw new SvelteContextError(message);
  }
}
