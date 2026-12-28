/**
 * `ttunlov:encoding/percent`: Standard percent-encoding and decoding for
 * `Uint8Array`, UTF-8 `string`, and `TransformStream` pipelines.
 */

import { bytesFromSource } from "ttunlov:bytes/codec";
import {
  createPercentDecodeStream,
  decodePercentBytes,
  encodePercentBytes,
} from "ttunlov:encoding/_internal";

const TEXT_ENCODER = new TextEncoder();
const TEXT_DECODER = new TextDecoder();

function isUnreservedByte(byte: number): boolean {
  return (
    (byte >= 0x41 && byte <= 0x5a) || // A-Z
    (byte >= 0x61 && byte <= 0x7a) || // a-z
    (byte >= 0x30 && byte <= 0x39) || // 0-9
    byte === 0x2d || // -
    byte === 0x2e || // .
    byte === 0x5f || // _
    byte === 0x7e // ~
  );
}

/**
 * Encodes raw bytes using percent-encoding. Unreserved ASCII bytes
 * (`A-Z`, `a-z`, `0-9`, `-`, `.`, `_`, `~`) pass through verbatim, and all other
 * bytes are encoded as uppercase `%XX`.
 *
 * @param bytes Binary payload to encode.
 * @returns Percent-encoded string.
 *
 * @example
 * ```ts
 * import { encodeBytes } from "ttunlov:encoding/percent";
 *
 * const encoded = encodeBytes(new Uint8Array([0x68, 0x69, 0x20, 0x21]));
 * ```
 */
export function encodeBytes(bytes: Uint8Array): string {
  return encodePercentBytes(bytes, isUnreservedByte, false);
}

/**
 * Decodes a percent-encoded string into raw bytes.
 *
 * @param encoded Percent-encoded string to decode.
 * @returns Decoded byte buffer.
 * @throws `URIError` When a `%` escape sequence is truncated or contains invalid hexadecimal digits.
 *
 * @example
 * ```ts
 * import { decodeBytes } from "ttunlov:encoding/percent";
 *
 * const bytes = decodeBytes("hi%20%21");
 * ```
 */
export function decodeBytes(encoded: string): Uint8Array<ArrayBuffer> {
  return decodePercentBytes(encoded, false, true);
}

/**
 * Encodes a UTF-8 string using percent-encoding.
 *
 * @param text UTF-8 string to encode.
 * @returns Percent-encoded string.
 *
 * @example
 * ```ts
 * import { encodeText } from "ttunlov:encoding/percent";
 *
 * const encoded = encodeText("hello world!");
 * ```
 */
export function encodeText(text: string): string {
  return encodeBytes(TEXT_ENCODER.encode(text));
}

/**
 * Decodes a percent-encoded string into a UTF-8 string.
 *
 * @param encoded Percent-encoded string to decode.
 * @returns Decoded UTF-8 string.
 *
 * @example
 * ```ts
 * import { decodeText } from "ttunlov:encoding/percent";
 *
 * const text = decodeText("hello%20world%21");
 * ```
 */
export function decodeText(encoded: string): string {
  return TEXT_DECODER.decode(decodeBytes(encoded));
}

/**
 * Creates a `TransformStream` that incrementally encodes `Uint8Array` or UTF-8
 * `string` chunks into percent-encoded text.
 *
 * @returns `TransformStream` converting binary or text chunks into percent-encoded strings.
 *
 * @example
 * ```ts
 * import { createEncodeStream } from "ttunlov:encoding/percent";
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
 * Creates a `TransformStream` that incrementally decodes percent-encoded text
 * chunks into `Uint8Array` buffers, buffering incomplete `%` or `%X` escape
 * sequences across chunk boundaries.
 *
 * @returns `TransformStream` converting percent-encoded text chunks into byte buffers.
 *
 * @example
 * ```ts
 * import { createDecodeStream } from "ttunlov:encoding/percent";
 *
 * const stream = createDecodeStream();
 * ```
 */
export function createDecodeStream(): TransformStream<string, Uint8Array<ArrayBuffer>> {
  return createPercentDecodeStream(decodeBytes, true);
}
