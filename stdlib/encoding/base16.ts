/**
 * `ttunlov:encoding/base16`: Base16 (uppercase hexadecimal)
 * encoding and case-insensitive decoding for `Uint8Array`, UTF-8 `string`, and
 * `TransformStream` pipelines, layered on `ttunlov:encoding/hex`.
 */

import { bytesFromSource } from "ttunlov:bytes/codec";
import {
  createDecodeStream as createHexDecodeStream,
  decodeBytes as decodeHexBytes,
  decodeText as decodeHexText,
  encodeBytes as encodeHexBytes,
  encodeText as encodeHexText,
} from "ttunlov:encoding/hex";

/**
 * Encodes raw bytes as an uppercase Base16 string.
 *
 * @param bytes Binary payload to encode.
 * @returns Uppercase hexadecimal string (two characters per byte).
 *
 * @example
 * ```ts
 * import { encodeBytes } from "ttunlov:encoding/base16";
 *
 * const encoded = encodeBytes(new Uint8Array([0x66, 0x6f]));
 * ```
 */
export function encodeBytes(bytes: Uint8Array): string {
  return encodeHexBytes(bytes).toUpperCase();
}

/**
 * Decodes a Base16 string (case-insensitive) into raw
 * bytes.
 *
 * @param encoded Base16 string to decode.
 * @returns Decoded byte buffer.
 * @throws `SyntaxError` When `encoded` has odd length or contains non-alphabet characters.
 *
 * @example
 * ```ts
 * import { decodeBytes } from "ttunlov:encoding/base16";
 *
 * const bytes = decodeBytes("666F");
 * ```
 */
export function decodeBytes(encoded: string): Uint8Array<ArrayBuffer> {
  return decodeHexBytes(encoded);
}

/**
 * Encodes a UTF-8 string as an uppercase Base16 string.
 *
 * @param text UTF-8 string to encode.
 * @returns Uppercase Base16 string.
 *
 * @example
 * ```ts
 * import { encodeText } from "ttunlov:encoding/base16";
 *
 * const encoded = encodeText("foobar");
 * ```
 */
export function encodeText(text: string): string {
  return encodeHexText(text).toUpperCase();
}

/**
 * Decodes a Base16 string into a UTF-8 string.
 *
 * @param encoded Base16 string to decode.
 * @returns Decoded UTF-8 string.
 *
 * @example
 * ```ts
 * import { decodeText } from "ttunlov:encoding/base16";
 *
 * const text = decodeText("666F6F626172");
 * ```
 */
export function decodeText(encoded: string): string {
  return decodeHexText(encoded);
}

/**
 * Creates a `TransformStream` that incrementally encodes `Uint8Array` or UTF-8
 * `string` chunks into uppercase Base16 strings.
 *
 * @returns `TransformStream` converting binary or text chunks into Base16 strings.
 *
 * @example
 * ```ts
 * import { createEncodeStream } from "ttunlov:encoding/base16";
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
 * Creates a `TransformStream` that incrementally decodes
 * Base16 text chunks into `Uint8Array` buffers, buffering a single trailing
 * nibble across chunk boundaries.
 *
 * @returns `TransformStream` converting Base16 text chunks into byte buffers.
 *
 * @example
 * ```ts
 * import { createDecodeStream } from "ttunlov:encoding/base16";
 *
 * const stream = createDecodeStream();
 * ```
 */
export function createDecodeStream(): TransformStream<string, Uint8Array<ArrayBuffer>> {
  return createHexDecodeStream();
}
