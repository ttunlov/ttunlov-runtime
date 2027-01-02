/**
 * Public types and error class for `ttunlov:shared/assets`.
 *
 * @module
 * @internal
 */
import type { Disposable } from "ttunlov:shared/types";

/**
 * Thrown or rejected for invalid paths or traversal attempts (`..` or origin
 * escape), failed directory or `fetch()` loads (including non-2xx responses),
 * or `acquire()`/`preload()` calls on a disposed `AssetStore`.
 *
 * Inherited `Error` properties:
 * - `cause?: unknown`: Underlying cause when `options?.cause` is provided.
 * - `message: string`: Diagnostic message.
 * - `name: string`: Always `"AssetError"`.
 * - `stack?: string`: Error stack trace.
 *
 * @example
 * ```ts
 * import { AssetError, createDirectoryAssetStore } from "ttunlov:shared/assets";
 *
 * using assets = createDirectoryAssetStore({
 *   directory: await navigator.storage.getDirectory(),
 * });
 *
 * try {
 *   using invalid = await assets.acquire("../secret.txt");
 *   console.log(invalid.url);
 * } catch (error: unknown) {
 *   if (error instanceof AssetError) {
 *     console.error(`Rejected invalid asset path: ${error.message}`);
 *   } else {
 *     throw error;
 *   }
 * }
 * ```
 */
export class AssetError extends Error {
  /**
   * Creates a new `AssetError` with `name === "AssetError"`.
   *
   * @param message Failure diagnostic message.
   * @param options Standard `ErrorOptions` (`{ readonly cause?: unknown }`).
   */
  constructor(message?: string | undefined, options?: Readonly<ErrorOptions>) {
    super(message, options);
    this.name = "AssetError";
  }
}

/**
 * Reference-counted `Disposable` handle for a loaded asset and its `blob:` URL.
 * Disposing the last handle for an unpinned path calls
 * `URL.revokeObjectURL(url)`.
 *
 * Inherited methods:
 * - `[Symbol.dispose](): void`: Decrements the reference count and revokes `url`
 *   if no handles or `preload()` pins remain.
 *
 * @example
 * ```ts
 * import type { Asset } from "ttunlov:shared/assets";
 * import { createAssetStore } from "ttunlov:shared/assets";
 *
 * using store = createAssetStore({
 *   async load() { return new Blob(["hello"], { type: "text/plain" }); },
 * });
 *
 * const asset: Asset = await store.acquire("greeting.txt");
 * console.log(`${asset.path}: ${asset.url} (${asset.size} bytes, ${asset.type})`);
 * asset[Symbol.dispose]();
 * console.log(`Disposed: ${asset.disposed}`);
 * ```
 */
export interface Asset extends Disposable {
  /** Normalized path in the store. */
  readonly path: string;
  /** `Blob` byte length. */
  readonly size: number;
  /** `Blob` MIME type. */
  readonly type: string;
  /** Minted `blob:` URL. */
  readonly url: string;
}

/**
 * Options for `AssetStore.acquire()` and `AssetStore.preload()`.
 *
 * @example
 * ```ts
 * import type { AssetAcquireOptions } from "ttunlov:shared/assets";
 * import { createAssetStore } from "ttunlov:shared/assets";
 *
 * using store = createAssetStore({
 *   async load(_path: string, { signal }) {
 *     signal.throwIfAborted();
 *     return new Blob(["ok"], { type: "text/plain" });
 *   },
 * });
 *
 * const options: AssetAcquireOptions = {
 *   signal: AbortSignal.timeout(5000),
 * };
 * using asset = await store.acquire("status.txt", options);
 * console.log(`Acquired ${asset.path}: ${asset.url}`);
 * ```
 */
export interface AssetAcquireOptions {
  /**
   * Aborts the request. If every awaiting caller for an in-flight path aborts,
   * the loader's `AbortSignal` aborts too.
   */
  readonly signal?: Readonly<AbortSignal> | undefined;
}

