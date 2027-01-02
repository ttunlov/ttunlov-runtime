/**
 * Shared interfaces for pluggable raw random engines
 * and reproducible seeded PRNG engines across `ttunlov:random/*`.
 *
 * @module ttunlov:random/types
 */

/**
 * Minimal raw bit-producing random engine. Implemented by seeded PRNG engines,
 * CSPRNG engines, or custom user-defined engines.
 *
 * @example
 * ```ts
 * import type { RandomEngine } from "ttunlov:random/types";
 * import { createChaCha12Engine } from "ttunlov:random/chacha12";
 *
 * const engine: RandomEngine = createChaCha12Engine({ seed: 42 });
 * const word = engine.nextUint32();
 * ```
 */
export interface RandomEngine {
  /** Canonical algorithm identifier (for example, `"chacha12"`). */
  readonly algorithm: string;
  /**
   * Returns a uniform unsigned 32-bit integer in `[0, 2^32 - 1]`.
   *
   * @returns Unsigned 32-bit integer.
   */
  nextUint32(): number;
  /**
   * Returns a uniform unsigned 64-bit `bigint` in `[0n, 2^64 - 1n]`.
   *
   * @returns Unsigned 64-bit `bigint`.
   */
  nextUint64(): bigint;
  /**
   * Fills `target` in-place with uniform random bytes.
   *
   * @param target Destination byte buffer.
   * @returns The same `target` buffer filled with random bytes.
   */
  // oxlint-disable-next-line typescript/prefer-readonly-parameter-types -- fills caller-supplied buffer in place
  fillBytes(target: Uint8Array): Uint8Array;
}

/**
 * Reproducible, serializable, and forkable seeded PRNG engine.
 *
 * @example
 * ```ts
 * import type { SeededRandomEngine } from "ttunlov:random/types";
 * import { createXoshiro256PlusPlusEngine } from "ttunlov:random/xoshiro256plusplus";
 *
 * const parent: SeededRandomEngine = createXoshiro256PlusPlusEngine({ seed: 1 });
 * const child = parent.fork();
 * const snapshot = child.getState();
 * ```
 */
export interface SeededRandomEngine extends RandomEngine {
  /** Native seed size in bytes. */
  readonly seedByteLength: number;
  /** Serialized state size in bytes. */
  readonly stateByteLength: number;
  /**
   * Returns a fresh copy of the engine's serialized internal state.
   *
   * @returns Serialized state buffer of length {@link stateByteLength}.
   */
  getState(): Uint8Array;
  /**
   * Replaces internal state from a previously captured state buffer.
   *
   * @param state Serialized state buffer of length {@link stateByteLength}.
   * @throws `RangeError` When `state` has an invalid length or invalid state value.
   * @throws `TypeError` When `state` is not a `Uint8Array`.
   */
  setState(state: Readonly<Uint8Array>): void;
  /**
   * Returns an independent copy of this engine at its exact current state.
   *
   * @returns Cloned {@link SeededRandomEngine}.
   */
  clone(): SeededRandomEngine;
  /**
   * Advances this engine to derive a fresh full-entropy seed and returns a new
   * independent engine of the same algorithm initialized with that seed.
   *
   * @returns Forked {@link SeededRandomEngine}.
   */
  fork(): SeededRandomEngine;
}

/**
 * Configuration options for constructing a seeded PRNG engine.
 *
 * @example
 * ```ts
 * import type { SeededEngineOptions } from "ttunlov:random/types";
 *
 * const options: SeededEngineOptions = { seed: 42 };
 * ```
 */
export interface SeededEngineOptions {
  /**
   * Initial seed. When both `seed` and `state` are omitted, auto-seeds from
   * `crypto.getRandomValues`. Mutually exclusive with `state`.
   *
   * @default auto-seeded
   */
  readonly seed?: Readonly<Uint8Array> | number | bigint;
  /**
   * Exact serialized state buffer from {@link SeededRandomEngine.getState}.
   * Mutually exclusive with `seed`.
   *
   * @default `undefined`
   */
  readonly state?: Readonly<Uint8Array>;
}
