/**
 * URL- and filename-safe
 * Base64 encoding and decoding layered directly on `ttunlov:encoding/base64`.
 *
 * @module ttunlov:encoding/base64url
 */

import { ASCII_WHITESPACE_PATTERN } from "ttunlov:encoding/_internal/alphabets";
import {
  createBlockDecodeStream,
  createBlockEncodeStream,
} from "ttunlov:encoding/_internal/block-streams";
import {
  decodeBytes as decodeStandardBase64Bytes,
  decodeText as decodeStandardBase64Text,
  encodeBytes as encodeStandardBase64Bytes,
  encodeText as encodeStandardBase64Text,
} from "ttunlov:encoding/base64";

const BASE64_ENCODE_BLOCK_BYTES = 3;
const BASE64_DECODE_BLOCK_CHARS = 4;

function toURLSafeAlphabet(standardBase64: string): string {
  return standardBase64.replaceAll("+", "-").replaceAll("/", "_").replace(/=+$/u, "");
}

function toStandardAlphabet(base64URL: string): string {
  const cleaned = base64URL.replaceAll(ASCII_WHITESPACE_PATTERN, "");
  if (cleaned.includes("+") || cleaned.includes("/")) {
    throw new SyntaxError("Base64URL input must not contain '+' or '/' characters");
  }
  const translated = cleaned.replaceAll("-", "+").replaceAll("_", "/");
  const remainder = translated.length % BASE64_DECODE_BLOCK_CHARS;
  if (remainder === 2 || remainder === 3) {
    return translated.padEnd(translated.length + (BASE64_DECODE_BLOCK_CHARS - remainder), "=");
  }
  return translated;
}

/**
 * Encodes raw bytes as an unpadded Base64URL string.
 *
 * @param bytes Binary payload to encode.
 * @returns Unpadded URL-safe Base64 string (`-` and `_`).
 *
 * @example
 * ```ts
 * import { encodeBytes } from "ttunlov:encoding/base64url";
 *
 * const encoded = encodeBytes(new Uint8Array([0xfb, 0xff]));
 * ```
 */
export function encodeBytes(bytes: Readonly<Uint8Array>): string {
  return toURLSafeAlphabet(encodeStandardBase64Bytes(bytes));
}

/**
 * Decodes a Base64URL string (unpadded or padded) into raw
 * bytes.
 *
 * @param encoded Base64URL-encoded string.
 * @returns Decoded byte buffer.
 * @throws `SyntaxError` When `encoded` contains standard `+` or `/` characters.
 *
 * @example
 * ```ts
 * import { decodeBytes } from "ttunlov:encoding/base64url";
 *
 * const bytes = decodeBytes("-_8");
 * ```
 */
export function decodeBytes(encoded: string): Uint8Array {
  return decodeStandardBase64Bytes(toStandardAlphabet(encoded));
}

/**
 * Encodes a UTF-8 string as an unpadded Base64URL string.
 *
 * @param text UTF-8 string to encode.
 * @returns Unpadded URL-safe Base64 string.
 *
 * @example
 * ```ts
 * import { encodeText } from "ttunlov:encoding/base64url";
 *
 * const encoded = encodeText("hello");
 * ```
 */
export function encodeText(text: string): string {
  return toURLSafeAlphabet(encodeStandardBase64Text(text));
}

/**
 * Decodes a Base64URL string into a UTF-8 string.
 *
 * @param encoded Base64URL-encoded string.
 * @returns Decoded UTF-8 string.
 *
 * @example
 * ```ts
 * import { decodeText } from "ttunlov:encoding/base64url";
 *
 * const text = decodeText("aGVsbG8");
 * ```
 */
export function decodeText(encoded: string): string {
  return decodeStandardBase64Text(toStandardAlphabet(encoded));
}

/**
 * Creates a `TransformStream` that incrementally encodes `Uint8Array` or UTF-8
 * `string` chunks into unpadded Base64URL text, buffering
 * partial 3-byte blocks across chunk boundaries.
 *
 * @returns `TransformStream` converting binary or text chunks into Base64URL strings.
 *
 * @example
 * ```ts
 * import { createEncodeStream } from "ttunlov:encoding/base64url";
 *
 * const stream = createEncodeStream();
 * ```
 */
export function createEncodeStream(): TransformStream<Readonly<Uint8Array> | string, string> {
  return createBlockEncodeStream(BASE64_ENCODE_BLOCK_BYTES, encodeBytes);
}

/**
 * Creates a `TransformStream` that incrementally decodes
 * Base64URL text chunks into `Uint8Array` buffers, buffering partial
 * 4-character groups across chunk boundaries.
 *
 * @returns `TransformStream` converting Base64URL text chunks into byte buffers.
 *
 * @example
 * ```ts
 * import { createDecodeStream } from "ttunlov:encoding/base64url";
 *
 * const stream = createDecodeStream();
 * ```
 */
export function createDecodeStream(): TransformStream<string, Uint8Array> {
  return createBlockDecodeStream(BASE64_DECODE_BLOCK_CHARS, decodeBytes, ASCII_WHITESPACE_PATTERN);
}
