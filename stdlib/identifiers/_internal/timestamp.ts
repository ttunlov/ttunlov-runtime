/**
 * `ttunlov:identifiers/_internal/timestamp`: Shared timestamp normalization
 * helper for `ttunlov:identifiers/*`. Not part of the public API surface.
 *
 * @module
 * @internal
 */

import { MAX_UINT48 } from "ttunlov:identifiers/_internal/bytes";

/**
 * Resolves an optional timestamp (`number` epoch ms or `Temporal.Instant`) into
 * a validated non-negative integer millisecond timestamp within `[0, 2^48 - 1]`.
 */
export function resolveTimestampMilliseconds(
  timestamp: number | Readonly<Temporal.Instant> | undefined,
): number {
  let milliseconds: number;
  if (timestamp === undefined) {
    milliseconds = Date.now();
  } else if (typeof timestamp === "number") {
    milliseconds = timestamp;
  } else if (typeof Temporal !== "undefined" && timestamp instanceof Temporal.Instant) {
    milliseconds = timestamp.epochMilliseconds;
  } else {
    throw new TypeError("Expected timestamp to be a number or Temporal.Instant");
  }

  if (!Number.isInteger(milliseconds) || milliseconds < 0 || milliseconds > MAX_UINT48) {
    throw new RangeError(`Expected integer timestamp in [0, ${MAX_UINT48}], got ${milliseconds}`);
  }
  return milliseconds;
}
