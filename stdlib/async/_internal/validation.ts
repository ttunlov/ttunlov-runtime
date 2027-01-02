/**
 * `ttunlov:async/_internal/validation`: Shared validation, array removal, and
 * error construction helpers for `ttunlov:async/*` modules.
 *
 * @module
 * @internal
 */

/**
 * Validates that an optional duration in milliseconds is a finite non-negative number.
 *
 * @param name Parameter name included in the thrown `RangeError` message.
 * @param value Optional duration value in milliseconds.
 * @throws `RangeError` when `value` is defined and not a finite non-negative number.
 */
export function validateNonNegativeMilliseconds(name: string, value: number | undefined): void {
  if (value === undefined) {
    return;
  }
  if (typeof value !== "number" || !Number.isFinite(value) || value < 0) {
    throw new RangeError(`${name} must be a finite non-negative number`);
  }
}

/**
 * Validates that `value` is a finite integer greater than or equal to `1`.
 *
 * @param name Parameter name included in the thrown `RangeError` message.
 * @param value Numeric value to validate.
 * @returns The validated positive integer.
 * @throws `RangeError` when `value` is not a positive integer.
 */
export function validatePositiveInteger(name: string, value: number): number {
  if (typeof value !== "number" || !Number.isInteger(value) || value < 1) {
    throw new RangeError(`${name} must be a positive integer`);
  }
  return value;
}

/**
 * Validates an optional positive integer, defaulting to `Number.POSITIVE_INFINITY`
 * when omitted.
 *
 * @param name Parameter name included in the thrown `RangeError` message.
 * @param value Optional positive integer limit.
 * @returns The validated positive integer, or `Number.POSITIVE_INFINITY` when `value` is `undefined`.
 * @throws `RangeError` when `value` is defined and not a positive integer.
 */
export function validateOptionalPositiveInteger(name: string, value: number | undefined): number {
  if (value === undefined) {
    return Number.POSITIVE_INFINITY;
  }
  return validatePositiveInteger(name, value);
}

/**
 * Removes the first occurrence of `target` from `items` in place.
 *
 * @param items Mutable array to modify.
 * @param target Element reference to remove.
 * @returns `true` if `target` was removed, or `false` when it was not present.
 */
// oxlint-disable-next-line typescript/prefer-readonly-parameter-types -- removes target from caller-owned array in place without allocation
export function removeItem<Item>(items: Item[], target: Item): boolean {
  const itemIndex = items.indexOf(target);
  if (itemIndex === -1) {
    return false;
  }
  items.splice(itemIndex, 1);
  return true;
}

/**
 * Constructs a `DOMException` with `name`, falling back to a named `Error`
 * when `DOMException` is unavailable.
 *
 * @param message Human-readable error message.
 * @param name Error name such as `"AbortError"` or `"TimeoutError"`.
 * @returns A `DOMException` or named `Error` instance.
 */
export function createNamedDOMError(message: string, name: string): Error {
  if (typeof DOMException === "function") {
    return new DOMException(message, name);
  }
  const error = new Error(message);
  error.name = name;
  return error;
}
