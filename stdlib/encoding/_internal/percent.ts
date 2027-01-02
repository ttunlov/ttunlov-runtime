/* oxlint-disable unicorn/prefer-code-point -- hot ASCII-only byte/delimiter scanner uses charCodeAt */
/**
 * `ttunlov:encoding/_internal/percent`: Shared percent-encoding byte and stream
 * helpers for `ttunlov:encoding/*` modules. Not part of the public API surface.
 *
 * @module
 * @internal
 */

import { encodeText as encodeUTF8Text } from "ttunlov:encoding/utf8";

const HEX_PAIR_PATTERN = /^[0-9a-fA-F]{2}$/u;

/**
 * Percent-encodes raw bytes using the caller-supplied unencoded-byte predicate
 * and optional `+` encoding for ASCII space (`0x20`).
 *
 * @param bytes Binary payload to encode.
 * @param isUnencodedByte Predicate returning `true` for ASCII bytes emitted verbatim.
 * @param encodeSpaceAsPlus When `true`, encodes `0x20` as `"+"` instead of `"%20"`.
 * @returns Percent-encoded string.
 */
export function encodePercentBytes(
  bytes: Readonly<Uint8Array>,
  isUnencodedByte: (byte: number) => boolean,
  encodeSpaceAsPlus: boolean,
): string {
  let output = "";
  for (let index = 0; index < bytes.byteLength; index += 1) {
    const byte = bytes[index] ?? 0;
    if (encodeSpaceAsPlus && byte === 0x20) {
      output += "+";
    } else if (isUnencodedByte(byte)) {
      output += String.fromCharCode(byte);
    } else {
      output += `%${byte.toString(16).toUpperCase().padStart(2, "0")}`;
    }
  }
  return output;
}

/**
 * Decodes a percent-encoded (or `application/x-www-form-urlencoded`) string
 * into raw UTF-8 bytes.
 *
 * @param encoded Encoded string to decode.
 * @param decodePlusAsSpace When `true`, decodes `"+"` (`0x2B`) as ASCII space (`0x20`).
 * @param isStrict When `true`, throws `URIError` on truncated or invalid `%XX` escapes.
 *   When `false`, passes invalid `%` sequences through literally.
 * @returns Decoded byte buffer.
 */
export function decodePercentBytes(
  encoded: string,
  decodePlusAsSpace: boolean,
  isStrict: boolean,
): Uint8Array {
  const bytes: number[] = [];
  for (let index = 0; index < encoded.length; index += 1) {
    const codeUnit = encoded.charCodeAt(index);
    if (decodePlusAsSpace && codeUnit === 0x2b) {
      bytes.push(0x20);
      continue;
    }
    if (codeUnit === 0x25) {
      if (index + 2 >= encoded.length) {
        if (isStrict) {
          throw new URIError("Percent-encoded string contains a truncated escape sequence");
        }
      } else {
        const hexPair = encoded.slice(index + 1, index + 3);
        if (HEX_PAIR_PATTERN.test(hexPair)) {
          bytes.push(Number.parseInt(hexPair, 16));
          index += 2;
          continue;
        }
        if (isStrict) {
          throw new URIError(`Invalid percent-encoding escape sequence: "%${hexPair}"`);
        }
      }
    }

    if (codeUnit < 0x80) {
      bytes.push(codeUnit);
    } else {
      const codePoint = encoded.codePointAt(index) ?? 0;
      const character = String.fromCodePoint(codePoint);
      const utf8Bytes = encodeUTF8Text(character);
      for (let byteIndex = 0; byteIndex < utf8Bytes.byteLength; byteIndex += 1) {
        bytes.push(utf8Bytes[byteIndex] ?? 0);
      }
      if (codePoint > 0xffff) {
        index += 1;
      }
    }
  }
  return new Uint8Array(bytes);
}

/**
 * Creates a composable `Transformer` that incrementally decodes percent-encoded
 * text chunks into `Uint8Array` buffers, buffering incomplete trailing `%` or
 * `%X` escape sequences across chunk boundaries.
 *
 * @param decodeChunk Function decoding a chunk without split trailing escapes.
 * @param isStrict When `true`, errors the stream with `URIError` if a trailing escape
 *   remains on flush. When `false`, decodes the trailing bytes leniently.
 * @returns Composable `Transformer` converting encoded text chunks into byte buffers.
 */
export function createPercentDecoder(
  decodeChunk: (encoded: string) => Uint8Array,
  isStrict: boolean,
): Transformer<string, Uint8Array> {
  let pendingEscape = "";

  return {
    transform(chunk, controller: TransformStreamDefaultController<Uint8Array>) {
      if (chunk.length === 0) {
        return;
      }
      const combined = pendingEscape + chunk;
      let splitIndex = combined.length;
      if (combined.endsWith("%")) {
        splitIndex = combined.length - 1;
      } else if (combined.length >= 2 && combined.charCodeAt(combined.length - 2) === 0x25) {
        splitIndex = combined.length - 2;
      }

      if (splitIndex > 0) {
        controller.enqueue(decodeChunk(combined.slice(0, splitIndex)));
      }
      pendingEscape = combined.slice(splitIndex);
    },
    flush(controller: TransformStreamDefaultController<Uint8Array>) {
      if (pendingEscape.length > 0) {
        const trailingEscape = pendingEscape;
        pendingEscape = "";
        if (isStrict) {
          controller.error(
            new URIError("Percent-encoded stream ended with a truncated escape sequence"),
          );
          return;
        }
        controller.enqueue(decodeChunk(trailingEscape));
      }
    },
  };
}

/**
 * Creates a `TransformStream` wrapping `createPercentDecoder()`.
 *
 * @param decodeChunk Function decoding a chunk without split trailing escapes.
 * @param isStrict When `true`, errors the stream with `URIError` if a trailing escape
 *   remains on flush. When `false`, decodes the trailing bytes leniently.
 * @returns `TransformStream` converting encoded text chunks into byte buffers.
 */
export function createPercentDecodeStream(
  decodeChunk: (encoded: string) => Uint8Array,
  isStrict: boolean,
): TransformStream<string, Uint8Array> {
  return new TransformStream<string, Uint8Array>(createPercentDecoder(decodeChunk, isStrict));
}
