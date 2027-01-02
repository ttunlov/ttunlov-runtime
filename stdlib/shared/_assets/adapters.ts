/**
 * Built-in directory and `fetch()` adapters for `ttunlov:shared/assets`.
 *
 * @module ttunlov:shared/_assets/adapters
 * @internal
 */
import type {
  AssetLoadOptions,
  AssetStore,
  DirectoryAssetStoreOptions,
  DirectoryHandleLike,
  FetchAssetStoreOptions,
} from "ttunlov:shared/_assets/types";
import { resolveContainedURL, toURL } from "ttunlov:platform/url";
import { createAssetStore } from "ttunlov:shared/_assets/store";
import { AssetError } from "ttunlov:shared/_assets/types";
import { isStringPairTuple } from "ttunlov:shared/_values/guards";
import { isPlainRecord } from "ttunlov:shared/values";

function resolveNestedDirectory(
  rootDirectory: Readonly<DirectoryHandleLike>,
  pathSegments: readonly string[],
  signal: Readonly<AbortSignal>,
): Promise<DirectoryHandleLike> {
  const directorySegments = pathSegments.slice(0, -1);
  async function descend(
    currentDirectory: Readonly<DirectoryHandleLike>,
    segmentIndex: number,
  ): Promise<DirectoryHandleLike> {
    const segment = directorySegments[segmentIndex];
    if (segment === undefined) {
      return currentDirectory;
    }
    signal.throwIfAborted();
    // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- FileSystemDirectoryHandleLike recursive interface matches host directory handle
    const nextDirectory = (await currentDirectory.getDirectoryHandle(
      segment,
    )) as DirectoryHandleLike;
    return descend(nextDirectory, segmentIndex + 1);
  }
  return descend(rootDirectory, 0);
}

/**
 * Creates an `AssetStore` that reads from a `FileSystemDirectoryHandle` (for example,
 * `navigator.storage.getDirectory()` or `showDirectoryPicker()`). Resolves
 * nested slash-separated paths directly.
 *
 * @param options Root `directory` handle.
 * @returns New `AssetStore`.
 * @throws `AssetError` When `options.directory` is missing or a requested path
 *   contains `..` traversal.
 *
 * @example
 * ```ts
 * import { onMemoryWarning } from "ttunlov:runtime/lifecycle";
 * import { AssetError, createDirectoryAssetStore } from "ttunlov:shared/assets";
 *
 * using embeddedAssets = createDirectoryAssetStore({
 *   directory: await navigator.storage.getDirectory(),
 * });
 *
 * using memSub = onMemoryWarning(() => {
 *   embeddedAssets.evict();
 * });
 *
 * try {
 *   await embeddedAssets.preload("icons/logo.png");
 *   using logo = await embeddedAssets.acquire("icons/logo.png");
 *   console.log(`Loaded ${logo.path} -> ${logo.url} (${logo.size} bytes)`);
 * } catch (error: unknown) {
 *   if (error instanceof AssetError) {
 *     console.error(`Asset load failed: ${error.message}`);
 *   } else {
 *     throw error;
 *   }
 * }
 *
 * console.log(`Memory warning hook active: ${!memSub.disposed}`);
 * ```
 */
export function createDirectoryAssetStore(options: DirectoryAssetStoreOptions): AssetStore {
  if (
    options === null ||
    typeof options !== "object" ||
    options.directory === null ||
    typeof options.directory !== "object"
  ) {
    throw new AssetError("createDirectoryAssetStore requires a directory handle");
  }
  const rootDirectory = options.directory;
  return createAssetStore({
    async load(path: string, loadOptions: AssetLoadOptions): Promise<Blob> {
      loadOptions.signal.throwIfAborted();
      const pathSegments = path.split("/");
      const parentDirectory = await resolveNestedDirectory(
        rootDirectory,
        pathSegments,
        loadOptions.signal,
      );
      loadOptions.signal.throwIfAborted();
      const filename = pathSegments.at(-1);
      if (filename === undefined) {
        throw new AssetError("Invalid empty filename segment: " + path);
      }
      const fileHandle = await parentDirectory.getFileHandle(filename);
      return fileHandle.getFile();
    },
  });
}

