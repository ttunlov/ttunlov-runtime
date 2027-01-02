/**
 * POSIX USTAR, PAX extended header, and GNU tar framing codec for
 * `ttunlov:archive/tar`.
 *
 * @module ttunlov:archive/_tar/format
 * @internal
 */
import type {
  ArchiveDirectoryInput,
  ArchiveEntry,
  ArchiveEntryKind,
  ArchiveFileInput,
  ArchiveSymlinkInput,
} from "ttunlov:archive/types";
import { ArchiveError } from "ttunlov:archive/types";
import { concatBytes } from "ttunlov:bytes/buffer";
import {
  decodeBytes as decodeUTF8Bytes,
  encodeText as encodeUTF8Text,
} from "ttunlov:encoding/utf8";

export const TAR_BLOCK_BYTES = 512;
export const TAR_END_MARKER_BYTES = 1024;
export const TAR_MAXIMUM_EXTENSION_BYTES: number = 1024 * 1024;
export const TAR_DEFAULT_FILE_MODE = 0o644;
export const TAR_DEFAULT_DIRECTORY_MODE = 0o755;
export const TAR_DEFAULT_SYMLINK_MODE = 0o777;
export const TAR_DEFAULT_STREAM_CHUNK_BYTES: number = 64 * 1024;

export const TAR_TYPEFLAG_FILE = 0x30; // '0'
export const TAR_TYPEFLAG_OLD_FILE = 0x00; // '\0'
export const TAR_TYPEFLAG_HARDLINK = 0x31; // '1'
export const TAR_TYPEFLAG_SYMLINK = 0x32; // '2'
export const TAR_TYPEFLAG_DIRECTORY = 0x35; // '5'
export const TAR_TYPEFLAG_PAX_GLOBAL = 0x67; // 'g'
export const TAR_TYPEFLAG_PAX_LOCAL = 0x78; // 'x'
export const TAR_TYPEFLAG_GNU_LONGNAME = 0x4c; // 'L'
export const TAR_TYPEFLAG_GNU_LONGLINK = 0x4b; // 'K'

const USTAR_IDENTITY = new Uint8Array([0x75, 0x73, 0x74, 0x61, 0x72, 0x00, 0x30, 0x30]); // "ustar\000"
const GNU_IDENTITY = new Uint8Array([0x75, 0x73, 0x74, 0x61, 0x72, 0x20, 0x20, 0x00]); // "ustar  \0"
const MAX_OCTAL_7 = 0o7_777_777;
const MAX_OCTAL_11 = 0o77_777_777_777;

/**
 * Entry kinds supported by `ttunlov:archive/tar`.
 *
 * @example
 * ```ts
 * import type { TarEntryKind } from "ttunlov:archive/tar";
 * import { ARCHIVE_ENTRY_KIND } from "ttunlov:archive/types";
 *
 * const kind: TarEntryKind = ARCHIVE_ENTRY_KIND.symlink;
 * console.log(kind);
 * ```
 */
export type TarEntryKind = ArchiveEntryKind;

/**
 * Read-only view of a single entry yielded by `unpack()`.
 *
 * @example
 * ```ts
 * import type { TarEntry } from "ttunlov:archive/tar";
 * import { pack, unpack } from "ttunlov:archive/tar";
 * import { ARCHIVE_ENTRY_KIND } from "ttunlov:archive/types";
 *
 * const archive = await pack([
 *   { path: "hello.txt", kind: ARCHIVE_ENTRY_KIND.file, content: "hi" },
 * ]);
 * for await (const entry of unpack(archive)) {
 *   const typed: TarEntry = entry;
 *   console.log(typed.path, typed.mode.toString(8));
 * }
 * ```
 */
export interface TarEntry extends ArchiveEntry {
  /** Entry kind (`"file"`, `"directory"`, or `"symlink"`). */
  readonly kind: TarEntryKind;
  /** POSIX permission bits (for example `0o644` or `0o755`). */
  readonly mode: number;
  /** Last modification timestamp stored in the archive. */
  readonly mtime: Date;
  /** Link target path when `kind` is `"symlink"`. */
  readonly target?: string;
}

/**
 * Input descriptor for a regular file entry packed into a TAR archive.
 *
 * @example
 * ```ts
 * import type { TarFileInput } from "ttunlov:archive/tar";
 * import { ARCHIVE_ENTRY_KIND } from "ttunlov:archive/types";
 *
 * const entry: TarFileInput = {
 *   path: "bin/run.sh",
 *   kind: ARCHIVE_ENTRY_KIND.file,
 *   content: "#!/bin/sh\necho hi\n",
 *   mode: 0o755,
 * };
 * console.log(entry.mode);
 * ```
 */
