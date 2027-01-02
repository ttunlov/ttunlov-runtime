/**
 * `ttunlov:encoding/binary`: Zero-allocation fixed-width integer and IEEE 754
 * floating-point binary encoding/decoding, plus bounds-checked `BinaryReader`
 * and growable `BinaryWriter` cursors with configurable byte order.
 *
 * @module
 */
import {
  decodeBytes as decodeUTF8Bytes,
  encodeText as encodeUTF8Text,
} from "ttunlov:encoding/utf8";

const DEFAULT_WRITER_CAPACITY_BYTES = 256;
const FLOAT_SCRATCH_BYTES = new Uint8Array(8);
const FLOAT_SCRATCH_VIEW = new DataView(FLOAT_SCRATCH_BYTES.buffer);

/**
 * Supported byte order constants for multi-byte binary numeric encoding and decoding.
 *
 * @example
 * ```ts
 * import { BYTE_ORDERS } from "ttunlov:encoding/binary";
 *
 * console.log(BYTE_ORDERS.bigEndian, BYTE_ORDERS.littleEndian);
 * ```
 */
export const BYTE_ORDERS: {
  /** Most-significant byte first (network byte order). */
  readonly bigEndian: "big-endian";
  /** Least-significant byte first. */
  readonly littleEndian: "little-endian";
} = {
  bigEndian: "big-endian",
  littleEndian: "little-endian",
} as const;

/**
 * Byte order for multi-byte binary numeric reads and writes (`"big-endian"` or `"little-endian"`).
 *
 * @example
 * ```ts
 * import { BYTE_ORDERS, type ByteOrder } from "ttunlov:encoding/binary";
 *
 * const order: ByteOrder = BYTE_ORDERS.littleEndian;
 * console.log(order);
 * ```
 */
export type ByteOrder = (typeof BYTE_ORDERS)[keyof typeof BYTE_ORDERS];

/**
 * Configuration options for `createBinaryReader()`.
 *
 * @example
 * ```ts
 * import { BYTE_ORDERS, type BinaryReaderOptions } from "ttunlov:encoding/binary";
 *
 * const options: BinaryReaderOptions = { byteOrder: BYTE_ORDERS.littleEndian };
 * console.log(options.byteOrder);
 * ```
 */
export interface BinaryReaderOptions {
  /**
   * Byte order used for multi-byte numeric reads.
   *
   * @default `BYTE_ORDERS.bigEndian`
   */
  readonly byteOrder?: ByteOrder;
}

/**
 * Configuration options for `createBinaryWriter()`.
 *
 * @example
 * ```ts
 * import { BYTE_ORDERS, type BinaryWriterOptions } from "ttunlov:encoding/binary";
 *
 * const options: BinaryWriterOptions = {
 *   byteOrder: BYTE_ORDERS.littleEndian,
 *   initialCapacityBytes: 512,
 * };
 * console.log(options.initialCapacityBytes);
 * ```
 */
export interface BinaryWriterOptions {
  /**
   * Byte order used for multi-byte numeric writes.
   *
   * @default `BYTE_ORDERS.bigEndian`
   */
  readonly byteOrder?: ByteOrder;
  /**
   * Initial allocated buffer size in bytes.
   *
   * @default `256`
   */
  readonly initialCapacityBytes?: number;
}

/**
 * Bounds-checked binary buffer reader with configurable byte order.
 *
 * @example
 * ```ts
 * import { createBinaryReader, createBinaryWriter, type BinaryReader } from "ttunlov:encoding/binary";
 *
 * const writer = createBinaryWriter();
 * writer.writeUint16(0x1234);
 * const reader: BinaryReader = createBinaryReader(writer.finish());
 * console.log(reader.readUint16(), reader.remaining);
 * ```
 */
