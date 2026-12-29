/**
 * `ttunlov:io/vfs`: Path-confined virtual filesystem wrappers
 * (`createReadableVirtualFileSystem`, `createWritableVirtualFileSystem`,
 * `createOverlayVirtualFileSystem`) over any `ReadableFileSystem` or
 * `WritableFileSystem`.
 */

import type {
  FileSystemCreateDirectoryOptions,
  FileSystemEntry,
  FileSystemMetadata,
  FileSystemReadOptions,
  FileSystemRemoveOptions,
  FileSystemWriteOptions,
  ReadableFileSystem,
  WritableFileSystem,
} from "ttunlov:io/types";
import { splitRelativePathSegments } from "ttunlov:io/_internal";
import { FileSystemNotFoundError } from "ttunlov:io/errors";
import { FILE_SYSTEM_ENTRY_KIND } from "ttunlov:io/types";

/**
 * Configuration options for `createReadableVirtualFileSystem()` and
 * `createWritableVirtualFileSystem()`.
 *
 * @example
 * ```ts
 * import * as EMBEDDED_FILE_SYSTEM from "ttunlov:io/embedded";
 * import type { CreateVirtualFileSystemOptions } from "ttunlov:io/vfs";
 *
 * const options: CreateVirtualFileSystemOptions = {
 *   fileSystem: EMBEDDED_FILE_SYSTEM,
 *   path: "public",
 * };
 * ```
 */
export interface CreateVirtualFileSystemOptions<
  TFileSystem extends ReadableFileSystem = ReadableFileSystem,
> {
  /** Underlying filesystem implementation. */
  readonly fileSystem: TFileSystem;
  /** Optional root directory path to confine all operations within. */
  readonly path?: string;
}

/**
 * Path-confined read-only virtual filesystem handle.
 *
 * @example
 * ```ts
 * import type { ReadableVirtualFileSystem } from "ttunlov:io/vfs";
 *
 * async function readIndex(vfs: ReadableVirtualFileSystem): Promise<string> {
 *   return vfs.readText("index.html");
 * }
 * ```
 */
export interface ReadableVirtualFileSystem extends ReadableFileSystem {
  /** Normalized root path confining all operations on this VFS. */
  readonly rootPath: string;
  /** Returns a new `ReadableVirtualFileSystem` confined to `path` within this VFS. */
  readonly scope: (path: string) => ReadableVirtualFileSystem;
}

/**
 * Path-confined read/write virtual filesystem handle.
 *
 * @example
 * ```ts
 * import type { WritableVirtualFileSystem } from "ttunlov:io/vfs";
 *
 * async function saveNote(vfs: WritableVirtualFileSystem, text: string): Promise<void> {
 *   await vfs.writeText("note.txt", text);
 * }
 * ```
 */
export interface WritableVirtualFileSystem extends ReadableVirtualFileSystem, WritableFileSystem {
  /** Returns a new `WritableVirtualFileSystem` confined to `path` within this VFS. */
  readonly scope: (path: string) => WritableVirtualFileSystem;
  /** Returns a read-only `ReadableVirtualFileSystem` view over the same confined root. */
  readonly toReadOnly: () => ReadableVirtualFileSystem;
}

function normalizeRootPath(rawRoot: string | undefined): string {
  if (rawRoot === undefined) {
    return "";
  }
  const normalized = rawRoot.replaceAll("\\", "/");
  if (normalized === "/") {
    return "/";
  }
  return normalized.replaceAll(/\/+$/gu, "");
}

function normalizeConfinedRelativePath(rawPath: string): string {
  return splitRelativePathSegments(rawPath, { throwOnEscape: true }).join("/");
}

function resolveBackendPath(rootPath: string, rawPath: string): string {
  const relative = normalizeConfinedRelativePath(rawPath);
  if (rootPath.length === 0) {
    return relative;
  }
  if (relative.length === 0) {
    return rootPath;
  }
  if (rootPath === "/") {
    return `/${relative}`;
  }
  return `${rootPath}/${relative}`;
}

