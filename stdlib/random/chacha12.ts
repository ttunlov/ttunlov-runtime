/**
 * `ttunlov:random/chacha12`: Pure-TypeScript ChaCha12 seeded PRNG engine
 * matching the ChaCha stream cipher layout and Rust's
 * `rand_chacha::ChaCha12Rng` bit stream.
 */

import type { SeededEngineOptions, SeededRandomEngine } from "ttunlov:random/types";
import { assertMutuallyExclusiveOptions, autoSeedBytes } from "ttunlov:random/_internal";

const ALGORITHM_NAME = "chacha12";
const SEED_BYTE_LENGTH = 32;
const BLOCK_BYTE_LENGTH = 64;
const BLOCK_WORD_COUNT = 16;
const STATE_BYTE_LENGTH = 112;
const DOUBLE_ROUND_COUNT = 6;

// Little-endian ASCII constants for "expand 32-byte k".
const CHACHA_CONSTANT_0 = 0x6170_7865;
const CHACHA_CONSTANT_1 = 0x3320_646e;
const CHACHA_CONSTANT_2 = 0x7962_2d32;
const CHACHA_CONSTANT_3 = 0x6b20_6574;

const STATE_KEY_OFFSET = 64;
const STATE_COUNTER_LOW_OFFSET = 96;
const STATE_COUNTER_HIGH_OFFSET = 100;
const STATE_WORD_INDEX_OFFSET = 104;

function rotateLeft32(value: number, shiftBits: number): number {
  return ((value << shiftBits) | (value >>> (32 - shiftBits))) >>> 0;
}

function quarterRound(
  working: Uint32Array,
  indexA: number,
  indexB: number,
  indexC: number,
  indexD: number,
): void {
  let wordA = working[indexA]!;
  let wordB = working[indexB]!;
  let wordC = working[indexC]!;
  let wordD = working[indexD]!;

  wordA = (wordA + wordB) >>> 0;
  wordD = rotateLeft32(wordD ^ wordA, 16);
  wordC = (wordC + wordD) >>> 0;
  wordB = rotateLeft32(wordB ^ wordC, 12);

  wordA = (wordA + wordB) >>> 0;
  wordD = rotateLeft32(wordD ^ wordA, 8);
  wordC = (wordC + wordD) >>> 0;
  wordB = rotateLeft32(wordB ^ wordC, 7);

  working[indexA] = wordA;
  working[indexB] = wordB;
  working[indexC] = wordC;
  working[indexD] = wordD;
}

function normalizeChaChaSeed(
  seed: Uint8Array | number | bigint | undefined,
): Uint8Array<ArrayBuffer> {
  if (seed === undefined) {
    return autoSeedBytes(SEED_BYTE_LENGTH);
  }
  const normalized = new Uint8Array(SEED_BYTE_LENGTH);
  if (seed instanceof Uint8Array) {
    if (seed.byteLength > SEED_BYTE_LENGTH) {
      throw new RangeError(
        `ChaCha12 seed must be at most ${SEED_BYTE_LENGTH} bytes, got ${seed.byteLength}`,
      );
    }
    normalized.set(seed, SEED_BYTE_LENGTH - seed.byteLength);
    return normalized;
  }
  if (typeof seed === "number") {
    if (!Number.isFinite(seed)) {
      throw new RangeError("ChaCha12 seed number must be finite");
    }
    const integerSeed = BigInt.asUintN(64, BigInt(Math.trunc(seed)));
    const view = new DataView(normalized.buffer);
    view.setBigUint64(SEED_BYTE_LENGTH - 8, integerSeed, false);
    return normalized;
  }
  if (typeof seed === "bigint") {
    let remaining = BigInt.asUintN(256, seed);
    for (let index = SEED_BYTE_LENGTH - 1; index >= 0 && remaining > 0n; index -= 1) {
      normalized[index] = Number(remaining & 0xffn);
      remaining >>= 8n;
    }
    return normalized;
  }
  throw new TypeError("ChaCha12 seed must be a Uint8Array, number, or bigint");
}

