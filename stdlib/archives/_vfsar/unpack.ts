/**
 * Random-access archive reader and sequential or streaming unpackers for VFSAR v1.
 *
 * @module
 * @internal
 */
import type { ParsedIndexRecord, VFSAREntry } from "ttunlov:archives/_vfsar/format";
import type {
  Archive,
  ArchiveSource,
  RandomAccessSource,
  UnpackDirectoryOptions,
} from "ttunlov:archives/types";
import { extractArchiveEntriesToDirectory } from "ttunlov:archives/_directory";
import {
  createDirectoryEntry,
  createFileEntry,
  createMemoryEntry,
  createRandomAccessEntry,
} from "ttunlov:archives/_vfsar/entries";
import {
  assertSectionBounds,
  compareByteArrays,
  DEFAULT_STREAM_CHUNK_BYTES,
  parseHeader,
  parseIndexRecords,
  utf8Encoder,
  VFSAR_HEADER_BYTE_LENGTH,
} from "ttunlov:archives/_vfsar/format";
import { ARCHIVE_ENTRY_KIND, ArchiveError } from "ttunlov:archives/types";
import {
  createBlobRandomAccessSource,
  isRandomAccessSource,
  normalizeArchivePath,
  readExactAt,
} from "ttunlov:archives/values";
import { readStreamBytes } from "ttunlov:bytes/buffer";
import { createStreamByteCursor } from "ttunlov:bytes/stream";
import { isBlob } from "ttunlov:shared/values";

/**
 * Read-only random-access view over a VFSAR v1 binary archive.
 *
 * @example
 * ```ts
 * import { ARCHIVE_ENTRY_KIND } from "ttunlov:archives/types";
 * import { open, pack } from "ttunlov:archives/vfsar";
 *
 * const bytes = await pack([
 *   { path: "greeting.txt", kind: ARCHIVE_ENTRY_KIND.file, content: "Hello" },
 * ]);
 * const archive = await open(bytes);
 * console.log(archive.entryCount, await archive.readText("greeting.txt"));
 * ```
 */
export class VFSARArchive implements Archive<VFSAREntry> {
  readonly #archiveBytes: Uint8Array | null;
  readonly #randomAccessSource: RandomAccessSource | null;
  readonly #records: readonly ParsedIndexRecord[];

  constructor(backing: Uint8Array | RandomAccessSource, records: readonly ParsedIndexRecord[]) {
    if (backing instanceof Uint8Array) {
      this.#archiveBytes = backing;
      this.#randomAccessSource = null;
    } else {
      this.#archiveBytes = null;
      this.#randomAccessSource = backing;
    }
    this.#records = records;
  }

  #createEntry(record: ParsedIndexRecord): VFSAREntry {
    if (this.#archiveBytes !== null) {
      return createMemoryEntry(this.#archiveBytes, record);
    }
    if (this.#randomAccessSource === null) {
      throw new ArchiveError("VFSAR archive has no backing source", {
        code: "InvalidArchive",
      });
    }
    return createRandomAccessEntry(this.#randomAccessSource, record);
  }

  #requireEntry(path: string): VFSAREntry {
    const entry = this.get(path);
    if (entry === undefined) {
      throw new ArchiveError(`Archive entry '${path}' not found`, {
        code: "NotFound",
        path,
      });
    }
    return entry;
  }

  /**
   * Iterates over all entries in sorted UTF-8 path order.
   *
   * @returns Iterator yielding every `VFSAREntry` in the archive.
   */
  *entries(): IterableIterator<VFSAREntry> {
    for (let index = 0; index < this.#records.length; index += 1) {
      const record = this.#records[index];
      if (record !== undefined) {
        yield this.#createEntry(record);
      }
    }
  }

  /** Total number of indexed entries in the archive. */
  get entryCount(): number {
    return this.#records.length;
  }

