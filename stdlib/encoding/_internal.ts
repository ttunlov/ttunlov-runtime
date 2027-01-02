/* oxlint-disable unicorn/prefer-code-point -- hot ASCII-only byte/delimiter scanner uses charCodeAt */
/**
 * `ttunlov:encoding/_internal`: Shared block-streaming and percent-encoding
 * helpers for `ttunlov:encoding/*` modules. Not part of the public API surface.
 *
 * @module
 * @internal
 */

import { concatBytes } from "ttunlov:bytes/buffer";
import { encodeText as encodeUTF8Text } from "ttunlov:encoding/utf8";

const HEX_PAIR_PATTERN = /^[0-9a-fA-F]{2}$/u;

/**
 * Standard Base64 alphabet shared across Base64 and VLQ codecs.
 */
export const BASE64_ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";

/**
 * Regular expression matching ASCII whitespace stripped during Base64 decoding.
 */
export const ASCII_WHITESPACE_PATTERN: RegExp = /[\t\n\f\r ]+/gu;

/**
 * Builds a 128-entry ASCII lookup table mapping alphabet characters to their
 * numeric index, defaulting unmapped bytes to `-1`.
 *
 * @param alphabet Ordered encoding alphabet containing ASCII characters.
 * @param isCaseInsensitive When `true`, maps lowercase equivalents of uppercase ASCII letters.
 * @param aliases Optional extra ASCII characters mapped to numeric indices.
 * @returns Fixed 128-entry `Int8Array` decode table.
 */
export function createAsciiDecodeTable(
  alphabet: string,
  isCaseInsensitive = false,
  aliases?: Readonly<Record<string, number>>,
): Int8Array {
  const table = new Int8Array(128);
  table.fill(-1);
  for (let index = 0; index < alphabet.length; index += 1) {
    const characterCode = alphabet.charCodeAt(index);
    table[characterCode] = index;
    if (isCaseInsensitive && characterCode >= 0x41 && characterCode <= 0x5a) {
      table[characterCode + 32] = index;
    }
  }
  if (aliases !== undefined) {
    for (const [aliasCharacter, aliasValue] of Object.entries(aliases)) {
      const characterCode = aliasCharacter.charCodeAt(0);
      table[characterCode] = aliasValue;
      if (isCaseInsensitive && characterCode >= 0x41 && characterCode <= 0x5a) {
        table[characterCode + 32] = aliasValue;
      }
    }
  }
  return table;
}

/**
 * Shared 128-entry ASCII decode table for `BASE64_ALPHABET`.
 */
export const BASE64_DECODE_TABLE: Readonly<Int8Array> =
  /* #__PURE__ */ createAsciiDecodeTable(BASE64_ALPHABET);

/**
 * Encodes raw bytes using a 5-bit Base32 alphabet, optionally padding output
 * with `=` to a multiple of 8 characters.
 *
 * @param bytes Binary payload to encode.
 * @param alphabet 32-character encoding alphabet.
 * @param isPadded When `true`, pads output with `=` to an 8-character boundary.
 * @returns Encoded Base32 string.
 */
export function encodeBase32Bytes(
  bytes: Readonly<Uint8Array>,
  alphabet: string,
  isPadded: boolean,
): string {
  if (bytes.byteLength === 0) {
    return "";
  }
  let output = "";
  let bitBuffer = 0;
  let bufferedBits = 0;

  for (let index = 0; index < bytes.byteLength; index += 1) {
    bitBuffer = (bitBuffer << 8) | (bytes[index] ?? 0);
    bufferedBits += 8;
    while (bufferedBits >= 5) {
      bufferedBits -= 5;
      output += alphabet.charAt((bitBuffer >>> bufferedBits) & 0x1f);
    }
  }
  if (bufferedBits > 0) {
    output += alphabet.charAt((bitBuffer << (5 - bufferedBits)) & 0x1f);
  }
  if (isPadded) {
    const remainder = output.length % 8;
    if (remainder !== 0) {
      output += "=".repeat(8 - remainder);
    }
  }
  return output;
}

/**
 * Decodes the leading `dataLength` characters of a 5-bit Base32 string,
 * rejecting impossible lengths, invalid symbols, and non-zero trailing pad bits.
 *
 * @param encoded Input Base32 string (already stripped of any optional padding).
 * @param dataLength Number of payload characters to decode from the start of `encoded`.
 * @param decodeTable 128-entry ASCII lookup table built via `createAsciiDecodeTable()`.
 * @param label Human-readable codec label used in `SyntaxError` messages.
 * @returns Decoded byte buffer.
 */
