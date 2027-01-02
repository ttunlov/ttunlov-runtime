/**
 * Immutable binary containers (`Blob`, `File`), async readers (`FileReader`), and multipart form data (`FormData`).
 *
 * @module globalThis/blob
 * @category Globals
 */

/**
 * Binary buffer or view accepted by Web APIs such as `Blob`, `TextDecoder`,
 * and `SubtleCrypto`.
 */
type BufferSource = ArrayBufferView<ArrayBuffer> | ArrayBuffer;

/**
 * Line-ending normalization mode for `Blob` text parts:
 * - `"transparent"`: Preserves line endings as-is (default).
 * - `"native"`: Normalizes `\n` to the host platform's native line ending.
 */
type EndingType = "transparent" | "native";

/**
 * Accepted input chunk types for `new Blob()` and `new File()`.
 */
type BlobPart = BufferSource | Blob | string;

/**
 * Options for `new Blob()`.
 */
interface BlobPropertyBag {
  /** Controls how `\n` is normalized (`"transparent"` by default). */
  endings?: EndingType;
  /** Lowercased ASCII MIME type of the `Blob`. */
  type?: string;
}

/**
 * Options for `new File()`, extending `BlobPropertyBag`.
 */
interface FilePropertyBag extends BlobPropertyBag {
  /** Modification timestamp in milliseconds since the Unix epoch (defaults to `Date.now()`). */
  lastModified?: number;
}

/**
 * Immutable, file-like container of raw binary or text data with MIME type and
 * byte slicing.
 *
 * @example
 * ```ts
 * const blob = new Blob(["Hello, ", "Blob!"], { type: "text/plain" });
 * console.log(`Size: ${blob.size}, Type: ${blob.type}`);
 *
 * const slice = blob.slice(7, 12, "text/plain");
 * console.log(await slice.text()); // "Blob!"
 * ```
 */
declare class Blob {
  /** Size of the `Blob` in bytes. */
  readonly size: number;
  /** Lowercased ASCII MIME type string, or `""` if unspecified or invalid. */
  readonly type: string;

  /**
   * Creates a `Blob` by concatenating `blobParts` with optional `type` and
   * `endings` normalization.
   *
   * @param blobParts Optional sequence of `BufferSource`, `Blob`, or `string` parts.
   * @param options Optional `BlobPropertyBag` specifying `type` and `endings`.
   */
  constructor(blobParts?: BlobPart[], options?: BlobPropertyBag);

  /**
   * Reads the `Blob`'s bytes into a new `ArrayBuffer`.
   *
   * @returns Promise resolving with a new `ArrayBuffer` containing the `Blob`'s bytes.
   */
  arrayBuffer(): Promise<ArrayBuffer>;

  /**
   * Reads the `Blob`'s bytes into a new `Uint8Array`.
   *
   * @returns Promise resolving with a `Uint8Array` containing the `Blob`'s bytes.
   */
  bytes(): Promise<Uint8Array<ArrayBuffer>>;

  /**
   * Returns a new `Blob` containing the byte range `[start, end)` with an
   * optional `contentType`.
   *
   * @param start Optional start byte offset (negative values index from the end).
   * @param end Optional exclusive end byte offset (negative values index from the end).
   * @param contentType Optional MIME type assigned to the sliced `Blob`.
   * @returns A new `Blob` covering the requested byte range.
   */
  slice(start?: number, end?: number, contentType?: string): Blob;

  /**
   * Returns a `ReadableStream` yielding the `Blob`'s byte contents.
   *
   * @returns A `ReadableStream<Uint8Array<ArrayBuffer>>` of the `Blob`'s bytes.
   */
  stream(): ReadableStream<Uint8Array<ArrayBuffer>>;

  /**
   * Decodes the `Blob`'s contents as UTF-8 text.
   *
   * @returns Promise resolving with the decoded UTF-8 string.
   */
  text(): Promise<string>;
}

/**
 * `Blob` subclass with file metadata (`name`, `lastModified`,
 * `webkitRelativePath`).
 *
 * @example
 * ```ts
 * const file = new File(['{"ok":true}\n'], "status.json", {
 *   type: "application/json",
 *   lastModified: 1700000000000,
 * });
 *
 * console.log(`${file.name} (${file.size} bytes, ${file.type})`);
 * console.log(await file.text());
 * ```
 */
declare class File extends Blob {
  /** Last modification time in milliseconds since the Unix epoch. */
  readonly lastModified: number;
  /** Name of the file. */
  readonly name: string;
  /** Relative path of the file within a selected directory, or `""`. */
  readonly webkitRelativePath: string;

  /**
   * Creates a `File` with the given parts, filename, and optional `type`,
   * `endings`, and `lastModified` timestamp (defaults to `Date.now()`).
   *
   * @param fileBits Sequence of `BufferSource`, `Blob`, or `string` parts.
   * @param fileName Name of the file.
   * @param options Optional `FilePropertyBag` specifying `type`, `endings`, and `lastModified`.
   */
  constructor(fileBits: BlobPart[], fileName: string, options?: FilePropertyBag);
}

