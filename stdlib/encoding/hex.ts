/**
 * Lowercase hexadecimal encoding and case-insensitive
 * decoding for `Uint8Array`, UTF-8 `string`, and `TransformStream`
 * pipelines.
 *
 * @module ttunlov:encoding/hex
 */

import {
  createBlockDecodeStream,
  createByteEncodeStream,
} from "ttunlov:encoding/_internal/block-streams";
import {
  decodeBytes as decodeUTF8Bytes,
  encodeText as encodeUTF8Text,
} from "ttunlov:encoding/utf8";

const VALID_HEX_PATTERN = /^[0-9a-fA-F]*$/u;

/**
 * Encodes raw bytes as a lowercase hexadecimal string.
 *
 * @param bytes Binary payload to encode.
 * @returns Lowercase hexadecimal string (two characters per byte).
 *
 * @example
 * ```ts
 * import { encodeBytes } from "ttunlov:encoding/hex";
 *
 * const encoded = encodeBytes(new Uint8Array([0xde, 0xad, 0xbe, 0xef]));
 * ```
 */
export function encodeBytes(bytes: Readonly<Uint8Array>): string {
  let output = "";
  for (let index = 0; index < bytes.byteLength; index += 1) {
    output += (bytes[index] ?? 0).toString(16).padStart(2, "0");
  }
  return output;
}

/**
 * Decodes a hexadecimal string (case-insensitive) into raw bytes.
 *
 * @param encoded Hexadecimal string to decode.
 * @returns Decoded byte buffer.
 * @throws `SyntaxError` When `encoded` has an odd length or contains non-hex characters.
 *
 * @example
 * ```ts
 * import { decodeBytes } from "ttunlov:encoding/hex";
 *
 * const bytes = decodeBytes("deadbeef");
 * ```
 */
export function decodeBytes(encoded: string): Uint8Array {
  if (encoded.length % 2 !== 0) {
    throw new SyntaxError("Hex string must have an even number of characters");
  }
  if (!VALID_HEX_PATTERN.test(encoded)) {
    throw new SyntaxError("Hex string contains invalid hexadecimal characters");
  }
  const bytes = new Uint8Array(encoded.length / 2);
  for (let index = 0; index < encoded.length; index += 2) {
    bytes[index / 2] = Number.parseInt(encoded.slice(index, index + 2), 16);
  }
  return bytes;
}

/**
 * Encodes a UTF-8 string as a lowercase hexadecimal string.
 *
 * @param text UTF-8 string to encode.
 * @returns Lowercase hexadecimal string.
 *
 * @example
 * ```ts
 * import { encodeText } from "ttunlov:encoding/hex";
 *
 * const encoded = encodeText("hi");
 * ```
 */
export function encodeText(text: string): string {
  return encodeBytes(encodeUTF8Text(text));
}

/**
 * Decodes a hexadecimal string into a UTF-8 string.
 *
 * @param encoded Hexadecimal string to decode.
 * @returns Decoded UTF-8 string.
 *
 * @example
 * ```ts
 * import { decodeText } from "ttunlov:encoding/hex";
 *
 * const text = decodeText("6869");
 * ```
 */
export function decodeText(encoded: string): string {
  return decodeUTF8Bytes(decodeBytes(encoded), { fatal: false });
}

/**
 * Creates a `TransformStream` that incrementally encodes `Uint8Array` or UTF-8
 * `string` chunks into lowercase hexadecimal strings.
 *
 * @returns `TransformStream` converting binary or text chunks into hex strings.
 *
 * @example
 * ```ts
 * import { createEncodeStream } from "ttunlov:encoding/hex";
 *
 * const stream = createEncodeStream();
 * ```
 */
export function createEncodeStream(): TransformStream<Readonly<Uint8Array> | string, string> {
  return createByteEncodeStream(encodeBytes);
}

/**
 * Creates a `TransformStream` that incrementally decodes hexadecimal text
 * chunks into `Uint8Array` buffers, buffering a single trailing nibble across
 * chunk boundaries.
 *
 * @returns `TransformStream` converting hex text chunks into byte buffers.
 * @throws `SyntaxError` Emitted on the stream when input has an odd length or contains non-hex characters.
 *
 * @example
 * ```ts
 * import { createDecodeStream } from "ttunlov:encoding/hex";
 *
 * const stream = createDecodeStream();
 * ```
 */
export function createDecodeStream(): TransformStream<string, Uint8Array> {
  return createBlockDecodeStream(2, decodeBytes);
}
