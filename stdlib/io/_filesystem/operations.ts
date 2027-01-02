/**
 * Asynchronous host filesystem disk, stream, link, permission, walk, and temporary entry operations.
 *
 * @module ttunlov:io/_filesystem/operations
 * @internal
 */
import type { FileHandle, FileMetadata, OpenFileOptions } from "ttunlov:io/_filesystem/handle";
import type {
  TemporaryDirectory,
  TemporaryDirectoryOptions,
  TemporaryFile,
  TemporaryFileOptions,
} from "ttunlov:io/_filesystem/temporary";
import type { WalkDirectoryOptions } from "ttunlov:io/_filesystem/walk";
import type {
  FileSystemCreateDirectoryOptions,
  FileSystemEntry,
  FileSystemReadOptions,
  FileSystemRemoveOptions,
  FileSystemWriteOptions,
} from "ttunlov:io/types";
import {
  decodeBytes as decodeUTF8Bytes,
  encodeText as encodeUTF8Text,
} from "ttunlov:encoding/utf8";
import {
  compactPayload,
  createOpenFileHandle,
  getFilesystemChannel,
} from "ttunlov:io/_filesystem/handle";
import {
  createTemporaryDirectoryWithOperations,
  createTemporaryFileWithOperations,
} from "ttunlov:io/_filesystem/temporary";
import { walkDirectoryWithOperations } from "ttunlov:io/_filesystem/walk";
import { assertNotAborted } from "ttunlov:io/_internal/errors";
import { UnsupportedPlatformError } from "ttunlov:shared/errors";

/**
 * Reads the entire contents of a file as raw bytes.
 *
 * @param path File path to read.
 * @param options Optional abort signal.
 * @returns Promise resolving to the file bytes.
 * @throws `FileSystemError` When the file cannot be opened or read.
 * @throws `TypeError` When `path` is invalid.
 * @throws `UnsupportedPlatformError` On unsupported platforms.
 * @supports native
 *
 * @example
 * ```ts
 * import { readBytes } from "ttunlov:io/filesystem";
 *
 * const bytes = await readBytes("image.png");
 * console.log(bytes.byteLength);
 * ```
 */
export function readBytes(path: string, options?: FileSystemReadOptions): Promise<Uint8Array> {
  return $ttunlov_run_async(() => {
    assertNotAborted(options?.signal);
    return getFilesystemChannel().callBinary("disk_read_range", {
      path,
      start: 0,
      end: null,
    });
  });
}

/**
 * Reads the entire contents of a file decoded as UTF-8 text.
 *
 * @param path File path to read.
 * @param options Optional abort signal.
 * @returns Promise resolving to the decoded UTF-8 string.
 * @throws `FileSystemError` When the file cannot be opened or read.
 * @throws `TypeError` When `path` is invalid.
 * @throws `UnsupportedPlatformError` On unsupported platforms.
 * @supports native
 *
 * @example
 * ```ts
 * import { readText } from "ttunlov:io/filesystem";
 *
 * const text = await readText("README.md");
 * console.log(text);
 * ```
 */
export function readText(path: string, options?: FileSystemReadOptions): Promise<string> {
  return readBytes(path, options).then((bytes) => decodeUTF8Bytes(bytes, { fatal: false }));
}

/**
 * Opens a pull-based `ReadableStream<Uint8Array>` over the file at `path`,
 * streaming 64 KiB chunks and automatically disposing the underlying
 * `FileHandle` on EOF, error, or cancellation.
 *
 * @param path File path to stream.
 * @returns Byte stream of the file contents.
 * @supports native
 *
 * @example
 * ```ts
 * import { openReadStream } from "ttunlov:io/filesystem";
 *
 * const stream = openReadStream("README.md");
 * for await (const chunk of stream) {
 *   console.log(chunk.byteLength);
 * }
 * ```
 */
