/* oxlint-disable max-lines */
/**
 * `ttunlov:serialize/msgpack`: Encodes and decodes MessagePack binary data.
 */
import type { BinaryBufferReader, BinaryBufferWriter } from "ttunlov:bytes/codec";
import type { Replacer, Reviver } from "ttunlov:serialize/types";
import { bytesFromSource, createBinaryWriter, encodeUTF8 } from "ttunlov:bytes/codec";
import {
  buildAllowedKeySet,
  decodeBinaryDocument,
  decodeUTF8Slice,
  readSliceCopy,
  resolveEncodedValue,
  stringifyMapKey,
} from "ttunlov:serialize/_internal";
import { defineOwnProperty } from "ttunlov:shared/values";

const MSGPACK_EXT_BRAND = Symbol("ttunlov.msgpack.extension");
const MAX_NESTING_DEPTH = 256;
const TWO_POW_32 = 0x100000000;

/**
 * MessagePack extension (`ext`) value pairing a signed 8-bit type code
 * (`-128..127`) with raw payload bytes.
 *
 * @example
 * ```ts
 * import type { MsgPackExtension } from "ttunlov:serialize/msgpack";
 * import { createExtension, encode } from "ttunlov:serialize/msgpack";
 *
 * const extension: MsgPackExtension = createExtension(10, new Uint8Array([1, 2, 3]));
 * console.log(extension.type, encode(extension).byteLength);
 * ```
 */
export interface MsgPackExtension {
  /** Raw extension payload bytes. */
  readonly data: Uint8Array<ArrayBuffer>;
  /** Signed 8-bit MessagePack extension type code (`0..127` for application types, `-1` for Timestamp). */
  readonly type: number;
}

interface BrandedMsgPackExtension extends MsgPackExtension {
  readonly [MSGPACK_EXT_BRAND]: true;
}

/**
 * Creates a `MsgPackExtension` value for encoding a MessagePack `ext` record.
 *
 * @param type Signed 8-bit extension type code (`-128..127`).
 * @param data Raw extension payload bytes.
 * @returns Immutable `MsgPackExtension` object.
 * @throws `RangeError` When `type` is outside `-128..127` or not an integer.
 *
 * @example
 * ```ts
 * import * as MsgPack from "ttunlov:serialize/msgpack";
 *
 * const ext = MsgPack.createExtension(10, new Uint8Array([1, 2, 3]));
 * const bytes = MsgPack.encode(ext);
 * console.log(bytes.byteLength);
 * ```
 */
export function createExtension(type: number, data: BufferSource): MsgPackExtension {
  if (!Number.isInteger(type) || type < -128 || type > 127) {
    throw new RangeError(`MessagePack extension type must be an integer in -128..127, got ${type}`);
  }
  const sourceBytes = bytesFromSource(data);
  const copy = new Uint8Array(new ArrayBuffer(sourceBytes.byteLength));
  copy.set(sourceBytes);
  const branded: BrandedMsgPackExtension = {
    [MSGPACK_EXT_BRAND]: true,
    data: copy,
    type,
  };
  return Object.freeze(branded);
}

/**
 * Returns `true` if `value` is a `MsgPackExtension` created by
 * `createExtension()` or returned by `decode()`.
 *
 * @param value Value to test.
 * @returns `true` when `value` is a `MsgPackExtension`.
 *
 * @example
 * ```ts
 * import { createExtension, isExtension } from "ttunlov:serialize/msgpack";
 *
 * const candidate: unknown = createExtension(5, new Uint8Array([9]));
 * if (isExtension(candidate)) {
 *   console.log(candidate.type, candidate.data.byteLength);
 * }
 * ```
 */
export function isExtension(value: unknown): value is MsgPackExtension {
  return (
    typeof value === "object" &&
    value !== null &&
    (value as Partial<BrandedMsgPackExtension>)[MSGPACK_EXT_BRAND] === true
  );
}

