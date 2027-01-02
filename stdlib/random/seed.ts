/**
 * Deterministically resolves seeds from numbers,
 * `bigint`s, byte arrays, `Temporal` values, date-time or duration strings, and
 * arbitrary text.
 *
 * @module ttunlov:random/seed
 */

import type { DigestAlgorithm } from "ttunlov:crypto/digest";
import { DIGEST_ALGORITHMS, digestSync } from "ttunlov:crypto/digest";

const DEFAULT_SEED_BYTE_LENGTH = 32;
const DEFAULT_TIME_ZONE = "UTC";
const DIGITS_ONLY_PATTERN = /^\d+$/u;

/**
 * Accepted input values for {@link resolveSeed}.
 *
 * @example
 * ```ts
 * import type { SeedInput } from "ttunlov:random/seed";
 * import { resolveSeed } from "ttunlov:random/seed";
 *
 * const input: SeedInput = "2026-05-01";
 * const seed = resolveSeed(input);
 * ```
 */
export type SeedInput =
  | Readonly<Uint8Array>
  | number
  | bigint
  | string
  | Readonly<Temporal.Instant>
  | Readonly<Temporal.ZonedDateTime>
  | Readonly<Temporal.PlainDateTime>
  | Readonly<Temporal.PlainDate>
  | Readonly<Temporal.PlainYearMonth>
  | Readonly<Temporal.Duration>;

/**
 * Options for {@link resolveSeed}.
 *
 * @example
 * ```ts
 * import type { ResolveSeedOptions } from "ttunlov:random/seed";
 * import { DIGEST_ALGORITHMS } from "ttunlov:crypto/digest";
 *
 * const options: ResolveSeedOptions = {
 *   byteLength: 32,
 *   timeZone: "UTC",
 *   hash: DIGEST_ALGORITHMS.fnv1a256,
 * };
 * ```
 */
export interface ResolveSeedOptions {
  /**
   * Output seed size in bytes (positive integer).
   *
   * @default `32`
   */
  readonly byteLength?: number;
  /**
   * Time zone used when converting wall-clock `Temporal` values.
   *
   * @default `"UTC"`
   */
  readonly timeZone?: string;
  /**
   * Digest algorithm used when hashing arbitrary strings or oversized bytes.
   *
   * @default width-matched FNV-1a digest
   */
  readonly hash?: DigestAlgorithm;
}

function selectDefaultHash(byteLength: number): DigestAlgorithm {
  if (byteLength <= 16) {
    return DIGEST_ALGORITHMS.fnv1a128;
  }
  if (byteLength <= 32) {
    return DIGEST_ALGORITHMS.fnv1a256;
  }
  if (byteLength <= 64) {
    return DIGEST_ALGORITHMS.fnv1a512;
  }
  return DIGEST_ALGORITHMS.fnv1a1024;
}

function fitBytesToLength(
  bytes: Readonly<Uint8Array>,
  byteLength: number,
  hash: DigestAlgorithm,
): Uint8Array {
  if (bytes.byteLength === byteLength) {
    return bytes.slice();
  }
  if (bytes.byteLength < byteLength) {
    const padded = new Uint8Array(byteLength);
    padded.set(bytes, byteLength - bytes.byteLength);
    return padded;
  }
  const hashed = digestSync(hash, bytes);
  return hashed.byteLength >= byteLength
    ? hashed.slice(0, byteLength)
    : fitBytesToLength(hashed, byteLength, hash);
}

function encodeIntegerSeed(value: bigint, byteLength: number): Uint8Array {
  const output = new Uint8Array(byteLength);
  let remaining = BigInt.asUintN(byteLength * 8, value);
  for (let index = byteLength - 1; index >= 0 && remaining > 0n; index -= 1) {
    output[index] = Number(remaining & 0xffn);
    remaining >>= 8n;
  }
  return output;
}

function resolveTemporalObjectMilliseconds(input: object, timeZone: string): number | null {
  if (typeof Temporal === "undefined") {
    return null;
  }
  if (input instanceof Temporal.Instant || input instanceof Temporal.ZonedDateTime) {
    return input.epochMilliseconds;
  }
  if (input instanceof Temporal.PlainDateTime || input instanceof Temporal.PlainDate) {
    return input.toZonedDateTime(timeZone).epochMilliseconds;
  }
  if (input instanceof Temporal.PlainYearMonth) {
    return input.toPlainDate({ day: 1 }).toZonedDateTime(timeZone).epochMilliseconds;
  }
  if (input instanceof Temporal.Duration) {
    return Temporal.Now.zonedDateTimeISO(timeZone).add(input).epochMilliseconds;
  }
  return null;
}