/**
 * Map of lifecycle event names to `ProgressEvent<FileReader>` types emitted by
 * `FileReader`.
 */
interface FileReaderEventMap {
  /** Fired when a read operation is aborted via `abort()`. */
  abort: ProgressEvent<FileReader>;
  /** Fired when a read operation fails with an error. */
  error: ProgressEvent<FileReader>;
  /** Fired when a read operation completes successfully. */
  load: ProgressEvent<FileReader>;
  /** Fired when a read operation ends (success, error, or abort). */
  loadend: ProgressEvent<FileReader>;
  /** Fired when a read operation starts. */
  loadstart: ProgressEvent<FileReader>;
  /** Fired periodically as bytes are read. */
  progress: ProgressEvent<FileReader>;
}

/**
 * Asynchronously reads a `Blob` or `File` and emits `EventTarget` progress and
 * completion events.
 *
 * @example
 * ```ts
 * const file = new File(["Line 1\nLine 2"], "notes.txt", { type: "text/plain" });
 * const reader = new FileReader();
 *
 * const { promise: loaded, resolve, reject } = Promise.withResolvers<string>();
 * reader.addEventListener("load", () => {
 *   if (typeof reader.result === "string") {
 *     resolve(reader.result);
 *   } else {
 *     reject(new Error("Expected text result"));
 *   }
 * });
 * reader.addEventListener("error", () => {
 *   reject(reader.error ?? new Error("FileReader failed"));
 * });
 *
 * reader.readAsText(file, "utf-8");
 * console.log(await loaded);
 * ```
 */
declare class FileReader extends EventTarget {
  /** State (`2`) once the read operation has completed, failed, or been aborted. */
  static readonly DONE: 2;
  /** Initial state (`0`) before any read starts. */
  static readonly EMPTY: 0;
  /** State (`1`) while a read operation is currently in progress. */
  static readonly LOADING: 1;

  /** State (`2`) once the read operation has completed, failed, or been aborted. */
  readonly DONE: 2;
  /** Initial state (`0`) before any read starts. */
  readonly EMPTY: 0;
  /** Error that occurred during reading, or `null`. */
  readonly error: DOMException | null;
  /** State (`1`) while a read operation is currently in progress. */
  readonly LOADING: 1;
  /** Event handler invoked on `"abort"`. */
  onabort: ((this: FileReader, event: ProgressEvent<FileReader>) => unknown) | null;
  /** Event handler invoked on `"error"`. */
  onerror: ((this: FileReader, event: ProgressEvent<FileReader>) => unknown) | null;
  /** Event handler invoked on `"load"`. */
  onload: ((this: FileReader, event: ProgressEvent<FileReader>) => unknown) | null;
  /** Event handler invoked on `"loadend"`. */
  onloadend: ((this: FileReader, event: ProgressEvent<FileReader>) => unknown) | null;
  /** Event handler invoked on `"loadstart"`. */
  onloadstart: ((this: FileReader, event: ProgressEvent<FileReader>) => unknown) | null;
  /** Event handler invoked on `"progress"`. */
  onprogress: ((this: FileReader, event: ProgressEvent<FileReader>) => unknown) | null;
  /** Current state (`EMPTY`, `LOADING`, or `DONE`). */
  readonly readyState: 0 | 1 | 2;
  /** Decoded result once `readyState === DONE`, or `null`. */
  readonly result: string | ArrayBuffer | null;

  /** Creates a `FileReader` in the `EMPTY` (`0`) state. */
  constructor();

  /**
   * Aborts the current read operation, sets `readyState` to `DONE`, and fires
   * `"abort"` and `"loadend"`.
   */
  abort(): void;

  /**
   * Reads `blob` into an `ArrayBuffer`.
   *
   * @param blob The `Blob` or `File` to read.
   * @throws `DOMException` When called while `readyState === LOADING` (`"InvalidStateError"`).
   */
  readAsArrayBuffer(blob: Blob): void;

  /**
   * Reads `blob` into a raw binary string (`0x00`–`0xFF` per code unit).
   *
   * @param blob The `Blob` or `File` to read.
   * @throws `DOMException` When called while `readyState === LOADING` (`"InvalidStateError"`).
   */
  readAsBinaryString(blob: Blob): void;

  /**
   * Reads `blob` into a `data:` URL string.
   *
   * @param blob The `Blob` or `File` to read.
   * @throws `DOMException` When called while `readyState === LOADING` (`"InvalidStateError"`).
   */
  readAsDataURL(blob: Blob): void;

  /**
   * Reads `blob` as text using `encoding` (defaults to `"utf-8"`).
   *
   * @param blob The `Blob` or `File` to read.
   * @param encoding Optional text encoding label (defaults to `"utf-8"`).
   * @throws `DOMException` When called while `readyState === LOADING` (`"InvalidStateError"`).
   */
  readAsText(blob: Blob, encoding?: string): void;
}

