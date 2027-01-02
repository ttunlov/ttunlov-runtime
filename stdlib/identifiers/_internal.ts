/**
 * `ttunlov:identifiers/_internal`: Shared 16-byte identifier validation,
 * timestamp normalization, and comparison helpers for `ttunlov:identifiers/*`.
 * Not part of the public API surface.
 *
 * @module
 * @internal
 */

import { readUint16, readUint32, writeUint16, writeUint32 } from "ttunlov:encoding/binary";

export const IDENTIFIER_BYTE_LENGTH = 16;
export const MAX_UINT48 = 0xffff_ffff_ffff;

/**
 * Resolves an optional timestamp (`number` epoch ms or `Temporal.Instant`) into
 * a validated non-negative integer millisecond timestamp within `[0, 2^48 - 1]`.
 */
export function resolveTimestampMilliseconds(
  timestamp: number | Readonly<Temporal.Instant> | undefined,
): number {
  let milliseconds: number;
  if (timestamp === undefined) {
    milliseconds = Date.now();
  } else if (typeof timestamp === "number") {
    milliseconds = timestamp;
  } else if (typeof Temporal !== "undefined" && timestamp instanceof Temporal.Instant) {
    milliseconds = timestamp.epochMilliseconds;
  } else {
    throw new TypeError("Expected timestamp to be a number or Temporal.Instant");
  }

  if (!Number.isInteger(milliseconds) || milliseconds < 0 || milliseconds > MAX_UINT48) {
    throw new RangeError(`Expected integer timestamp in [0, ${MAX_UINT48}], got ${milliseconds}`);
  }
  return milliseconds;
}

/**
 * Validates that `bytes` is a `Uint8Array` of exact length 16.
 */
export function assertIdentifierByteLength(bytes: Readonly<Uint8Array>, label: string): void {
  if (!(bytes instanceof Uint8Array)) {
    throw new TypeError(`Expected Uint8Array for ${label}`);
  }
  if (bytes.byteLength !== IDENTIFIER_BYTE_LENGTH) {
    throw new RangeError(
      `Expected ${IDENTIFIER_BYTE_LENGTH} bytes for ${label}, got ${bytes.byteLength}`,
    );
  }
}

/**
 * Returns `true` when all 16 bytes equal `targetByte`.
 */
export function isAllIdentifierBytes(bytes: Readonly<Uint8Array>, targetByte: number): boolean {
  for (let index = 0; index < IDENTIFIER_BYTE_LENGTH; index += 1) {
    if (bytes[index] !== targetByte) {
      return false;
    }
  }
  return true;
}

/**
 * Compares two 16-byte big-endian identifiers lexicographically.
 */
export function compareIdentifierBytes(
  left: Readonly<Uint8Array>,
  right: Readonly<Uint8Array>,
): -1 | 0 | 1 {
  for (let index = 0; index < IDENTIFIER_BYTE_LENGTH; index += 1) {
    const leftByte = left[index] ?? 0;
    const rightByte = right[index] ?? 0;
    if (leftByte < rightByte) {
      return -1;
    }
    if (leftByte > rightByte) {
      return 1;
    }
  }
  return 0;
}

/**
 * Writes an unsigned 48-bit big-endian integer into `target[0..6]`.
 */
export function writeUint48BE<Target extends Uint8Array>(target: Target, value: number): Target {
  const high = Math.floor(value / 0x1_0000_0000);
  const low = value >>> 0;
  writeUint16(target, 0, high);
  writeUint32(target, 2, low);
  return target;
}

/**
 * Reads an unsigned 48-bit big-endian integer from `bytes[0..6]`.
 */
export function readUint48BE(bytes: Readonly<Uint8Array>): number {
  const high = readUint16(bytes, 0);
  const low = readUint32(bytes, 2);
  return high * 0x1_0000_0000 + low;
}