export function openReadStream(path: string): ReadableStream<Uint8Array> {
  const chunkSizeBytes = 65536;
  let handle: FileHandle | null = null;
  let isClosed = false;

  const closeHandle = async (): Promise<void> => {
    if (isClosed) {
      return;
    }
    isClosed = true;
    const activeHandle = handle;
    handle = null;
    if (activeHandle !== null) {
      await activeHandle[Symbol.asyncDispose]();
    }
  };

  return new ReadableStream<Uint8Array>({
    async pull(controller) {
      try {
        handle ??= await openFile(path, { read: true });
        const buffer = new Uint8Array(chunkSizeBytes);
        const bytesRead = await handle.read(buffer);
        if (bytesRead === 0) {
          await closeHandle();
          controller.close();
          return;
        }
        controller.enqueue(
          bytesRead === buffer.byteLength ? buffer : buffer.subarray(0, bytesRead),
        );
      } catch (thrownError) {
        await closeHandle();
        controller.error(thrownError);
      }
    },
    async cancel() {
      await closeHandle();
    },
  });
}

/**
 * Writes raw bytes to a file.
 *
 * @param path Destination file path.
 * @param data Bytes to write.
 * @param options Creation, truncation, append, permission mode, and abort options.
 * @returns Promise resolving once the write completes.
 * @throws `FileSystemError` When the file cannot be opened or written.
 * @throws `TypeError` When arguments are invalid.
 * @throws `UnsupportedPlatformError` On unsupported platforms.
 * @supports native
 *
 * @example
 * ```ts
 * import { writeBytes } from "ttunlov:io/filesystem";
 *
 * await writeBytes("output.bin", new Uint8Array([1, 2, 3, 4]));
 * ```
 */
export function writeBytes(
  path: string,
  data: Readonly<Uint8Array>,
  options?: FileSystemWriteOptions,
): Promise<void> {
  return $ttunlov_run_async(() => {
    assertNotAborted(options?.signal);
    const isCreateNew = options?.createNew === true;
    const isAppend = options?.append === true;
    const shouldCreate = isCreateNew ? options?.create : (options?.create ?? true);
    const shouldTruncate = options?.truncate ?? !isAppend;
    const payload = compactPayload([
      ["path", path],
      ["create", shouldCreate],
      ["createNew", options?.createNew],
      ["append", options?.append],
      ["truncate", shouldTruncate],
      ["mode", options?.mode],
    ]);
    $ttunlov_write_binary_count(getFilesystemChannel(), "disk_write_bytes", payload, data);
  });
}

/**
 * Encodes `text` as UTF-8 and writes it to a file.
 *
 * @param path Destination file path.
 * @param text UTF-8 text to write.
 * @param options Creation, truncation, append, permission mode, and abort options.
 * @returns Promise resolving once the write completes.
 * @throws `FileSystemError` When the file cannot be opened or written.
 * @throws `TypeError` When arguments are invalid.
 * @throws `UnsupportedPlatformError` On unsupported platforms.
 * @supports native
 *
 * @example
 * ```ts
 * import { writeText } from "ttunlov:io/filesystem";
 *
 * await writeText("greeting.txt", "hello world");
 * ```
 */
export function writeText(
  path: string,
  text: string,
  options?: FileSystemWriteOptions,
): Promise<void> {
  return writeBytes(path, encodeUTF8Text(text), options);
}

/**
 * Opens a file and returns an `AsyncDisposable` `FileHandle`.
 *
 * @param path File path to open.
 * @param options File access mode and creation flags.
 * @returns Promise resolving to the opened `FileHandle`.
 * @throws `FileSystemError` When the file cannot be opened.
 * @throws `TypeError` When arguments are invalid.
 * @throws `UnsupportedPlatformError` On unsupported platforms.
 * @supports native
 *
 * @example
 * ```ts
 * import { openFile } from "ttunlov:io/filesystem";
 *
 * await using handle = await openFile("log.txt", { write: true, create: true, append: true });
 * await handle.write(new TextEncoder().encode("entry\n"));
 * await handle.sync();
 * ```
 */
