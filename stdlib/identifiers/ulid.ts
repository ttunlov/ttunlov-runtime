/* oxlint-disable unicorn/prefer-code-point -- hot ASCII-only byte/delimiter scanner uses charCodeAt */
/**
 * Universally Unique Lexicographically Sortable
 * Identifiers (ULIDs) with branded `ULID` types, Crockford Base32 encoding,
 * same-millisecond 80-bit monotonicity, 128-bit overflow validation, and
 * lossless UUID binary interop.
 *
 * @module ttunlov:identifiers/ulid
 */

import type { UUID } from "ttunlov:identifiers/uuid";
import type { RandomEngine } from "ttunlov:random/types";
import {
  IDENTIFIER_BYTE_LENGTH,
  assertIdentifierByteLength,
  compareIdentifierBytes,
  isAllIdentifierBytes,
  readUint48BE,
  writeUint48BE,
} from "ttunlov:identifiers/_internal/bytes";
import { resolveTimestampMilliseconds } from "ttunlov:identifiers/_internal/timestamp";
import { formatUUID, parseUUID } from "ttunlov:identifiers/uuid";
import { DEFAULT_CSPRNG_ENGINE } from "ttunlov:random/_internal/defaults";

const CROCKFORD_BASE32_ALPHABET = "0123456789ABCDEFGHJKMNPQRSTVWXYZ";
const ULID_STRING_LENGTH = 26;
const ULID_RANDOM_BYTE_LENGTH = 10;
const ULID_RANDOM_BYTE_OFFSET = 6;
const MAX_FIRST_CHARACTER_VALUE = 7;

const CROCKFORD_DECODE_TABLE: Int8Array = /* #__PURE__ */ (() => {
  const table = new Int8Array(128);
  table.fill(-1);
  for (let index = 0; index < CROCKFORD_BASE32_ALPHABET.length; index += 1) {
    const upperCode = CROCKFORD_BASE32_ALPHABET.charCodeAt(index);
    table[upperCode] = index;
    if (upperCode >= 0x41 && upperCode <= 0x5a) {
      table[upperCode + 32] = index;
    }
  }
  return table;
})();

/**
 * Branded canonical 26-character uppercase Crockford Base32 ULID string.
 *
 * @example
 * ```ts
 * import type { ULID } from "ttunlov:identifiers/ulid";
 * import { ulid } from "ttunlov:identifiers/ulid";
 *
 * const id: ULID = ulid();
 * ```
 */
export type ULID = string & { readonly __brand: "ULID" };

/**
 * Minimum ULID (all 128 bits set to zero).
 *
 * @example
 * ```ts
 * import { NIL_ULID } from "ttunlov:identifiers/ulid";
 *
 * console.log(NIL_ULID); // "00000000000000000000000000"
 * ```
 */
export const NIL_ULID: ULID = "00000000000000000000000000" as ULID;

/**
 * Maximum valid 128-bit ULID (`2^48 - 1` ms timestamp, all 80 random bits set to one).
 *
 * @example
 * ```ts
 * import { MAX_ULID } from "ttunlov:identifiers/ulid";
 *
 * console.log(MAX_ULID); // "7ZZZZZZZZZZZZZZZZZZZZZZZZZ"
 * ```
 */
export const MAX_ULID: ULID = "7ZZZZZZZZZZZZZZZZZZZZZZZZZ" as ULID;

/**
 * Decoded metadata returned by {@link inspectULID}.
 *
 * @example
 * ```ts
 * import type { ULIDInfo } from "ttunlov:identifiers/ulid";
 * import { inspectULID, ulid } from "ttunlov:identifiers/ulid";
 *
 * const info: ULIDInfo = inspectULID(ulid());
 * console.log(info.timestampMilliseconds, info.isNil);
 * ```
 */
export interface ULIDInfo {
  /** `true` when all 128 bits are zero (`NIL_ULID`). */
  readonly isNil: boolean;
  /** `true` when all 128 bits are one (`MAX_ULID`). */
  readonly isMax: boolean;
  /** 48-bit Unix epoch milliseconds encoded in the leading 10 characters / 6 bytes. */
  readonly timestampMilliseconds: number;
}

/**
 * Configuration options for {@link createULIDGenerator}.
 *
 * @example
 * ```ts
 * import type { ULIDGeneratorOptions } from "ttunlov:identifiers/ulid";
 * import { createChaCha12Engine } from "ttunlov:random/chacha12";
 *
 * const options: ULIDGeneratorOptions = {
 *   engine: createChaCha12Engine({ seed: 42 }),
 *   monotonic: true,
 * };
 * console.log(options.monotonic);
 * ```
 */
