/**
 * File System Access handles, synchronous access handles, native OS file pickers, `FileSystemObserver`, and `navigator.storage`.
 *
 * @module globalThis/filesystem
 * @category Globals
 */

/** Handle kind union (`"file"` or `"directory"`). */
type FileSystemHandleKind = "file" | "directory";
/** Permission mode union (`"read"` or `"readwrite"`). */
type FileSystemPermissionMode = "read" | "readwrite";
/** Permission state union (`"granted"`, `"denied"`, or `"prompt"`). */
type PermissionState = "granted" | "denied" | "prompt";
/** Accepted chunk types for `FileSystemWritableFileStream.prototype.write()`. */
type FileSystemWriteChunkType = BufferSource | Blob | string | WriteParams;

/** Descriptor for `queryPermission()` and `requestPermission()`. */
interface FileSystemHandlePermissionDescriptor {
  /** Permission mode to query or request (`"read"` or `"readwrite"`). */
  readonly mode?: FileSystemPermissionMode;
}

/** Options for `FileSystemFileHandle.prototype.createWritable()`. */
interface FileSystemCreateWritableOptions {
  /** When `true`, preserves existing file contents before writing. */
  readonly keepExistingData?: boolean;
}

/** Options for `FileSystemDirectoryHandle.prototype.getDirectoryHandle()`. */
interface FileSystemGetDirectoryOptions {
  /** When `true`, creates the directory if it does not already exist. */
  readonly create?: boolean;
}

/** Options for `FileSystemDirectoryHandle.prototype.getFileHandle()`. */
interface FileSystemGetFileOptions {
  /** When `true`, creates the file if it does not already exist. */
  readonly create?: boolean;
}

/** Byte offset options for `FileSystemSyncAccessHandle.prototype.read()` and `write()`. */
interface FileSystemReadWriteOptions {
  /** Byte offset from the start of the file (defaults to the current cursor). */
  readonly at?: number;
}

/** Options for `FileSystemDirectoryHandle.prototype.removeEntry()`. */
interface FileSystemRemoveOptions {
  /** When `true`, recursively removes non-empty directories. */
  readonly recursive?: boolean;
}

/** Structured write/seek/truncate command object for `FileSystemWritableFileStream.prototype.write()`. */
interface WriteParams {
  /** Payload to write when `type === "write"`. */
  readonly data?: BufferSource | Blob | string | null;
  /** Target byte offset for `"seek"` or `"write"`. */
  readonly position?: number;
  /** Target file size in bytes when `type === "truncate"`. */
  readonly size?: number;
  /** Operation kind (`"write"`, `"seek"`, or `"truncate"`). */
  readonly type: "write" | "seek" | "truncate";
}

/**
 * Base class for `FileSystemFileHandle` and `FileSystemDirectoryHandle`.
 *
 * @example
 * ```ts
 * const root = await navigator.storage.getDirectory();
 * const a = await root.getFileHandle("item.txt", { create: true });
 * const b = await root.getFileHandle("item.txt");
 *
 * console.log(`Same entry: ${await a.isSameEntry(b)}`);
 * console.log(`Permission: ${await a.queryPermission({ mode: "readwrite" })}`);
 * ```
 */
declare class FileSystemHandle {
  /** `"file"` or `"directory"`. */
  readonly kind: FileSystemHandleKind;
  /** Base name of the file or directory. */
  readonly name: string;

  /**
   * Resolves to `true` if `this` and `other` refer to the same filesystem entry.
   *
   * @param other Another `FileSystemHandle` to compare against.
   * @returns Promise resolving to `true` when both handles reference the same entry.
   */
  isSameEntry(other: FileSystemHandle): Promise<boolean>;
  /**
   * Queries `"read"` or `"readwrite"` permission state.
   *
   * @param descriptor Optional permission mode descriptor.
   * @returns Promise resolving to the current `PermissionState`.
   */
  queryPermission(descriptor?: FileSystemHandlePermissionDescriptor): Promise<PermissionState>;
  /**
   * Requests `"read"` or `"readwrite"` permission state.
   *
   * @param descriptor Optional permission mode descriptor.
   * @returns Promise resolving to the resulting `PermissionState`.
   */
  requestPermission(descriptor?: FileSystemHandlePermissionDescriptor): Promise<PermissionState>;
}