/**
 * Context passed by `AssetStore` to an `AssetLoader` callback.
 *
 * @example
 * ```ts
 * import type { AssetLoadOptions } from "ttunlov:shared/assets";
 * import { createAssetStore } from "ttunlov:shared/assets";
 *
 * using store = createAssetStore({
 *   async load(path: string, options: AssetLoadOptions): Promise<Blob> {
 *     options.signal.throwIfAborted();
 *     return new Blob([`asset:${path}`], { type: "text/plain" });
 *   },
 * });
 *
 * using item = await store.acquire("info.txt");
 * console.log(item.url);
 * ```
 */
export interface AssetLoadOptions {
  /** Aborts if all awaiting callers abort or the `AssetStore` is disposed. */
  readonly signal: Readonly<AbortSignal>;
}

/**
 * Deduplicated, reference-counted store managing loading, pinning, and `blob:`
 * URL revocation. Disposing the store aborts in-flight loads and revokes every
 * `blob:` URL it owns.
 *
 * Inherited methods:
 * - `[Symbol.dispose](): void`: Aborts in-flight loads and revokes all owned
 *   `blob:` URLs.
 *
 * @example
 * ```ts
 * import type { AssetStore } from "ttunlov:shared/assets";
 * import { createDirectoryAssetStore } from "ttunlov:shared/assets";
 *
 * const store: AssetStore = createDirectoryAssetStore({
 *   directory: await navigator.storage.getDirectory(),
 * });
 *
 * try {
 *   await store.preload("icons/logo.png");
 *   console.log(`Preloaded: ${store.has("icons/logo.png")}`);
 *
 *   using logo = await store.acquire("icons/logo.png");
 *   console.log(`Logo URL: ${logo.url}`);
 *   store.evict("icons/logo.png");
 * } finally {
 *   store[Symbol.dispose]();
 * }
 * ```
 */
export interface AssetStore extends Disposable {
  /**
   * Normalizes `path`, deduplicates concurrent loads, mints a shared `blob:`
   * URL, increments the reference count, and returns a `Disposable` `Asset`.
   *
   * @param path Relative slash-separated asset path to load or retrieve.
   * @param options Optional cancellation options.
   * @returns Promise resolving to a reference-counted `Disposable` `Asset` handle.
   * @throws `AssetError` When the path is invalid, loading fails, or the store is disposed.
   */
  acquire(path: string, options?: AssetAcquireOptions | undefined): Promise<Asset>;
  /**
   * Unpins `path` (or all preloaded paths if omitted). Unpinned entries at ref
   * count `0` revoke immediately. Active handles stay valid until disposed.
   *
   * @param path Specific asset path to unpin. Unpins all preloaded paths when omitted.
   */
  evict(path?: string | undefined): void;
  /**
   * Returns `true` if normalized `path` has an active or preloaded `blob:` URL.
   *
   * @param path Asset path to check.
   * @returns `true` if the asset is currently cached in the store, otherwise `false`.
   */
  has(path: string): boolean;
  /**
   * Loads and pins `path` at ref count `0` until `evict()` or store disposal.
   *
   * @param path Relative slash-separated asset path to preload and pin.
   * @param options Optional cancellation options.
   * @returns Promise that resolves once the asset is loaded and pinned.
   * @throws `AssetError` When the path is invalid, loading fails, or the store is disposed.
   */
  preload(path: string, options?: AssetAcquireOptions | undefined): Promise<void>;
}

/**
 * Produces a `Blob` for a normalized asset `path`.
 *
 * @param path Normalized relative slash-separated asset path.
 * @param options Load context containing an `AbortSignal`.
 * @returns Promise resolving to the loaded asset `Blob`.
 *
 * @example
 * ```ts
 * import type { AssetLoader, AssetLoadOptions } from "ttunlov:shared/assets";
 * import { createAssetStore } from "ttunlov:shared/assets";
 *
 * async function loadSVG(path: string, options: AssetLoadOptions): Promise<Blob> {
 *   options.signal.throwIfAborted();
 *   const label = path.replace(/\.svg$/, "");
 *   const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="96" height="24"><text y="16">${label}</text></svg>`;
 *   return new Blob([svg], { type: "image/svg+xml" });
 * }
 *
 * const svgLoader: AssetLoader = loadSVG;
 *
 * using badgeAssets = createAssetStore({ load: svgLoader });
 * using badge = await badgeAssets.acquire("beta.svg");
 * console.log(`Badge URL: ${badge.url}`);
 * ```
 */