/**
 * Creates a path-confined read-only `ReadableVirtualFileSystem` wrapping any
 * `ReadableFileSystem` (such as `ttunlov:io/embedded`, `ttunlov:io/filesystem`,
 * `ttunlov:io/memory`, or another VFS).
 *
 * @param options Backing filesystem and optional root `path`.
 * @returns Path-confined `ReadableVirtualFileSystem`.
 *
 * @example
 * ```ts
 * import * as EMBEDDED_FILE_SYSTEM from "ttunlov:io/embedded";
 * import { createReadableVirtualFileSystem } from "ttunlov:io/vfs";
 *
 * const embeddedVFS = createReadableVirtualFileSystem({
 *   fileSystem: EMBEDDED_FILE_SYSTEM,
 *   path: "assets",
 * });
 * ```
 */
export function createReadableVirtualFileSystem(
  options: CreateVirtualFileSystemOptions,
): ReadableVirtualFileSystem {
  const { fileSystem } = options;
  const rootPath = normalizeRootPath(options.path);

  const exists = (path: string): Promise<boolean> => {
    return fileSystem.exists(resolveBackendPath(rootPath, path));
  };

  const openReadStream = (path: string): ReadableStream<Uint8Array> => {
    return fileSystem.openReadStream(resolveBackendPath(rootPath, path));
  };

  const readBytes = (path: string, readOptions?: FileSystemReadOptions): Promise<Uint8Array> => {
    return fileSystem.readBytes(resolveBackendPath(rootPath, path), readOptions);
  };

  const readText = (path: string, readOptions?: FileSystemReadOptions): Promise<string> => {
    return fileSystem.readText(resolveBackendPath(rootPath, path), readOptions);
  };

  const stat = (path: string): Promise<FileSystemMetadata> => {
    return fileSystem.stat(resolveBackendPath(rootPath, path));
  };

  const readDirectory = async function* (path = ""): AsyncIterableIterator<FileSystemEntry> {
    const relativeDirectory = normalizeConfinedRelativePath(path);
    const backendDirectory = resolveBackendPath(rootPath, path);

    for await (const entry of fileSystem.readDirectory(backendDirectory)) {
      yield {
        kind: entry.kind,
        name: entry.name,
        path: relativeDirectory.length > 0 ? `${relativeDirectory}/${entry.name}` : entry.name,
      };
    }
  };

  const scope = (path: string): ReadableVirtualFileSystem => {
    return createReadableVirtualFileSystem({
      fileSystem,
      path: resolveBackendPath(rootPath, path),
    });
  };

  return {
    exists,
    openReadStream,
    readBytes,
    readDirectory,
    readText,
    rootPath,
    scope,
    stat,
  };
}

/**
 * Creates a path-confined read/write `WritableVirtualFileSystem` wrapping any
 * `WritableFileSystem` (such as `ttunlov:io/filesystem`, `ttunlov:io/memory`,
 * or another writable VFS).
 *
 * @param options Backing writable filesystem and optional root `path`.
 * @returns Path-confined `WritableVirtualFileSystem`.
 *
 * @example
 * ```ts
 * import * as LOGICAL_FILE_SYSTEM from "ttunlov:io/filesystem";
 * import { createWritableVirtualFileSystem } from "ttunlov:io/vfs";
 *
 * const logicalVFS = createWritableVirtualFileSystem({
 *   fileSystem: LOGICAL_FILE_SYSTEM,
 *   path: "./data",
 * });
 * ```
 */
