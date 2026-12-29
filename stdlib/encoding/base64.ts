/**
 * `ttunlov:encoding/base64`: Standard Base64 encoding and decoding for
 * `Uint8Array`, UTF-8 `string`, and `TransformStream` pipelines.
 */

import { createBlockDecodeStream, createBlockEncodeStream } from "ttunlov:encoding/_internal";

const ASCII_WHITESPACE_PATTERN = /[\t\n\f\r ]+/gu;
const BASE64_ENCODE_BLOCK_BYTES = 3;
const BASE64_DECODE_BLOCK_CHARS = 4;
const BASE64_ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
const BASE64_TABLE_LENGTH = 128;

const BASE64_LOOKUP_TABLE = new Int16Array(BASE64_TABLE_LENGTH);
BASE64_LOOKUP_TABLE.fill(-1);
for (let characterIndex = 0; characterIndex < BASE64_ALPHABET.length; characterIndex += 1) {
  const alphabetCodePoint = BASE64_ALPHABET.codePointAt(characterIndex) ?? 0;
  BASE64_LOOKUP_TABLE[alphabetCodePoint] = characterIndex;
}

let cachedTextEncoder: TextEncoder | undefined;
let cachedTextDecoder: TextDecoder | undefined;

function getTextEncoder(): TextEncoder {
  if (cachedTextEncoder === undefined) {
    cachedTextEncoder = new TextEncoder();
  }
  return cachedTextEncoder;
}

function getTextDecoder(): TextDecoder {
  if (cachedTextDecoder === undefined) {
    cachedTextDecoder = new TextDecoder();
  }
  return cachedTextDecoder;
}

function stripASCIIWhitespace(rawText: string): string {
  let strippedText = "";
  for (let characterIndex = 0; characterIndex < rawText.length; characterIndex += 1) {
    // oxlint-disable-next-line unicorn/prefer-code-point -- ASCII-only charCodeAt lookup
    const codeUnit = rawText.charCodeAt(characterIndex);
    if (
      codeUnit === 0x09 ||
      codeUnit === 0x0a ||
      codeUnit === 0x0c ||
      codeUnit === 0x0d ||
      codeUnit === 0x20
    ) {
      continue;
    }
    strippedText += rawText.charAt(characterIndex);
  }
  return strippedText;
}

function computeEffectiveBase64Length(strippedText: string): number {
  let effectiveLength = strippedText.length;
  if (effectiveLength % 4 === 0) {
    if (
      effectiveLength >= 2 &&
      strippedText.charAt(effectiveLength - 1) === "=" &&
      strippedText.charAt(effectiveLength - 2) === "="
    ) {
      effectiveLength -= 2;
    } else if (effectiveLength >= 1 && strippedText.charAt(effectiveLength - 1) === "=") {
      effectiveLength -= 1;
    }
  }
  if (effectiveLength % 4 === 1) {
    throw new SyntaxError("Invalid Base64 string");
  }
  return effectiveLength;
}

/**
 * Encodes raw bytes as a standard Base64 string.
 *
 * @param bytes Binary payload to encode.
 * @returns Padded Base64 string.
 *
 * @example
 * ```ts
 * import { encodeBytes } from "ttunlov:encoding/base64";
 *
 * const encoded = encodeBytes(new Uint8Array([104, 105]));
 * ```
 */
export function encodeBytes(bytes: Uint8Array): string {
  const byteLength = bytes.byteLength;
  let encoded = "";
  for (let byteIndex = 0; byteIndex < byteLength; byteIndex += 3) {
    const firstByte = bytes[byteIndex] ?? 0;
    const hasSecondByte = byteIndex + 1 < byteLength;
    const hasThirdByte = byteIndex + 2 < byteLength;
    const secondByte = hasSecondByte ? (bytes[byteIndex + 1] ?? 0) : 0;
    const thirdByte = hasThirdByte ? (bytes[byteIndex + 2] ?? 0) : 0;
    const triple = (firstByte << 16) | (secondByte << 8) | thirdByte;
    encoded += BASE64_ALPHABET.charAt((triple >> 18) & 0x3f);
    encoded += BASE64_ALPHABET.charAt((triple >> 12) & 0x3f);
    encoded += hasSecondByte ? BASE64_ALPHABET.charAt((triple >> 6) & 0x3f) : "=";
    encoded += hasThirdByte ? BASE64_ALPHABET.charAt(triple & 0x3f) : "=";
  }
  return encoded;
}

