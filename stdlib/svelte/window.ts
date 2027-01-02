/**
 * Accesses the owning native `Window` for the current mounted Svelte 5 tree.
 *
 * @module ttunlov:svelte/window
 */
import { get_current_window } from "svelte";

import type { Window } from "ttunlov:app/window";
import { SvelteContextError } from "ttunlov:svelte/errors";

/**
 * Returns the owning `Window` for the current mounted Svelte tree
 * (`mount(App, { target: win.document.body })`).
 *
 * @returns Owning `Window` from `ttunlov:app/window`.
 * @throws `SvelteContextError` When called outside a Svelte 5 component tree or when no `Window` is attached.
 *
 * @example
 * ```svelte
 * <script lang="ts">
 *   import { getWindow } from "ttunlov:svelte/window";
 *
 *   const win = getWindow();
 *   win.title = "User Profile";
 * </script>
 *
 * <p>Window ID: {win.id}</p>
 * ```
 */
export function getWindow(): Window {
  const owningWindow = get_current_window();
  if (owningWindow === null || owningWindow === undefined) {
    throw new SvelteContextError(
      "getWindow() must be called inside a Svelte 5 component mounted to a Window",
    );
  }
  return owningWindow as Window;
}
