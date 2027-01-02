/**
 * Creates reproducible, serializable, and forkable
 * ChaCha12 pseudorandom number generator engines.
 *
 * @module ttunlov:random/chacha12
 */

import type { SeededEngineOptions, SeededRandomEngine } from "ttunlov:random/types";
import { BYTE_ORDERS, readUint32, writeBigUint64, writeUint32 } from "ttunlov:encoding/binary";
import { assertMutuallyExclusiveOptions, autoSeedBytes } from "ttunlov:random/_internal/seeding";

const ALGORITHM_NAME = "chacha12";
const SEED_BYTE_LENGTH = 32;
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

function quarterRound<Words extends Uint32Array>(
  working: Words,
  indexA: number,
  indexB: number,
  indexC: number,
  indexD: number,
): Words {
  let wordA = working[indexA] ?? 0;
  let wordB = working[indexB] ?? 0;
  let wordC = working[indexC] ?? 0;
  let wordD = working[indexD] ?? 0;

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
  return working;
}

function normalizeChaChaSeed(seed: Readonly<Uint8Array> | number | bigint | undefined): Uint8Array {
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
    writeBigUint64(normalized, SEED_BYTE_LENGTH - 8, integerSeed, BYTE_ORDERS.bigEndian);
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

interface ChaCha12State {
  readonly keyWords: Uint32Array;
  readonly blockWords: Uint32Array;
  readonly workingWords: Uint32Array;
  counterLow: number;
  counterHigh: number;
  wordIndex: number;
}

interface ReadonlyChaCha12State {
  readonly keyWords: Readonly<Uint32Array>;
  readonly blockWords: Readonly<Uint32Array>;
  readonly counterLow: number;
  readonly counterHigh: number;
  readonly wordIndex: number;
}

function refillChaChaBlock<State extends ChaCha12State>(state: State): State {
  const { keyWords, blockWords, workingWords } = state;
  workingWords[0] = CHACHA_CONSTANT_0;
  workingWords[1] = CHACHA_CONSTANT_1;
  workingWords[2] = CHACHA_CONSTANT_2;
  workingWords[3] = CHACHA_CONSTANT_3;
  for (let index = 0; index < 8; index += 1) {
    workingWords[4 + index] = keyWords[index] ?? 0;
  }
  workingWords[12] = state.counterLow;
  workingWords[13] = state.counterHigh;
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

  blockWords[0] = ((workingWords[0] ?? 0) + CHACHA_CONSTANT_0) >>> 0;
  blockWords[1] = ((workingWords[1] ?? 0) + CHACHA_CONSTANT_1) >>> 0;
  blockWords[2] = ((workingWords[2] ?? 0) + CHACHA_CONSTANT_2) >>> 0;
  blockWords[3] = ((workingWords[3] ?? 0) + CHACHA_CONSTANT_3) >>> 0;
  for (let index = 0; index < 8; index += 1) {
    blockWords[4 + index] = ((workingWords[4 + index] ?? 0) + (keyWords[index] ?? 0)) >>> 0;
  }
  blockWords[12] = ((workingWords[12] ?? 0) + state.counterLow) >>> 0;
  blockWords[13] = ((workingWords[13] ?? 0) + state.counterHigh) >>> 0;
  blockWords[14] = workingWords[14] ?? 0;
  blockWords[15] = workingWords[15] ?? 0;

  state.counterLow = (state.counterLow + 1) >>> 0;
  if (state.counterLow === 0) {
    state.counterHigh = (state.counterHigh + 1) >>> 0;
  }
  state.wordIndex = 0;
  return state;
}

function serializeChaChaState(state: ReadonlyChaCha12State): Uint8Array {
  const bytes = new Uint8Array(STATE_BYTE_LENGTH);
  for (let index = 0; index < BLOCK_WORD_COUNT; index += 1) {
    writeUint32(bytes, index * 4, state.blockWords[index] ?? 0, BYTE_ORDERS.littleEndian);
  }
  for (let index = 0; index < 8; index += 1) {
    writeUint32(
      bytes,
      STATE_KEY_OFFSET + index * 4,
      state.keyWords[index] ?? 0,
      BYTE_ORDERS.littleEndian,
    );
  }
  writeUint32(bytes, STATE_COUNTER_LOW_OFFSET, state.counterLow, BYTE_ORDERS.littleEndian);
  writeUint32(bytes, STATE_COUNTER_HIGH_OFFSET, state.counterHigh, BYTE_ORDERS.littleEndian);
  writeUint32(bytes, STATE_WORD_INDEX_OFFSET, state.wordIndex, BYTE_ORDERS.littleEndian);
  return bytes;
}

function restoreChaChaState<State extends ChaCha12State>(
  state: State,
  bytes: Readonly<Uint8Array>,
): State {
  if (!(bytes instanceof Uint8Array)) {
    throw new TypeError("ChaCha12 state must be a Uint8Array");
  }
  if (bytes.byteLength !== STATE_BYTE_LENGTH) {
    throw new RangeError(
      `ChaCha12 state must be ${STATE_BYTE_LENGTH} bytes, got ${bytes.byteLength}`,
    );
  }
  const restoredWordIndex = readUint32(bytes, STATE_WORD_INDEX_OFFSET, BYTE_ORDERS.littleEndian);
  if (restoredWordIndex > BLOCK_WORD_COUNT) {
    throw new RangeError(`ChaCha12 state word index out of range: ${restoredWordIndex}`);
  }
  for (let index = 0; index < BLOCK_WORD_COUNT; index += 1) {
    state.blockWords[index] = readUint32(bytes, index * 4, BYTE_ORDERS.littleEndian);
  }
  for (let index = 0; index < 8; index += 1) {
    state.keyWords[index] = readUint32(
      bytes,
      STATE_KEY_OFFSET + index * 4,
      BYTE_ORDERS.littleEndian,
    );
  }
  state.counterLow = readUint32(bytes, STATE_COUNTER_LOW_OFFSET, BYTE_ORDERS.littleEndian);
  state.counterHigh = readUint32(bytes, STATE_COUNTER_HIGH_OFFSET, BYTE_ORDERS.littleEndian);
  state.wordIndex = restoredWordIndex;
  return state;
}

/**
 * Creates a reproducible, serializable, and forkable ChaCha12 pseudorandom
 * number generator engine.
 *
 * Uses the 12-round ChaCha block function (6 column and diagonal double-rounds)
 * with a 256-bit key, 64-bit block counter, and zero stream nonce.
 *
 * @param options Optional `seed` (`Uint8Array`, `number`, or `bigint`) or exact 112-byte `state`.
 * @returns A {@link SeededRandomEngine} using ChaCha12.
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

  const state: ChaCha12State = {
    keyWords: new Uint32Array(8),
    blockWords: new Uint32Array(BLOCK_WORD_COUNT),
    workingWords: new Uint32Array(BLOCK_WORD_COUNT),
    counterLow: 0,
    counterHigh: 0,
    wordIndex: BLOCK_WORD_COUNT,
  };

  function loadKeyBytes(keyBytes: Readonly<Uint8Array>): void {
    for (let index = 0; index < 8; index += 1) {
      state.keyWords[index] = readUint32(keyBytes, index * 4, BYTE_ORDERS.littleEndian);
    }
  }

  function nextUint32(): number {
    if (state.wordIndex >= BLOCK_WORD_COUNT) {
      refillChaChaBlock(state);
    }
    const word = state.blockWords[state.wordIndex] ?? 0;
    state.wordIndex += 1;
    return word;
  }

  function nextUint64(): bigint {
    const low = BigInt(nextUint32());
    const high = BigInt(nextUint32());
    return low | (high << 32n);
  }

  // oxlint-disable-next-line typescript/prefer-readonly-parameter-types -- fills caller-supplied buffer in place
  function fillBytes(target: Uint8Array): Uint8Array {
    let offset = 0;
    while (offset + 4 <= target.byteLength) {
      writeUint32(target, offset, nextUint32(), BYTE_ORDERS.littleEndian);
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

  function getState(): Uint8Array {
    return serializeChaChaState(state);
  }

  function setState(nextStateBytes: Readonly<Uint8Array>): void {
    restoreChaChaState(state, nextStateBytes);
  }

  if (options?.state === undefined) {
    const seedBytes = normalizeChaChaSeed(options?.seed);
    loadKeyBytes(seedBytes);
    state.blockWords.fill(0);
    state.counterLow = 0;
    state.counterHigh = 0;
    state.wordIndex = BLOCK_WORD_COUNT;
  } else {
    setState(options.state);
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

  return engine;
}