/**
 * Extends `FileSystemHandle` to represent a file on disk or in storage.
 *
 * @example
 * ```ts
 * const root = await navigator.storage.getDirectory();
 * const handle = await root.getFileHandle("config.json", { create: true });
 *
 * const writable = await handle.createWritable();
 * await writable.write('{"theme":"dark"}');
 * await writable.close();
 *
 * const file = await handle.getFile();
 * console.log(`Read ${file.name}: ${await file.text()}`);
 * ```
 */
declare class FileSystemFileHandle extends FileSystemHandle {
  /** Always `"file"`. */
  readonly kind: "file";

  /**
   * Opens a synchronous random-access handle (`FileSystemSyncAccessHandle`) on both main and
   * worker threads.
   *
   * @returns Promise resolving to a `FileSystemSyncAccessHandle`.
   */
  createSyncAccessHandle(): Promise<FileSystemSyncAccessHandle>;
  /**
   * Opens a writable stream to update the file atomically on `close()`.
   * Pass `{ keepExistingData: true }` to preserve existing file contents before writing.
   *
   * @param options Optional `FileSystemCreateWritableOptions`.
   * @returns Promise resolving to a `FileSystemWritableFileStream`.
   */
  createWritable(options?: FileSystemCreateWritableOptions): Promise<FileSystemWritableFileStream>;
  /**
   * Resolves to a lazy `File` snapshot representing the file's current contents and metadata.
   *
   * @returns Promise resolving to a `File`.
   */
  getFile(): Promise<File>;
}

/**
 * Extends `FileSystemHandle` to represent a directory and provide child handle lookup,
 * removal, path resolution, and async iteration.
 *
 * @example
 * ```ts
 * const root = await navigator.storage.getDirectory();
 * const logsDir = await root.getDirectoryHandle("logs", { create: true });
 * const fileHandle = await logsDir.getFileHandle("app.log", { create: true });
 *
 * const path = await root.resolve(fileHandle);
 * console.log("Relative path:", path?.join("/")); // "logs/app.log"
 *
 * for await (const [name, handle] of logsDir.entries()) {
 *   console.log(`${name}: ${handle.kind}`);
 * }
 * ```
 */
declare class FileSystemDirectoryHandle extends FileSystemHandle {
  /** Always `"directory"`. */
  readonly kind: "directory";

  /**
   * Asynchronously iterates over `[name, handle]` pairs for entries in this directory.
   *
   * @returns Async iterator of `[name, handle]` tuples.
   */
  entries(): AsyncIterableIterator<[string, FileSystemFileHandle | FileSystemDirectoryHandle]>;
  /**
   * Returns a child directory handle, creating it when `options.create` is `true`.
   *
   * @param name Child directory name.
   * @param options Optional `{ create }` options.
   * @returns Promise resolving to the child `FileSystemDirectoryHandle`.
   * @throws `DOMException` When absent and `create` is `false` (`"NotFoundError"`), or `name` refers to a file (`"TypeMismatchError"`).
   */
  getDirectoryHandle(
    name: string,
    options?: FileSystemGetDirectoryOptions,
  ): Promise<FileSystemDirectoryHandle>;
  /**
   * Returns a child file handle, creating it when `options.create` is `true`.
   *
   * @param name Child file name.
   * @param options Optional `{ create }` options.
   * @returns Promise resolving to the child `FileSystemFileHandle`.
   */
  getFileHandle(name: string, options?: FileSystemGetFileOptions): Promise<FileSystemFileHandle>;
  /**
   * Asynchronously iterates over child entry names in this directory.
   *
   * @returns Async iterator of entry names.
   */
  keys(): AsyncIterableIterator<string>;
  /**
   * Deletes a child file or directory (set `options.recursive: true` for non-empty directories).
   *
   * @param name Child entry name to remove.
   * @param options Optional `{ recursive }` options.
   * @returns Promise resolving once the entry is removed.
   */
  removeEntry(name: string, options?: FileSystemRemoveOptions): Promise<void>;
  /**
   * Returns the relative path components from this directory to `possibleDescendant`,
   * or `null` if it is not a descendant.
   *
   * @param possibleDescendant Candidate descendant handle.
   * @returns Promise resolving to path components or `null`.
   */
  resolve(possibleDescendant: FileSystemHandle): Promise<string[] | null>;
  /**
   * Asynchronously iterates over child handles in this directory.
   *
   * @returns Async iterator of child handles.
   */
  values(): AsyncIterableIterator<FileSystemFileHandle | FileSystemDirectoryHandle>;
  /**
   * Asynchronously iterates over `[name, handle]` pairs for entries in this directory.
   *
   * @returns Async iterator of `[name, handle]` tuples.
   */
  [Symbol.asyncIterator](): AsyncIterableIterator<
    [string, FileSystemFileHandle | FileSystemDirectoryHandle]
  >;
}

