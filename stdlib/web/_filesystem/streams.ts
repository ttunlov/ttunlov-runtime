/**
 * Sync access handle and writable file stream implementations for Web File System Access.
 *
 * @module
 * @internal
 */
/* oxlint-disable max-classes-per-file */
import type { FileMetadata } from "ttunlov:io/filesystem";

import type { FilesystemRuntimeState } from "./blob-backing";
import { filesystemTextEncoder } from "./blob-backing";

/**
 * Synchronous random-access file handle backed by native filesystem RPC calls.
 */
export class FileSystemSyncAccessHandleImplementation {
  readonly #fileId: number;
  #isClosed = false;
  readonly #state: FilesystemRuntimeState;

  constructor(fileId: number, state: FilesystemRuntimeState) {
    this.#state = state;
    this.#fileId = fileId;
  }

  #assertOpen(): void {
    if (this.#isClosed) {
      throw new DOMException("Sync access handle is closed", "InvalidStateError");
    }
  }

  close(): void {
    if (this.#isClosed) {
      return;
    }
    this.#isClosed = true;
    this.#state.callIORPC<unknown>("file_close", { fileId: this.#fileId });
  }

  flush(): void {
    this.#assertOpen();
    this.#state.callIORPC<unknown>("file_sync", { fileId: this.#fileId });
  }

  getSize(): number {
    this.#assertOpen();
    return this.#state.callIORPC<FileMetadata>("file_stat", {
      fileId: this.#fileId,
    }).sizeBytes;
  }

  read(buffer: ArrayBufferView | ArrayBuffer, options?: FileSystemReadWriteOptions): number {
    this.#assertOpen();
    const targetView = __ttunlov_bytes_from_source(buffer);
    return this.#state.readBinaryInto(
      "file_read",
      { fileId: this.#fileId, offset: options?.at ?? null },
      targetView,
    );
  }

  truncate(newSize: number): void {
    this.#assertOpen();
    this.#state.callIORPC<unknown>("file_truncate", {
      fileId: this.#fileId,
      size: newSize,
    });
  }

  write(buffer: ArrayBufferView | ArrayBuffer, options?: FileSystemReadWriteOptions): number {
    this.#assertOpen();
    const sourceView = __ttunlov_bytes_from_source(buffer);
    return this.#state.writeBinaryCount(
      "file_write",
      { fileId: this.#fileId, offset: options?.at ?? null },
      sourceView,
    );
  }
}

/**
 * Writable file stream backed by native filesystem RPC calls.
 */
export class FileSystemWritableFileStreamImplementation extends WritableStream<FileSystemWriteChunkType> {
  #isFinished = false;
  readonly #state: FilesystemRuntimeState;
  readonly #streamId: number;

  constructor(streamId: number, state: FilesystemRuntimeState) {
    super({
      write: async (chunk: FileSystemWriteChunkType): Promise<void> => {
        await this.#applyChunk(chunk);
      },
      close: (): Promise<void> =>
        __ttunlov_run_async(() => {
          if (this.#isFinished) {
            return;
          }
          this.#isFinished = true;
          this.#state.callIORPC<unknown>("writable_close", { writerId: this.#streamId });
        }),
      abort: (): Promise<void> =>
        __ttunlov_run_async(() => {
          if (this.#isFinished) {
            return;
          }
          this.#isFinished = true;
          this.#state.callIORPC<unknown>("writable_abort", { writerId: this.#streamId });
        }),
    });
    this.#state = state;
    this.#streamId = streamId;
  }

  async #applyChunk(chunk: FileSystemWriteChunkType): Promise<void> {
    if (typeof chunk === "string") {
      this.#writeBytes(filesystemTextEncoder.encode(chunk));
      return;
    }
    if (chunk instanceof ArrayBuffer || ArrayBuffer.isView(chunk)) {
      this.#writeBytes(__ttunlov_bytes_from_source(chunk));
      return;
    }
    if (typeof Blob !== "undefined" && chunk instanceof Blob) {
      this.#writeBytes(new Uint8Array(await chunk.arrayBuffer()));
      return;
    }
    const params = chunk as WriteParams;
    if (params.type === "seek") {
      await this.seek(params.position ?? 0);
      return;
    }
    if (params.type === "truncate") {
      await this.truncate(params.size ?? 0);
      return;
    }
    if (params.position !== undefined) {
      await this.seek(params.position);
    }
    if (params.data !== undefined && params.data !== null) {
      await this.#applyChunk(params.data);
    }
  }

  #writeBytes(bytes: Uint8Array): void {
    this.#state.writeBinaryCount("writable_write", { writerId: this.#streamId }, bytes);
  }

  seek(position: number): Promise<void> {
    return __ttunlov_run_async(() => {
      this.#state.callIORPC<unknown>("writable_seek", {
        writerId: this.#streamId,
        position,
      });
    });
  }

  truncate(size: number): Promise<void> {
    return __ttunlov_run_async(() => {
      this.#state.callIORPC<unknown>("writable_truncate", {
        writerId: this.#streamId,
        size,
      });
    });
  }

  async write(data: FileSystemWriteChunkType): Promise<void> {
    await this.#applyChunk(data);
  }
}
