import { createTaskPool } from "ttunlov:async/pool";
import { delayMilliseconds } from "ttunlov:test/_internal/streams";
import { expect } from "ttunlov:test/expect";
import { describe, test } from "ttunlov:test/runner";

describe("ttunlov:async/pool", () => {
  test("validates pool concurrency", () => {
    expect(() => createTaskPool({ concurrency: 0 })).toThrow(RangeError);
    expect(() => createTaskPool({ concurrency: Number.NaN })).toThrow(RangeError);
  });

  test("pool.map bounds concurrency and preserves input order", async () => {
    using pool = createTaskPool({ concurrency: 2 });
    let activeNow = 0;
    let maxObserved = 0;

    const results = await pool.mapAll([1, 2, 3, 4, 5], async (value, index) => {
      activeNow += 1;
      if (activeNow > maxObserved) {
        maxObserved = activeNow;
      }
      await delayMilliseconds(value % 2 === 0 ? 15 : 5);
      activeNow -= 1;
      return `${index}:${value * 10}`;
    });

    expect(maxObserved).toBe(2);
    expect(results).toEqual(["0:10", "1:20", "2:30", "3:40", "4:50"]);
    expect(pool.activeCount).toBe(0);
    expect(pool.pendingCount).toBe(0);
  });

  test("pool.map fails fast on error and pool dispose cancels queued tasks", async () => {
    using failPool = createTaskPool({ concurrency: 2 });
    const started: number[] = [];

    await expect(
      failPool.mapAll([1, 2, 3, 4], async (value) => {
        started.push(value);
        if (value === 1) {
          throw new Error("item 1 boom");
        }
        await delayMilliseconds(20);
        return value;
      }),
    ).rejects.toThrow("item 1 boom");

    expect(started).not.toContain(4);

    const disposablePool = createTaskPool({ concurrency: 1 });
    const startedGate = Promise.withResolvers<void>();
    const blocker = Promise.withResolvers<void>();
    const runningTask = disposablePool.run(async () => {
      startedGate.resolve();
      await blocker.promise;
    });
    await startedGate.promise;

    const queuedTask = disposablePool.run(() => "never");
    expect(disposablePool.activeCount).toBe(1);
    expect(disposablePool.pendingCount).toBe(1);

    disposablePool[Symbol.dispose]();
    expect(disposablePool.disposed).toBe(true);
    await expect(queuedTask).rejects.toThrow();

    blocker.resolve();
    await runningTask;
  });
});