export function createWritableVirtualFileSystem(
  options: CreateVirtualFileSystemOptions<WritableFileSystem>,
): WritableVirtualFileSystem {
  const { fileSystem } = options;
  const rootPath = normalizeRootPath(options.path);
  const readable = createReadableVirtualFileSystem({ fileSystem, path: rootPath });

  const copyFile = (fromPath: string, toPath: string): Promise<void> => {
    return fileSystem.copyFile(
      resolveBackendPath(rootPath, fromPath),
      resolveBackendPath(rootPath, toPath),
    );
  };

  const createDirectory = (
    path: string,
    createOptions?: FileSystemCreateDirectoryOptions,
  ): Promise<void> => {
    return fileSystem.createDirectory(resolveBackendPath(rootPath, path), createOptions);
  };

  const remove = (path: string, removeOptions?: FileSystemRemoveOptions): Promise<void> => {
    return fileSystem.remove(resolveBackendPath(rootPath, path), removeOptions);
  };

  const rename = (fromPath: string, toPath: string): Promise<void> => {
    return fileSystem.rename(
      resolveBackendPath(rootPath, fromPath),
      resolveBackendPath(rootPath, toPath),
    );
  };

  const writeBytes = (
    path: string,
    bytes: Uint8Array,
    writeOptions?: FileSystemWriteOptions,
  ): Promise<void> => {
    return fileSystem.writeBytes(resolveBackendPath(rootPath, path), bytes, writeOptions);
  };

  const writeText = (
    path: string,
    text: string,
    writeOptions?: FileSystemWriteOptions,
  ): Promise<void> => {
    return fileSystem.writeText(resolveBackendPath(rootPath, path), text, writeOptions);
  };

  const scope = (path: string): WritableVirtualFileSystem => {
    return createWritableVirtualFileSystem({
      fileSystem,
      path: resolveBackendPath(rootPath, path),
    });
  };

  const toReadOnly = (): ReadableVirtualFileSystem => {
    return createReadableVirtualFileSystem({ fileSystem, path: rootPath });
  };

  return {
    copyFile,
    createDirectory,
    exists: readable.exists,
    openReadStream: readable.openReadStream,
    readBytes: readable.readBytes,
    readDirectory: readable.readDirectory,
    readText: readable.readText,
    remove,
    rename,
    rootPath,
    scope,
    stat: readable.stat,
    toReadOnly,
    writeBytes,
    writeText,
  };
}

/**
 * Creates a layered read-only `ReadableVirtualFileSystem` that resolves paths
 * across `layers` in priority order (earlier layers shadow later ones) and
 * merges `readDirectory()` listings by entry name.
 *
 * @param layers Ordered read-only virtual filesystem layers (highest priority first).
 * @returns Layered `ReadableVirtualFileSystem`.
 *
 * @example
 * ```ts
 * import { createReadableMemoryFileSystem } from "ttunlov:io/memory";
 * import {
 *   createOverlayVirtualFileSystem,
 *   createReadableVirtualFileSystem,
 * } from "ttunlov:io/vfs";
 *
 * const overlay = createOverlayVirtualFileSystem([
 *   createReadableVirtualFileSystem({ fileSystem: createReadableMemoryFileSystem({ "a.txt": "top" }) }),
 *   createReadableVirtualFileSystem({ fileSystem: createReadableMemoryFileSystem({ "a.txt": "base", "b.txt": "base" }) }),
 * ]);
 * ```
 */
interface OverlayDirectoryState {
  foundAnyDirectory: boolean;
  readonly layers: readonly ReadableVirtualFileSystem[];
  readonly normalized: string;
  readonly seenNames: Set<string>;
}

async function findFirstLayerWithPath(
  layers: readonly ReadableVirtualFileSystem[],
  normalizedPath: string,
  index: number,
): Promise<ReadableVirtualFileSystem | null> {
  const layer = layers[index];
  if (layer === undefined) {
    return null;
  }
  if (await layer.exists(normalizedPath)) {
    return layer;
  }
  return findFirstLayerWithPath(layers, normalizedPath, index + 1);
}

