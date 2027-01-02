/**
 * Binary layout constants, public types, and header or index parsing for VFSAR v1.
 *
 * @module ttunlov:archive/_vfsar/format
 * @internal
 */
import type { ArchiveDirectoryInput, ArchiveEntry, ArchiveFileInput } from "ttunlov:archive/types";
import { ARCHIVE_ENTRY_KIND, ArchiveError } from "ttunlov:archive/types";
import { extractArchiveEntryName } from "ttunlov:archive/values";
import { BYTE_ORDERS, readBigUint64, readUint32 } from "ttunlov:encoding/binary";
import { decodeBytes as decodeUTF8Bytes } from "ttunlov:encoding/utf8";

export const VFSAR_MAGIC: Uint8Array = new Uint8Array([
  0x56, 0x46, 0x53, 0x41, 0x52, 0x00, 0x01, 0x00,
]);
export const VFSAR_HEADER_BYTE_LENGTH: number = 32;
export const VFSAR_INDEX_ENTRY_BYTE_LENGTH: number = 40;
export const VFSAR_KIND_FILE: number = 0;
export const VFSAR_KIND_DIRECTORY: number = 1;
export const ALIGNMENT_BYTES: number = 8;
export const MAX_UINT32: number = 0xffff_ffff;
export const DEFAULT_STREAM_CHUNK_BYTES: number = 65_536;

/**
 * Entry kinds supported by the VFSAR v1 binary format (`"file"` or
 * `"directory"`).
 *
 * @example
 * ```ts
 * import type { VFSAREntryKind } from "ttunlov:archive/vfsar";
 * import { ARCHIVE_ENTRY_KIND } from "ttunlov:archive/types";
 *
 * const kind: VFSAREntryKind = ARCHIVE_ENTRY_KIND.file;
 * console.log(kind);
 * ```
 */
export type VFSAREntryKind = typeof ARCHIVE_ENTRY_KIND.file | typeof ARCHIVE_ENTRY_KIND.directory;

/**
 * Input entry descriptor accepted by `pack()` and `packStream()` for VFSAR v1
 * archives.
 *
 * @example
 * ```ts
 * import type { VFSARInputEntry } from "ttunlov:archive/vfsar";
 * import { ARCHIVE_ENTRY_KIND } from "ttunlov:archive/types";
 *
 * const entries: readonly VFSARInputEntry[] = [
 *   { path: "assets", kind: ARCHIVE_ENTRY_KIND.directory },
 *   { path: "assets/hello.txt", kind: ARCHIVE_ENTRY_KIND.file, content: "Hello" },
 * ];
 * console.log(entries.length);
 * ```
 */
export type VFSARInputEntry = ArchiveFileInput | ArchiveDirectoryInput;

/**
 * Read-only entry inside a VFSAR v1 archive.
 *
 * @example
 * ```ts
 * import type { VFSAREntry } from "ttunlov:archive/vfsar";
 * import { ARCHIVE_ENTRY_KIND } from "ttunlov:archive/types";
 * import { open, pack } from "ttunlov:archive/vfsar";
 *
 * const bytes = await pack([
 *   { path: "hello.txt", kind: ARCHIVE_ENTRY_KIND.file, content: "Hello" },
 * ]);
 * const archive = await open(bytes);
 * const entry: VFSAREntry | undefined = archive.get("hello.txt");
 * console.log(entry?.sizeBytes, entry?.payloadOffset);
 * ```
 */
export interface VFSAREntry extends ArchiveEntry {
  /** Entry kind (`"file"` or `"directory"`). */
  readonly kind: VFSAREntryKind;
  /** Absolute 8-byte-aligned payload offset in the archive (`0` for directories). */
  readonly payloadOffset: number;
}

export interface ParsedIndexRecord {
  readonly kind: VFSAREntryKind;
  readonly name: string;
  readonly path: string;
  readonly pathBytes: Readonly<Uint8Array>;
  readonly payloadLength: number;
  readonly payloadOffset: number;
}

export interface PreparedPackEntry {
  readonly kind: VFSAREntryKind;
  readonly path: string;
  readonly pathBytes: Readonly<Uint8Array>;
  readonly payloadBytes: Readonly<Uint8Array> | null;
  readonly payloadLength: number;
  readonly payloadStream: ReadableStream<Uint8Array> | null;
}

export interface VFSARHeader {
  readonly entryCount: number;
  readonly indexByteLength: number;
  readonly indexOffset: number;
  readonly stringTableLength: number;
  readonly stringTableOffset: number;
}

export interface SectionBounds {
  readonly indexEnd: number;
  readonly stringTableEnd: number;
}

export function alignUpEight(offset: number): number {
  const remainder = offset % ALIGNMENT_BYTES;
  if (remainder === 0) {
    return offset;
  }
  return offset + (ALIGNMENT_BYTES - remainder);
}

export function compareByteArrays(left: Readonly<Uint8Array>, right: Readonly<Uint8Array>): number {
  const minLength = Math.min(left.byteLength, right.byteLength);
  for (let index = 0; index < minLength; index += 1) {
    const difference = (left[index] ?? 0) - (right[index] ?? 0);
    if (difference !== 0) {
      return difference;
    }
  }
  return left.byteLength - right.byteLength;
}

function readUint64AsSafeNumber(
  bytes: Readonly<Uint8Array>,
  byteOffset: number,
  fieldName: string,
): number {
  const rawValue = readBigUint64(bytes, byteOffset, BYTE_ORDERS.littleEndian);
  if (rawValue > BigInt(Number.MAX_SAFE_INTEGER)) {
    throw new ArchiveError(`VFSAR ${fieldName} exceeds maximum safe integer`, {
      code: "InvalidArchive",
    });
  }
  return Number(rawValue);
}