export interface TarFileInput extends ArchiveFileInput {
  /** Optional POSIX permission bits (defaults to `0o644`). */
  readonly mode?: number;
  /** Optional modification time (defaults to Unix epoch `0` for deterministic output). */
  readonly mtime?: Date;
}

/**
 * Input descriptor for a directory entry packed into a TAR archive.
 *
 * @example
 * ```ts
 * import type { TarDirectoryInput } from "ttunlov:archive/tar";
 * import { ARCHIVE_ENTRY_KIND } from "ttunlov:archive/types";
 *
 * const entry: TarDirectoryInput = {
 *   path: "assets",
 *   kind: ARCHIVE_ENTRY_KIND.directory,
 *   mode: 0o755,
 * };
 * console.log(entry.path);
 * ```
 */
export interface TarDirectoryInput extends ArchiveDirectoryInput {
  /** Optional POSIX permission bits (defaults to `0o755`). */
  readonly mode?: number;
  /** Optional modification time (defaults to Unix epoch `0` for deterministic output). */
  readonly mtime?: Date;
}

/**
 * Input descriptor for a symbolic link entry packed into a TAR archive.
 *
 * @example
 * ```ts
 * import type { TarSymlinkInput } from "ttunlov:archive/tar";
 * import { ARCHIVE_ENTRY_KIND } from "ttunlov:archive/types";
 *
 * const entry: TarSymlinkInput = {
 *   path: "current",
 *   kind: ARCHIVE_ENTRY_KIND.symlink,
 *   target: "releases/v1",
 * };
 * console.log(entry.target);
 * ```
 */
export interface TarSymlinkInput extends ArchiveSymlinkInput {
  /** Optional POSIX permission bits (defaults to `0o777`). */
  readonly mode?: number;
  /** Optional modification time (defaults to Unix epoch `0` for deterministic output). */
  readonly mtime?: Date;
}

/**
 * Input entry union accepted by `pack()` and `packStream()`.
 *
 * @example
 * ```ts
 * import type { TarInputEntry } from "ttunlov:archive/tar";
 * import { ARCHIVE_ENTRY_KIND } from "ttunlov:archive/types";
 *
 * const entries: readonly TarInputEntry[] = [
 *   { path: "hello.txt", kind: ARCHIVE_ENTRY_KIND.file, content: "world" },
 * ];
 * console.log(entries.length);
 * ```
 */
export type TarInputEntry = TarFileInput | TarDirectoryInput | TarSymlinkInput;

export interface ParsedTarHeader {
  readonly isGnuFormat: boolean;
  readonly linkName: string;
  readonly mode: number;
  readonly mtimeSeconds: number;
  readonly name: string;
  readonly prefix: string;
  readonly sizeBytes: number;
  readonly typeFlag: number;
}

export interface PaxAttributes {
  linkPath?: string;
  mtimeSeconds?: number;
  path?: string;
  sizeBytes?: number;
}

export function isZeroBlock(block: Readonly<Uint8Array>): boolean {
  for (let index = 0; index < block.byteLength; index += 1) {
    if (block[index] !== 0) {
      return false;
    }
  }
  return true;
}

export function computePaddingBytes(sizeBytes: number): number {
  const remainder = sizeBytes % TAR_BLOCK_BYTES;
  return remainder === 0 ? 0 : TAR_BLOCK_BYTES - remainder;
}

function bytesEqual(left: Readonly<Uint8Array>, right: Readonly<Uint8Array>): boolean {
  if (left.byteLength !== right.byteLength) {
    return false;
  }
  for (let index = 0; index < left.byteLength; index += 1) {
    if (left[index] !== right[index]) {
      return false;
    }
  }
  return true;
}

function decodeCString(slice: Readonly<Uint8Array>): string {
  let end = slice.byteLength;
  for (let index = 0; index < slice.byteLength; index += 1) {
    if (slice[index] === 0) {
      end = index;
      break;
    }
  }
  return decodeUTF8Bytes(slice.subarray(0, end));
}

