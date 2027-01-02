/**
 * Shared types, constants, and error classes for
 * `ttunlov:archive/*` archive format modules.
 *
 * @module ttunlov:archive/types
 */

import type { FileSystemEntry } from "ttunlov:io/types";

/**
 * Entry kinds supported across `ttunlov:archive/*` modules.
 *
 * @example
 * ```ts
 * import { ARCHIVE_ENTRY_KIND } from "ttunlov:archive/types";
 *
 * console.log(ARCHIVE_ENTRY_KIND.file, ARCHIVE_ENTRY_KIND.directory);
 * ```
 */
export const ARCHIVE_ENTRY_KIND = {
  file: "file",
  directory: "directory",
  symlink: "symlink",
} as const;

/**
 * Archive entry kind (`"file"`, `"directory"`, or `"symlink"`).
 *
 * @example
 * ```ts
 * import type { ArchiveEntryKind } from "ttunlov:archive/types";
 * import { ARCHIVE_ENTRY_KIND } from "ttunlov:archive/types";
 *
 * const entryKind: ArchiveEntryKind = ARCHIVE_ENTRY_KIND.file;
 * console.log(entryKind);
 * ```
 */
export type ArchiveEntryKind = (typeof ARCHIVE_ENTRY_KIND)[keyof typeof ARCHIVE_ENTRY_KIND];

/**
 * Options for constructing an `ArchiveError`.
 *
 * @example
 * ```ts
 * import type { ArchiveErrorOptions } from "ttunlov:archive/types";
 * import { ArchiveError } from "ttunlov:archive/types";
 *
 * const options: ArchiveErrorOptions = {
 *   code: "InvalidArchive",
 *   path: "assets/logo.png",
 * };
 * throw new ArchiveError("Archive header magic is invalid", options);
 * ```
 */
export interface ArchiveErrorOptions extends ErrorOptions {
  /** Machine-readable error code describing the failure category. */
  readonly code?: string;
  /** Archive entry path associated with the failure, when applicable. */
  readonly path?: string;
}

/**
 * Thrown or rejected when reading, parsing, validating, or writing an archive
 * fails.
 *
 * @example
 * ```ts
 * import { ArchiveError } from "ttunlov:archive/types";
 *
 * try {
 *   throw new ArchiveError("Entry not found", {
 *     code: "NotFound",
 *     path: "missing.txt",
 *   });
 * } catch (error: unknown) {
 *   if (error instanceof ArchiveError) {
 *     console.error(error.code, error.path, error.message);
 *   }
 * }
 * ```
 */
export class ArchiveError extends Error {
  /** Machine-readable error code describing the failure category, when set. */
  readonly code: string | undefined;

  /** Archive entry path associated with the failure, when applicable. */
  readonly path: string | undefined;

  constructor(message?: string, options?: Readonly<ArchiveErrorOptions>) {
    super(message, options);
    this.name = "ArchiveError";
    this.code = options?.code;
    this.path = options?.path;
  }
}

/**
 * Seekable random-access byte source for opening large archives (such as disk
 * files via `FileHandle.read()` or HTTP `Range` endpoints) without buffering
 * the entire archive in memory.
 *
 * @example
 * ```ts
 * import type { RandomAccessSource } from "ttunlov:archive/types";
 *
 * const backingBytes = new Uint8Array([1, 2, 3, 4]);
 * const source: RandomAccessSource = {
 *   byteLength: backingBytes.byteLength,
 *   async readAt(offset: number, target: Uint8Array): Promise<number> {
 *     const slice = backingBytes.subarray(offset, offset + target.byteLength);
 *     target.set(slice);
 *     return slice.byteLength;
 *   },
 * };
 * console.log(source.byteLength);
 * ```
 */
export interface RandomAccessSource {
  /** Total byte length of the underlying archive. */
  readonly byteLength: number;
  /**
   * Reads up to `target.byteLength` bytes starting at absolute byte `offset`
   * into `target`, resolving to the number of bytes read (`0` at EOF).
   *
   * @param offset Non-negative absolute byte offset from the start of the source.
   * @param target Destination buffer to fill.
   * @returns Promise resolving to the number of bytes written into `target` (`0` at EOF).
   */
  // oxlint-disable-next-line typescript/prefer-readonly-parameter-types -- fills caller-supplied buffer in place
  readAt(offset: number, target: Uint8Array): Promise<number>;
}

/**
 * Binary archive input accepted by archive readers (`Uint8Array`, `Blob`,
 * `ReadableStream<Uint8Array>`, or a seekable `RandomAccessSource`).
 *
 * @example
 * ```ts
 * import type { ArchiveSource } from "ttunlov:archive/types";
 *
 * const source: ArchiveSource = new Uint8Array(0);
 * console.log(source instanceof Uint8Array);
 * ```
 */
export type ArchiveSource =
  | Readonly<Uint8Array>
  | Blob
  | ReadableStream<Uint8Array>
  | Readonly<RandomAccessSource>;

