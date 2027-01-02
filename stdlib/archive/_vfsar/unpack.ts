/**
 * Random-access archive reader and sequential or streaming unpackers for VFSAR v1.
 *
 * @module ttunlov:archive/_vfsar/unpack
 * @internal
 */
import type { ParsedIndexRecord, VFSAREntry } from "ttunlov:archive/_vfsar/format";
import type {
  Archive,
  ArchiveSource,
  RandomAccessSource,
  UnpackDirectoryOptions,
} from "ttunlov:archive/types";
import type { StreamByteCursor } from "ttunlov:bytes/stream";
import { extractArchiveEntriesToDirectory } from "ttunlov:archive/_directory";
import {
  createDirectoryEntry,
  createFileEntry,
  createMemoryEntry,
  createRandomAccessEntry,
} from "ttunlov:archive/_vfsar/entries";
import {
  assertSectionBounds,
  compareByteArrays,
  DEFAULT_STREAM_CHUNK_BYTES,
  parseHeader,
  parseIndexRecords,
  VFSAR_HEADER_BYTE_LENGTH,
} from "ttunlov:archive/_vfsar/format";
import { ARCHIVE_ENTRY_KIND, ArchiveError } from "ttunlov:archive/types";
import { encodeText as encodeUTF8Text } from "ttunlov:encoding/utf8";
import {
  createBlobRandomAccessSource,
  normalizeArchivePath,
  readExactAt,
} from "ttunlov:archive/values";
import { readStreamBytes } from "ttunlov:bytes/buffer";
import { createStreamByteCursor } from "ttunlov:bytes/stream";
import { isBlob } from "ttunlov:shared/values";

function isUint8Array(value: unknown): value is Readonly<Uint8Array> {
  return value instanceof Uint8Array;
}

function isReadableStream(value: unknown): value is ReadableStream<Uint8Array> {
  return typeof ReadableStream !== "undefined" && value instanceof ReadableStream;
}

/**
 * Read-only random-access view over a VFSAR v1 binary archive.
 *
 * @example
 * ```ts
 * import { ARCHIVE_ENTRY_KIND } from "ttunlov:archive/types";
 * import { open, pack } from "ttunlov:archive/vfsar";
 *
 * const bytes = await pack([
 *   { path: "greeting.txt", kind: ARCHIVE_ENTRY_KIND.file, content: "Hello" },
 * ]);
 * const archive = await open(bytes);
 * console.log(archive.entryCount, await archive.readText("greeting.txt"));
 * ```
 */
export class VFSARArchive implements Archive<VFSAREntry> {
  readonly #archiveBytes: Readonly<Uint8Array> | null;
  readonly #randomAccessSource: Readonly<RandomAccessSource> | null;
  readonly #records: readonly ParsedIndexRecord[];

