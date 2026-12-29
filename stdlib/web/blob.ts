/* oxlint-disable max-lines, max-classes-per-file */
/**
 * File API (`Blob`, `File`, `FileReader`) and `FormData` backed
 * by the native Rust blob store over JSON RPC.
 *
 * @module
 * @internal
 */

import { concatBytes } from "ttunlov:bytes/buffer";
import { bytesFromSource, bytesToBinaryString } from "ttunlov:bytes/codec";
import { formatDataURL } from "ttunlov:platform/url";
import { clampSliceOffset } from "ttunlov:web/_internal";

const STREAM_CHUNK_BYTE_LENGTH = 16_384;
const MINIMUM_FILE_CONSTRUCTOR_ARGUMENTS = 2;
const FORM_DATA_FILENAME_ARGUMENT_COUNT = 3;
const FILE_READER_EMPTY = 0 as const;
const FILE_READER_LOADING = 1 as const;
const FILE_READER_DONE = 2 as const;

/** Native host bridge contract for Blob storage RPC calls. */
export interface WebBlobNativeBridge {
  web_blob_binary_call(
    op: string,
    payloadJSON: string,
    inputBytes?: ArrayBuffer | ArrayBufferView,
  ): ArrayBuffer;
  web_blob_call(op: string, payloadJSON: string): string;
}

interface BlobCreateResponse {
  id: number;
  size: number;
  type: string;
}

interface BlobFromNativeHandle {
  byteSize: number;
  fromNativeId: number;
  mimeType: string;
}

interface BlobFromMemoryBytes {
  fromMemoryBytes: Uint8Array<ArrayBuffer>;
  mimeType: string;
}

interface LocalFilePropertyBag extends BlobPropertyBag {
  lastModified?: number;
  webkitRelativePath?: string;
}

type LocalBlobPart = ArrayBuffer | ArrayBufferView | { blobId: number } | string;
type FileReaderMode = "arrayBuffer" | "binaryString" | "dataURL" | "text";
type FileReaderEventHandler = ((this: unknown, event: ProgressEvent) => unknown) | null;
type LocalFormDataEntryValue = FileImplementation | string;

interface BlobGlobalTarget {
  Blob: unknown;
  File: unknown;
  FileReader: unknown;
  FormData: unknown;
}

let activeBlobChannel: __TtunlovHostChannel | null = null;

function requireBlobChannel(): __TtunlovHostChannel {
  if (activeBlobChannel === null) {
    throw new TypeError("Blob native bridge is not initialized");
  }
  return activeBlobChannel;
}

function isNativeBlobHandle(
  blobParts?: LocalBlobPart[] | BlobFromNativeHandle | BlobFromMemoryBytes | null,
): blobParts is BlobFromNativeHandle {
  return (
    Boolean(blobParts) &&
    !Array.isArray(blobParts) &&
    typeof blobParts === "object" &&
    "fromNativeId" in (blobParts as BlobFromNativeHandle) &&
    (blobParts as BlobFromNativeHandle).fromNativeId !== undefined
  );
}

function isMemoryBlobInit(
  blobParts?: LocalBlobPart[] | BlobFromNativeHandle | BlobFromMemoryBytes | null,
): blobParts is BlobFromMemoryBytes {
  return (
    Boolean(blobParts) &&
    !Array.isArray(blobParts) &&
    typeof blobParts === "object" &&
    "fromMemoryBytes" in (blobParts as BlobFromMemoryBytes) &&
    (blobParts as BlobFromMemoryBytes).fromMemoryBytes !== undefined
  );
}

function normalizeBlobMimeType(rawType: string): string {
  for (let index = 0; index < rawType.length; index += 1) {
    // oxlint-disable-next-line unicorn/prefer-code-point -- ASCII-only charCodeAt lookup
    const code = rawType.charCodeAt(index);
    if (code < 0x20 || code > 0x7e) {
      return "";
    }
  }
  return rawType.toLowerCase();
}

function formatFileReaderResult(
  bytes: Uint8Array<ArrayBuffer>,
  blobType: string,
  mode: FileReaderMode,
  encoding?: string,
): string | ArrayBuffer {
  if (mode === "arrayBuffer") {
    return bytes.buffer;
  }
  if (mode === "binaryString") {
    return bytesToBinaryString(bytes);
  }
  if (mode === "dataURL") {
    return formatDataURL(bytes, blobType);
  }
  const textDecoder = encoding ? new TextDecoder(encoding) : new TextDecoder();
  return textDecoder.decode(bytes);
}

