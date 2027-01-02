/**
 * Filesystem payload compaction, observer wake registration, and open file handle factory.
 *
 * @module ttunlov:io/_filesystem/handle
 * @internal
 */
import type { FileSystemMetadata } from "ttunlov:io/types";
import type { AsyncDisposable } from "ttunlov:shared/types";
import { createFileSystemError } from "ttunlov:io/_internal/errors";
import { FileSystemInvalidStateError } from "ttunlov:io/errors";
import { UnsupportedPlatformError } from "ttunlov:shared/errors";

interface IOFilesystemClosureBridge {
  call(operation: string, payloadJSON: string): string;
  callBinary(
    operation: string,
    payloadJSON: string,
    inputBytes?: ArrayBufferView | ArrayBuffer,
  ): ArrayBuffer;
  registerObserverWake(observerId: number, handler: () => void): void;
  unregisterObserverWake(observerId: number): void;
}

declare const $ttunlov_io_filesystem_bridge: IOFilesystemClosureBridge;

const DEFAULT_STREAM_CHUNK_BYTES = 65_536;

/**
 * Metadata describing a host OS file, directory, or symbolic link.
 *
 * @example
 * ```ts
 * import type { FileMetadata } from "ttunlov:io/filesystem";
 * import { stat } from "ttunlov:io/filesystem";
 *
 * const metadata: FileMetadata = await stat("README.md");
 * console.log(metadata.kind, metadata.sizeBytes);
 * ```
 */
export interface FileMetadata extends FileSystemMetadata {
  /** Last access timestamp in Unix epoch milliseconds, or `null` if unavailable. */
  readonly accessedMilliseconds: number | null;
  /** Creation timestamp in Unix epoch milliseconds, or `null` if unavailable. */
  readonly createdMilliseconds: number | null;
  /** `true` when the entry is marked read-only. */
  readonly isReadOnly: boolean;
  /** Unix permission bits (for example `0o644`), or `null` when unavailable. */
  readonly mode: number | null;
  /** Last modification timestamp in Unix epoch milliseconds, or `null` if unavailable. */
  readonly modifiedMilliseconds: number | null;
}

/**
 * Options for `openFile()`.
 *
 * @example
 * ```ts
 * import type { OpenFileOptions } from "ttunlov:io/filesystem";
 * import { openFile } from "ttunlov:io/filesystem";
 *
 * const options: OpenFileOptions = { read: true, write: true, create: true };
 * await using handle = await openFile("data.bin", options);
 * console.log(handle.path);
 * ```
 */
export interface OpenFileOptions {
  /** Positions writes at the end of the file. */
  readonly append?: boolean;
  /** Creates the file if it does not already exist. */
  readonly create?: boolean;
  /** Fails if the file already exists (implies creation). */
  readonly createNew?: boolean;
  /** Optional Unix permission mode applied when creating the file. */
  readonly mode?: number;
  /** Opens the handle for reading. */
  readonly read?: boolean;
  /** Truncates an existing file to zero bytes when opened. */
  readonly truncate?: boolean;
  /** Opens the handle for writing. */
  readonly write?: boolean;
}

/**
 * Disposable handle representing an open file descriptor.
 *
 * @example
 * ```ts
 * import type { FileHandle } from "ttunlov:io/filesystem";
 * import { openFile } from "ttunlov:io/filesystem";
 *
 * await using handle: FileHandle = await openFile("notes.txt", { read: true });
 * const buffer = new Uint8Array(64);
 * const count = await handle.read(buffer);
 * console.log(count);
 * ```
 */
