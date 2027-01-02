/**
 * Creates reproducible, serializable, and
 * forkable `xorshift128+` pseudorandom number generator engines.
 *
 * @module ttunlov:random/xorshift128plus
 */

import type { SeededEngineOptions, SeededRandomEngine } from "ttunlov:random/types";
import {
  fillBytesFromUint64,
  readUint64LanesLE,
  writeUint64LanesLE,
} from "ttunlov:random/_internal/lanes";
import {
  assertMutuallyExclusiveOptions,
  isAllZeroBytes,
  resolveLinearSeedLanes,
} from "ttunlov:random/_internal/seeding";

const ALGORITHM_NAME = "xorshift128+";
const LANE_COUNT = 2;
const SEED_BYTE_LENGTH = 16;
const STATE_BYTE_LENGTH = 16;
const UINT64_MASK = 0xffff_ffff_ffff_ffffn;

/**
 * Creates a reproducible, serializable, and forkable `xorshift128+` PRNG
 * engine.
 *
 * Full 16-byte `Uint8Array` seeds initialize the two 64-bit state lanes
 * directly (little-endian). Shorter byte arrays, `number`, or `bigint` seeds
 * are expanded with SplitMix64 so zero seeds still produce a well-mixed,
 * non-zero state.
 *
 * @param options Optional `seed` (`Uint8Array`, `number`, or `bigint`) or exact 16-byte `state`.
 * @returns A {@link SeededRandomEngine} powered by `xorshift128+`.
 * @throws `RangeError` When `seed` exceeds 16 bytes, is all zeros (at 16 bytes), or `state` is invalid.
 * @throws `TypeError` When both `seed` and `state` are provided or arguments have invalid types.
 *
 * @example
 * ```ts
 * import { createXorshift128PlusEngine } from "ttunlov:random/xorshift128plus";
 *
 * const engine = createXorshift128PlusEngine({ seed: 42 });
 * const value = engine.nextUint64();
 * const child = engine.fork();
 * ```
 */
export function createXorshift128PlusEngine(options?: SeededEngineOptions): SeededRandomEngine {
  assertMutuallyExclusiveOptions(options);

  const stateLanes = new BigUint64Array(LANE_COUNT);

  function setState(state: Readonly<Uint8Array>): void {
    if (!(state instanceof Uint8Array)) {
      throw new TypeError("Xorshift128+ state must be a Uint8Array");
    }
    if (state.byteLength !== STATE_BYTE_LENGTH) {
      throw new RangeError(
        `Xorshift128+ state must be ${STATE_BYTE_LENGTH} bytes, got ${state.byteLength}`,
      );
    }
    if (isAllZeroBytes(state)) {
      throw new RangeError("Xorshift128+ state cannot be all zeros");
    }
    readUint64LanesLE(state, stateLanes);
  }

  if (options?.state === undefined) {
    stateLanes.set(resolveLinearSeedLanes(options?.seed, LANE_COUNT, ALGORITHM_NAME));
  } else {
    setState(options.state);
  }

  function nextUint64(): bigint {
    let state1 = stateLanes[0] ?? 0n;
    const state0 = stateLanes[1] ?? 0n;
    const result = (state0 + state1) & UINT64_MASK;
    stateLanes[0] = state0;
    state1 = (state1 ^ ((state1 << 23n) & UINT64_MASK)) & UINT64_MASK;
    stateLanes[1] = (state1 ^ state0 ^ (state1 >> 18n) ^ (state0 >> 5n)) & UINT64_MASK;
    return result;
  }

  function nextUint32(): number {
    // Upper 32 bits avoid the weak lower bits noted in Vigna's xorshift128+ paper.
    return Number(nextUint64() >> 32n);
  }

  // oxlint-disable-next-line typescript/prefer-readonly-parameter-types -- fills caller-supplied buffer in place
  function fillBytes(target: Uint8Array): Uint8Array {
    return fillBytesFromUint64(target, nextUint64);
  }

  function getState(): Uint8Array {
    return writeUint64LanesLE(stateLanes);
  }

  return {
    algorithm: ALGORITHM_NAME,
    seedByteLength: SEED_BYTE_LENGTH,
    stateByteLength: STATE_BYTE_LENGTH,
    nextUint32,
    nextUint64,
    fillBytes,
    getState,
    setState,
    clone(): SeededRandomEngine {
      return createXorshift128PlusEngine({ state: getState() });
    },
    fork(): SeededRandomEngine {
      const childSeed = new Uint8Array(SEED_BYTE_LENGTH);
      fillBytes(childSeed);
      if (isAllZeroBytes(childSeed)) {
        childSeed[0] = 1;
      }
      return createXorshift128PlusEngine({ seed: childSeed });
    },
  };
}
