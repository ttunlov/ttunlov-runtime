/**
 * `ttunlov:bytes/codec`: Pure binary big-endian buffer reader/writer and UTF-8 codec utilities.
 * Zero host-capability dependencies.
 */

import {
  decodeBytes as decodeUTF8Bytes,
  encodeText as encodeUTF8Text,
} from "ttunlov:encoding/utf8";

const DEFAULT_WRITER_CAPACITY_BYTES = 256;

/**
 * Returns a `Uint8Array` view over a `Uint8Array`, `ArrayBuffer`, other
 * `ArrayBufferView`, or UTF-8-encoded `string`.
 *
 * @param input Source buffer, typed-array view, or UTF-8 string.
 * @returns A `Uint8Array` representing `input`.
 *
 * @example
 * ```ts
 * import { bytesFromSource } from "ttunlov:bytes/codec";
 *
 * const view = bytesFromSource(new Uint16Array([0x0102]));
 * console.log(view.byteLength); // 2
 * ```
 */
export function bytesFromSource(input: BufferSource | string): Uint8Array {
  if (typeof input === "string") {
    return encodeUTF8Text(input);
  }
  if (input instanceof Uint8Array) {
    return input;
  }
  if (input instanceof ArrayBuffer) {
    return new Uint8Array(input);
  }
  return new Uint8Array(input.buffer, input.byteOffset, input.byteLength);
}

/**
 * Growable big-endian binary buffer writer used by binary serialization codecs.
 *
 * @example
 * ```ts
 * import type { BinaryBufferWriter } from "ttunlov:bytes/codec";
 * import { createBinaryWriter } from "ttunlov:bytes/codec";
 *
 * const writer: BinaryBufferWriter = createBinaryWriter(64);
 * writer.writeUint8(0x7f);
 * writer.writeUint32(42);
 * const payload = writer.finish();
 * console.log(payload.byteLength);
 * ```
 */
export interface BinaryBufferWriter {
  /** Returns a tightly sized `Uint8Array<ArrayBuffer>` containing all written bytes. */
  finish(): Uint8Array<ArrayBuffer>;
  /** Appends raw bytes. */
  writeBytes(bytes: Uint8Array): void;
  /** Appends a big-endian 32-bit float. */
  writeFloat32(float32Value: number): void;
  /** Appends a big-endian 64-bit float. */
  writeFloat64(float64Value: number): void;
  /** Appends a big-endian unsigned 16-bit integer. */
  writeUint16(uint16Value: number): void;
  /** Appends a big-endian unsigned 32-bit integer. */
  writeUint32(uint32Value: number): void;
  /** Appends an unsigned 8-bit integer. */
  writeUint8(byteValue: number): void;
}

/**
 * Creates a growable big-endian binary buffer writer.
 *
 * @param initialCapacity Initial allocated buffer size in bytes (defaults to `256`).
 * @returns A new `BinaryBufferWriter` instance.
 *
 * @example
 * ```ts
 * import { createBinaryWriter } from "ttunlov:bytes/codec";
 *
 * const writer = createBinaryWriter();
 * writer.writeUint16(0x1234);
 * const encoded = writer.finish();
 * console.log(encoded[0], encoded[1]); // 0x12 0x34
 * ```
 */
export function createBinaryWriter(initialCapacity?: number): BinaryBufferWriter {
  const capacity =
    initialCapacity !== undefined && initialCapacity > 0
      ? initialCapacity
      : DEFAULT_WRITER_CAPACITY_BYTES;
  let buffer = new Uint8Array(new ArrayBuffer(capacity));
  let view = new DataView(buffer.buffer);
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
    view = new DataView(nextBuffer.buffer);
  }

  return {
    writeUint8(byteValue: number): void {
      ensureCapacity(1);
      buffer[offset] = byteValue & 0xff;
      offset += 1;
    },
    writeUint16(uint16Value: number): void {
      ensureCapacity(2);
      view.setUint16(offset, uint16Value, false);
      offset += 2;
    },
    writeUint32(uint32Value: number): void {
      ensureCapacity(4);
      view.setUint32(offset, uint32Value, false);
      offset += 4;
    },
    writeFloat32(float32Value: number): void {
      ensureCapacity(4);
      view.setFloat32(offset, float32Value, false);
      offset += 4;
    },
    writeFloat64(float64Value: number): void {
      ensureCapacity(8);
      view.setFloat64(offset, float64Value, false);
      offset += 8;
    },
    writeBytes(bytes: Uint8Array): void {
      if (bytes.byteLength === 0) {
        return;
      }
      ensureCapacity(bytes.byteLength);
      buffer.set(bytes, offset);
      offset += bytes.byteLength;
    },
    finish(): Uint8Array<ArrayBuffer> {
      return buffer.slice(0, offset);
    },
  };
}

