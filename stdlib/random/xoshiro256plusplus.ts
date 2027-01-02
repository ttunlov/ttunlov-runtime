/**
 * Creates reproducible, serializable, and
 * forkable `xoshiro256++` pseudorandom number generator engines.
 *
 * @module ttunlov:random/xoshiro256plusplus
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

const ALGORITHM_NAME = "xoshiro256++";
const LANE_COUNT = 4;
const SEED_BYTE_LENGTH = 32;
const STATE_BYTE_LENGTH = 32;
const UINT64_MASK = 0xffff_ffff_ffff_ffffn;

function rotateLeft64(value: bigint, shiftBits: bigint): bigint {
  return ((value << shiftBits) | (value >> (64n - shiftBits))) & UINT64_MASK;
}

/**
 * Creates a reproducible, serializable, and forkable `xoshiro256++ 1.0` PRNG
 * engine.
 *
 * Full 32-byte `Uint8Array` seeds initialize the four 64-bit state lanes
 * directly (little-endian). Shorter byte arrays, `number`, or `bigint` seeds
 * are expanded with SplitMix64 so zero seeds still produce a well-mixed,
 * non-zero state.
 *
 * @param options Optional `seed` (`Uint8Array`, `number`, or `bigint`) or exact 32-byte `state`.
 * @returns A {@link SeededRandomEngine} powered by `xoshiro256++`.
 * @throws `RangeError` When `seed` exceeds 32 bytes, is all zeros (at 32 bytes), or `state` is invalid.
 * @throws `TypeError` When both `seed` and `state` are provided or arguments have invalid types.
 *
 * @example
 * ```ts
 * import { createXoshiro256PlusPlusEngine } from "ttunlov:random/xoshiro256plusplus";
 *
 * const engine = createXoshiro256PlusPlusEngine({ seed: 42 });
 * const value = engine.nextUint64();
 * const child = engine.fork();
 * ```
 */
export function createXoshiro256PlusPlusEngine(options?: SeededEngineOptions): SeededRandomEngine {
  assertMutuallyExclusiveOptions(options);

  const stateLanes = new BigUint64Array(LANE_COUNT);

  function setState(state: Readonly<Uint8Array>): void {
    if (!(state instanceof Uint8Array)) {
      throw new TypeError("Xoshiro256++ state must be a Uint8Array");
    }
    if (state.byteLength !== STATE_BYTE_LENGTH) {
      throw new RangeError(
        `Xoshiro256++ state must be ${STATE_BYTE_LENGTH} bytes, got ${state.byteLength}`,
      );
    }
    if (isAllZeroBytes(state)) {
      throw new RangeError("Xoshiro256++ state cannot be all zeros");
    }
    readUint64LanesLE(state, stateLanes);
  }

  if (options?.state === undefined) {
    stateLanes.set(resolveLinearSeedLanes(options?.seed, LANE_COUNT, ALGORITHM_NAME));
  } else {
    setState(options.state);
  }

  function nextUint64(): bigint {
    const lane0 = stateLanes[0] ?? 0n;
    const lane1 = stateLanes[1] ?? 0n;
    const lane2 = stateLanes[2] ?? 0n;
    const lane3 = stateLanes[3] ?? 0n;

    const result = (rotateLeft64((lane0 + lane3) & UINT64_MASK, 23n) + lane0) & UINT64_MASK;
    const shifted = (lane1 << 17n) & UINT64_MASK;

    const nextLane2 = lane2 ^ lane0;
    const nextLane3 = lane3 ^ lane1;
    const nextLane1 = lane1 ^ nextLane2;
    const nextLane0 = lane0 ^ nextLane3;

    stateLanes[0] = nextLane0;
    stateLanes[1] = nextLane1;
    stateLanes[2] = nextLane2 ^ shifted;
    stateLanes[3] = rotateLeft64(nextLane3, 45n);

    return result;
  }

  function nextUint32(): number {
    // Upper 32 bits match standard practice for 64-bit xoshiro engines.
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
      return createXoshiro256PlusPlusEngine({ state: getState() });
    },
    fork(): SeededRandomEngine {
      const childSeed = new Uint8Array(SEED_BYTE_LENGTH);
      fillBytes(childSeed);
      if (isAllZeroBytes(childSeed)) {
        childSeed[0] = 1;
      }
      return createXoshiro256PlusPlusEngine({ seed: childSeed });
    },
  };
}
