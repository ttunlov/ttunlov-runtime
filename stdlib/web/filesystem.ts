/**
 * Installs Web File System Access (`FileSystemHandle`, `FileSystemFileHandle`,
 * `FileSystemDirectoryHandle`, `FileSystemWritableFileStream`,
 * `FileSystemSyncAccessHandle`), `FileSystemObserver`, and `navigator.storage`.
 *
 * @module ttunlov:web/filesystem
 * @internal
 */
import type { FileMetadata } from "ttunlov:io/filesystem";
import { mapFileSystemErrorToDOMException } from "ttunlov:io/_internal/errors";
import { FileSystemNotFoundError } from "ttunlov:io/errors";
import {
  createDirectory,
  readDirectory,
  realPath,
  remove,
  stat,
  writeBytes,
} from "ttunlov:io/filesystem";
import { join, normalize, relativeSegments } from "ttunlov:platform/path";

import type { FilesystemRuntimeState, HandleDescriptor } from "./_filesystem/blob-backing.ts";
import {
  readDescriptor,
  requireFilesystemState,
  setActiveFilesystemState,
} from "./_filesystem/blob-backing.ts";
import { FileSystemObserverImplementation } from "./_filesystem/observer.ts";
import {
  FileSystemSyncAccessHandleImplementation,
  FileSystemWritableFileStreamImplementation,
} from "./_filesystem/streams.ts";

const CREATE_NATIVE_LAZY_FILE_SYMBOL = Symbol.for("ttunlov.web.createNativeLazyFile");

type NativeLazyFileFactory = (options: {
  readonly byteSize: number;
  readonly lastModified: number;
  readonly mimeType: string;
  readonly name: string;
  readonly nativeBlobId: number;
}) => File;

/** Native host bridge contract for Web File System Access RPC calls. */
export interface WebFilesystemNativeBridge {
  __ttunlov_filesystem_observer_wake?: (observerId: number) => void;
  io_filesystem_binary_call?(
    operation: string,
    payloadJSON: string,
    inputBytes?: ArrayBuffer | ArrayBufferView,
  ): ArrayBuffer;
  io_filesystem_call(operation: string, payloadJSON: string): string;
  web_blob_binary_call?(
    operation: string,
    payloadJSON: string,
    inputBytes?: ArrayBuffer | ArrayBufferView,
  ): ArrayBuffer;
  web_blob_call?(operation: string, payloadJSON: string): string;
}

interface FilesystemGlobalTarget {
  FileSystemDirectoryHandle: unknown;
  FileSystemFileHandle: unknown;
  FileSystemHandle: unknown;
  FileSystemObserver: unknown;
  FileSystemSyncAccessHandle: unknown;
  FileSystemWritableFileStream: unknown;
  navigator: Record<string, unknown>;
}

async function runMappedAsync<T>(operation: () => Promise<T>): Promise<T> {
  try {
    return await operation();
  } catch (error: unknown) {
    throw mapFileSystemErrorToDOMException(error);
  }
}

function isNotFoundError(error: unknown): boolean {
  return (
    (error instanceof DOMException && error.name === "NotFoundError") ||
    error instanceof FileSystemNotFoundError
  );
}

function validateEntryName(name: string): void {
  if (
    name.length === 0 ||
    name === "." ||
    name === ".." ||
    name.includes("/") ||
    name.includes("\\") ||
    name.includes("\0")
  ) {
    throw new TypeError(`Invalid filesystem entry name: "${name}"`);
  }
}

async function resolveCanonicalPath(path: string): Promise<string> {
  try {
    const resolved = await realPath(path);
    return normalize(resolved);
  } catch {
    return normalize(path);
  }
}

async function tryReadStat(path: string): Promise<FileMetadata | null> {
  try {
    return await stat(path);
  } catch (error: unknown) {
    if (isNotFoundError(error)) {
      return null;
    }
    throw mapFileSystemErrorToDOMException(error);
  }
}

class FileSystemHandleImplementation {
  readonly handleDescriptor: HandleDescriptor;
  readonly state: FilesystemRuntimeState;

  // oxlint-disable-next-line typescript/prefer-readonly-parameter-types -- FilesystemRuntimeState holds mutable observer registry map
  constructor(descriptor: HandleDescriptor, state?: FilesystemRuntimeState) {
    this.state = state ?? requireFilesystemState();
    this.handleDescriptor = descriptor;
  }

  get kind(): FileSystemHandleKind {
    return this.handleDescriptor.kind;
  }

  get name(): string {
    return this.handleDescriptor.name;
  }