  /**
   * Looks up an entry by relative slash-separated path using binary search.
   *
   * @param path Relative slash-separated path inside the archive.
   * @returns Matching `VFSAREntry`, or `undefined` if not found.
   * @throws `ArchiveError` When `path` is invalid.
   */
  get(path: string): VFSAREntry | undefined {
    const normalizedPath = normalizeArchivePath(path, true);
    if (normalizedPath.length === 0) {
      return undefined;
    }
    const targetBytes = utf8Encoder.encode(normalizedPath);
    let lowIndex = 0;
    let highIndex = this.#records.length;
    while (lowIndex < highIndex) {
      const middleIndex = lowIndex + Math.floor((highIndex - lowIndex) / 2);
      const candidate = this.#records[middleIndex];
      if (candidate === undefined) {
        return undefined;
      }
      const comparison = compareByteArrays(candidate.pathBytes, targetBytes);
      if (comparison === 0) {
        return this.#createEntry(candidate);
      }
      if (comparison < 0) {
        lowIndex = middleIndex + 1;
      } else {
        highIndex = middleIndex;
      }
    }
    return undefined;
  }

  /**
   * Reports whether an entry exists at `path`.
   *
   * @param path Relative slash-separated path inside the archive.
   * @returns `true` if the entry exists, or `false` otherwise.
   * @throws `ArchiveError` When `path` is invalid.
   */
  has(path: string): boolean {
    return this.get(path) !== undefined;
  }

  /**
   * Opens a chunked read-only byte stream over a file entry's payload.
   *
   * @param path Relative slash-separated path of the file entry.
   * @returns `ReadableStream<Uint8Array>` yielding payload chunks.
   * @throws `ArchiveError` When the entry does not exist or is a directory.
   */
  openReadStream(path: string): ReadableStream<Uint8Array> {
    const entry = this.get(path);
    if (entry === undefined) {
      throw new ArchiveError(`Archive entry '${path}' not found`, {
        code: "NotFound",
        path,
      });
    }
    return entry.stream();
  }

  /**
   * Reads a file entry's full payload as raw bytes.
   *
   * @param path Relative slash-separated path of the file entry.
   * @returns Promise resolving to the file's payload bytes.
   * @throws `ArchiveError` When the entry does not exist or is a directory.
   */
  readBytes(path: string): Promise<Uint8Array<ArrayBuffer>> {
    try {
      return this.#requireEntry(path).bytes();
    } catch (error: unknown) {
      return Promise.reject(error);
    }
  }

  /**
   * Iterates over direct children of `path` (`""` for the archive root).
   *
   * @param path Relative slash-separated directory path (defaults to `""`).
   * @returns Iterator yielding each direct child `VFSAREntry`.
   * @throws `ArchiveError` When `path` is invalid.
   */
  *readDirectory(path: string = ""): IterableIterator<VFSAREntry> {
    const normalizedDirectory = normalizeArchivePath(path, true);
    const prefix = normalizedDirectory.length === 0 ? "" : `${normalizedDirectory}/`;
    for (let index = 0; index < this.#records.length; index += 1) {
      const record = this.#records[index];
      if (record === undefined) {
        continue;
      }
      if (prefix.length === 0) {
        if (record.path.length > 0 && !record.path.includes("/")) {
          yield this.#createEntry(record);
        }
      } else if (record.path.startsWith(prefix)) {
        const childName = record.path.slice(prefix.length);
        if (childName.length > 0 && !childName.includes("/")) {
          yield this.#createEntry(record);
        }
      }
    }
  }

  /**
   * Reads a file entry's full payload decoded as UTF-8 text.
   *
   * @param path Relative slash-separated path of the file entry.
   * @returns Promise resolving to the decoded UTF-8 string.
   * @throws `ArchiveError` When the entry does not exist or is a directory.
   */
  readText(path: string): Promise<string> {
    try {
      return this.#requireEntry(path).text();
    } catch (error: unknown) {
      return Promise.reject(error);
    }
  }

