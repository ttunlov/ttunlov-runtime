/**
 * Lazy blob-backed File views and shared runtime state for Web File System Access.
 *
 * @module
 * @internal
 */
import type { ObserverRPCCaller } from "ttunlov:io/_internal";
import type { FileMetadata } from "ttunlov:io/filesystem";
import { clampSliceOffset } from "ttunlov:web/_internal";

/** Internal descriptor describing a disk-backed filesystem handle. */
export interface HandleDescriptor {
  readonly kind: "file" | "directory";
  readonly name: string;
  readonly path: string;
  readonly source: "disk";
}

/** Shared runtime state installed by `installFilesystem` for handle, stream, and observer helpers. */
export interface FilesystemRuntimeState {
  readonly activeObserversById: Map<number, () => void>;
  readonly callIORPC: ObserverRPCCaller;
  readonly callIORPCAsync: <Response>(
    operation: string,
    payload: Record<string, unknown>,
  ) => Promise<Response>;
  readonly createNativeBlobId: (path: string, contentType: string) => number | null;
  readonly readBinaryInto: (
    operation: string,
    payload: Readonly<Record<string, unknown>>,
    targetView: Uint8Array,
  ) => number;
  readonly readBinaryRange: (
    operation: string,
    payload: Readonly<Record<string, unknown>>,
  ) => Uint8Array;
  readonly wrapHandle: (
    descriptor: HandleDescriptor,
  ) => FileSystemFileHandle | FileSystemDirectoryHandle;
  readonly writeBinaryCount: (
    operation: string,
    payload: Readonly<Record<string, unknown>>,
    sourceView: Uint8Array,
  ) => number;
}

/** Shared UTF-8 encoder instance for filesystem stream writes. */
export const filesystemTextEncoder: TextEncoder = new TextEncoder();

const filesystemTextDecoder: TextDecoder = new TextDecoder();

let activeFilesystemState: FilesystemRuntimeState | null = null;

/**
 * Records the active filesystem runtime state installed by `installFilesystem`.
 */
export function setActiveFilesystemState(state: FilesystemRuntimeState): void {
  activeFilesystemState = state;
}

/**
 * Returns the active filesystem runtime state or throws `InvalidStateError` if uninitialized.
 */
export function requireFilesystemState(): FilesystemRuntimeState {
  if (activeFilesystemState === null) {
    throw new DOMException("Filesystem runtime is not initialized", "InvalidStateError");
  }
  return activeFilesystemState;
}

/**
 * Reads the internal descriptor stored on a Web File System Access handle.
 */
export function readDescriptor(handle: FileSystemHandle): HandleDescriptor {
  return (handle as unknown as { handleDescriptor: HandleDescriptor }).handleDescriptor;
}

function createLazyBlobStream(
  readRange: (startOffset: number, endOffset: number) => Uint8Array,
  startOffset: number,
  endOffset: number,
): ReadableStream<Uint8Array<ArrayBuffer>> {
  return new ReadableStream<Uint8Array<ArrayBuffer>>({
    start(controller): void {
      const bytes = readRange(startOffset, endOffset);
      if (bytes.byteLength > 0) {
        const copy = new Uint8Array(new ArrayBuffer(bytes.byteLength));
        copy.set(bytes);
        controller.enqueue(copy);
      }
      controller.close();
    },
  });
}

function createLazyBlobView(
  readRange: (startOffset: number, endOffset: number) => Uint8Array,
  startOffset: number,
  endOffset: number,
  contentType: string,
): Blob {
  const viewSize = Math.max(0, endOffset - startOffset);
  const readOwnedBytes = (): Promise<Uint8Array<ArrayBuffer>> =>
    __ttunlov_run_async(() => {
      const bytes = readRange(startOffset, endOffset);
      const copy = new Uint8Array(new ArrayBuffer(bytes.byteLength));
      copy.set(bytes);
      return copy;
    });
  return {
    get size(): number {
      return viewSize;
    },
    get type(): string {
      return contentType;
    },
    arrayBuffer: (): Promise<ArrayBuffer> => readOwnedBytes().then((copied) => copied.buffer),
    bytes: readOwnedBytes,
    text: (): Promise<string> =>
      __ttunlov_run_async(() => filesystemTextDecoder.decode(readRange(startOffset, endOffset))),
    slice(start?: number, end?: number, sliceType?: string): Blob {
      const normalizedStart = clampSliceOffset(start, viewSize, 0);
      const normalizedEnd = clampSliceOffset(end, viewSize, viewSize);
      return createLazyBlobView(
        readRange,
        startOffset + normalizedStart,
        startOffset + Math.max(normalizedStart, normalizedEnd),
        (sliceType ?? "").toLowerCase(),
      );
    },
    stream: (): ReadableStream<Uint8Array<ArrayBuffer>> =>
      createLazyBlobStream(readRange, startOffset, endOffset),
  } as unknown as Blob;
}

function attachNativeBlobId(
  state: FilesystemRuntimeState,
  baseBlob: Blob,
  descriptor: HandleDescriptor,
  resolvedContentType: string,
): void {
  const blobId = state.createNativeBlobId(descriptor.path, resolvedContentType);
  if (blobId !== null) {
    (baseBlob as unknown as { blobId: number }).blobId = blobId;
  }
}

/**
 * Creates a lazily disk-backed `File` object that reads byte ranges on demand.
 */
export function createLazyBackedFile(
  state: FilesystemRuntimeState,
  descriptor: HandleDescriptor,
  metadata: FileMetadata,
): File {
  const sizeBytes = metadata.sizeBytes;
  const readRange = (startOffset: number, endOffset: number): Uint8Array => {
    const clampedStart = Math.max(0, Math.min(sizeBytes, Math.trunc(startOffset)));
    const clampedEnd = Math.max(clampedStart, Math.min(sizeBytes, Math.trunc(endOffset)));
    if (clampedEnd <= clampedStart) {
      return new Uint8Array(0);
    }
    return state.readBinaryRange("disk_read_range", {
      path: descriptor.path,
      start: clampedStart,
      end: clampedEnd,
    });
  };

  const resolvedContentType = "";
  const baseBlob = createLazyBlobView(readRange, 0, sizeBytes, resolvedContentType);
  attachNativeBlobId(state, baseBlob, descriptor, resolvedContentType);
  const lazyFile = baseBlob as unknown as {
    lastModified: number;
    name: string;
    webkitRelativePath: string;
  };
  lazyFile.name = descriptor.name;
  lazyFile.lastModified = metadata.modifiedMilliseconds ?? 0;
  lazyFile.webkitRelativePath = "";
  return lazyFile as unknown as File;
}
