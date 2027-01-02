/**
 * Tests for `ttunlov:async/mutex` covering unnamed and named mutual exclusion,
 * FIFO queueing, synchronous `tryLock()`, `using` disposal, `AbortSignal`
 * cancellation, `Symbol` vs `Symbol.for()` isolation, and `navigator.locks`
 * interoperability on string names.
 */
import { createMutex } from "ttunlov:async/mutex";
import { assertIsError } from "ttunlov:test/asserts";
import { expect } from "ttunlov:test/expect";
import { describe, test } from "ttunlov:test/runner";

describe("ttunlov:async/mutex", () => {
  test("auto-generates unique local symbol names when omitted", () => {
    const firstMutex = createMutex();
    const secondMutex = createMutex();

    expect(typeof firstMutex.name).toBe("symbol");
    expect(typeof secondMutex.name).toBe("symbol");
    expect(firstMutex.name).not.toBe(secondMutex.name);

    using firstGuard = firstMutex.tryLock();
    using secondGuard = secondMutex.tryLock();
    expect(firstGuard).not.toBeNull();
    expect(secondGuard).not.toBeNull();
  });

  test("serializes exclusive lock acquisition in FIFO order and releases on dispose", async () => {
    const mutex = createMutex("mutex-fifo-test");
    expect(mutex.name).toBe("mutex-fifo-test");

    const order: string[] = [];
    const firstGuard = await mutex.lock();
    expect(firstGuard.disposed).toBe(false);
    expect(mutex.tryLock()).toBeNull();
    order.push("first:acquired");

    const secondTask = (async () => {
      using secondGuard = await mutex.lock();
      expect(secondGuard.disposed).toBe(false);
      order.push("second:acquired");
    })();

    const thirdTask = (async () => {
      using thirdGuard = await mutex.lock();
      expect(thirdGuard.disposed).toBe(false);
      order.push("third:acquired");
    })();

    await Promise.resolve();
    expect(order).toEqual(["first:acquired"]);

    firstGuard[Symbol.dispose]();
    expect(firstGuard.disposed).toBe(true);
    // Repeat disposal must be idempotent and never release another holder's lock.
    firstGuard[Symbol.dispose]();

    await Promise.all([secondTask, thirdTask]);
    expect(order).toEqual(["first:acquired", "second:acquired", "third:acquired"]);

    using finalGuard = mutex.tryLock();
    expect(finalGuard).not.toBeNull();
  });

  test("coordinates across instances sharing a string name or Symbol.for() key", () => {
    const firstNamed = createMutex("mutex-shared-string-test");
    const secondNamed = createMutex("mutex-shared-string-test");

    {
      using guard = firstNamed.tryLock();
      expect(guard).not.toBeNull();
      expect(secondNamed.tryLock()).toBeNull();
    }
    using afterNamed = secondNamed.tryLock();
    expect(afterNamed).not.toBeNull();

    const firstGlobal = createMutex(Symbol.for("ttunlov.test.mutex.global"));
    const secondGlobal = createMutex(Symbol.for("ttunlov.test.mutex.global"));
    expect(firstGlobal.name).toBe(Symbol.for("ttunlov.test.mutex.global"));

    {
      using guard = firstGlobal.tryLock();
      expect(guard).not.toBeNull();
      expect(secondGlobal.tryLock()).toBeNull();
    }
    using afterGlobal = secondGlobal.tryLock();
    expect(afterGlobal).not.toBeNull();
  });

  test("isolates distinct local Symbol() names", () => {
    const firstSymbol = Symbol("local-mutex");
    const secondSymbol = Symbol("local-mutex");
    const firstMutex = createMutex(firstSymbol);
    const secondMutex = createMutex(secondSymbol);

    expect(firstMutex.name).toBe(firstSymbol);
    expect(secondMutex.name).toBe(secondSymbol);

    using firstGuard = firstMutex.tryLock();
    using secondGuard = secondMutex.tryLock();
    expect(firstGuard).not.toBeNull();
    expect(secondGuard).not.toBeNull();
  });

  test("rejects immediately when signal is already aborted", async () => {
    const mutex = createMutex();
    const controller = new AbortController();
    controller.abort();

    let caughtError: unknown;
    try {
      await mutex.lock({ signal: controller.signal });
    } catch (error: unknown) {
      caughtError = error;
    }

    assertIsError(caughtError, DOMException);
    expect(caughtError.name).toBe("AbortError");
  });

  test("aborts a pending lock wait with the signal abort reason", async () => {
    const mutex = createMutex();
    using heldGuard = mutex.tryLock();
    expect(heldGuard).not.toBeNull();

    const controller = new AbortController();
    const waitingLock = mutex.lock({ signal: controller.signal });
    controller.abort(new Error("cancelled mutex wait"));

    await expect(waitingLock).rejects.toThrow("cancelled mutex wait");
  });

  test("shares string lock namespace with navigator.locks", async () => {
    const mutex = createMutex("mutex-web-interop-test");

    {
      using guard = mutex.tryLock();
      expect(guard).not.toBeNull();

      const webAttempt = await navigator.locks.request(
        "mutex-web-interop-test",
        { ifAvailable: true },
        (lock) => lock,
      );
      expect(webAttempt).toBeNull();
    }

    const webGranted = await navigator.locks.request(
      "mutex-web-interop-test",
      { ifAvailable: true },
      (lock) => lock?.name ?? null,
    );
    expect(webGranted).toBe("mutex-web-interop-test");
  });
});