export function parseHeader(headerBytes: Readonly<Uint8Array>): VFSARHeader {
  if (headerBytes.byteLength < VFSAR_HEADER_BYTE_LENGTH) {
    throw new ArchiveError("VFSAR archive is shorter than 32-byte header", {
      code: "InvalidArchive",
    });
  }
  for (let index = 0; index < VFSAR_MAGIC.byteLength; index += 1) {
    if (headerBytes[index] !== VFSAR_MAGIC[index]) {
      throw new ArchiveError("Invalid VFSAR archive magic header", {
        code: "InvalidArchive",
      });
    }
  }
  const entryCount = readUint32(headerBytes, 8, BYTE_ORDERS.littleEndian);
  const stringTableOffset = readUint64AsSafeNumber(headerBytes, 16, "string table offset");
  const stringTableLength = readUint64AsSafeNumber(headerBytes, 24, "string table length");
  if (stringTableOffset < VFSAR_HEADER_BYTE_LENGTH) {
    throw new ArchiveError("VFSAR string table offset overlaps header", {
      code: "InvalidArchive",
    });
  }
  const stringTableEnd = stringTableOffset + stringTableLength;
  if (!Number.isSafeInteger(stringTableEnd)) {
    throw new ArchiveError("VFSAR string table bounds overflow", {
      code: "InvalidArchive",
    });
  }
  const indexOffset = alignUpEight(stringTableEnd);
  const indexByteLength = entryCount * VFSAR_INDEX_ENTRY_BYTE_LENGTH;
  if (!Number.isSafeInteger(indexOffset + indexByteLength)) {
    throw new ArchiveError("VFSAR directory index bounds overflow", {
      code: "InvalidArchive",
    });
  }
  return {
    entryCount,
    stringTableOffset,
    stringTableLength,
    indexOffset,
    indexByteLength,
  };
}

export function parseIndexRecords(
  entryCount: number,
  stringTableBytes: Readonly<Uint8Array>,
  indexBytes: Readonly<Uint8Array>,
  totalArchiveByteLength: number | null,
): readonly ParsedIndexRecord[] {
  const records: ParsedIndexRecord[] = [];
  for (let entryIndex = 0; entryIndex < entryCount; entryIndex += 1) {
    const recordOffset = entryIndex * VFSAR_INDEX_ENTRY_BYTE_LENGTH;
    const rawKind = readUint32(indexBytes, recordOffset, BYTE_ORDERS.littleEndian);
    let kind: VFSAREntryKind;
    if (rawKind === VFSAR_KIND_FILE) {
      kind = ARCHIVE_ENTRY_KIND.file;
    } else if (rawKind === VFSAR_KIND_DIRECTORY) {
      kind = ARCHIVE_ENTRY_KIND.directory;
    } else {
      throw new ArchiveError(`Invalid VFSAR entry kind discriminant ${rawKind}`, {
        code: "InvalidArchive",
      });
    }
    const pathOffset = readUint64AsSafeNumber(indexBytes, recordOffset + 8, "path offset");
    const pathLength = readUint64AsSafeNumber(indexBytes, recordOffset + 16, "path length");
    if (pathOffset + pathLength > stringTableBytes.byteLength) {
      throw new ArchiveError("VFSAR entry path extends past string table", {
        code: "InvalidArchive",
      });
    }
    const pathBytes = stringTableBytes.subarray(pathOffset, pathOffset + pathLength);
    let path: string;
    try {
      path = decodeUTF8Bytes(pathBytes);
    } catch (error: unknown) {
      throw new ArchiveError("VFSAR entry path is not valid UTF-8", {
        code: "InvalidArchive",
        cause: error,
      });
    }
    const payloadOffset = readUint64AsSafeNumber(indexBytes, recordOffset + 24, "payload offset");
    const payloadLength = readUint64AsSafeNumber(indexBytes, recordOffset + 32, "payload length");
    if (
      kind === ARCHIVE_ENTRY_KIND.file &&
      totalArchiveByteLength !== null &&
      payloadOffset + payloadLength > totalArchiveByteLength
    ) {
      throw new ArchiveError(`VFSAR payload for '${path}' extends past end of archive`, {
        code: "InvalidArchive",
        path,
      });
    }
    records.push({
      path,
      pathBytes,
      name: extractArchiveEntryName(path),
      kind,
      payloadOffset,
      payloadLength,
    });
  }
  return records;
}

export function assertSectionBounds(header: VFSARHeader, totalByteLength: number): SectionBounds {
  const stringTableEnd = header.stringTableOffset + header.stringTableLength;
  if (stringTableEnd > totalByteLength) {
    throw new ArchiveError("VFSAR string table extends past end of archive", {
      code: "InvalidArchive",
    });
  }
  const indexEnd = header.indexOffset + header.indexByteLength;
  if (indexEnd > totalByteLength) {
    throw new ArchiveError("VFSAR directory index extends past end of archive", {
      code: "InvalidArchive",
    });
  }
  return { stringTableEnd, indexEnd };
}

export function assertPayloadBounds(record: ParsedIndexRecord, totalByteLength: number): number {
  const endOffset = record.payloadOffset + record.payloadLength;
  if (endOffset > totalByteLength) {
    throw new ArchiveError(`VFSAR payload for '${record.path}' extends past end of archive`, {
      code: "InvalidArchive",
      path: record.path,
    });
  }
  return endOffset;
}