/**
 * Provides synchronous, in-place binary file I/O (`read`, `write`, `truncate`, `getSize`,
 * `flush`, `close`) on both main and worker threads.
 *
 * @example
 * ```ts
 * const root = await navigator.storage.getDirectory();
 * const file = await root.getFileHandle("records.bin", { create: true });
 * const access = await file.createSyncAccessHandle();
 *
 * try {
 *   const payload = new Uint8Array([1, 2, 3, 4]);
 *   access.truncate(0);
 *   access.write(payload, { at: 0 });
 *   access.flush();
 *
 *   const readBack = new Uint8Array(access.getSize());
 *   const bytesRead = access.read(readBack, { at: 0 });
 *   console.log(`Read ${bytesRead} bytes:`, readBack);
 * } finally {
 *   access.close();
 * }
 * ```
 */
declare class FileSystemSyncAccessHandle {
  /**
   * Closes the access handle and releases the underlying lock.
   *
   * @throws `DOMException` When the handle is already closed (`"InvalidStateError"`).
   */
  close(): void;
  /**
   * Flushes pending writes to durable storage.
   *
   * @throws `DOMException` When the handle is closed (`"InvalidStateError"`).
   */
  flush(): void;
  /**
   * Returns the current file size in bytes.
   *
   * @returns File size in bytes.
   * @throws `DOMException` When the handle is closed (`"InvalidStateError"`).
   */
  getSize(): number;
  /**
   * Reads bytes into `buffer` starting at `options.at` (defaults to current cursor) and returns
   * the number of bytes read.
   *
   * @param buffer Destination buffer.
   * @param options Optional `{ at }` byte offset.
   * @returns Number of bytes read.
   * @throws `DOMException` When the handle is closed (`"InvalidStateError"`).
   */
  read(buffer: ArrayBufferView | ArrayBuffer, options?: FileSystemReadWriteOptions): number;
  /**
   * Resizes the file to `newSize` bytes.
   *
   * @param newSize Target file size in bytes.
   * @throws `DOMException` When the handle is closed (`"InvalidStateError"`).
   */
  truncate(newSize: number): void;
  /**
   * Writes bytes from `buffer` starting at `options.at` and returns the number of bytes written.
   *
   * @param buffer Source buffer.
   * @param options Optional `{ at }` byte offset.
   * @returns Number of bytes written.
   * @throws `DOMException` When the handle is closed (`"InvalidStateError"`).
   */
  write(buffer: ArrayBufferView | ArrayBuffer, options?: FileSystemReadWriteOptions): number;
}