export interface BinaryReader {
  /** Total length of the underlying byte buffer. */
  readonly byteLength: number;
  /** Current read cursor position in bytes from the start of the buffer. */
  readonly offset: number;
  /** Number of unread bytes remaining from `offset` to `byteLength`. */
  readonly remaining: number;
  /**
   * Returns the next unsigned 8-bit integer without advancing `offset`.
   *
   * @returns Next unsigned 8-bit integer.
   * @throws `RangeError` When fewer than 1 byte remains.
   */
  peekUint8(): number;
  /**
   * Advances `offset` by `byteCount` without allocating a slice.
   *
   * @param byteCount Number of bytes to skip.
   * @throws `RangeError` When `byteCount` is negative, non-integer, or exceeds `remaining`.
   */
  skip(byteCount: number): void;
  /**
   * Reads a signed 8-bit integer and advances `offset` by 1 byte.
   *
   * @returns Decoded signed 8-bit integer.
   * @throws `RangeError` When fewer than 1 byte remains.
   */
  readInt8(): number;
  /**
   * Reads a signed 16-bit integer and advances `offset` by 2 bytes.
   *
   * @returns Decoded signed 16-bit integer.
   * @throws `RangeError` When fewer than 2 bytes remain.
   */
  readInt16(): number;
  /**
   * Reads a signed 32-bit integer and advances `offset` by 4 bytes.
   *
   * @returns Decoded signed 32-bit integer.
   * @throws `RangeError` When fewer than 4 bytes remain.
   */
  readInt32(): number;
  /**
   * Reads a signed 64-bit integer and advances `offset` by 8 bytes.
   *
   * @returns Decoded signed 64-bit `bigint`.
   * @throws `RangeError` When fewer than 8 bytes remain.
   */
  readBigInt64(): bigint;
  /**
   * Reads an unsigned 8-bit integer and advances `offset` by 1 byte.
   *
   * @returns Decoded unsigned 8-bit integer.
   * @throws `RangeError` When fewer than 1 byte remains.
   */
  readUint8(): number;
  /**
   * Reads an unsigned 16-bit integer and advances `offset` by 2 bytes.
   *
   * @returns Decoded unsigned 16-bit integer.
   * @throws `RangeError` When fewer than 2 bytes remain.
   */
  readUint16(): number;
  /**
   * Reads an unsigned 32-bit integer and advances `offset` by 4 bytes.
   *
   * @returns Decoded unsigned 32-bit integer.
   * @throws `RangeError` When fewer than 4 bytes remain.
   */
  readUint32(): number;
  /**
   * Reads an unsigned 64-bit integer and advances `offset` by 8 bytes.
   *
   * @returns Decoded unsigned 64-bit `bigint`.
   * @throws `RangeError` When fewer than 8 bytes remain.
   */
  readBigUint64(): bigint;
  /**
   * Reads an IEEE 754 32-bit float and advances `offset` by 4 bytes.
   *
   * @returns Decoded 32-bit floating-point number.
   * @throws `RangeError` When fewer than 4 bytes remain.
   */
  readFloat32(): number;
  /**
   * Reads an IEEE 754 64-bit float and advances `offset` by 8 bytes.
   *
   * @returns Decoded 64-bit floating-point number.
   * @throws `RangeError` When fewer than 8 bytes remain.
   */
  readFloat64(): number;
  /**
   * Returns a `Uint8Array` subarray view of `byteLength` bytes and advances `offset`.
   *
   * @param byteLength Number of bytes to read.
   * @returns Subarray view of the requested bytes.
   * @throws `RangeError` When `byteLength` is negative, non-integer, or exceeds `remaining`.
   */
  readBytes(byteLength: number): Uint8Array;
  /**
   * Strictly decodes the next `byteLength` UTF-8 bytes and advances `offset`.
   *
   * @param byteLength Number of UTF-8 bytes to decode.
   * @returns Decoded string.
   * @throws `RangeError` When `byteLength` is negative, non-integer, or exceeds `remaining`.
   * @throws `TypeError` When the bytes are not valid UTF-8.
   */
  readUTF8(byteLength: number): string;
}

/**
 * Growable binary buffer writer with configurable byte order.
 *
 * @example
 * ```ts
 * import { createBinaryWriter, type BinaryWriter } from "ttunlov:encoding/binary";
 *
 * const writer: BinaryWriter = createBinaryWriter({ initialCapacityBytes: 64 });
 * writer.writeUint8(0x7f);
 * writer.writeUint32(42);
 * const payload = writer.finish();
 * console.log(payload.byteLength);
 * ```
 */
export interface BinaryWriter {
  /** Number of bytes written so far. */
  readonly byteLength: number;
  /**
   * Appends a signed 8-bit integer.
   *
   * @param value Signed 8-bit integer to encode.
   */
  writeInt8(value: number): void;
  /**
   * Appends a signed 16-bit integer.
   *
   * @param value Signed 16-bit integer to encode.
   */
  writeInt16(value: number): void;
  /**
   * Appends a signed 32-bit integer.
   *
   * @param value Signed 32-bit integer to encode.
   */
  writeInt32(value: number): void;
  /**
   * Appends a signed 64-bit integer.
   *
   * @param value Signed 64-bit `bigint` to encode.
   */
  writeBigInt64(value: bigint): void;
  /**
   * Appends an unsigned 8-bit integer.
   *
   * @param value Unsigned 8-bit integer to encode.
   */
  writeUint8(value: number): void;
  /**
   * Appends an unsigned 16-bit integer.
   *
   * @param value Unsigned 16-bit integer to encode.
   */
  writeUint16(value: number): void;
  /**
   * Appends an unsigned 32-bit integer.
   *
   * @param value Unsigned 32-bit integer to encode.
   */
  writeUint32(value: number): void;
  /**
   * Appends an unsigned 64-bit integer.
   *
   * @param value Unsigned 64-bit `bigint` to encode.
   */
  writeBigUint64(value: bigint): void;
  /**
   * Appends an IEEE 754 32-bit float.
   *
   * @param value Floating-point number to encode.
   */
  writeFloat32(value: number): void;
  /**
   * Appends an IEEE 754 64-bit float.
   *
   * @param value Floating-point number to encode.
   */
  writeFloat64(value: number): void;
  /**
   * Appends raw bytes.
   *
   * @param bytes Byte slice to append.
   */
  writeBytes(bytes: Readonly<Uint8Array>): void;
  /**
   * UTF-8 encodes `text` and appends the resulting bytes.
   *
   * @param text UTF-8 string to encode and append.
   */
  writeUTF8(text: string): void;
  /**
   * Returns a tightly sized `Uint8Array` containing all written bytes.
   *
   * @returns Newly allocated buffer containing the written bytes.
   */
  finish(): Uint8Array;
}

