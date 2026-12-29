/* oxlint-disable unicorn/prefer-code-point -- hot ASCII-only byte/delimiter scanner uses charCodeAt */
/**
 * `ttunlov:encoding/base32`: Standard Base32 encoding and
 * decoding for `Uint8Array`, UTF-8 `string`, and `TransformStream`
 * pipelines.
 */

import { createBlockDecodeStream, createBlockEncodeStream } from "ttunlov:encoding/_internal";

const TEXT_ENCODER = new TextEncoder();
const TEXT_DECODER = new TextDecoder();
const BASE32_ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
const BASE32_ENCODE_BLOCK_BYTES = 5;
const BASE32_DECODE_BLOCK_CHARS = 8;

const BASE32_DECODE_TABLE: Int8Array = /* #__PURE__ */ (() => {
  const table = new Int8Array(128);
  table.fill(-1);
  for (let index = 0; index < BASE32_ALPHABET.length; index += 1) {
    const upperCode = BASE32_ALPHABET.charCodeAt(index);
    table[upperCode] = index;
    // Standard Base32 is case-insensitive on decode.
    if (upperCode >= 0x41 && upperCode <= 0x5a) {
      table[upperCode + 32] = index;
    }
  }
  return table;
})();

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
export function encodeBytes(bytes: Uint8Array): string {
  if (bytes.byteLength === 0) {
    return "";
  }

  let output = "";
  let offset = 0;

  while (offset + BASE32_ENCODE_BLOCK_BYTES <= bytes.byteLength) {
    const byte0 = bytes[offset] ?? 0;
    const byte1 = bytes[offset + 1] ?? 0;
    const byte2 = bytes[offset + 2] ?? 0;
    const byte3 = bytes[offset + 3] ?? 0;
    const byte4 = bytes[offset + 4] ?? 0;

    output +=
      BASE32_ALPHABET.charAt((byte0 >>> 3) & 0x1f) +
      BASE32_ALPHABET.charAt(((byte0 << 2) | (byte1 >>> 6)) & 0x1f) +
      BASE32_ALPHABET.charAt((byte1 >>> 1) & 0x1f) +
      BASE32_ALPHABET.charAt(((byte1 << 4) | (byte2 >>> 4)) & 0x1f) +
      BASE32_ALPHABET.charAt(((byte2 << 1) | (byte3 >>> 7)) & 0x1f) +
      BASE32_ALPHABET.charAt((byte3 >>> 2) & 0x1f) +
      BASE32_ALPHABET.charAt(((byte3 << 3) | (byte4 >>> 5)) & 0x1f) +
      BASE32_ALPHABET.charAt(byte4 & 0x1f);

    offset += BASE32_ENCODE_BLOCK_BYTES;
  }

  const remaining = bytes.byteLength - offset;
  if (remaining === 1) {
    const byte0 = bytes[offset] ?? 0;
    output +=
      BASE32_ALPHABET.charAt((byte0 >>> 3) & 0x1f) +
      BASE32_ALPHABET.charAt((byte0 << 2) & 0x1f) +
      "======";
  } else if (remaining === 2) {
    const byte0 = bytes[offset] ?? 0;
    const byte1 = bytes[offset + 1] ?? 0;
    output +=
      BASE32_ALPHABET.charAt((byte0 >>> 3) & 0x1f) +
      BASE32_ALPHABET.charAt(((byte0 << 2) | (byte1 >>> 6)) & 0x1f) +
      BASE32_ALPHABET.charAt((byte1 >>> 1) & 0x1f) +
      BASE32_ALPHABET.charAt((byte1 << 4) & 0x1f) +
      "====";
  } else if (remaining === 3) {
    const byte0 = bytes[offset] ?? 0;
    const byte1 = bytes[offset + 1] ?? 0;
    const byte2 = bytes[offset + 2] ?? 0;
    output +=
      BASE32_ALPHABET.charAt((byte0 >>> 3) & 0x1f) +
      BASE32_ALPHABET.charAt(((byte0 << 2) | (byte1 >>> 6)) & 0x1f) +
      BASE32_ALPHABET.charAt((byte1 >>> 1) & 0x1f) +
      BASE32_ALPHABET.charAt(((byte1 << 4) | (byte2 >>> 4)) & 0x1f) +
      BASE32_ALPHABET.charAt((byte2 << 1) & 0x1f) +
      "===";
  } else if (remaining === 4) {
    const byte0 = bytes[offset] ?? 0;
    const byte1 = bytes[offset + 1] ?? 0;
    const byte2 = bytes[offset + 2] ?? 0;
    const byte3 = bytes[offset + 3] ?? 0;
    output +=
      BASE32_ALPHABET.charAt((byte0 >>> 3) & 0x1f) +
      BASE32_ALPHABET.charAt(((byte0 << 2) | (byte1 >>> 6)) & 0x1f) +
      BASE32_ALPHABET.charAt((byte1 >>> 1) & 0x1f) +
      BASE32_ALPHABET.charAt(((byte1 << 4) | (byte2 >>> 4)) & 0x1f) +
      BASE32_ALPHABET.charAt(((byte2 << 1) | (byte3 >>> 7)) & 0x1f) +
      BASE32_ALPHABET.charAt((byte3 >>> 2) & 0x1f) +
      BASE32_ALPHABET.charAt((byte3 << 3) & 0x1f) +
      "=";
  }

  return output;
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
export function decodeBytes(encoded: string): Uint8Array<ArrayBuffer> {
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

  const remainderChars = dataLength % BASE32_DECODE_BLOCK_CHARS;
  if (remainderChars === 1 || remainderChars === 3 || remainderChars === 6) {
    throw new SyntaxError("Base32 string has an invalid length");
  }

  const outputLength = Math.floor((dataLength * 5) / 8);
  const output = new Uint8Array(outputLength);
  let bitBuffer = 0;
  let bufferedBits = 0;
  let outputOffset = 0;

  for (let index = 0; index < dataLength; index += 1) {
    const codeUnit = encoded.charCodeAt(index);
    const quintet = codeUnit < 128 ? (BASE32_DECODE_TABLE[codeUnit] ?? -1) : -1;
    if (quintet < 0) {
      throw new SyntaxError("Base32 string contains invalid characters");
    }
    bitBuffer = (bitBuffer << 5) | quintet;
    bufferedBits += 5;
    if (bufferedBits >= 8) {
      bufferedBits -= 8;
      output[outputOffset] = (bitBuffer >>> bufferedBits) & 0xff;
      outputOffset += 1;
    }
  }

  // Canonical encoding requires unused trailing pad bits to be zero.
  if (bufferedBits > 0 && (bitBuffer & ((1 << bufferedBits) - 1)) !== 0) {
    throw new SyntaxError("Base32 string has non-zero trailing pad bits");
  }

  return output;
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
  return encodeBytes(TEXT_ENCODER.encode(text));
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
  return TEXT_DECODER.decode(decodeBytes(encoded));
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
export function createEncodeStream(): TransformStream<Uint8Array | string, string> {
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
export function createDecodeStream(): TransformStream<string, Uint8Array<ArrayBuffer>> {
  return createBlockDecodeStream(BASE32_DECODE_BLOCK_CHARS, decodeBytes);
}
