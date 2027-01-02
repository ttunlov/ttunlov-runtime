/**
 * Tests for `ttunlov:async/rwlock` covering concurrent readers, exclusive
 * writers, FIFO fairness, synchronous `tryRead()` / `tryWrite()`, `using`
 * disposal, `AbortSignal` cancellation, named coordination, and
 * `navigator.locks` interoperability.
 */
import { createRWLock } from "ttunlov:async/rwlock";
import { assertIsError } from "ttunlov:test/asserts";
import { expect } from "ttunlov:test/expect";
import { describe, test } from "ttunlov:test/runner";

describe("ttunlov:async/rwlock", () => {
  test("auto-generates unique local symbol names when omitted", () => {
    const firstLock = createRWLock();
    const secondLock = createRWLock();

    expect(typeof firstLock.name).toBe("symbol");
    expect(typeof secondLock.name).toBe("symbol");
    expect(firstLock.name).not.toBe(secondLock.name);

    using firstWrite = firstLock.tryWrite();
    using secondWrite = secondLock.tryWrite();
    expect(firstWrite).not.toBeNull();
    expect(secondWrite).not.toBeNull();
  });

  test("allows multiple concurrent readers while blocking writers", async () => {
    const rwlock = createRWLock("rwlock-concurrent-readers-test");
    expect(rwlock.name).toBe("rwlock-concurrent-readers-test");

    const firstReader = await rwlock.read();
    const secondReader = rwlock.tryRead();
    expect(firstReader.disposed).toBe(false);
    expect(secondReader).not.toBeNull();
    expect(rwlock.tryWrite()).toBeNull();

    const events: string[] = [];
    const writerTask = (async () => {
      using writerGuard = await rwlock.write();
      expect(writerGuard.disposed).toBe(false);
      events.push("writer:acquired");
    })();

    // While a writer is queued ahead, a new synchronous tryRead must not starve it.
    expect(rwlock.tryRead()).toBeNull();

    firstReader[Symbol.dispose]();
    expect(firstReader.disposed).toBe(true);
    await Promise.resolve();
    expect(events).toEqual([]);

    secondReader?.[Symbol.dispose]();
    await writerTask;
    expect(events).toEqual(["writer:acquired"]);

    using postWriteReader = rwlock.tryRead();
    expect(postWriteReader).not.toBeNull();
  });

  test("blocks readers and other writers while a writer holds the lock", async () => {
    const rwlock = createRWLock();
    const events: string[] = [];

    const writerGuard = await rwlock.write();
    expect(rwlock.tryRead()).toBeNull();
    expect(rwlock.tryWrite()).toBeNull();

    const readerTask = (async () => {
      using readGuard = await rwlock.read();
      expect(readGuard.disposed).toBe(false);
      events.push("reader:acquired");
    })();

    const secondWriterTask = (async () => {
      using secondWriteGuard = await rwlock.write();
      expect(secondWriteGuard.disposed).toBe(false);
      events.push("second-writer:acquired");
    })();

    await Promise.resolve();
    expect(events).toEqual([]);

    writerGuard[Symbol.dispose]();
    writerGuard[Symbol.dispose]();

    await Promise.all([readerTask, secondWriterTask]);
    expect(events).toEqual(["reader:acquired", "second-writer:acquired"]);
  });

  test("coordinates across instances sharing a string name or Symbol.for() key", () => {
    const firstNamed = createRWLock("rwlock-shared-string-test");
    const secondNamed = createRWLock("rwlock-shared-string-test");

    {
      using writeGuard = firstNamed.tryWrite();
      expect(writeGuard).not.toBeNull();
      expect(secondNamed.tryRead()).toBeNull();
      expect(secondNamed.tryWrite()).toBeNull();
    }
    using afterNamed = secondNamed.tryRead();
    expect(afterNamed).not.toBeNull();

    const firstGlobal = createRWLock(Symbol.for("ttunlov.test.rwlock.global"));
    const secondGlobal = createRWLock(Symbol.for("ttunlov.test.rwlock.global"));

    {
      using writeGuard = firstGlobal.tryWrite();
      expect(writeGuard).not.toBeNull();
      expect(secondGlobal.tryWrite()).toBeNull();
    }
    using afterGlobal = secondGlobal.tryWrite();
    expect(afterGlobal).not.toBeNull();
  });

  test("cancels pre-aborted and pending read/write waits via AbortSignal", async () => {
    const rwlock = createRWLock();
    const preAborted = new AbortController();
    preAborted.abort();

    let readError: unknown;
    try {
      await rwlock.read({ signal: preAborted.signal });
    } catch (error: unknown) {
      readError = error;
    }
    assertIsError(readError, DOMException);
    expect(readError.name).toBe("AbortError");

    let writeError: unknown;
    try {
      await rwlock.write({ signal: preAborted.signal });
    } catch (error: unknown) {
      writeError = error;
    }
    assertIsError(writeError, DOMException);
    expect(writeError.name).toBe("AbortError");

    using writeGuard = rwlock.tryWrite();
    expect(writeGuard).not.toBeNull();

    const pendingReadController = new AbortController();
    const pendingRead = rwlock.read({ signal: pendingReadController.signal });
    pendingReadController.abort(new Error("cancelled read wait"));
    await expect(pendingRead).rejects.toThrow("cancelled read wait");

    const pendingWriteController = new AbortController();
    const pendingWrite = rwlock.write({ signal: pendingWriteController.signal });
    pendingWriteController.abort(new Error("cancelled write wait"));
    await expect(pendingWrite).rejects.toThrow("cancelled write wait");
  });

  test("shares string lock namespace with navigator.locks", async () => {
    const rwlock = createRWLock("rwlock-web-interop-test");

    {
      using readGuard = rwlock.tryRead();
      expect(readGuard).not.toBeNull();

      const sharedWebAttempt = await navigator.locks.request(
        "rwlock-web-interop-test",
        { mode: "shared", ifAvailable: true },
        (lock) => lock?.mode ?? null,
      );
      expect(sharedWebAttempt).toBe("shared");

      const exclusiveWebAttempt = await navigator.locks.request(
        "rwlock-web-interop-test",
        { mode: "exclusive", ifAvailable: true },
        (lock) => lock,
      );
      expect(exclusiveWebAttempt).toBeNull();
    }

    const exclusiveAfterRelease = await navigator.locks.request(
      "rwlock-web-interop-test",
      { mode: "exclusive", ifAvailable: true },
      (lock) => lock?.name ?? null,
    );
    expect(exclusiveAfterRelease).toBe("rwlock-web-interop-test");
  });
});
