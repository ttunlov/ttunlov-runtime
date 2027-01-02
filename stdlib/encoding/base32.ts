/* oxlint-disable unicorn/prefer-code-point -- hot ASCII-only byte/delimiter scanner uses charCodeAt */
/**
 * Standard Base32 encoding and
 * decoding for `Uint8Array`, UTF-8 `string`, and `TransformStream`
 * pipelines.
 *
 * @module ttunlov:encoding/base32
 */

import { createAsciiDecodeTable } from "ttunlov:encoding/_internal/alphabets";
import { decodeBase32Bytes, encodeBase32Bytes } from "ttunlov:encoding/_internal/base32";
import {
  createBlockDecodeStream,
  createBlockEncodeStream,
} from "ttunlov:encoding/_internal/block-streams";
import {
  decodeBytes as decodeUTF8Bytes,
  encodeText as encodeUTF8Text,
} from "ttunlov:encoding/utf8";

const BASE32_ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
const BASE32_ENCODE_BLOCK_BYTES = 5;
const BASE32_DECODE_BLOCK_CHARS = 8;

// Standard Base32 is case-insensitive on decode.
const BASE32_DECODE_TABLE: Readonly<Int8Array> = /* #__PURE__ */ createAsciiDecodeTable(
  BASE32_ALPHABET,
  true,
);

/**
 * Encodes raw bytes as a standard padded Base32 string.
 *
 * @param bytes Binary payload to encode.
 * @returns Uppercase padded Base32 string.
 *
 * @example
 * ```ts
 * import { encodeBytes } from "ttunlov:encoding/base32";
 *
 * const encoded = encodeBytes(new Uint8Array([0x66, 0x6f, 0x6f]));
 * ```
 */
export function encodeBytes(bytes: Readonly<Uint8Array>): string {
  return encodeBase32Bytes(bytes, BASE32_ALPHABET, true);
}

/**
 * Decodes a Base32 string (case-insensitive, padded or
 * unpadded) into raw bytes.
 *
 * @param encoded Base32-encoded string.
 * @returns Decoded byte buffer.
 * @throws `SyntaxError` When `encoded` contains non-alphabet characters, invalid padding, impossible lengths, or non-zero trailing pad bits.
 *
 * @example
 * ```ts
 * import { decodeBytes } from "ttunlov:encoding/base32";
 *
 * const bytes = decodeBytes("MZXW6===");
 * ```
 */
export function decodeBytes(encoded: string): Uint8Array {
  if (encoded.length === 0) {
    return new Uint8Array(0);
  }

  let dataLength = encoded.length;
  let paddingCount = 0;
  while (dataLength > 0 && encoded.charCodeAt(dataLength - 1) === 0x3d) {
    dataLength -= 1;
    paddingCount += 1;
  }

  if (paddingCount > 0) {
    if (encoded.length % BASE32_DECODE_BLOCK_CHARS !== 0) {
      throw new SyntaxError("Padded Base32 string length must be a multiple of 8");
    }
    if (paddingCount !== 1 && paddingCount !== 3 && paddingCount !== 4 && paddingCount !== 6) {
      throw new SyntaxError(`Invalid Base32 padding length: ${paddingCount}`);
    }
  }

  return decodeBase32Bytes(encoded, dataLength, BASE32_DECODE_TABLE, "Base32");
}

/**
 * Encodes a UTF-8 string as a standard Base32 string.
 *
 * @param text UTF-8 string to encode.
 * @returns Uppercase padded Base32 string.
 *
 * @example
 * ```ts
 * import { encodeText } from "ttunlov:encoding/base32";
 *
 * const encoded = encodeText("foobar");
 * ```
 */
export function encodeText(text: string): string {
  return encodeBytes(encodeUTF8Text(text));
}

/**
 * Decodes a standard Base32 string into a UTF-8 string.
 *
 * @param encoded Base32-encoded string.
 * @returns Decoded UTF-8 string.
 *
 * @example
 * ```ts
 * import { decodeText } from "ttunlov:encoding/base32";
 *
 * const text = decodeText("MZXW6YTBOI======");
 * ```
 */
export function decodeText(encoded: string): string {
  return decodeUTF8Bytes(decodeBytes(encoded), { fatal: false });
}

/**
 * Creates a `TransformStream` that incrementally encodes `Uint8Array` or UTF-8
 * `string` chunks into standard Base32 text, buffering
 * partial 5-byte blocks across chunk boundaries so padding is emitted only on
 * stream flush.
 *
 * @returns `TransformStream` converting binary or text chunks into Base32 strings.
 *
 * @example
 * ```ts
 * import { createEncodeStream } from "ttunlov:encoding/base32";
 *
 * const stream = createEncodeStream();
 * ```
 */
export function createEncodeStream(): TransformStream<Readonly<Uint8Array> | string, string> {
  return createBlockEncodeStream(BASE32_ENCODE_BLOCK_BYTES, encodeBytes);
}

/**
 * Creates a `TransformStream` that incrementally decodes standard
 * Base32 text chunks into `Uint8Array` buffers, buffering partial
 * 8-character groups across chunk boundaries.
 *
 * @returns `TransformStream` converting Base32 text chunks into byte buffers.
 *
 * @example
 * ```ts
 * import { createDecodeStream } from "ttunlov:encoding/base32";
 *
 * const stream = createDecodeStream();
 * ```
 */
export function createDecodeStream(): TransformStream<string, Uint8Array> {
  return createBlockDecodeStream(BASE32_DECODE_BLOCK_CHARS, decodeBytes);
}
