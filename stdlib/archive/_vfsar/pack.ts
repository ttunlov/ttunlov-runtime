/**
 * Buffered and streaming packers for deterministic VFSAR v1 archives.
 *
 * @module ttunlov:archive/_vfsar/pack
 * @internal
 */
import type {
  PreparedPackEntry,
  VFSAREntryKind,
  VFSARInputEntry,
} from "ttunlov:archive/_vfsar/format";
import type { PackDirectoryOptions } from "ttunlov:archive/types";
import {
  collectDirectoryBufferedEntries,
  collectDirectoryStreamEntries,
} from "ttunlov:archive/_directory";
import {
  ALIGNMENT_BYTES,
  alignUpEight,
  compareByteArrays,
  DEFAULT_STREAM_CHUNK_BYTES,
  MAX_UINT32,
  VFSAR_HEADER_BYTE_LENGTH,
  VFSAR_INDEX_ENTRY_BYTE_LENGTH,
  VFSAR_KIND_DIRECTORY,
  VFSAR_KIND_FILE,
  VFSAR_MAGIC,
} from "ttunlov:archive/_vfsar/format";
import { ARCHIVE_ENTRY_KIND, ArchiveError } from "ttunlov:archive/types";
import { BYTE_ORDERS, writeBigUint64, writeUint32 } from "ttunlov:encoding/binary";
import { encodeText as encodeUTF8Text } from "ttunlov:encoding/utf8";
import { normalizeArchivePath } from "ttunlov:archive/values";
import { readStreamBytes } from "ttunlov:bytes/buffer";

type InputEntryIterator = Iterator<VFSARInputEntry> | AsyncIterator<VFSARInputEntry>;

function isUint8Array(value: unknown): value is Readonly<Uint8Array> {
  return value instanceof Uint8Array;
}

async function prepareEntries(
  entries: Readonly<Iterable<VFSARInputEntry>> | Readonly<AsyncIterable<VFSARInputEntry>>,
  allowStreamingPayloads: boolean,
): Promise<readonly PreparedPackEntry[]> {
  const prepared: PreparedPackEntry[] = [];
  const seenPaths = new Set<string>();
  const iterator: InputEntryIterator =
    Symbol.asyncIterator in entries ? entries[Symbol.asyncIterator]() : entries[Symbol.iterator]();

  async function prepareNextEntry(): Promise<void> {
    const step = await iterator.next();
    if (step.done === true) {
      return;
    }

    const entry = step.value;
    const normalizedPath = normalizeArchivePath(entry.path, false);
    if (seenPaths.has(normalizedPath)) {
      throw new ArchiveError(`Duplicate archive entry path '${normalizedPath}'`, {
        code: "DuplicatePath",
        path: normalizedPath,
      });
    }
    seenPaths.add(normalizedPath);
    const pathBytes = encodeUTF8Text(normalizedPath);

    let kind: VFSAREntryKind;
    let payloadBytes: Readonly<Uint8Array> | null = null;
    let payloadStream: ReadableStream<Uint8Array> | null = null;
    let payloadLength = 0;

    if (entry.kind === ARCHIVE_ENTRY_KIND.directory) {
      kind = ARCHIVE_ENTRY_KIND.directory;
    } else if (entry.kind === ARCHIVE_ENTRY_KIND.file) {
      kind = ARCHIVE_ENTRY_KIND.file;
      const content = entry.content;
      if (typeof content === "string") {
        payloadBytes = encodeUTF8Text(content);
        payloadLength = payloadBytes.byteLength;
      } else if (isUint8Array(content)) {
        payloadBytes = content;
        payloadLength = content.byteLength;
      } else if (allowStreamingPayloads && entry.sizeBytes !== undefined) {
        if (!Number.isSafeInteger(entry.sizeBytes) || entry.sizeBytes < 0) {
          throw new ArchiveError(`Invalid sizeBytes hint for '${normalizedPath}'`, {
            code: "InvalidSize",
            path: normalizedPath,
          });
        }
        payloadStream = content;
        payloadLength = entry.sizeBytes;
      } else {
        payloadBytes = await readStreamBytes(content);
        payloadLength = payloadBytes.byteLength;
      }
    } else {
      throw new ArchiveError(`Unsupported VFSAR entry kind for '${normalizedPath}'`, {
        code: "UnsupportedEntryKind",
        path: normalizedPath,
      });
    }

    prepared.push({
      path: normalizedPath,
      pathBytes,
      kind,
      payloadBytes,
      payloadStream,
      payloadLength,
    });

    await prepareNextEntry();
  }

  let isFinished = false;
  try {
    await prepareNextEntry();
    isFinished = true;
  } finally {
    if (!isFinished && typeof iterator.return === "function") {
      await iterator.return();
    }
  }

  if (prepared.length > MAX_UINT32) {
    throw new ArchiveError(
      `VFSAR archive contains ${prepared.length} entries, exceeding u32 maximum`,
      { code: "TooManyEntries" },
    );
  }

  prepared.sort((left, right) => compareByteArrays(left.pathBytes, right.pathBytes));
  return prepared;
}