function convertBlobPartToBytes(part: LocalBlobPart): Uint8Array {
  if (part instanceof BlobImplementation) {
    return part.readBytesSync();
  }
  if (part instanceof ArrayBuffer) {
    return new Uint8Array(part.slice(0));
  }
  if (ArrayBuffer.isView(part)) {
    return bytesFromSource(part);
  }
  return bytesFromSource(String(part));
}

function emitFileReaderEvent(
  reader: FileReaderImplementation,
  eventType: string,
  loadedByteCount: number,
  totalByteCount: number,
): void {
  const progressEvent = new ProgressEvent(eventType, {
    lengthComputable: totalByteCount > 0,
    loaded: loadedByteCount,
    total: totalByteCount,
  });
  const handlerMap = reader as unknown as Record<string, unknown>;
  const handler = handlerMap["on" + eventType];
  if (typeof handler === "function") {
    handler.call(reader, progressEvent);
  }
  reader.dispatchEvent(progressEvent);
}

function normalizeFormDataEntry(
  entryValue: string | BlobImplementation,
  filename: string | undefined,
  argumentCount: number,
): LocalFormDataEntryValue {
  if (entryValue instanceof BlobImplementation) {
    if (entryValue instanceof FileImplementation && filename === undefined) {
      return entryValue;
    }
    const resolvedName =
      filename === undefined
        ? entryValue instanceof FileImplementation
          ? entryValue.name
          : "blob"
        : String(filename);
    const lastModified =
      entryValue instanceof FileImplementation ? entryValue.lastModified : Date.now();
    return new FileImplementation([entryValue], resolvedName, {
      type: entryValue.type,
      lastModified: lastModified,
    });
  }
  if (argumentCount >= FORM_DATA_FILENAME_ARGUMENT_COUNT && filename !== undefined) {
    throw new TypeError("FormData filename can only be provided for Blob values");
  }
  return String(entryValue);
}

class BlobImplementation {
  #nativeBlobId: number | null;
  #rawBytes: Uint8Array<ArrayBuffer> | null;
  readonly byteSize: number;
  readonly mimeType: string;

  constructor(
    blobParts?: LocalBlobPart[] | BlobFromNativeHandle | BlobFromMemoryBytes | null,
    options?: BlobPropertyBag,
  ) {
    const resolvedOptions = options || {};
    const mimeType =
      resolvedOptions.type === undefined ? "" : normalizeBlobMimeType(String(resolvedOptions.type));
    if (isNativeBlobHandle(blobParts)) {
      this.#nativeBlobId = blobParts.fromNativeId;
      this.#rawBytes = null;
      this.byteSize = blobParts.byteSize;
      this.mimeType = blobParts.mimeType;
      return;
    }
    if (isMemoryBlobInit(blobParts)) {
      this.#nativeBlobId = null;
      this.#rawBytes = blobParts.fromMemoryBytes;
      this.byteSize = blobParts.fromMemoryBytes.byteLength;
      this.mimeType = blobParts.mimeType;
      return;
    }
    const chunks: Uint8Array[] = [];
    if (blobParts !== undefined && blobParts !== null && Array.isArray(blobParts)) {
      for (const part of blobParts) {
        chunks.push(convertBlobPartToBytes(part));
      }
    }
    const mergedBytes = concatBytes(chunks) as Uint8Array<ArrayBuffer>;
    this.#nativeBlobId = null;
    this.#rawBytes = mergedBytes;
    this.byteSize = mergedBytes.byteLength;
    this.mimeType = mimeType;
  }

  get blobId(): number {
    if (this.#nativeBlobId === null) {
      const created = requireBlobChannel().callBinaryJSON<BlobCreateResponse>(
        "create",
        { type: this.mimeType },
        this.#rawBytes ?? new Uint8Array(0),
      );
      this.#nativeBlobId = created.id;
    }
    return this.#nativeBlobId;
  }

  set blobId(value: number) {
    this.#nativeBlobId = value;
    this.#rawBytes = null;
  }

  readBytesSync(): Uint8Array<ArrayBuffer> {
    if (this.#rawBytes !== null) {
      return this.#rawBytes.slice();
    }
    return requireBlobChannel().callBinary("read", { id: this.blobId });
  }

  arrayBuffer(): Promise<ArrayBuffer> {
    return $ttunlov_run_async(() => this.readBytesSync().buffer);
  }

  bytes(): Promise<Uint8Array<ArrayBuffer>> {
    return $ttunlov_run_async(() => this.readBytesSync());
  }

  get size(): number {
    return this.byteSize;
  }

