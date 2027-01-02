/**
 * `data:` URL encoding and decoding for
 * `Uint8Array`, UTF-8 `string`, and `TransformStream` pipelines.
 *
 * @module ttunlov:encoding/data-url
 */

import { ASCII_WHITESPACE_PATTERN } from "ttunlov:encoding/_internal/alphabets";
import {
  createBlockDecoder,
  createBlockEncodeStream,
} from "ttunlov:encoding/_internal/block-streams";
import { createPercentDecoder } from "ttunlov:encoding/_internal/percent";
import {
  decodeBytes as decodeBase64Bytes,
  encodeBytes as encodeBase64Bytes,
} from "ttunlov:encoding/base64";
import {
  decodeBytes as decodePercentBytes,
  encodeBytes as encodePercentBytes,
} from "ttunlov:encoding/percent";
import {
  decodeBytes as decodeUTF8Bytes,
  encodeText as encodeUTF8Text,
} from "ttunlov:encoding/utf8";

const DATA_URL_SCHEME = "data:";
const DEFAULT_BINARY_MEDIA_TYPE = "application/octet-stream";
const DEFAULT_TEXT_MEDIA_TYPE = "text/plain;charset=utf-8";
const DEFAULT_MEDIA_TYPE = "text/plain;charset=US-ASCII";
const BASE64_PARAMETER_SUFFIX = ";base64";
const BASE64_ENCODE_BLOCK_BYTES = 3;
const BASE64_DECODE_BLOCK_CHARS = 4;

/**
 * Options controlling `data:` URL encoding.
 *
 * @example
 * ```ts
 * import type { DataURLEncodeOptions } from "ttunlov:encoding/data-url";
 *
 * const options: DataURLEncodeOptions = { base64: true, mediaType: "image/png" };
 * ```
 */
export interface DataURLEncodeOptions {
  /**
   * Encode payload bytes using Base64 (`;base64`) instead of percent-encoding.
   * Defaults to `true` for `encodeBytes()` and `createEncodeStream()`, and `false` for `encodeText()`.
   */
  readonly base64?: boolean;
  /**
   * Media type (and optional parameters) included before the payload comma.
   * Defaults to `"application/octet-stream"` for `encodeBytes()` and `"text/plain;charset=utf-8"` for `encodeText()`.
   */
  readonly mediaType?: string;
}

/**
 * Parsed representation of a `data:` URL.
 *
 * @example
 * ```ts
 * import type { DecodedDataURL } from "ttunlov:encoding/data-url";
 * import { decode } from "ttunlov:encoding/data-url";
 *
 * const parsed: DecodedDataURL = decode("data:text/plain;base64,aGVsbG8=");
 * ```
 */
export interface DecodedDataURL {
  /** Decoded raw payload bytes. */
  readonly bytes: Uint8Array;
  /** Whether the `data:` URL carried the `;base64` indicator. */
  readonly isBase64: boolean;
  /** Resolved media type (defaults to `"text/plain;charset=US-ASCII"` when omitted). */
  readonly mediaType: string;
}

function hasDataURLScheme(input: string): boolean {
  return input.slice(0, DATA_URL_SCHEME.length).toLowerCase() === DATA_URL_SCHEME;
}

function resolveMediaType(mediaType: string | undefined, fallback: string): string {
  return mediaType !== undefined && mediaType.length > 0 ? mediaType : fallback;
}

function buildDataURLHeader(mediaType: string, isBase64: boolean): string {
  return isBase64
    ? `${DATA_URL_SCHEME}${mediaType}${BASE64_PARAMETER_SUFFIX},`
    : `${DATA_URL_SCHEME}${mediaType},`;
}

function parseDataURLHeader(header: string): {
  readonly isBase64: boolean;
  readonly mediaType: string;
} {
  let metadata = header;
  let isBase64 = false;
  if (metadata.toLowerCase().endsWith(BASE64_PARAMETER_SUFFIX)) {
    isBase64 = true;
    metadata = metadata.slice(0, -BASE64_PARAMETER_SUFFIX.length);
  }
  const mediaType =
    metadata.length === 0
      ? DEFAULT_MEDIA_TYPE
      : metadata.startsWith(";")
        ? `text/plain${metadata}`
        : metadata;
  return { isBase64, mediaType };
}