function parseTarNumber(field: Readonly<Uint8Array>, fieldName: string): number {
  const firstByte = field[0] ?? 0;
  // GNU base-256 extension: high bit set (0x80 positive, 0xff negative two's complement).
  if ((firstByte & 0x80) !== 0) {
    const isNegative = (firstByte & 0x40) !== 0;
    let accumulator = isNegative ? -1n : 0n;
    const maskedFirst = isNegative ? BigInt(firstByte | 0x80) - 256n : BigInt(firstByte & 0x7f);
    accumulator = (accumulator << 8n) | (maskedFirst & 0xffn);
    if (!isNegative) {
      accumulator = BigInt(firstByte & 0x7f);
    }
    for (let index = 1; index < field.byteLength; index += 1) {
      accumulator = (accumulator << 8n) | BigInt(field[index] ?? 0);
    }
    const asNumber = Number(accumulator);
    if (!Number.isSafeInteger(asNumber)) {
      throw new ArchiveError(`TAR header ${fieldName} exceeds safe integer range`, {
        code: "InvalidArchive",
      });
    }
    return asNumber;
  }

  let start = 0;
  while (start < field.byteLength && (field[start] === 0x20 || field[start] === 0)) {
    start += 1;
  }
  let end = field.byteLength;
  while (end > start && (field[end - 1] === 0x20 || field[end - 1] === 0)) {
    end -= 1;
  }
  if (start === end) {
    return 0;
  }
  let parsed = 0;
  for (let index = start; index < end; index += 1) {
    const byte = field[index] ?? 0;
    if (byte === 0 || byte === 0x20) {
      break;
    }
    if (byte < 0x30 || byte > 0x37) {
      throw new ArchiveError(`Invalid octal digit in TAR header ${fieldName}`, {
        code: "InvalidArchive",
      });
    }
    parsed = parsed * 8 + (byte - 0x30);
    if (!Number.isSafeInteger(parsed)) {
      throw new ArchiveError(`TAR header ${fieldName} exceeds safe integer range`, {
        code: "InvalidArchive",
      });
    }
  }
  return parsed;
}

function computeHeaderChecksums(block: Readonly<Uint8Array>): {
  readonly signed: number;
  readonly unsigned: number;
} {
  let unsignedSum = 0;
  let signedSum = 0;
  for (let index = 0; index < TAR_BLOCK_BYTES; index += 1) {
    const byte = index >= 148 && index < 156 ? 0x20 : (block[index] ?? 0);
    unsignedSum += byte;
    signedSum += byte > 127 ? byte - 256 : byte;
  }
  return { unsigned: unsignedSum, signed: signedSum };
}

export function parseTarHeader(block: Readonly<Uint8Array>): ParsedTarHeader {
  if (block.byteLength !== TAR_BLOCK_BYTES) {
    throw new ArchiveError("Truncated TAR header block", { code: "TruncatedArchive" });
  }
  const declaredChecksum = parseTarNumber(block.subarray(148, 156), "checksum");
  const computed = computeHeaderChecksums(block);
  if (declaredChecksum !== computed.unsigned && declaredChecksum !== computed.signed) {
    throw new ArchiveError(
      `Invalid TAR header checksum: expected ${declaredChecksum}, computed ${computed.unsigned}`,
      { code: "InvalidChecksum" },
    );
  }

  const identity = block.subarray(257, 265);
  const isGnuFormat = bytesEqual(identity, GNU_IDENTITY);
  const isUstarFormat = bytesEqual(identity, USTAR_IDENTITY);
  const sizeBytes = parseTarNumber(block.subarray(124, 136), "size");
  if (sizeBytes < 0) {
    throw new ArchiveError("TAR entry size must be non-negative", { code: "InvalidArchive" });
  }

  return {
    name: decodeCString(block.subarray(0, 100)),
    mode: parseTarNumber(block.subarray(100, 108), "mode") & 0o7777,
    sizeBytes,
    mtimeSeconds: parseTarNumber(block.subarray(136, 148), "mtime"),
    typeFlag: block[156] ?? 0,
    linkName: decodeCString(block.subarray(157, 257)),
    prefix: isUstarFormat && !isGnuFormat ? decodeCString(block.subarray(345, 500)) : "",
    isGnuFormat,
  };
}