/**
 * Decodes a standard Base64 string into raw bytes.
 *
 * @param encoded Base64-encoded string.
 * @returns Decoded byte buffer.
 *
 * @example
 * ```ts
 * import { decodeBytes } from "ttunlov:encoding/base64";
 *
 * const bytes = decodeBytes("aGk=");
 * ```
 */
export function decodeBytes(encoded: string): Uint8Array<ArrayBuffer> {
  const strippedText = stripASCIIWhitespace(encoded);
  const effectiveLength = computeEffectiveBase64Length(strippedText);
  const outputLength = Math.floor((effectiveLength * 3) / 4);
  const decodedBytes = new Uint8Array(outputLength);
  let bitBuffer = 0;
  let bufferedBitCount = 0;
  let outputIndex = 0;

  for (let characterIndex = 0; characterIndex < effectiveLength; characterIndex += 1) {
    // oxlint-disable-next-line unicorn/prefer-code-point -- ASCII-only charCodeAt lookup
    const codeUnit = strippedText.charCodeAt(characterIndex);
    const sextet = codeUnit < BASE64_TABLE_LENGTH ? (BASE64_LOOKUP_TABLE[codeUnit] ?? -1) : -1;
    if (sextet < 0) {
      throw new SyntaxError("Invalid Base64 string");
    }
    bitBuffer = (bitBuffer << 6) | sextet;
    bufferedBitCount += 6;
    if (bufferedBitCount >= 8) {
      bufferedBitCount -= 8;
      decodedBytes[outputIndex] = (bitBuffer >> bufferedBitCount) & 0xff;
      outputIndex += 1;
    }
  }
  return decodedBytes;
}

/**
 * Encodes a UTF-8 string as a standard Base64 string.
 *
 * @param text UTF-8 string to encode.
 * @returns Padded Base64 string.
 *
 * @example
 * ```ts
 * import { encodeText } from "ttunlov:encoding/base64";
 *
 * const encoded = encodeText("hello");
 * ```
 */
export function encodeText(text: string): string {
  return encodeBytes(getTextEncoder().encode(text));
}

/**
 * Decodes a standard Base64 string into a UTF-8 string.
 *
 * @param encoded Base64-encoded string.
 * @returns Decoded UTF-8 string.
 *
 * @example
 * ```ts
 * import { decodeText } from "ttunlov:encoding/base64";
 *
 * const text = decodeText("aGVsbG8=");
 * ```
 */
export function decodeText(encoded: string): string {
  return getTextDecoder().decode(decodeBytes(encoded));
}

/**
 * Creates a `TransformStream` that incrementally encodes `Uint8Array` or UTF-8
 * `string` chunks into standard Base64 text, buffering partial 3-byte
 * blocks across chunk boundaries so padding is emitted only on stream flush.
 *
 * @returns `TransformStream` converting binary or text chunks into Base64 strings.
 *
 * @example
 * ```ts
 * import { createEncodeStream } from "ttunlov:encoding/base64";
 *
 * const stream = createEncodeStream();
 * ```
 */
export function createEncodeStream(): TransformStream<Uint8Array | string, string> {
  return createBlockEncodeStream(BASE64_ENCODE_BLOCK_BYTES, encodeBytes);
}

/**
 * Creates a `TransformStream` that incrementally decodes standard
 * Base64 text chunks into `Uint8Array` buffers, buffering partial 4-character
 * groups across chunk boundaries.
 *
 * @returns `TransformStream` converting Base64 text chunks into byte buffers.
 *
 * @example
 * ```ts
 * import { createDecodeStream } from "ttunlov:encoding/base64";
 *
 * const stream = createDecodeStream();
 * ```
 */
export function createDecodeStream(): TransformStream<string, Uint8Array<ArrayBuffer>> {
  return createBlockDecodeStream(BASE64_DECODE_BLOCK_CHARS, decodeBytes, ASCII_WHITESPACE_PATTERN);
}