function buildArchivePrefix(sortedEntries: readonly PreparedPackEntry[]): {
  readonly prefixBytes: Uint8Array;
  readonly totalByteLength: number;
} {
  let stringTableLength = 0;
  const pathOffsets: number[] = [];
  for (let index = 0; index < sortedEntries.length; index += 1) {
    const entry = sortedEntries[index];
    if (entry === undefined) {
      continue;
    }
    pathOffsets.push(stringTableLength);
    stringTableLength += entry.pathBytes.byteLength;
  }

  const paddedStringTableLength = alignUpEight(stringTableLength);
  const indexOffset = VFSAR_HEADER_BYTE_LENGTH + paddedStringTableLength;
  const indexByteLength = sortedEntries.length * VFSAR_INDEX_ENTRY_BYTE_LENGTH;
  const payloadRegionStart = alignUpEight(indexOffset + indexByteLength);

  const prefixBytes = new Uint8Array(new ArrayBuffer(payloadRegionStart));

  prefixBytes.set(VFSAR_MAGIC, 0);
  writeUint32(prefixBytes, 8, sortedEntries.length, BYTE_ORDERS.littleEndian);
  writeUint32(prefixBytes, 12, 0, BYTE_ORDERS.littleEndian);
  writeBigUint64(prefixBytes, 16, BigInt(VFSAR_HEADER_BYTE_LENGTH), BYTE_ORDERS.littleEndian);
  writeBigUint64(prefixBytes, 24, BigInt(stringTableLength), BYTE_ORDERS.littleEndian);

  let stringCursor = VFSAR_HEADER_BYTE_LENGTH;
  for (let index = 0; index < sortedEntries.length; index += 1) {
    const entry = sortedEntries[index];
    if (entry === undefined) {
      continue;
    }
    const pathBytes = entry.pathBytes;
    prefixBytes.set(pathBytes, stringCursor);
    stringCursor += pathBytes.byteLength;
  }

  let nextPayloadOffset = payloadRegionStart;
  for (let index = 0; index < sortedEntries.length; index += 1) {
    const entry = sortedEntries[index];
    if (entry === undefined) {
      continue;
    }
    const recordOffset = indexOffset + index * VFSAR_INDEX_ENTRY_BYTE_LENGTH;
    const isFile = entry.kind === ARCHIVE_ENTRY_KIND.file;
    const kindCode = isFile ? VFSAR_KIND_FILE : VFSAR_KIND_DIRECTORY;
    const payloadOffset = isFile ? nextPayloadOffset : 0;
    const payloadLength = isFile ? entry.payloadLength : 0;
    if (isFile) {
      nextPayloadOffset = alignUpEight(nextPayloadOffset + payloadLength);
    }

    writeUint32(prefixBytes, recordOffset, kindCode, BYTE_ORDERS.littleEndian);
    writeUint32(prefixBytes, recordOffset + 4, 0, BYTE_ORDERS.littleEndian);
    writeBigUint64(
      prefixBytes,
      recordOffset + 8,
      BigInt(pathOffsets[index] ?? 0),
      BYTE_ORDERS.littleEndian,
    );
    writeBigUint64(
      prefixBytes,
      recordOffset + 16,
      BigInt(entry.pathBytes.byteLength),
      BYTE_ORDERS.littleEndian,
    );
    writeBigUint64(prefixBytes, recordOffset + 24, BigInt(payloadOffset), BYTE_ORDERS.littleEndian);
    writeBigUint64(prefixBytes, recordOffset + 32, BigInt(payloadLength), BYTE_ORDERS.littleEndian);
  }

  return {
    prefixBytes,
    totalByteLength: nextPayloadOffset,
  };
}