  async isSameEntry(other: FileSystemHandle): Promise<boolean> {
    const otherDescriptor = readDescriptor(other);
    if (this.handleDescriptor.kind !== otherDescriptor.kind) {
      return false;
    }
    const thisCanonical = await resolveCanonicalPath(this.handleDescriptor.path);
    const otherCanonical = await resolveCanonicalPath(otherDescriptor.path);
    return thisCanonical === otherCanonical;
  }

  queryPermission(): Promise<PermissionState> {
    return Promise.resolve("granted");
  }

  requestPermission(): Promise<PermissionState> {
    return this.queryPermission();
  }
}

class FileSystemFileHandleImplementation extends FileSystemHandleImplementation {
  createSyncAccessHandle(): Promise<FileSystemSyncAccessHandle> {
    // oxlint-disable-next-line typescript/no-unsafe-class-instance-assignment -- polyfill implementation class backs nominal Web IDL type
    return $ttunlov_run_async(() => {
      // FileSystemSyncAccessHandle methods are synchronous, so it
      // uses the synchronous native RPC channel rather than async FileHandle.
      const response = this.state.callIORPC<{ readonly fileId: number }>("file_open", {
        path: this.handleDescriptor.path,
        read: true,
        write: true,
      });
      return new FileSystemSyncAccessHandleImplementation(response.fileId, this.state);
    });
  }

  createWritable(options?: FileSystemCreateWritableOptions): Promise<FileSystemWritableFileStream> {
    // oxlint-disable-next-line typescript/no-unsafe-class-instance-assignment -- polyfill implementation class backs nominal Web IDL type
    return $ttunlov_run_async(() => {
      const response = this.state.callIORPC<{ readonly writerId: number }>("writable_open", {
        path: this.handleDescriptor.path,
        keepExistingData: options?.keepExistingData ?? false,
      });
      return new FileSystemWritableFileStreamImplementation(response.writerId, this.state);
    });
  }

  getFile(): Promise<File> {
    return runMappedAsync(async () => {
      const metadata = await stat(this.handleDescriptor.path);
      if (metadata.kind === "directory") {
        throw new DOMException(
          `Entry "${this.handleDescriptor.name}" is a directory`,
          "TypeMismatchError",
        );
      }
      const nativeBlobId = this.state.createNativeBlobId(
        this.handleDescriptor.path,
        "",
        metadata.sizeBytes,
      );
      const factory: unknown = Reflect.get(globalThis, CREATE_NATIVE_LAZY_FILE_SYMBOL);
      if (nativeBlobId === null || typeof factory !== "function") {
        throw new DOMException("Blob runtime is not initialized", "InvalidStateError");
      }
      // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- CREATE_NATIVE_LAZY_FILE_SYMBOL always registers NativeLazyFileFactory
      return (factory as NativeLazyFileFactory)({
        nativeBlobId,
        byteSize: metadata.sizeBytes,
        mimeType: "",
        name: this.handleDescriptor.name,
        lastModified: metadata.modifiedMilliseconds ?? 0,
      });
    });
  }

  override get kind(): "file" {
    return "file";
  }
}

function wrapHandle(
  // oxlint-disable-next-line typescript/prefer-readonly-parameter-types -- FilesystemRuntimeState holds mutable observer registry map
  state: FilesystemRuntimeState,
  descriptor: HandleDescriptor,
): FileSystemFileHandle | FileSystemDirectoryHandle {
  if (descriptor.kind === "directory") {
    // oxlint-disable-next-line typescript/no-unsafe-class-instance-assignment -- FileSystemDirectoryHandleImplementation backs ambient FileSystemDirectoryHandle
    return new FileSystemDirectoryHandleImplementation(descriptor, state);
  }
  // oxlint-disable-next-line typescript/no-unsafe-class-instance-assignment -- FileSystemFileHandleImplementation backs ambient FileSystemFileHandle
  return new FileSystemFileHandleImplementation(descriptor, state);
}