export function openFile(path: string, options?: OpenFileOptions): Promise<FileHandle> {
  return $ttunlov_run_async(() => {
    const payload = compactPayload([
      ["path", path],
      ["read", options?.read],
      ["write", options?.write],
      ["create", options?.create],
      ["createNew", options?.createNew],
      ["truncate", options?.truncate],
      ["append", options?.append],
      ["mode", options?.mode],
    ]);
    const opened = getFilesystemChannel().call<{ readonly fileId: number }>("file_open", payload);
    return createOpenFileHandle(path, opened.fileId);
  });
}

/**
 * Lists the direct entries of a directory as an async iterable iterator.
 *
 * @param path Directory path to inspect (defaults to `"."`).
 * @returns Async iterable iterator yielding each `FileSystemEntry`.
 * @throws `FileSystemError` When the directory cannot be read.
 * @throws `TypeError` When `path` is invalid.
 * @throws `UnsupportedPlatformError` On unsupported platforms.
 * @supports native
 *
 * @example
 * ```ts
 * import { readDirectory } from "ttunlov:io/filesystem";
 *
 * for await (const entry of readDirectory(".")) {
 *   console.log(entry.name, entry.kind);
 * }
 * ```
 */
export function readDirectory(path = "."): AsyncIterableIterator<FileSystemEntry> {
  const entries = getFilesystemChannel().call<{ readonly entries: readonly FileSystemEntry[] }>(
    "disk_read_directory",
    { path },
  ).entries;
  let index = 0;
  return {
    [Symbol.asyncIterator](): AsyncIterableIterator<FileSystemEntry> {
      return this;
    },
    next(): Promise<IteratorResult<FileSystemEntry>> {
      const entry = entries[index];
      if (entry === undefined) {
        return Promise.resolve({ done: true, value: undefined });
      }
      index += 1;
      return Promise.resolve({ done: false, value: entry });
    },
  };
}

/**
 * Creates a directory at `path`.
 *
 * @param path Directory path to create.
 * @param options Optional `recursive` and Unix `mode` settings.
 * @returns Promise resolving once the directory exists.
 * @throws `FileSystemError` When creation fails.
 * @throws `TypeError` When arguments are invalid.
 * @throws `UnsupportedPlatformError` On unsupported platforms.
 * @supports native
 *
 * @example
 * ```ts
 * import { createDirectory } from "ttunlov:io/filesystem";
 *
 * await createDirectory("build/artifacts", { recursive: true });
 * ```
 */
export function createDirectory(
  path: string,
  options?: FileSystemCreateDirectoryOptions,
): Promise<void> {
  return $ttunlov_run_async(() => {
    const payload = compactPayload([
      ["path", path],
      ["recursive", options?.recursive],
      ["mode", options?.mode],
    ]);
    getFilesystemChannel().call("disk_create_directory", payload);
  });
}

/**
 * Ensures that `directoryPath` exists and is a directory, creating any missing
 * parent directories along the way. No-op for `""` and `"."`.
 *
 * @param directoryPath Path to the directory to ensure.
 * @returns Promise resolving once the directory exists.
 * @throws `Error` When `directoryPath` exists as a non-directory or cannot be created.
 * @supports native
 *
 * @example
 * ```ts
 * import { ensureDirectory } from "ttunlov:io/filesystem";
 *
 * await ensureDirectory("build/assets/icons");
 * ```
 */
export async function ensureDirectory(directoryPath: string): Promise<void> {
  if (directoryPath.length === 0 || directoryPath === ".") {
    return;
  }

  try {
    await createDirectory(directoryPath, { recursive: true });
  } catch (error: unknown) {
    let existingKind: string | undefined;
    try {
      existingKind = (await stat(directoryPath)).kind;
    } catch {
      existingKind = undefined;
    }
    if (existingKind !== undefined && existingKind !== "directory") {
      throw new Error(`Path exists and is not a directory: '${directoryPath}'`, { cause: error });
    }
    throw new Error(`Failed to create directory '${directoryPath}'`, { cause: error });
  }
}

