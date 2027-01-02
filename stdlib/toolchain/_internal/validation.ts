/**
 * `ttunlov:toolchain/_internal/validation`: Internal string validation helpers
 * shared across `ttunlov:toolchain/*` modules.
 *
 * @module
 * @internal
 */

/**
 * Asserts that `value` is a non-empty, non-whitespace string and returns it.
 *
 * @param value Candidate string value to validate.
 * @param fieldName Dotted field name used in the default `TypeError` message.
 * @param message Optional custom error message overriding the default.
 * @returns The validated `value`.
 * @throws `TypeError` When `value` is not a string or is empty after trimming.
 */
export function assertNonEmptyString(value: string, fieldName: string, message?: string): string {
  if (typeof value !== "string" || value.trim().length === 0) {
    throw new TypeError(message ?? `Field ${fieldName} must be a non-empty string`);
  }
  return value;
}

/**
 * Asserts that `value`, when defined, is a non-empty, non-whitespace string.
 *
 * @param value Optional candidate string value to validate.
 * @param fieldName Dotted field name used in the `TypeError` message.
 * @returns The validated `value` or `undefined`.
 * @throws `TypeError` When `value` is defined and is not a non-empty string after trimming.
 */
export function assertOptionalNonEmptyString(
  value: string | undefined,
  fieldName: string,
): string | undefined {
  if (value !== undefined && (typeof value !== "string" || value.trim().length === 0)) {
    throw new TypeError(`Field ${fieldName} must be a non-empty string when provided`);
  }
  return value;
}