type HeaderInput =
  | Headers
  | Readonly<Record<string, string>>
  | readonly (readonly [string, string])[];

function toRequestHeaders(configuredHeaders: HeaderInput): Headers {
  const headers = new Headers();
  if (configuredHeaders instanceof Headers) {
    configuredHeaders.forEach((headerValue: string, headerName: string): void => {
      headers.append(headerName, headerValue);
    });
    return headers;
  }
  const candidate: unknown = configuredHeaders;
  if (Array.isArray(candidate)) {
    for (const entry of candidate) {
      if (isStringPairTuple(entry)) {
        headers.append(entry[0], entry[1]);
      }
    }
    return headers;
  }
  if (!isPlainRecord(candidate)) {
    return headers;
  }
  for (const headerName of Object.keys(candidate)) {
    const headerValue = candidate[headerName];
    if (typeof headerValue === "string") {
      headers.append(headerName, headerValue);
    }
  }
  return headers;
}

/**
 * Creates an `AssetStore` that fetches assets from `options.baseURL`, with
 * optional `options.headers` and `options.cacheName`
 * (`caches.open(cacheName)`).
 *
 * @param options `baseURL`, plus optional `cacheName` and `headers`.
 * @returns New `AssetStore`.
 * @throws `AssetError` When `options.baseURL` is missing, a requested path
 *   escapes its origin or base pathname, or `fetch()` returns a non-2xx
 *   response.
 *
 * @example
 * ```ts
 * import { AssetError, createFetchAssetStore } from "ttunlov:shared/assets";
 *
 * using cdnAssets = createFetchAssetStore({
 *   baseURL: "https://cdn.example.com/static/",
 *   cacheName: "cdn-assets-v1",
 * });
 *
 * try {
 *   using hero = await cdnAssets.acquire("images/hero.webp");
 *   console.log(`Fetched ${hero.path} -> ${hero.url} (${hero.size} bytes)`);
 * } catch (error: unknown) {
 *   if (error instanceof AssetError) {
 *     console.error(`Remote asset load failed: ${error.message}`);
 *   } else {
 *     throw error;
 *   }
 * }
 * ```
 */
export function createFetchAssetStore(options: FetchAssetStoreOptions): AssetStore {
  if (options === null || typeof options !== "object" || options.baseURL === undefined) {
    throw new AssetError("createFetchAssetStore requires a baseURL");
  }
  const baseURL = toURL(options.baseURL);
  const cacheName = options.cacheName;
  const configuredHeaders = options.headers;

  return createAssetStore({
    async load(path: string, loadOptions: AssetLoadOptions): Promise<Blob> {
      loadOptions.signal.throwIfAborted();
      const targetURL = resolveContainedURL(path, baseURL);
      if (targetURL === null) {
        throw new AssetError("Asset path escapes configured baseURL: " + path);
      }
      const targetHref = targetURL.href;
      let cacheHandle: Cache | undefined;
      if (cacheName !== undefined && typeof caches !== "undefined") {
        cacheHandle = await caches.open(cacheName);
        const cachedResponse = await cacheHandle.match(targetHref);
        if (cachedResponse !== undefined && cachedResponse.ok) {
          return cachedResponse.blob();
        }
      }
      const requestInit: RequestInit =
        configuredHeaders === undefined
          ? { signal: loadOptions.signal }
          : { headers: toRequestHeaders(configuredHeaders), signal: loadOptions.signal };
      const response = await fetch(targetHref, requestInit);
      if (!response.ok) {
        throw new AssetError(
          "Failed to fetch asset " + path + " (HTTP " + String(response.status) + ")",
        );
      }
      if (cacheHandle !== undefined) {
        await cacheHandle.put(targetHref, response.clone());
      }
      return response.blob();
    },
  });
}
