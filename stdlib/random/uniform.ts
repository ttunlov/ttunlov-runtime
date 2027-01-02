/**
 * Uniform random number, integer, `bigint`, boolean,
 * and byte generation over any {@link RandomEngine}, with default exports
 * backed by an auto-seeded ChaCha12 engine.
 *
 * @module ttunlov:random/uniform
 */

import type { RandomEngine } from "ttunlov:random/types";
import { DEFAULT_CHACHA12_ENGINE } from "ttunlov:random/_internal/defaults";

const FLOAT53_SCALE = 1 / 2 ** 53;
const UINT64_MASK = 0xffff_ffff_ffff_ffffn;

/**
 * Range boundary and step options for {@link UniformRandom.randomFloat} and
 * {@link UniformRandom.randomInteger}.
 *
 * @example
 * ```ts
 * import type { RandomRangeOptions } from "ttunlov:random/uniform";
 *
 * const options: RandomRangeOptions = { step: 2, excludeMaximum: true };
 * ```
 */
export interface RandomRangeOptions {
  /**
   * Positive step increment between valid outputs.
   *
   * @default `undefined`
   */
  readonly step?: number;
  /**
   * When `true`, excludes the `minimum` bound.
   *
   * @default `false`
   */
  readonly excludeMinimum?: boolean;
  /**
   * When `true`, excludes the `maximum` bound.
   *
   * @default `false`
   */
  readonly excludeMaximum?: boolean;
}

/**
 * Range boundary and step options for {@link UniformRandom.randomBigInt}.
 *
 * @example
 * ```ts
 * import type { RandomBigIntRangeOptions } from "ttunlov:random/uniform";
 *
 * const options: RandomBigIntRangeOptions = { step: 10n };
 * ```
 */
export interface RandomBigIntRangeOptions {
  /**
   * Positive `bigint` step increment between valid outputs.
   *
   * @default `undefined`
   */
  readonly step?: bigint;
  /**
   * When `true`, excludes the `minimum` bound.
   *
   * @default `false`
   */
  readonly excludeMinimum?: boolean;
  /**
   * When `true`, excludes the `maximum` bound.
   *
   * @default `false`
   */
  readonly excludeMaximum?: boolean;
}

/**
 * Uniform random value generator bound to a {@link RandomEngine}.
 *
 * @example
 * ```ts
 * import type { UniformRandom } from "ttunlov:random/uniform";
 * import { createChaCha12Engine } from "ttunlov:random/chacha12";
 * import { createUniformRandom } from "ttunlov:random/uniform";
 *
 * const rng: UniformRandom = createUniformRandom(createChaCha12Engine({ seed: 42 }));
 * const roll = rng.randomInteger(1, 6);
 * ```
 */
export interface UniformRandom {
  /** Underlying raw bit engine. */
  readonly engine: Readonly<RandomEngine>;
  /** Uniform float64 in `[0, 1)` with 53-bit precision (`(u64 >> 11) * 2^-53`). */
  random(): number;
  /** Uniform float64 in `[minimum, maximum)` (or stepped `[minimum, maximum]`). */
  randomFloat(minimum: number, maximum: number, options?: RandomRangeOptions): number;
  /** Unbiased uniform integer in `[minimum, maximum]`. */
  randomInteger(minimum: number, maximum: number, options?: RandomRangeOptions): number;
  /** Unbiased uniform `bigint` in `[minimum, maximum]`. */
  randomBigInt(minimum: bigint, maximum: bigint, options?: RandomBigIntRangeOptions): bigint;
  /** Returns `true` with probability `probability` (defaults to `0.5`). */
  randomBoolean(probability?: number): boolean;
  /** Allocates and returns `byteLength` uniform random bytes. */
  randomBytes(byteLength: number): Uint8Array;
  /** Fills `target` (or `[start, end)` byte slice) in-place with uniform random bytes. */
  fillRandomBytes<View extends ArrayBufferView>(target: View, start?: number, end?: number): View;
}

function sampleBigIntBelow(engine: Readonly<RandomEngine>, exclusiveBound: bigint): bigint {
  if (exclusiveBound <= 1n) {
    return 0n;
  }
  const maximumValue = exclusiveBound - 1n;
  let bitCount = 0n;
  let probe = maximumValue;
  while (probe > 0n) {
    bitCount += 1n;
    probe >>= 1n;
  }
  const chunkCount = Number((bitCount + 63n) / 64n);
  const topBits = bitCount % 64n;
  const topMask = topBits === 0n ? UINT64_MASK : (1n << topBits) - 1n;

  while (true) {
    let candidate = 0n;
    for (let index = 0; index < chunkCount; index += 1) {
      let word = engine.nextUint64();
      if (index === chunkCount - 1) {
        word &= topMask;
      }
      candidate |= word << (BigInt(index) * 64n);
    }
    if (candidate < exclusiveBound) {
      return candidate;
    }
  }
}

