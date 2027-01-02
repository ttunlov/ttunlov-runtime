/**
 * `ttunlov:random/_internal`: Shared seed normalization, SplitMix64 expansion,
 * and little-endian byte helpers for `ttunlov:random/*` engines. Not part of
 * the public API surface.
 *
 * @module
 * @internal
 */

import type { RandomEngine, SeededEngineOptions, SeededRandomEngine } from "ttunlov:random/types";
import { randomBytes } from "ttunlov:crypto/random";
import { createChaCha12Engine } from "ttunlov:random/chacha12";
import { createCSPRNGEngine } from "ttunlov:random/csprng";

const UINT64_MASK = 0xffff_ffff_ffff_ffffn;
const SPLITMIX64_INCREMENT = 0x9e37_79b9_7f4a_7c15n;
const SPLITMIX64_MULT_1 = 0xbf58_476d_1ce4_e5b9n;
const SPLITMIX64_MULT_2 = 0x94d0_49bb_1331_11ebn;
const FALLBACK_NON_ZERO_SEED_BYTE = 1;

/**
 * Validates that `options` does not specify both `seed` and `state`.
 */
export function assertMutuallyExclusiveOptions(options?: SeededEngineOptions): void {
  if (options?.seed !== undefined && options?.state !== undefined) {
    throw new TypeError("Cannot specify both `seed` and `state` options");
  }
}

/**
 * Returns `true` when every byte in `bytes` is `0`.
 */
export function isAllZeroBytes(bytes: Readonly<Uint8Array>): boolean {
  for (let index = 0; index < bytes.byteLength; index += 1) {
    if (bytes[index] !== 0) {
      return false;
    }
  }
  return true;
}

/**
 * Generates `byteLength` cryptographically random bytes for auto-seeding.
 */
export function autoSeedBytes(byteLength: number): Uint8Array {
  return randomBytes(byteLength);
}

/**
 * Advances a 64-bit SplitMix64 state and returns the mixed 64-bit output and
 * next state (Sebastiano Vigna's recommended seeder for xorshift/xoshiro).
 */
export function splitMix64Step(state: bigint): {
  readonly nextState: bigint;
  readonly output: bigint;
} {
  const nextState = (state + SPLITMIX64_INCREMENT) & UINT64_MASK;
  let mixed = nextState;
  mixed = ((mixed ^ (mixed >> 30n)) * SPLITMIX64_MULT_1) & UINT64_MASK;
  mixed = ((mixed ^ (mixed >> 27n)) * SPLITMIX64_MULT_2) & UINT64_MASK;
  const output = (mixed ^ (mixed >> 31n)) & UINT64_MASK;
  return { nextState, output };
}

/**
 * Normalizes a numeric or byte seed into a 64-bit SplitMix64 starting state.
 */
export function seedInputToSplitMixState(seed: Readonly<Uint8Array> | number | bigint): bigint {
  if (typeof seed === "number") {
    if (!Number.isFinite(seed)) {
      throw new RangeError("Seed number must be finite");
    }
    return BigInt.asUintN(64, BigInt(Math.trunc(seed)));
  }
  if (typeof seed === "bigint") {
    return BigInt.asUintN(64, seed);
  }
  if (!(seed instanceof Uint8Array)) {
    throw new TypeError("Seed must be a Uint8Array, number, or bigint");
  }
  let state = BigInt(seed.byteLength);
  for (let index = 0; index < seed.byteLength; index += 1) {
    const step = splitMix64Step(state ^ BigInt(seed[index] ?? 0));
    state = step.output;
  }
  return state;
}

/**
 * Expands a `SeededEngineOptions.seed` into `laneCount` non-zero 64-bit lanes
 * for linear engines (`Xoshiro256++`, `Xorshift128+`).
 *
 * A full-length `Uint8Array` (`laneCount * 8` bytes) loads directly in
 * little-endian order (rejecting all-zero with `RangeError`). Shorter
 * `Uint8Array`, `number`, or `bigint` seeds are expanded via SplitMix64.
 */