/**
 * Removes a file, symbolic link, or directory.
 *
 * @param path Path to remove.
 * @param options Set `recursive: true` to delete non-empty directories.
 * @returns Promise resolving once removal completes.
 * @throws `FileSystemError` When removal fails.
 * @throws `TypeError` When arguments are invalid.
 * @throws `UnsupportedPlatformError` On unsupported platforms.
 * @supports native
 *
 * @example
 * ```ts
 * import { remove } from "ttunlov:io/filesystem";
 *
 * await remove("temporary", { recursive: true });
 * ```
 */
export function remove(path: string, options?: FileSystemRemoveOptions): Promise<void> {
  return $ttunlov_run_async(() => {
    const payload = compactPayload([
      ["path", path],
      ["recursive", options?.recursive],
    ]);
    getFilesystemChannel().call("disk_remove", payload);
  });
}

/**
 * Renames or moves a file or directory.
 *
 * @param fromPath Existing path.
 * @param toPath Destination path.
 * @returns Promise resolving once the rename completes.
 * @throws `FileSystemError` When renaming fails.
 * @throws `TypeError` When arguments are invalid.
 * @throws `UnsupportedPlatformError` On unsupported platforms.
 * @supports native
 *
 * @example
 * ```ts
 * import { rename } from "ttunlov:io/filesystem";
 *
 * await rename("draft.txt", "published.txt");
 * ```
 */
export function rename(fromPath: string, toPath: string): Promise<void> {
  return $ttunlov_run_async(() => {
    getFilesystemChannel().call("disk_rename", { fromPath, toPath });
  });
}

/**
 * Copies a file from `fromPath` to `toPath`.
 *
 * @param fromPath Source file path.
 * @param toPath Destination file path.
 * @returns Promise resolving once the copy completes.
 * @throws `FileSystemError` When copying fails.
 * @throws `TypeError` When arguments are invalid.
 * @throws `UnsupportedPlatformError` On unsupported platforms.
 * @supports native
 *
 * @example
 * ```ts
 * import { copyFile } from "ttunlov:io/filesystem";
 *
 * await copyFile("config.json", "config.backup.json");
 * ```
 */
export function copyFile(fromPath: string, toPath: string): Promise<void> {
  return $ttunlov_run_async(() => {
    getFilesystemChannel().call("disk_copy_file", { fromPath, toPath });
  });
}

/**
 * Reads metadata for `path`, following symbolic links.
 *
 * @param path Target path.
 * @returns Promise resolving to the entry's `FileMetadata`.
 * @throws `FileSystemError` When metadata cannot be queried.
 * @throws `TypeError` When `path` is invalid.
 * @throws `UnsupportedPlatformError` On unsupported platforms.
 * @supports native
 *
 * @example
 * ```ts
 * import { stat } from "ttunlov:io/filesystem";
 *
 * const metadata = await stat("README.md");
 * console.log(metadata.kind, metadata.sizeBytes);
 * ```
 */
export function stat(path: string): Promise<FileMetadata> {
  return $ttunlov_run_async(() =>
    getFilesystemChannel().call<FileMetadata>("disk_stat", { path, followSymlinks: true }),
  );
}

/**
 * Reads metadata for `path` without following a final symbolic link.
 *
 * @param path Target path.
 * @returns Promise resolving to the entry's `FileMetadata`.
 * @throws `FileSystemError` When metadata cannot be queried.
 * @throws `TypeError` When `path` is invalid.
 * @throws `UnsupportedPlatformError` On unsupported platforms.
 * @supports native
 *
 * @example
 * ```ts
 * import { linkStat } from "ttunlov:io/filesystem";
 *
 * const metadata = await linkStat("current.link");
 * console.log(metadata.kind);
 * ```
 */
export function linkStat(path: string): Promise<FileMetadata> {
  return $ttunlov_run_async(() =>
    getFilesystemChannel().call<FileMetadata>("disk_stat", { path, followSymlinks: false }),
  );
}