function writeInteger(writer: BinaryBufferWriter, value: number): void {
  if (value >= 0) {
    if (value <= 0x7f) {
      writer.writeUint8(value);
    } else if (value <= 0xff) {
      writer.writeUint8(0xcc);
      writer.writeUint8(value);
    } else if (value <= 0xffff) {
      writer.writeUint8(0xcd);
      writer.writeUint16(value);
    } else if (value <= 0xffffffff) {
      writer.writeUint8(0xce);
      writer.writeUint32(value);
    } else {
      writer.writeUint8(0xcf);
      const high = Math.floor(value / TWO_POW_32);
      const low = value - high * TWO_POW_32;
      writer.writeUint32(high);
      writer.writeUint32(low);
    }
    return;
  }
  if (value >= -32) {
    writer.writeUint8(value & 0xff);
  } else if (value >= -128) {
    writer.writeUint8(0xd0);
    writer.writeUint8(value & 0xff);
  } else if (value >= -32768) {
    writer.writeUint8(0xd1);
    writer.writeUint16(value & 0xffff);
  } else if (value >= -2147483648) {
    writer.writeUint8(0xd2);
    writer.writeUint32(value >>> 0);
  } else {
    writer.writeUint8(0xd3);
    const unsigned = BigInt.asUintN(64, BigInt(value));
    writer.writeUint32(Number(unsigned >> 32n));
    writer.writeUint32(Number(unsigned & 0xffffffffn));
  }
}

function writeString(writer: BinaryBufferWriter, text: string): void {
  const encoded = encodeUTF8(text);
  const length = encoded.byteLength;
  if (length <= 31) {
    writer.writeUint8(0xa0 | length);
  } else if (length <= 0xff) {
    writer.writeUint8(0xd9);
    writer.writeUint8(length);
  } else if (length <= 0xffff) {
    writer.writeUint8(0xda);
    writer.writeUint16(length);
  } else if (length <= 0xffffffff) {
    writer.writeUint8(0xdb);
    writer.writeUint32(length);
  } else {
    throw new RangeError("MessagePack string exceeds 2^32 - 1 bytes");
  }
  writer.writeBytes(encoded);
}

function writeBinary(writer: BinaryBufferWriter, bytes: Uint8Array): void {
  const length = bytes.byteLength;
  if (length <= 0xff) {
    writer.writeUint8(0xc4);
    writer.writeUint8(length);
  } else if (length <= 0xffff) {
    writer.writeUint8(0xc5);
    writer.writeUint16(length);
  } else if (length <= 0xffffffff) {
    writer.writeUint8(0xc6);
    writer.writeUint32(length);
  } else {
    throw new RangeError("MessagePack binary buffer exceeds 2^32 - 1 bytes");
  }
  writer.writeBytes(bytes);
}

function writeExtension(writer: BinaryBufferWriter, extension: MsgPackExtension): void {
  const length = extension.data.byteLength;
  if (length === 1) {
    writer.writeUint8(0xd4);
    writer.writeUint8(extension.type & 0xff);
  } else if (length === 2) {
    writer.writeUint8(0xd5);
    writer.writeUint8(extension.type & 0xff);
  } else if (length === 4) {
    writer.writeUint8(0xd6);
    writer.writeUint8(extension.type & 0xff);
  } else if (length === 8) {
    writer.writeUint8(0xd7);
    writer.writeUint8(extension.type & 0xff);
  } else if (length === 16) {
    writer.writeUint8(0xd8);
    writer.writeUint8(extension.type & 0xff);
  } else if (length <= 0xff) {
    writer.writeUint8(0xc7);
    writer.writeUint8(length);
    writer.writeUint8(extension.type & 0xff);
  } else if (length <= 0xffff) {
    writer.writeUint8(0xc8);
    writer.writeUint16(length);
    writer.writeUint8(extension.type & 0xff);
  } else if (length <= 0xffffffff) {
    writer.writeUint8(0xc9);
    writer.writeUint32(length);
    writer.writeUint8(extension.type & 0xff);
  } else {
    throw new RangeError("MessagePack extension payload exceeds 2^32 - 1 bytes");
  }
  writer.writeBytes(extension.data);
}

