/**
 * Generates cryptographically secure random bytes.
 *
 * @module ttunlov:crypto/random
 */

import { requireNativeCryptoRandomChannel } from "ttunlov:crypto/_internal/channels";

const MAXIMUM_CHUNK_BYTE_LENGTH = 65_536;

function validateByteLength(byteLength: number): void {
  if (!Number.isInteger(byteLength) || byteLength < 0) {
    throw new RangeError(`Expected a non-negative integer byteLength, got ${byteLength}`);
  }
}

function fillByteSlice<View extends Uint8Array>(target: View): View {
  if (target.byteLength === 0) {
    return target;
  }
  const channel = requireNativeCryptoRandomChannel();
  let offset = 0;
  while (offset < target.byteLength) {
    const chunkLength = Math.min(MAXIMUM_CHUNK_BYTE_LENGTH, target.byteLength - offset);
    const chunk = channel.callBinary("get_random_values", { length: chunkLength });
    target.set(chunk, offset);
    offset += chunkLength;
  }
  return target;
}

/**
 * Allocates and returns `byteLength` cryptographically secure random bytes from
 * the operating system CSPRNG.
 *
 * Automatically chunks requests larger than 65,536 bytes.
 *
 * @param byteLength Non-negative integer number of random bytes to generate.
 * @returns Newly allocated `Uint8Array<ArrayBuffer>` filled with OS random bytes.
 * @throws `RangeError` When `byteLength` is negative or not an integer.
 * @supports native
 *
 * @example
 * ```ts
 * import { randomBytes } from "ttunlov:crypto/random";
 *
 * const nonce = randomBytes(12);
 * const token = randomBytes(32);
 * ```
 */
export function randomBytes(byteLength: number): Uint8Array {
  validateByteLength(byteLength);
  if (byteLength === 0) {
    return new Uint8Array(0);
  }
  if (byteLength <= MAXIMUM_CHUNK_BYTE_LENGTH) {
    return requireNativeCryptoRandomChannel().callBinary("get_random_values", {
      length: byteLength,
    });
  }
  const output = new Uint8Array(byteLength);
  fillByteSlice(output);
  return output;
}

/**
 * Fills `target` in-place with cryptographically secure random bytes from the
 * operating system CSPRNG and returns `target`.
 *
 * Automatically chunks buffers larger than 65,536 bytes and respects subarray
 * `byteOffset` and `byteLength` bounds.
 *
 * @param target TypedArray or `DataView` to fill with random bytes.
 * @returns The same `target` view filled with random bytes.
 * @throws `TypeError` When `target` is not an `ArrayBufferView`.
 * @supports native
 *
 * @example
 * ```ts
 * import { fillRandomBytes } from "ttunlov:crypto/random";
 *
 * const buffer = fillRandomBytes(new Uint8Array(32));
 * ```
 */
export function fillRandomBytes<View extends ArrayBufferView>(target: View): View {
  if (!ArrayBuffer.isView(target)) {
    throw new TypeError("Expected an ArrayBufferView target");
  }
  const byteView = new Uint8Array(target.buffer, target.byteOffset, target.byteLength);
  fillByteSlice(byteView);
  return target;
}