function sampleRandomBigInt(
  engine: Readonly<RandomEngine>,
  minimum: bigint,
  maximum: bigint,
  options?: RandomBigIntRangeOptions,
): bigint {
  const step = options?.step ?? 1n;
  if (step <= 0n) {
    throw new RangeError("Expected positive bigint step");
  }
  if (minimum > maximum) {
    throw new RangeError(`Expected minimum (${minimum}) <= maximum (${maximum})`);
  }
  const minIndex = options?.excludeMinimum === true ? 1n : 0n;
  let maxIndex = (maximum - minimum) / step;
  if (options?.excludeMaximum === true && minimum + maxIndex * step === maximum) {
    maxIndex -= 1n;
  }
  if (minIndex > maxIndex) {
    throw new RangeError("No integers exist in the specified range");
  }
  const count = maxIndex - minIndex + 1n;
  return minimum + (minIndex + sampleBigIntBelow(engine, count)) * step;
}

function sampleRandomFloat(
  random: () => number,
  randomInteger: (minimum: number, maximum: number, options?: RandomRangeOptions) => number,
  minimum: number,
  maximum: number,
  options?: RandomRangeOptions,
): number {
  if (!Number.isFinite(minimum) || !Number.isFinite(maximum)) {
    throw new RangeError("Expected finite minimum and maximum bounds");
  }
  if (minimum > maximum) {
    throw new RangeError(`Expected minimum (${minimum}) <= maximum (${maximum})`);
  }
  if (options?.step !== undefined) {
    const step = options.step;
    if (!Number.isFinite(step) || step <= 0) {
      throw new RangeError("Expected positive finite step");
    }
    const minIndex = options.excludeMinimum === true ? 1 : 0;
    let maxIndex = Math.floor((maximum - minimum) / step);
    if (options.excludeMaximum === true && minimum + maxIndex * step >= maximum) {
      maxIndex -= 1;
    }
    if (minIndex > maxIndex) {
      throw new RangeError("No stepped values exist in the specified range");
    }
    const chosenIndex = randomInteger(minIndex, maxIndex);
    return minimum + chosenIndex * step;
  }
  if (minimum === maximum) {
    if (options?.excludeMinimum === true || options?.excludeMaximum === true) {
      throw new RangeError("No values exist in an empty open range");
    }
    return minimum;
  }
  const unit = random();
  const candidate = minimum + unit * (maximum - minimum);
  if (options?.excludeMinimum === true && candidate === minimum) {
    return minimum + (maximum - minimum) * FLOAT53_SCALE;
  }
  return candidate >= maximum ? minimum : candidate;
}

/**
 * Creates a {@link UniformRandom} generator bound to `engine`.
 *
 * Defaults to a shared auto-seeded ChaCha12 engine when `engine` is omitted.
 *
 * @param engine Optional {@link RandomEngine} providing raw bits.
 * @returns A {@link UniformRandom} handle.
 *
 * @example
 * ```ts
 * import { createChaCha12Engine } from "ttunlov:random/chacha12";
 * import { createUniformRandom } from "ttunlov:random/uniform";
 *
 * const rng = createUniformRandom(createChaCha12Engine({ seed: 7 }));
 * const die = rng.randomInteger(1, 6);
 * ```
 */
export function createUniformRandom(
  engine: Readonly<RandomEngine> = DEFAULT_CHACHA12_ENGINE,
): UniformRandom {
  function random(): number {
    return Number(engine.nextUint64() >> 11n) * FLOAT53_SCALE;
  }

  function randomBigInt(
    minimum: bigint,
    maximum: bigint,
    options?: RandomBigIntRangeOptions,
  ): bigint {
    return sampleRandomBigInt(engine, minimum, maximum, options);
  }

  function randomInteger(minimum: number, maximum: number, options?: RandomRangeOptions): number {
    if (!Number.isSafeInteger(minimum) || !Number.isSafeInteger(maximum)) {
      throw new RangeError("Expected safe integer minimum and maximum bounds");
    }
    const step = options?.step ?? 1;
    if (!Number.isSafeInteger(step) || step <= 0) {
      throw new RangeError("Expected positive safe integer step");
    }
    return Number(
      randomBigInt(BigInt(minimum), BigInt(maximum), {
        step: BigInt(step),
        ...(options?.excludeMinimum === undefined
          ? {}
          : { excludeMinimum: options.excludeMinimum }),
        ...(options?.excludeMaximum === undefined
          ? {}
          : { excludeMaximum: options.excludeMaximum }),
      }),
    );
  }

  function randomFloat(minimum: number, maximum: number, options?: RandomRangeOptions): number {
    return sampleRandomFloat(random, randomInteger, minimum, maximum, options);
  }

  function randomBoolean(probability = 0.5): boolean {
    if (!Number.isFinite(probability) || probability < 0 || probability > 1) {
      throw new RangeError(`Expected probability in [0, 1], got ${probability}`);
    }
    if (probability === 0) {
      return false;
    }
    if (probability === 1) {
      return true;
    }
    return random() < probability;
  }

  function randomBytes(byteLength: number): Uint8Array {
    if (!Number.isInteger(byteLength) || byteLength < 0) {
      throw new RangeError(`Expected non-negative integer byteLength, got ${byteLength}`);
    }
    const output = new Uint8Array(byteLength);
    engine.fillBytes(output);
    return output;
  }

  function fillRandomBytes<View extends ArrayBufferView>(
    target: View,
    start?: number,
    end?: number,
  ): View {
    if (!ArrayBuffer.isView(target)) {
      throw new TypeError("Expected an ArrayBufferView target");
    }
    const byteView = new Uint8Array(target.buffer, target.byteOffset, target.byteLength);
    const slice =
      start !== undefined || end !== undefined ? byteView.subarray(start, end) : byteView;
    engine.fillBytes(slice);
    return target;
  }

  return {
    engine,
    random,
    randomFloat,
    randomInteger,
    randomBigInt,
    randomBoolean,
    randomBytes,
    fillRandomBytes,
  };
}