  slice(start?: number, end?: number, contentType?: string): BlobImplementation {
    const totalByteLength = this.byteSize;
    const startOffset = clampSliceOffset(start, totalByteLength, 0);
    const endOffset = clampSliceOffset(end, totalByteLength, totalByteLength);
    const finalEndOffset = Math.max(startOffset, endOffset);
    const normalizedType =
      contentType === undefined ? "" : normalizeBlobMimeType(String(contentType));
    if (this.#rawBytes !== null) {
      return new BlobImplementation({
        fromMemoryBytes: this.#rawBytes.slice(startOffset, finalEndOffset),
        mimeType: normalizedType,
      });
    }
    const sliced = requireBlobChannel().call<BlobCreateResponse>("slice", {
      id: this.blobId,
      start: startOffset,
      end: finalEndOffset,
      type: contentType === undefined ? undefined : String(contentType),
    });
    return new BlobImplementation({
      fromNativeId: sliced.id,
      byteSize: sliced.size,
      mimeType: sliced.type,
    });
  }

  stream(): ReadableStream<Uint8Array<ArrayBuffer>> {
    const rawBytes = this.#rawBytes;
    const totalByteLength = this.byteSize;
    const blobId = rawBytes === null ? this.blobId : -1;
    let currentOffset = 0;
    return new ReadableStream<Uint8Array<ArrayBuffer>>({
      pull: function (controller: ReadableStreamDefaultController<Uint8Array<ArrayBuffer>>): void {
        if (currentOffset >= totalByteLength) {
          controller.close();
          return;
        }
        const rangeEnd = Math.min(currentOffset + STREAM_CHUNK_BYTE_LENGTH, totalByteLength);
        const chunkBytes =
          rawBytes === null
            ? requireBlobChannel().callBinary("read_range", {
                id: blobId,
                start: currentOffset,
                end: rangeEnd,
              })
            : rawBytes.slice(currentOffset, rangeEnd);
        currentOffset = rangeEnd;
        if (chunkBytes.byteLength > 0) {
          controller.enqueue(chunkBytes);
        }
        if (currentOffset >= totalByteLength) {
          controller.close();
        }
      },
    });
  }

  text(): Promise<string> {
    return $ttunlov_run_async(() => new TextDecoder().decode(this.readBytesSync()));
  }

  get type(): string {
    return this.mimeType;
  }
}

class FileImplementation extends BlobImplementation {
  readonly fileName: string;
  readonly lastModifiedTimestamp: number;
  readonly relativePath: string;

  constructor(fileBits: LocalBlobPart[], fileName: string, options?: LocalFilePropertyBag) {
    if (arguments.length < MINIMUM_FILE_CONSTRUCTOR_ARGUMENTS) {
      throw new TypeError("File constructor requires at least 2 arguments");
    }
    const resolvedOptions = options || {};
    super(fileBits, resolvedOptions);
    this.fileName = String(fileName);
    this.lastModifiedTimestamp =
      resolvedOptions.lastModified === undefined
        ? Date.now()
        : Number(resolvedOptions.lastModified);
    this.relativePath = resolvedOptions.webkitRelativePath
      ? String(resolvedOptions.webkitRelativePath)
      : "";
  }

  get lastModified(): number {
    return this.lastModifiedTimestamp;
  }

  get name(): string {
    return this.fileName;
  }

  get webkitRelativePath(): string {
    return this.relativePath;
  }
}

class FileReaderImplementation extends EventTarget {
  static readonly DONE: 2 = FILE_READER_DONE;
  static readonly EMPTY: 0 = FILE_READER_EMPTY;
  static readonly LOADING: 1 = FILE_READER_LOADING;

  isAborted: boolean;
  onabort: FileReaderEventHandler = null;
  onerror: FileReaderEventHandler = null;
  onload: FileReaderEventHandler = null;
  onloadend: FileReaderEventHandler = null;
  onloadstart: FileReaderEventHandler = null;
  onprogress: FileReaderEventHandler = null;
  readerError: DOMException | null;
  readerReadyState: 0 | 1 | 2;
  readerResult: string | ArrayBuffer | null;

  constructor() {
    super();
    this.readerReadyState = FILE_READER_EMPTY;
    this.readerResult = null;
    this.readerError = null;
    this.isAborted = false;
  }