/**
 * Creates a reproducible, serializable, and forkable ChaCha12 PRNG engine.
 *
 * Uses the 12-round ChaCha block function (6 column/diagonal double-rounds)
 * with a 256-bit key, 64-bit block counter, and zero stream nonce, matching
 * `rand_chacha::ChaCha12Rng`.
 *
 * @param options Optional `seed` (`Uint8Array`, `number`, or `bigint`) or exact 112-byte `state`.
 * @returns A {@link SeededRandomEngine} powered by ChaCha12.
 * @throws `RangeError` When `seed` exceeds 32 bytes, `seed` is non-finite, or `state` is not 112 bytes.
 * @throws `TypeError` When both `seed` and `state` are provided or arguments have invalid types.
 *
 * @example
 * ```ts
 * import { createChaCha12Engine } from "ttunlov:random/chacha12";
 *
 * const engine = createChaCha12Engine({ seed: 42 });
 * const value = engine.nextUint64();
 * const child = engine.fork();
 * ```
 */
export function createChaCha12Engine(options?: SeededEngineOptions): SeededRandomEngine {
  assertMutuallyExclusiveOptions(options);

  const keyWords = new Uint32Array(8);
  const blockWords = new Uint32Array(BLOCK_WORD_COUNT);
  const workingWords = new Uint32Array(BLOCK_WORD_COUNT);
  let counterLow = 0;
  let counterHigh = 0;
  let wordIndex = BLOCK_WORD_COUNT;

  function loadKeyBytes(keyBytes: Uint8Array): void {
    const view = new DataView(keyBytes.buffer, keyBytes.byteOffset, keyBytes.byteLength);
    for (let index = 0; index < 8; index += 1) {
      keyWords[index] = view.getUint32(index * 4, true);
    }
  }

  function refillBlock(): void {
    workingWords[0] = CHACHA_CONSTANT_0;
    workingWords[1] = CHACHA_CONSTANT_1;
    workingWords[2] = CHACHA_CONSTANT_2;
    workingWords[3] = CHACHA_CONSTANT_3;
    for (let index = 0; index < 8; index += 1) {
      workingWords[4 + index] = keyWords[index]!;
    }
    workingWords[12] = counterLow;
    workingWords[13] = counterHigh;
    workingWords[14] = 0;
    workingWords[15] = 0;

    for (let round = 0; round < DOUBLE_ROUND_COUNT; round += 1) {
      quarterRound(workingWords, 0, 4, 8, 12);
      quarterRound(workingWords, 1, 5, 9, 13);
      quarterRound(workingWords, 2, 6, 10, 14);
      quarterRound(workingWords, 3, 7, 11, 15);

      quarterRound(workingWords, 0, 5, 10, 15);
      quarterRound(workingWords, 1, 6, 11, 12);
      quarterRound(workingWords, 2, 7, 8, 13);
      quarterRound(workingWords, 3, 4, 9, 14);
    }

    blockWords[0] = (workingWords[0]! + CHACHA_CONSTANT_0) >>> 0;
    blockWords[1] = (workingWords[1]! + CHACHA_CONSTANT_1) >>> 0;
    blockWords[2] = (workingWords[2]! + CHACHA_CONSTANT_2) >>> 0;
    blockWords[3] = (workingWords[3]! + CHACHA_CONSTANT_3) >>> 0;
    for (let index = 0; index < 8; index += 1) {
      blockWords[4 + index] = (workingWords[4 + index]! + keyWords[index]!) >>> 0;
    }
    blockWords[12] = (workingWords[12]! + counterLow) >>> 0;
    blockWords[13] = (workingWords[13]! + counterHigh) >>> 0;
    blockWords[14] = workingWords[14]!;
    blockWords[15] = workingWords[15]!;

    counterLow = (counterLow + 1) >>> 0;
    if (counterLow === 0) {
      counterHigh = (counterHigh + 1) >>> 0;
    }
    wordIndex = 0;
  }

  function nextUint32(): number {
    if (wordIndex >= BLOCK_WORD_COUNT) {
      refillBlock();
    }
    const word = blockWords[wordIndex]!;
    wordIndex += 1;
    return word;
  }

  function nextUint64(): bigint {
    const low = BigInt(nextUint32());
    const high = BigInt(nextUint32());
    return low | (high << 32n);
  }

  function fillBytes(target: Uint8Array): Uint8Array {
    let offset = 0;
    const view = new DataView(target.buffer, target.byteOffset, target.byteLength);
    while (offset + 4 <= target.byteLength) {
      view.setUint32(offset, nextUint32(), true);
      offset += 4;
    }
    if (offset < target.byteLength) {
      let remainingWord = nextUint32();
      while (offset < target.byteLength) {
        target[offset] = remainingWord & 0xff;
        remainingWord >>>= 8;
        offset += 1;
      }
    }
    return target;
  }

  function getState(): Uint8Array<ArrayBuffer> {
    const state = new Uint8Array(STATE_BYTE_LENGTH);
    const view = new DataView(state.buffer);
    for (let index = 0; index < BLOCK_WORD_COUNT; index += 1) {
      view.setUint32(index * 4, blockWords[index]!, true);
    }
    for (let index = 0; index < 8; index += 1) {
      view.setUint32(STATE_KEY_OFFSET + index * 4, keyWords[index]!, true);
    }
    view.setUint32(STATE_COUNTER_LOW_OFFSET, counterLow, true);
    view.setUint32(STATE_COUNTER_HIGH_OFFSET, counterHigh, true);
    view.setUint32(STATE_WORD_INDEX_OFFSET, wordIndex, true);
    return state;
  }

  function setState(state: Uint8Array): void {
    if (!(state instanceof Uint8Array)) {
      throw new TypeError("ChaCha12 state must be a Uint8Array");
    }
    if (state.byteLength !== STATE_BYTE_LENGTH) {
      throw new RangeError(
        `ChaCha12 state must be ${STATE_BYTE_LENGTH} bytes, got ${state.byteLength}`,
      );
    }
    const view = new DataView(state.buffer, state.byteOffset, state.byteLength);
    const restoredWordIndex = view.getUint32(STATE_WORD_INDEX_OFFSET, true);
    if (restoredWordIndex > BLOCK_WORD_COUNT) {
      throw new RangeError(`ChaCha12 state word index out of range: ${restoredWordIndex}`);
    }
    for (let index = 0; index < BLOCK_WORD_COUNT; index += 1) {
      blockWords[index] = view.getUint32(index * 4, true);
    }
    for (let index = 0; index < 8; index += 1) {
      keyWords[index] = view.getUint32(STATE_KEY_OFFSET + index * 4, true);
    }
    counterLow = view.getUint32(STATE_COUNTER_LOW_OFFSET, true);
    counterHigh = view.getUint32(STATE_COUNTER_HIGH_OFFSET, true);
    wordIndex = restoredWordIndex;
  }

  if (options?.state !== undefined) {
    setState(options.state);
  } else {
    const seedBytes = normalizeChaChaSeed(options?.seed);
    loadKeyBytes(seedBytes);
    blockWords.fill(0);
    counterLow = 0;
    counterHigh = 0;
    wordIndex = BLOCK_WORD_COUNT;
  }

  const engine: SeededRandomEngine = {
    algorithm: ALGORITHM_NAME,
    seedByteLength: SEED_BYTE_LENGTH,
    stateByteLength: STATE_BYTE_LENGTH,
    nextUint32,
    nextUint64,
    fillBytes,
    getState,
    setState,
    clone(): SeededRandomEngine {
      return createChaCha12Engine({ state: getState() });
    },
    fork(): SeededRandomEngine {
      const childSeed = new Uint8Array(SEED_BYTE_LENGTH);
      fillBytes(childSeed);
      return createChaCha12Engine({ seed: childSeed });
    },
  };

  // Keep BLOCK_BYTE_LENGTH referenced for clarity alongside STATE_KEY_OFFSET.
  void BLOCK_BYTE_LENGTH;
  return engine;
}