/**
 * File payload input accepted when packing an archive entry (`Uint8Array`,
 * UTF-8 `string`, or `ReadableStream<Uint8Array>`).
 *
 * @example
 * ```ts
 * import type { ArchiveEntryContent } from "ttunlov:archive/types";
 *
 * const content: ArchiveEntryContent = "hello world";
 * console.log(typeof content);
 * ```
 */
export type ArchiveEntryContent = Readonly<Uint8Array> | string | ReadableStream<Uint8Array>;

/**
 * Input descriptor for a regular file entry to pack into an archive.
 *
 * @example
 * ```ts
 * import type { ArchiveFileInput } from "ttunlov:archive/types";
 * import { ARCHIVE_ENTRY_KIND } from "ttunlov:archive/types";
 *
 * const fileEntry: ArchiveFileInput = {
 *   path: "notes/readme.txt",
 *   kind: ARCHIVE_ENTRY_KIND.file,
 *   content: "Hello archive",
 * };
 * console.log(fileEntry.path);
 * ```
 */
export interface ArchiveFileInput {
  /** Raw bytes, UTF-8 text, or byte stream providing the file payload. */
  readonly content: ArchiveEntryContent;
  /** Entry kind discriminant (`"file"`). */
  readonly kind: typeof ARCHIVE_ENTRY_KIND.file;
  /** Relative slash-separated path inside the archive (for example `"assets/logo.png"`). */
  readonly path: string;
  /**
   * Optional exact byte length hint when `content` is a
   * `ReadableStream<Uint8Array>`. Formats that write headers before payloads
   * (such as VFSAR) can stream the payload directly without buffering when
   * `sizeBytes` is provided.
   */
  readonly sizeBytes?: number;
}

/**
 * Input descriptor for a directory entry to pack into an archive.
 *
 * @example
 * ```ts
 * import type { ArchiveDirectoryInput } from "ttunlov:archive/types";
 * import { ARCHIVE_ENTRY_KIND } from "ttunlov:archive/types";
 *
 * const directoryEntry: ArchiveDirectoryInput = {
 *   path: "assets/images",
 *   kind: ARCHIVE_ENTRY_KIND.directory,
 * };
 * console.log(directoryEntry.path);
 * ```
 */
export interface ArchiveDirectoryInput {
  /** Entry kind discriminant (`"directory"`). */
  readonly kind: typeof ARCHIVE_ENTRY_KIND.directory;
  /** Relative slash-separated directory path inside the archive (for example `"assets/images"`). */
  readonly path: string;
}

/**
 * Input descriptor for a symbolic link entry to pack into an archive format
 * that supports symbolic links.
 *
 * @example
 * ```ts
 * import type { ArchiveSymlinkInput } from "ttunlov:archive/types";
 * import { ARCHIVE_ENTRY_KIND } from "ttunlov:archive/types";
 *
 * const symlinkEntry: ArchiveSymlinkInput = {
 *   path: "current",
 *   kind: ARCHIVE_ENTRY_KIND.symlink,
 *   target: "releases/v1",
 * };
 * console.log(symlinkEntry.target);
 * ```
 */
export interface ArchiveSymlinkInput {
  /** Entry kind discriminant (`"symlink"`). */
  readonly kind: typeof ARCHIVE_ENTRY_KIND.symlink;
  /** Relative slash-separated path of the symbolic link inside the archive. */
  readonly path: string;
  /** Link target path stored in the archive. */
  readonly target: string;
}

/**
 * Discriminated union of all standard archive input entry kinds.
 *
 * @example
 * ```ts
 * import type { ArchiveInputEntry } from "ttunlov:archive/types";
 * import { ARCHIVE_ENTRY_KIND } from "ttunlov:archive/types";
 *
 * const entries: readonly ArchiveInputEntry[] = [
 *   { path: "assets", kind: ARCHIVE_ENTRY_KIND.directory },
 *   { path: "assets/hello.txt", kind: ARCHIVE_ENTRY_KIND.file, content: "hi" },
 * ];
 * console.log(entries.length);
 * ```
 */
export type ArchiveInputEntry = ArchiveFileInput | ArchiveDirectoryInput | ArchiveSymlinkInput;

/**
 * Read-only view of a single entry inside an archive.
 *
 * @example
 * ```ts
 * import type { ArchiveEntry } from "ttunlov:archive/types";
 * import { ARCHIVE_ENTRY_KIND } from "ttunlov:archive/types";
 *
 * async function readIfFile(entry: ArchiveEntry): Promise<string | undefined> {
 *   if (entry.kind !== ARCHIVE_ENTRY_KIND.file) {
 *     return undefined;
 *   }
 *   return entry.text();
 * }
 * console.log(typeof readIfFile);
 * ```
 */