/**
 * Encodes raw bytes as a `data:` URL string.
 *
 * Defaults to `mediaType: "application/octet-stream"` and `base64: true`.
 *
 * @param bytes Binary payload to encode.
 * @param options Optional media type and Base64 toggle.
 * @returns Formatted `data:` URL string.
 *
 * @example
 * ```ts
 * import { encodeBytes } from "ttunlov:encoding/data-url";
 *
 * const url = encodeBytes(new Uint8Array([0x68, 0x69]), { mediaType: "text/plain" });
 * // "data:text/plain;base64,aGk="
 * ```
 */
export function encodeBytes(bytes: Readonly<Uint8Array>, options?: DataURLEncodeOptions): string {
  const mediaType = resolveMediaType(options?.mediaType, DEFAULT_BINARY_MEDIA_TYPE);
  const isBase64 = options?.base64 ?? true;
  const payload = isBase64 ? encodeBase64Bytes(bytes) : encodePercentBytes(bytes);
  return buildDataURLHeader(mediaType, isBase64) + payload;
}

/**
 * Encodes a UTF-8 string as a `data:` URL string.
 *
 * Defaults to `mediaType: "text/plain;charset=utf-8"` and `base64: false`
 * (percent-encoded).
 *
 * @param text UTF-8 string to encode.
 * @param options Optional media type and Base64 toggle.
 * @returns Formatted `data:` URL string.
 *
 * @example
 * ```ts
 * import { encodeText } from "ttunlov:encoding/data-url";
 *
 * const url = encodeText("hello world");
 * // "data:text/plain;charset=utf-8,hello%20world"
 * ```
 */
export function encodeText(text: string, options?: DataURLEncodeOptions): string {
  const mediaType = resolveMediaType(options?.mediaType, DEFAULT_TEXT_MEDIA_TYPE);
  const isBase64 = options?.base64 ?? false;
  return encodeBytes(encodeUTF8Text(text), { base64: isBase64, mediaType });
}

/**
 * Parses a `data:` URL into its media type, encoding flag, and
 * decoded payload bytes.
 *
 * @param encoded `data:` URL string to parse.
 * @returns Decoded `data:` URL metadata and bytes.
 * @throws `SyntaxError` When `encoded` does not start with `"data:"` or lacks a comma separator.
 *
 * @example
 * ```ts
 * import { decode } from "ttunlov:encoding/data-url";
 *
 * const parsed = decode("data:text/plain;base64,aGVsbG8=");
 * ```
 */
export function decode(encoded: string): DecodedDataURL {
  if (!hasDataURLScheme(encoded)) {
    throw new SyntaxError('Data URL must start with "data:"');
  }
  const commaIndex = encoded.indexOf(",", DATA_URL_SCHEME.length);
  if (commaIndex === -1) {
    throw new SyntaxError('Data URL is missing a "," payload separator');
  }
  const header = encoded.slice(DATA_URL_SCHEME.length, commaIndex);
  const rawPayload = encoded.slice(commaIndex + 1);
  const { isBase64, mediaType } = parseDataURLHeader(header);
  const bytes = isBase64 ? decodeBase64Bytes(rawPayload) : decodePercentBytes(rawPayload);
  return { bytes, isBase64, mediaType };
}

/**
 * Decodes a `data:` URL directly into its raw payload bytes.
 *
 * @param encoded `data:` URL string to decode.
 * @returns Decoded payload byte buffer.
 *
 * @example
 * ```ts
 * import { decodeBytes } from "ttunlov:encoding/data-url";
 *
 * const bytes = decodeBytes("data:application/octet-stream;base64,aGk=");
 * ```
 */