function assertByteRange(bufferByteLength: number, offset: number, byteWidth: number): void {
  if (offset < 0 || !Number.isInteger(offset)) {
    throw new RangeError(`Expected a non-negative integer byte offset, got ${offset}`);
  }
  if (offset + byteWidth > bufferByteLength) {
    throw new RangeError(
      `Unexpected end of buffer: need ${byteWidth} byte(s) at offset ${offset}, total length is ${bufferByteLength}`,
    );
  }
}

function assertByteCount(byteCount: number): void {
  if (byteCount < 0 || !Number.isInteger(byteCount)) {
    throw new RangeError(`Expected a non-negative integer byte count, got ${byteCount}`);
  }
}

function readUint32Unchecked(
  bytes: Readonly<Uint8Array>,
  offset: number,
  isLittleEndian: boolean,
): number {
  const byte0 = bytes[offset] ?? 0;
  const byte1 = bytes[offset + 1] ?? 0;
  const byte2 = bytes[offset + 2] ?? 0;
  const byte3 = bytes[offset + 3] ?? 0;
  return isLittleEndian
    ? (byte0 | (byte1 << 8) | (byte2 << 16) | (byte3 << 24)) >>> 0
    : ((byte0 << 24) | (byte1 << 16) | (byte2 << 8) | byte3) >>> 0;
}

function writeUint32Unchecked(
  // oxlint-disable-next-line typescript/prefer-readonly-parameter-types -- mutates destination byte buffer in place
  target: Uint8Array,
  offset: number,
  value: number,
  isLittleEndian: boolean,
): void {
  if (isLittleEndian) {
    target[offset] = value & 0xff;
    target[offset + 1] = (value >>> 8) & 0xff;
    target[offset + 2] = (value >>> 16) & 0xff;
    target[offset + 3] = (value >>> 24) & 0xff;
    return;
  }
  target[offset] = (value >>> 24) & 0xff;
  target[offset + 1] = (value >>> 16) & 0xff;
  target[offset + 2] = (value >>> 8) & 0xff;
  target[offset + 3] = value & 0xff;
}

/**
 * Reads an unsigned 8-bit integer from `bytes` at `offset`.
 *
 * @param bytes Source byte buffer.
 * @param offset Non-negative integer byte offset.
 * @returns Unsigned 8-bit integer in `[0, 255]`.
 * @throws `RangeError` When `offset` is invalid or out of bounds.
 *
 * @example
 * ```ts
 * import { readUint8 } from "ttunlov:encoding/binary";
 *
 * console.log(readUint8(new Uint8Array([0x2a]), 0)); // 42
 * ```
 */
export function readUint8(bytes: Readonly<Uint8Array>, offset: number): number {
  assertByteRange(bytes.byteLength, offset, 1);
  return bytes[offset] ?? 0;
}

/**
 * Reads a signed 8-bit integer from `bytes` at `offset`.
 *
 * @param bytes Source byte buffer.
 * @param offset Non-negative integer byte offset.
 * @returns Signed 8-bit integer in `[-128, 127]`.
 * @throws `RangeError` When `offset` is invalid or out of bounds.
 *
 * @example
 * ```ts
 * import { readInt8 } from "ttunlov:encoding/binary";
 *
 * console.log(readInt8(new Uint8Array([0xff]), 0)); // -1
 * ```
 */
export function readInt8(bytes: Readonly<Uint8Array>, offset: number): number {
  return (readUint8(bytes, offset) << 24) >> 24;
}

/**
 * Reads an unsigned 16-bit integer from `bytes` at `offset`.
 *
 * @param bytes Source byte buffer.
 * @param offset Non-negative integer byte offset.
 * @param byteOrder Byte order (`BYTE_ORDERS.bigEndian` by default).
 * @returns Unsigned 16-bit integer in `[0, 65535]`.
 * @throws `RangeError` When `offset` is invalid or out of bounds.
 *
 * @example
 * ```ts
 * import { BYTE_ORDERS, readUint16 } from "ttunlov:encoding/binary";
 *
 * console.log(readUint16(new Uint8Array([0x12, 0x34]), 0, BYTE_ORDERS.bigEndian)); // 0x1234
 * ```
 */
export function readUint16(
  bytes: Readonly<Uint8Array>,
  offset: number,
  byteOrder: ByteOrder = BYTE_ORDERS.bigEndian,
): number {
  assertByteRange(bytes.byteLength, offset, 2);
  const byte0 = bytes[offset] ?? 0;
  const byte1 = bytes[offset + 1] ?? 0;
  return byteOrder === BYTE_ORDERS.littleEndian ? byte0 | (byte1 << 8) : (byte0 << 8) | byte1;
}

/**
 * Reads a signed 16-bit integer from `bytes` at `offset`.
 *
 * @param bytes Source byte buffer.
 * @param offset Non-negative integer byte offset.
 * @param byteOrder Byte order (`BYTE_ORDERS.bigEndian` by default).
 * @returns Signed 16-bit integer in `[-32768, 32767]`.
 * @throws `RangeError` When `offset` is invalid or out of bounds.
 *
 * @example
 * ```ts
 * import { readInt16 } from "ttunlov:encoding/binary";
 *
 * console.log(readInt16(new Uint8Array([0xff, 0xfe]), 0)); // -2
 * ```
 */
export function readInt16(
  bytes: Readonly<Uint8Array>,
  offset: number,
  byteOrder: ByteOrder = BYTE_ORDERS.bigEndian,
): number {
  return (readUint16(bytes, offset, byteOrder) << 16) >> 16;
}