/**
 * A `WritableStream` subclass for writing text, binary data, or structured write/seek/truncate
 * commands to a `FileSystemFileHandle`.
 *
 * @example
 * ```ts
 * const root = await navigator.storage.getDirectory();
 * const file = await root.getFileHandle("draft.txt", { create: true });
 * const stream = await file.createWritable();
 *
 * await stream.write("Hello World");
 * await stream.seek(6);
 * await stream.write("Files");
 * await stream.close();
 *
 * console.log(await (await file.getFile()).text()); // "Hello Files"
 * ```
 */
declare class FileSystemWritableFileStream extends WritableStream<FileSystemWriteChunkType> {
  /**
   * Moves the write cursor to byte offset `position`.
   *
   * @param position Byte offset from the start of the file.
   * @returns Promise resolving once the cursor has moved.
   */
  seek(position: number): Promise<void>;
  /**
   * Resizes the underlying file to `size` bytes.
   *
   * @param size Target file size in bytes.
   * @returns Promise resolving once resized.
   */
  truncate(size: number): Promise<void>;
  /**
   * Writes a `string`, `Blob`, `BufferSource`, or `WriteParams` object.
   *
   * @param data Chunk or structured command to write.
   * @returns Promise resolving once written.
   */
  write(data: FileSystemWriteChunkType): Promise<void>;
}

/**
 * Kind of filesystem change reported in `FileSystemChangeRecord.type`:
 * - `"appeared"`: A file or directory was created or moved into the watched scope.
 * - `"disappeared"`: A file or directory was deleted or moved out of the watched scope.
 * - `"errored"`: Watching encountered an error or the watched root became invalid.
 * - `"modified"`: A file's contents or metadata changed.
 * - `"moved"`: A file or directory was renamed or moved within the watched scope.
 * - `"unknown"`: One or more changes occurred whose exact type could not be determined.
 */
type FileSystemChangeType =
  | "appeared"
  | "disappeared"
  | "errored"
  | "modified"
  | "moved"
  | "unknown";

/** Single filesystem mutation event delivered to a `FileSystemObserverCallback`. */
interface FileSystemChangeRecord {
  /**
   * Handle to the affected file or directory, or `null` when the entry was removed
   * (`"disappeared"`) or unavailable.
   */
  readonly changedHandle: FileSystemHandle | null;
  /**
   * Path segments from `root` to the changed entry (empty array when `root` itself is a
   * file handle).
   */
  readonly relativePathComponents: readonly string[];
  /** Previous path segments relative to `root` when `type === "moved"`, otherwise `null`. */
  readonly relativePathMovedFrom: readonly string[] | null;
  /** The handle passed to `FileSystemObserver.prototype.observe()`. */
  readonly root: FileSystemHandle;
  /** Kind of filesystem change. */
  readonly type: FileSystemChangeType;
}

/** Configuration dictionary accepted by `FileSystemObserver.prototype.observe()`. */
interface FileSystemObserverObserveOptions {
  /**
   * When `true` and the observed handle is a `FileSystemDirectoryHandle`, changes in nested
   * subdirectories are also reported. Defaults to `false`.
   */
  readonly recursive?: boolean;
}

/**
 * Callback invoked with a batch of `FileSystemChangeRecord` objects and the
 * `FileSystemObserver` that produced them.
 */
type FileSystemObserverCallback = (
  records: readonly FileSystemChangeRecord[],
  observer: FileSystemObserver,
) => void;

/**
 * Watches a file or directory handle for filesystem changes and invokes the registered
 * callback with batched `FileSystemChangeRecord` entries.
 *
 * Active observers keep the event loop alive until `disconnect()`. Watching a read-only
 * embedded directory is a no-op.
 *
 * @example
 * ```ts
 * const dataDir = await navigator.storage.getDirectory();
 * const watchDir = await dataDir.getDirectoryHandle("watched", { create: true });
 *
 * const observer = new FileSystemObserver(
 *   (records: readonly FileSystemChangeRecord[], obs: FileSystemObserver) => {
 *     for (const record of records) {
 *       const path = record.relativePathComponents.join("/");
 *       console.log(`Change (${record.type}): ${path}`);
 *
 *       if (record.type === "moved" && record.relativePathMovedFrom !== null) {
 *         console.log(`  Moved from: ${record.relativePathMovedFrom.join("/")}`);
 *       }
 *     }
 *     obs.disconnect();
 *   },
 * );
 *
 * await observer.observe(watchDir, { recursive: true });
 *
 * const fileHandle = await watchDir.getFileHandle("note.txt", { create: true });
 * const writable = await fileHandle.createWritable();
 * await writable.write("hello observer");
 * await writable.close();
 * ```
 */
