/**
 * Sync access handle and writable file stream implementations for Web File System Access.
 *
 * @module ttunlov:web/_filesystem/streams
 * @internal
 */
import type { FileMetadata } from "ttunlov:io/filesystem";
import { encodeText as encodeUTF8Text } from "ttunlov:encoding/utf8";

import type { FilesystemRuntimeState } from "./blob-backing.ts";

/**
 * Synchronous random-access file handle backed by native filesystem RPC calls.
 */
export class FileSystemSyncAccessHandleImplementation {
  readonly #fileId: number;
  #isClosed = false;
  readonly #state: FilesystemRuntimeState;

  // oxlint-disable-next-line typescript/prefer-readonly-parameter-types -- FilesystemRuntimeState holds mutable observer registry map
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
    const targetView = $ttunlov_bytes_from_source(buffer);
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
    const sourceView = $ttunlov_bytes_from_source(buffer);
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

  // oxlint-disable-next-line typescript/prefer-readonly-parameter-types -- FilesystemRuntimeState holds mutable observer registry map
  constructor(streamId: number, state: FilesystemRuntimeState) {
    super({
      write: async (chunk: FileSystemWriteChunkType): Promise<void> => {
        await this.#applyChunk(chunk);
      },
      close: (): Promise<void> =>
        $ttunlov_run_async(() => {
          if (this.#isFinished) {
            return;
          }
          this.#isFinished = true;
          this.#state.callIORPC<unknown>("writable_close", { writerId: this.#streamId });
        }),
      abort: (): Promise<void> =>
        $ttunlov_run_async(() => {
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
      this.#writeBytes(encodeUTF8Text(chunk));
      return;
    }
    if (chunk instanceof ArrayBuffer || ArrayBuffer.isView(chunk)) {
      this.#writeBytes($ttunlov_bytes_from_source(chunk));
      return;
    }
    if (typeof Blob !== "undefined" && chunk instanceof Blob) {
      this.#writeBytes(new Uint8Array(await chunk.arrayBuffer()));
      return;
    }
    // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- remaining FileSystemWriteChunkType union branch is WriteParams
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

  // oxlint-disable-next-line typescript/prefer-readonly-parameter-types -- Uint8Array bytes are written without mutation
  #writeBytes(bytes: Uint8Array): void {
    this.#state.writeBinaryCount("writable_write", { writerId: this.#streamId }, bytes);
  }

  seek(position: number): Promise<void> {
    return $ttunlov_run_async(() => {
      this.#state.callIORPC<unknown>("writable_seek", {
        writerId: this.#streamId,
        position,
      });
    });
  }

  truncate(size: number): Promise<void> {
    return $ttunlov_run_async(() => {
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
