/**
 * `ttunlov:io/embedded`: Provides strictly read-only access to assets bundled
 * via `--embed-directory`.
 */
import type { RandomAccessSource } from "ttunlov:archives/types";
import type { VFSARArchive } from "ttunlov:archives/vfsar";
import { ArchiveError } from "ttunlov:archives/types";
import { open } from "ttunlov:archives/vfsar";
import { normalizeArchivePath } from "ttunlov:archives/values";
import { assertNotAborted } from "ttunlov:io/_internal";
import {
  FileSystemAbortedError,
  FileSystemError,
  FileSystemInvalidStateError,
  FileSystemNotFoundError,
  FileSystemTypeMismatchError,
} from "ttunlov:io/errors";
import type { FileSystemEntry, FileSystemMetadata, FileSystemReadOptions } from "ttunlov:io/types";
import { FILE_SYSTEM_ENTRY_KIND } from "ttunlov:io/types";

declare const $ttunlov_io_embedded_archive: ArrayBuffer | undefined;
declare const $ttunlov_io_embedded_bridge: __TtunlovHostChannelBridge | undefined;

let cachedArchivePromise: Promise<VFSARArchive> | null = null;

function mapArchiveError(error: unknown): Error {
  if (error instanceof FileSystemError || error instanceof TypeError) {
    return error;
  }
  if (error instanceof ArchiveError) {
    if (error.code === "InvalidPath") {
      return new TypeError(error.message);
    }
    if (error.code === "NotFound") {
      return new FileSystemNotFoundError(error.message, { cause: error });
    }
    if (error.code === "TypeMismatch") {
      return new FileSystemTypeMismatchError(error.message, { cause: error });
    }
    return new FileSystemInvalidStateError(error.message, { cause: error });
  }
  if (error instanceof Error) {
    return new FileSystemError(error.message, { cause: error });
  }
  return new FileSystemError("Embedded asset operation failed");
}

function throwIfAborted(signal: AbortSignal | undefined): void {
  assertNotAborted(signal, () => new FileSystemAbortedError("Embedded asset read aborted"));
}

async function withEmbeddedArchive<ResultType>(
  path: string,
  operation: (archive: VFSARArchive, normalizedPath: string) => ResultType | Promise<ResultType>,
  options?: { readonly requireFile?: boolean; readonly emptyValue?: ResultType },
): Promise<ResultType> {
  try {
    const normalizedPath = normalizeArchivePath(path, true);
    if (normalizedPath.length === 0) {
      if (options?.requireFile) {
        throw new FileSystemTypeMismatchError("Embedded entry '' is not a file");
      }
      if (options !== undefined && "emptyValue" in options) {
        return options.emptyValue as ResultType;
      }
    }
    const archive = await getEmbeddedArchive();
    return await operation(archive, normalizedPath);
  } catch (error: unknown) {
    throw mapArchiveError(error);
  }
}

function parseSidecarResponse<ResultType>(rawJson: string): ResultType {
  const envelope = JSON.parse(rawJson) as {
    readonly ok?: ResultType;
    readonly err?: { readonly name?: string; readonly message?: string };
  };
  if (envelope.err !== undefined) {
    const message = envelope.err.message ?? "Sidecar embedded archive operation failed";
    if (envelope.err.name === "NotFoundError") {
      throw new FileSystemNotFoundError(message);
    }
    throw new FileSystemError(message);
  }
  return envelope.ok as ResultType;
}

function createSidecarRandomAccessSource(bridge: __TtunlovHostChannelBridge): RandomAccessSource {
  const callBinary = bridge.callBinary;
  if (typeof callBinary !== "function") {
    throw new FileSystemError("Native sidecar embedded archive binary channel is unavailable");
  }
  const response = parseSidecarResponse<{ readonly byteLength?: unknown }>(
    bridge.call("sidecar_size", "{}"),
  );
  const byteLength = response.byteLength;
  if (typeof byteLength !== "number" || !Number.isSafeInteger(byteLength) || byteLength < 0) {
    throw new FileSystemInvalidStateError("Invalid sidecar embedded archive byte length");
  }
  return {
    byteLength,
    readAt(offset: number, target: Uint8Array): Promise<number> {
      try {
        const buffer = callBinary(
          "sidecar_read_at",
          JSON.stringify({ offset, length: target.byteLength }),
        );
        const chunk = new Uint8Array(buffer);
        target.set(chunk);
        return Promise.resolve(chunk.byteLength);
      } catch (error: unknown) {
        return Promise.reject(mapArchiveError(error));
      }
    },
  };
}