declare class FileSystemObserver {
  /**
   * Creates a new `FileSystemObserver`.
   *
   * @param callback Function invoked whenever one or more filesystem changes are observed.
   * @throws `TypeError` When `callback` is not a function.
   */
  constructor(callback: FileSystemObserverCallback);

  /** Stops observing all handles and releases the native watcher, allowing the event loop to exit. */
  disconnect(): void;
  /**
   * Begins watching `handle` for filesystem changes.
   *
   * @param handle The file or directory handle to watch.
   * @param options Observation options. Set `{ recursive: true }` on a directory handle to watch nested subdirectories as well.
   * @returns Promise resolving once the native watcher is active.
   * @throws `DOMException` When permission to observe `handle` is denied (`"NotAllowedError"`).
   * @throws `DOMException` When the target path no longer exists (`"NotFoundError"`).
   * @throws `TypeError` When `handle` is not a valid `FileSystemHandle`.
   */
  observe(
    handle: FileSystemFileHandle | FileSystemDirectoryHandle,
    options?: FileSystemObserverObserveOptions,
  ): Promise<void>;
  /**
   * Stops observing the specified `handle`.
   *
   * @param handle The handle to stop watching.
   */
  unobserve(handle: FileSystemHandle): void;
}

/** Storage quota and usage estimate returned by `StorageManager.prototype.estimate()`. */
interface StorageEstimate {
  /** Estimated total available storage quota in bytes. */
  readonly quota?: number;
  /** Estimated storage currently used in bytes. */
  readonly usage?: number;
}

/** Origin-private storage manager exposed on `navigator.storage`. */
interface StorageManager {
  /** Estimates current storage usage and available quota. */
  estimate(): Promise<StorageEstimate>;
  /** Resolves to the root `FileSystemDirectoryHandle` of the origin-private file system. */
  getDirectory(): Promise<FileSystemDirectoryHandle>;
  /** Requests persistent storage permission and resolves to whether it was granted. */
  persist(): Promise<boolean>;
  /** Resolves to `true` if storage is currently persisted. */
  persisted(): Promise<boolean>;
}

/** Ambient `Navigator` surface exposing `storage`. */
interface Navigator {
  /** Origin-private `StorageManager` for accessing the application's storage directory. */
  readonly storage: StorageManager;
}

/** Global `Navigator` singleton. */
declare const navigator: Navigator;

/** Well-known starting directory names for file and directory pickers. */
type WellKnownDirectory = "desktop" | "documents" | "downloads" | "music" | "pictures" | "videos";

/** File type filter entry for open/save file pickers. */
interface FilePickerAcceptType {
  /** Map of MIME types to accepted file extension strings (e.g., `{ "text/plain": [".txt"] }`). */
  readonly accept: Record<string, string | string[]>;
  /** Optional human-readable description for the file filter. */
  readonly description?: string;
}

/** Options for `showOpenFilePicker()`. */
interface OpenFilePickerOptions {
  /** When `true`, omits the default "All files" filter option. */
  readonly excludeAcceptAllOption?: boolean;
  /** Identifier used to remember the last directory chosen for this picker. */
  readonly id?: string;
  /** When `true`, allows selecting multiple files. */
  readonly multiple?: boolean;
  /** Well-known directory or handle where the picker dialog opens. */
  readonly startIn?: WellKnownDirectory | FileSystemHandle;
  /** Accepted file type filters. */
  readonly types?: FilePickerAcceptType[];
}

