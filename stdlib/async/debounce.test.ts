import { createDebouncer } from "ttunlov:async/debounce";
import { delayMilliseconds } from "ttunlov:test/_internal/streams";
import { assertIsError } from "ttunlov:test/asserts";
import { expect } from "ttunlov:test/expect";
import { describe, test } from "ttunlov:test/runner";

describe("ttunlov:async/debounce", () => {
  test("validates delayMilliseconds and maximumWaitMilliseconds", () => {
    expect(() => createDebouncer(() => {}, -1)).toThrow(RangeError);
    expect(() => createDebouncer(() => {}, Number.NaN)).toThrow(RangeError);
    expect(() => createDebouncer(() => {}, 10, { maximumWaitMilliseconds: -5 })).toThrow(
      RangeError,
    );
  });

  test("coalesces bursts to the latest trailing call and supports flush and cancel", async () => {
    const calls: string[] = [];
    using debouncer = createDebouncer((value: string) => {
      calls.push(value);
    }, 20);

    debouncer.run("a");
    debouncer.run("ab");
    debouncer.run("abc");
    expect(debouncer.isPending).toBe(true);

    await delayMilliseconds(35);
    expect(calls).toEqual(["abc"]);
    expect(debouncer.isPending).toBe(false);

    debouncer.run("flushed");
    debouncer.flush();
    expect(calls).toEqual(["abc", "flushed"]);
    expect(debouncer.isPending).toBe(false);

    debouncer.run("cancelled");
    debouncer.cancel();
    expect(debouncer.isPending).toBe(false);
    await delayMilliseconds(35);
    expect(calls).toEqual(["abc", "flushed"]);
  });

  test("supports leading edge, maximumWaitMilliseconds, signal abort, and onError", async () => {
    const leadingCalls: number[] = [];
    using leadingDebouncer = createDebouncer(
      (value: number) => {
        leadingCalls.push(value);
      },
      25,
      { leading: true, trailing: true },
    );

    leadingDebouncer.run(1);
    expect(leadingCalls).toEqual([1]);
    expect(leadingDebouncer.isPending).toBe(false);

    leadingDebouncer.run(2);
    expect(leadingDebouncer.isPending).toBe(true);
    await delayMilliseconds(40);
    expect(leadingCalls).toEqual([1, 2]);

    const maxWaitCalls: number[] = [];
    using capped = createDebouncer(
      (value: number) => {
        maxWaitCalls.push(value);
      },
      40,
      { maximumWaitMilliseconds: 20 },
    );
    capped.run(10);
    await delayMilliseconds(10);
    capped.run(20);
    await delayMilliseconds(20);
    expect(maxWaitCalls).toEqual([20]);

    const errors: unknown[] = [];
    const controller = new AbortController();
    const guarded = createDebouncer(
      async () => {
        await Promise.resolve();
        throw new Error("debounced boom");
      },
      10,
      {
        signal: controller.signal,
        onError(error) {
          errors.push(error);
        },
      },
    );
    guarded.run();
    await delayMilliseconds(25);
    expect(errors).toHaveLength(1);
    const firstError: unknown = errors[0];
    assertIsError(firstError, Error);
    expect(firstError.message).toBe("debounced boom");

    guarded.run();
    controller.abort();
    expect(guarded.disposed).toBe(true);
    expect(guarded.isPending).toBe(false);
  });
});