export interface FileHandle extends AsyncDisposable {
  /** `true` once disposal has started or completed. */
  readonly disposed: boolean;
  /** Path originally used to open the file handle. */
  readonly path: string;
  /** Pull-based readable byte stream over the open file. */
  readonly readable: ReadableStream<Uint8Array>;
  /** Writable byte stream targeting the open file. */
  readonly writable: WritableStream<Uint8Array>;
  /**
   * Reads bytes into `target` (`0` at EOF).
   *
   * @param target Destination byte buffer.
   * @param options Optional absolute byte offset.
   * @returns Promise resolving to the number of bytes read.
   */
  // oxlint-disable-next-line typescript/prefer-readonly-parameter-types -- fills caller-supplied buffer in place
  readonly read: (target: Uint8Array, options?: { readonly offset?: number }) => Promise<number>;
  /**
   * Queries metadata for the open file descriptor.
   *
   * @returns Promise resolving to the open file's `FileMetadata`.
   */
  readonly stat: () => Promise<FileMetadata>;
  /**
   * Flushes buffered file data and metadata to persistent storage.
   *
   * @returns Promise resolving once the flush completes.
   */
  readonly sync: () => Promise<void>;
  /**
   * Resizes the open file to `size` bytes.
   *
   * @param size Target file length in bytes. Defaults to `0`.
   * @returns Promise resolving once the file has been resized.
   */
  readonly truncate: (size?: number) => Promise<void>;
  /**
   * Writes bytes from `source` to the open file.
   *
   * @param source Source byte buffer.
   * @param options Optional absolute byte offset.
   * @returns Promise resolving to the number of bytes written.
   */
  readonly write: (
    source: Readonly<Uint8Array>,
    options?: { readonly offset?: number },
  ) => Promise<number>;
}

export interface FilesystemHostChannel {
  call<ResultType = unknown>(operation: string, payload?: unknown): ResultType;
  callAsync<ResultType = unknown>(operation: string, payload?: unknown): Promise<ResultType>;
  callBinary(
    operation: string,
    payload?: unknown,
    inputBytes?: ArrayBufferView | ArrayBuffer,
  ): Uint8Array<ArrayBuffer>;
  callBinaryJSON<ResultType = unknown>(
    operation: string,
    payload?: unknown,
    inputBytes?: ArrayBufferView | ArrayBuffer,
  ): ResultType;
  request<ResultType = unknown>(
    operation: string,
    payload?: Readonly<Record<string, unknown>>,
  ): Promise<ResultType>;
  requestBinary<ResultType = unknown>(
    operation: string,
    payload?: Readonly<Record<string, unknown>>,
    inputBytes?: ArrayBufferView | ArrayBuffer,
  ): Promise<ResultType>;
  resolveRequest(requestId: number, value: unknown): boolean;
  rejectRequest(requestId: number, errorName: string, message: string, errorCode?: string): boolean;
  setCallback<PayloadType = unknown, ResultType = unknown>(
    handler: (payload: PayloadType) => ResultType,
  ): void;
  onEvents<EventType = Record<string, unknown>>(handler?: (event: EventType) => void): void;
  reconstructError(errorName: string, message: string, errorCode?: string): Error;
}

let cachedFilesystemChannel: FilesystemHostChannel | undefined;

export function getFilesystemChannel(): FilesystemHostChannel {
  cachedFilesystemChannel ??= $ttunlov_create_host_channel(
    typeof $ttunlov_io_filesystem_bridge === "undefined"
      ? undefined
      : $ttunlov_io_filesystem_bridge,
    {
      defaultErrorName: "FileSystemError",
      errorConstructors: {
        TypeError,
        UnsupportedPlatformError,
      },
      fallbackError: createFileSystemError,
    },
  );
  return cachedFilesystemChannel;
}

export function registerFilesystemObserverWake(observerId: number, handler: () => void): void {
  $ttunlov_io_filesystem_bridge.registerObserverWake(observerId, handler);
}

export function unregisterFilesystemObserverWake(observerId: number): void {
  $ttunlov_io_filesystem_bridge.unregisterObserverWake(observerId);
}

