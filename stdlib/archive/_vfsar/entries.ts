/**
 * Read-only entry factories for directory, in-memory, and random-access VFSAR entries.
 *
 * @module ttunlov:archive/_vfsar/entries
 * @internal
 */
import type { ParsedIndexRecord, VFSAREntry } from "ttunlov:archive/_vfsar/format";
import type { RandomAccessSource } from "ttunlov:archive/types";
import { assertPayloadBounds, DEFAULT_STREAM_CHUNK_BYTES } from "ttunlov:archive/_vfsar/format";
import { ARCHIVE_ENTRY_KIND, ArchiveError } from "ttunlov:archive/types";
import { readExactAt } from "ttunlov:archive/values";
import { copyBytes } from "ttunlov:bytes/buffer";
import { decodeBytes as decodeUTF8Bytes } from "ttunlov:encoding/utf8";

function createDirectoryError(path: string): ArchiveError {
  return new ArchiveError(`Archive entry '${path}' is a directory`, {
    code: "TypeMismatch",
    path,
  });
}

export function createDirectoryEntry(record: ParsedIndexRecord): VFSAREntry {
  return {
    path: record.path,
    name: record.name,
    kind: ARCHIVE_ENTRY_KIND.directory,
    sizeBytes: 0,
    payloadOffset: 0,
    bytes(): Promise<Uint8Array> {
      return Promise.reject(createDirectoryError(record.path));
    },
    text(): Promise<string> {
      return Promise.reject(createDirectoryError(record.path));
    },
    stream(): ReadableStream<Uint8Array> {
      throw createDirectoryError(record.path);
    },
  };
}

export function createFileEntry(
  record: ParsedIndexRecord,
  readAllBytes: () => Promise<Uint8Array>,
  createStream: () => ReadableStream<Uint8Array>,
): VFSAREntry {
  return {
    path: record.path,
    name: record.name,
    kind: ARCHIVE_ENTRY_KIND.file,
    sizeBytes: record.payloadLength,
    payloadOffset: record.payloadOffset,
    bytes: readAllBytes,
    text(): Promise<string> {
      return readAllBytes().then((bytes) => decodeUTF8Bytes(bytes));
    },
    stream: createStream,
  };
}

export function createMemoryEntry(
  archiveBytes: Readonly<Uint8Array>,
  record: ParsedIndexRecord,
): VFSAREntry {
  if (record.kind !== ARCHIVE_ENTRY_KIND.file) {
    return createDirectoryEntry(record);
  }

  return createFileEntry(
    record,
    (): Promise<Uint8Array> => {
      try {
        const endOffset = assertPayloadBounds(record, archiveBytes.byteLength);
        return Promise.resolve(copyBytes(archiveBytes.subarray(record.payloadOffset, endOffset)));
      } catch (error: unknown) {
        return Promise.reject(
          error instanceof Error ? error : new Error(String(error), { cause: error }),
        );
      }
    },
    (): ReadableStream<Uint8Array> => {
      const endOffset = assertPayloadBounds(record, archiveBytes.byteLength);
      let cursor = record.payloadOffset;
      return new ReadableStream<Uint8Array>({
        pull(controller): void {
          if (cursor >= endOffset) {
            controller.close();
            return;
          }
          const chunkEnd = Math.min(cursor + DEFAULT_STREAM_CHUNK_BYTES, endOffset);
          const chunk = copyBytes(archiveBytes.subarray(cursor, chunkEnd));
          cursor = chunkEnd;
          controller.enqueue(chunk);
        },
      });
    },
  );
}

export function createRandomAccessEntry(
  source: Readonly<RandomAccessSource>,
  record: ParsedIndexRecord,
): VFSAREntry {
  if (record.kind !== ARCHIVE_ENTRY_KIND.file) {
    return createDirectoryEntry(record);
  }

  return createFileEntry(
    record,
    (): Promise<Uint8Array> => {
      try {
        assertPayloadBounds(record, source.byteLength);
        return readExactAt(source, record.payloadOffset, record.payloadLength);
      } catch (error: unknown) {
        return Promise.reject(
          error instanceof Error ? error : new Error(String(error), { cause: error }),
        );
      }
    },
    (): ReadableStream<Uint8Array> => {
      const endOffset = assertPayloadBounds(record, source.byteLength);
      let cursor = record.payloadOffset;
      return new ReadableStream<Uint8Array>({
        async pull(controller): Promise<void> {
          try {
            if (cursor >= endOffset) {
              controller.close();
              return;
            }
            const chunkLength = Math.min(DEFAULT_STREAM_CHUNK_BYTES, endOffset - cursor);
            const chunk = await readExactAt(source, cursor, chunkLength);
            cursor += chunk.byteLength;
            controller.enqueue(chunk);
          } catch (error: unknown) {
            controller.error(error);
          }
        },
      });
    },
  );
}