function writeArrayHeader(writer: BinaryBufferWriter, length: number): void {
  if (length <= 15) {
    writer.writeUint8(0x90 | length);
  } else if (length <= 0xffff) {
    writer.writeUint8(0xdc);
    writer.writeUint16(length);
  } else if (length <= 0xffffffff) {
    writer.writeUint8(0xdd);
    writer.writeUint32(length);
  } else {
    throw new RangeError("MessagePack array exceeds 2^32 - 1 elements");
  }
}

function writeMapHeader(writer: BinaryBufferWriter, length: number): void {
  if (length <= 15) {
    writer.writeUint8(0x80 | length);
  } else if (length <= 0xffff) {
    writer.writeUint8(0xde);
    writer.writeUint16(length);
  } else if (length <= 0xffffffff) {
    writer.writeUint8(0xdf);
    writer.writeUint32(length);
  } else {
    throw new RangeError("MessagePack map exceeds 2^32 - 1 entries");
  }
}

function encodeResolvedValue(
  writer: BinaryBufferWriter,
  current: unknown,
  replacer: Replacer | undefined,
  allowlist: ReadonlySet<string> | undefined,
  seen: Set<object>,
): void {
  if (current === null) {
    writer.writeUint8(0xc0);
    return;
  }
  if (current === false) {
    writer.writeUint8(0xc2);
    return;
  }
  if (current === true) {
    writer.writeUint8(0xc3);
    return;
  }
  if (typeof current === "number") {
    if (Number.isSafeInteger(current) && !Object.is(current, -0)) {
      writeInteger(writer, current);
    } else {
      writer.writeUint8(0xcb);
      writer.writeFloat64(current);
    }
    return;
  }
  if (typeof current === "string") {
    writeString(writer, current);
    return;
  }
  if (current instanceof ArrayBuffer || ArrayBuffer.isView(current)) {
    writeBinary(writer, bytesFromSource(current));
    return;
  }
  if (typeof current !== "object") {
    writer.writeUint8(0xc0);
    return;
  }
  if (seen.has(current)) {
    throw new TypeError("Converting circular structure to MessagePack");
  }
  seen.add(current);
  try {
    if (isExtension(current)) {
      writeExtension(writer, current);
      return;
    }
    if (Array.isArray(current)) {
      writeArrayHeader(writer, current.length);
      const arrayRecord = current as unknown as Record<string, unknown>;
      for (let index = 0; index < current.length; index += 1) {
        const element = resolveEncodedValue(
          arrayRecord,
          String(index),
          replacer,
          isExtension,
          "MessagePack",
        );
        encodeResolvedValue(
          writer,
          element === undefined ? null : element,
          replacer,
          allowlist,
          seen,
        );
      }
      return;
    }
    const record = current as Record<string, unknown>;
    const candidateKeys = allowlist ?? Object.keys(record);
    const entries: [string, unknown][] = [];
    for (const propertyKey of candidateKeys) {
      if (!Object.hasOwn(record, propertyKey)) {
        continue;
      }
      const resolvedProperty = resolveEncodedValue(
        record,
        propertyKey,
        replacer,
        isExtension,
        "MessagePack",
      );
      if (resolvedProperty !== undefined) {
        entries.push([propertyKey, resolvedProperty]);
      }
    }
    writeMapHeader(writer, entries.length);
    for (const [entryKey, entryValue] of entries) {
      writeString(writer, entryKey);
      encodeResolvedValue(writer, entryValue, replacer, allowlist, seen);
    }
  } finally {
    seen.delete(current);
  }
}

function readInt8(reader: BinaryBufferReader): number {
  return (reader.readUint8() << 24) >> 24;
}

function readInt16(reader: BinaryBufferReader): number {
  return (reader.readUint16() << 16) >> 16;
}

function readInt32(reader: BinaryBufferReader): number {
  const unsignedValue = reader.readUint32();
  return unsignedValue >= 0x8000_0000 ? unsignedValue - 0x1_0000_0000 : unsignedValue;
}

