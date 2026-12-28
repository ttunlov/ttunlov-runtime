/**
 * `ttunlov:encoding/form-urlencoded`: `application/x-www-form-urlencoded`
 * percent-encoding and decoding for `Uint8Array`, UTF-8 `string`, and
 * `TransformStream` pipelines.
 */

import { bytesFromSource } from "ttunlov:bytes/codec";
import {
  createPercentDecodeStream,
  decodePercentBytes,
  encodePercentBytes,
} from "ttunlov:encoding/_internal";

const TEXT_ENCODER = new TextEncoder();
const TEXT_DECODER = new TextDecoder();

function isUnencodedFormByte(byte: number): boolean {
  return (
    byte === 0x2a || // *
    byte === 0x2d || // -
    byte === 0x2e || // .
    (byte >= 0x30 && byte <= 0x39) || // 0-9
    (byte >= 0x41 && byte <= 0x5a) || // A-Z
    byte === 0x5f || // _
    (byte >= 0x61 && byte <= 0x7a) // a-z
  );
}

/**
 * Encodes raw bytes using `application/x-www-form-urlencoded` rules.
 * Unencoded ASCII bytes (`A-Z`, `a-z`, `0-9`, `*`, `-`, `.`, `_`) pass through
 * verbatim, space (`0x20`) encodes as `+`, and all other bytes encode as
 * uppercase `%XX`.
 *
 * @param bytes Binary payload to encode.
 * @returns `application/x-www-form-urlencoded` encoded string.
 *
 * @example
 * ```ts
 * import { encodeBytes } from "ttunlov:encoding/form-urlencoded";
 *
 * const encoded = encodeBytes(new Uint8Array([0x68, 0x69, 0x20, 0x2a])); // "hi+*"
 * ```
 */
export function encodeBytes(bytes: Uint8Array): string {
  return encodePercentBytes(bytes, isUnencodedFormByte, true);
}

/**
 * Decodes an `application/x-www-form-urlencoded` string into raw bytes.
 * Converts `+` to space (`0x20`) and decodes valid `%XX` sequences while
 * preserving malformed `%` sequences literally.
 *
 * @param encoded Form-urlencoded string to decode.
 * @returns Decoded byte buffer.
 *
 * @example
 * ```ts
 * import { decodeBytes } from "ttunlov:encoding/form-urlencoded";
 *
 * const bytes = decodeBytes("hi+%21");
 * ```
 */
export function decodeBytes(encoded: string): Uint8Array<ArrayBuffer> {
  return decodePercentBytes(encoded, true, false);
}

/**
 * Encodes a UTF-8 string using `application/x-www-form-urlencoded` rules.
 *
 * @param text UTF-8 string to encode.
 * @returns `application/x-www-form-urlencoded` encoded string.
 *
 * @example
 * ```ts
 * import { encodeText } from "ttunlov:encoding/form-urlencoded";
 *
 * const encoded = encodeText("hello world*~"); // "hello+world*%7E"
 * ```
 */
export function encodeText(text: string): string {
  return encodeBytes(TEXT_ENCODER.encode(text));
}

/**
 * Decodes an `application/x-www-form-urlencoded` string into a UTF-8 string.
 *
 * @param encoded Form-urlencoded string to decode.
 * @returns Decoded UTF-8 string.
 *
 * @example
 * ```ts
 * import { decodeText } from "ttunlov:encoding/form-urlencoded";
 *
 * const text = decodeText("hello+world%21"); // "hello world!"
 * ```
 */
export function decodeText(encoded: string): string {
  return TEXT_DECODER.decode(decodeBytes(encoded));
}

/**
 * Serializes name-value pairs using `application/x-www-form-urlencoded`
 * rules, joining encoded `name=value` entries with `&`.
 *
 * @param pairs Iterable sequence of `[name, value]` string tuples to encode.
 * @returns Serialized `application/x-www-form-urlencoded` string.
 *
 * @example
 * ```ts
 * import { encodePairs } from "ttunlov:encoding/form-urlencoded";
 *
 * const query = encodePairs([
 *   ["q", "hello world"],
 *   ["tag", "a&b"],
 * ]); // "q=hello+world&tag=a%26b"
 * ```
 */
export function encodePairs(pairs: Iterable<readonly [string, string]>): string {
  const serializedPairs: string[] = [];
  for (const [name, value] of pairs) {
    serializedPairs.push(encodeText(name) + "=" + encodeText(value));
  }
  return serializedPairs.join("&");
}

/**
 * Parses an `application/x-www-form-urlencoded` string into `[name, value]`
 * string tuples. Strips a single optional leading `?`,
 * skips empty `&`-delimited segments, and treats segments without `=` as having
 * an empty value.
 *
 * @param encoded Form-urlencoded query string to parse.
 * @returns Array of decoded `[name, value]` string tuples in source order.
 *
 * @example
 * ```ts
 * import { decodePairs } from "ttunlov:encoding/form-urlencoded";
 *
 * const pairs = decodePairs("?q=hello+world&flag"); // [["q", "hello world"], ["flag", ""]]
 * ```
 */
export function decodePairs(encoded: string): [string, string][] {
  const encodedWithoutPrefix = encoded.startsWith("?") ? encoded.slice(1) : encoded;
  if (encodedWithoutPrefix.length === 0) {
    return [];
  }
  const segments = encodedWithoutPrefix.split("&");
  const parsedPairs: [string, string][] = [];
  for (let segmentIndex = 0; segmentIndex < segments.length; segmentIndex += 1) {
    const segment = segments[segmentIndex];
    if (segment === undefined || segment.length === 0) {
      continue;
    }
    const separatorIndex = segment.indexOf("=");
    if (separatorIndex === -1) {
      parsedPairs.push([decodeText(segment), ""]);
    } else {
      const rawName = segment.slice(0, separatorIndex);
      const rawValue = segment.slice(separatorIndex + 1);
      parsedPairs.push([decodeText(rawName), decodeText(rawValue)]);
    }
  }
  return parsedPairs;
}

/**
 * Creates a `TransformStream` that incrementally encodes `Uint8Array` or UTF-8
 * `string` chunks into `application/x-www-form-urlencoded` text.
 *
 * @returns `TransformStream` converting binary or text chunks into form-urlencoded strings.
 *
 * @example
 * ```ts
 * import { createEncodeStream } from "ttunlov:encoding/form-urlencoded";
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
 * `application/x-www-form-urlencoded` text chunks into `Uint8Array` buffers,
 * buffering incomplete `%` or `%X` escape sequences across chunk boundaries and
 * passing malformed trailing escapes through literally on flush.
 *
 * @returns `TransformStream` converting form-urlencoded text chunks into byte buffers.
 *
 * @example
 * ```ts
 * import { createDecodeStream } from "ttunlov:encoding/form-urlencoded";
 *
 * const stream = createDecodeStream();
 * ```
 */
export function createDecodeStream(): TransformStream<string, Uint8Array<ArrayBuffer>> {
  return createPercentDecodeStream(decodeBytes, false);
}