/**
 * Union of values storable in `FormData` (`File | string`).
 */
type FormDataEntryValue = File | string;

/**
 * Ordered key/value pairs for `multipart/form-data` encoding/decoding with
 * `fetch()` and `Response`. Duplicate keys are allowed and insertion order is
 * preserved.
 *
 * @example
 * ```ts
 * const form = new FormData();
 * form.append("title", "Quarterly Report");
 * form.append("tag", "finance");
 * form.append("tag", "2026");
 *
 * const attachment = new Blob(["id,amount\n1,42.50\n"], { type: "text/csv" });
 * form.set("attachment", attachment, "report.csv");
 *
 * console.log(`Has title: ${form.has("title")}`);
 * console.log(`Tags: ${form.getAll("tag").join(", ")}`);
 *
 * for (const [key, value] of form) {
 *   if (typeof value === "string") {
 *     console.log(`${key} = ${value}`);
 *   } else {
 *     console.log(`${key} = File(${value.name}, ${value.size} bytes)`);
 *   }
 * }
 *
 * // Round-trip through Response multipart/form-data serialization
 * const response = new Response(form);
 * const parsed = await response.formData();
 * const parsedFile = parsed.get("attachment");
 * if (parsedFile instanceof File) {
 *   console.log(`Parsed file contents:\n${await parsedFile.text()}`);
 * }
 * ```
 */
declare class FormData {
  /** Creates an empty `FormData` instance. */
  constructor();

  /**
   * Appends a value to `name` (creating the key if absent). `Blob` values are
   * wrapped as `File` entries (using `"blob"` as the default filename).
   *
   * @param name Field name.
   * @param value Field value. Strings are stored as-is, and `Blob`s are wrapped as `File` objects.
   */
  append(name: string, value: string | Blob): void;
  /**
   * Appends a `Blob` value to `name` with an optional `filename`.
   *
   * @param name Field name.
   * @param blobValue `Blob` value to wrap as a `File` entry.
   * @param filename Optional filename reported for the `Blob` entry.
   * @throws `TypeError` When `filename` is passed with a non-`Blob` value.
   */
  append(name: string, blobValue: Blob, filename?: string): void;

  /**
   * Removes all entries matching `name`.
   *
   * @param name Field name to remove.
   */
  delete(name: string): void;

  /**
   * Returns an iterator yielding `[name, value]` pairs for every entry in
   * insertion order.
   *
   * @returns Iterator of `[name, value]` tuples.
   */
  entries(): IterableIterator<[string, FormDataEntryValue]>;

  /**
   * Invokes `callback` once for each entry in insertion order.
   *
   * @param callback Function called with `(value, key, parent)`.
   * @param thisArg Optional value to use as `this` when executing `callback`.
   */
  forEach(
    callback: (value: FormDataEntryValue, key: string, parent: FormData) => void,
    thisArg?: unknown,
  ): void;

  /**
   * Returns the first value associated with `name`, or `null` if no entry
   * exists.
   *
   * @param name Field name to look up.
   * @returns First matching `FormDataEntryValue`, or `null`.
   */
  get(name: string): FormDataEntryValue | null;

  /**
   * Returns an array of all values associated with `name` in insertion order
   * (empty array if absent).
   *
   * @param name Field name to look up.
   * @returns Array of matching `FormDataEntryValue` entries.
   */
  getAll(name: string): FormDataEntryValue[];

  /**
   * Returns `true` if at least one entry with `name` exists.
   *
   * @param name Field name to check.
   * @returns `true` if `name` is present, otherwise `false`.
   */
  has(name: string): boolean;

  /**
   * Returns an iterator over all field names (including duplicates) in
   * insertion order.
   *
   * @returns Iterator of field names.
   */
  keys(): IterableIterator<string>;

  /**
   * Replaces all existing entries for `name` with a single new value, or
   * appends it if `name` is not present.
   *
   * @param name Field name.
   * @param value Replacement value.
   */
  set(name: string, value: string | Blob): void;
  /**
   * Replaces all existing entries for `name` with a single `Blob` value and
   * optional `filename`, or appends it if `name` is not present.
   *
   * @param name Field name.
   * @param blobValue Replacement `Blob` value.
   * @param filename Optional filename reported for the `Blob` entry.
   * @throws `TypeError` When `filename` is passed with a non-`Blob` value.
   */
  set(name: string, blobValue: Blob, filename?: string): void;

  /**
   * Returns an iterator over all entry values in insertion order.
   *
   * @returns Iterator of `FormDataEntryValue` entries.
   */
  values(): IterableIterator<FormDataEntryValue>;

  /**
   * Returns the same `[name, value]` iterator as `entries()`, enabling
   * `for (const [key, value] of formData)`.
   *
   * @returns Iterator of `[name, value]` tuples.
   */
  [Symbol.iterator](): IterableIterator<[string, FormDataEntryValue]>;
}