function getEmbeddedArchive(): Promise<VFSARArchive> {
  if (cachedArchivePromise !== null) {
    return cachedArchivePromise;
  }
  if (
    typeof $ttunlov_io_embedded_archive !== "undefined" &&
    $ttunlov_io_embedded_archive instanceof ArrayBuffer &&
    $ttunlov_io_embedded_archive.byteLength > 0
  ) {
    // Keep the `.rodata`-backed view strictly private inside `VFSARArchive`;
    // every read copies into a freshly allocated `Uint8Array`.
    const archiveView = new Uint8Array($ttunlov_io_embedded_archive);
    cachedArchivePromise = open(archiveView).catch((error: unknown) => {
      cachedArchivePromise = null;
      throw mapArchiveError(error);
    });
    return cachedArchivePromise;
  }
  if (typeof $ttunlov_io_embedded_bridge !== "undefined") {
    try {
      const sidecarSource = createSidecarRandomAccessSource($ttunlov_io_embedded_bridge);
      cachedArchivePromise = open(sidecarSource).catch((error: unknown) => {
        cachedArchivePromise = null;
        throw mapArchiveError(error);
      });
      return cachedArchivePromise;
    } catch (error: unknown) {
      if (!(error instanceof FileSystemNotFoundError)) {
        return Promise.reject(mapArchiveError(error));
      }
    }
  }
  if (
    typeof $ttunlov_io_embedded_archive !== "undefined" &&
    $ttunlov_io_embedded_archive instanceof ArrayBuffer
  ) {
    const emptyArchiveView = new Uint8Array($ttunlov_io_embedded_archive);
    cachedArchivePromise = open(emptyArchiveView).catch((error: unknown) => {
      cachedArchivePromise = null;
      throw mapArchiveError(error);
    });
    return cachedArchivePromise;
  }
  return Promise.reject(new FileSystemError("Native embedded asset archive is unavailable"));
}

/**
 * Reads the entire contents of an embedded asset as raw bytes.
 *
 * @param path Path relative to the `--embed-directory` root.
 * @param options Optional read options (for example an `AbortSignal`).
 * @returns Promise resolving to the asset bytes.
 * @throws `FileSystemError` When the embedded asset cannot be found or read.
 * @throws `TypeError` When `path` is invalid.
 * @supports native
 *
 * @example
 * ```ts
 * import { readBytes } from "ttunlov:io/embedded";
 *
 * const imageBytes = await readBytes("images/logo.png");
 * console.log(imageBytes.byteLength);
 * ```
 */
export function readBytes(path: string, options?: FileSystemReadOptions): Promise<Uint8Array> {
  try {
    throwIfAborted(options?.signal);
  } catch (error: unknown) {
    return Promise.reject(error);
  }
  return withEmbeddedArchive(path, (archive, normalized) => archive.readBytes(normalized), {
    requireFile: true,
  });
}

/**
 * Reads the entire contents of an embedded asset decoded as UTF-8 text.
 *
 * @param path Path relative to the `--embed-directory` root.
 * @param options Optional read options (for example an `AbortSignal`).
 * @returns Promise resolving to the decoded UTF-8 string.
 * @throws `FileSystemError` When the embedded asset cannot be found or read.
 * @throws `TypeError` When `path` is invalid.
 * @supports native
 *
 * @example
 * ```ts
 * import { readText } from "ttunlov:io/embedded";
 *
 * const configText = await readText("config/defaults.json");
 * console.log(configText);
 * ```
 */
export function readText(path: string, options?: FileSystemReadOptions): Promise<string> {
  try {
    throwIfAborted(options?.signal);
  } catch (error: unknown) {
    return Promise.reject(error);
  }
  return withEmbeddedArchive(path, (archive, normalized) => archive.readText(normalized), {
    requireFile: true,
  });
}

