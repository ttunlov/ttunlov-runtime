/**
 * Buffered and streaming packers for deterministic VFSAR v1 archives.
 *
 * @module
 * @internal
 */
import type {
  PreparedPackEntry,
  VFSAREntryKind,
  VFSARInputEntry,
} from "ttunlov:archives/_vfsar/format";
import type { PackDirectoryOptions } from "ttunlov:archives/types";
import {
  collectDirectoryBufferedEntries,
  collectDirectoryStreamEntries,
} from "ttunlov:archives/_directory";
import {
  ALIGNMENT_BYTES,
  alignUpEight,
  compareByteArrays,
  DEFAULT_STREAM_CHUNK_BYTES,
  MAX_UINT32,
  utf8Encoder,
  VFSAR_HEADER_BYTE_LENGTH,
  VFSAR_INDEX_ENTRY_BYTE_LENGTH,
  VFSAR_KIND_DIRECTORY,
  VFSAR_KIND_FILE,
  VFSAR_MAGIC,
} from "ttunlov:archives/_vfsar/format";
import { ARCHIVE_ENTRY_KIND, ArchiveError } from "ttunlov:archives/types";
import { normalizeArchivePath } from "ttunlov:archives/values";
import { readStreamBytes } from "ttunlov:bytes/buffer";

type InputEntryIterator = Iterator<VFSARInputEntry> | AsyncIterator<VFSARInputEntry>;

interface PrepareEntriesState {
  readonly allowStreamingPayloads: boolean;
  readonly iterator: InputEntryIterator;
  readonly prepared: PreparedPackEntry[];
  readonly seenPaths: Set<string>;
}

