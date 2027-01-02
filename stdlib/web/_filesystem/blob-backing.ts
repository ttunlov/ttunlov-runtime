/**
 * Shared runtime state and handle descriptor helpers for Web File System Access.
 *
 * @module ttunlov:web/_filesystem/blob-backing
 * @internal
 */
import type { ObserverRPCCaller } from "ttunlov:io/_internal/observers";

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
    payload: Readonly<Record<string, unknown>>,
  ) => Promise<Response>;
  readonly createNativeBlobId: (
    path: string,
    contentType: string,
    byteSize: number,
  ) => number | null;
  readonly readBinaryInto: (
    operation: string,
    payload: Readonly<Record<string, unknown>>,
    // oxlint-disable-next-line typescript/prefer-readonly-parameter-types -- fills targetView buffer in place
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
    // oxlint-disable-next-line typescript/prefer-readonly-parameter-types -- reads sourceView bytes for native write
    sourceView: Uint8Array,
  ) => number;
}

let activeFilesystemState: FilesystemRuntimeState | null = null;

/**
 * Records the active filesystem runtime state installed by `installFilesystem`.
 */
// oxlint-disable-next-line typescript/prefer-readonly-parameter-types -- FilesystemRuntimeState holds mutable observer registry map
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
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- internal handle instances always carry handleDescriptor
  return (handle as unknown as { handleDescriptor: HandleDescriptor }).handleDescriptor;
}