// oxlint-disable-next-line typescript/prefer-readonly-parameter-types -- populates caller-supplied PaxAttributes in place
export function parsePaxRecords(payload: Readonly<Uint8Array>, target: PaxAttributes): void {
  let offset = 0;
  while (offset < payload.byteLength) {
    let spaceIndex = offset;
    while (spaceIndex < payload.byteLength && payload[spaceIndex] !== 0x20) {
      spaceIndex += 1;
    }
    if (spaceIndex === offset || spaceIndex >= payload.byteLength) {
      throw new ArchiveError("Malformed PAX extended header record length", {
        code: "InvalidArchive",
      });
    }
    const lengthText = decodeUTF8Bytes(payload.subarray(offset, spaceIndex));
    if (!/^\d+$/u.test(lengthText)) {
      throw new ArchiveError(`Invalid PAX record length '${lengthText}'`, {
        code: "InvalidArchive",
      });
    }
    const recordLength = Number(lengthText);
    if (!Number.isSafeInteger(recordLength) || recordLength < spaceIndex - offset + 3) {
      throw new ArchiveError(`Invalid PAX record length ${recordLength}`, {
        code: "InvalidArchive",
      });
    }
    const recordEnd = offset + recordLength;
    if (recordEnd > payload.byteLength || payload[recordEnd - 1] !== 0x0a) {
      throw new ArchiveError("Truncated or unterminated PAX extended header record", {
        code: "InvalidArchive",
      });
    }
    const body = payload.subarray(spaceIndex + 1, recordEnd - 1);
    const equalsIndex = body.indexOf(0x3d); // '='
    if (equalsIndex <= 0) {
      throw new ArchiveError("Malformed PAX extended header key-value entry", {
        code: "InvalidArchive",
      });
    }
    const keyword = decodeUTF8Bytes(body.subarray(0, equalsIndex));
    const value = decodeUTF8Bytes(body.subarray(equalsIndex + 1));
    if (keyword === "path") {
      target.path = value;
    } else if (keyword === "linkpath") {
      target.linkPath = value;
    } else if (keyword === "size") {
      const parsedSize = Number(value);
      if (!Number.isSafeInteger(parsedSize) || parsedSize < 0) {
        throw new ArchiveError(`Invalid PAX size value '${value}'`, { code: "InvalidArchive" });
      }
      target.sizeBytes = parsedSize;
    } else if (keyword === "mtime") {
      const parsedMtime = Number(value);
      if (!Number.isFinite(parsedMtime)) {
        throw new ArchiveError(`Invalid PAX mtime value '${value}'`, { code: "InvalidArchive" });
      }
      target.mtimeSeconds = parsedMtime;
    }
    offset = recordEnd;
  }
}

function isAsciiOnly(text: string): boolean {
  for (let index = 0; index < text.length; index += 1) {
    if ((text.codePointAt(index) ?? 0) > 0x7f) {
      return false;
    }
  }
  return true;
}

function writeOctalField<Buffer extends Uint8Array>(
  target: Buffer,
  offset: number,
  width: number,
  value: number,
): Buffer {
  const digits = Math.max(0, Math.trunc(value))
    .toString(8)
    .padStart(width - 1, "0");
  for (let index = 0; index < width - 1; index += 1) {
    target[offset + index] = digits.codePointAt(index) ?? 0x30;
  }
  target[offset + width - 1] = 0;
  return target;
}

function writeHeaderChecksum<Buffer extends Uint8Array>(block: Buffer): Buffer {
  const { unsigned } = computeHeaderChecksums(block);
  const digits = unsigned.toString(8).padStart(6, "0");
  for (let index = 0; index < 6; index += 1) {
    block[148 + index] = digits.codePointAt(index) ?? 0x30;
  }
  block[154] = 0;
  block[155] = 0x20;
  return block;
}

function splitUstarPath(
  pathBytes: Readonly<Uint8Array>,
): { readonly name: Uint8Array; readonly prefix: Uint8Array } | null {
  if (pathBytes.byteLength <= 100) {
    return { name: pathBytes, prefix: new Uint8Array(0) };
  }
  if (pathBytes.byteLength > 256) {
    return null;
  }
  for (let splitIndex = Math.min(155, pathBytes.byteLength - 1); splitIndex > 0; splitIndex -= 1) {
    if (pathBytes[splitIndex] === 0x2f && pathBytes.byteLength - splitIndex - 1 <= 100) {
      return {
        prefix: pathBytes.subarray(0, splitIndex),
        name: pathBytes.subarray(splitIndex + 1),
      };
    }
  }
  return null;
}