/**
 * Packs entries into a deterministic, 8-byte-aligned VFSAR v1 archive buffer.
 *
 * Entries are sorted by UTF-8 byte order of their normalized slash-separated path.
 * Stream-backed file entries are drained automatically before emitting the
 * final buffer.
 *
 * @param entries Iterable or async iterable of `VFSARInputEntry` values to pack.
 * @returns Promise resolving to the complete VFSAR v1 archive bytes.
 * @throws `ArchiveError` When any path is invalid or duplicated, or when entry count exceeds `u32` maximum.
 *
 * @example
 * ```ts
 * import { ARCHIVE_ENTRY_KIND } from "ttunlov:archive/types";
 * import { pack } from "ttunlov:archive/vfsar";
 *
 * const archiveBytes = await pack([
 *   { path: "assets", kind: ARCHIVE_ENTRY_KIND.directory },
 *   { path: "assets/hello.txt", kind: ARCHIVE_ENTRY_KIND.file, content: "Hello!" },
 * ]);
 * console.log(archiveBytes.byteLength);
 * ```
 */
export async function pack(
  entries: Readonly<Iterable<VFSARInputEntry>> | Readonly<AsyncIterable<VFSARInputEntry>>,
): Promise<Uint8Array> {
  const sortedEntries = await prepareEntries(entries, false);
  const { prefixBytes, totalByteLength } = buildArchivePrefix(sortedEntries);
  const archiveBytes = new Uint8Array(new ArrayBuffer(totalByteLength));
  archiveBytes.set(prefixBytes, 0);

  let writeOffset = prefixBytes.byteLength;
  for (let index = 0; index < sortedEntries.length; index += 1) {
    const entry = sortedEntries[index];
    if (
      entry !== undefined &&
      entry.kind === ARCHIVE_ENTRY_KIND.file &&
      entry.payloadBytes !== null
    ) {
      archiveBytes.set(entry.payloadBytes, writeOffset);
      writeOffset = alignUpEight(writeOffset + entry.payloadBytes.byteLength);
    }
  }
  return archiveBytes;
}

async function streamFileEntryPayload(
  entry: PreparedPackEntry,
  payloadStream: ReadableStream<Uint8Array>,
  controller: ReadableStreamDefaultController<Uint8Array>,
): Promise<void> {
  let streamedBytes = 0;
  for await (const chunk of payloadStream) {
    if (chunk.byteLength === 0) {
      continue;
    }
    streamedBytes += chunk.byteLength;
    if (streamedBytes > entry.payloadLength) {
      throw new ArchiveError(
        `Stream payload for '${entry.path}' exceeded declared sizeBytes (${entry.payloadLength})`,
        { code: "SizeMismatch", path: entry.path },
      );
    }
    controller.enqueue(chunk);
  }
  if (streamedBytes !== entry.payloadLength) {
    throw new ArchiveError(
      `Stream payload for '${entry.path}' produced ${streamedBytes} bytes, expected ${entry.payloadLength}`,
      { code: "SizeMismatch", path: entry.path },
    );
  }
}

async function enqueuePreparedEntries(
  entries: readonly PreparedPackEntry[],
  controller: ReadableStreamDefaultController<Uint8Array>,
  index: number,
): Promise<void> {
  const entry = entries[index];
  if (entry === undefined) {
    return;
  }
  if (entry.kind === ARCHIVE_ENTRY_KIND.file) {
    if (entry.payloadBytes !== null) {
      for (
        let chunkOffset = 0;
        chunkOffset < entry.payloadBytes.byteLength;
        chunkOffset += DEFAULT_STREAM_CHUNK_BYTES
      ) {
        const chunkEnd = Math.min(
          chunkOffset + DEFAULT_STREAM_CHUNK_BYTES,
          entry.payloadBytes.byteLength,
        );
        controller.enqueue(entry.payloadBytes.subarray(chunkOffset, chunkEnd));
      }
    } else if (entry.payloadStream !== null) {
      await streamFileEntryPayload(entry, entry.payloadStream, controller);
    }

    const remainder = entry.payloadLength % ALIGNMENT_BYTES;
    if (remainder !== 0) {
      controller.enqueue(new Uint8Array(ALIGNMENT_BYTES - remainder));
    }
  }
  await enqueuePreparedEntries(entries, controller, index + 1);
}