export function resolveLinearSeedLanes(
  seed: Readonly<Uint8Array> | number | bigint | undefined,
  laneCount: number,
  algorithmLabel: string,
): BigUint64Array {
  const expectedByteLength = laneCount * 8;
  const lanes = new BigUint64Array(laneCount);

  if (seed === undefined) {
    const seedBytes = autoSeedBytes(expectedByteLength);
    if (isAllZeroBytes(seedBytes)) {
      seedBytes[0] = FALLBACK_NON_ZERO_SEED_BYTE;
    }
    readUint64LanesLE(seedBytes, lanes);
    return lanes;
  }

  if (seed instanceof Uint8Array) {
    if (seed.byteLength > expectedByteLength) {
      throw new RangeError(
        `${algorithmLabel} seed must be at most ${expectedByteLength} bytes, got ${seed.byteLength}`,
      );
    }
    if (seed.byteLength === expectedByteLength) {
      if (isAllZeroBytes(seed)) {
        throw new RangeError(`${algorithmLabel} state cannot be all zeros`);
      }
      readUint64LanesLE(seed, lanes);
      return lanes;
    }
  }

  let splitMixState = seedInputToSplitMixState(seed);
  let allZero = true;
  for (let index = 0; index < laneCount; index += 1) {
    const step = splitMix64Step(splitMixState);
    splitMixState = step.nextState;
    lanes[index] = step.output;
    if (step.output !== 0n) {
      allZero = false;
    }
  }
  if (allZero) {
    lanes[0] = 1n;
  }
  return lanes;
}

/**
 * Reads `target.length` little-endian `u64` lanes from `bytes` into `target`.
 */
export function readUint64LanesLE<Target extends BigUint64Array>(
  bytes: Readonly<Uint8Array>,
  target: Target,
): Target {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  for (let index = 0; index < target.length; index += 1) {
    target[index] = view.getBigUint64(index * 8, true);
  }
  return target;
}

/**
 * Writes `lanes` in little-endian order into a fresh `Uint8Array<ArrayBuffer>`.
 */
export function writeUint64LanesLE(lanes: Readonly<BigUint64Array>): Uint8Array {
  const output = new Uint8Array(lanes.length * 8);
  const view = new DataView(output.buffer);
  for (let index = 0; index < lanes.length; index += 1) {
    view.setBigUint64(index * 8, lanes[index] ?? 0n, true);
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
  const view = new DataView(target.buffer, target.byteOffset, target.byteLength);
  while (offset + 8 <= target.byteLength) {
    view.setBigUint64(offset, nextUint64(), true);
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

let cachedDefaultChaCha12Engine: SeededRandomEngine | null = null;

function getDefaultChaCha12Engine(): SeededRandomEngine {
  cachedDefaultChaCha12Engine ??= createChaCha12Engine();
  return cachedDefaultChaCha12Engine;
}

/**
 * Lazily auto-seeded default ChaCha12 engine shared by top-level exports across
 * `ttunlov:random/*`.
 */
export const DEFAULT_CHACHA12_ENGINE: SeededRandomEngine = /* #__PURE__ */ {
  algorithm: "chacha12",
  seedByteLength: 32,
  stateByteLength: 112,
  nextUint32(): number {
    return getDefaultChaCha12Engine().nextUint32();
  },
  nextUint64(): bigint {
    return getDefaultChaCha12Engine().nextUint64();
  },
  // oxlint-disable-next-line typescript/prefer-readonly-parameter-types -- fills caller-supplied buffer in place
  fillBytes(target: Uint8Array): Uint8Array {
    return getDefaultChaCha12Engine().fillBytes(target);
  },
  getState(): Uint8Array {
    return getDefaultChaCha12Engine().getState();
  },
  setState(state: Readonly<Uint8Array>): void {
    getDefaultChaCha12Engine().setState(state);
  },
  clone(): SeededRandomEngine {
    return getDefaultChaCha12Engine().clone();
  },
  fork(): SeededRandomEngine {
    return getDefaultChaCha12Engine().fork();
  },
};

let cachedDefaultCSPRNGEngine: RandomEngine | null = null;

function getDefaultCSPRNGEngine(): RandomEngine {
  cachedDefaultCSPRNGEngine ??= createCSPRNGEngine();
  return cachedDefaultCSPRNGEngine;
}

/**
 * Lazily initialized default OS CSPRNG engine for `ttunlov:random/*`.
 */
export const DEFAULT_CSPRNG_ENGINE: RandomEngine = /* #__PURE__ */ {
  algorithm: "csprng",
  nextUint32(): number {
    return getDefaultCSPRNGEngine().nextUint32();
  },
  nextUint64(): bigint {
    return getDefaultCSPRNGEngine().nextUint64();
  },
  // oxlint-disable-next-line typescript/prefer-readonly-parameter-types -- fills caller-supplied buffer in place
  fillBytes(target: Uint8Array): Uint8Array {
    return getDefaultCSPRNGEngine().fillBytes(target);
  },
};