function readUTF8String(reader: BinaryBufferReader, byteLength: number): string {
  return decodeUTF8Slice(reader.readBytes(byteLength), "MessagePack string");
}

function readArray(reader: BinaryBufferReader, count: number, depth: number): unknown[] {
  const items: unknown[] = [];
  for (let index = 0; index < count; index += 1) {
    items.push(decodeValue(reader, depth + 1));
  }
  return items;
}

function readMap(
  reader: BinaryBufferReader,
  count: number,
  depth: number,
): Record<string, unknown> {
  const record: Record<string, unknown> = {};
  for (let index = 0; index < count; index += 1) {
    const key = stringifyMapKey(decodeValue(reader, depth + 1), "MessagePack");
    const value = decodeValue(reader, depth + 1);
    defineOwnProperty(record, key, value);
  }
  return record;
}

function readExtension(reader: BinaryBufferReader, byteLength: number): MsgPackExtension {
  const extType = readInt8(reader);
  const data = readSliceCopy(reader, byteLength);
  return createExtension(extType, data);
}

function decodeValue(reader: BinaryBufferReader, depth: number): unknown {
  if (depth > MAX_NESTING_DEPTH) {
    throw new SyntaxError("MessagePack nesting depth limit exceeded");
  }
  const prefix = reader.readUint8();

  // positive fixint: 0x00 - 0x7f
  if (prefix <= 0x7f) {
    return prefix;
  }
  // fixmap: 0x80 - 0x8f
  if (prefix <= 0x8f) {
    return readMap(reader, prefix & 0x0f, depth);
  }
  // fixarray: 0x90 - 0x9f
  if (prefix <= 0x9f) {
    return readArray(reader, prefix & 0x0f, depth);
  }
  // fixstr: 0xa0 - 0xbf
  if (prefix <= 0xbf) {
    return readUTF8String(reader, prefix & 0x1f);
  }
  // negative fixint: 0xe0 - 0xff
  if (prefix >= 0xe0) {
    return prefix - 256;
  }

  return decodeFormatByte(reader, prefix, depth);
}

function decodeFormatByte(reader: BinaryBufferReader, prefix: number, depth: number): unknown {
  switch (prefix) {
    case 0xc0:
      return null;
    case 0xc1:
      throw new SyntaxError("Invalid MessagePack reserved format byte 0xc1");
    case 0xc2:
      return false;
    case 0xc3:
      return true;
    case 0xc4:
      return readSliceCopy(reader, reader.readUint8());
    case 0xc5:
      return readSliceCopy(reader, reader.readUint16());
    case 0xc6:
      return readSliceCopy(reader, reader.readUint32());
    case 0xc7:
      return readExtension(reader, reader.readUint8());
    case 0xc8:
      return readExtension(reader, reader.readUint16());
    case 0xc9:
      return readExtension(reader, reader.readUint32());
    case 0xca:
      return reader.readFloat32();
    case 0xcb:
      return reader.readFloat64();
    case 0xcc:
      return reader.readUint8();
    case 0xcd:
      return reader.readUint16();
    case 0xce:
      return reader.readUint32();
    case 0xcf: {
      const high = BigInt(reader.readUint32());
      const low = BigInt(reader.readUint32());
      const value = (high << 32n) | low;
      if (value > BigInt(Number.MAX_SAFE_INTEGER)) {
        throw new SyntaxError("MessagePack uint64 exceeds JavaScript safe integer range");
      }
      return Number(value);
    }
    case 0xd0:
      return readInt8(reader);
    case 0xd1:
      return readInt16(reader);
    case 0xd2:
      return readInt32(reader);
    case 0xd3: {
      const high = BigInt(readInt32(reader));
      const low = BigInt(reader.readUint32());
      const value = (high << 32n) | low;
      if (value < BigInt(Number.MIN_SAFE_INTEGER) || value > BigInt(Number.MAX_SAFE_INTEGER)) {
        throw new SyntaxError("MessagePack int64 exceeds JavaScript safe integer range");
      }
      return Number(value);
    }
    case 0xd4:
      return readExtension(reader, 1);
    case 0xd5:
      return readExtension(reader, 2);
    case 0xd6:
      return readExtension(reader, 4);
    case 0xd7:
      return readExtension(reader, 8);
    case 0xd8:
      return readExtension(reader, 16);
    case 0xd9:
      return readUTF8String(reader, reader.readUint8());
    case 0xda:
      return readUTF8String(reader, reader.readUint16());
    case 0xdb:
      return readUTF8String(reader, reader.readUint32());
    case 0xdc:
      return readArray(reader, reader.readUint16(), depth);
    case 0xdd:
      return readArray(reader, reader.readUint32(), depth);
    case 0xde:
      return readMap(reader, reader.readUint16(), depth);
    case 0xdf:
      return readMap(reader, reader.readUint32(), depth);
    default:
      throw new SyntaxError(`Unsupported MessagePack prefix byte 0x${prefix.toString(16)}`);
  }
}

