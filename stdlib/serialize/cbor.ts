/**
 * `ttunlov:serialize/cbor`: Encodes and decodes CBOR binary data.
 */
import type { BinaryBufferReader, BinaryBufferWriter } from "ttunlov:bytes/codec";
import type { BinaryDocumentEncoder } from "ttunlov:serialize/_internal";
import type { Replacer, Reviver } from "ttunlov:serialize/types";
import { concatBytes } from "ttunlov:bytes/buffer";
import { encodeText as encodeUTF8 } from "ttunlov:encoding/utf8";
import {
  decodeBinaryDocument,
  decodeUTF8Slice,
  encodeBinaryDocument,
  readSliceCopy,
  stringifyMapKey,
} from "ttunlov:serialize/_internal";
import { defineOwnProperty } from "ttunlov:shared/values";

const CBOR_TAG_BRAND = Symbol("ttunlov.cbor.tag");
const MAX_NESTING_DEPTH = 256;
const TWO_POW_32 = 0x100000000;

/**
 * CBOR semantic tag wrapping a nested value.
 *
 * @example
 * ```ts
 * import type { CBORTag } from "ttunlov:serialize/cbor";
 * import { createTag, encode } from "ttunlov:serialize/cbor";
 *
 * const tagged: CBORTag = createTag(0, "2026-12-22T02:00:00Z");
 * console.log(tagged.tag, encode(tagged).byteLength);
 * ```
 */
export interface CBORTag {
  /** Unsigned integer CBOR tag number. */
  readonly tag: number;
  /** Tagged inner value. */
  readonly value: unknown;
}

interface BrandedCBORTag extends CBORTag {
  readonly [CBOR_TAG_BRAND]: true;
}

/**
 * Creates a `CBORTag` value for encoding a CBOR semantic tag.
 *
 * @param tag Non-negative integer CBOR tag number.
 * @param value Inner value wrapped by `tag`.
 * @returns Immutable `CBORTag` object.
 * @throws `RangeError` When `tag` is not a non-negative safe integer.
 *
 * @example
 * ```ts
 * import * as CBOR from "ttunlov:serialize/cbor";
 *
 * const tagged = CBOR.createTag(0, "2026-12-22T02:00:00Z");
 * const bytes = CBOR.encode(tagged);
 * console.log(bytes.byteLength);
 * ```
 */
export function createTag(tag: number, value: unknown): CBORTag {
  if (!Number.isSafeInteger(tag) || tag < 0) {
    throw new RangeError(`CBOR tag must be a non-negative safe integer, got ${tag}`);
  }
  const branded: BrandedCBORTag = {
    [CBOR_TAG_BRAND]: true,
    tag,
    value,
  };
  return Object.freeze(branded);
}

/**
 * Returns `true` if `value` is a `CBORTag` created by `createTag()` or
 * returned by `decode()`.
 *
 * @param value Value to test.
 * @returns `true` when `value` is a `CBORTag`.
 *
 * @example
 * ```ts
 * import { createTag, isTag } from "ttunlov:serialize/cbor";
 *
 * const candidate: unknown = createTag(1, 1700000000);
 * if (isTag(candidate)) {
 *   console.log(candidate.tag, candidate.value);
 * }
 * ```
 */
export function isTag(value: unknown): value is CBORTag {
  return (
    typeof value === "object" &&
    value !== null &&
    (value as Partial<BrandedCBORTag>)[CBOR_TAG_BRAND] === true
  );
}

function writeTypeAndArgument(
  // oxlint-disable-next-line typescript/prefer-readonly-parameter-types -- appends to binary writer buffer in place
  writer: BinaryBufferWriter,
  majorType: number,
  argument: number,
): void {
  const prefix = majorType << 5;
  if (argument < 24) {
    writer.writeUint8(prefix | argument);
    return;
  }
  if (argument <= 0xff) {
    writer.writeUint8(prefix | 24);
    writer.writeUint8(argument);
    return;
  }
  if (argument <= 0xffff) {
    writer.writeUint8(prefix | 25);
    writer.writeUint16(argument);
    return;
  }
  if (argument <= 0xffffffff) {
    writer.writeUint8(prefix | 26);
    writer.writeUint32(argument);
    return;
  }
  writer.writeUint8(prefix | 27);
  const high = Math.floor(argument / TWO_POW_32);
  const low = argument - high * TWO_POW_32;
  writer.writeUint32(high);
  writer.writeUint32(low);
}

