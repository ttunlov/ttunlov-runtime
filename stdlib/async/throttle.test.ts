import { createThrottler } from "ttunlov:async/throttle";
import { delayMilliseconds } from "ttunlov:test/_internal/streams";
import { assertIsError } from "ttunlov:test/asserts";
import { expect } from "ttunlov:test/expect";
import { describe, test } from "ttunlov:test/runner";

describe("ttunlov:async/throttle", () => {
  test("validates intervalMilliseconds", () => {
    expect(() => createThrottler(() => {}, -1)).toThrow(RangeError);
    expect(() => createThrottler(() => {}, Number.POSITIVE_INFINITY)).toThrow(RangeError);
  });

  test("fires leading immediately, coalesces mid-window calls to trailing, and supports flush/cancel", async () => {
    const calls: number[] = [];
    using throttler = createThrottler((value: number) => {
      calls.push(value);
    }, 25);

    throttler.run(1);
    expect(calls).toEqual([1]);
    expect(throttler.isPending).toBe(false);

    throttler.run(2);
    throttler.run(3);
    expect(throttler.isPending).toBe(true);
    expect(calls).toEqual([1]);

    await delayMilliseconds(40);
    expect(calls).toEqual([1, 3]);
    expect(throttler.isPending).toBe(false);

    await delayMilliseconds(35);
    throttler.run(4);
    throttler.run(5);
    throttler.flush();
    expect(calls).toEqual([1, 3, 4, 5]);
    expect(throttler.isPending).toBe(false);

    throttler.run(6);
    throttler.run(7);
    throttler.cancel();
    expect(throttler.isPending).toBe(false);
    await delayMilliseconds(40);
    expect(calls).toEqual([1, 3, 4, 5, 6]);
  });

  test("supports trailing-only, leading-only, signal abort, and onError", async () => {
    const trailingOnlyCalls: number[] = [];
    using trailingOnly = createThrottler(
      (value: number) => {
        trailingOnlyCalls.push(value);
      },
      20,
      { leading: false, trailing: true },
    );
    trailingOnly.run(10);
    trailingOnly.run(20);
    expect(trailingOnlyCalls).toEqual([]);
    await delayMilliseconds(35);
    expect(trailingOnlyCalls).toEqual([20]);

    const leadingOnlyCalls: number[] = [];
    using leadingOnly = createThrottler(
      (value: number) => {
        leadingOnlyCalls.push(value);
      },
      20,
      { leading: true, trailing: false },
    );
    leadingOnly.run(1);
    leadingOnly.run(2);
    await delayMilliseconds(35);
    expect(leadingOnlyCalls).toEqual([1]);

    const errors: unknown[] = [];
    const controller = new AbortController();
    const guarded = createThrottler(
      async () => {
        await Promise.resolve();
        throw new Error("throttled boom");
      },
      20,
      {
        signal: controller.signal,
        onError(error) {
          errors.push(error);
        },
      },
    );
    guarded.run();
    await delayMilliseconds(5);
    expect(errors).toHaveLength(1);
    const firstError: unknown = errors[0];
    assertIsError(firstError, Error);
    expect(firstError.message).toBe("throttled boom");

    guarded.run();
    controller.abort();
    expect(guarded.disposed).toBe(true);
    expect(guarded.isPending).toBe(false);
  });
});
