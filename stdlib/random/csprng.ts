/**
 * Creates a cryptographically secure random engine
 * using `ttunlov:crypto/random`.
 *
 * @module ttunlov:random/csprng
 */

import type { RandomEngine } from "ttunlov:random/types";
import { fillRandomBytes } from "ttunlov:crypto/random";
import { BYTE_ORDERS, readBigUint64, readUint32 } from "ttunlov:encoding/binary";

const ALGORITHM_NAME = "csprng";
const INTERNAL_BUFFER_BYTE_LENGTH = 4096;

/**
 * Creates a non-seedable operating-system CSPRNG {@link RandomEngine}.
 *
 * Buffers 4 KiB chunks internally for fast `nextUint32()` and `nextUint64()`
 * draws while delegating `fillBytes()` directly to `ttunlov:crypto/random`.
 *
 * @returns A cryptographically secure {@link RandomEngine}.
 * @supports native
 *
 * @example
 * ```ts
 * import { createCSPRNGEngine } from "ttunlov:random/csprng";
 *
 * const engine = createCSPRNGEngine();
 * const word = engine.nextUint32();
 * const bytes = engine.fillBytes(new Uint8Array(32));
 * ```
 */
export function createCSPRNGEngine(): RandomEngine {
  const buffer = new Uint8Array(INTERNAL_BUFFER_BYTE_LENGTH);
  let offset = INTERNAL_BUFFER_BYTE_LENGTH;

  function ensureAvailable(byteCount: number): void {
    if (offset + byteCount > INTERNAL_BUFFER_BYTE_LENGTH) {
      fillRandomBytes(buffer);
      offset = 0;
    }
  }

  return {
    algorithm: ALGORITHM_NAME,
    nextUint32(): number {
      ensureAvailable(4);
      const value = readUint32(buffer, offset, BYTE_ORDERS.littleEndian);
      offset += 4;
      return value;
    },
    nextUint64(): bigint {
      ensureAvailable(8);
      const value = readBigUint64(buffer, offset, BYTE_ORDERS.littleEndian);
      offset += 8;
      return value;
    },
    // oxlint-disable-next-line typescript/prefer-readonly-parameter-types -- fills caller-supplied buffer in place
    fillBytes(target: Uint8Array): Uint8Array {
      return fillRandomBytes(target);
    },
  };
}
