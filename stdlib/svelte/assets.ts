/**
 * Component-lifecycle-scoped asset acquisition for Svelte 5 components.
 *
 * @module ttunlov:svelte/assets
 */
import { onDestroy } from "svelte";

import type { Asset, AssetAcquireOptions, AssetStore } from "ttunlov:shared/assets";
import { runInSvelteContext } from "ttunlov:svelte/_internal/context";

/**
 * Acquires an asset scoped to the current Svelte 5 component lifecycle for top-level `await` in
 * `<script lang="ts">`.
 *
 * Registers `onDestroy` before awaiting `store.acquire()`, links an internal `AbortController`
 * with `options?.signal`, aborts on unmount (or disposes immediately if resolved after unmount),
 * and disposes the `Asset` on unmount.
 *
 * @param store Source store from `ttunlov:shared/assets`.
 * @param path Asset path in `store`.
 * @param options Cancellation signal.
 * @returns `Promise<Asset>` scoped to the component.
 * @throws `AssetError` When asset loading fails or is aborted (`ttunlov:shared/assets`).
 * @throws `SvelteContextError` When called outside a Svelte 5 component initialization context.
 *
 * @example
 * ```svelte
 * <script lang="ts">
 *   import type { AssetStore } from "ttunlov:shared/assets";
 *   import { acquireAsset } from "ttunlov:svelte/assets";
 *
 *   interface Props {
 *     readonly embeddedAssets: AssetStore;
 *   }
 *
 *   let { embeddedAssets }: Props = $props();
 *   const banner = await acquireAsset(embeddedAssets, "images/banner.webp");
 * </script>
 *
 * <section class="hero" style:--banner={`url("${banner.url}")`}>
 *   <h1>Welcome</h1>
 * </section>
 *
 * <style>
 *   .hero {
 *     padding: 24px;
 *     background-image: var(--banner);
 *     background-size: cover;
 *   }
 * </style>
 * ```
 */
export async function acquireAsset(
  store: Readonly<AssetStore>,
  path: string,
  options?: AssetAcquireOptions,
): Promise<Asset> {
  // Register onDestroy synchronously before the first await so unmounting during load
  // aborts the request and deterministically disposes any late-resolving blob URL.
  const controller = new AbortController();
  let isUnmounted = false;
  let acquiredAsset: Asset | null = null;

  if (options?.signal !== undefined) {
    if (options.signal.aborted) {
      controller.abort(options.signal.reason);
    } else {
      options.signal.addEventListener(
        "abort",
        () => {
          controller.abort(options.signal?.reason);
        },
        { once: true, signal: controller.signal },
      );
    }
  }

  runInSvelteContext(() => {
    onDestroy(() => {
      isUnmounted = true;
      controller.abort();
      if (acquiredAsset !== null) {
        const handle = acquiredAsset;
        acquiredAsset = null;
        handle[Symbol.dispose]();
      }
    });
  });

  const asset = await store.acquire(path, { signal: controller.signal });
  if (isUnmounted) {
    asset[Symbol.dispose]();
    return asset;
  }
  acquiredAsset = asset;
  return asset;
}