const CBOR_ENCODER: BinaryDocumentEncoder<CBORTag> = {
  formatName: "CBOR",
  isFormatValue(entry): entry is CBORTag {
    return isTag(entry);
  },
  writeNull(writer) {
    writer.writeUint8(0xf6);
  },
  writeBoolean(writer, value) {
    writer.writeUint8(value ? 0xf5 : 0xf4);
  },
  writeInteger(writer, value) {
    if (value >= 0) {
      writeTypeAndArgument(writer, 0, value);
    } else {
      writeTypeAndArgument(writer, 1, -1 - value);
    }
  },
  writeFloat64(writer, value) {
    writer.writeUint8(0xfb);
    writer.writeFloat64(value);
  },
  writeString(writer, text) {
    const encoded = encodeUTF8(text);
    writeTypeAndArgument(writer, 3, encoded.byteLength);
    writer.writeBytes(encoded);
  },
  writeBytes(writer, rawBytes) {
    writeTypeAndArgument(writer, 2, rawBytes.byteLength);
    writer.writeBytes(rawBytes);
  },
  writeArrayHeader(writer, itemCount) {
    writeTypeAndArgument(writer, 4, itemCount);
  },
  writeMapHeader(writer, entryCount) {
    writeTypeAndArgument(writer, 5, entryCount);
  },
  writeFormatValue(writer, tagged, encodeNested) {
    writeTypeAndArgument(writer, 6, tagged.tag);
    encodeNested(tagged.value);
  },
};

function readArgumentBigInt(
  // oxlint-disable-next-line typescript/prefer-readonly-parameter-types -- advances binary reader cursor in place
  reader: BinaryBufferReader,
  additionalInfo: number,
): bigint {
  if (additionalInfo < 24) {
    return BigInt(additionalInfo);
  }
  if (additionalInfo === 24) {
    return BigInt(reader.readUint8());
  }
  if (additionalInfo === 25) {
    return BigInt(reader.readUint16());
  }
  if (additionalInfo === 26) {
    return BigInt(reader.readUint32());
  }
  if (additionalInfo === 27) {
    const high = BigInt(reader.readUint32());
    const low = BigInt(reader.readUint32());
    return (high << 32n) | low;
  }
  throw new SyntaxError(`Invalid CBOR additional information value ${additionalInfo}`);
}

function readSafeLength(
  // oxlint-disable-next-line typescript/prefer-readonly-parameter-types -- advances binary reader cursor in place
  reader: BinaryBufferReader,
  additionalInfo: number,
): number {
  const lengthBigInt = readArgumentBigInt(reader, additionalInfo);
  if (lengthBigInt > BigInt(Number.MAX_SAFE_INTEGER)) {
    throw new SyntaxError("CBOR length exceeds safe integer range");
  }
  return Number(lengthBigInt);
}

// Half-precision (binary16) floating-point decoding.
function decodeFloat16(bits: number): number {
  const sign = (bits & 0x8000) === 0 ? 1 : -1;
  const exponent = (bits >> 10) & 0x1f;
  const fraction = bits & 0x03ff;
  if (exponent === 0) {
    return sign * 2 ** -14 * (fraction / 1024);
  }
  if (exponent === 31) {
    return fraction === 0 ? sign * Number.POSITIVE_INFINITY : Number.NaN;
  }
  return sign * 2 ** (exponent - 15) * (1 + fraction / 1024);
}