export type AssetLoader = (path: string, options: AssetLoadOptions) => Promise<Blob>;

/**
 * Options for `createAssetStore()`.
 *
 * @example
 * ```ts
 * import type { AssetLoadOptions, AssetStoreOptions } from "ttunlov:shared/assets";
 * import { createAssetStore } from "ttunlov:shared/assets";
 *
 * const options: AssetStoreOptions = {
 *   async load(path: string, loadOpts: AssetLoadOptions): Promise<Blob> {
 *     loadOpts.signal.throwIfAborted();
 *     return new Blob([`Generated ${path}`], { type: "text/plain" });
 *   },
 * };
 *
 * using store = createAssetStore(options);
 * using asset = await store.acquire("readme.txt");
 * console.log(asset.url);
 * ```
 */
export interface AssetStoreOptions {
  /** Loader invoked on cache misses. */
  readonly load: AssetLoader;
}

/**
 * Minimal `FileSystemDirectoryHandle`-compatible interface used by `createDirectoryAssetStore()`.
 *
 * @example
 * ```ts
 * import type { DirectoryHandleLike } from "ttunlov:shared/assets";
 *
 * const directory: DirectoryHandleLike = await navigator.storage.getDirectory();
 * const fileHandle = await directory.getFileHandle("logo.png");
 * console.log((await fileHandle.getFile()).size);
 * ```
 */
export interface DirectoryHandleLike {
  /**
   * Resolves a nested directory handle by name.
   *
   * @param name Child directory name.
   * @returns Promise resolving to the nested directory handle.
   */
  getDirectoryHandle(name: string): Promise<unknown>;
  /**
   * Resolves a child file handle by name.
   *
   * @param name Child file name.
   * @returns Promise resolving to a handle providing `getFile()`.
   */
  getFileHandle(name: string): Promise<{ getFile(): Promise<File> }>;
}

/**
 * Options for `createDirectoryAssetStore()`.
 *
 * @example
 * ```ts
 * import type { DirectoryAssetStoreOptions } from "ttunlov:shared/assets";
 * import { createDirectoryAssetStore } from "ttunlov:shared/assets";
 *
 * const options: DirectoryAssetStoreOptions = {
 *   directory: await navigator.storage.getDirectory(),
 * };
 *
 * using store = createDirectoryAssetStore(options);
 * console.log(`Store ready (disposed=${store.disposed})`);
 * ```
 */
export interface DirectoryAssetStoreOptions {
  /** Root directory for resolving relative slash-separated asset paths. */
  readonly directory: Readonly<DirectoryHandleLike>;
}

/**
 * Options for `createFetchAssetStore()`.
 *
 * @example
 * ```ts
 * import type { FetchAssetStoreOptions } from "ttunlov:shared/assets";
 * import { createFetchAssetStore } from "ttunlov:shared/assets";
 *
 * const options: FetchAssetStoreOptions = {
 *   baseURL: "https://cdn.example.com/static/",
 *   cacheName: "cdn-assets-v1",
 *   headers: { accept: "image/*" },
 * };
 *
 * using store = createFetchAssetStore(options);
 * console.log(`Fetch store ready (disposed=${store.disposed})`);
 * ```
 */
export interface FetchAssetStoreOptions {
  /**
   * Base HTTP/HTTPS URL for resolving asset paths. Escaping its origin or base
   * pathname rejects with `AssetError`.
   */
  readonly baseURL: string | URL;
  /** `CacheStorage` name (`caches.open(cacheName)`) checked before `fetch()`. */
  readonly cacheName?: string | undefined;
  /** Headers forwarded to `fetch()`. */
  readonly headers?:
    | Readonly<Headers>
    | Readonly<Record<string, string>>
    | readonly (readonly [string, string])[]
    | undefined;
}
