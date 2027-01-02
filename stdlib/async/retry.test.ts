import {
  createRetryPolicy,
  NonRetryableError,
  RETRY_JITTER,
  RetryExhaustedError,
} from "ttunlov:async/retry";
import { assertRejects, expect } from "ttunlov:test/expect";
import { describe, test } from "ttunlov:test/runner";

describe("ttunlov:async/retry", () => {
  test("validates policy options", () => {
    expect(() => createRetryPolicy({ maximumAttempts: 0 })).toThrow(RangeError);
    expect(() => createRetryPolicy({ maximumAttempts: 1.5 })).toThrow(RangeError);
    expect(() => createRetryPolicy({ initialDelayMilliseconds: -1 })).toThrow(RangeError);
    expect(() => createRetryPolicy({ maximumDelayMilliseconds: Number.NaN })).toThrow(RangeError);
    expect(() => createRetryPolicy({ backoffMultiplier: 0 })).toThrow(RangeError);
    // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- intentional invalid-type input for runtime validation test
    expect(() => createRetryPolicy({ jitter: "invalid" as never })).toThrow(RangeError);
  });

  test("retries transient failures with exponential backoff and invokes onRetry", async () => {
    const observedDelays: number[] = [];
    const seenAttempts: number[] = [];

    const policy = createRetryPolicy({
      maximumAttempts: 4,
      initialDelayMilliseconds: 5,
      backoffMultiplier: 2,
      jitter: RETRY_JITTER.none,
      onRetry(_error, _attempt, delayMilliseconds) {
        observedDelays.push(delayMilliseconds);
      },
    });

    const result = await policy.run(({ attempt }) => {
      seenAttempts.push(attempt);
      if (attempt < 3) {
        throw new Error(`transient-${attempt}`);
      }
      return "recovered";
    });

    expect(result).toBe("recovered");
    expect(seenAttempts).toEqual([1, 2, 3]);
    expect(observedDelays).toEqual([5, 10]);
  });

  test("throws RetryExhaustedError with attempts and cause when attempts run out", async () => {
    const rootCause = new Error("still broken");
    const policy = createRetryPolicy({
      maximumAttempts: 2,
      initialDelayMilliseconds: 0,
    });

    const caughtError = await assertRejects(
      () =>
        policy.run(() => {
          throw rootCause;
        }),
      RetryExhaustedError,
    );

    expect(caughtError).toBeInstanceOf(RetryExhaustedError);
    if (caughtError instanceof RetryExhaustedError) {
      expect(caughtError.attempts).toBe(2);
      expect(caughtError.cause).toBe(rootCause);
    }
  });

  test("stops immediately on NonRetryableError, shouldRetry false, and signal abort", async () => {
    let attempts = 0;
    const policy = createRetryPolicy({
      maximumAttempts: 5,
      initialDelayMilliseconds: 0,
    });

    await expect(
      policy.run(() => {
        attempts += 1;
        throw new NonRetryableError("fatal");
      }),
    ).rejects.toThrow(NonRetryableError);
    expect(attempts).toBe(1);

    let predicateAttempts = 0;
    const filteredPolicy = createRetryPolicy({
      maximumAttempts: 5,
      initialDelayMilliseconds: 0,
      shouldRetry(error) {
        return error instanceof RangeError;
      },
    });
    await expect(
      filteredPolicy.run(() => {
        predicateAttempts += 1;
        throw new TypeError("do not retry");
      }),
    ).rejects.toThrow(TypeError);
    expect(predicateAttempts).toBe(1);

    const controller = new AbortController();
    const slowBackoffPolicy = createRetryPolicy({
      maximumAttempts: 3,
      initialDelayMilliseconds: 500,
      jitter: RETRY_JITTER.none,
      onRetry() {
        controller.abort(new Error("aborted during backoff"));
      },
    });
    await expect(
      slowBackoffPolicy.run(
        () => {
          throw new Error("trigger backoff");
        },
        { signal: controller.signal },
      ),
    ).rejects.toThrow("aborted during backoff");
  });
});
