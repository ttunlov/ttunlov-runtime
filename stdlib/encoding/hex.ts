/**
 * `ttunlov:encoding/hex`: Lowercase hexadecimal encoding and case-insensitive
 * decoding for `Uint8Array`, UTF-8 `string`, and `TransformStream`
 * pipelines.
 */

import { bytesFromSource } from "ttunlov:bytes/codec";

const TEXT_ENCODER = new TextEncoder();
const TEXT_DECODER = new TextDecoder();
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
export function encodeBytes(bytes: Uint8Array): string {
  let output = "";
  for (let index = 0; index < bytes.byteLength; index += 1) {
    output += (bytes[index] ?? 0).toString(16).padStart(2, "0");
  }
  return output;
}

/**
 * Decodes a hexadecimal string (case-insensitive) into raw bytes. Throws
 * `SyntaxError` if the input has an odd length or contains non-hex characters.
 *
 * @param encoded Hexadecimal string to decode.
 * @returns Decoded byte buffer.
 *
 * @example
 * ```ts
 * import { decodeBytes } from "ttunlov:encoding/hex";
 *
 * const bytes = decodeBytes("deadbeef");
 * ```
 */
export function decodeBytes(encoded: string): Uint8Array<ArrayBuffer> {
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
  return encodeBytes(TEXT_ENCODER.encode(text));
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
  return TEXT_DECODER.decode(decodeBytes(encoded));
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
export function createEncodeStream(): TransformStream<Uint8Array | string, string> {
  return new TransformStream<Uint8Array | string, string>({
    transform(chunk, controller) {
      const chunkBytes = bytesFromSource(chunk);
      if (chunkBytes.byteLength > 0) {
        controller.enqueue(encodeBytes(chunkBytes));
      }
    },
  });
}

/**
 * Creates a `TransformStream` that incrementally decodes hexadecimal text
 * chunks into `Uint8Array` buffers, buffering a single trailing nibble across
 * chunk boundaries and throwing `SyntaxError` on odd-length or invalid input.
 *
 * @returns `TransformStream` converting hex text chunks into byte buffers.
 *
 * @example
 * ```ts
 * import { createDecodeStream } from "ttunlov:encoding/hex";
 *
 * const stream = createDecodeStream();
 * ```
 */
export function createDecodeStream(): TransformStream<string, Uint8Array<ArrayBuffer>> {
  let pendingNibble = "";

  return new TransformStream<string, Uint8Array<ArrayBuffer>>({
    transform(chunk, controller) {
      if (chunk.length === 0) {
        return;
      }
      const combined = pendingNibble + chunk;
      const remainder = combined.length % 2;
      const completeLength = combined.length - remainder;

      if (completeLength > 0) {
        controller.enqueue(decodeBytes(combined.slice(0, completeLength)));
      }
      pendingNibble = combined.slice(completeLength);
    },
    flush(controller) {
      if (pendingNibble.length > 0) {
        pendingNibble = "";
        controller.error(new SyntaxError("Hex stream ended with an odd number of characters"));
      }
    },
  });
}