  /**
   * Iterates over all entries in sorted UTF-8 path order.
   *
   * @returns Iterator yielding every `VFSAREntry` in the archive.
   */
  [Symbol.iterator](): IterableIterator<VFSAREntry> {
    return this.entries();
  }
}

function parseArchiveBytes(archiveBytes: Uint8Array): VFSARArchive {
  if (archiveBytes.byteLength === 0) {
    return new VFSARArchive(archiveBytes, []);
  }
  const header = parseHeader(archiveBytes);
  const { stringTableEnd, indexEnd } = assertSectionBounds(header, archiveBytes.byteLength);
  const stringTableBytes = archiveBytes.subarray(header.stringTableOffset, stringTableEnd);
  const indexBytes = archiveBytes.subarray(header.indexOffset, indexEnd);
  const records = parseIndexRecords(
    header.entryCount,
    stringTableBytes,
    indexBytes,
    archiveBytes.byteLength,
  );
  return new VFSARArchive(archiveBytes, records);
}

async function parseRandomAccessArchive(source: RandomAccessSource): Promise<VFSARArchive> {
  if (!Number.isSafeInteger(source.byteLength) || source.byteLength < 0) {
    throw new ArchiveError("Invalid RandomAccessSource byteLength", {
      code: "InvalidArchive",
    });
  }
  if (source.byteLength === 0) {
    return new VFSARArchive(source, []);
  }
  if (source.byteLength < VFSAR_HEADER_BYTE_LENGTH) {
    throw new ArchiveError("VFSAR archive is shorter than 32-byte header", {
      code: "InvalidArchive",
    });
  }
  const headerBytes = await readExactAt(source, 0, VFSAR_HEADER_BYTE_LENGTH);
  const header = parseHeader(headerBytes);
  assertSectionBounds(header, source.byteLength);
  const stringTableBytes = await readExactAt(
    source,
    header.stringTableOffset,
    header.stringTableLength,
  );
  const indexBytes = await readExactAt(source, header.indexOffset, header.indexByteLength);
  const records = parseIndexRecords(
    header.entryCount,
    stringTableBytes,
    indexBytes,
    source.byteLength,
  );
  return new VFSARArchive(source, records);
}

/**
 * Opens a VFSAR v1 archive for random-access inspection and extraction.
 *
 * Accepts a `Uint8Array` (zero-copy slicing), a `Blob` or `RandomAccessSource`
 * (reads only the header and index up front, then reads payloads on demand via
 * `readAt()`), or a `ReadableStream<Uint8Array>` (drained into memory before
 * indexing).
 *
 * @param source Raw VFSAR archive bytes, `Blob`, `RandomAccessSource`, or byte stream.
 * @returns Promise resolving to a read-only `VFSARArchive`.
 * @throws `ArchiveError` When the archive header, string table, or index is invalid.
 *
 * @example
 * ```ts
 * import { ARCHIVE_ENTRY_KIND } from "ttunlov:archives/types";
 * import { open, pack } from "ttunlov:archives/vfsar";
 *
 * const bytes = await pack([
 *   { path: "config.json", kind: ARCHIVE_ENTRY_KIND.file, content: '{"ok":true}' },
 * ]);
 * const archive = await open(bytes);
 * console.log(await archive.readText("config.json"));
 * ```
 */
export async function open(source: ArchiveSource): Promise<VFSARArchive> {
  if (source instanceof Uint8Array) {
    return parseArchiveBytes(source);
  }
  if (isBlob(source)) {
    return parseRandomAccessArchive(createBlobRandomAccessSource(source));
  }
  if (isRandomAccessSource(source)) {
    return parseRandomAccessArchive(source);
  }
  const bytes = await readStreamBytes(source);
  return parseArchiveBytes(bytes);
}

async function* unpackIndexed(
  source: Uint8Array | Blob | RandomAccessSource,
): AsyncIterableIterator<VFSAREntry> {
  const archive = await open(source);
  yield* archive.entries();
}