/**
 * Reads an unsigned 32-bit integer from `bytes` at `offset`.
 *
 * @param bytes Source byte buffer.
 * @param offset Non-negative integer byte offset.
 * @param byteOrder Byte order (`BYTE_ORDERS.bigEndian` by default).
 * @returns Unsigned 32-bit integer in `[0, 4294967295]`.
 * @throws `RangeError` When `offset` is invalid or out of bounds.
 *
 * @example
 * ```ts
 * import { readUint32 } from "ttunlov:encoding/binary";
 *
 * console.log(readUint32(new Uint8Array([0x00, 0x00, 0x01, 0x00]), 0)); // 256
 * ```
 */
export function readUint32(
  bytes: Readonly<Uint8Array>,
  offset: number,
  byteOrder: ByteOrder = BYTE_ORDERS.bigEndian,
): number {
  assertByteRange(bytes.byteLength, offset, 4);
  return readUint32Unchecked(bytes, offset, byteOrder === BYTE_ORDERS.littleEndian);
}

/**
 * Reads a signed 32-bit integer from `bytes` at `offset`.
 *
 * @param bytes Source byte buffer.
 * @param offset Non-negative integer byte offset.
 * @param byteOrder Byte order (`BYTE_ORDERS.bigEndian` by default).
 * @returns Signed 32-bit integer in `[-2147483648, 2147483647]`.
 * @throws `RangeError` When `offset` is invalid or out of bounds.
 *
 * @example
 * ```ts
 * import { readInt32 } from "ttunlov:encoding/binary";
 *
 * console.log(readInt32(new Uint8Array([0xff, 0xff, 0xff, 0xff]), 0)); // -1
 * ```
 */
export function readInt32(
  bytes: Readonly<Uint8Array>,
  offset: number,
  byteOrder: ByteOrder = BYTE_ORDERS.bigEndian,
): number {
  const unsignedValue = readUint32(bytes, offset, byteOrder);
  return unsignedValue >= 0x8000_0000 ? unsignedValue - 0x1_0000_0000 : unsignedValue;
}

/**
 * Reads an unsigned 64-bit integer from `bytes` at `offset`.
 *
 * @param bytes Source byte buffer.
 * @param offset Non-negative integer byte offset.
 * @param byteOrder Byte order (`BYTE_ORDERS.bigEndian` by default).
 * @returns Unsigned 64-bit `bigint`.
 * @throws `RangeError` When `offset` is invalid or out of bounds.
 *
 * @example
 * ```ts
 * import { readBigUint64 } from "ttunlov:encoding/binary";
 *
 * console.log(readBigUint64(new Uint8Array([0, 0, 0, 0, 0, 0, 0, 7]), 0)); // 7n
 * ```
 */
export function readBigUint64(
  bytes: Readonly<Uint8Array>,
  offset: number,
  byteOrder: ByteOrder = BYTE_ORDERS.bigEndian,
): bigint {
  assertByteRange(bytes.byteLength, offset, 8);
  const isLittleEndian = byteOrder === BYTE_ORDERS.littleEndian;
  const firstWord = readUint32Unchecked(bytes, offset, isLittleEndian);
  const secondWord = readUint32Unchecked(bytes, offset + 4, isLittleEndian);
  return isLittleEndian
    ? (BigInt(secondWord) << 32n) | BigInt(firstWord)
    : (BigInt(firstWord) << 32n) | BigInt(secondWord);
}

/**
 * Reads a signed 64-bit integer from `bytes` at `offset`.
 *
 * @param bytes Source byte buffer.
 * @param offset Non-negative integer byte offset.
 * @param byteOrder Byte order (`BYTE_ORDERS.bigEndian` by default).
 * @returns Signed 64-bit `bigint`.
 * @throws `RangeError` When `offset` is invalid or out of bounds.
 *
 * @example
 * ```ts
 * import { readBigInt64 } from "ttunlov:encoding/binary";
 *
 * console.log(readBigInt64(new Uint8Array([0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff]), 0)); // -1n
 * ```
 */
export function readBigInt64(
  bytes: Readonly<Uint8Array>,
  offset: number,
  byteOrder: ByteOrder = BYTE_ORDERS.bigEndian,
): bigint {
  return BigInt.asIntN(64, readBigUint64(bytes, offset, byteOrder));
}

/**
 * Reads an IEEE 754 32-bit float from `bytes` at `offset`.
 *
 * @param bytes Source byte buffer.
 * @param offset Non-negative integer byte offset.
 * @param byteOrder Byte order (`BYTE_ORDERS.bigEndian` by default).
 * @returns Decoded 32-bit floating-point number.
 * @throws `RangeError` When `offset` is invalid or out of bounds.
 *
 * @example
 * ```ts
 * import { readFloat32 } from "ttunlov:encoding/binary";
 *
 * console.log(readFloat32(new Uint8Array([0x3f, 0xc0, 0x00, 0x00]), 0)); // 1.5
 * ```
 */