/**
 * Opens a chunked read-only byte stream over an embedded asset.
 *
 * @param path Path relative to the `--embed-directory` root.
 * @returns Pull-based `ReadableStream<Uint8Array>` yielding asset chunks.
 * @throws `FileSystemError` When the embedded asset cannot be found or read.
 * @throws `TypeError` When `path` is invalid.
 * @supports native
 *
 * @example
 * ```ts
 * import { openReadStream } from "ttunlov:io/embedded";
 *
 * const reader = openReadStream("data/archive.bin").getReader();
 * while (true) {
 *   const chunk = await reader.read();
 *   if (chunk.done) {
 *     break;
 *   }
 *   console.log(chunk.value.byteLength);
 * }
 * ```
 */
export function openReadStream(path: string): ReadableStream<Uint8Array> {
  let innerReader: ReadableStreamDefaultReader<Uint8Array> | null = null;

  function releaseReader(): void {
    if (innerReader !== null) {
      innerReader.releaseLock();
      innerReader = null;
    }
  }

  return new ReadableStream<Uint8Array>({
    async pull(controller): Promise<void> {
      try {
        if (innerReader === null) {
          innerReader = await withEmbeddedArchive(
            path,
            (archive, normalized) => archive.openReadStream(normalized).getReader(),
            { requireFile: true },
          );
        }
        const step = await innerReader.read();
        if (step.done) {
          releaseReader();
          controller.close();
          return;
        }
        if (step.value !== undefined) {
          controller.enqueue(step.value);
        }
      } catch (error: unknown) {
        releaseReader();
        controller.error(mapArchiveError(error));
      }
    },
    cancel(): void {
      releaseReader();
    },
  });
}

/**
 * Lists the direct entries of an embedded directory.
 *
 * @param path Directory path relative to the `--embed-directory` root (defaults to `""`).
 * @returns Async iterable iterator yielding each `FileSystemEntry`.
 * @throws `FileSystemError` When the embedded directory cannot be read.
 * @throws `TypeError` When `path` is invalid.
 * @supports native
 *
 * @example
 * ```ts
 * import { readDirectory } from "ttunlov:io/embedded";
 *
 * for await (const entry of readDirectory()) {
 *   console.log(entry.name, entry.kind);
 * }
 * ```
 */
export async function* readDirectory(path = ""): AsyncIterableIterator<FileSystemEntry> {
  const entries = await withEmbeddedArchive(path, (archive, normalized) =>
    Array.from(archive.readDirectory(normalized), ({ name, path: entryPath, kind }) => ({
      kind,
      name,
      path: entryPath,
    })),
  );
  for (const entry of entries) {
    yield entry;
  }
}

/**
 * Reads read-only metadata for an embedded asset or directory.
 *
 * @param path Path relative to the `--embed-directory` root.
 * @returns Promise resolving to the embedded entry's `FileSystemMetadata`.
 * @throws `FileSystemError` When the embedded entry does not exist.
 * @throws `TypeError` When `path` is invalid.
 * @supports native
 *
 * @example
 * ```ts
 * import { stat } from "ttunlov:io/embedded";
 *
 * const metadata = await stat("images/logo.png");
 * console.log(metadata.kind, metadata.sizeBytes);
 * ```
 */
export function stat(path: string): Promise<FileSystemMetadata> {
  return withEmbeddedArchive(
    path,
    (archive, normalized) => {
      const entry = archive.get(normalized);
      if (entry === undefined) {
        throw new FileSystemNotFoundError(`Embedded entry '${normalized}' not found`);
      }
      return {
        kind: entry.kind,
        sizeBytes: entry.sizeBytes,
      };
    },
    { emptyValue: { kind: FILE_SYSTEM_ENTRY_KIND.directory, sizeBytes: 0 } },
  );
}

/**
 * Reports whether an embedded asset or directory exists at `path`.
 *
 * @param path Path relative to the `--embed-directory` root.
 * @returns Promise resolving to `true` if the embedded entry exists.
 * @throws `FileSystemError` When existence cannot be checked.
 * @throws `TypeError` When `path` is invalid.
 * @supports native
 *
 * @example
 * ```ts
 * import { exists } from "ttunlov:io/embedded";
 *
 * if (await exists("config/defaults.json")) {
 *   console.log("Embedded config found");
 * }
 * ```
 */
export function exists(path: string): Promise<boolean> {
  return withEmbeddedArchive(path, (archive, normalized) => archive.has(normalized), {
    emptyValue: true,
  });
}