interface StreamUnpackState {
  readonly cursor: ReturnType<typeof createStreamByteCursor>;
  isClosed: boolean;
  isInitialized: boolean;
  nextRecordIndex: number;
  pendingRemainingBytes: number;
  records: readonly ParsedIndexRecord[];
}

function releaseStreamUnpackCursor(state: StreamUnpackState): void {
  if (!state.isClosed) {
    state.isClosed = true;
    state.cursor.release();
  }
}

function mapStreamRangeError(error: unknown): unknown {
  if (error instanceof RangeError) {
    return new ArchiveError("Unexpected end of VFSAR archive stream", {
      code: "UnexpectedEOF",
      cause: error,
    });
  }
  return error;
}

function createStreamFileEntry(state: StreamUnpackState, record: ParsedIndexRecord): VFSAREntry {
  state.pendingRemainingBytes = record.payloadLength;
  let isConsumed = false;

  function createPayloadStream(): ReadableStream<Uint8Array> {
    if (isConsumed) {
      throw new ArchiveError(`Archive entry '${record.path}' payload has already been consumed`, {
        code: "AlreadyConsumed",
        path: record.path,
      });
    }
    isConsumed = true;
    return new ReadableStream<Uint8Array>({
      async pull(controller): Promise<void> {
        try {
          if (state.pendingRemainingBytes === 0) {
            controller.close();
            return;
          }
          const chunk = await state.cursor.readChunkUpTo(
            Math.min(state.pendingRemainingBytes, DEFAULT_STREAM_CHUNK_BYTES),
          );
          state.pendingRemainingBytes -= chunk.byteLength;
          controller.enqueue(chunk);
          if (state.pendingRemainingBytes === 0) {
            controller.close();
          }
        } catch (error: unknown) {
          controller.error(mapStreamRangeError(error));
        }
      },
    });
  }

  function readAllBytes(): Promise<Uint8Array<ArrayBuffer>> {
    try {
      return readStreamBytes(createPayloadStream());
    } catch (error: unknown) {
      return Promise.reject(error);
    }
  }

  return createFileEntry(record, readAllBytes, createPayloadStream);
}

async function readNextStreamEntry(state: StreamUnpackState): Promise<IteratorResult<VFSAREntry>> {
  if (state.isClosed) {
    return { done: true, value: undefined };
  }

  try {
    if (!state.isInitialized) {
      state.isInitialized = true;
      const headerBytes = await state.cursor.readExact(VFSAR_HEADER_BYTE_LENGTH, true);
      if (headerBytes === null) {
        releaseStreamUnpackCursor(state);
        return { done: true, value: undefined };
      }
      const header = parseHeader(headerBytes);
      if (header.stringTableOffset > state.cursor.offset) {
        await state.cursor.skip(header.stringTableOffset - state.cursor.offset);
      }
      const stringTableBytes = await state.cursor.readExact(header.stringTableLength);
      if (stringTableBytes === null) {
        throw new RangeError("Unexpected end of VFSAR string table");
      }
      if (header.indexOffset > state.cursor.offset) {
        await state.cursor.skip(header.indexOffset - state.cursor.offset);
      }
      const indexBytes = await state.cursor.readExact(header.indexByteLength);
      if (indexBytes === null) {
        throw new RangeError("Unexpected end of VFSAR index");
      }
      state.records = parseIndexRecords(header.entryCount, stringTableBytes, indexBytes, null);
    }

    if (state.pendingRemainingBytes > 0) {
      await state.cursor.skip(state.pendingRemainingBytes);
      state.pendingRemainingBytes = 0;
    }

    const record = state.records[state.nextRecordIndex];
    if (record === undefined) {
      releaseStreamUnpackCursor(state);
      return { done: true, value: undefined };
    }
    state.nextRecordIndex += 1;

    if (record.kind === ARCHIVE_ENTRY_KIND.directory) {
      return { done: false, value: createDirectoryEntry(record) };
    }

    if (record.payloadOffset < state.cursor.offset) {
      throw new ArchiveError(
        `Streaming unpack requires ascending payload offsets ('${record.path}' at ${record.payloadOffset} precedes stream offset ${state.cursor.offset})`,
        { code: "OutOfOrderPayload", path: record.path },
      );
    }
    if (record.payloadOffset > state.cursor.offset) {
      await state.cursor.skip(record.payloadOffset - state.cursor.offset);
    }

    return { done: false, value: createStreamFileEntry(state, record) };
  } catch (error: unknown) {
    releaseStreamUnpackCursor(state);
    throw mapStreamRangeError(error);
  }
}