export interface ULIDGeneratorOptions {
  /** Random bit engine used for the 80-bit payload. Uses the default CSPRNG when omitted. */
  readonly engine?: Readonly<RandomEngine>;
  /**
   * Increments the 80-bit random payload within the same millisecond.
   *
   * @default `true`
   */
  readonly monotonic?: boolean;
}

/**
 * Per-call options for generating a ULID.
 *
 * @example
 * ```ts
 * import type { ULIDOptions } from "ttunlov:identifiers/ulid";
 * import { ulid } from "ttunlov:identifiers/ulid";
 *
 * const options: ULIDOptions = { timestamp: 1_700_000_000_000 };
 * const id = ulid(options);
 * console.log(id);
 * ```
 */
export interface ULIDOptions {
  /**
   * Explicit Unix epoch milliseconds or `Temporal.Instant`.
   *
   * @default `Date.now()`
   */
  readonly timestamp?: number | Readonly<Temporal.Instant>;
}

/**
 * Stateful ULID generator bound to a {@link RandomEngine}.
 *
 * @example
 * ```ts
 * import type { ULIDGenerator } from "ttunlov:identifiers/ulid";
 * import { createULIDGenerator } from "ttunlov:identifiers/ulid";
 *
 * const generator: ULIDGenerator = createULIDGenerator();
 * const id = generator.generate();
 * ```
 */
export interface ULIDGenerator {
  /** Underlying random bit engine. */
  readonly engine: Readonly<RandomEngine>;
  /** `true` when same-millisecond 80-bit monotonic increment is enabled. */
  readonly isMonotonic: boolean;
  /**
   * Generates a canonical 26-character branded {@link ULID}.
   *
   * @param options Optional per-call timestamp override.
   * @returns Canonical 26-character branded {@link ULID}.
   */
  generate(options?: ULIDOptions): ULID;
  /**
   * Generates a 16-byte big-endian binary ULID.
   *
   * @param options Optional per-call timestamp override.
   * @returns 16-byte big-endian ULID buffer.
   */
  generateBytes(options?: ULIDOptions): Uint8Array;
}

function resolveULIDBytes(input: ULID | Readonly<Uint8Array>): Uint8Array {
  if (typeof input === "string") {
    return parseULID(input);
  }
  assertIdentifierByteLength(input, "ULID");
  return input.slice();
}

/**
 * Formats a 16-byte big-endian ULID buffer as a canonical 26-character
 * uppercase Crockford Base32 {@link ULID}.
 *
 * @param bytes 16-byte ULID buffer.
 * @returns Canonical 26-character branded {@link ULID}.
 * @throws `RangeError` When `bytes.byteLength !== 16`.
 *
 * @example
 * ```ts
 * import { formatULID } from "ttunlov:identifiers/ulid";
 *
 * const id = formatULID(new Uint8Array(16));
 * console.log(id); // "00000000000000000000000000"
 * ```
 */