/**
 * Packs entries into a deterministic, 8-byte-aligned VFSAR v1 archive exposed
 * as a `ReadableStream<Uint8Array>`.
 *
 * When a file entry provides a `ReadableStream<Uint8Array>` alongside an exact
 * `sizeBytes` hint, its payload is streamed directly without buffering the
 * file in memory.
 *
 * @param entries Iterable or async iterable of `VFSARInputEntry` values to pack.
 * @returns `ReadableStream<Uint8Array>` emitting the serialized VFSAR v1 archive.
 * @throws `ArchiveError` Emitted on the stream when paths are invalid/duplicated or a hinted stream length mismatches `sizeBytes`.
 *
 * @example
 * ```ts
 * import { ARCHIVE_ENTRY_KIND } from "ttunlov:archive/types";
 * import { packStream } from "ttunlov:archive/vfsar";
 * import { readStreamBytes } from "ttunlov:bytes/buffer";
 *
 * const stream = packStream([
 *   { path: "hello.txt", kind: ARCHIVE_ENTRY_KIND.file, content: "Hello stream" },
 * ]);
 * const bytes = await readStreamBytes(stream);
 * console.log(bytes.byteLength);
 * ```
 */
export function packStream(
  entries: Readonly<Iterable<VFSARInputEntry>> | Readonly<AsyncIterable<VFSARInputEntry>>,
): ReadableStream<Uint8Array> {
  return new ReadableStream<Uint8Array>({
    async start(controller): Promise<void> {
      const sortedEntries = await prepareEntries(entries, true);
      const { prefixBytes } = buildArchivePrefix(sortedEntries);
      controller.enqueue(prefixBytes);
      await enqueuePreparedEntries(sortedEntries, controller, 0);
      controller.close();
    },
  });
}

/**
 * Recursively walks `directoryPath` and packs all matching files and
 * directories into a deterministic VFSAR v1 archive buffer.
 *
 * @param directoryPath Root directory whose contents will be packed.
 * @param options Optional traversal, filtering, and cancellation controls.
 * @returns Promise resolving to the packed VFSAR v1 archive bytes.
 * @supports native
 *
 * @example
 * ```ts
 * import { packDirectory } from "ttunlov:archive/vfsar";
 *
 * const archiveBytes = await packDirectory("./assets", {
 *   followSymlinks: false,
 * });
 * console.log(archiveBytes.byteLength);
 * ```
 */
export async function packDirectory(
  directoryPath: string,
  options?: PackDirectoryOptions,
): Promise<Uint8Array> {
  const entries = await collectDirectoryBufferedEntries(directoryPath, options);
  return pack(entries);
}

/**
 * Recursively walks `directoryPath` and streams all matching files and
 * directories into a deterministic VFSAR v1 byte stream without buffering
 * file payloads in memory.
 *
 * @param directoryPath Root directory whose contents will be packed.
 * @param options Optional traversal, filtering, and cancellation controls.
 * @returns `ReadableStream<Uint8Array>` yielding the VFSAR v1 archive bytes.
 * @supports native
 *
 * @example
 * ```ts
 * import { packDirectoryStream } from "ttunlov:archive/vfsar";
 * import { readStreamBytes } from "ttunlov:bytes/buffer";
 *
 * const stream = packDirectoryStream("./assets");
 * const archiveBytes = await readStreamBytes(stream);
 * console.log(archiveBytes.byteLength);
 * ```
 */
export function packDirectoryStream(
  directoryPath: string,
  options?: PackDirectoryOptions,
): ReadableStream<Uint8Array> {
  return packStream(collectDirectoryStreamEntries(directoryPath, options));
}
