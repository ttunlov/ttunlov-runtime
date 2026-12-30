import { createSemaphore } from "ttunlov:async/semaphore";
import { expect } from "ttunlov:test/expect";
import { describe, test } from "ttunlov:test/runner";

describe("ttunlov:async/semaphore", () => {
  test("validates semaphore capacity", () => {
    expect(() => createSemaphore(0)).toThrow(RangeError);
    expect(() => createSemaphore(-1)).toThrow(RangeError);
    expect(() => createSemaphore(1.5)).toThrow(RangeError);
  });

  test("enforces permit count, FIFO wakeup, tryAcquire, and abort cancellation", async () => {
    const semaphore = createSemaphore(2);
    expect(semaphore.capacity).toBe(2);
    expect(semaphore.available).toBe(2);

    const firstPermit = semaphore.tryAcquire();
    expect(firstPermit).not.toBeNull();
    const secondPermit = await semaphore.acquire();
    expect(semaphore.available).toBe(0);
    expect(semaphore.tryAcquire()).toBeNull();

    const abortController = new AbortController();
    const cancelledAcquire = semaphore.acquire({ signal: abortController.signal });
    expect(semaphore.pendingCount).toBe(1);
    abortController.abort(new Error("cancelled wait"));
    await expect(cancelledAcquire).rejects.toThrow("cancelled wait");
    expect(semaphore.pendingCount).toBe(0);

    const waitingAcquire = semaphore.acquire();
    expect(semaphore.pendingCount).toBe(1);
    firstPermit?.[Symbol.dispose]();
    const thirdPermit = await waitingAcquire;
    expect(semaphore.pendingCount).toBe(0);
    expect(semaphore.available).toBe(0);

    secondPermit[Symbol.dispose]();
    thirdPermit[Symbol.dispose]();
    expect(semaphore.available).toBe(2);
  });
});