export function formatULID(bytes: Readonly<Uint8Array>): ULID {
  assertIdentifierByteLength(bytes, "ULID");
  const alphabet = CROCKFORD_BASE32_ALPHABET;
  const b0 = bytes[0] ?? 0;
  const b1 = bytes[1] ?? 0;
  const b2 = bytes[2] ?? 0;
  const b3 = bytes[3] ?? 0;
  const b4 = bytes[4] ?? 0;
  const b5 = bytes[5] ?? 0;
  const b6 = bytes[6] ?? 0;
  const b7 = bytes[7] ?? 0;
  const b8 = bytes[8] ?? 0;
  const b9 = bytes[9] ?? 0;
  const b10 = bytes[10] ?? 0;
  const b11 = bytes[11] ?? 0;
  const b12 = bytes[12] ?? 0;
  const b13 = bytes[13] ?? 0;
  const b14 = bytes[14] ?? 0;
  const b15 = bytes[15] ?? 0;

  // 10-character 48-bit timestamp (leading 2 zero bits + 48 timestamp bits = 50 bits).
  const encodedTimestamp =
    alphabet.charAt((b0 >>> 5) & 0x07) +
    alphabet.charAt(b0 & 0x1f) +
    alphabet.charAt((b1 >>> 3) & 0x1f) +
    alphabet.charAt(((b1 << 2) | (b2 >>> 6)) & 0x1f) +
    alphabet.charAt((b2 >>> 1) & 0x1f) +
    alphabet.charAt(((b2 << 4) | (b3 >>> 4)) & 0x1f) +
    alphabet.charAt(((b3 << 1) | (b4 >>> 7)) & 0x1f) +
    alphabet.charAt((b4 >>> 2) & 0x1f) +
    alphabet.charAt(((b4 << 3) | (b5 >>> 5)) & 0x1f) +
    alphabet.charAt(b5 & 0x1f);

  // 16-character 80-bit randomness (10 bytes = 80 bits).
  const encodedRandom =
    alphabet.charAt((b6 >>> 3) & 0x1f) +
    alphabet.charAt(((b6 << 2) | (b7 >>> 6)) & 0x1f) +
    alphabet.charAt((b7 >>> 1) & 0x1f) +
    alphabet.charAt(((b7 << 4) | (b8 >>> 4)) & 0x1f) +
    alphabet.charAt(((b8 << 1) | (b9 >>> 7)) & 0x1f) +
    alphabet.charAt((b9 >>> 2) & 0x1f) +
    alphabet.charAt(((b9 << 3) | (b10 >>> 5)) & 0x1f) +
    alphabet.charAt(b10 & 0x1f) +
    alphabet.charAt((b11 >>> 3) & 0x1f) +
    alphabet.charAt(((b11 << 2) | (b12 >>> 6)) & 0x1f) +
    alphabet.charAt((b12 >>> 1) & 0x1f) +
    alphabet.charAt(((b12 << 4) | (b13 >>> 4)) & 0x1f) +
    alphabet.charAt(((b13 << 1) | (b14 >>> 7)) & 0x1f) +
    alphabet.charAt((b14 >>> 2) & 0x1f) +
    alphabet.charAt(((b14 << 3) | (b15 >>> 5)) & 0x1f) +
    alphabet.charAt(b15 & 0x1f);

  return (encodedTimestamp + encodedRandom) as ULID;
}

/**
 * Parses a 26-character Crockford Base32 ULID string (case-insensitive) into
 * its 16-byte big-endian representation. Rejects invalid characters and values
 * exceeding `MAX_ULID` (`7ZZZZZZZZZZZZZZZZZZZZZZZZZ`).
 *
 * @param input 26-character ULID string.
 * @returns 16-byte big-endian ULID buffer.
 * @throws `SyntaxError` When `input` is malformed or overflows 128 bits.
 *
 * @example
 * ```ts
 * import { NIL_ULID, parseULID } from "ttunlov:identifiers/ulid";
 *
 * const bytes = parseULID(NIL_ULID);
 * console.log(bytes.byteLength); // 16
 * ```
 */
export function parseULID(input: string): Uint8Array {
  if (typeof input !== "string" || input.length !== ULID_STRING_LENGTH) {
    throw new SyntaxError(`Expected ${ULID_STRING_LENGTH}-character ULID string`);
  }

  const values = new Uint8Array(ULID_STRING_LENGTH);
  for (let index = 0; index < ULID_STRING_LENGTH; index += 1) {
    const codeUnit = input.charCodeAt(index);
    const decoded = codeUnit < 128 ? (CROCKFORD_DECODE_TABLE[codeUnit] ?? -1) : -1;
    if (decoded < 0) {
      throw new SyntaxError(`ULID string contains invalid Crockford Base32 character at ${index}`);
    }
    values[index] = decoded;
  }

  if ((values[0] ?? 0) > MAX_FIRST_CHARACTER_VALUE) {
    throw new SyntaxError(`ULID value overflows 128 bits (exceeds ${MAX_ULID})`);
  }

  const bytes = new Uint8Array(IDENTIFIER_BYTE_LENGTH);
  // 48-bit timestamp from values[0..10].
  bytes[0] = ((values[0] ?? 0) << 5) | (values[1] ?? 0);
  bytes[1] = ((values[2] ?? 0) << 3) | ((values[3] ?? 0) >>> 2);
  bytes[2] = (((values[3] ?? 0) << 6) | ((values[4] ?? 0) << 1) | ((values[5] ?? 0) >>> 4)) & 0xff;
  bytes[3] = (((values[5] ?? 0) << 4) | ((values[6] ?? 0) >>> 1)) & 0xff;
  bytes[4] = (((values[6] ?? 0) << 7) | ((values[7] ?? 0) << 2) | ((values[8] ?? 0) >>> 3)) & 0xff;
  bytes[5] = (((values[8] ?? 0) << 5) | (values[9] ?? 0)) & 0xff;

  // 80-bit randomness from values[10..26].
  bytes[6] = ((values[10] ?? 0) << 3) | ((values[11] ?? 0) >>> 2);
  bytes[7] =
    (((values[11] ?? 0) << 6) | ((values[12] ?? 0) << 1) | ((values[13] ?? 0) >>> 4)) & 0xff;
  bytes[8] = (((values[13] ?? 0) << 4) | ((values[14] ?? 0) >>> 1)) & 0xff;
  bytes[9] =
    (((values[14] ?? 0) << 7) | ((values[15] ?? 0) << 2) | ((values[16] ?? 0) >>> 3)) & 0xff;
  bytes[10] = (((values[16] ?? 0) << 5) | (values[17] ?? 0)) & 0xff;
  bytes[11] = ((values[18] ?? 0) << 3) | ((values[19] ?? 0) >>> 2);
  bytes[12] =
    (((values[19] ?? 0) << 6) | ((values[20] ?? 0) << 1) | ((values[21] ?? 0) >>> 4)) & 0xff;
  bytes[13] = (((values[21] ?? 0) << 4) | ((values[22] ?? 0) >>> 1)) & 0xff;
  bytes[14] =
    (((values[22] ?? 0) << 7) | ((values[23] ?? 0) << 2) | ((values[24] ?? 0) >>> 3)) & 0xff;
  bytes[15] = (((values[24] ?? 0) << 5) | (values[25] ?? 0)) & 0xff;

  return bytes;
}

