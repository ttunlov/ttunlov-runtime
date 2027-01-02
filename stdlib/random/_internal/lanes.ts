/**
 * `ttunlov:random/_internal/lanes`: Shared little-endian 64-bit lane and byte
 * buffer helpers for `ttunlov:random/*` engines. Not part of the public API
 * surface.
 *
 * @module
 * @internal
 */

import { BYTE_ORDERS, readBigUint64, writeBigUint64 } from "ttunlov:encoding/binary";

/**
 * Reads `target.length` little-endian `u64` lanes from `bytes` into `target`.
 */
export function readUint64LanesLE<Target extends BigUint64Array>(
  bytes: Readonly<Uint8Array>,
  target: Target,
): Target {
  for (let index = 0; index < target.length; index += 1) {
    target[index] = readBigUint64(bytes, index * 8, BYTE_ORDERS.littleEndian);
  }
  return target;
}

/**
 * Writes `lanes` in little-endian order into a fresh `Uint8Array<ArrayBuffer>`.
 */
export function writeUint64LanesLE(lanes: Readonly<BigUint64Array>): Uint8Array {
  const output = new Uint8Array(lanes.length * 8);
  for (let index = 0; index < lanes.length; index += 1) {
    writeBigUint64(output, index * 8, lanes[index] ?? 0n, BYTE_ORDERS.littleEndian);
  }
  return output;
}

/**
 * Fills `target` with little-endian bytes drawn from `nextUint64`.
 */
export function fillBytesFromUint64<Target extends Uint8Array>(
  target: Target,
  nextUint64: () => bigint,
): Target {
  let offset = 0;
  while (offset + 8 <= target.byteLength) {
    writeBigUint64(target, offset, nextUint64(), BYTE_ORDERS.littleEndian);
    offset += 8;
  }
  if (offset < target.byteLength) {
    let remainingWord = nextUint64();
    while (offset < target.byteLength) {
      target[offset] = Number(remainingWord & 0xffn);
      remainingWord >>= 8n;
      offset += 1;
    }
  }
  return target;
}
