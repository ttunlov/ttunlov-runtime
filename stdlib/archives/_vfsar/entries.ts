/**
 * Read-only entry factories for directory, in-memory, and random-access VFSAR entries.
 *
 * @module
 * @internal
 */
import type { ParsedIndexRecord, VFSAREntry } from "ttunlov:archives/_vfsar/format";
import type { RandomAccessSource } from "ttunlov:archives/types";
import {
  assertPayloadBounds,
  DEFAULT_STREAM_CHUNK_BYTES,
  utf8Decoder,
} from "ttunlov:archives/_vfsar/format";
import { ARCHIVE_ENTRY_KIND, ArchiveError } from "ttunlov:archives/types";
import { readExactAt } from "ttunlov:archives/values";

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
    bytes(): Promise<Uint8Array<ArrayBuffer>> {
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
  readAllBytes: () => Promise<Uint8Array<ArrayBuffer>>,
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
      return readAllBytes().then((bytes) => utf8Decoder.decode(bytes));
    },
    stream: createStream,
  };
}

export function createMemoryEntry(archiveBytes: Uint8Array, record: ParsedIndexRecord): VFSAREntry {
  if (record.kind !== ARCHIVE_ENTRY_KIND.file) {
    return createDirectoryEntry(record);
  }

  return createFileEntry(
    record,
    (): Promise<Uint8Array<ArrayBuffer>> => {
      try {
        const endOffset = assertPayloadBounds(record, archiveBytes.byteLength);
        const output = new Uint8Array(new ArrayBuffer(record.payloadLength));
        output.set(archiveBytes.subarray(record.payloadOffset, endOffset));
        return Promise.resolve(output);
      } catch (error: unknown) {
        return Promise.reject(error);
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
          const chunk = new Uint8Array(new ArrayBuffer(chunkEnd - cursor));
          chunk.set(archiveBytes.subarray(cursor, chunkEnd));
          cursor = chunkEnd;
          controller.enqueue(chunk);
        },
      });
    },
  );
}

export function createRandomAccessEntry(
  source: RandomAccessSource,
  record: ParsedIndexRecord,
): VFSAREntry {
  if (record.kind !== ARCHIVE_ENTRY_KIND.file) {
    return createDirectoryEntry(record);
  }

  return createFileEntry(
    record,
    (): Promise<Uint8Array<ArrayBuffer>> => {
      try {
        assertPayloadBounds(record, source.byteLength);
        return readExactAt(source, record.payloadOffset, record.payloadLength);
      } catch (error: unknown) {
        return Promise.reject(error);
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