/**
 * Type guard returning `true` when `value` is a valid 128-bit ULID string.
 *
 * @param value Candidate value to validate.
 * @returns `true` if `value` is a valid 26-character Crockford Base32 ULID.
 *
 * @example
 * ```ts
 * import { NIL_ULID, isULID } from "ttunlov:identifiers/ulid";
 *
 * console.log(isULID(NIL_ULID)); // true
 * console.log(isULID("not-a-ulid")); // false
 * ```
 */
export function isULID(value: unknown): value is ULID {
  if (typeof value !== "string" || value.length !== ULID_STRING_LENGTH) {
    return false;
  }
  const firstCode = value.charCodeAt(0);
  const firstValue = firstCode < 128 ? (CROCKFORD_DECODE_TABLE[firstCode] ?? -1) : -1;
  if (firstValue < 0 || firstValue > MAX_FIRST_CHARACTER_VALUE) {
    return false;
  }
  for (let index = 1; index < ULID_STRING_LENGTH; index += 1) {
    const codeUnit = value.charCodeAt(index);
    if (codeUnit >= 128 || (CROCKFORD_DECODE_TABLE[codeUnit] ?? -1) < 0) {
      return false;
    }
  }
  return true;
}

/**
 * Inspects a ULID string or 16-byte buffer and extracts its Nil/Max flags and
 * embedded 48-bit Unix epoch millisecond timestamp.
 *
 * @param input Branded {@link ULID} string or 16-byte `Uint8Array`.
 * @returns Decoded {@link ULIDInfo} metadata.
 *
 * @example
 * ```ts
 * import { inspectULID, ulid } from "ttunlov:identifiers/ulid";
 *
 * const info = inspectULID(ulid());
 * console.log(info.timestampMilliseconds);
 * ```
 */
export function inspectULID(input: ULID | Readonly<Uint8Array>): ULIDInfo {
  const bytes = resolveULIDBytes(input);
  return {
    isNil: isAllIdentifierBytes(bytes, 0x00),
    isMax: isAllIdentifierBytes(bytes, 0xff),
    timestampMilliseconds: readUint48BE(bytes),
  };
}

/**
 * Compares two ULIDs in unsigned 128-bit big-endian (lexicographic) order.
 *
 * @param left First ULID string or 16-byte buffer.
 * @param right Second ULID string or 16-byte buffer.
 * @returns `-1` if `left < right`, `0` if equal, or `1` if `left > right`.
 *
 * @example
 * ```ts
 * import { MAX_ULID, NIL_ULID, compareULID } from "ttunlov:identifiers/ulid";
 *
 * console.log(compareULID(NIL_ULID, MAX_ULID)); // -1
 * ```
 */
export function compareULID(
  left: ULID | Readonly<Uint8Array>,
  right: ULID | Readonly<Uint8Array>,
): -1 | 0 | 1 {
  return compareIdentifierBytes(resolveULIDBytes(left), resolveULIDBytes(right));
}

/**
 * Losslessly converts a 128-bit ULID into a canonical {@link UUID} string.
 *
 * @param input Branded {@link ULID} string or 16-byte buffer.
 * @returns Equivalent 128-bit {@link UUID}.
 *
 * @example
 * ```ts
 * import { convertULIDToUUID, ulid } from "ttunlov:identifiers/ulid";
 *
 * const uuid = convertULIDToUUID(ulid());
 * console.log(uuid);
 * ```
 */