async function prepareNextEntry(state: PrepareEntriesState): Promise<void> {
  const step = await state.iterator.next();
  if (step.done === true) {
    return;
  }

  const entry = step.value;
  const normalizedPath = normalizeArchivePath(entry.path, false);
  if (state.seenPaths.has(normalizedPath)) {
    throw new ArchiveError(`Duplicate archive entry path '${normalizedPath}'`, {
      code: "DuplicatePath",
      path: normalizedPath,
    });
  }
  state.seenPaths.add(normalizedPath);
  const pathBytes = utf8Encoder.encode(normalizedPath);

  let kind: VFSAREntryKind;
  let payloadBytes: Uint8Array | null = null;
  let payloadStream: ReadableStream<Uint8Array> | null = null;
  let payloadLength = 0;

  if (entry.kind === ARCHIVE_ENTRY_KIND.directory) {
    kind = ARCHIVE_ENTRY_KIND.directory;
  } else if (entry.kind === ARCHIVE_ENTRY_KIND.file) {
    kind = ARCHIVE_ENTRY_KIND.file;
    const content = entry.content;
    if (typeof content === "string") {
      payloadBytes = utf8Encoder.encode(content);
      payloadLength = payloadBytes.byteLength;
    } else if (content instanceof Uint8Array) {
      payloadBytes = content;
      payloadLength = content.byteLength;
    } else if (state.allowStreamingPayloads && entry.sizeBytes !== undefined) {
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

  state.prepared.push({
    path: normalizedPath,
    pathBytes,
    kind,
    payloadBytes,
    payloadStream,
    payloadLength,
  });

  await prepareNextEntry(state);
}

async function prepareEntries(
  entries: Iterable<VFSARInputEntry> | AsyncIterable<VFSARInputEntry>,
  allowStreamingPayloads: boolean,
): Promise<readonly PreparedPackEntry[]> {
  const prepared: PreparedPackEntry[] = [];
  const seenPaths = new Set<string>();
  const iterator: InputEntryIterator =
    Symbol.asyncIterator in entries ? entries[Symbol.asyncIterator]() : entries[Symbol.iterator]();
  const state: PrepareEntriesState = {
    allowStreamingPayloads,
    iterator,
    prepared,
    seenPaths,
  };

  let isFinished = false;
  try {
    await prepareNextEntry(state);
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
  readonly prefixBytes: Uint8Array<ArrayBuffer>;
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
  const view = new DataView(prefixBytes.buffer);

  prefixBytes.set(VFSAR_MAGIC, 0);
  view.setUint32(8, sortedEntries.length, true);
  view.setUint32(12, 0, true);
  view.setBigUint64(16, BigInt(VFSAR_HEADER_BYTE_LENGTH), true);
  view.setBigUint64(24, BigInt(stringTableLength), true);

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

    view.setUint32(recordOffset, kindCode, true);
    view.setUint32(recordOffset + 4, 0, true);
    view.setBigUint64(recordOffset + 8, BigInt(pathOffsets[index] ?? 0), true);
    view.setBigUint64(recordOffset + 16, BigInt(entry.pathBytes.byteLength), true);
    view.setBigUint64(recordOffset + 24, BigInt(payloadOffset), true);
    view.setBigUint64(recordOffset + 32, BigInt(payloadLength), true);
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
 * import { ARCHIVE_ENTRY_KIND } from "ttunlov:archives/types";
 * import { pack } from "ttunlov:archives/vfsar";
 *
 * const archiveBytes = await pack([
 *   { path: "assets", kind: ARCHIVE_ENTRY_KIND.directory },
 *   { path: "assets/hello.txt", kind: ARCHIVE_ENTRY_KIND.file, content: "Hello!" },
 * ]);
 * console.log(archiveBytes.byteLength);
 * ```
 */
export async function pack(
  entries: Iterable<VFSARInputEntry> | AsyncIterable<VFSARInputEntry>,
): Promise<Uint8Array<ArrayBuffer>> {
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
 * import { ARCHIVE_ENTRY_KIND } from "ttunlov:archives/types";
 * import { packStream } from "ttunlov:archives/vfsar";
 * import { readStreamBytes } from "ttunlov:bytes/buffer";
 *
 * const stream = packStream([
 *   { path: "hello.txt", kind: ARCHIVE_ENTRY_KIND.file, content: "Hello stream" },
 * ]);
 * const bytes = await readStreamBytes(stream);
 * console.log(bytes.byteLength);
 * ```
 */
interface PayloadStreamPipeContext {
  readonly controller: ReadableStreamDefaultController<Uint8Array>;
  readonly entry: PreparedPackEntry;
  readonly reader: ReadableStreamDefaultReader<Uint8Array>;
}

async function pipePayloadStreamChunks(
  context: PayloadStreamPipeContext,
  streamedBytes: number,
): Promise<number> {
  const step = await context.reader.read();
  if (step.done) {
    return streamedBytes;
  }
  let updatedStreamedBytes = streamedBytes;
  if (step.value !== undefined && step.value.byteLength > 0) {
    updatedStreamedBytes += step.value.byteLength;
    if (updatedStreamedBytes > context.entry.payloadLength) {
      throw new ArchiveError(
        `Stream payload for '${context.entry.path}' exceeded declared sizeBytes (${context.entry.payloadLength})`,
        { code: "SizeMismatch", path: context.entry.path },
      );
    }
    context.controller.enqueue(step.value);
  }
  return pipePayloadStreamChunks(context, updatedStreamedBytes);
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
      const reader = entry.payloadStream.getReader();
      let streamedBytes = 0;
      try {
        streamedBytes = await pipePayloadStreamChunks({ controller, entry, reader }, 0);
      } finally {
        reader.releaseLock();
      }
      if (streamedBytes !== entry.payloadLength) {
        throw new ArchiveError(
          `Stream payload for '${entry.path}' produced ${streamedBytes} bytes, expected ${entry.payloadLength}`,
          { code: "SizeMismatch", path: entry.path },
        );
      }
    }

    const remainder = entry.payloadLength % ALIGNMENT_BYTES;
    if (remainder !== 0) {
      controller.enqueue(new Uint8Array(ALIGNMENT_BYTES - remainder));
    }
  }
  await enqueuePreparedEntries(entries, controller, index + 1);
}

export function packStream(
  entries: Iterable<VFSARInputEntry> | AsyncIterable<VFSARInputEntry>,
): ReadableStream<Uint8Array> {
  return new ReadableStream<Uint8Array>({
    async start(controller): Promise<void> {
      try {
        const sortedEntries = await prepareEntries(entries, true);
        const { prefixBytes } = buildArchivePrefix(sortedEntries);
        controller.enqueue(prefixBytes);
        await enqueuePreparedEntries(sortedEntries, controller, 0);
        controller.close();
      } catch (error: unknown) {
        controller.error(error);
      }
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
 */
export async function packDirectory(
  directoryPath: string,
  options?: PackDirectoryOptions,
): Promise<Uint8Array<ArrayBuffer>> {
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
 */
export function packDirectoryStream(
  directoryPath: string,
  options?: PackDirectoryOptions,
): ReadableStream<Uint8Array> {
  return packStream(collectDirectoryStreamEntries(directoryPath, options));
}
