/**
 * Reactive disposable resource tracking and abort signals scoped to Svelte 5 components and effects.
 *
 * @module ttunlov:svelte/reactivity
 */
import { effect, onDestroy } from "svelte";

import type { AsyncDisposable, Disposable } from "ttunlov:shared/types";
import { runInSvelteContext } from "ttunlov:svelte/_internal/context";

/**
 * Options for {@link useAsyncDisposable}.
 */
export interface UseAsyncDisposableOptions {
  /**
   * Optional handler invoked if `[Symbol.asyncDispose]()` rejects.
   *
   * @default `undefined`
   */
  readonly onError?: (error: unknown) => void;
}

function trackDisposable<T>(
  getResource: () => T | null | undefined,
  dispose: (resource: T) => void,
): void {
  let activeResource: T | null | undefined = null;
  runInSvelteContext(() => {
    effect(() => {
      const nextResource = getResource();
      if (
        activeResource !== null &&
        activeResource !== undefined &&
        activeResource !== nextResource
      ) {
        dispose(activeResource);
      }
      activeResource = nextResource;
      return () => {
        if (activeResource !== null && activeResource !== undefined) {
          const toDispose = activeResource;
          activeResource = null;
          dispose(toDispose);
        }
      };
    });
  });
}

/**
 * Tracks `getResource()` in a `$effect`. Disposes the prior `Disposable` whenever the getter
 * returns a new value (or `null`/`undefined`) or the component/effect unmounts.
 *
 * @param getResource Reactive getter returning the active `Disposable`.
 * @throws `SvelteContextError` When called outside an active Svelte 5 component or effect tree.
 *
 * @example
 * ```svelte
 * <script lang="ts">
 *   import { getAbortSignal } from "svelte";
 *
 *   import type { AssetStore } from "ttunlov:shared/assets";
 *   import { useDisposable } from "ttunlov:svelte/reactivity";
 *
 *   interface Props {
 *     readonly avatarStore: AssetStore;
 *     readonly avatarPath: string;
 *   }
 *
 *   let { avatarStore, avatarPath }: Props = $props();
 *   const avatar = $derived(await avatarStore.acquire(avatarPath, { signal: getAbortSignal() }));
 *   useDisposable(() => avatar);
 * </script>
 *
 * <img src={avatar.url} alt="Profile avatar" />
 * ```
 */
export function useDisposable(getResource: () => Readonly<Disposable> | null | undefined): void {
  trackDisposable(getResource, (resource) => {
    resource[Symbol.dispose]();
  });
}

/**
 * Tracks `getResource()` in a `$effect`. Calls `[Symbol.asyncDispose]()` on the prior
 * `AsyncDisposable` whenever the getter returns a new value (or `null`/`undefined`) or the
 * component/effect unmounts.
 *
 * @param getResource Reactive getter returning the active `AsyncDisposable`.
 * @param options Optional error handler for rejected async disposal promises.
 * @throws `SvelteContextError` When called outside an active Svelte 5 component or effect tree.
 *
 * @example
 * ```svelte
 * <script lang="ts">
 *   import type { AsyncDisposable } from "ttunlov:shared/types";
 *   import { useAsyncDisposable } from "ttunlov:svelte/reactivity";
 *
 *   interface Props {
 *     readonly connection: AsyncDisposable | null;
 *   }
 *
 *   let { connection }: Props = $props();
 *   useAsyncDisposable(() => connection, {
 *     onError(error) {
 *       console.error("Failed to close connection:", error);
 *     },
 *   });
 * </script>
 * ```
 */
export function useAsyncDisposable(
  getResource: () => Readonly<AsyncDisposable> | null | undefined,
  options?: UseAsyncDisposableOptions,
): void {
  trackDisposable(getResource, (resource) => {
    const disposalPromise = Promise.resolve(resource[Symbol.asyncDispose]());
    if (options?.onError === undefined) {
      void disposalPromise;
    } else {
      void disposalPromise.catch(options.onError);
    }
  });
}

/**
 * Returns an `AbortSignal` scoped to the current Svelte 5 component or effect tree.
 *
 * The signal is aborted automatically when the enclosing component unmounts (registered
 * synchronously via `onDestroy`) or when the enclosing `$effect` / `$effect.root()` is destroyed.
 *
 * @returns An `AbortSignal` that aborts on unmount or effect teardown.
 * @throws `SvelteContextError` When called outside an active Svelte 5 component or effect tree.
 *
 * @example
 * ```svelte
 * <script lang="ts">
 *   import { useAbortSignal } from "ttunlov:svelte/reactivity";
 *
 *   const signal = useAbortSignal();
 *   const response = await fetch("https://example.com/status", { signal });
 *   const status = await response.text();
 * </script>
 *
 * <p>{status}</p>
 * ```
 */
export function useAbortSignal(): AbortSignal {
  const controller = new AbortController();
  try {
    onDestroy(() => {
      controller.abort();
    });
    return controller.signal;
  } catch {
    // Fall back to `$effect` cleanup when called inside `$effect.root()` or a reactive effect
    // outside synchronous component initialization.
  }

  runInSvelteContext(() => {
    effect(() => {
      return () => {
        controller.abort();
      };
    });
  });
  return controller.signal;
}
