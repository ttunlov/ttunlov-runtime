/**
 * Unit tests for `ttunlov:async/scheduler`.
 */
import {
  TASK_PRIORITIES,
  createTaskController,
  createTaskScheduler,
  postTask,
} from "ttunlov:async/scheduler";
import { expect } from "ttunlov:test/expect";
import { describe, test } from "ttunlov:test/runner";

interface ManualSchedulerHarness {
  readonly flushAll: () => void;
  readonly flushNext: () => boolean;
  readonly runDueDelays: (targetMilliseconds: number) => void;
  readonly scheduler: ReturnType<typeof createTaskScheduler>;
}

function createManualSchedulerHarness(): ManualSchedulerHarness {
  const turnQueue: (() => void)[] = [];
  const pendingDelays: {
    callback: () => void;
    cancelled: boolean;
    runAtMilliseconds: number;
  }[] = [];

  const scheduler = createTaskScheduler({
    scheduleTurn(callback: () => void): void {
      turnQueue.push(callback);
    },
    scheduleDelay(callback: () => void, delayMilliseconds: number): () => void {
      const record = {
        callback,
        cancelled: false,
        runAtMilliseconds: delayMilliseconds,
      };
      pendingDelays.push(record);
      return (): void => {
        record.cancelled = true;
      };
    },
  });

  const flushNext = (): boolean => {
    const nextTurn = turnQueue.shift();
    if (nextTurn === undefined) {
      return false;
    }
    nextTurn();
    return true;
  };

  const flushAll = (): void => {
    while (turnQueue.length > 0) {
      flushNext();
    }
  };

  const runDueDelays = (targetMilliseconds: number): void => {
    for (let index = 0; index < pendingDelays.length; index += 1) {
      const record = pendingDelays[index];
      if (
        record === undefined ||
        record.cancelled ||
        record.runAtMilliseconds > targetMilliseconds
      ) {
        continue;
      }
      record.cancelled = true;
      record.callback();
    }
  };

  return { scheduler, flushNext, flushAll, runDueDelays };
}

