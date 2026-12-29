/* oxlint-disable unicorn/prefer-code-point -- hot ASCII-only byte/delimiter scanner uses charCodeAt */
/**
 * `ttunlov:encoding/_internal`: Shared block-streaming and percent-encoding
 * helpers for `ttunlov:encoding/*` modules. Not part of the public API surface.
 *
 * @module
 * @internal
 */

import { concatBytes } from "ttunlov:bytes/buffer";
import { bytesFromSource } from "ttunlov:bytes/codec";

let cachedTextEncoder: TextEncoder | null = null;
function getTextEncoder(): TextEncoder {
  if (cachedTextEncoder === null) {
    cachedTextEncoder = new TextEncoder();
  }
  return cachedTextEncoder;
}
const HEX_PAIR_PATTERN = /^[0-9a-fA-F]{2}$/u;

/**
 * Creates a `TransformStream` that buffers incoming `Uint8Array` or UTF-8
 * `string` chunks into complete `blockBytes`-sized chunks before invoking
 * `encodeBlock`, flushing any trailing remainder when the stream closes.
 *
 * @param blockBytes Fixed byte block size required per encoded output unit.
 * @param encodeBlock Encoder function for a complete or trailing byte block.
 * @returns `TransformStream` emitting encoded string chunks.
 */
export function createBlockEncodeStream(
  blockBytes: number,
  encodeBlock: (bytes: Uint8Array) => string,
): TransformStream<Uint8Array | string, string> {
  let pendingBytes: Uint8Array = new Uint8Array(0);

  return new TransformStream<Uint8Array | string, string>({
    transform(chunk, controller) {
      const chunkBytes = bytesFromSource(chunk);
      if (chunkBytes.byteLength === 0) {
        return;
      }
      const combined =
        pendingBytes.byteLength > 0 ? concatBytes([pendingBytes, chunkBytes]) : chunkBytes;
      const remainder = combined.byteLength % blockBytes;
      const completeLength = combined.byteLength - remainder;

      if (completeLength > 0) {
        controller.enqueue(encodeBlock(combined.subarray(0, completeLength)));
      }
      pendingBytes = remainder > 0 ? combined.slice(completeLength) : new Uint8Array(0);
    },
    flush(controller) {
      if (pendingBytes.byteLength > 0) {
        const trailingBytes = pendingBytes;
        pendingBytes = new Uint8Array(0);
        controller.enqueue(encodeBlock(trailingBytes));
      }
    },
  });
}

/**
 * Creates a `TransformStream` that optionally strips characters matching
 * `stripPattern`, buffers incoming text into complete `blockCharacters`-sized
 * chunks, and decodes any trailing remainder on flush (forwarding decode errors
 * to `controller.error`).
 *
 * @param blockCharacters Fixed character group size per decoded block.
 * @param decodeBlock Decoder function for a complete or trailing character block.
 * @param stripPattern Optional regular expression for characters ignored during decoding.
 * @returns `TransformStream` emitting decoded byte buffers.
 */
export function createBlockDecodeStream(
  blockCharacters: number,
  decodeBlock: (encoded: string) => Uint8Array<ArrayBuffer>,
  stripPattern?: RegExp,
): TransformStream<string, Uint8Array<ArrayBuffer>> {
  let pendingCharacters = "";

  return new TransformStream<string, Uint8Array<ArrayBuffer>>({
    transform(chunk, controller) {
      const cleaned = stripPattern === undefined ? chunk : chunk.replace(stripPattern, "");
      if (cleaned.length === 0) {
        return;
      }
      const combined = pendingCharacters + cleaned;
      const remainder = combined.length % blockCharacters;
      const completeLength = combined.length - remainder;

      if (completeLength > 0) {
        controller.enqueue(decodeBlock(combined.slice(0, completeLength)));
      }
      pendingCharacters = combined.slice(completeLength);
    },
    flush(controller) {
      if (pendingCharacters.length > 0) {
        const trailingCharacters = pendingCharacters;
        pendingCharacters = "";
        try {
          controller.enqueue(decodeBlock(trailingCharacters));
        } catch (error) {
          controller.error(error);
        }
      }
    },
  });
}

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
  bytes: Uint8Array,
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
): Uint8Array<ArrayBuffer> {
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
      const utf8Bytes = getTextEncoder().encode(character);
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
 * Creates a `TransformStream` that incrementally decodes percent-encoded text
 * chunks into `Uint8Array` buffers, buffering incomplete trailing `%` or `%X`
 * escape sequences across chunk boundaries.
 *
 * @param decodeChunk Function decoding a chunk without split trailing escapes.
 * @param isStrict When `true`, errors the stream with `URIError` if a trailing escape
 *   remains on flush. When `false`, decodes the trailing bytes leniently.
 * @returns `TransformStream` converting encoded text chunks into byte buffers.
 */
export function createPercentDecodeStream(
  decodeChunk: (encoded: string) => Uint8Array<ArrayBuffer>,
  isStrict: boolean,
): TransformStream<string, Uint8Array<ArrayBuffer>> {
  let pendingEscape = "";

  return new TransformStream<string, Uint8Array<ArrayBuffer>>({
    transform(chunk, controller) {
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
    flush(controller) {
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
  });
}
