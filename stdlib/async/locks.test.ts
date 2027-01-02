/**
 * Tests for `ttunlov:async/locks` covering exclusive and shared acquisition,
 * `ifAvailable`, `steal`, `AbortSignal` cancellation, unique local symbols,
 * registered `Symbol.for()` symbols, `queryLocks()` snapshots, and shared
 * contention with `navigator.locks`.
 */
import { LOCK_MODES, queryLocks, withLock } from "ttunlov:async/locks";
import { expect } from "ttunlov:test/expect";
import { describe, test } from "ttunlov:test/runner";

function createDeferred(): {
  readonly promise: Promise<void>;
  readonly resolve: () => void;
} {
  let resolvePromise: (() => void) | undefined;
  const promise = new Promise<void>((resolve) => {
    resolvePromise = resolve;
  });
  return {
    promise,
    resolve(): void {
      if (resolvePromise !== undefined) {
        resolvePromise();
      }
    },
  };
}

describe("ttunlov:async/locks", () => {
  test("serializes exclusive locks on the same string name", async () => {
    const events: string[] = [];
    const firstEntered = createDeferred();
    const releaseFirst = createDeferred();

    const firstTask = withLock("locks-exclusive-test", async (lockHandle) => {
      expect(lockHandle).not.toBeNull();
      expect(lockHandle?.name).toBe("locks-exclusive-test");
      expect(lockHandle?.mode).toBe(LOCK_MODES.exclusive);
      events.push("first:start");
      firstEntered.resolve();
      await releaseFirst.promise;
      events.push("first:end");
      return "first";
    });

    await firstEntered.promise;

    const secondTask = withLock("locks-exclusive-test", (lockHandle) => {
      expect(lockHandle?.name).toBe("locks-exclusive-test");
      events.push("second:start");
      return "second";
    });

    await Promise.resolve();
    expect(events).toEqual(["first:start"]);

    releaseFirst.resolve();
    const [firstResult, secondResult] = await Promise.all([firstTask, secondTask]);
    expect(firstResult).toBe("first");
    expect(secondResult).toBe("second");
    expect(events).toEqual(["first:start", "first:end", "second:start"]);
  });

  test("allows concurrent shared lock holders", async () => {
    const bothEntered = createDeferred();
    let activeHolders = 0;
    let maxActiveHolders = 0;

    const acquireShared = (): Promise<string> =>
      withLock(
        "locks-shared-test",
        async (lockHandle) => {
          expect(lockHandle?.mode).toBe(LOCK_MODES.shared);
          activeHolders += 1;
          if (activeHolders > maxActiveHolders) {
            maxActiveHolders = activeHolders;
          }
          if (activeHolders === 2) {
            bothEntered.resolve();
          }
          await bothEntered.promise;
          activeHolders -= 1;
          return "ok";
        },
        { mode: LOCK_MODES.shared },
      );

    const results = await Promise.all([acquireShared(), acquireShared()]);
    expect(results).toEqual(["ok", "ok"]);
    expect(maxActiveHolders).toBe(2);
  });

  test("passes null when ifAvailable is true and lock is already held", async () => {
    const held = createDeferred();
    const release = createDeferred();

    const holder = withLock("locks-if-available-test", async () => {
      held.resolve();
      await release.promise;
    });

    await held.promise;

    const immediateResult = await withLock("locks-if-available-test", (lockHandle) => lockHandle, {
      ifAvailable: true,
    });
    expect(immediateResult).toBeNull();

    release.resolve();
    await holder;
  });

  test("rejects when ifAvailable and steal are both true", async () => {
    let caughtError: unknown;
    try {
      await withLock("locks-invalid-options-test", () => {}, {
        ifAvailable: true,
        steal: true,
      });
    } catch (error: unknown) {
      caughtError = error;
    }

    expect(caughtError).toBeInstanceOf(DOMException);
    if (caughtError instanceof DOMException) {
      expect(caughtError.name).toBe("NotSupportedError");
    }
  });

  test("supports steal option to acquire immediately", async () => {
    const held = createDeferred();
    const release = createDeferred();

    const initialHolder = withLock("locks-steal-test", async () => {
      held.resolve();
      await release.promise;
    });

    await held.promise;

    const stolen = await withLock("locks-steal-test", (lockHandle) => lockHandle?.name, {
      steal: true,
    });
    expect(stolen).toBe("locks-steal-test");

    release.resolve();
    await initialHolder;
  });

  test("aborts immediately when signal is already aborted", async () => {
    const controller = new AbortController();
    controller.abort();

    let caughtError: unknown;
    try {
      await withLock("locks-pre-aborted-test", () => "unreachable", {
        signal: controller.signal,
      });
    } catch (error: unknown) {
      caughtError = error;
    }

    expect(caughtError).toBeInstanceOf(DOMException);
    if (caughtError instanceof DOMException) {
      expect(caughtError.name).toBe("AbortError");
    }
  });

  test("aborts a pending lock request when signal fires", async () => {
    const held = createDeferred();
    const release = createDeferred();
    const controller = new AbortController();

    const holder = withLock("locks-pending-abort-test", async () => {
      held.resolve();
      await release.promise;
    });

    await held.promise;

    const waitingRequest = withLock("locks-pending-abort-test", () => "unreachable", {
      signal: controller.signal,
    });
    controller.abort();

    let caughtError: unknown;
    try {
      await waitingRequest;
    } catch (error: unknown) {
      caughtError = error;
    }

    expect(caughtError).toBeInstanceOf(DOMException);
    if (caughtError instanceof DOMException) {
      expect(caughtError.name).toBe("AbortError");
    }

    release.resolve();
    await holder;
  });

  test("preserves unique local symbols and keeps distinct symbols isolated", async () => {
    const firstSymbol = Symbol("local-lock");
    const secondSymbol = Symbol("local-lock");
    const firstHeld = createDeferred();
    const releaseFirst = createDeferred();

    const firstTask = withLock(firstSymbol, async (lockHandle) => {
      expect(lockHandle?.name).toBe(firstSymbol);
      const snapshot = await queryLocks();
      expect(snapshot.held.some((entry) => entry.name === firstSymbol)).toBe(true);
      firstHeld.resolve();
      await releaseFirst.promise;
      return lockHandle?.name;
    });

    await firstHeld.promise;

    const secondName = await withLock(secondSymbol, (lockHandle) => lockHandle?.name, {
      ifAvailable: true,
    });
    expect(secondName).toBe(secondSymbol);

    releaseFirst.resolve();
    expect(await firstTask).toBe(firstSymbol);
  });

  test("preserves registered Symbol.for() names and shares contention", async () => {
    const globalSymbol = Symbol.for("ttunlov.test.shared-lock");
    const sameGlobalSymbol = Symbol.for("ttunlov.test.shared-lock");
    const held = createDeferred();
    const release = createDeferred();

    const holder = withLock(globalSymbol, async (lockHandle) => {
      expect(lockHandle?.name).toBe(globalSymbol);
      const snapshot = await queryLocks();
      expect(snapshot.held.some((entry) => entry.name === sameGlobalSymbol)).toBe(true);
      held.resolve();
      await release.promise;
    });

    await held.promise;

    const contended = await withLock(sameGlobalSymbol, (lockHandle) => lockHandle, {
      ifAvailable: true,
    });
    expect(contended).toBeNull();

    release.resolve();
    await holder;
  });

  test("interoperates with navigator.locks on string lock names", async () => {
    const held = createDeferred();
    const release = createDeferred();

    const asyncHolder = withLock("locks-interop-test", async () => {
      held.resolve();
      await release.promise;
    });

    await held.promise;

    const webAttempt = await navigator.locks.request(
      "locks-interop-test",
      { ifAvailable: true },
      (lock) => lock,
    );
    expect(webAttempt).toBeNull();

    const webSnapshot = await navigator.locks.query();
    expect(webSnapshot.held?.some((entry) => entry.name === "locks-interop-test")).toBe(true);

    let invalidWebError: unknown;
    try {
      await navigator.locks.request(
        "locks-interop-test",
        { ifAvailable: true, steal: true },
        () => {},
      );
    } catch (error: unknown) {
      invalidWebError = error;
    }
    expect(invalidWebError).toBeInstanceOf(DOMException);
    if (invalidWebError instanceof DOMException) {
      expect(invalidWebError.name).toBe("NotSupportedError");
    }

    release.resolve();
    await asyncHolder;
  });
});