export function decodeBase32Bytes(
  encoded: string,
  dataLength: number,
  decodeTable: Readonly<Int8Array>,
  label: string,
): Uint8Array<ArrayBuffer> {
  if (dataLength === 0) {
    return new Uint8Array(0);
  }
  const remainderCharacters = dataLength % 8;
  if (remainderCharacters === 1 || remainderCharacters === 3 || remainderCharacters === 6) {
    throw new SyntaxError(`${label} string has an invalid length`);
  }

  const outputLength = Math.floor((dataLength * 5) / 8);
  const output = new Uint8Array(outputLength);
  let bitBuffer = 0;
  let bufferedBits = 0;
  let outputOffset = 0;

  for (let index = 0; index < dataLength; index += 1) {
    const codeUnit = encoded.charCodeAt(index);
    const quintet = codeUnit < 128 ? (decodeTable[codeUnit] ?? -1) : -1;
    if (quintet < 0) {
      throw new SyntaxError(`${label} string contains invalid characters`);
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
    throw new SyntaxError(`${label} string has non-zero trailing pad bits`);
  }

  return output;
}

/**
 * Optional framing hooks for `createBlockEncodeStream()`.
 */
export interface BlockEncodeStreamOptions {
  /** String emitted once before the first encoded output chunk (or on flush for empty input). */
  readonly header?: string;
  /** Produces an optional suffix appended during stream flush (such as a checksum symbol). */
  readonly flushSuffix?: () => string;
}

/**
 * Optional framing hooks for `createBlockDecoder()` and `createBlockDecodeStream()`.
 */
export interface BlockDecodeOptions {
  /** Minimum number of trailing characters held back until flush. */
  readonly retainedTrailingCharacters?: number;
  /** Custom decoder invoked during flush for retained trailing characters. */
  readonly decodeFlush?: (trailing: string) => Uint8Array<ArrayBuffer>;
}

/**
 * Creates a stateless `TransformStream` that encodes each non-empty
 * `Uint8Array` or UTF-8 `string` chunk with `encodeBytes`.
 *
 * @param encodeBytes Encoder function invoked for each non-empty byte chunk.
 * @returns `TransformStream` emitting encoded string chunks.
 */
export function createByteEncodeStream(
  encodeBytes: (bytes: Readonly<Uint8Array>) => string,
): TransformStream<Readonly<Uint8Array> | string, string> {
  return new TransformStream<Readonly<Uint8Array> | string, string>({
    transform(chunk, controller: TransformStreamDefaultController<string>) {
      const chunkBytes = typeof chunk === "string" ? encodeUTF8Text(chunk) : chunk;
      if (chunkBytes.byteLength > 0) {
        controller.enqueue(encodeBytes(chunkBytes));
      }
    },
  });
}

/**
 * Creates a `TransformStream` that buffers incoming `Uint8Array` or UTF-8
 * `string` chunks into complete `blockBytes`-sized chunks before invoking
 * `encodeBlock`, flushing any trailing remainder when the stream closes.
 *
 * @param blockBytes Fixed byte block size required per encoded output unit.
 * @param encodeBlock Encoder function for a complete or trailing byte block.
 * @param options Optional header prefix and flush suffix hooks.
 * @returns `TransformStream` emitting encoded string chunks.
 */
export function createBlockEncodeStream(
  blockBytes: number,
  encodeBlock: (bytes: Readonly<Uint8Array>) => string,
  options?: BlockEncodeStreamOptions,
): TransformStream<Readonly<Uint8Array> | string, string> {
  let pendingBytes: Readonly<Uint8Array> = new Uint8Array(0);
  let hasEmittedHeader = options?.header === undefined;

  function emitHeaderIfPending(controller: TransformStreamDefaultController<string>): void {
    if (!hasEmittedHeader && options?.header !== undefined) {
      hasEmittedHeader = true;
      controller.enqueue(options.header);
    }
  }

  return new TransformStream<Readonly<Uint8Array> | string, string>({
    transform(chunk, controller: TransformStreamDefaultController<string>) {
      const chunkBytes = typeof chunk === "string" ? encodeUTF8Text(chunk) : chunk;
      if (chunkBytes.byteLength === 0) {
        return;
      }
      emitHeaderIfPending(controller);
      const combined =
        pendingBytes.byteLength > 0 ? concatBytes([pendingBytes, chunkBytes]) : chunkBytes;
      const remainder = combined.byteLength % blockBytes;
      const completeLength = combined.byteLength - remainder;

      if (completeLength > 0) {
        controller.enqueue(encodeBlock(combined.subarray(0, completeLength)));
      }
      pendingBytes = remainder > 0 ? combined.slice(completeLength) : new Uint8Array(0);
    },
    flush(controller: TransformStreamDefaultController<string>) {
      emitHeaderIfPending(controller);
      let trailingOutput = "";
      if (pendingBytes.byteLength > 0) {
        const trailingBytes = pendingBytes;
        pendingBytes = new Uint8Array(0);
        trailingOutput = encodeBlock(trailingBytes);
      }
      if (options?.flushSuffix !== undefined) {
        trailingOutput += options.flushSuffix();
      }
      if (trailingOutput.length > 0) {
        controller.enqueue(trailingOutput);
      }
    },
  });
}

/**
 * Creates a composable `Transformer` that optionally strips characters matching
 * `stripPattern`, buffers incoming text into complete `blockCharacters`-sized
 * chunks, and decodes any trailing remainder on flush (forwarding decode errors
 * to `controller.error`).
 *
 * @param blockCharacters Fixed character group size per decoded block.
 * @param decodeBlock Decoder function for a complete or trailing character block.
 * @param stripPattern Optional regular expression for characters ignored during decoding.
 * @param options Optional trailing retention and custom flush decoder hooks.
 * @returns Composable `Transformer` emitting decoded byte buffers.
 */
export function createBlockDecoder(
  blockCharacters: number,
  decodeBlock: (encoded: string) => Uint8Array<ArrayBuffer>,
  stripPattern?: Readonly<RegExp>,
  options?: BlockDecodeOptions,
): Transformer<string, Uint8Array<ArrayBuffer>> {
  let pendingCharacters = "";
  const retainedCount = options?.retainedTrailingCharacters ?? 0;

  return {
    transform(chunk, controller: TransformStreamDefaultController<Uint8Array<ArrayBuffer>>) {
      const cleaned = stripPattern === undefined ? chunk : chunk.replace(stripPattern, "");
      if (cleaned.length === 0) {
        return;
      }
      const combined = pendingCharacters + cleaned;
      const decodableLength =
        retainedCount > 0 ? Math.max(0, combined.length - retainedCount) : combined.length;
      const completeLength = decodableLength - (decodableLength % blockCharacters);

      if (completeLength > 0) {
        controller.enqueue(decodeBlock(combined.slice(0, completeLength)));
      }
      pendingCharacters = combined.slice(completeLength);
    },
    flush(controller: TransformStreamDefaultController<Uint8Array<ArrayBuffer>>) {
      const trailingCharacters = pendingCharacters;
      pendingCharacters = "";
      if (trailingCharacters.length === 0 && options?.decodeFlush === undefined) {
        return;
      }
      try {
        const decoded =
          options?.decodeFlush === undefined
            ? decodeBlock(trailingCharacters)
            : options.decodeFlush(trailingCharacters);
        if (decoded.byteLength > 0) {
          controller.enqueue(decoded);
        }
      } catch (error) {
        controller.error(error);
      }
    },
  };
}

/**
 * Creates a `TransformStream` wrapping `createBlockDecoder()`.
 *
 * @param blockCharacters Fixed character group size per decoded block.
 * @param decodeBlock Decoder function for a complete or trailing character block.
 * @param stripPattern Optional regular expression for characters ignored during decoding.
 * @param options Optional trailing retention and custom flush decoder hooks.
 * @returns `TransformStream` emitting decoded byte buffers.
 */
export function createBlockDecodeStream(
  blockCharacters: number,
  decodeBlock: (encoded: string) => Uint8Array<ArrayBuffer>,
  stripPattern?: Readonly<RegExp>,
  options?: BlockDecodeOptions,
): TransformStream<string, Uint8Array<ArrayBuffer>> {
  return new TransformStream<string, Uint8Array<ArrayBuffer>>(
    createBlockDecoder(blockCharacters, decodeBlock, stripPattern, options),
  );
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
  decodeChunk: (encoded: string) => Uint8Array<ArrayBuffer>,
  isStrict: boolean,
): Transformer<string, Uint8Array<ArrayBuffer>> {
  let pendingEscape = "";

  return {
    transform(chunk, controller: TransformStreamDefaultController<Uint8Array<ArrayBuffer>>) {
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
    flush(controller: TransformStreamDefaultController<Uint8Array<ArrayBuffer>>) {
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
  decodeChunk: (encoded: string) => Uint8Array<ArrayBuffer>,
  isStrict: boolean,
): TransformStream<string, Uint8Array<ArrayBuffer>> {
  return new TransformStream<string, Uint8Array<ArrayBuffer>>(
    createPercentDecoder(decodeChunk, isStrict),
  );
}