class FileSystemDirectoryHandleImplementation extends FileSystemHandleImplementation {
  #getOrCreateChild(
    name: string,
    kind: "file" | "directory",
    shouldCreate: boolean,
  ): Promise<FileSystemFileHandle | FileSystemDirectoryHandle> {
    return runMappedAsync(async () => {
      validateEntryName(name);
      const childPath = join(this.handleDescriptor.path, name);
      const existing = await tryReadStat(childPath);
      if (existing !== null) {
        const isMismatch =
          kind === "directory" ? existing.kind !== "directory" : existing.kind === "directory";
        if (isMismatch) {
          throw new DOMException(
            kind === "directory"
              ? `Entry "${name}" is not a directory`
              : `Entry "${name}" is a directory`,
            "TypeMismatchError",
          );
        }
        return wrapHandle(this.state, {
          kind,
          name,
          source: "disk",
          path: childPath,
        });
      }
      if (!shouldCreate) {
        throw new DOMException(
          kind === "directory" ? `Directory "${name}" not found` : `File "${name}" not found`,
          "NotFoundError",
        );
      }
      if (kind === "directory") {
        await createDirectory(childPath, { recursive: false });
      } else {
        await writeBytes(childPath, new Uint8Array(0), { create: true, truncate: false });
      }
      return wrapHandle(this.state, {
        kind,
        name,
        source: "disk",
        path: childPath,
      });
    });
  }

  async *entries(): AsyncIterableIterator<
    [string, FileSystemFileHandle | FileSystemDirectoryHandle]
  > {
    try {
      for await (const entry of readDirectory(this.handleDescriptor.path)) {
        const descriptor: HandleDescriptor = {
          kind: entry.kind === "directory" ? "directory" : "file",
          name: entry.name,
          source: "disk",
          path: entry.path,
        };
        yield [descriptor.name, wrapHandle(this.state, descriptor)];
      }
    } catch (error: unknown) {
      throw mapFileSystemErrorToDOMException(error);
    }
  }

  getDirectoryHandle(
    name: string,
    options?: FileSystemGetDirectoryOptions,
  ): Promise<FileSystemDirectoryHandle> {
    // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- #getOrCreateChild with kind "directory" always returns directory handle
    return this.#getOrCreateChild(
      name,
      "directory",
      options?.create ?? false,
    ) as Promise<FileSystemDirectoryHandle>;
  }

  getFileHandle(name: string, options?: FileSystemGetFileOptions): Promise<FileSystemFileHandle> {
    // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- #getOrCreateChild with kind "file" always returns file handle
    return this.#getOrCreateChild(
      name,
      "file",
      options?.create ?? false,
    ) as Promise<FileSystemFileHandle>;
  }

  async *keys(): AsyncIterableIterator<string> {
    for await (const [name] of this.entries()) {
      yield name;
    }
  }

  override get kind(): "directory" {
    return "directory";
  }

  removeEntry(name: string, options?: FileSystemRemoveOptions): Promise<void> {
    return runMappedAsync(async () => {
      validateEntryName(name);
      const childPath = join(this.handleDescriptor.path, name);
      await remove(childPath, { recursive: options?.recursive ?? false });
    });
  }

  async resolve(possibleDescendant: FileSystemHandle): Promise<string[] | null> {
    const descendantDescriptor = readDescriptor(possibleDescendant);
    const rootCanonical = await resolveCanonicalPath(this.handleDescriptor.path);
    const descendantCanonical = await resolveCanonicalPath(descendantDescriptor.path);
    const segments = relativeSegments(rootCanonical, descendantCanonical);
    return segments === null ? null : [...segments];
  }

  async *values(): AsyncIterableIterator<FileSystemFileHandle | FileSystemDirectoryHandle> {
    for await (const [, handle] of this.entries()) {
      yield handle;
    }
  }

  [Symbol.asyncIterator](): AsyncIterableIterator<
    [string, FileSystemFileHandle | FileSystemDirectoryHandle]
  > {
    return this.entries();
  }
}

// oxlint-disable-next-line typescript/prefer-readonly-parameter-types -- FilesystemRuntimeState holds mutable observer registry map
function createStorageManager(state: FilesystemRuntimeState): StorageManager {
  return {
    getDirectory: (): Promise<FileSystemDirectoryHandle> =>
      $ttunlov_run_async(() => {
        const descriptor = state.callIORPC<HandleDescriptor>("get_base_directory", {
          type: "data",
        });
        // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- get_base_directory always returns a directory descriptor
        return wrapHandle(state, descriptor) as FileSystemDirectoryHandle;
      }),
    estimate: (): Promise<StorageEstimate> =>
      state.callIORPCAsync<StorageEstimate>("storage_estimate", {}),
    persist: (): Promise<boolean> =>
      $ttunlov_run_async(
        () => state.callIORPC<{ readonly persisted: boolean }>("storage_persist", {}).persisted,
      ),
    persisted: (): Promise<boolean> =>
      $ttunlov_run_async(
        () => state.callIORPC<{ readonly persisted: boolean }>("storage_persisted", {}).persisted,
      ),
  };
}

/**
 * Installs Web File System Access globals and `navigator.storage` onto `globalThis`.
 *
 * @param __native Native host bridge implementing `io_filesystem_call`
 */