export function compactPayload(
  entries: readonly (readonly [string, unknown])[],
): Readonly<Record<string, unknown>> {
  const payload: Record<string, unknown> = {};
  for (const [key, entryValue] of entries) {
    if (entryValue !== undefined) {
      payload[key] = entryValue;
    }
  }
  return payload;
}

function createFileHandleStreams(
  // oxlint-disable-next-line typescript/prefer-readonly-parameter-types -- fills caller-supplied buffer in place
  readChunk: (target: Uint8Array, offset?: number) => number,
  writeChunk: (source: Readonly<Uint8Array>, offset?: number) => number,
): {
  readonly readable: ReadableStream<Uint8Array>;
  readonly writable: WritableStream<Uint8Array>;
} {
  const readable = new ReadableStream<Uint8Array>({
    pull(controller): void {
      try {
        const buffer = new Uint8Array(DEFAULT_STREAM_CHUNK_BYTES);
        const bytesRead = readChunk(buffer);
        if (bytesRead === 0) {
          controller.close();
          return;
        }
        controller.enqueue(bytesRead === buffer.byteLength ? buffer : buffer.slice(0, bytesRead));
      } catch (error: unknown) {
        controller.error(error);
      }
    },
  });

  const writable = new WritableStream<Uint8Array>({
    write(chunk): void {
      writeChunk(chunk);
    },
  });

  return { readable, writable };
}

export function createOpenFileHandle(path: string, fileId: number): FileHandle {
  let isDisposed = false;
  let readCursor = 0;
  let writeCursor = 0;

  function assertOpen(): void {
    if (isDisposed) {
      throw new FileSystemInvalidStateError("File handle is closed");
    }
  }

  // oxlint-disable-next-line typescript/prefer-readonly-parameter-types -- fills caller-supplied buffer in place
  function readChunk(target: Uint8Array, offset?: number): number {
    assertOpen();
    const requestOffset = offset ?? readCursor;
    const bytesRead = $ttunlov_read_binary_into(
      getFilesystemChannel(),
      "file_read",
      { fileId, offset: requestOffset },
      target,
    );
    if (offset === undefined) {
      readCursor += bytesRead;
    }
    return bytesRead;
  }

  function writeChunk(source: Readonly<Uint8Array>, offset?: number): number {
    assertOpen();
    const requestOffset = offset ?? writeCursor;
    const bytesWritten = $ttunlov_write_binary_count(
      getFilesystemChannel(),
      "file_write",
      { fileId, offset: requestOffset },
      source,
    );
    if (offset === undefined) {
      writeCursor += bytesWritten;
    }
    return bytesWritten;
  }

  const { readable, writable } = createFileHandleStreams(readChunk, writeChunk);

  const handle: FileHandle = {
    get path(): string {
      return path;
    },
    get disposed(): boolean {
      return isDisposed;
    },
    readable,
    writable,
    read(target, options) {
      return $ttunlov_run_async(() => readChunk(target, options?.offset));
    },
    write(source, options) {
      return $ttunlov_run_async(() => writeChunk(source, options?.offset));
    },
    truncate(size?: number): Promise<void> {
      return $ttunlov_run_async(() => {
        assertOpen();
        getFilesystemChannel().call("file_truncate", {
          fileId,
          size: size ?? 0,
        });
      });
    },
    sync(): Promise<void> {
      return $ttunlov_run_async(() => {
        assertOpen();
        getFilesystemChannel().call("file_sync", { fileId });
      });
    },
    stat(): Promise<FileMetadata> {
      return $ttunlov_run_async(() => {
        assertOpen();
        return getFilesystemChannel().call<FileMetadata>("file_stat", { fileId });
      });
    },
    [Symbol.asyncDispose](): Promise<void> {
      return $ttunlov_run_async(() => {
        if (isDisposed) {
          return;
        }
        isDisposed = true;
        getFilesystemChannel().call("file_close", { fileId });
      });
    },
  };

  return handle;
}