function readIndefiniteChunks(
  // oxlint-disable-next-line typescript/prefer-readonly-parameter-types -- advances binary reader cursor in place
  reader: BinaryBufferReader,
  expectedMajorType: 2 | 3,
  containerLabel: string,
): readonly Uint8Array[] {
  const chunks: Uint8Array[] = [];
  while (true) {
    const nextByte = reader.readUint8();
    if (nextByte === 0xff) {
      return chunks;
    }
    const chunkMajor = nextByte >> 5;
    const chunkInfo = nextByte & 0x1f;
    if (chunkMajor !== expectedMajorType || chunkInfo === 31) {
      throw new SyntaxError(`Invalid chunk inside indefinite-length CBOR ${containerLabel}`);
    }
    chunks.push(readSliceCopy(reader, readSafeLength(reader, chunkInfo)));
  }
}

function isIndefiniteEnd(
  // oxlint-disable-next-line typescript/prefer-readonly-parameter-types -- advances binary reader cursor in place
  reader: BinaryBufferReader,
  containerLabel: string,
): boolean {
  if (reader.remaining === 0) {
    throw new SyntaxError(`Unterminated indefinite-length CBOR ${containerLabel}`);
  }
  if (reader.peekUint8() === 0xff) {
    reader.readUint8();
    return true;
  }
  return false;
}

function decodeItem(
  // oxlint-disable-next-line typescript/prefer-readonly-parameter-types -- advances binary reader cursor in place
  reader: BinaryBufferReader,
  depth: number,
): unknown {
  if (depth > MAX_NESTING_DEPTH) {
    throw new SyntaxError("CBOR nesting depth limit exceeded");
  }
  const initialByte = reader.readUint8();
  const majorType = initialByte >> 5;
  const additionalInfo = initialByte & 0x1f;

  switch (majorType) {
    case 0: {
      const unsignedValue = readArgumentBigInt(reader, additionalInfo);
      if (unsignedValue > BigInt(Number.MAX_SAFE_INTEGER)) {
        throw new SyntaxError("CBOR unsigned integer exceeds JavaScript safe integer range");
      }
      return Number(unsignedValue);
    }
    case 1: {
      const magnitude = readArgumentBigInt(reader, additionalInfo);
      const signedValue = -1n - magnitude;
      if (signedValue < BigInt(Number.MIN_SAFE_INTEGER)) {
        throw new SyntaxError("CBOR negative integer exceeds JavaScript safe integer range");
      }
      return Number(signedValue);
    }
    case 2: {
      if (additionalInfo === 31) {
        return concatBytes(readIndefiniteChunks(reader, 2, "byte string"));
      }
      return readSliceCopy(reader, readSafeLength(reader, additionalInfo));
    }
    case 3: {
      if (additionalInfo === 31) {
        const chunks = readIndefiniteChunks(reader, 3, "text string");
        let combined = "";
        for (const chunk of chunks) {
          combined += decodeUTF8Slice(chunk, "CBOR text string");
        }
        return combined;
      }
      return decodeUTF8Slice(
        reader.readBytes(readSafeLength(reader, additionalInfo)),
        "CBOR text string",
      );
    }
    case 4: {
      const items: unknown[] = [];
      const isIndefinite = additionalInfo === 31;
      let remaining = isIndefinite ? 0 : readSafeLength(reader, additionalInfo);
      while (isIndefinite ? !isIndefiniteEnd(reader, "array") : remaining > 0) {
        remaining -= 1;
        items.push(decodeItem(reader, depth + 1));
      }
      return items;
    }
    case 5: {
      const record: Record<string, unknown> = {};
      const isIndefinite = additionalInfo === 31;
      let remaining = isIndefinite ? 0 : readSafeLength(reader, additionalInfo);
      while (isIndefinite ? !isIndefiniteEnd(reader, "map") : remaining > 0) {
        remaining -= 1;
        const key = stringifyMapKey(decodeItem(reader, depth + 1), "CBOR");
        defineOwnProperty(record, key, decodeItem(reader, depth + 1));
      }
      return record;
    }
    case 6: {
      if (additionalInfo === 31) {
        throw new SyntaxError("Invalid indefinite-length CBOR tag");
      }
      const tagBigInt = readArgumentBigInt(reader, additionalInfo);
      if (tagBigInt > BigInt(Number.MAX_SAFE_INTEGER)) {
        throw new SyntaxError("CBOR tag number exceeds JavaScript safe integer range");
      }
      const taggedValue = decodeItem(reader, depth + 1);
      return createTag(Number(tagBigInt), taggedValue);
    }
    case 7:
      return decodeSimpleOrFloat(reader, additionalInfo);
    default:
      throw new SyntaxError(`Invalid CBOR major type ${majorType}`);
  }
}

