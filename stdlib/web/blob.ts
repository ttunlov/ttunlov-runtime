/* oxlint-disable max-lines */
/**
 * File API (`Blob`, `File`, `FileReader`) and `FormData` backed
 * by the native Rust blob store over JSON RPC.
 *
 * @module
 * @internal
 */

import { concatBytes } from "ttunlov:bytes/buffer";
import { bytesFromSource } from "ttunlov:bytes/codec";
import { encodeBytes as encodeDataURLBytes } from "ttunlov:encoding/data-url";
import { decodeBytes as decodeLatin1Bytes } from "ttunlov:encoding/latin1";
import { decodeBytes as decodeUTF8Bytes } from "ttunlov:encoding/utf8";
import { clampSliceOffset, requireWebChannel } from "ttunlov:web/_internal";

const STREAM_CHUNK_BYTE_LENGTH = 16_384;
const MINIMUM_FILE_CONSTRUCTOR_ARGUMENTS = 2;
const FORM_DATA_FILENAME_ARGUMENT_COUNT = 3;
const FILE_READER_EMPTY = 0 as const;
const FILE_READER_LOADING = 1 as const;
const FILE_READER_DONE = 2 as const;
const CREATE_NATIVE_LAZY_FILE_SYMBOL = Symbol.for("ttunlov.web.createNativeLazyFile");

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

interface BlobInternalSource {
  readonly byteSize: number;
  readonly fromNativeId: number;
  readonly mimeType: string;
}