async function* yieldOverlayLayerEntries(
  state: OverlayDirectoryState,
  layerIndex: number,
): AsyncIterableIterator<FileSystemEntry> {
  const layer = state.layers[layerIndex];
  if (layer === undefined) {
    return;
  }
  if (await layer.exists(state.normalized)) {
    const metadata = await layer.stat(state.normalized);
    if (metadata.kind === FILE_SYSTEM_ENTRY_KIND.directory) {
      state.foundAnyDirectory = true;
      for await (const entry of layer.readDirectory(state.normalized)) {
        if (!state.seenNames.has(entry.name)) {
          state.seenNames.add(entry.name);
          yield entry;
        }
      }
    }
  }
  yield* yieldOverlayLayerEntries(state, layerIndex + 1);
}

export function createOverlayVirtualFileSystem(
  layers: readonly ReadableVirtualFileSystem[],
): ReadableVirtualFileSystem {
  const frozenLayers = layers.slice();

  const findLayerWithPath = async (path: string): Promise<ReadableVirtualFileSystem | null> => {
    const normalized = normalizeConfinedRelativePath(path);
    return findFirstLayerWithPath(frozenLayers, normalized, 0);
  };

  const exists = async (path: string): Promise<boolean> => {
    return (await findLayerWithPath(path)) !== null;
  };

  const stat = async (path: string): Promise<FileSystemMetadata> => {
    const normalized = normalizeConfinedRelativePath(path);
    const layer = await findLayerWithPath(normalized);
    if (layer === null) {
      throw new FileSystemNotFoundError(`Entry not found in any overlay layer: ${path}`);
    }
    return layer.stat(normalized);
  };

  const readBytes = async (
    path: string,
    readOptions?: FileSystemReadOptions,
  ): Promise<Uint8Array> => {
    const normalized = normalizeConfinedRelativePath(path);
    const layer = await findLayerWithPath(normalized);
    if (layer === null) {
      throw new FileSystemNotFoundError(`File not found in any overlay layer: ${path}`);
    }
    return layer.readBytes(normalized, readOptions);
  };

  const readText = async (path: string, readOptions?: FileSystemReadOptions): Promise<string> => {
    const normalized = normalizeConfinedRelativePath(path);
    const layer = await findLayerWithPath(normalized);
    if (layer === null) {
      throw new FileSystemNotFoundError(`File not found in any overlay layer: ${path}`);
    }
    return layer.readText(normalized, readOptions);
  };

  const openReadStream = (path: string): ReadableStream<Uint8Array> => {
    const normalized = normalizeConfinedRelativePath(path);
    return new ReadableStream<Uint8Array>({
      async start(controller) {
        try {
          const layer = await findLayerWithPath(normalized);
          if (layer === null) {
            controller.error(
              new FileSystemNotFoundError(`File not found in any overlay layer: ${path}`),
            );
            return;
          }
          for await (const chunk of layer.openReadStream(normalized)) {
            controller.enqueue(chunk);
          }
          controller.close();
        } catch (thrownError) {
          controller.error(thrownError);
        }
      },
    });
  };

  const readDirectory = async function* (path = ""): AsyncIterableIterator<FileSystemEntry> {
    const state: OverlayDirectoryState = {
      foundAnyDirectory: false,
      layers: frozenLayers,
      normalized: normalizeConfinedRelativePath(path),
      seenNames: new Set<string>(),
    };

    yield* yieldOverlayLayerEntries(state, 0);

    if (!state.foundAnyDirectory) {
      throw new FileSystemNotFoundError(`Directory not found in any overlay layer: ${path}`);
    }
  };

  const scope = (path: string): ReadableVirtualFileSystem => {
    const normalized = normalizeConfinedRelativePath(path);
    return createOverlayVirtualFileSystem(frozenLayers.map((layer) => layer.scope(normalized)));
  };

  return {
    exists,
    openReadStream,
    readBytes,
    readDirectory,
    readText,
    rootPath: "",
    scope,
    stat,
  };
}