/**
 * Reports whether an entry exists at `path`.
 *
 * @param path Target path to check.
 * @returns Promise resolving to `true` if the path exists.
 * @throws `FileSystemError` When existence cannot be checked.
 * @throws `TypeError` When `path` is invalid.
 * @throws `UnsupportedPlatformError` On unsupported platforms.
 * @supports native
 *
 * @example
 * ```ts
 * import { exists } from "ttunlov:io/filesystem";
 *
 * if (await exists("settings.json")) {
 *   console.log("Settings file found");
 * }
 * ```
 */
export function exists(path: string): Promise<boolean> {
  return $ttunlov_run_async(
    () => getFilesystemChannel().call<{ readonly exists: boolean }>("disk_exists", { path }).exists,
  );
}

/**
 * Resolves `path` to its canonical absolute path with symbolic links expanded.
 *
 * @param path Path to canonicalize.
 * @returns Promise resolving to the canonical absolute path.
 * @throws `FileSystemError` When canonicalization fails.
 * @throws `TypeError` When `path` is invalid.
 * @throws `UnsupportedPlatformError` On unsupported platforms.
 * @supports native
 *
 * @example
 * ```ts
 * import { realPath } from "ttunlov:io/filesystem";
 *
 * const canonicalPath = await realPath(".");
 * console.log(canonicalPath);
 * ```
 */
export function realPath(path: string): Promise<string> {
  return $ttunlov_run_async(
    () => getFilesystemChannel().call<{ readonly path: string }>("disk_real_path", { path }).path,
  );
}

/**
 * Reads Unix permission bits on the entry at `path`.
 *
 * @param path Target file or directory path.
 * @returns Promise resolving to the Unix permission mode bits (for example `0o755`).
 * @throws `FileSystemError` When reading metadata fails.
 * @throws `TypeError` When `path` is invalid.
 * @throws `UnsupportedPlatformError` On non-Unix platforms.
 * @supports native linux macos
 *
 * @example
 * ```ts
 * import { getPermissions } from "ttunlov:io/filesystem";
 *
 * const mode = await getPermissions("script.sh");
 * console.log((mode & 0o777).toString(8));
 * ```
 */
export async function getPermissions(path: string): Promise<number> {
  const metadata = await stat(path);
  if (metadata.mode === null) {
    throw new UnsupportedPlatformError("Unix permissions are not supported on this platform");
  }
  return metadata.mode;
}

/**
 * Sets Unix permission bits on the entry at `path`.
 *
 * @param path Target file or directory path.
 * @param mode Unix permission mode bits (for example `0o755`).
 * @returns Promise resolving once permissions are updated.
 * @throws `FileSystemError` When updating permissions fails.
 * @throws `TypeError` When arguments are invalid.
 * @throws `UnsupportedPlatformError` On non-Unix platforms.
 * @supports native linux macos
 *
 * @example
 * ```ts
 * import { setPermissions } from "ttunlov:io/filesystem";
 *
 * await setPermissions("script.sh", 0o755);
 * ```
 */
export function setPermissions(path: string, mode: number): Promise<void> {
  return $ttunlov_run_async(() => {
    getFilesystemChannel().call("disk_set_permissions", { path, mode });
  });
}

/**
 * Creates a symbolic link at `linkPath` pointing to `targetPath`.
 *
 * @param targetPath Target path referenced by the symbolic link.
 * @param linkPath Path of the symbolic link to create.
 * @returns Promise resolving once the symbolic link is created.
 * @throws `FileSystemError` When link creation fails.
 * @throws `TypeError` When arguments are invalid.
 * @throws `UnsupportedPlatformError` On unsupported platforms.
 * @supports native
 *
 * @example
 * ```ts
 * import { createSymbolicLink } from "ttunlov:io/filesystem";
 *
 * await createSymbolicLink("app-v2", "app-current");
 * ```
 */