/** Options for creating a native lazy file-backed `File` instance. */
export interface NativeLazyFileOptions {
  readonly byteSize: number;
  readonly lastModified: number;
  readonly mimeType: string;
  readonly name: string;
  readonly nativeBlobId: number;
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

function isNativeBlobHandle(
  blobParts?: LocalBlobPart[] | BlobInternalSource | BlobFromMemoryBytes | null,
): blobParts is BlobInternalSource {
  return (
    Boolean(blobParts) &&
    !Array.isArray(blobParts) &&
    typeof blobParts === "object" &&
    "fromNativeId" in (blobParts as BlobInternalSource) &&
    (blobParts as BlobInternalSource).fromNativeId !== undefined
  );
}

function isMemoryBlobInit(
  blobParts?: LocalBlobPart[] | BlobInternalSource | BlobFromMemoryBytes | null,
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
    return decodeLatin1Bytes(bytes);
  }
  if (mode === "dataURL") {
    return encodeDataURLBytes(bytes, { mediaType: blobType });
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

function dispatchProgressEvent(
  reader: FileReaderImplementation,
  eventType: string,
  loadedByteCount: number,
  totalByteCount: number,
): void {
  $ttunlov_dispatch_event(
    reader,
    new ProgressEvent(eventType, {
      lengthComputable: totalByteCount > 0,
      loaded: loadedByteCount,
      total: totalByteCount,
    }),
  );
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
  readonly size: number;
  readonly type: string;

  constructor(
    blobParts?: LocalBlobPart[] | BlobInternalSource | BlobFromMemoryBytes | null,
    options?: BlobPropertyBag,
  ) {
    const resolvedOptions = options || {};
    const mimeType =
      resolvedOptions.type === undefined ? "" : normalizeBlobMimeType(String(resolvedOptions.type));
    if (isNativeBlobHandle(blobParts)) {
      this.#nativeBlobId = blobParts.fromNativeId;
      this.#rawBytes = null;
      this.size = blobParts.byteSize;
      this.type = blobParts.mimeType;
      return;
    }
    if (isMemoryBlobInit(blobParts)) {
      this.#nativeBlobId = null;
      this.#rawBytes = blobParts.fromMemoryBytes;
      this.size = blobParts.fromMemoryBytes.byteLength;
      this.type = blobParts.mimeType;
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
    this.size = mergedBytes.byteLength;
    this.type = mimeType;
  }

  get blobId(): number {
    if (this.#nativeBlobId === null) {
      const created = requireWebChannel(
        activeBlobChannel,
        "Blob",
      ).callBinaryJSON<BlobCreateResponse>(
        "create",
        { type: this.type },
        this.#rawBytes ?? new Uint8Array(0),
      );
      this.#nativeBlobId = created.id;
    }
    return this.#nativeBlobId;
  }

  readBytesSync(): Uint8Array<ArrayBuffer> {
    if (this.#rawBytes !== null) {
      return this.#rawBytes.slice();
    }
    return requireWebChannel(activeBlobChannel, "Blob").callBinary("read", { id: this.blobId });
  }

  arrayBuffer(): Promise<ArrayBuffer> {
    return $ttunlov_run_async(() => this.readBytesSync().buffer);
  }

  bytes(): Promise<Uint8Array<ArrayBuffer>> {
    return $ttunlov_run_async(() => this.readBytesSync());
  }

  slice(start?: number, end?: number, contentType?: string): BlobImplementation {
    const totalByteLength = this.size;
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
    const sliced = requireWebChannel(activeBlobChannel, "Blob").call<BlobCreateResponse>("slice", {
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
    const totalByteLength = this.size;
    const blobId = rawBytes === null ? this.blobId : -1;
    let currentOffset = 0;
    return new ReadableStream<Uint8Array<ArrayBuffer>>({
      pull(controller: ReadableStreamDefaultController<Uint8Array<ArrayBuffer>>): void {
        if (currentOffset >= totalByteLength) {
          controller.close();
          return;
        }
        const rangeEnd = Math.min(currentOffset + STREAM_CHUNK_BYTE_LENGTH, totalByteLength);
        const chunkBytes =
          rawBytes === null
            ? requireWebChannel(activeBlobChannel, "Blob").callBinary("read_range", {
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
    return $ttunlov_run_async(() => decodeUTF8Bytes(this.readBytesSync(), { fatal: false }));
  }
}

class FileImplementation extends BlobImplementation {
  readonly lastModified: number;
  readonly name: string;
  readonly webkitRelativePath: string;

  constructor(
    fileBits: LocalBlobPart[] | BlobInternalSource,
    fileName: string,
    options?: LocalFilePropertyBag,
  ) {
    if (arguments.length < MINIMUM_FILE_CONSTRUCTOR_ARGUMENTS) {
      throw new TypeError("File constructor requires at least 2 arguments");
    }
    const resolvedOptions = options || {};
    super(fileBits, resolvedOptions);
    this.name = String(fileName);
    this.lastModified =
      resolvedOptions.lastModified === undefined
        ? Date.now()
        : Number(resolvedOptions.lastModified);
    this.webkitRelativePath = resolvedOptions.webkitRelativePath
      ? String(resolvedOptions.webkitRelativePath)
      : "";
  }
}

/**
 * Creates a `File` instance backed directly by an existing native lazy blob handle.
 *
 * @param options Native blob identifier, size, MIME type, filename, and modification timestamp.
 * @returns Native `File` instance (`instanceof File` and `instanceof Blob`).
 */
export function createNativeLazyFile(options: NativeLazyFileOptions): File {
  const internalSource: BlobInternalSource = {
    byteSize: options.byteSize,
    fromNativeId: options.nativeBlobId,
    mimeType: options.mimeType,
  };
  return new FileImplementation(internalSource, options.name, {
    lastModified: options.lastModified,
    type: options.mimeType,
  }) as unknown as File;
}

class FileReaderImplementation extends EventTarget {
  static readonly DONE: 2 = FILE_READER_DONE;
  static readonly EMPTY: 0 = FILE_READER_EMPTY;
  static readonly LOADING: 1 = FILE_READER_LOADING;

  #error: DOMException | null = null;
  #isAborted = false;
  #readyState: 0 | 1 | 2 = FILE_READER_EMPTY;
  #result: string | ArrayBuffer | null = null;
  readonly DONE: 2 = FILE_READER_DONE;
  readonly EMPTY: 0 = FILE_READER_EMPTY;
  readonly LOADING: 1 = FILE_READER_LOADING;
  onabort: FileReaderEventHandler = null;
  onerror: FileReaderEventHandler = null;
  onload: FileReaderEventHandler = null;
  onloadend: FileReaderEventHandler = null;
  onloadstart: FileReaderEventHandler = null;
  onprogress: FileReaderEventHandler = null;

  async #finishReadAsync(
    blob: BlobImplementation,
    mode: FileReaderMode,
    encoding?: string,
  ): Promise<void> {
    await Promise.resolve();
    if (this.#isAborted) {
      return;
    }
    try {
      const bytes = blob.readBytesSync();
      if (this.#isAborted) {
        return;
      }
      dispatchProgressEvent(this, "progress", bytes.byteLength, blob.size);
      this.#result = formatFileReaderResult(bytes, blob.type, mode, encoding);
      this.#readyState = FILE_READER_DONE;
      dispatchProgressEvent(this, "load", bytes.byteLength, blob.size);
      dispatchProgressEvent(this, "loadend", bytes.byteLength, blob.size);
    } catch (caughtError: unknown) {
      if (this.#isAborted) {
        return;
      }
      this.#error =
        caughtError instanceof DOMException
          ? caughtError
          : new DOMException(String(caughtError), "NotReadableError");
      this.#readyState = FILE_READER_DONE;
      dispatchProgressEvent(this, "error", 0, blob.size);
      dispatchProgressEvent(this, "loadend", 0, blob.size);
    }
  }

  abort(): void {
    if (this.#readyState === FILE_READER_EMPTY || this.#readyState === FILE_READER_DONE) {
      this.#result = null;
      return;
    }
    this.#isAborted = true;
    this.#result = null;
    this.#readyState = FILE_READER_DONE;
    dispatchProgressEvent(this, "abort", 0, 0);
    dispatchProgressEvent(this, "loadend", 0, 0);
  }

  get error(): DOMException | null {
    return this.#error;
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
    return this.#readyState;
  }

  get result(): string | ArrayBuffer | null {
    return this.#result;
  }

  startRead(blob: BlobImplementation, mode: FileReaderMode, encoding?: string): void {
    if (this.#readyState === FILE_READER_LOADING) {
      throw new DOMException("FileReader is already loading", "InvalidStateError");
    }
    if (!(blob instanceof BlobImplementation)) {
      throw new TypeError("Argument must be a Blob");
    }
    this.#readyState = FILE_READER_LOADING;
    this.#result = null;
    this.#error = null;
    this.#isAborted = false;
    dispatchProgressEvent(this, "loadstart", 0, blob.size);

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
  Reflect.set(globalThis, CREATE_NATIVE_LAZY_FILE_SYMBOL, createNativeLazyFile);
}