function decodeSimpleOrFloat(
  // oxlint-disable-next-line typescript/prefer-readonly-parameter-types -- advances binary reader cursor in place
  reader: BinaryBufferReader,
  additionalInfo: number,
): unknown {
  if (additionalInfo === 20) {
    return false;
  }
  if (additionalInfo === 21) {
    return true;
  }
  if (additionalInfo === 22 || additionalInfo === 23) {
    return null;
  }
  if (additionalInfo === 24) {
    const simpleValue = reader.readUint8();
    if (simpleValue < 32) {
      throw new SyntaxError(`Invalid CBOR 1-byte simple value ${simpleValue}`);
    }
    return null;
  }
  if (additionalInfo === 25) {
    return decodeFloat16(reader.readUint16());
  }
  if (additionalInfo === 26) {
    return reader.readFloat32();
  }
  if (additionalInfo === 27) {
    return reader.readFloat64();
  }
  if (additionalInfo < 20) {
    return null;
  }
  throw new SyntaxError(`Invalid CBOR simple/float additional info ${additionalInfo}`);
}

/**
 * Encodes a JavaScript value into CBOR bytes.
 *
 * Supports `Uint8Array` / `ArrayBuffer` byte strings, `CBORTag` values created
 * via `createTag()`, non-finite floats, `toJSON()`, and an optional `replacer`.
 *
 * @param value Value to encode.
 * @param replacer Optional filter function `(key, value) => unknown`, property allowlist array, or `null`.
 * @returns Encoded CBOR bytes.
 * @throws `TypeError` When `value` is `undefined`, contains circular references, or contains unsupported values such as `BigInt` without a `replacer` or `toJSON()`.
 *
 * @example
 * ```ts
 * import * as CBOR from "ttunlov:serialize/cbor";
 *
 * const bytes = CBOR.encode({ host: "127.0.0.1", port: 8080 });
 * console.log(bytes.byteLength);
 * ```
 */
export function encode(value: unknown, replacer?: Replacer): Uint8Array {
  return encodeBinaryDocument(value, replacer, CBOR_ENCODER);
}

/**
 * Decodes CBOR bytes into a JavaScript value.
 *
 * CBOR byte strings decode to `Uint8Array<ArrayBuffer>` and CBOR semantic tags
 * decode to `CBORTag` values that can be transformed in `reviver`.
 *
 * @param bytes CBOR-encoded byte buffer to decode.
 * @param reviver Optional callback invoked for each key-value pair from innermost values up to the root `""` key. Returning `undefined` omits the property.
 * @returns Decoded JavaScript value.
 * @throws `SyntaxError` When `bytes` is empty, malformed, or has trailing bytes.
 *
 * @example
 * ```ts
 * import * as CBOR from "ttunlov:serialize/cbor";
 *
 * const encoded = CBOR.encode(CBOR.createTag(0, "2026-12-22T02:00:00Z"));
 * const decoded = CBOR.decode(encoded, (_key, value) =>
 *   CBOR.isTag(value) && value.tag === 0 ? Temporal.Instant.from(String(value.value)) : value,
 * );
 * console.log(String(decoded));
 * ```
 */
export function decode(bytes: BufferSource, reviver?: Reviver): unknown {
  return decodeBinaryDocument(
    bytes,
    (reader) => decodeItem(reader, 0),
    reviver,
    "CBOR",
    (entry) => isTag(entry) || entry instanceof Uint8Array,
  );
}
