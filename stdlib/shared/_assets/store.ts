/**
 * Reference-counted `AssetStore` implementation with in-flight deduplication.
 *
 * @module ttunlov:shared/_assets/store
 * @internal
 */
import type {
  Asset,
  AssetAcquireOptions,
  AssetStore,
  AssetStoreOptions,
} from "ttunlov:shared/_assets/types";
import { createAbortScope, getAbortReason } from "ttunlov:async/abort";
import { createDeduplicatingRunner } from "ttunlov:async/deduplicate";
import { normalizeRelativePath } from "ttunlov:platform/path";
import { AssetError } from "ttunlov:shared/_assets/types";

interface AssetCacheEntry {
  createHandle(assetPath: string): Asset;
  evict(): void;
  isRevoked(): boolean;
  pin(): void;
  revoke(): void;
}

function createAssetEntry(
  blob: Readonly<Blob>,
  deleteFromCache: () => void,
): Readonly<AssetCacheEntry> {
  const objectURL = URL.createObjectURL(blob);
  const byteSize = blob.size;
  const mimeType = blob.type;
  let referenceCount = 0;
  let isEntryPinned = false;
  let isEntryRevoked = false;

  function revoke(): void {
    if (isEntryRevoked) {
      return;
    }
    isEntryRevoked = true;
    deleteFromCache();
    URL.revokeObjectURL(objectURL);
  }

  return {
    isRevoked(): boolean {
      return isEntryRevoked;
    },
    pin(): void {
      isEntryPinned = true;
    },
    evict(): void {
      isEntryPinned = false;
      if (referenceCount <= 0) {
        revoke();
      }
    },
    revoke,
    createHandle(assetPath: string): Asset {
      let isHandleDisposed = false;
      referenceCount += 1;
      return {
        get path(): string {
          return assetPath;
        },
        get size(): number {
          return byteSize;
        },
        get type(): string {
          return mimeType;
        },
        get url(): string {
          return objectURL;
        },
        get disposed(): boolean {
          return isHandleDisposed;
        },
        [Symbol.dispose](): void {
          if (isHandleDisposed) {
            return;
          }
          isHandleDisposed = true;
          referenceCount -= 1;
          if (referenceCount <= 0 && !isEntryPinned) {
            revoke();
          }
        },
      };
    },
  };
}

function normalizeAssetPath(rawPath: string): string {
  if (typeof rawPath !== "string" || rawPath.length === 0) {
    throw new AssetError("Asset path must be a non-empty string");
  }
  if (rawPath.startsWith("/") || rawPath.includes("\\")) {
    throw new AssetError("Asset path must be a relative slash-separated path: " + rawPath);
  }
  try {
    return normalizeRelativePath(rawPath);
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : "Invalid asset path: " + rawPath;
    throw new AssetError(message, { cause: error });
  }
}

/**
 * Creates an `AssetStore` using a custom `AssetLoader`.
 *
 * Concurrent acquisitions for the same normalized path share one underlying
 * load, and each `blob:` URL is revoked once its final handle is disposed and
 * the entry is not pinned by `preload()`.
 *
 * @param options Store options containing `load`.
 * @returns New `AssetStore`.
 * @throws `AssetError` When `options.load` is not a function.
 *
 * @example
 * ```ts
 * import type { AssetLoadOptions } from "ttunlov:shared/assets";
 * import { createAssetStore } from "ttunlov:shared/assets";
 *
 * using badgeAssets = createAssetStore({
 *   async load(path: string, options: AssetLoadOptions): Promise<Blob> {
 *     options.signal.throwIfAborted();
 *     return new Blob([`badge:${path}`], { type: "text/plain" });
 *   },
 * });
 *
 * using badge = await badgeAssets.acquire("release.txt");
 * console.log(`Loaded ${badge.path} -> ${badge.url}`);
 * ```
 */
export function createAssetStore(options: AssetStoreOptions): AssetStore {
  if (typeof options !== "object" || typeof options.load !== "function") {
    throw new AssetError("createAssetStore requires a load callback");
  }
  const loadAsset = options.load;
  const cachedAssets = new Map<string, Readonly<AssetCacheEntry>>();
  const inFlightLoads = createDeduplicatingRunner<string, Readonly<AssetCacheEntry>>();
  const disposeController = new AbortController();
  let isStoreDisposed = false;

  async function loadAssetEntry(
    assetPath: string,
    signal: Readonly<AbortSignal>,
  ): Promise<Readonly<AssetCacheEntry>> {
    try {
      const blob = await loadAsset(assetPath, { signal });
      if (isStoreDisposed || signal.aborted) {
        throw new AssetError("Asset load cancelled: " + assetPath);
      }
      const entry = createAssetEntry(blob, () => {
        cachedAssets.delete(assetPath);
      });
      cachedAssets.set(assetPath, entry);
      return entry;
    } catch (error: unknown) {
      if (error instanceof AssetError) {
        throw error;
      }
      throw new AssetError("Failed to load asset: " + assetPath, { cause: error });
    }
  }

  async function resolveStoreEntry(
    path: string,
    acquireOptions?: AssetAcquireOptions,
  ): Promise<{ readonly normalizedPath: string; readonly entry: Readonly<AssetCacheEntry> }> {
    if (isStoreDisposed) {
      throw new AssetError("AssetStore has been disposed");
    }
    const normalizedPath = normalizeAssetPath(path);
    const callerSignal = acquireOptions?.signal;
    if (callerSignal !== undefined && callerSignal.aborted) {
      throw getAbortReason(callerSignal);
    }
    const existingEntry = cachedAssets.get(normalizedPath);
    if (existingEntry !== undefined) {
      return { normalizedPath, entry: existingEntry };
    }
    using loadScope = createAbortScope({
      signal: [callerSignal, disposeController.signal],
    });
    const loadedEntry = await inFlightLoads.run(
      normalizedPath,
      (signal: Readonly<AbortSignal>): Promise<Readonly<AssetCacheEntry>> =>
        loadAssetEntry(normalizedPath, signal),
      { signal: loadScope.signal },
    );
    if (isStoreDisposed || loadedEntry.isRevoked()) {
      throw new AssetError("AssetStore has been disposed");
    }
    return { normalizedPath, entry: loadedEntry };
  }

  return {
    get disposed(): boolean {
      return isStoreDisposed;
    },
    has(path: string): boolean {
      try {
        return cachedAssets.has(normalizeAssetPath(path));
      } catch {
        return false;
      }
    },
    async acquire(path: string, acquireOptions?: AssetAcquireOptions): Promise<Asset> {
      const { normalizedPath, entry } = await resolveStoreEntry(path, acquireOptions);
      return entry.createHandle(normalizedPath);
    },
    async preload(path: string, acquireOptions?: AssetAcquireOptions): Promise<void> {
      const { entry } = await resolveStoreEntry(path, acquireOptions);
      entry.pin();
    },
    evict(path?: string): void {
      if (path !== undefined) {
        cachedAssets.get(normalizeAssetPath(path))?.evict();
        return;
      }
      for (const entry of cachedAssets.values()) {
        entry.evict();
      }
    },
    [Symbol.dispose](): void {
      if (isStoreDisposed) {
        return;
      }
      isStoreDisposed = true;
      disposeController.abort(new AssetError("AssetStore disposed"));
      for (const entry of cachedAssets.values()) {
        entry.revoke();
      }
    },
  };
}