/**
 * Encodes a JavaScript value into MessagePack bytes.
 *
 * Supports `Uint8Array` / `ArrayBuffer` binary buffers, `MsgPackExtension`
 * values created via `createExtension()`, non-finite floats, `toJSON()`, and an
 * optional `replacer`.
 *
 * @param value Value to encode.
 * @param replacer Optional filter function `(key, value) => unknown`, property allowlist array, or `null`.
 * @returns Encoded MessagePack bytes.
 * @throws `TypeError` When `value` is `undefined`, contains circular references, or contains unsupported values such as `BigInt` without a `replacer` or `toJSON()`.
 *
 * @example
 * ```ts
 * import * as MsgPack from "ttunlov:serialize/msgpack";
 *
 * const bytes = MsgPack.encode({ host: "127.0.0.1", port: 8080 });
 * console.log(bytes.byteLength);
 * ```
 */
export function encode(value: unknown, replacer?: Replacer): Uint8Array<ArrayBuffer> {
  const allowlist = buildAllowedKeySet(replacer);
  const rootHolder: Record<string, unknown> = { "": value };
  const resolved = resolveEncodedValue(rootHolder, "", replacer, isExtension, "MessagePack");
  if (resolved === undefined) {
    throw new TypeError("Cannot encode undefined value as MessagePack");
  }
  const writer = createBinaryWriter();
  encodeResolvedValue(writer, resolved, replacer, allowlist, new Set());
  return writer.finish();
}

/**
 * Decodes MessagePack bytes into a JavaScript value.
 *
 * MessagePack binary buffers decode to `Uint8Array<ArrayBuffer>` and
 * MessagePack extensions decode to `MsgPackExtension` values that can be
 * transformed in `reviver`.
 *
 * @param bytes MessagePack-encoded byte buffer to decode.
 * @param reviver Optional callback invoked for each key-value pair from innermost values up to the root `""` key. Returning `undefined` omits the property.
 * @returns Decoded JavaScript value.
 * @throws `SyntaxError` When `bytes` is empty, malformed, or has trailing bytes.
 *
 * @example
 * ```ts
 * import * as MsgPack from "ttunlov:serialize/msgpack";
 *
 * const textEncoder = new TextEncoder();
 * const textDecoder = new TextDecoder();
 * const encoded = MsgPack.encode(MsgPack.createExtension(10, textEncoder.encode("https://example.com")));
 * const decoded = MsgPack.decode(encoded, (_key, value) =>
 *   MsgPack.isExtension(value) && value.type === 10 ? new URL(textDecoder.decode(value.data)) : value,
 * );
 * console.log(String(decoded));
 * ```
 */
export function decode(bytes: BufferSource, reviver?: Reviver): unknown {
  return decodeBinaryDocument(
    bytes,
    (reader) => decodeValue(reader, 0),
    reviver,
    "MessagePack",
    (entry) => isExtension(entry) || entry instanceof Uint8Array,
  );
}