export function decodeBytes(encoded: string): Uint8Array {
  return decode(encoded).bytes;
}

/**
 * Decodes a `data:` URL into a UTF-8 string.
 *
 * @param encoded `data:` URL string to decode.
 * @returns Decoded UTF-8 payload string.
 *
 * @example
 * ```ts
 * import { decodeText } from "ttunlov:encoding/data-url";
 *
 * const text = decodeText("data:text/plain;base64,aGVsbG8="); // "hello"
 * ```
 */
export function decodeText(encoded: string): string {
  return decodeUTF8Bytes(decodeBytes(encoded), { fatal: false });
}

/**
 * Creates a `TransformStream` that incrementally encodes `Uint8Array` or UTF-8
 * `string` chunks into a `data:` URL string.
 *
 * @param options Optional media type and Base64 toggle (defaults to `mediaType: "application/octet-stream"`, `base64: true`).
 * @returns `TransformStream` converting binary or text chunks into `data:` URL string chunks.
 *
 * @example
 * ```ts
 * import { createEncodeStream } from "ttunlov:encoding/data-url";
 *
 * const stream = createEncodeStream({ mediaType: "text/plain" });
 * ```
 */
export function createEncodeStream(
  options?: DataURLEncodeOptions,
): TransformStream<Readonly<Uint8Array> | string, string> {
  const mediaType = resolveMediaType(options?.mediaType, DEFAULT_BINARY_MEDIA_TYPE);
  const isBase64 = options?.base64 ?? true;
  const header = buildDataURLHeader(mediaType, isBase64);
  return createBlockEncodeStream(
    isBase64 ? BASE64_ENCODE_BLOCK_BYTES : 1,
    isBase64 ? encodeBase64Bytes : encodePercentBytes,
    { header },
  );
}

/**
 * Creates a `TransformStream` that incrementally decodes a `data:`
 * URL string stream into payload `Uint8Array` buffers.
 *
 * @returns `TransformStream` converting `data:` URL text chunks into payload byte buffers.
 *
 * @example
 * ```ts
 * import { createDecodeStream } from "ttunlov:encoding/data-url";
 *
 * const stream = createDecodeStream();
 * ```
 */
export function createDecodeStream(): TransformStream<string, Uint8Array> {
  let payloadDecoder: Transformer<string, Uint8Array> | null = null;
  let pendingHeader = "";

  return new TransformStream<string, Uint8Array>({
    transform(chunk, controller: TransformStreamDefaultController<Uint8Array>) {
      if (chunk.length === 0) {
        return;
      }
      if (payloadDecoder !== null) {
        payloadDecoder.transform?.(chunk, controller);
        return;
      }
      pendingHeader += chunk;
      const commaIndex = pendingHeader.indexOf(",");
      if (commaIndex === -1) {
        if (pendingHeader.length >= DATA_URL_SCHEME.length && !hasDataURLScheme(pendingHeader)) {
          throw new SyntaxError('Data URL must start with "data:"');
        }
        return;
      }
      if (!hasDataURLScheme(pendingHeader)) {
        throw new SyntaxError('Data URL must start with "data:"');
      }
      const header = pendingHeader.slice(DATA_URL_SCHEME.length, commaIndex);
      const remainder = pendingHeader.slice(commaIndex + 1);
      pendingHeader = "";
      const { isBase64 } = parseDataURLHeader(header);
      payloadDecoder = isBase64
        ? createBlockDecoder(BASE64_DECODE_BLOCK_CHARS, decodeBase64Bytes, ASCII_WHITESPACE_PATTERN)
        : createPercentDecoder(decodePercentBytes, true);
      if (remainder.length > 0) {
        payloadDecoder.transform?.(remainder, controller);
      }
    },
    flush(controller: TransformStreamDefaultController<Uint8Array>) {
      if (payloadDecoder === null) {
        controller.error(new SyntaxError('Data URL is missing a "," payload separator'));
        return;
      }
      payloadDecoder.flush?.(controller);
    },
  });
}