function encodePaxRecord(keyword: string, value: string): Uint8Array {
  const suffix = ` ${keyword}=${value}\n`;
  const suffixBytes = encodeUTF8Text(suffix);
  let totalLength = suffixBytes.byteLength + 1;
  while (true) {
    const lengthText = String(totalLength);
    const candidate = lengthText.length + suffixBytes.byteLength;
    if (candidate === totalLength) {
      return encodeUTF8Text(`${lengthText}${suffix}`);
    }
    totalLength = candidate;
  }
}

export interface EncodeTarHeaderOptions {
  readonly linkTarget?: string;
  readonly mode: number;
  readonly mtimeSeconds: number;
  readonly path: string;
  readonly sequenceNumber: number;
  readonly sizeBytes: number;
  readonly typeFlag: number;
}

function buildRawUstarBlock(
  nameBytes: Readonly<Uint8Array>,
  prefixBytes: Readonly<Uint8Array>,
  linkBytes: Readonly<Uint8Array>,
  mode: number,
  sizeBytes: number,
  mtimeSeconds: number,
  typeFlag: number,
): Uint8Array {
  const block = new Uint8Array(new ArrayBuffer(TAR_BLOCK_BYTES));
  block.set(nameBytes.subarray(0, 100), 0);
  writeOctalField(block, 100, 8, Math.min(mode & 0o7777, MAX_OCTAL_7));
  writeOctalField(block, 108, 8, 0);
  writeOctalField(block, 116, 8, 0);
  writeOctalField(block, 124, 12, Math.min(sizeBytes, MAX_OCTAL_11));
  writeOctalField(
    block,
    136,
    12,
    mtimeSeconds < 0 ? 0 : Math.min(Math.trunc(mtimeSeconds), MAX_OCTAL_11),
  );
  block[156] = typeFlag;
  block.set(linkBytes.subarray(0, 100), 157);
  block.set(USTAR_IDENTITY, 257);
  writeOctalField(block, 329, 8, 0);
  writeOctalField(block, 337, 8, 0);
  block.set(prefixBytes.subarray(0, 155), 345);
  writeHeaderChecksum(block);
  return block;
}

export function encodeTarEntryHeaders(options: EncodeTarHeaderOptions): Uint8Array {
  const pathBytes = encodeUTF8Text(options.path);
  const linkBytes =
    options.linkTarget === undefined ? new Uint8Array(0) : encodeUTF8Text(options.linkTarget);
  const ustarPath = isAsciiOnly(options.path) ? splitUstarPath(pathBytes) : null;
  const paxRecords: Uint8Array[] = [];

  if (ustarPath === null) {
    paxRecords.push(encodePaxRecord("path", options.path));
  }
  if (
    options.linkTarget !== undefined &&
    (linkBytes.byteLength > 100 || !isAsciiOnly(options.linkTarget))
  ) {
    paxRecords.push(encodePaxRecord("linkpath", options.linkTarget));
  }
  if (options.sizeBytes > MAX_OCTAL_11) {
    paxRecords.push(encodePaxRecord("size", String(options.sizeBytes)));
  }
  if (
    options.mtimeSeconds < 0 ||
    options.mtimeSeconds > MAX_OCTAL_11 ||
    !Number.isInteger(options.mtimeSeconds)
  ) {
    paxRecords.push(encodePaxRecord("mtime", String(options.mtimeSeconds)));
  }

  const fallbackName = ustarPath === null ? pathBytes.subarray(0, 100) : ustarPath.name;
  const fallbackPrefix = ustarPath === null ? new Uint8Array(0) : ustarPath.prefix;
  const memberHeader = buildRawUstarBlock(
    fallbackName,
    fallbackPrefix,
    linkBytes,
    options.mode,
    options.sizeBytes > MAX_OCTAL_11 ? 0 : options.sizeBytes,
    options.mtimeSeconds,
    options.typeFlag,
  );

  if (paxRecords.length === 0) {
    return memberHeader;
  }

  const paxPayload = concatBytes(paxRecords);
  const paxPadding = new Uint8Array(computePaddingBytes(paxPayload.byteLength));
  const paxHeaderName = encodeUTF8Text(`PaxHeaders/${options.sequenceNumber}`);
  const paxHeader = buildRawUstarBlock(
    paxHeaderName,
    new Uint8Array(0),
    new Uint8Array(0),
    TAR_DEFAULT_FILE_MODE,
    paxPayload.byteLength,
    0,
    TAR_TYPEFLAG_PAX_LOCAL,
  );
  return concatBytes([paxHeader, paxPayload, paxPadding, memberHeader]);
}