  constructor(
    backing: Readonly<Uint8Array> | Readonly<RandomAccessSource>,
    records: readonly ParsedIndexRecord[],
  ) {
    if (isUint8Array(backing)) {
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
   *
   * @example
   * ```ts
   * import { open } from "ttunlov:archive/vfsar";
   *
   * const archive = await open(archiveBytes);
   * for (const entry of archive.entries()) {
   *   console.log(entry.path);
   * }
   * ```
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
   *
   * @example
   * ```ts
   * import { open } from "ttunlov:archive/vfsar";
   *
   * const archive = await open(archiveBytes);
   * const entry = archive.get("config.json");
   * console.log(entry?.sizeBytes);
   * ```
   */
  get(path: string): VFSAREntry | undefined {
    const normalizedPath = normalizeArchivePath(path, true);
    if (normalizedPath.length === 0) {
      return undefined;
    }
    const targetBytes = encodeUTF8Text(normalizedPath);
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
   *
   * @example
   * ```ts
   * import { open } from "ttunlov:archive/vfsar";
   *
   * const archive = await open(archiveBytes);
   * console.log(archive.has("config.json"));
   * ```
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
   *
   * @example
   * ```ts
   * import { open } from "ttunlov:archive/vfsar";
   * import { readStreamBytes } from "ttunlov:bytes/buffer";
   *
   * const archive = await open(archiveBytes);
   * const stream = archive.openReadStream("greeting.txt");
   * const bytes = await readStreamBytes(stream);
   * console.log(bytes.byteLength);
   * ```
   */
  openReadStream(path: string): ReadableStream<Uint8Array> {
    return this.#requireEntry(path).stream();
  }

  /**
   * Reads a file entry's full payload as raw bytes.
   *
   * @param path Relative slash-separated path of the file entry.
   * @returns Promise resolving to the file's payload bytes.
   * @throws `ArchiveError` When the entry does not exist or is a directory.
   *
   * @example
   * ```ts
   * import { open } from "ttunlov:archive/vfsar";
   *
   * const archive = await open(archiveBytes);
   * const bytes = await archive.readBytes("greeting.txt");
   * console.log(bytes.byteLength);
   * ```
   */
  readBytes(path: string): Promise<Uint8Array> {
    try {
      return this.#requireEntry(path).bytes();
    } catch (error: unknown) {
      return Promise.reject(
        error instanceof Error ? error : new Error(String(error), { cause: error }),
      );
    }
  }

  /**
   * Iterates over direct children of `path` (`""` for the archive root).
   *
   * @param path Relative slash-separated directory path (defaults to `""`).
   * @returns Iterator yielding each direct child `VFSAREntry`.
   * @throws `ArchiveError` When `path` is invalid.
   *
   * @example
   * ```ts
   * import { open } from "ttunlov:archive/vfsar";
   *
   * const archive = await open(archiveBytes);
   * for (const entry of archive.readDirectory("assets")) {
   *   console.log(entry.name);
   * }
   * ```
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
   *
   * @example
   * ```ts
   * import { open } from "ttunlov:archive/vfsar";
   *
   * const archive = await open(archiveBytes);
   * console.log(await archive.readText("greeting.txt"));
   * ```
   */
  readText(path: string): Promise<string> {
    try {
      return this.#requireEntry(path).text();
    } catch (error: unknown) {
      return Promise.reject(
        error instanceof Error ? error : new Error(String(error), { cause: error }),
      );
    }
  }

  /**
   * Iterates over all entries in sorted UTF-8 path order.
   *
   * @returns Iterator yielding every `VFSAREntry` in the archive.
   *
   * @example
   * ```ts
   * import { open } from "ttunlov:archive/vfsar";
   *
   * const archive = await open(archiveBytes);
   * for (const entry of archive) {
   *   console.log(entry.path);
   * }
   * ```
   */
  [Symbol.iterator](): IterableIterator<VFSAREntry> {
    return this.entries();
  }
}

function parseArchiveBytes(archiveBytes: Readonly<Uint8Array>): VFSARArchive {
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

async function parseRandomAccessArchive(
  source: Readonly<RandomAccessSource>,
): Promise<VFSARArchive> {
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
 * Accepts a `Uint8Array`, a `Blob` or `RandomAccessSource` (reads only the
 * header and index up front, then reads payloads on demand via `readAt()`), or
 * a `ReadableStream<Uint8Array>` (drained into memory before indexing).
 *
 * @param source Raw VFSAR archive bytes, `Blob`, `RandomAccessSource`, or byte stream.
 * @returns Promise resolving to a read-only `VFSARArchive`.
 * @throws `ArchiveError` When the archive header, string table, or index is invalid.
 *
 * @example
 * ```ts
 * import { ARCHIVE_ENTRY_KIND } from "ttunlov:archive/types";
 * import { open, pack } from "ttunlov:archive/vfsar";
 *
 * const bytes = await pack([
 *   { path: "config.json", kind: ARCHIVE_ENTRY_KIND.file, content: '{"ok":true}' },
 * ]);
 * const archive = await open(bytes);
 * console.log(await archive.readText("config.json"));
 * ```
 */
export async function open(source: ArchiveSource): Promise<VFSARArchive> {
  if (isUint8Array(source)) {
    return parseArchiveBytes(source);
  }
  if (isBlob(source)) {
    return parseRandomAccessArchive(createBlobRandomAccessSource(source));
  }
  if (isReadableStream(source)) {
    const bytes = await readStreamBytes(source);
    return parseArchiveBytes(bytes);
  }
  return parseRandomAccessArchive(source);
}

async function* unpackIndexed(
  source: Readonly<Uint8Array> | Blob | Readonly<RandomAccessSource>,
): AsyncIterableIterator<VFSAREntry> {
  const archive = await open(source);
  yield* archive.entries();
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

async function readStreamIndexRecords(
  cursor: Readonly<StreamByteCursor>,
): Promise<readonly ParsedIndexRecord[] | null> {
  const headerBytes = await cursor.readExact(VFSAR_HEADER_BYTE_LENGTH, true);
  if (headerBytes === null) {
    return null;
  }
  const header = parseHeader(headerBytes);
  if (header.stringTableOffset > cursor.offset) {
    await cursor.skip(header.stringTableOffset - cursor.offset);
  }
  const stringTableBytes = await cursor.readExact(header.stringTableLength);
  if (stringTableBytes === null) {
    throw new RangeError("Unexpected end of VFSAR string table");
  }
  if (header.indexOffset > cursor.offset) {
    await cursor.skip(header.indexOffset - cursor.offset);
  }
  const indexBytes = await cursor.readExact(header.indexByteLength);
  if (indexBytes === null) {
    throw new RangeError("Unexpected end of VFSAR index");
  }
  return parseIndexRecords(header.entryCount, stringTableBytes, indexBytes, null);
}

async function* unpackStream(
  source: ReadableStream<Uint8Array>,
): AsyncIterableIterator<VFSAREntry> {
  const cursor = createStreamByteCursor(source);
  let isClosed = false;
  let pendingRemainingBytes = 0;

  function releaseStreamUnpackCursor(): void {
    if (!isClosed) {
      isClosed = true;
      cursor.release();
    }
  }

  function createStreamFileEntry(record: ParsedIndexRecord): VFSAREntry {
    pendingRemainingBytes = record.payloadLength;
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
            if (pendingRemainingBytes === 0) {
              controller.close();
              return;
            }
            const chunk = await cursor.readChunkUpTo(
              Math.min(pendingRemainingBytes, DEFAULT_STREAM_CHUNK_BYTES),
            );
            pendingRemainingBytes -= chunk.byteLength;
            controller.enqueue(chunk);
            if (pendingRemainingBytes === 0) {
              controller.close();
            }
          } catch (error: unknown) {
            controller.error(mapStreamRangeError(error));
          }
        },
      });
    }

    function readAllBytes(): Promise<Uint8Array> {
      try {
        return readStreamBytes(createPayloadStream());
      } catch (error: unknown) {
        return Promise.reject(
          error instanceof Error ? error : new Error(String(error), { cause: error }),
        );
      }
    }

    return createFileEntry(record, readAllBytes, createPayloadStream);
  }

  async function* drainStreamEntries(
    records: readonly ParsedIndexRecord[],
    index: number,
  ): AsyncIterableIterator<VFSAREntry> {
    if (pendingRemainingBytes > 0) {
      await cursor.skip(pendingRemainingBytes);
      pendingRemainingBytes = 0;
    }

    const record = records[index];
    if (record === undefined) {
      return;
    }

    if (record.kind === ARCHIVE_ENTRY_KIND.directory) {
      yield createDirectoryEntry(record);
    } else {
      if (record.payloadOffset < cursor.offset) {
        throw new ArchiveError(
          `Streaming unpack requires ascending payload offsets ('${record.path}' at ${record.payloadOffset} precedes stream offset ${cursor.offset})`,
          { code: "OutOfOrderPayload", path: record.path },
        );
      }
      if (record.payloadOffset > cursor.offset) {
        await cursor.skip(record.payloadOffset - cursor.offset);
      }
      yield createStreamFileEntry(record);
    }

    yield* drainStreamEntries(records, index + 1);
  }

  try {
    const records = await readStreamIndexRecords(cursor);
    if (records === null) {
      return;
    }
    yield* drainStreamEntries(records, 0);
  } catch (error: unknown) {
    throw mapStreamRangeError(error);
  } finally {
    releaseStreamUnpackCursor();
  }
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
 * import { ARCHIVE_ENTRY_KIND } from "ttunlov:archive/types";
 * import { packStream, unpack } from "ttunlov:archive/vfsar";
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
  if (isReadableStream(source)) {
    return unpackStream(source);
  }
  return unpackIndexed(source);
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
 *
 * @example
 * ```ts
 * import { unpackDirectory } from "ttunlov:archive/vfsar";
 *
 * await unpackDirectory(archiveBytes, "./output", {
 *   overwrite: true,
 * });
 * ```
 */
export async function unpackDirectory(
  source: ArchiveSource,
  destinationDirectory: string,
  options?: UnpackDirectoryOptions,
): Promise<void> {
  await extractArchiveEntriesToDirectory(unpack(source), destinationDirectory, options);
}