function unpackStream(source: ReadableStream<Uint8Array>): AsyncIterableIterator<VFSAREntry> {
  const state: StreamUnpackState = {
    cursor: createStreamByteCursor(source),
    isClosed: false,
    isInitialized: false,
    nextRecordIndex: 0,
    pendingRemainingBytes: 0,
    records: [],
  };

  return {
    [Symbol.asyncIterator](): AsyncIterableIterator<VFSAREntry> {
      return this;
    },
    next(): Promise<IteratorResult<VFSAREntry>> {
      return readNextStreamEntry(state);
    },
    return(value?: unknown): Promise<IteratorResult<VFSAREntry>> {
      releaseStreamUnpackCursor(state);
      return Promise.resolve({ done: true, value: value as VFSAREntry });
    },
    throw(error?: unknown): Promise<IteratorResult<VFSAREntry>> {
      releaseStreamUnpackCursor(state);
      return Promise.reject(error);
    },
  };
}

/**
 * Unpacks entries from a VFSAR v1 archive sequentially.
 *
 * When given a `ReadableStream<Uint8Array>`, parses the header and directory
 * index up front and streams each file's payload directly as chunks arrive
 * without buffering the entire archive in memory. Unconsumed file payloads are
 * skipped automatically when advancing to the next entry.
 *
 * @param source Raw VFSAR archive bytes or byte stream.
 * @returns Async iterable iterator yielding each `VFSAREntry` in archive order.
 * @throws `ArchiveError` When the archive is malformed or payloads are out of order during streaming unpack.
 *
 * @example
 * ```ts
 * import { ARCHIVE_ENTRY_KIND } from "ttunlov:archives/types";
 * import { packStream, unpack } from "ttunlov:archives/vfsar";
 *
 * const stream = packStream([
 *   { path: "notes/hello.txt", kind: ARCHIVE_ENTRY_KIND.file, content: "Hello" },
 * ]);
 * for await (const entry of unpack(stream)) {
 *   if (entry.kind === ARCHIVE_ENTRY_KIND.file) {
 *     console.log(entry.path, await entry.text());
 *   }
 * }
 * ```
 */
export function unpack(source: ArchiveSource): AsyncIterableIterator<VFSAREntry> {
  if (source instanceof Uint8Array || isBlob(source) || isRandomAccessSource(source)) {
    return unpackIndexed(source);
  }
  return unpackStream(source as ReadableStream<Uint8Array>);
}

/**
 * Extracts all entries from a VFSAR v1 archive into `destinationDirectory`,
 * validating entry paths against directory traversal.
 *
 * @param source Raw VFSAR archive bytes, `Blob`, stream, or `RandomAccessSource`.
 * @param destinationDirectory Target directory to extract into (created if missing).
 * @param options Optional overwrite, filter, and cancellation controls.
 * @throws `ArchiveError` When the archive is malformed, a path escapes the destination, or a file already exists with `overwrite: false`.
 * @supports native
 */
export async function unpackDirectory(
  source: ArchiveSource,
  destinationDirectory: string,
  options?: UnpackDirectoryOptions,
): Promise<void> {
  await extractArchiveEntriesToDirectory(unpack(source), destinationDirectory, options);
}
