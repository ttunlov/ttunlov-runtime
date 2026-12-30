import { BatchSizeMismatchError, createBatcher } from "ttunlov:async/batch";
import { expect } from "ttunlov:test/expect";
import { describe, test } from "ttunlov:test/runner";

function echoInputs(inputs: readonly number[]): Promise<readonly number[]> {
  return Promise.resolve(inputs);
}

describe("ttunlov:async/batch", () => {
  test("validates maximumBatchSize and windowMilliseconds", () => {
    expect(() => createBatcher(echoInputs, { maximumBatchSize: 0 })).toThrow(RangeError);
    expect(() => createBatcher(echoInputs, { maximumBatchSize: 1.5 })).toThrow(RangeError);
    expect(() => createBatcher(echoInputs, { windowMilliseconds: -1 })).toThrow(RangeError);
  });

  test("batches microtask-concurrent calls into one execution and flushes at maximumBatchSize", async () => {
    const batches: (readonly number[])[] = [];
    using batcher = createBatcher<number, number>(
      async (inputs) => {
        batches.push(inputs);
        await Promise.resolve();
        return inputs.map((value) => value * 10);
      },
      { maximumBatchSize: 2 },
    );

    const results = await Promise.all([batcher.run(1), batcher.run(2), batcher.run(3)]);
    expect(results).toEqual([10, 20, 30]);
    expect(batches).toEqual([[1, 2], [3]]);
    expect(batcher.size).toBe(0);
  });

  test("handles per-caller abort without cancelling siblings and aborts batch only when all callers abort", async () => {
    let observedBatchAborted = false;
    const gate = Promise.withResolvers<void>();

    using batcher = createBatcher<string, string>(async (inputs, signal) => {
      await gate.promise;
      observedBatchAborted = signal.aborted;
      return inputs.map((value) => value.toUpperCase());
    });

    const firstController = new AbortController();
    const firstPromise = batcher.run("a", { signal: firstController.signal });
    const secondPromise = batcher.run("b");

    firstController.abort(new Error("first cancelled"));
    await expect(firstPromise).rejects.toThrow("first cancelled");

    gate.resolve();
    expect(await secondPromise).toBe("B");
    expect(observedBatchAborted).toBe(false);

    // Now abort ALL callers in a batch while in-flight
    let allAbortedObserved = false;
    const secondGate = Promise.withResolvers<void>();
    using secondBatcher = createBatcher<string, string>(async (inputs, signal) => {
      signal.addEventListener("abort", () => {
        allAbortedObserved = true;
        secondGate.resolve();
      });
      await secondGate.promise;
      return inputs;
    });

    const soloController = new AbortController();
    const soloPromise = secondBatcher.run("x", { signal: soloController.signal });
    secondBatcher.flush();
    soloController.abort(new Error("solo cancelled"));
    await expect(soloPromise).rejects.toThrow("solo cancelled");
    expect(allAbortedObserved).toBe(true);
  });

  test("rejects with BatchSizeMismatchError on wrong result length and cancels queued items on dispose", async () => {
    using broken = createBatcher<number, number>(async () => {
      await Promise.resolve();
      return [];
    });
    await expect(broken.run(1)).rejects.toThrow(BatchSizeMismatchError);

    const disposableBatcher = createBatcher<number, number>((inputs) => Promise.resolve(inputs), {
      windowMilliseconds: 50,
    });
    const pending = disposableBatcher.run(99);
    expect(disposableBatcher.size).toBe(1);
    disposableBatcher[Symbol.dispose]();
    expect(disposableBatcher.disposed).toBe(true);
    await expect(pending).rejects.toThrow();
  });
});