const defaultUniformRandom: UniformRandom =
  /* #__PURE__ */ createUniformRandom(DEFAULT_CHACHA12_ENGINE);

/**
 * Returns a uniform float64 in `[0, 1)` using the default ChaCha12 engine.
 *
 * @returns Uniform floating-point number in `[0, 1)`.
 *
 * @example
 * ```ts
 * import { random } from "ttunlov:random/uniform";
 *
 * const value = random();
 * ```
 */
export const random: UniformRandom["random"] = () => defaultUniformRandom.random();

/**
 * Returns a uniform float64 in `[minimum, maximum)` using the default ChaCha12
 * engine.
 *
 * @param minimum Lower range bound.
 * @param maximum Upper range bound.
 * @param options Optional step and endpoint exclusion options.
 * @returns Uniform floating-point number in the configured range.
 *
 * @example
 * ```ts
 * import { randomFloat } from "ttunlov:random/uniform";
 *
 * const temperature = randomFloat(-10, 40);
 * ```
 */
export const randomFloat: UniformRandom["randomFloat"] = (minimum, maximum, options) =>
  defaultUniformRandom.randomFloat(minimum, maximum, options);

/**
 * Returns an unbiased uniform integer in `[minimum, maximum]` using the default
 * ChaCha12 engine.
 *
 * @param minimum Lower range bound.
 * @param maximum Upper range bound.
 * @param options Optional step and endpoint exclusion options.
 * @returns Uniform integer in the configured range.
 *
 * @example
 * ```ts
 * import { randomInteger } from "ttunlov:random/uniform";
 *
 * const die = randomInteger(1, 6);
 * ```
 */
export const randomInteger: UniformRandom["randomInteger"] = (minimum, maximum, options) =>
  defaultUniformRandom.randomInteger(minimum, maximum, options);

/**
 * Returns an unbiased uniform `bigint` in `[minimum, maximum]` using the
 * default ChaCha12 engine.
 *
 * @param minimum Lower range bound.
 * @param maximum Upper range bound.
 * @param options Optional step and endpoint exclusion options.
 * @returns Uniform `bigint` in the configured range.
 *
 * @example
 * ```ts
 * import { randomBigInt } from "ttunlov:random/uniform";
 *
 * const big = randomBigInt(0n, 1_000_000_000_000n);
 * ```
 */
export const randomBigInt: UniformRandom["randomBigInt"] = (minimum, maximum, options) =>
  defaultUniformRandom.randomBigInt(minimum, maximum, options);

/**
 * Returns `true` with probability `probability` (default `0.5`) using the
 * default ChaCha12 engine.
 *
 * @param probability Probability of returning `true` in `[0, 1]`.
 * @returns Boolean sample.
 *
 * @example
 * ```ts
 * import { randomBoolean } from "ttunlov:random/uniform";
 *
 * const heads = randomBoolean(0.5);
 * ```
 */
export const randomBoolean: UniformRandom["randomBoolean"] = (probability) =>
  defaultUniformRandom.randomBoolean(probability);

/**
 * Allocates `byteLength` uniform random bytes using the default ChaCha12
 * engine.
 *
 * @param byteLength Non-negative integer byte count.
 * @returns Fresh `Uint8Array` filled with random bytes.
 *
 * @example
 * ```ts
 * import { randomBytes } from "ttunlov:random/uniform";
 *
 * const bytes = randomBytes(16);
 * ```
 */
export const randomBytes: UniformRandom["randomBytes"] = (byteLength) =>
  defaultUniformRandom.randomBytes(byteLength);

/**
 * Fills `target` (or `[start, end)`) with uniform random bytes using the
 * default ChaCha12 engine.
 *
 * @param target Destination byte buffer.
 * @param start Optional inclusive start byte offset.
 * @param end Optional exclusive end byte offset.
 * @returns The same `target` buffer filled with random bytes.
 *
 * @example
 * ```ts
 * import { fillRandomBytes } from "ttunlov:random/uniform";
 *
 * const buffer = fillRandomBytes(new Uint8Array(16));
 * ```
 */
export const fillRandomBytes: UniformRandom["fillRandomBytes"] = (target, start, end) =>
  defaultUniformRandom.fillRandomBytes(target, start, end);