export function createSymbolicLink(targetPath: string, linkPath: string): Promise<void> {
  return $ttunlov_run_async(() => {
    getFilesystemChannel().call("disk_create_symbolic_link", {
      targetPath,
      linkPath,
    });
  });
}

/**
 * Reads the target path stored inside the symbolic link at `path`.
 *
 * @param path Symbolic link path.
 * @returns Promise resolving to the symbolic link target path.
 * @throws `FileSystemError` When reading the symbolic link fails.
 * @throws `TypeError` When `path` is invalid.
 * @throws `UnsupportedPlatformError` On unsupported platforms.
 * @supports native
 *
 * @example
 * ```ts
 * import { readSymbolicLink } from "ttunlov:io/filesystem";
 *
 * const targetPath = await readSymbolicLink("app-current");
 * console.log(targetPath);
 * ```
 */
export function readSymbolicLink(path: string): Promise<string> {
  return $ttunlov_run_async(
    () =>
      getFilesystemChannel().call<{ readonly targetPath: string }>("disk_read_symbolic_link", {
        path,
      }).targetPath,
  );
}

/**
 * Recursively walks `rootDirectory` yielding `FileSystemEntry` records depth-first.
 *
 * When `options.followSymlinks` is `true`, symbolic links are resolved via
 * `realPath()` and ancestor cycles throw a `FileSystemTooManyLinksError`.
 *
 * @param rootDirectory Starting directory path.
 * @param options Optional traversal behavior and cancellation signal.
 * @returns Async iterable iterator yielding matching `FileSystemEntry` records.
 * @throws `FileSystemError` When a directory cannot be read.
 * @throws `FileSystemTooManyLinksError` When a symlink cycle is detected.
 * @supports native
 *
 * @example
 * ```ts
 * import { walkDirectory } from "ttunlov:io/filesystem";
 *
 * for await (const entry of walkDirectory("src")) {
 *   console.log(entry.path);
 * }
 * ```
 */
export function walkDirectory(
  rootDirectory: string,
  options?: WalkDirectoryOptions,
): AsyncIterableIterator<FileSystemEntry> {
  return walkDirectoryWithOperations(rootDirectory, options, {
    readDirectory,
    realPath,
    stat,
  });
}

/**
 * Creates a uniquely named temporary directory that is automatically removed
 * recursively when disposed via `await using`.
 *
 * @param options Optional prefix and parent directory.
 * @returns A disposable `TemporaryDirectory` handle.
 * @throws `FileSystemError` When the directory cannot be created.
 * @supports native
 *
 * @example
 * ```ts
 * import { createTemporaryDirectory, writeText } from "ttunlov:io/filesystem";
 * import { join } from "ttunlov:platform/path";
 *
 * await using temporaryDirectory = await createTemporaryDirectory({ prefix: "work-" });
 * await writeText(join(temporaryDirectory.path, "hello.txt"), "hi");
 * ```
 */
export function createTemporaryDirectory(
  options?: TemporaryDirectoryOptions,
): Promise<TemporaryDirectory> {
  return createTemporaryDirectoryWithOperations(options, {
    createDirectory,
    remove,
  });
}

/**
 * Creates a uniquely named temporary file with exclusive creation semantics
 * (`createNew: true`) that is automatically closed and removed when disposed
 * via `await using`.
 *
 * @param options Optional prefix, suffix, and parent directory.
 * @returns A disposable `TemporaryFile` handle exposing `path` and an open `handle`.
 * @throws `FileSystemError` When the file cannot be created.
 * @supports native
 *
 * @example
 * ```ts
 * import { createTemporaryFile } from "ttunlov:io/filesystem";
 *
 * await using temporaryFile = await createTemporaryFile({ prefix: "scratch-", suffix: ".txt" });
 * await temporaryFile.handle.write(new TextEncoder().encode("hello"));
 * ```
 */
export function createTemporaryFile(options?: TemporaryFileOptions): Promise<TemporaryFile> {
  return createTemporaryFileWithOperations(options, {
    openFile,
    remove,
  });
}
