/**
 * Shared structural filesystem contracts, entry/metadata
 * types, and option interfaces implemented by `ttunlov:io/embedded`,
 * `ttunlov:io/filesystem`, `ttunlov:io/memory`, and `ttunlov:io/vfs`.
 *
 * @module ttunlov:io/types
 */

/**
 * Entry kinds returned by `FileSystemMetadata.kind` and `FileSystemEntry.kind`.
 *
 * @example
 * ```ts
 * import { FILE_SYSTEM_ENTRY_KIND } from "ttunlov:io/types";
 *
 * console.log(FILE_SYSTEM_ENTRY_KIND.file); // "file"
 * ```
 */
export const FILE_SYSTEM_ENTRY_KIND = {
  directory: "directory",
  file: "file",
  other: "other",
  symlink: "symlink",
} as const;

/**
 * Union of filesystem entry kinds derived from `FILE_SYSTEM_ENTRY_KIND`.
 *
 * @example
 * ```ts
 * import type { FileSystemEntryKind } from "ttunlov:io/types";
 *
 * const kind: FileSystemEntryKind = "file";
 * ```
 */
export type FileSystemEntryKind =
  (typeof FILE_SYSTEM_ENTRY_KIND)[keyof typeof FILE_SYSTEM_ENTRY_KIND];

/**
 * Common metadata returned by `ReadableFileSystem.stat()`.
 *
 * @example
 * ```ts
 * import type { FileSystemMetadata } from "ttunlov:io/types";
 *
 * const metadata: FileSystemMetadata = { kind: "file", sizeBytes: 128 };
 * ```
 */
export interface FileSystemMetadata {
  /** Entry kind (`"file"`, `"directory"`, `"symlink"`, or `"other"`). */
  readonly kind: FileSystemEntryKind;
  /** Optional last modification timestamp in Unix epoch milliseconds. */
  readonly modifiedMilliseconds?: number | null;
  /** File size in bytes (`0` for directories). */
  readonly sizeBytes: number;
}

/**
 * Direct child entry yielded by `ReadableFileSystem.readDirectory()`.
 *
 * @example
 * ```ts
 * import type { FileSystemEntry } from "ttunlov:io/types";
 *
 * const entry: FileSystemEntry = { kind: "file", name: "index.html", path: "public/index.html" };
 * ```
 */
export interface FileSystemEntry {
  /** Entry kind (`"file"`, `"directory"`, `"symlink"`, or `"other"`). */
  readonly kind: FileSystemEntryKind;
  /** Base entry name without parent directory segments. */
  readonly name: string;
  /** Path of the entry within its filesystem. */
  readonly path: string;
}

/**
 * Options accepted by `ReadableFileSystem.readBytes()` and `readText()`.
 *
 * @example
 * ```ts
 * import type { FileSystemReadOptions } from "ttunlov:io/types";
 *
 * const options: FileSystemReadOptions = { signal: new AbortController().signal };
 * ```
 */
export interface FileSystemReadOptions {
  /** Optional `AbortSignal` checked before reading. */
  readonly signal?: AbortSignal;
}

/**
 * Options accepted by `WritableFileSystem.createDirectory()`.
 *
 * @example
 * ```ts
 * import type { FileSystemCreateDirectoryOptions } from "ttunlov:io/types";
 *
 * const options: FileSystemCreateDirectoryOptions = { recursive: true };
 * ```
 */
export interface FileSystemCreateDirectoryOptions {
  /** Optional Unix permission mode applied to newly created directories. */
  readonly mode?: number;
  /** Creates missing parent directories when `true`. */
  readonly recursive?: boolean;
}

/**
 * Options accepted by `WritableFileSystem.remove()`.
 *
 * @example
 * ```ts
 * import type { FileSystemRemoveOptions } from "ttunlov:io/types";
 *
 * const options: FileSystemRemoveOptions = { recursive: true };
 * ```
 */
export interface FileSystemRemoveOptions {
  /** Removes directories and all of their contents when `true`. */
  readonly recursive?: boolean;
}

