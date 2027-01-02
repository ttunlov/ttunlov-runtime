import { createAbortScope, getAbortReason, isAbortError } from "ttunlov:async/abort";
import { delayMilliseconds } from "ttunlov:test/_internal";
import { assertRejects, expect } from "ttunlov:test/expect";
import { describe, test } from "ttunlov:test/runner";

describe("ttunlov:async/abort", () => {
  test("isAbortError and getAbortReason normalize abort reasons and distinguish timeouts", () => {
    const defaultError = getAbortReason();
    expect(isAbortError(defaultError)).toBe(true);
    expect(isAbortError(new DOMException("Timed out", "TimeoutError"))).toBe(false);
    expect(isAbortError(new Error("other"))).toBe(false);
    expect(isAbortError(null)).toBe(false);
    expect(isAbortError("AbortError")).toBe(false);

    const customReason = new Error("custom cancellation");
    const controller = new AbortController();
    controller.abort(customReason);
    expect(getAbortReason(controller.signal)).toBe(customReason);
  });

  test("createAbortScope links parent signals, propagates custom reasons, and detaches on dispose", () => {
    const firstParent = new AbortController();
    const secondParent = new AbortController();
    const receivedReasons: unknown[] = [];

    const scope = createAbortScope({
      signal: [firstParent.signal, undefined, secondParent.signal],
    });
    expect(scope.aborted).toBe(false);
    expect(scope.disposed).toBe(false);

    const subscription = scope.onAbort((reason) => {
      receivedReasons.push(reason);
    });
    expect(subscription.disposed).toBe(false);

    const expectedReason = new Error("parent stopped");
    secondParent.abort(expectedReason);

    expect(scope.aborted).toBe(true);
    expect(scope.reason).toBe(expectedReason);
    expect(scope.signal.aborted).toBe(true);
    expect(scope.signal.reason).toBe(expectedReason);
    expect(receivedReasons).toEqual([expectedReason]);
    expect(() => {
      scope.throwIfAborted();
    }).toThrow("parent stopped");

    // Disposing a non-aborted scope detaches from parent without triggering abort.
    const thirdParent = new AbortController();
    let detachedTriggered = false;
    {
      using detachedScope = createAbortScope({ signal: thirdParent.signal });
      detachedScope.onAbort(() => {
        detachedTriggered = true;
      });
    }
    thirdParent.abort(new Error("after dispose"));
    expect(detachedTriggered).toBe(false);

    scope[Symbol.dispose]();
    expect(scope.disposed).toBe(true);
  });

  test("onAbort fires synchronously when already aborted and supports early disposal", () => {
    const preAborted = AbortSignal.abort(new Error("already done"));
    using scope = createAbortScope({ signal: preAborted });
    expect(scope.aborted).toBe(true);

    const calls: unknown[] = [];
    const subscription = scope.onAbort((reason) => {
      calls.push(reason);
    });
    expect(subscription.disposed).toBe(true);
    expect(calls).toHaveLength(1);
    const firstCall: unknown = calls[0];
    expect(firstCall).toBeInstanceOf(Error);
    if (firstCall instanceof Error) {
      expect(firstCall.message).toBe("already done");
    }

    using liveScope = createAbortScope();
    let earlyCalls = 0;
    const earlySubscription = liveScope.onAbort(() => {
      earlyCalls += 1;
    });
    earlySubscription[Symbol.dispose]();
    expect(earlySubscription.disposed).toBe(true);
    liveScope.abort();
    expect(earlyCalls).toBe(0);
  });

  test("race resolves normally, rejects on abort, and invokes onLateResolve for late fulfillment", async () => {
    using normalScope = createAbortScope();
    const resolvedValue = await normalScope.race(Promise.resolve("ok"));
    expect(resolvedValue).toBe("ok");

    const deferred = Promise.withResolvers<string>();
    const lateCleaned: string[] = [];
    const abortReasons: unknown[] = [];

    using abortScope = createAbortScope();
    const racePromise = abortScope.race(deferred.promise, {
      onAbort(reason) {
        abortReasons.push(reason);
      },
      onLateResolve(value) {
        lateCleaned.push(value);
      },
    });

    const cancelReason = new Error("cancelled mid-flight");
    abortScope.abort(cancelReason);
    await expect(racePromise).rejects.toThrow("cancelled mid-flight");
    expect(abortReasons).toEqual([cancelReason]);

    deferred.resolve("late-handle");
    await delayMilliseconds(5);
    expect(lateCleaned).toEqual(["late-handle"]);
  });

  test("timeoutMilliseconds aborts with TimeoutError and fork isolates child cancellation", async () => {
    expect(() => createAbortScope({ timeoutMilliseconds: -1 })).toThrow(RangeError);
    expect(() => createAbortScope({ timeoutMilliseconds: Number.NaN })).toThrow(RangeError);

    using timedScope = createAbortScope({ timeoutMilliseconds: 15 });
    const pending = Promise.withResolvers<void>();
    const caughtError = await assertRejects(() => timedScope.race(pending.promise));
    expect(timedScope.aborted).toBe(true);
    expect(caughtError).toBeInstanceOf(Error);
    if (caughtError instanceof Error) {
      expect(caughtError.name).toBe("TimeoutError");
    }
    expect(isAbortError(caughtError)).toBe(false);

    using parentScope = createAbortScope();
    using childScope = parentScope.fork();
    childScope.abort(new Error("child only"));
    expect(childScope.aborted).toBe(true);
    expect(parentScope.aborted).toBe(false);

    using secondChild = parentScope.fork();
    parentScope.abort(new Error("parent cascade"));
    expect(secondChild.aborted).toBe(true);
    const childReason: unknown = secondChild.reason;
    expect(childReason).toBeInstanceOf(Error);
    if (childReason instanceof Error) {
      expect(childReason.message).toBe("parent cascade");
    }
  });
});