describe("ttunlov:async/scheduler", () => {
  test("executes tasks in priority order and FIFO order within each tier", async () => {
    const harness = createManualSchedulerHarness();
    const executionOrder: string[] = [];

    const backgroundFirst = harness.scheduler.postTask(
      () => {
        executionOrder.push("background-1");
        return 1;
      },
      { priority: TASK_PRIORITIES.background },
    );
    const visibleFirst = harness.scheduler.postTask(
      () => {
        executionOrder.push("visible-1");
        return 2;
      },
      { priority: TASK_PRIORITIES.userVisible },
    );
    const blockingFirst = harness.scheduler.postTask(
      () => {
        executionOrder.push("blocking-1");
        return 3;
      },
      { priority: TASK_PRIORITIES.userBlocking },
    );
    const visibleDefault = harness.scheduler.postTask(() => {
      executionOrder.push("visible-2");
      return 4;
    });
    const blockingSecond = harness.scheduler.postTask(
      () => {
        executionOrder.push("blocking-2");
        return 5;
      },
      { priority: TASK_PRIORITIES.userBlocking },
    );

    harness.flushAll();

    const outputs = await Promise.all([
      backgroundFirst,
      visibleFirst,
      blockingFirst,
      visibleDefault,
      blockingSecond,
    ]);
    expect(outputs).toEqual([1, 2, 3, 4, 5]);
    expect(executionOrder).toEqual([
      "blocking-1",
      "blocking-2",
      "visible-1",
      "visible-2",
      "background-1",
    ]);
  });

  test("delays task enqueue until delayMilliseconds expires and cancels cleanly on abort", async () => {
    const harness = createManualSchedulerHarness();
    const executionOrder: string[] = [];
    const cancelledController = new AbortController();

    const delayedTask = harness.scheduler.postTask(
      () => {
        executionOrder.push("delayed");
        return "ready";
      },
      { delayMilliseconds: 50 },
    );
    const abortedDelayedTask = harness.scheduler.postTask(
      () => {
        executionOrder.push("should-not-run");
        return "never";
      },
      { delayMilliseconds: 50, signal: cancelledController.signal },
    );

    harness.flushAll();
    expect(executionOrder).toEqual([]);

    cancelledController.abort(new Error("cancelled-during-delay"));
    harness.runDueDelays(50);
    harness.flushAll();

    expect(await delayedTask).toBe("ready");
    expect(executionOrder).toEqual(["delayed"]);

    let caughtReason: unknown;
    try {
      await abortedDelayedTask;
    } catch (error) {
      caughtReason = error;
    }
    expect(caughtReason instanceof Error).toBe(true);
    if (caughtReason instanceof Error) {
      expect(caughtReason.message).toBe("cancelled-during-delay");
    }
  });

  test("supports live reprioritization via createTaskController().setPriority()", async () => {
    const harness = createManualSchedulerHarness();
    const executionOrder: string[] = [];
    const controller = createTaskController({ priority: TASK_PRIORITIES.background });

    const observedTransitions: string[] = [];
    const subscription = controller.signal.onPriorityChange((previousPriority, nextPriority) => {
      observedTransitions.push(`${previousPriority}->${nextPriority}`);
    });

    const promotedTask = harness.scheduler.postTask(
      () => {
        executionOrder.push("promoted");
        return "promoted";
      },
      { signal: controller.signal },
    );
    const visibleTask = harness.scheduler.postTask(
      () => {
        executionOrder.push("visible");
        return "visible";
      },
      { priority: TASK_PRIORITIES.userVisible },
    );

    controller.setPriority(TASK_PRIORITIES.userBlocking);
    harness.flushAll();

    await Promise.all([promotedTask, visibleTask]);
    subscription[Symbol.dispose]();
    controller.setPriority(TASK_PRIORITIES.background);

    expect(executionOrder).toEqual(["promoted", "visible"]);
    expect(observedTransitions).toEqual(["background->user-blocking"]);
  });

  test("rejects immediately when signal is already aborted or abort fires before run", async () => {
    const harness = createManualSchedulerHarness();
    const preAborted = new AbortController();
    preAborted.abort("already-aborted");

    let preAbortedReason: unknown;
    try {
      await harness.scheduler.postTask(() => "never", { signal: preAborted.signal });
    } catch (error) {
      preAbortedReason = error;
    }
    expect(preAbortedReason).toBe("already-aborted");

    const liveController = createTaskController();
    const queuedTask = harness.scheduler.postTask(() => "never", { signal: liveController.signal });
    liveController.abort("aborted-before-turn");
    harness.flushAll();

    let liveAbortedReason: unknown;
    try {
      await queuedTask;
    } catch (error) {
      liveAbortedReason = error;
    }
    expect(liveAbortedReason).toBe("aborted-before-turn");
  });

  test("cooperatively steps sync generator tasks with live reprioritization and interleaving", async () => {
    const harness = createManualSchedulerHarness();
    const controller = createTaskController({ priority: TASK_PRIORITIES.userBlocking });
    const trace: string[] = [];

    const generatorTask = harness.scheduler.postTask(
      function* (): Generator<void, string, void> {
        trace.push("gen-1");
        yield;
        trace.push("gen-2");
        yield;
        trace.push("gen-3");
        return "gen-done";
      },
      { signal: controller.signal },
    );

    const visibleTask = harness.scheduler.postTask(
      () => {
        trace.push("visible");
        return "visible-done";
      },
      { priority: TASK_PRIORITIES.userVisible },
    );

    // First turn runs gen-1 and yields back to user-blocking queue.
    harness.flushNext();
    expect(trace).toEqual(["gen-1"]);

    // Lower priority mid-generator so the waiting visible task runs before gen-2.
    controller.setPriority(TASK_PRIORITIES.background);
    harness.flushAll();

    expect(await generatorTask).toBe("gen-done");
    expect(await visibleTask).toBe("visible-done");
    expect(trace).toEqual(["gen-1", "visible", "gen-2", "gen-3"]);
  });

  test("aborts sync generator between yields and invokes finally cleanup via return()", async () => {
    const harness = createManualSchedulerHarness();
    const controller = createTaskController();
    const trace: string[] = [];

    const generatorTask = harness.scheduler.postTask(
      function* (): Generator<void, string, void> {
        try {
          trace.push("step-1");
          yield;
          trace.push("step-2-unreachable");
          return "unreachable";
        } finally {
          trace.push("cleanup");
        }
      },
      { signal: controller.signal },
    );

    harness.flushNext();
    expect(trace).toEqual(["step-1"]);

    controller.abort("stop-generator");
    harness.flushAll();

    let caughtReason: unknown;
    try {
      await generatorTask;
    } catch (error) {
      caughtReason = error;
    }
    expect(caughtReason).toBe("stop-generator");
    expect(trace).toEqual(["step-1", "cleanup"]);
  });

  test("cooperatively steps async generator tasks across turns and supports abort", async () => {
    const scheduler = createTaskScheduler();
    const controller = createTaskController();
    const trace: string[] = [];

    const completedTask = scheduler.postTask(async function* (): AsyncGenerator<
      void,
      number,
      void
    > {
      trace.push("async-1");
      await Promise.resolve();
      trace.push("async-1-after-await");
      yield;
      trace.push("async-2");
      return 42;
    });

    expect(await completedTask).toBe(42);
    expect(trace).toEqual(["async-1", "async-1-after-await", "async-2"]);

    const abortTrace: string[] = [];
    const abortedAsyncTask = scheduler.postTask(
      async function* (): AsyncGenerator<void, string, void> {
        try {
          abortTrace.push("before-yield");
          await Promise.resolve();
          yield;
          abortTrace.push("after-yield-unreachable");
          return "never";
        } finally {
          abortTrace.push("async-cleanup");
        }
      },
      { signal: controller.signal },
    );

    const abortTrigger = scheduler.postTask(() => {
      controller.abort("stop-async-generator");
    });
    await abortTrigger;

    let caughtReason: unknown;
    try {
      await abortedAsyncTask;
    } catch (error) {
      caughtReason = error;
    }
    expect(caughtReason).toBe("stop-async-generator");
    expect(abortTrace).toEqual(["before-yield", "async-cleanup"]);
  });

  test("exports default top-level postTask bound to the shared portable scheduler", async () => {
    const directOutput = await postTask(() => "hello-scheduler");
    expect(directOutput).toBe("hello-scheduler");

    const generatorOutput = await postTask(function* (): Generator<void, string, void> {
      yield;
      return "yielded-output";
    });
    expect(generatorOutput).toBe("yielded-output");
  });
});
