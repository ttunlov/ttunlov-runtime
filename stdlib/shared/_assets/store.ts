/**
 * Reference-counted `AssetStore` implementation with in-flight deduplication.
 *
 * @module
 * @internal
 */
import type { DeduplicatingRunner } from "ttunlov:async/deduplicate";
import type {
  Asset,
  AssetAcquireOptions,
  AssetLoader,
  AssetStore,
  AssetStoreOptions,
} from "ttunlov:shared/_assets/types";
import { createDeduplicatingRunner } from "ttunlov:async/deduplicate";
import { normalizeRelativePath } from "ttunlov:platform/path";
import { AssetError } from "ttunlov:shared/_assets/types";

interface CachedAssetRecord {
  isPinned: boolean;
  isRevoked: boolean;
  referenceCount: number;
  readonly size: number;
  readonly type: string;
  readonly url: string;
}

interface AssetStoreState {
  readonly cachedAssets: Map<string, CachedAssetRecord>;
  readonly disposeController: AbortController;
  readonly inFlightLoads: DeduplicatingRunner<string, CachedAssetRecord>;
  isStoreDisposed: boolean;
  readonly loadAsset: AssetLoader;
}

function revokeAssetRecord(
  state: AssetStoreState,
  assetPath: string,
  record: CachedAssetRecord,
): void {
  if (record.isRevoked) {
    return;
  }
  record.isRevoked = true;
  state.cachedAssets.delete(assetPath);
  URL.revokeObjectURL(record.url);
}

function createAssetHandle(
  state: AssetStoreState,
  assetPath: string,
  record: CachedAssetRecord,
): Asset {
  let isHandleDisposed = false;
  record.referenceCount += 1;
  return {
    get path(): string {
      return assetPath;
    },
    get size(): number {
      return record.size;
    },
    get type(): string {
      return record.type;
    },
    get url(): string {
      return record.url;
    },
    get disposed(): boolean {
      return isHandleDisposed;
    },
    [Symbol.dispose](): void {
      if (isHandleDisposed) {
        return;
      }
      isHandleDisposed = true;
      record.referenceCount -= 1;
      if (record.referenceCount <= 0 && !record.isPinned) {
        revokeAssetRecord(state, assetPath, record);
      }
    },
  };
}

async function loadAssetRecord(
  state: AssetStoreState,
  assetPath: string,
  signal: AbortSignal,
): Promise<CachedAssetRecord> {
  try {
    const blob = await state.loadAsset(assetPath, { signal });
    if (state.isStoreDisposed || signal.aborted) {
      throw new AssetError("Asset load cancelled: " + assetPath);
    }
    const objectURL = URL.createObjectURL(blob);
    const record: CachedAssetRecord = {
      url: objectURL,
      size: blob.size,
      type: blob.type,
      referenceCount: 0,
      isPinned: false,
      isRevoked: false,
    };
    state.cachedAssets.set(assetPath, record);
    return record;
  } catch (error: unknown) {
    if (error instanceof AssetError) {
      throw error;
    }
    throw new AssetError("Failed to load asset: " + assetPath, { cause: error });
  }
}

function startOrJoinLoad(
  state: AssetStoreState,
  assetPath: string,
  callerSignal: AbortSignal | undefined,
): Promise<CachedAssetRecord> {
  if (callerSignal !== undefined && callerSignal.aborted) {
    return Promise.reject(createAbortError(callerSignal));
  }
  const combinedSignal =
    callerSignal === undefined
      ? state.disposeController.signal
      : AbortSignal.any([callerSignal, state.disposeController.signal]);
  return state.inFlightLoads.run(
    assetPath,
    (signal: AbortSignal): Promise<CachedAssetRecord> => loadAssetRecord(state, assetPath, signal),
    { signal: combinedSignal },
  );
}