/**
 * Options accepted by `WritableFileSystem.writeBytes()` and `writeText()`.
 *
 * @example
 * ```ts
 * import type { FileSystemWriteOptions } from "ttunlov:io/types";
 *
 * const options: FileSystemWriteOptions = { create: true, truncate: true };
 * ```
 */
export interface FileSystemWriteOptions {
  /** Appends written bytes to the end of the file instead of overwriting. */
  readonly append?: boolean;
  /** Creates the file if it does not already exist. */
  readonly create?: boolean;
  /** Fails if the file already exists (implies creation). */
  readonly createNew?: boolean;
  /** Optional Unix permission mode applied when creating the file. */
  readonly mode?: number;
  /** Optional `AbortSignal` checked before starting the write. */
  readonly signal?: AbortSignal;
  /** Truncates an existing file to zero bytes before writing. */
  readonly truncate?: boolean;
}

/**
 * Structural read-only filesystem contract satisfied by `ttunlov:io/embedded`,
 * `ttunlov:io/filesystem`, `ttunlov:io/memory`, and `ttunlov:io/vfs`.
 *
 * @example
 * ```ts
 * import * as EMBEDDED_FILE_SYSTEM from "ttunlov:io/embedded";
 * import type { ReadableFileSystem } from "ttunlov:io/types";
 *
 * const fs: ReadableFileSystem = EMBEDDED_FILE_SYSTEM;
 * ```
 */
export interface ReadableFileSystem {
  /** Resolves to `true` when an entry exists at `path`. */
  readonly exists: (path: string) => Promise<boolean>;
  /** Opens a pull-based byte stream for the file at `path`. */
  readonly openReadStream: (path: string) => ReadableStream<Uint8Array>;
  /** Reads the entire file at `path` into a `Uint8Array`. */
  readonly readBytes: (path: string, options?: FileSystemReadOptions) => Promise<Uint8Array>;
  /** Iterates over direct child entries inside the directory at `path` (defaults to root). */
  readonly readDirectory: (path?: string) => AsyncIterableIterator<FileSystemEntry>;
  /** Reads the entire file at `path` as UTF-8 text. */
  readonly readText: (path: string, options?: FileSystemReadOptions) => Promise<string>;
  /** Queries metadata for the entry at `path`. */
  readonly stat: (path: string) => Promise<FileSystemMetadata>;
}

/**
 * Structural read/write filesystem contract satisfied by `ttunlov:io/filesystem`,
 * `ttunlov:io/memory`, and writable `ttunlov:io/vfs` instances.
 *
 * @example
 * ```ts
 * import * as LOGICAL_FILE_SYSTEM from "ttunlov:io/filesystem";
 * import type { WritableFileSystem } from "ttunlov:io/types";
 *
 * const fs: WritableFileSystem = LOGICAL_FILE_SYSTEM;
 * ```
 */
export interface WritableFileSystem extends ReadableFileSystem {
  /** Copies a file from `fromPath` to `toPath`. */
  readonly copyFile: (fromPath: string, toPath: string) => Promise<void>;
  /** Creates a directory at `path`. */
  readonly createDirectory: (
    path: string,
    options?: FileSystemCreateDirectoryOptions,
  ) => Promise<void>;
  /** Removes a file or directory at `path`. */
  readonly remove: (path: string, options?: FileSystemRemoveOptions) => Promise<void>;
  /** Renames or moves an entry from `fromPath` to `toPath`. */
  readonly rename: (fromPath: string, toPath: string) => Promise<void>;
  /** Writes binary bytes to `path`. */
  readonly writeBytes: (
    path: string,
    bytes: Readonly<Uint8Array>,
    options?: FileSystemWriteOptions,
  ) => Promise<void>;
  /** Writes UTF-8 text to `path`. */
  readonly writeText: (
    path: string,
    text: string,
    options?: FileSystemWriteOptions,
  ) => Promise<void>;
}
