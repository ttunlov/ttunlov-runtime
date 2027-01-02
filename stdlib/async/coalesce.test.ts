/**
 * Unit tests for `ttunlov:async/coalesce`.
 */
import { createCoalescingRunner } from "ttunlov:async/coalesce";
import { delayMilliseconds } from "ttunlov:test/_internal/streams";
import { assertIsError, assertRejects } from "ttunlov:test/asserts";
import { expect } from "ttunlov:test/expect";
import { describe, test } from "ttunlov:test/runner";

describe("ttunlov:async/coalesce", () => {
  test("executes sequential runs and exposes idle state", async () => {
    let executions = 0;
    const runner = createCoalescingRunner(async () => {
      executions += 1;
      await delayMilliseconds(5);
    });

    expect(runner.isRunning).toBe(false);
    expect(runner.hasQueuedRun).toBe(false);

    await runner.run();
    expect(executions).toBe(1);
    expect(runner.isRunning).toBe(false);
    expect(runner.hasQueuedRun).toBe(false);

    await runner.run();
    expect(executions).toBe(2);
    expect(runner.isRunning).toBe(false);
    expect(runner.hasQueuedRun).toBe(false);
  });

  test("coalesces overlapping triggers into a single trailing re-run", async () => {
    let executions = 0;
    let activeConcurrency = 0;
    let maximumConcurrency = 0;
    const firstRunGate = Promise.withResolvers<void>();
    const secondRunGate = Promise.withResolvers<void>();

    const runner = createCoalescingRunner(async () => {
      executions += 1;
      activeConcurrency += 1;
      if (activeConcurrency > maximumConcurrency) {
        maximumConcurrency = activeConcurrency;
      }
      if (executions === 1) {
        await firstRunGate.promise;
      } else {
        await secondRunGate.promise;
      }
      activeConcurrency -= 1;
    });

    const firstCall = runner.run();
    expect(runner.isRunning).toBe(true);
    expect(runner.hasQueuedRun).toBe(false);

    const secondCall = runner.run();
    const thirdCall = runner.run();
    const fourthCall = runner.run();
    expect(runner.isRunning).toBe(true);
    expect(runner.hasQueuedRun).toBe(true);

    firstRunGate.resolve();
    await firstCall;
    expect(executions).toBe(2);
    expect(runner.hasQueuedRun).toBe(false);

    secondRunGate.resolve();
    await Promise.all([secondCall, thirdCall, fourthCall]);

    expect(executions).toBe(2);
    expect(maximumConcurrency).toBe(1);
    expect(runner.isRunning).toBe(false);
    expect(runner.hasQueuedRun).toBe(false);
  });

  test("rejects covered callers when work throws without onError", async () => {
    let executions = 0;
    const firstGate = Promise.withResolvers<void>();

    const runner = createCoalescingRunner(async () => {
      executions += 1;
      if (executions === 1) {
        await firstGate.promise;
        throw new Error("initial failure");
      }
    });

    const firstCall = runner.run();
    const queuedCall = runner.run();
    firstGate.resolve();

    await assertRejects(() => firstCall, "initial failure");
    await queuedCall;
    expect(executions).toBe(2);
    expect(runner.isRunning).toBe(false);
  });

  test("routes thrown errors to onError and resolves callers", async () => {
    const capturedErrors: unknown[] = [];
    const runner = createCoalescingRunner(
      async () => {
        await Promise.resolve();
        throw new Error("handled failure");
      },
      {
        onError(error: unknown): void {
          capturedErrors.push(error);
        },
      },
    );

    await runner.run();
    expect(capturedErrors).toHaveLength(1);
    const capturedError: unknown = capturedErrors[0];
    assertIsError(capturedError, Error);
    expect(capturedError.message).toBe("handled failure");
    expect(runner.isRunning).toBe(false);
  });

  test("rejects immediately when caller or runner signal is already aborted", async () => {
    let executions = 0;
    const runner = createCoalescingRunner(async () => {
      executions += 1;
      await Promise.resolve();
    });

    const abortedCaller = new AbortController();
    abortedCaller.abort(new Error("caller aborted upfront"));
    await assertRejects(
      () => runner.run({ signal: abortedCaller.signal }),
      "caller aborted upfront",
    );
    expect(executions).toBe(0);

    const abortedRunnerController = new AbortController();
    abortedRunnerController.abort(new Error("runner aborted upfront"));
    const abortedRunner = createCoalescingRunner(
      async () => {
        executions += 1;
        await Promise.resolve();
      },
      { signal: abortedRunnerController.signal },
    );

    await assertRejects(() => abortedRunner.run(), "runner aborted upfront");
    expect(executions).toBe(0);
  });

  test("runner-wide signal aborts active work and suppresses queued trailing re-runs", async () => {
    const runnerController = new AbortController();
    let executions = 0;
    let sawWorkAbort = false;
    const workStarted = Promise.withResolvers<void>();

    const runner = createCoalescingRunner(
      async (signal) => {
        executions += 1;
        workStarted.resolve();
        await new Promise<void>((_resolve, reject): void => {
          signal.addEventListener(
            "abort",
            (): void => {
              sawWorkAbort = true;
              reject(
                signal.reason instanceof Error
                  ? signal.reason
                  : new Error("Operation aborted", { cause: signal.reason }),
              );
            },
            { once: true },
          );
        });
      },
      { signal: runnerController.signal },
    );

    const firstCall = runner.run();
    const queuedCall = runner.run();
    await workStarted.promise;

    runnerController.abort(new Error("shutdown"));

    await assertRejects(() => firstCall, "shutdown");
    await assertRejects(() => queuedCall, "shutdown");
    expect(sawWorkAbort).toBe(true);
    expect(executions).toBe(1);
    expect(runner.isRunning).toBe(false);
    expect(runner.hasQueuedRun).toBe(false);
  });

  test("per-caller abort rejects only that caller without cancelling shared work", async () => {
    const gate = Promise.withResolvers<void>();
    let sawWorkAbort = false;
    const runner = createCoalescingRunner(async (signal) => {
      signal.addEventListener("abort", (): void => {
        sawWorkAbort = true;
      });
      await gate.promise;
    });

    const firstCaller = new AbortController();
    const secondCaller = new AbortController();

    const firstCall = runner.run({ signal: firstCaller.signal });
    const secondCall = runner.run({ signal: secondCaller.signal });

    firstCaller.abort(new Error("first caller left"));
    await assertRejects(() => firstCall, "first caller left");
    expect(sawWorkAbort).toBe(false);

    gate.resolve();
    await secondCall;
    expect(sawWorkAbort).toBe(false);
    expect(runner.isRunning).toBe(false);
  });

  test("disposal aborts active work, cancels queued trailing runs, and rejects subsequent runs", async () => {
    const gate = Promise.withResolvers<void>();
    let sawWorkAbort = false;
    const runner = createCoalescingRunner(async (signal) => {
      signal.addEventListener("abort", (): void => {
        sawWorkAbort = true;
      });
      await gate.promise;
    });

    const firstCall = runner.run();
    const queuedCall = runner.run();
    expect(runner.hasQueuedRun).toBe(true);

    runner[Symbol.dispose]();
    expect(runner.disposed).toBe(true);
    expect(runner.hasQueuedRun).toBe(false);
    expect(sawWorkAbort).toBe(true);

    await assertRejects(() => queuedCall, "aborted");
    await assertRejects(() => runner.run(), "aborted");

    gate.resolve();
    await firstCall;
  });
});