export interface ArchiveEntry {
  /** Entry kind (`"file"`, `"directory"`, or `"symlink"`). */
  readonly kind: ArchiveEntryKind;
  /** Final path segment (base name) of this entry. */
  readonly name: string;
  /** Normalized slash-separated path relative to the archive root. */
  readonly path: string;
  /** Uncompressed payload byte length (`0` for non-file entries). */
  readonly sizeBytes: number;
  /**
   * Reads the entry's full uncompressed payload as raw bytes.
   *
   * @returns Promise resolving to the entry's payload bytes.
   * @throws `ArchiveError` When the entry is not a file or has already been consumed.
   */
  bytes(): Promise<Uint8Array>;
  /**
   * Opens a chunked read-only byte stream over the entry's payload.
   *
   * @returns `ReadableStream<Uint8Array>` yielding payload chunks.
   * @throws `ArchiveError` When the entry is not a file or has already been consumed.
   */
  stream(): ReadableStream<Uint8Array>;
  /**
   * Reads the entry's full uncompressed payload decoded as UTF-8 text.
   *
   * @returns Promise resolving to the decoded UTF-8 string.
   * @throws `ArchiveError` When the entry is not a file or has already been consumed.
   */
  text(): Promise<string>;
}

/**
 * Shared read-only random-access interface implemented by indexed archive
 * formats (such as VFSAR, ZIP, and 7z).
 *
 * @example
 * ```ts
 * import type { Archive } from "ttunlov:archive/types";
 *
 * async function readConfig(archive: Archive): Promise<string | undefined> {
 *   if (!archive.has("config.json")) {
 *     return undefined;
 *   }
 *   return archive.readText("config.json");
 * }
 * console.log(typeof readConfig);
 * ```
 */
export interface Archive<EntryType extends ArchiveEntry = ArchiveEntry> {
  /** Total number of indexed entries in the archive. */
  readonly entryCount: number;
  /**
   * Iterates over all entries in the archive.
   *
   * @returns Iterator yielding each entry in the archive.
   */
  entries(): IterableIterator<EntryType>;
  /**
   * Looks up an entry by relative slash-separated path.
   *
   * @param path Relative slash-separated path inside the archive.
   * @returns Matching entry, or `undefined` if not found.
   */
  get(path: string): EntryType | undefined;
  /**
   * Reports whether an entry exists at `path`.
   *
   * @param path Relative slash-separated path inside the archive.
   * @returns `true` if the entry exists, or `false` otherwise.
   */
  has(path: string): boolean;
  /**
   * Opens a chunked read-only byte stream over a file entry's payload.
   *
   * @param path Relative slash-separated path of the file entry.
   * @returns `ReadableStream<Uint8Array>` yielding payload chunks.
   */
  openReadStream(path: string): ReadableStream<Uint8Array>;
  /**
   * Reads a file entry's full payload as raw bytes.
   *
   * @param path Relative slash-separated path of the file entry.
   * @returns Promise resolving to the entry's payload bytes.
   */
  readBytes(path: string): Promise<Uint8Array>;
  /**
   * Iterates over direct children of `path` (`""` for the archive root).
   *
   * @param path Relative slash-separated directory path.
   * @returns Iterator yielding each direct child entry.
   */
  readDirectory(path?: string): IterableIterator<EntryType>;
  /**
   * Reads a file entry's full payload decoded as UTF-8 text.
   *
   * @param path Relative slash-separated path of the file entry.
   * @returns Promise resolving to the decoded UTF-8 string.
   */
  readText(path: string): Promise<string>;
  /**
   * Iterates over all entries in the archive.
   *
   * @returns Iterator yielding each entry in the archive.
   */
  [Symbol.iterator](): IterableIterator<EntryType>;
}

/**
 * Options for `packDirectory()` and `packDirectoryStream()` across `ttunlov:archive/*` modules.
 *
 * @example
 * ```ts
 * import type { PackDirectoryOptions } from "ttunlov:archive/types";
 *
 * const options: PackDirectoryOptions = {
 *   followSymlinks: false,
 *   filter(relativePath) {
 *     return !relativePath.endsWith(".tmp");
 *   },
 * };
 * console.log(options.followSymlinks);
 * ```
 */
export interface PackDirectoryOptions {
  /** Optional filter called with each normalized archive-relative path and entry kind. */
  readonly filter?: (relativePath: string, kind: ArchiveEntryKind) => boolean;
  /**
   * Follows symbolic links during traversal.
   *
   * @default `true`
   */
  readonly followSymlinks?: boolean;
  /** Optional predicate invoked for each directory before recursing into it. */
  readonly shouldDescend?: (entry: FileSystemEntry) => boolean;
  /** Optional cancellation signal. */
  readonly signal?: AbortSignal;
}

/**
 * Options for `unpackDirectory()` across `ttunlov:archive/*` modules.
 *
 * @example
 * ```ts
 * import type { UnpackDirectoryOptions } from "ttunlov:archive/types";
 *
 * const options: UnpackDirectoryOptions = {
 *   overwrite: true,
 *   filter(entry) {
 *     return entry.kind === "file";
 *   },
 * };
 * console.log(options.overwrite);
 * ```
 */
export interface UnpackDirectoryOptions {
  /** Optional predicate to select which archive entries to extract. */
  readonly filter?: (entry: Readonly<ArchiveEntry>) => boolean;
  /**
   * Overwrites existing destination files when set to `true`.
   *
   * @default `false`
   */
  readonly overwrite?: boolean;
  /** Optional cancellation signal. */
  readonly signal?: AbortSignal;
}
