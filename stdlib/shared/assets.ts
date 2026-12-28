/**
 * `ttunlov:shared/assets`: Loads and reference-counts binary assets as `blob:` URLs for UI windows.
 *
 * @module
 */
export type {
  Asset,
  AssetAcquireOptions,
  AssetLoader,
  AssetLoadOptions,
  AssetStore,
  AssetStoreOptions,
  DirectoryAssetStoreOptions,
  DirectoryHandleLike,
  FetchAssetStoreOptions,
} from "ttunlov:shared/_assets/types";
export { createDirectoryAssetStore, createFetchAssetStore } from "ttunlov:shared/_assets/adapters";
export { createAssetStore } from "ttunlov:shared/_assets/store";
export { AssetError } from "ttunlov:shared/_assets/types";