async function resolveCachedOrLoadedRecord(
  state: AssetStoreState,
  normalizedPath: string,
  signal: AbortSignal | undefined,
): Promise<CachedAssetRecord> {
  const existingRecord = state.cachedAssets.get(normalizedPath);
  if (existingRecord !== undefined) {
    if (signal !== undefined && signal.aborted) {
      throw createAbortError(signal);
    }
    return existingRecord;
  }
  const loadedRecord = await startOrJoinLoad(state, normalizedPath, signal);
  if (state.isStoreDisposed || loadedRecord.isRevoked) {
    throw new AssetError("AssetStore has been disposed");
  }
  return loadedRecord;
}

function evictRecord(state: AssetStoreState, assetPath: string, record: CachedAssetRecord): void {
  record.isPinned = false;
  if (record.referenceCount <= 0) {
    revokeAssetRecord(state, assetPath, record);
  }
}

function evictStoreEntries(state: AssetStoreState, path: string | undefined): void {
  if (path !== undefined) {
    const normalizedPath = normalizeAssetPath(path);
    const record = state.cachedAssets.get(normalizedPath);
    if (record !== undefined) {
      evictRecord(state, normalizedPath, record);
    }
    return;
  }
  const cachedEntries = Array.from(state.cachedAssets.entries());
  for (const [assetPath, record] of cachedEntries) {
    evictRecord(state, assetPath, record);
  }
}

function disposeAssetStore(state: AssetStoreState): void {
  if (state.isStoreDisposed) {
    return;
  }
  state.isStoreDisposed = true;
  state.disposeController.abort(new AssetError("AssetStore disposed"));
  const cachedEntries = Array.from(state.cachedAssets.entries());
  for (const entry of cachedEntries) {
    revokeAssetRecord(state, entry[0], entry[1]);
  }
}

async function resolveStoreRecord(
  state: AssetStoreState,
  path: string,
  acquireOptions: AssetAcquireOptions | undefined,
): Promise<{ readonly normalizedPath: string; readonly record: CachedAssetRecord }> {
  if (state.isStoreDisposed) {
    throw new AssetError("AssetStore has been disposed");
  }
  const normalizedPath = normalizeAssetPath(path);
  const record = await resolveCachedOrLoadedRecord(state, normalizedPath, acquireOptions?.signal);
  return { normalizedPath, record };
}

async function acquireStoreAsset(
  state: AssetStoreState,
  path: string,
  acquireOptions: AssetAcquireOptions | undefined,
): Promise<Asset> {
  const { normalizedPath, record } = await resolveStoreRecord(state, path, acquireOptions);
  return createAssetHandle(state, normalizedPath, record);
}

async function preloadStoreAsset(
  state: AssetStoreState,
  path: string,
  acquireOptions: AssetAcquireOptions | undefined,
): Promise<void> {
  const { record } = await resolveStoreRecord(state, path, acquireOptions);
  record.isPinned = true;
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

function createAbortError(signal: AbortSignal | undefined): unknown {
  if (signal !== undefined && signal.reason !== undefined) {
    return signal.reason;
  }
  return new AssetError("Asset acquire aborted");
}

/**
 * Creates an `AssetStore` backed by a custom `AssetLoader`.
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
  if (!options || typeof options.load !== "function") {
    throw new AssetError("createAssetStore requires a load callback");
  }
  const state: AssetStoreState = {
    loadAsset: options.load,
    cachedAssets: new Map<string, CachedAssetRecord>(),
    inFlightLoads: createDeduplicatingRunner<string, CachedAssetRecord>(),
    disposeController: new AbortController(),
    isStoreDisposed: false,
  };

  return {
    get disposed(): boolean {
      return state.isStoreDisposed;
    },
    has(path: string): boolean {
      try {
        return state.cachedAssets.has(normalizeAssetPath(path));
      } catch {
        return false;
      }
    },
    acquire(path: string, acquireOptions?: AssetAcquireOptions | undefined): Promise<Asset> {
      return acquireStoreAsset(state, path, acquireOptions);
    },
    preload(path: string, acquireOptions?: AssetAcquireOptions | undefined): Promise<void> {
      return preloadStoreAsset(state, path, acquireOptions);
    },
    evict(path?: string | undefined): void {
      evictStoreEntries(state, path);
    },
    [Symbol.dispose](): void {
      disposeAssetStore(state);
    },
  };
}