/** Options for `showSaveFilePicker()`. */
interface SaveFilePickerOptions {
  /** When `true`, omits the default "All files" filter option. */
  readonly excludeAcceptAllOption?: boolean;
  /** Identifier used to remember the last directory chosen for this picker. */
  readonly id?: string;
  /** Well-known directory or handle where the picker dialog opens. */
  readonly startIn?: WellKnownDirectory | FileSystemHandle;
  /** Suggested default filename. */
  readonly suggestedName?: string;
  /** Accepted file type filters. */
  readonly types?: FilePickerAcceptType[];
}

/** Options for `showDirectoryPicker()`. */
interface DirectoryPickerOptions {
  /** Identifier used to remember the last directory chosen for this picker. */
  readonly id?: string;
  /** Requested access mode (`"read"` or `"readwrite"`). */
  readonly mode?: FileSystemPermissionMode;
  /** Well-known directory or handle where the picker dialog opens. */
  readonly startIn?: WellKnownDirectory | FileSystemHandle;
}

/**
 * Presents a native OS directory picker dialog and resolves with the selected
 * `FileSystemDirectoryHandle`.
 *
 * @param options Optional `DirectoryPickerOptions`.
 * @returns Promise resolving to the selected `FileSystemDirectoryHandle`.
 * @throws `DOMException` When the user cancels the dialog (`"AbortError"`).
 *
 * @example
 * ```ts
 * try {
 *   const dir = await showDirectoryPicker({ mode: "read" });
 *   console.log(`Selected directory: ${dir.name}`);
 * } catch (error: unknown) {
 *   if (error instanceof DOMException && error.name === "AbortError") {
 *     console.log("Directory selection cancelled");
 *   } else {
 *     throw error;
 *   }
 * }
 * ```
 */
declare function showDirectoryPicker(
  options?: DirectoryPickerOptions,
): Promise<FileSystemDirectoryHandle>;

/**
 * Presents a native OS file-open dialog and resolves with an array of selected
 * `FileSystemFileHandle` instances.
 *
 * @param options Optional `OpenFilePickerOptions`.
 * @returns Promise resolving to an array of selected `FileSystemFileHandle` instances.
 * @throws `DOMException` When the user cancels the dialog (`"AbortError"`).
 *
 * @example
 * ```ts
 * try {
 *   const handles = await showOpenFilePicker({
 *     multiple: false,
 *     types: [
 *       {
 *         description: "Markdown files",
 *         accept: { "text/markdown": [".md"] },
 *       },
 *     ],
 *   });
 *   const first = handles[0];
 *   if (first !== undefined) {
 *     const file = await first.getFile();
 *     console.log(`Opened ${file.name} (${file.size} bytes)`);
 *   }
 * } catch (error: unknown) {
 *   if (error instanceof DOMException && error.name === "AbortError") {
 *     console.log("File open cancelled");
 *   } else {
 *     throw error;
 *   }
 * }
 * ```
 */
declare function showOpenFilePicker(
  options?: OpenFilePickerOptions,
): Promise<FileSystemFileHandle[]>;

/**
 * Presents a native OS save-file dialog and resolves with the target `FileSystemFileHandle`.
 *
 * @param options Optional `SaveFilePickerOptions`.
 * @returns Promise resolving to the target `FileSystemFileHandle`.
 * @throws `DOMException` When the user cancels the dialog (`"AbortError"`).
 *
 * @example
 * ```ts
 * try {
 *   const handle = await showSaveFilePicker({
 *     suggestedName: "report.txt",
 *     types: [{ description: "Text", accept: { "text/plain": [".txt"] } }],
 *   });
 *   const writable = await handle.createWritable();
 *   await writable.write("Saved from File System Access API\n");
 *   await writable.close();
 * } catch (error: unknown) {
 *   if (error instanceof DOMException && error.name === "AbortError") {
 *     console.log("Save cancelled");
 *   } else {
 *     throw error;
 *   }
 * }
 * ```
 */
declare function showSaveFilePicker(options?: SaveFilePickerOptions): Promise<FileSystemFileHandle>;
