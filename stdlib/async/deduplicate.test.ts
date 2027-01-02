/**
 * Unit tests for `ttunlov:async/deduplicate`.
 */
import { createDeduplicatingRunner } from "ttunlov:async/deduplicate";
import { assertRejects, expect } from "ttunlov:test/expect";
import { describe, test } from "ttunlov:test/runner";

describe("ttunlov:async/deduplicate", () => {
  test("deduplicates concurrent calls for the same key and clears map on settle", async () => {
    const runner = createDeduplicatingRunner<string, number>();
    const gate = Promise.withResolvers<number>();
    let invocations = 0;

    expect(runner.size).toBe(0);
    expect(runner.has("alpha")).toBe(false);

    const firstCall = runner.run("alpha", () => {
      invocations += 1;
      return gate.promise;
    });
    const secondCall = runner.run("alpha", () => {
      invocations += 1;
      return Promise.resolve(999);
    });

    expect(runner.size).toBe(1);
    expect(runner.has("alpha")).toBe(true);

    gate.resolve(42);
    const [firstValue, secondValue] = await Promise.all([firstCall, secondCall]);

    expect(firstValue).toBe(42);
    expect(secondValue).toBe(42);
    expect(invocations).toBe(1);
    expect(runner.size).toBe(0);
    expect(runner.has("alpha")).toBe(false);

    const subsequentValue = await runner.run("alpha", async () => {
      invocations += 1;
      await Promise.resolve();
      return 100;
    });
    expect(subsequentValue).toBe(100);
    expect(invocations).toBe(2);
  });

  test("runs distinct keys concurrently and tracks size accurately", async () => {
    const runner = createDeduplicatingRunner<string, string>();
    const alphaGate = Promise.withResolvers<string>();
    const betaGate = Promise.withResolvers<string>();

    const alphaCall = runner.run("alpha", () => alphaGate.promise);
    const betaCall = runner.run("beta", () => betaGate.promise);

    expect(runner.size).toBe(2);
    expect(runner.has("alpha")).toBe(true);
    expect(runner.has("beta")).toBe(true);

    alphaGate.resolve("a");
    expect(await alphaCall).toBe("a");
    expect(runner.size).toBe(1);
    expect(runner.has("alpha")).toBe(false);
    expect(runner.has("beta")).toBe(true);

    betaGate.resolve("b");
    expect(await betaCall).toBe("b");
    expect(runner.size).toBe(0);
  });

  test("propagates rejection to all joined callers and removes key", async () => {
    const runner = createDeduplicatingRunner<string, string>();
    const gate = Promise.withResolvers<string>();

    const firstCall = runner.run("failing", () => gate.promise);
    const secondCall = runner.run("failing", () => Promise.resolve("unused"));

    gate.reject(new Error("upstream failure"));
    await assertRejects(() => firstCall, "upstream failure");
    await assertRejects(() => secondCall, "upstream failure");
    expect(runner.size).toBe(0);
    expect(runner.has("failing")).toBe(false);
  });

  test("rejects immediately when signal is already aborted without starting work", async () => {
    const runner = createDeduplicatingRunner<string, string>();
    const controller = new AbortController();
    controller.abort(new Error("pre-aborted"));
    let started = false;

    await assertRejects(
      () =>
        runner.run(
          "key",
          async () => {
            started = true;
            await Promise.resolve();
            return "nope";
          },
          { signal: controller.signal },
        ),
      "pre-aborted",
    );

    expect(started).toBe(false);
    expect(runner.size).toBe(0);
    expect(runner.has("key")).toBe(false);
  });

  test("reference-counts abort signals and aborts shared work only when last waiter aborts", async () => {
    const runner = createDeduplicatingRunner<string, string>();
    const firstController = new AbortController();
    const secondController = new AbortController();
    let sharedSignalAborted = false;
    let sharedAbortReason: unknown;
    const workStarted = Promise.withResolvers<void>();
    const workGate = Promise.withResolvers<string>();

    const firstCall = runner.run(
      "shared",
      (signal) => {
        workStarted.resolve();
        signal.addEventListener(
          "abort",
          (): void => {
            sharedSignalAborted = true;
            sharedAbortReason = signal.reason;
          },
          { once: true },
        );
        return workGate.promise;
      },
      { signal: firstController.signal },
    );

    const secondCall = runner.run("shared", () => Promise.resolve("unused"), {
      signal: secondController.signal,
    });

    await workStarted.promise;

    firstController.abort(new Error("caller one cancelled"));
    await assertRejects(() => firstCall, "caller one cancelled");
    expect(sharedSignalAborted).toBe(false);

    secondController.abort(new Error("caller two cancelled"));
    await assertRejects(() => secondCall, "caller two cancelled");
    expect(sharedSignalAborted).toBe(true);
    expect(sharedAbortReason).toBeInstanceOf(Error);
    if (sharedAbortReason instanceof Error) {
      expect(sharedAbortReason.message).toBe("caller two cancelled");
    }

    workGate.resolve("finished");
    await Promise.resolve();
    expect(runner.size).toBe(0);
  });

  test("disposal aborts in-flight keys and rejects subsequent runs", async () => {
    const workStarted = Promise.withResolvers<void>();
    const gate = Promise.withResolvers<string>();
    let sawAbort = false;
    const runner = createDeduplicatingRunner<string, string>();

    const inFlight = runner.run("key", (signal) => {
      workStarted.resolve();
      signal.addEventListener("abort", (): void => {
        sawAbort = true;
      });
      return gate.promise;
    });
    await workStarted.promise;
    expect(runner.size).toBe(1);

    runner[Symbol.dispose]();
    expect(runner.disposed).toBe(true);
    expect(runner.size).toBe(0);
    expect(sawAbort).toBe(true);

    await assertRejects(() => inFlight, "aborted");
    await assertRejects(() => runner.run("key", () => Promise.resolve("next")), "aborted");
    gate.resolve("done");
  });
});