export function readFloat32(
  bytes: Readonly<Uint8Array>,
  offset: number,
  byteOrder: ByteOrder = BYTE_ORDERS.bigEndian,
): number {
  assertByteRange(bytes.byteLength, offset, 4);
  FLOAT_SCRATCH_BYTES[0] = bytes[offset] ?? 0;
  FLOAT_SCRATCH_BYTES[1] = bytes[offset + 1] ?? 0;
  FLOAT_SCRATCH_BYTES[2] = bytes[offset + 2] ?? 0;
  FLOAT_SCRATCH_BYTES[3] = bytes[offset + 3] ?? 0;
  return FLOAT_SCRATCH_VIEW.getFloat32(0, byteOrder === BYTE_ORDERS.littleEndian);
}

/**
 * Reads an IEEE 754 64-bit float from `bytes` at `offset`.
 *
 * @param bytes Source byte buffer.
 * @param offset Non-negative integer byte offset.
 * @param byteOrder Byte order (`BYTE_ORDERS.bigEndian` by default).
 * @returns Decoded 64-bit floating-point number.
 * @throws `RangeError` When `offset` is invalid or out of bounds.
 *
 * @example
 * ```ts
 * import { readFloat64 } from "ttunlov:encoding/binary";
 *
 * console.log(readFloat64(new Uint8Array([0x3f, 0xf8, 0, 0, 0, 0, 0, 0]), 0)); // 1.5
 * ```
 */
export function readFloat64(
  bytes: Readonly<Uint8Array>,
  offset: number,
  byteOrder: ByteOrder = BYTE_ORDERS.bigEndian,
): number {
  assertByteRange(bytes.byteLength, offset, 8);
  FLOAT_SCRATCH_BYTES[0] = bytes[offset] ?? 0;
  FLOAT_SCRATCH_BYTES[1] = bytes[offset + 1] ?? 0;
  FLOAT_SCRATCH_BYTES[2] = bytes[offset + 2] ?? 0;
  FLOAT_SCRATCH_BYTES[3] = bytes[offset + 3] ?? 0;
  FLOAT_SCRATCH_BYTES[4] = bytes[offset + 4] ?? 0;
  FLOAT_SCRATCH_BYTES[5] = bytes[offset + 5] ?? 0;
  FLOAT_SCRATCH_BYTES[6] = bytes[offset + 6] ?? 0;
  FLOAT_SCRATCH_BYTES[7] = bytes[offset + 7] ?? 0;
  return FLOAT_SCRATCH_VIEW.getFloat64(0, byteOrder === BYTE_ORDERS.littleEndian);
}

/**
 * Writes an unsigned 8-bit integer into `target` at `offset`.
 *
 * @param target Destination byte buffer.
 * @param offset Non-negative integer byte offset.
 * @param value Unsigned 8-bit integer to encode.
 * @throws `RangeError` When `offset` is invalid or out of bounds.
 *
 * @example
 * ```ts
 * import { writeUint8 } from "ttunlov:encoding/binary";
 *
 * const buffer = new Uint8Array(1);
 * writeUint8(buffer, 0, 0x2a);
 * ```
 */
export function writeUint8(
  // oxlint-disable-next-line typescript/prefer-readonly-parameter-types -- writes encoded byte into target buffer in place
  target: Uint8Array,
  offset: number,
  value: number,
): void {
  assertByteRange(target.byteLength, offset, 1);
  target[offset] = value & 0xff;
}

/**
 * Writes a signed 8-bit integer into `target` at `offset`.
 *
 * @param target Destination byte buffer.
 * @param offset Non-negative integer byte offset.
 * @param value Signed 8-bit integer to encode.
 * @throws `RangeError` When `offset` is invalid or out of bounds.
 *
 * @example
 * ```ts
 * import { writeInt8 } from "ttunlov:encoding/binary";
 *
 * const buffer = new Uint8Array(1);
 * writeInt8(buffer, 0, -1);
 * ```
 */
export function writeInt8(
  // oxlint-disable-next-line typescript/prefer-readonly-parameter-types -- writes encoded byte into target buffer in place
  target: Uint8Array,
  offset: number,
  value: number,
): void {
  writeUint8(target, offset, value);
}

/**
 * Writes an unsigned 16-bit integer into `target` at `offset`.
 *
 * @param target Destination byte buffer.
 * @param offset Non-negative integer byte offset.
 * @param value Unsigned 16-bit integer to encode.
 * @param byteOrder Byte order (`BYTE_ORDERS.bigEndian` by default).
 * @throws `RangeError` When `offset` is invalid or out of bounds.
 *
 * @example
 * ```ts
 * import { BYTE_ORDERS, writeUint16 } from "ttunlov:encoding/binary";
 *
 * const buffer = new Uint8Array(2);
 * writeUint16(buffer, 0, 0x1234, BYTE_ORDERS.littleEndian);
 * ```
 */
export function writeUint16(
  // oxlint-disable-next-line typescript/prefer-readonly-parameter-types -- writes encoded bytes into target buffer in place
  target: Uint8Array,
  offset: number,
  value: number,
  byteOrder: ByteOrder = BYTE_ORDERS.bigEndian,
): void {
  assertByteRange(target.byteLength, offset, 2);
  if (byteOrder === BYTE_ORDERS.littleEndian) {
    target[offset] = value & 0xff;
    target[offset + 1] = (value >>> 8) & 0xff;
    return;
  }
  target[offset] = (value >>> 8) & 0xff;
  target[offset + 1] = value & 0xff;
}