function tryParseTemporalStringMilliseconds(trimmedInput: string, timeZone: string): number | null {
  if (typeof Temporal === "undefined") {
    return null;
  }
  try {
    const duration = Temporal.Duration.from(trimmedInput);
    return Temporal.Now.zonedDateTimeISO(timeZone).add(duration).epochMilliseconds;
  } catch {
    // Fall through to next Temporal format.
  }
  try {
    return Temporal.Instant.from(trimmedInput).epochMilliseconds;
  } catch {
    // Fall through to next Temporal format.
  }
  try {
    return Temporal.ZonedDateTime.from(trimmedInput).epochMilliseconds;
  } catch {
    // Fall through to next Temporal format.
  }
  try {
    return Temporal.PlainDateTime.from(trimmedInput).toZonedDateTime(timeZone).epochMilliseconds;
  } catch {
    // Fall through to next Temporal format.
  }
  try {
    return Temporal.PlainDateTime.from(`${trimmedInput}:00`).toZonedDateTime(timeZone)
      .epochMilliseconds;
  } catch {
    // Fall through to next Temporal format.
  }
  try {
    return Temporal.PlainDate.from(trimmedInput).toZonedDateTime(timeZone).epochMilliseconds;
  } catch {
    // Fall through to next Temporal format.
  }
  try {
    return Temporal.PlainYearMonth.from(trimmedInput)
      .toPlainDate({ day: 1 })
      .toZonedDateTime(timeZone).epochMilliseconds;
  } catch {
    // Not a Temporal string; hash as plain text below.
  }
  return null;
}

/**
 * Resolves a human-friendly seed (`number`, `bigint`, `Uint8Array`, `Temporal`
 * value or date-time/duration string, or arbitrary text hashed via FNV-1a) into a
 * fixed-length `Uint8Array<ArrayBuffer>` ready for any seeded PRNG engine.
 *
 * @param input Seed value to normalize.
 * @param options Optional target `byteLength`, `timeZone`, and `hash` algorithm.
 * @returns Deterministic seed byte buffer of length `byteLength`.
 * @throws `RangeError` When `byteLength` is not a positive integer or a numeric seed is non-finite.
 * @throws `TypeError` When `input` is not a supported {@link SeedInput}.
 *
 * @example
 * ```ts
 * import { createChaCha12Engine } from "ttunlov:random/chacha12";
 * import { resolveSeed } from "ttunlov:random/seed";
 *
 * const engine = createChaCha12Engine({ seed: resolveSeed("2026-05-01") });
 * const value = engine.nextUint64();
 * ```
 */
export function resolveSeed(input: SeedInput, options?: ResolveSeedOptions): Uint8Array {
  const byteLength = options?.byteLength ?? DEFAULT_SEED_BYTE_LENGTH;
  if (!Number.isInteger(byteLength) || byteLength < 1) {
    throw new RangeError(`Expected positive integer byteLength, got ${byteLength}`);
  }
  const timeZone = options?.timeZone ?? DEFAULT_TIME_ZONE;
  const hash = options?.hash ?? selectDefaultHash(byteLength);

  if (input instanceof Uint8Array) {
    return fitBytesToLength(input, byteLength, hash);
  }
  if (typeof input === "number") {
    if (!Number.isFinite(input)) {
      throw new RangeError("Seed number must be finite");
    }
    return encodeIntegerSeed(BigInt(Math.floor(input)), byteLength);
  }
  if (typeof input === "bigint") {
    return encodeIntegerSeed(input, byteLength);
  }
  if (typeof input === "string") {
    const trimmedInput = input.trim();
    if (DIGITS_ONLY_PATTERN.test(trimmedInput)) {
      return encodeIntegerSeed(BigInt(trimmedInput), byteLength);
    }
    const temporalMilliseconds = tryParseTemporalStringMilliseconds(trimmedInput, timeZone);
    if (temporalMilliseconds !== null) {
      return encodeIntegerSeed(BigInt(temporalMilliseconds), byteLength);
    }
    const hashed = digestSync(hash, trimmedInput);
    return hashed.byteLength >= byteLength
      ? hashed.slice(0, byteLength)
      : fitBytesToLength(hashed, byteLength, hash);
  }
  if (typeof input === "object" && input !== null) {
    const temporalMilliseconds = resolveTemporalObjectMilliseconds(input, timeZone);
    if (temporalMilliseconds !== null) {
      return encodeIntegerSeed(BigInt(temporalMilliseconds), byteLength);
    }
  }

  throw new TypeError("Unsupported seed input type");
}
