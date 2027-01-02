/* oxlint-disable unicorn/prefer-code-point -- hot ASCII-only byte/delimiter scanner uses charCodeAt */
/**
 * Crockford Base32 ("Base32 for Humans")
 * encoding and decoding for `Uint8Array`, UTF-8 `string`, and
 * `TransformStream` pipelines, including optional modulo-37 check symbols.
 *
 * @module ttunlov:encoding/crockford32
 */

import { createAsciiDecodeTable } from "ttunlov:encoding/_internal/alphabets";
import { decodeBase32Bytes, encodeBase32Bytes } from "ttunlov:encoding/_internal/base32";
import {
  createBlockDecodeStream,
  createBlockEncodeStream,
} from "ttunlov:encoding/_internal/block-streams";
import {
  decodeBytes as decodeUTF8Bytes,
  encodeText as encodeUTF8Text,
} from "ttunlov:encoding/utf8";

const CROCKFORD32_ALPHABET = "0123456789ABCDEFGHJKMNPQRSTVWXYZ";
const CROCKFORD32_CHECKSUM_ALPHABET = "0123456789ABCDEFGHJKMNPQRSTVWXYZ*~$=U";
const CHECKSUM_MODULUS = 37;
const ENCODE_BLOCK_BYTES = 5;
const DECODE_BLOCK_CHARS = 8;
const HYPHEN_PATTERN = /-/gu;
// Ambiguous symbol aliases per Base32 for Humans Section 4: O/o -> 0, I/i/L/l -> 1.
const CROCKFORD32_ALIASES: Readonly<Record<string, number>> = { O: 0, I: 1, L: 1 };

const CROCKFORD32_DECODE_TABLE: Readonly<Int8Array> = /* #__PURE__ */ createAsciiDecodeTable(
  CROCKFORD32_ALPHABET,
  true,
  CROCKFORD32_ALIASES,
);

const CROCKFORD32_CHECKSUM_TABLE: Readonly<Int8Array> = /* #__PURE__ */ createAsciiDecodeTable(
  CROCKFORD32_CHECKSUM_ALPHABET,
  true,
  CROCKFORD32_ALIASES,
);

/**
 * Options controlling Crockford Base32 encoding and decoding.
 *
 * @example
 * ```ts
 * import type { Crockford32Options } from "ttunlov:encoding/crockford32";
 *
 * const options: Crockford32Options = { checksum: true };
 * ```
 */
export interface Crockford32Options {
  /**
   * Append (on encode) or validate and strip (on decode) a trailing modulo-37
   * check symbol (`0-9A-Z*~$=U`).
   *
   * @default `false`
   */
  readonly checksum?: boolean;
}

function updateChecksumRemainder(remainder: number, bytes: Readonly<Uint8Array>): number {
  let current = remainder;
  for (let index = 0; index < bytes.byteLength; index += 1) {
    current = ((current << 8) | (bytes[index] ?? 0)) % CHECKSUM_MODULUS;
  }
  return current;
}

function encodeRawBytes(bytes: Readonly<Uint8Array>): string {
  return encodeBase32Bytes(bytes, CROCKFORD32_ALPHABET, false);
}

function decodeDataSymbols(cleaned: string): Uint8Array {
  return decodeBase32Bytes(cleaned, cleaned.length, CROCKFORD32_DECODE_TABLE, "Crockford Base32");
}

function decodeWithChecksum(encoded: string, priorRemainder: number): Uint8Array {
  if (encoded.length === 0) {
    throw new SyntaxError("Crockford Base32 string is missing a check symbol");
  }
  const expectedChecksum = parseChecksumSymbol(encoded.charCodeAt(encoded.length - 1));
  const decoded = decodeDataSymbols(encoded.slice(0, -1));
  const actualChecksum = updateChecksumRemainder(priorRemainder, decoded);
  if (actualChecksum !== expectedChecksum) {
    throw new SyntaxError("Crockford Base32 check symbol mismatch");
  }
  return decoded;
}

function parseChecksumSymbol(codeUnit: number): number {
  const checksumValue = codeUnit < 128 ? (CROCKFORD32_CHECKSUM_TABLE[codeUnit] ?? -1) : -1;
  if (checksumValue < 0) {
    throw new SyntaxError("Crockford Base32 string has an invalid check symbol");
  }
  return checksumValue;
}

/**
 * Encodes raw bytes as an uppercase, unpadded Crockford Base32 string.
 *
 * @param bytes Binary payload to encode.
 * @param options Optional encoding controls (such as `checksum`).
 * @returns Uppercase Crockford Base32 string.
 *
 * @example
 * ```ts
 * import { encodeBytes } from "ttunlov:encoding/crockford32";
 *
 * const encoded = encodeBytes(new Uint8Array([0x66, 0x6f, 0x6f])); // "CSQPY"
 * ```
 */
export function encodeBytes(bytes: Readonly<Uint8Array>, options?: Crockford32Options): string {
  const encoded = encodeRawBytes(bytes);
  if (options?.checksum === true) {
    const checksumIndex = updateChecksumRemainder(0, bytes);
    return encoded + CROCKFORD32_CHECKSUM_ALPHABET.charAt(checksumIndex);
  }
  return encoded;
}