/**
 * Writes a signed 16-bit integer into `target` at `offset`.
 *
 * @param target Destination byte buffer.
 * @param offset Non-negative integer byte offset.
 * @param value Signed 16-bit integer to encode.
 * @param byteOrder Byte order (`BYTE_ORDERS.bigEndian` by default).
 * @throws `RangeError` When `offset` is invalid or out of bounds.
 *
 * @example
 * ```ts
 * import { writeInt16 } from "ttunlov:encoding/binary";
 *
 * const buffer = new Uint8Array(2);
 * writeInt16(buffer, 0, -2);
 * ```
 */
export function writeInt16(
  // oxlint-disable-next-line typescript/prefer-readonly-parameter-types -- writes encoded bytes into target buffer in place
  target: Uint8Array,
  offset: number,
  value: number,
  byteOrder: ByteOrder = BYTE_ORDERS.bigEndian,
): void {
  writeUint16(target, offset, value, byteOrder);
}

/**
 * Writes an unsigned 32-bit integer into `target` at `offset`.
 *
 * @param target Destination byte buffer.
 * @param offset Non-negative integer byte offset.
 * @param value Unsigned 32-bit integer to encode.
 * @param byteOrder Byte order (`BYTE_ORDERS.bigEndian` by default).
 * @throws `RangeError` When `offset` is invalid or out of bounds.
 *
 * @example
 * ```ts
 * import { writeUint32 } from "ttunlov:encoding/binary";
 *
 * const buffer = new Uint8Array(4);
 * writeUint32(buffer, 0, 0x12345678);
 * ```
 */
export function writeUint32(
  // oxlint-disable-next-line typescript/prefer-readonly-parameter-types -- writes encoded bytes into target buffer in place
  target: Uint8Array,
  offset: number,
  value: number,
  byteOrder: ByteOrder = BYTE_ORDERS.bigEndian,
): void {
  assertByteRange(target.byteLength, offset, 4);
  writeUint32Unchecked(target, offset, value, byteOrder === BYTE_ORDERS.littleEndian);
}

/**
 * Writes a signed 32-bit integer into `target` at `offset`.
 *
 * @param target Destination byte buffer.
 * @param offset Non-negative integer byte offset.
 * @param value Signed 32-bit integer to encode.
 * @param byteOrder Byte order (`BYTE_ORDERS.bigEndian` by default).
 * @throws `RangeError` When `offset` is invalid or out of bounds.
 *
 * @example
 * ```ts
 * import { writeInt32 } from "ttunlov:encoding/binary";
 *
 * const buffer = new Uint8Array(4);
 * writeInt32(buffer, 0, -1);
 * ```
 */
export function writeInt32(
  // oxlint-disable-next-line typescript/prefer-readonly-parameter-types -- writes encoded bytes into target buffer in place
  target: Uint8Array,
  offset: number,
  value: number,
  byteOrder: ByteOrder = BYTE_ORDERS.bigEndian,
): void {
  writeUint32(target, offset, value, byteOrder);
}

/**
 * Writes an unsigned 64-bit integer into `target` at `offset`.
 *
 * @param target Destination byte buffer.
 * @param offset Non-negative integer byte offset.
 * @param value Unsigned 64-bit `bigint` to encode.
 * @param byteOrder Byte order (`BYTE_ORDERS.bigEndian` by default).
 * @throws `RangeError` When `offset` is invalid or out of bounds.
 *
 * @example
 * ```ts
 * import { writeBigUint64 } from "ttunlov:encoding/binary";
 *
 * const buffer = new Uint8Array(8);
 * writeBigUint64(buffer, 0, 7n);
 * ```
 */
export function writeBigUint64(
  // oxlint-disable-next-line typescript/prefer-readonly-parameter-types -- writes encoded bytes into target buffer in place
  target: Uint8Array,
  offset: number,
  value: bigint,
  byteOrder: ByteOrder = BYTE_ORDERS.bigEndian,
): void {
  assertByteRange(target.byteLength, offset, 8);
  const unsignedValue = BigInt.asUintN(64, value);
  const high = Number(unsignedValue >> 32n);
  const low = Number(unsignedValue & 0xffff_ffffn);
  const isLittleEndian = byteOrder === BYTE_ORDERS.littleEndian;
  if (isLittleEndian) {
    writeUint32Unchecked(target, offset, low, true);
    writeUint32Unchecked(target, offset + 4, high, true);
    return;
  }
  writeUint32Unchecked(target, offset, high, false);
  writeUint32Unchecked(target, offset + 4, low, false);
}

/**
 * Writes a signed 64-bit integer into `target` at `offset`.
 *
 * @param target Destination byte buffer.
 * @param offset Non-negative integer byte offset.
 * @param value Signed 64-bit `bigint` to encode.
 * @param byteOrder Byte order (`BYTE_ORDERS.bigEndian` by default).
 * @throws `RangeError` When `offset` is invalid or out of bounds.
 *
 * @example
 * ```ts
 * import { writeBigInt64 } from "ttunlov:encoding/binary";
 *
 * const buffer = new Uint8Array(8);
 * writeBigInt64(buffer, 0, -1n);
 * ```
 */
export function writeBigInt64(
  // oxlint-disable-next-line typescript/prefer-readonly-parameter-types -- writes encoded bytes into target buffer in place
  target: Uint8Array,
  offset: number,
  value: bigint,
  byteOrder: ByteOrder = BYTE_ORDERS.bigEndian,
): void {
  writeBigUint64(target, offset, value, byteOrder);
}