export function convertULIDToUUID(input: ULID | Readonly<Uint8Array>): UUID {
  return formatUUID(resolveULIDBytes(input));
}

/**
 * Losslessly converts a 128-bit {@link UUID} into a canonical {@link ULID}.
 *
 * @param input Branded {@link UUID} string or 16-byte buffer.
 * @returns Equivalent 128-bit {@link ULID}.
 *
 * @example
 * ```ts
 * import { convertUUIDToULID } from "ttunlov:identifiers/ulid";
 * import { uuidv7 } from "ttunlov:identifiers/uuid";
 *
 * const id = convertUUIDToULID(uuidv7());
 * console.log(id);
 * ```
 */
export function convertUUIDToULID(input: UUID | Readonly<Uint8Array>): ULID {
  const bytes = typeof input === "string" ? parseUUID(input) : input;
  assertIdentifierByteLength(bytes, "UUID");
  return formatULID(bytes);
}

/**
 * Creates a {@link ULIDGenerator} using `options.engine` (or the default CSPRNG
 * when omitted) with optional same-millisecond 80-bit monotonicity.
 *
 * @param options Optional generator configuration.
 * @returns A {@link ULIDGenerator} handle.
 * @supports native
 *
 * @example
 * ```ts
 * import { createChaCha12Engine } from "ttunlov:random/chacha12";
 * import { createULIDGenerator } from "ttunlov:identifiers/ulid";
 *
 * const generator = createULIDGenerator({ engine: createChaCha12Engine({ seed: 42 }) });
 * const id = generator.generate({ timestamp: 1_700_000_000_000 });
 * ```
 */
export function createULIDGenerator(options?: ULIDGeneratorOptions): ULIDGenerator {
  const engine = options?.engine ?? DEFAULT_CSPRNG_ENGINE;
  const isMonotonic = options?.monotonic ?? true;
  let lastTimestamp = -1;
  const lastRandomBytes = new Uint8Array(ULID_RANDOM_BYTE_LENGTH);

  function incrementLastRandomBytes(): boolean {
    for (let index = ULID_RANDOM_BYTE_LENGTH - 1; index >= 0; index -= 1) {
      const next = (lastRandomBytes[index] ?? 0) + 1;
      if (next <= 0xff) {
        lastRandomBytes[index] = next;
        return true;
      }
      lastRandomBytes[index] = 0;
    }
    return false;
  }

  function generateBytes(callOptions?: ULIDOptions): Uint8Array {
    const bytes = new Uint8Array(IDENTIFIER_BYTE_LENGTH);
    let milliseconds = resolveTimestampMilliseconds(callOptions?.timestamp);

    if (isMonotonic && milliseconds <= lastTimestamp) {
      milliseconds = lastTimestamp;
      if (!incrementLastRandomBytes()) {
        throw new RangeError("ULID 80-bit random payload overflowed within the same millisecond");
      }
      writeUint48BE(bytes, milliseconds);
      bytes.set(lastRandomBytes, ULID_RANDOM_BYTE_OFFSET);
      return bytes;
    }

    writeUint48BE(bytes, milliseconds);
    engine.fillBytes(bytes.subarray(ULID_RANDOM_BYTE_OFFSET));
    if (isMonotonic) {
      lastTimestamp = milliseconds;
      lastRandomBytes.set(bytes.subarray(ULID_RANDOM_BYTE_OFFSET));
    }
    return bytes;
  }

  function generate(callOptions?: ULIDOptions): ULID {
    return formatULID(generateBytes(callOptions));
  }

  return {
    engine,
    isMonotonic,
    generate,
    generateBytes,
  };
}

const defaultULIDGenerator: ULIDGenerator = /* #__PURE__ */ createULIDGenerator();

/**
 * Generates a canonical 26-character branded {@link ULID} using the default CSPRNG generator.
 *
 * @supports native
 *
 * @example
 * ```ts
 * import { ulid } from "ttunlov:identifiers/ulid";
 *
 * const id = ulid();
 * console.log(id.length); // 26
 * ```
 */
export const ulid: ULIDGenerator["generate"] = (callOptions) =>
  defaultULIDGenerator.generate(callOptions);

/**
 * Generates a 16-byte big-endian ULID using the default CSPRNG generator.
 *
 * @supports native
 *
 * @example
 * ```ts
 * import { ulidBytes } from "ttunlov:identifiers/ulid";
 *
 * const bytes = ulidBytes();
 * console.log(bytes.byteLength); // 16
 * ```
 */
export const ulidBytes: ULIDGenerator["generateBytes"] = (callOptions) =>
  defaultULIDGenerator.generateBytes(callOptions);