export function installFilesystem(
  // oxlint-disable-next-line typescript/prefer-readonly-parameter-types -- installs observer wake callback onto native bridge
  __native: WebFilesystemNativeBridge,
): (descriptor: HandleDescriptor) => FileSystemDirectoryHandle {
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- installs FileSystem globals onto globalThis
  const globalTarget = globalThis as unknown as FilesystemGlobalTarget;
  const existingHandlers: unknown = Reflect.get(globalThis, "__ttunlov_fs_observer_handlers");
  let activeObserversById: Map<number, () => void>;
  if (existingHandlers instanceof Map) {
    // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- global observer registry always maps observerId to wake callback
    activeObserversById = existingHandlers as Map<number, () => void>;
  } else {
    activeObserversById = new Map<number, () => void>();
    Reflect.set(globalThis, "__ttunlov_fs_observer_handlers", activeObserversById);
  }
  Reflect.set(
    __native,
    "__ttunlov_filesystem_observer_wake",
    function wakeObserver(observerId: number): void {
      const handler = activeObserversById.get(observerId);
      if (typeof handler === "function") {
        handler();
      }
    },
  );

  const ioFilesystemChannel = $ttunlov_bind_host_channel(
    // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- bridges typed WebFilesystemNativeBridge to generic host channel binding
    __native as unknown as Readonly<Record<string, unknown>>,
    "io_filesystem",
    { defaultErrorName: "UnknownError" },
  );

  const blobChannel =
    __native.web_blob_call === undefined
      ? null
      : $ttunlov_bind_host_channel(
          // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- bridges typed WebFilesystemNativeBridge to generic host channel binding
          __native as unknown as Readonly<Record<string, unknown>>,
          "web_blob",
          { defaultErrorName: "TypeError" },
        );

  const state: FilesystemRuntimeState = {
    activeObserversById,
    callIORPC<Response>(operation: string, payload: Readonly<Record<string, unknown>>): Response {
      return ioFilesystemChannel.call<Response>(operation, payload);
    },
    callIORPCAsync<Response>(
      operation: string,
      payload: Readonly<Record<string, unknown>>,
    ): Promise<Response> {
      return ioFilesystemChannel.callAsync<Response>(operation, payload);
    },
    createNativeBlobId(path: string, contentType: string, byteSize: number): number | null {
      if (blobChannel === null) {
        return null;
      }
      const created = blobChannel.call<{ readonly id: number }>("create_file", {
        path,
        type: contentType,
        len: byteSize,
      });
      return created.id;
    },
    readBinaryInto(
      operation: string,
      payload: Readonly<Record<string, unknown>>,
      // oxlint-disable-next-line typescript/prefer-readonly-parameter-types -- fills targetView buffer in place
      targetView: Uint8Array,
    ): number {
      return $ttunlov_read_binary_into(ioFilesystemChannel, operation, payload, targetView);
    },
    readBinaryRange(operation: string, payload: Readonly<Record<string, unknown>>): Uint8Array {
      return ioFilesystemChannel.callBinary(operation, payload);
    },
    wrapHandle(descriptor: HandleDescriptor): FileSystemFileHandle | FileSystemDirectoryHandle {
      return wrapHandle(state, descriptor);
    },
    writeBinaryCount(
      operation: string,
      payload: Readonly<Record<string, unknown>>,
      // oxlint-disable-next-line typescript/prefer-readonly-parameter-types -- reads sourceView bytes for native write
      sourceView: Uint8Array,
    ): number {
      return $ttunlov_write_binary_count(ioFilesystemChannel, operation, payload, sourceView);
    },
  };
  setActiveFilesystemState(state);

  globalTarget.FileSystemHandle = FileSystemHandleImplementation;
  globalTarget.FileSystemFileHandle = FileSystemFileHandleImplementation;
  globalTarget.FileSystemDirectoryHandle = FileSystemDirectoryHandleImplementation;
  globalTarget.FileSystemWritableFileStream = FileSystemWritableFileStreamImplementation;
  globalTarget.FileSystemSyncAccessHandle = FileSystemSyncAccessHandleImplementation;
  globalTarget.FileSystemObserver = FileSystemObserverImplementation;

  globalTarget.navigator ??= {};
  globalTarget.navigator["storage"] = createStorageManager(state);

  return function wrapDirectoryDescriptor(descriptor: HandleDescriptor): FileSystemDirectoryHandle {
    // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- wrapDirectoryDescriptor is only called with directory descriptors
    return wrapHandle(state, descriptor) as FileSystemDirectoryHandle;
  };
}