/**
 * Writes an IEEE 754 32-bit float into `target` at `offset`.
 *
 * @param target Destination byte buffer.
 * @param offset Non-negative integer byte offset.
 * @param value Floating-point number to encode.
 * @param byteOrder Byte order (`BYTE_ORDERS.bigEndian` by default).
 * @throws `RangeError` When `offset` is invalid or out of bounds.
 *
 * @example
 * ```ts
 * import { writeFloat32 } from "ttunlov:encoding/binary";
 *
 * const buffer = new Uint8Array(4);
 * writeFloat32(buffer, 0, 1.5);
 * ```
 */
export function writeFloat32(
  // oxlint-disable-next-line typescript/prefer-readonly-parameter-types -- writes encoded bytes into target buffer in place
  target: Uint8Array,
  offset: number,
  value: number,
  byteOrder: ByteOrder = BYTE_ORDERS.bigEndian,
): void {
  assertByteRange(target.byteLength, offset, 4);
  FLOAT_SCRATCH_VIEW.setFloat32(0, value, byteOrder === BYTE_ORDERS.littleEndian);
  target[offset] = FLOAT_SCRATCH_BYTES[0] ?? 0;
  target[offset + 1] = FLOAT_SCRATCH_BYTES[1] ?? 0;
  target[offset + 2] = FLOAT_SCRATCH_BYTES[2] ?? 0;
  target[offset + 3] = FLOAT_SCRATCH_BYTES[3] ?? 0;
}

/**
 * Writes an IEEE 754 64-bit float into `target` at `offset`.
 *
 * @param target Destination byte buffer.
 * @param offset Non-negative integer byte offset.
 * @param value Floating-point number to encode.
 * @param byteOrder Byte order (`BYTE_ORDERS.bigEndian` by default).
 * @throws `RangeError` When `offset` is invalid or out of bounds.
 *
 * @example
 * ```ts
 * import { writeFloat64 } from "ttunlov:encoding/binary";
 *
 * const buffer = new Uint8Array(8);
 * writeFloat64(buffer, 0, 1.5);
 * ```
 */
export function writeFloat64(
  // oxlint-disable-next-line typescript/prefer-readonly-parameter-types -- writes encoded bytes into target buffer in place
  target: Uint8Array,
  offset: number,
  value: number,
  byteOrder: ByteOrder = BYTE_ORDERS.bigEndian,
): void {
  assertByteRange(target.byteLength, offset, 8);
  FLOAT_SCRATCH_VIEW.setFloat64(0, value, byteOrder === BYTE_ORDERS.littleEndian);
  target[offset] = FLOAT_SCRATCH_BYTES[0] ?? 0;
  target[offset + 1] = FLOAT_SCRATCH_BYTES[1] ?? 0;
  target[offset + 2] = FLOAT_SCRATCH_BYTES[2] ?? 0;
  target[offset + 3] = FLOAT_SCRATCH_BYTES[3] ?? 0;
  target[offset + 4] = FLOAT_SCRATCH_BYTES[4] ?? 0;
  target[offset + 5] = FLOAT_SCRATCH_BYTES[5] ?? 0;
  target[offset + 6] = FLOAT_SCRATCH_BYTES[6] ?? 0;
  target[offset + 7] = FLOAT_SCRATCH_BYTES[7] ?? 0;
}

/**
 * Creates a growable `BinaryWriter` using the configured byte order.
 *
 * @param options Optional byte order and initial buffer capacity.
 * @returns A new `BinaryWriter` instance.
 *
 * @example
 * ```ts
 * import { createBinaryWriter } from "ttunlov:encoding/binary";
 *
 * const writer = createBinaryWriter();
 * writer.writeUint16(0x1234);
 * const encoded = writer.finish();
 * console.log(encoded[0], encoded[1]); // 0x12 0x34
 * ```
 */