  async #finishReadAsync(
    blob: BlobImplementation,
    mode: FileReaderMode,
    encoding?: string,
  ): Promise<void> {
    await Promise.resolve();
    if (this.isAborted) {
      return;
    }
    try {
      const bytes = blob.readBytesSync();
      if (this.isAborted) {
        return;
      }
      emitFileReaderEvent(this, "progress", bytes.byteLength, blob.size);
      this.readerResult = formatFileReaderResult(bytes, blob.type, mode, encoding);
      this.readerReadyState = FILE_READER_DONE;
      emitFileReaderEvent(this, "load", bytes.byteLength, blob.size);
      emitFileReaderEvent(this, "loadend", bytes.byteLength, blob.size);
    } catch (caughtError: unknown) {
      if (this.isAborted) {
        return;
      }
      this.readerError =
        caughtError instanceof DOMException
          ? caughtError
          : new DOMException(String(caughtError), "NotReadableError");
      this.readerReadyState = FILE_READER_DONE;
      emitFileReaderEvent(this, "error", 0, blob.size);
      emitFileReaderEvent(this, "loadend", 0, blob.size);
    }
  }

  abort(): void {
    if (this.readerReadyState === FILE_READER_EMPTY || this.readerReadyState === FILE_READER_DONE) {
      this.readerResult = null;
      return;
    }
    this.isAborted = true;
    this.readerResult = null;
    this.readerReadyState = FILE_READER_DONE;
    emitFileReaderEvent(this, "abort", 0, 0);
    emitFileReaderEvent(this, "loadend", 0, 0);
  }

  get DONE(): 2 {
    return FILE_READER_DONE;
  }

  get EMPTY(): 0 {
    return FILE_READER_EMPTY;
  }

  get error(): DOMException | null {
    return this.readerError;
  }

  get LOADING(): 1 {
    return FILE_READER_LOADING;
  }

  readAsArrayBuffer(blob: BlobImplementation): void {
    this.startRead(blob, "arrayBuffer");
  }

  readAsBinaryString(blob: BlobImplementation): void {
    this.startRead(blob, "binaryString");
  }

  readAsDataURL(blob: BlobImplementation): void {
    this.startRead(blob, "dataURL");
  }

  readAsText(blob: BlobImplementation, encoding?: string): void {
    this.startRead(blob, "text", encoding);
  }

  get readyState(): 0 | 1 | 2 {
    return this.readerReadyState;
  }

  get result(): string | ArrayBuffer | null {
    return this.readerResult;
  }

  startRead(blob: BlobImplementation, mode: FileReaderMode, encoding?: string): void {
    if (this.readerReadyState === FILE_READER_LOADING) {
      throw new DOMException("FileReader is already loading", "InvalidStateError");
    }
    if (!(blob instanceof BlobImplementation)) {
      throw new TypeError("Argument must be a Blob");
    }
    this.readerReadyState = FILE_READER_LOADING;
    this.readerResult = null;
    this.readerError = null;
    this.isAborted = false;
    emitFileReaderEvent(this, "loadstart", 0, blob.size);

    void this.#finishReadAsync(blob, mode, encoding);
  }
}

class FormDataImplementation {
  readonly #entryList = $ttunlov_create_entry_list<LocalFormDataEntryValue>();

  append(name: string, value: string | BlobImplementation, filename?: string): void {
    this.#entryList.append(String(name), normalizeFormDataEntry(value, filename, arguments.length));
  }

  delete(name: string): void {
    this.#entryList.delete(String(name));
  }

  entries(): IterableIterator<[string, LocalFormDataEntryValue]> {
    return this.#entryList.entries();
  }

  forEach(
    callbackfn: (
      value: LocalFormDataEntryValue,
      key: string,
      parent: FormDataImplementation,
    ) => void,
    thisArg?: unknown,
  ): void {
    this.#entryList.forEach(callbackfn, thisArg, this);
  }

  get(name: string): LocalFormDataEntryValue | null {
    return this.#entryList.get(String(name));
  }

  getAll(name: string): LocalFormDataEntryValue[] {
    return this.#entryList.getAll(String(name));
  }

  has(name: string): boolean {
    return this.#entryList.has(String(name));
  }

  keys(): IterableIterator<string> {
    return this.#entryList.keys();
  }

  set(name: string, value: string | BlobImplementation, filename?: string): void {
    this.#entryList.set(String(name), normalizeFormDataEntry(value, filename, arguments.length));
  }

  values(): IterableIterator<LocalFormDataEntryValue> {
    return this.#entryList.values();
  }

  [Symbol.iterator](): IterableIterator<[string, LocalFormDataEntryValue]> {
    return this.entries();
  }
}

/**
 * Installs `Blob`, `File`, `FileReader`, and `FormData` onto `globalThis`.
 *
 * @param __native Native host bridge implementing `web_blob_call`.
 */
export function installBlob(__native: WebBlobNativeBridge): void {
  activeBlobChannel = $ttunlov_bind_host_channel(
    __native as unknown as Readonly<Record<string, unknown>>,
    "web_blob",
    { defaultErrorName: "TypeError" },
  );
  const globalTarget = globalThis as unknown as BlobGlobalTarget;
  globalTarget.Blob = BlobImplementation;
  globalTarget.File = FileImplementation;
  globalTarget.FileReader = FileReaderImplementation;
  globalTarget.FormData = FormDataImplementation;
}
