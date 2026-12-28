/**
 * `ttunlov:math/clamp`: Numeric range clamping and fixed-width integer clamping
 * helpers. Pure TypeScript with zero host dependencies.
 */

const INT8_MINIMUM = -128;
const INT8_MAXIMUM = 127;
const INT16_MINIMUM = -32_768;
const INT16_MAXIMUM = 32_767;
const INT32_MINIMUM = -2_147_483_648;
const INT32_MAXIMUM = 2_147_483_647;
const UINT8_MINIMUM = 0;
const UINT8_MAXIMUM = 255;
const UINT16_MINIMUM = 0;
const UINT16_MAXIMUM = 65_535;
const UINT32_MINIMUM = 0;
const UINT32_MAXIMUM = 4_294_967_295;

function clampRoundedInteger(value: number, minimum: number, maximum: number): number {
  if (!Number.isFinite(value)) {
    return 0;
  }
  return clamp(Math.round(value), minimum, maximum);
}

/**
 * Clamps `value` to the inclusive interval `[minimum, maximum]`.
 *
 * Returns `Number.NaN` when `value` is `NaN`, and throws a `RangeError` when
 * `minimum > maximum`.
 *
 * @param value Numeric value to clamp.
 * @param minimum Lower inclusive bound.
 * @param maximum Upper inclusive bound.
 * @returns Clamped value within `[minimum, maximum]`, or `NaN` if `value` is `NaN`.
 *
 * @example
 * ```ts
 * import { clamp } from "ttunlov:math/clamp";
 *
 * const bounded = clamp(15, 0, 10); // 10
 * ```
 */
export function clamp(value: number, minimum: number, maximum: number): number {
  if (minimum > maximum) {
    throw new RangeError(
      `Expected minimum (${minimum}) to be less than or equal to maximum (${maximum})`,
    );
  }
  if (Number.isNaN(value)) {
    return Number.NaN;
  }
  if (value < minimum) {
    return minimum;
  }
  if (value > maximum) {
    return maximum;
  }
  return value;
}

/**
 * Rounds `value` to the nearest integer and clamps it to the signed 8-bit
 * integer range `[-128, 127]`. Non-finite inputs return `0`.
 *
 * @param value Numeric value to round and clamp.
 * @returns Signed 8-bit integer within `[-128, 127]`.
 *
 * @example
 * ```ts
 * import { clampInt8 } from "ttunlov:math/clamp";
 *
 * const result = clampInt8(200); // 127
 * ```
 */
export function clampInt8(value: number): number {
  return clampRoundedInteger(value, INT8_MINIMUM, INT8_MAXIMUM);
}

/**
 * Rounds `value` to the nearest integer and clamps it to the signed 16-bit
 * integer range `[-32768, 32767]`. Non-finite inputs return `0`.
 *
 * @param value Numeric value to round and clamp.
 * @returns Signed 16-bit integer within `[-32768, 32767]`.
 *
 * @example
 * ```ts
 * import { clampInt16 } from "ttunlov:math/clamp";
 *
 * const result = clampInt16(-40000); // -32768
 * ```
 */
export function clampInt16(value: number): number {
  return clampRoundedInteger(value, INT16_MINIMUM, INT16_MAXIMUM);
}

/**
 * Rounds `value` to the nearest integer and clamps it to the signed 32-bit
 * integer range `[-2147483648, 2147483647]`. Non-finite inputs return `0`.
 *
 * @param value Numeric value to round and clamp.
 * @returns Signed 32-bit integer within `[-2147483648, 2147483647]`.
 *
 * @example
 * ```ts
 * import { clampInt32 } from "ttunlov:math/clamp";
 *
 * const result = clampInt32(3_000_000_000); // 2147483647
 * ```
 */
export function clampInt32(value: number): number {
  return clampRoundedInteger(value, INT32_MINIMUM, INT32_MAXIMUM);
}

/**
 * Rounds `value` to the nearest integer and clamps it to the unsigned 8-bit
 * integer range `[0, 255]`. Non-finite inputs return `0`.
 *
 * @param value Numeric value to round and clamp.
 * @returns Unsigned 8-bit integer within `[0, 255]`.
 *
 * @example
 * ```ts
 * import { clampUint8 } from "ttunlov:math/clamp";
 *
 * const result = clampUint8(300.4); // 255
 * ```
 */
export function clampUint8(value: number): number {
  return clampRoundedInteger(value, UINT8_MINIMUM, UINT8_MAXIMUM);
}

/**
 * Rounds `value` to the nearest integer and clamps it to the unsigned 16-bit
 * integer range `[0, 65535]`. Non-finite inputs return `0`.
 *
 * @param value Numeric value to round and clamp.
 * @returns Unsigned 16-bit integer within `[0, 65535]`.
 *
 * @example
 * ```ts
 * import { clampUint16 } from "ttunlov:math/clamp";
 *
 * const result = clampUint16(-5); // 0
 * ```
 */
export function clampUint16(value: number): number {
  return clampRoundedInteger(value, UINT16_MINIMUM, UINT16_MAXIMUM);
}

/**
 * Rounds `value` to the nearest integer and clamps it to the unsigned 32-bit
 * integer range `[0, 4294967295]`. Non-finite inputs return `0`.
 *
 * @param value Numeric value to round and clamp.
 * @returns Unsigned 32-bit integer within `[0, 4294967295]`.
 *
 * @example
 * ```ts
 * import { clampUint32 } from "ttunlov:math/clamp";
 *
 * const result = clampUint32(5_000_000_000); // 4294967295
 * ```
 */
export function clampUint32(value: number): number {
  return clampRoundedInteger(value, UINT32_MINIMUM, UINT32_MAXIMUM);
}
