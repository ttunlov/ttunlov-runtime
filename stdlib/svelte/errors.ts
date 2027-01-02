/**
 * Shared error types for `ttunlov:svelte/*` lifecycle and context helpers.
 *
 * @module ttunlov:svelte/errors
 */

/**
 * Thrown synchronously when a `ttunlov:svelte/*` helper (`getWindow()`, `acquireAsset()`,
 * `useDisposable()`, `useAsyncDisposable()`, or `useAbortSignal()`) runs outside an active
 * Svelte 5 component or effect tree, or when the mounted root has no owning `Window`.
 *
 * Inherits `cause`, `message`, `name` (always `"SvelteContextError"`), and `stack` from `Error`.
 *
 * @example
 * ```ts
 * import { SvelteContextError } from "ttunlov:svelte/errors";
 * import { getWindow } from "ttunlov:svelte/window";
 *
 * try {
 *   const win = getWindow();
 *   console.log(`Window: ${win.id}`);
 * } catch (error: unknown) {
 *   if (error instanceof SvelteContextError) {
 *     console.log(`Called outside Svelte component context: ${error.message}`);
 *   } else {
 *     throw error;
 *   }
 * }
 * ```
 */
export class SvelteContextError extends Error {
  /**
   * Creates a new `SvelteContextError` with `name === "SvelteContextError"`.
   *
   * @param message Diagnostic message.
   * @param options Standard `ErrorOptions` (`{ readonly cause?: unknown }`).
   */
  constructor(message?: string, options?: Readonly<ErrorOptions>) {
    super(message, options);
    this.name = "SvelteContextError";
  }
}