/**
 * Decodes a Crockford Base32 string into raw bytes.
 *
 * Decoding is case-insensitive, treats `I`/`i`/`L`/`l` as `1` and `O`/`o` as `0`,
 * and ignores hyphens (`-`).
 *
 * @param encoded Crockford Base32 string to decode.
 * @param options Optional decoding controls (such as `checksum`).
 * @returns Decoded byte buffer.
 * @throws `SyntaxError` When `encoded` contains invalid characters, impossible length, non-zero trailing pad bits, or a mismatched check symbol.
 *
 * @example
 * ```ts
 * import { decodeBytes } from "ttunlov:encoding/crockford32";
 *
 * const bytes = decodeBytes("CSQPY-RK1E8");
 * ```
 */
export function decodeBytes(encoded: string, options?: Crockford32Options): Uint8Array {
  const cleaned = encoded.includes("-") ? encoded.replaceAll("-", "") : encoded;
  return options?.checksum === true ? decodeWithChecksum(cleaned, 0) : decodeDataSymbols(cleaned);
}

/**
 * Encodes a UTF-8 string as an uppercase Crockford Base32 string.
 *
 * @param text UTF-8 string to encode.
 * @param options Optional encoding controls (such as `checksum`).
 * @returns Uppercase Crockford Base32 string.
 *
 * @example
 * ```ts
 * import { encodeText } from "ttunlov:encoding/crockford32";
 *
 * const encoded = encodeText("foobar", { checksum: true }); // "CSQPYRK1E86"
 * ```
 */
export function encodeText(text: string, options?: Crockford32Options): string {
  return encodeBytes(encodeUTF8Text(text), options);
}

/**
 * Decodes a Crockford Base32 string into a UTF-8 string.
 *
 * @param encoded Crockford Base32 string to decode.
 * @param options Optional decoding controls (such as `checksum`).
 * @returns Decoded UTF-8 string.
 *
 * @example
 * ```ts
 * import { decodeText } from "ttunlov:encoding/crockford32";
 *
 * const text = decodeText("CSQPY-RK1E8"); // "foobar"
 * ```
 */
export function decodeText(encoded: string, options?: Crockford32Options): string {
  return decodeUTF8Bytes(decodeBytes(encoded, options), { fatal: false });
}

/**
 * Creates a `TransformStream` that incrementally encodes `Uint8Array` or UTF-8
 * `string` chunks into Crockford Base32 text, buffering partial 5-byte blocks
 * across chunk boundaries and optionally emitting a trailing modulo-37 check
 * symbol on flush.
 *
 * @param options Optional encoding controls (such as `checksum`).
 * @returns `TransformStream` converting binary or text chunks into Crockford Base32 strings.
 *
 * @example
 * ```ts
 * import { createEncodeStream } from "ttunlov:encoding/crockford32";
 *
 * const stream = createEncodeStream({ checksum: true });
 * ```
 */
export function createEncodeStream(
  options?: Crockford32Options,
): TransformStream<Readonly<Uint8Array> | string, string> {
  const hasChecksum = options?.checksum === true;
  let checksumRemainder = 0;

  return createBlockEncodeStream(
    ENCODE_BLOCK_BYTES,
    (bytes: Readonly<Uint8Array>) => {
      if (hasChecksum) {
        checksumRemainder = updateChecksumRemainder(checksumRemainder, bytes);
      }
      return encodeRawBytes(bytes);
    },
    hasChecksum
      ? {
          flushSuffix() {
            return CROCKFORD32_CHECKSUM_ALPHABET.charAt(checksumRemainder);
          },
        }
      : undefined,
  );
}

/**
 * Creates a `TransformStream` that incrementally decodes Crockford Base32 text
 * chunks into `Uint8Array` buffers, ignoring hyphens across chunk boundaries
 * and optionally verifying the trailing modulo-37 check symbol on flush.
 *
 * @param options Optional decoding controls (such as `checksum`).
 * @returns `TransformStream` converting Crockford Base32 text chunks into byte buffers.
 *
 * @example
 * ```ts
 * import { createDecodeStream } from "ttunlov:encoding/crockford32";
 *
 * const stream = createDecodeStream({ checksum: true });
 * ```
 */
export function createDecodeStream(
  options?: Crockford32Options,
): TransformStream<string, Uint8Array> {
  const hasChecksum = options?.checksum === true;
  let checksumRemainder = 0;

  return createBlockDecodeStream(
    DECODE_BLOCK_CHARS,
    (block) => {
      const decodedBlock = decodeDataSymbols(block);
      if (hasChecksum) {
        checksumRemainder = updateChecksumRemainder(checksumRemainder, decodedBlock);
      }
      return decodedBlock;
    },
    HYPHEN_PATTERN,
    // Retain one trailing character until flush so a check symbol is never decoded as payload data.
    hasChecksum
      ? {
          retainedTrailingCharacters: 1,
          decodeFlush(trailing) {
            return decodeWithChecksum(trailing, checksumRemainder);
          },
        }
      : undefined,
  );
}