export function createBinaryWriter(options?: BinaryWriterOptions): BinaryWriter {
  const byteOrder: ByteOrder = options?.byteOrder ?? BYTE_ORDERS.bigEndian;
  const capacity =
    options?.initialCapacityBytes !== undefined && options.initialCapacityBytes > 0
      ? options.initialCapacityBytes
      : DEFAULT_WRITER_CAPACITY_BYTES;
  let buffer = new Uint8Array(new ArrayBuffer(capacity));
  let offset = 0;

  function ensureCapacity(additionalBytes: number): void {
    const requiredBytes = offset + additionalBytes;
    if (requiredBytes <= buffer.byteLength) {
      return;
    }
    let nextCapacity = buffer.byteLength * 2;
    while (nextCapacity < requiredBytes) {
      nextCapacity *= 2;
    }
    const nextBuffer = new Uint8Array(new ArrayBuffer(nextCapacity));
    nextBuffer.set(buffer.subarray(0, offset));
    buffer = nextBuffer;
  }

  function appendBytes(bytes: Readonly<Uint8Array>): void {
    if (bytes.byteLength === 0) {
      return;
    }
    ensureCapacity(bytes.byteLength);
    buffer.set(bytes, offset);
    offset += bytes.byteLength;
  }

  return {
    get byteLength(): number {
      return offset;
    },
    writeInt8(value: number): void {
      ensureCapacity(1);
      writeInt8(buffer, offset, value);
      offset += 1;
    },
    writeInt16(value: number): void {
      ensureCapacity(2);
      writeInt16(buffer, offset, value, byteOrder);
      offset += 2;
    },
    writeInt32(value: number): void {
      ensureCapacity(4);
      writeInt32(buffer, offset, value, byteOrder);
      offset += 4;
    },
    writeBigInt64(value: bigint): void {
      ensureCapacity(8);
      writeBigInt64(buffer, offset, value, byteOrder);
      offset += 8;
    },
    writeUint8(value: number): void {
      ensureCapacity(1);
      writeUint8(buffer, offset, value);
      offset += 1;
    },
    writeUint16(value: number): void {
      ensureCapacity(2);
      writeUint16(buffer, offset, value, byteOrder);
      offset += 2;
    },
    writeUint32(value: number): void {
      ensureCapacity(4);
      writeUint32(buffer, offset, value, byteOrder);
      offset += 4;
    },
    writeBigUint64(value: bigint): void {
      ensureCapacity(8);
      writeBigUint64(buffer, offset, value, byteOrder);
      offset += 8;
    },
    writeFloat32(value: number): void {
      ensureCapacity(4);
      writeFloat32(buffer, offset, value, byteOrder);
      offset += 4;
    },
    writeFloat64(value: number): void {
      ensureCapacity(8);
      writeFloat64(buffer, offset, value, byteOrder);
      offset += 8;
    },
    writeBytes(bytes: Readonly<Uint8Array>): void {
      appendBytes(bytes);
    },
    writeUTF8(text: string): void {
      appendBytes(encodeUTF8Text(text));
    },
    finish(): Uint8Array {
      return buffer.slice(0, offset);
    },
  };
}

/**
 * Creates a bounds-checked `BinaryReader` over a `Uint8Array` or `ArrayBuffer`.
 *
 * @param input Source bytes to read from.
 * @param options Optional byte order configuration.
 * @returns A new `BinaryReader` positioned at offset `0`.
 *
 * @example
 * ```ts
 * import { createBinaryReader, createBinaryWriter } from "ttunlov:encoding/binary";
 *
 * const writer = createBinaryWriter();
 * writer.writeUint16(0x1234);
 * const reader = createBinaryReader(writer.finish());
 * console.log(reader.readUint16()); // 0x1234
 * console.log(reader.remaining); // 0
 * ```
 */
export function createBinaryReader(
  input: Readonly<Uint8Array> | Readonly<ArrayBuffer>,
  options?: BinaryReaderOptions,
): BinaryReader {
  const bytes = ArrayBuffer.isView(input) ? input : new Uint8Array(input);
  const byteOrder: ByteOrder = options?.byteOrder ?? BYTE_ORDERS.bigEndian;
  let cursorOffset = 0;

  function consumeOffset(byteCount: number): number {
    assertByteCount(byteCount);
    assertByteRange(bytes.byteLength, cursorOffset, byteCount);
    const startOffset = cursorOffset;
    cursorOffset += byteCount;
    return startOffset;
  }

  return {
    get offset(): number {
      return cursorOffset;
    },
    get byteLength(): number {
      return bytes.byteLength;
    },
    get remaining(): number {
      return bytes.byteLength - cursorOffset;
    },
    peekUint8(): number {
      return readUint8(bytes, cursorOffset);
    },
    skip(byteCount: number): void {
      consumeOffset(byteCount);
    },
    readInt8(): number {
      const value = readInt8(bytes, cursorOffset);
      cursorOffset += 1;
      return value;
    },
    readInt16(): number {
      const value = readInt16(bytes, cursorOffset, byteOrder);
      cursorOffset += 2;
      return value;
    },
    readInt32(): number {
      const value = readInt32(bytes, cursorOffset, byteOrder);
      cursorOffset += 4;
      return value;
    },
    readBigInt64(): bigint {
      const value = readBigInt64(bytes, cursorOffset, byteOrder);
      cursorOffset += 8;
      return value;
    },
    readUint8(): number {
      const value = readUint8(bytes, cursorOffset);
      cursorOffset += 1;
      return value;
    },
    readUint16(): number {
      const value = readUint16(bytes, cursorOffset, byteOrder);
      cursorOffset += 2;
      return value;
    },
    readUint32(): number {
      const value = readUint32(bytes, cursorOffset, byteOrder);
      cursorOffset += 4;
      return value;
    },
    readBigUint64(): bigint {
      const value = readBigUint64(bytes, cursorOffset, byteOrder);
      cursorOffset += 8;
      return value;
    },
    readFloat32(): number {
      const value = readFloat32(bytes, cursorOffset, byteOrder);
      cursorOffset += 4;
      return value;
    },
    readFloat64(): number {
      const value = readFloat64(bytes, cursorOffset, byteOrder);
      cursorOffset += 8;
      return value;
    },
    readBytes(byteLength: number): Uint8Array {
      const startOffset = consumeOffset(byteLength);
      return bytes.subarray(startOffset, startOffset + byteLength);
    },
    readUTF8(byteLength: number): string {
      assertByteCount(byteLength);
      assertByteRange(bytes.byteLength, cursorOffset, byteLength);
      const decoded = decodeUTF8Bytes(bytes.subarray(cursorOffset, cursorOffset + byteLength));
      cursorOffset += byteLength;
      return decoded;
    },
  };
}