/**
 * Bounds-checked big-endian binary buffer reader symmetric with `BinaryBufferWriter`.
 *
 * @example
 * ```ts
 * import type { BinaryBufferReader } from "ttunlov:bytes/codec";
 * import { createBinaryReader, createBinaryWriter } from "ttunlov:bytes/codec";
 *
 * const writer = createBinaryWriter();
 * writer.writeUint8(7);
 * const reader: BinaryBufferReader = createBinaryReader(writer.finish());
 * console.log(reader.readUint8(), reader.remaining);
 * ```
 */
export interface BinaryBufferReader {
  /** Total length of the underlying byte buffer. */
  readonly byteLength: number;
  /** Current read cursor position in bytes from the start of the buffer. */
  readonly offset: number;
  /** Number of unread bytes remaining from `offset` to `byteLength`. */
  readonly remaining: number;
  /** Returns the next unsigned 8-bit integer without advancing `offset`. */
  peekUint8(): number;
  /** Returns a `Uint8Array` subarray view of `length` bytes and advances `offset`. */
  readBytes(length: number): Uint8Array;
  /** Reads a big-endian 32-bit float and advances `offset` by 4 bytes. */
  readFloat32(): number;
  /** Reads a big-endian 64-bit float and advances `offset` by 8 bytes. */
  readFloat64(): number;
  /** Reads a big-endian unsigned 16-bit integer and advances `offset` by 2 bytes. */
  readUint16(): number;
  /** Reads a big-endian unsigned 32-bit integer and advances `offset` by 4 bytes. */
  readUint32(): number;
  /** Reads an unsigned 8-bit integer and advances `offset` by 1 byte. */
  readUint8(): number;
  /** Strictly decodes the next `length` UTF-8 bytes and advances `offset`. */
  readUTF8(length: number): string;
}

/**
 * Creates a bounds-checked big-endian binary buffer reader over a `Uint8Array` or `ArrayBuffer`.
 *
 * @param input Source bytes to read from.
 * @returns A new `BinaryBufferReader` positioned at offset `0`.
 *
 * @example
 * ```ts
 * import { createBinaryReader, createBinaryWriter } from "ttunlov:bytes/codec";
 *
 * const writer = createBinaryWriter();
 * writer.writeUint16(0x1234);
 * const reader = createBinaryReader(writer.finish());
 * console.log(reader.readUint16()); // 0x1234
 * console.log(reader.remaining); // 0
 * ```
 */
export function createBinaryReader(input: Uint8Array | ArrayBuffer): BinaryBufferReader {
  const bytes = bytesFromSource(input);
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let cursorOffset = 0;

  function assertReadable(byteCount: number): void {
    if (byteCount < 0 || !Number.isInteger(byteCount)) {
      throw new RangeError(`Expected a non-negative integer byte count, got ${byteCount}`);
    }
    if (cursorOffset + byteCount > bytes.byteLength) {
      throw new RangeError(
        `Unexpected end of buffer: need ${byteCount} byte(s) at offset ${cursorOffset}, total length is ${bytes.byteLength}`,
      );
    }
  }

  function consumeOffset(byteCount: number): number {
    assertReadable(byteCount);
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
      assertReadable(1);
      return view.getUint8(cursorOffset);
    },
    readUint8(): number {
      return view.getUint8(consumeOffset(1));
    },
    readUint16(): number {
      return view.getUint16(consumeOffset(2), false);
    },
    readUint32(): number {
      return view.getUint32(consumeOffset(4), false);
    },
    readFloat32(): number {
      return view.getFloat32(consumeOffset(4), false);
    },
    readFloat64(): number {
      return view.getFloat64(consumeOffset(8), false);
    },
    readBytes(length: number): Uint8Array {
      const startOffset = consumeOffset(length);
      return bytes.subarray(startOffset, startOffset + length);
    },
    readUTF8(length: number): string {
      assertReadable(length);
      const decoded = decodeUTF8Bytes(bytes.subarray(cursorOffset, cursorOffset + length));
      cursorOffset += length;
      return decoded;
    },
  };
}
