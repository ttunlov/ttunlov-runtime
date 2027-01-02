/**
 * Tests for the ambient `navigator.locks` (`LockManager`) Web Locks API veneer
 * covering exclusive/shared modes, `ifAvailable`, `steal`, `AbortSignal`
 * cancellation, `query()` snapshots, and Web IDL error validation.
 */
import { assertIsError } from "ttunlov:test/asserts";
import { expect } from "ttunlov:test/expect";
import { describe, test } from "ttunlov:test/runner";

describe("navigator.locks", () => {
  test("serializes exclusive locks and allows concurrent shared holders", async () => {
    const events: string[] = [];
    const firstEntered = Promise.withResolvers<void>();
    const releaseFirst = Promise.withResolvers<void>();

    const firstTask = navigator.locks.request("web-locks-exclusive-test", async (lock) => {
      expect(lock).not.toBeNull();
      expect(lock?.name).toBe("web-locks-exclusive-test");
      expect(lock?.mode).toBe("exclusive");
      events.push("first:start");
      firstEntered.resolve();
      await releaseFirst.promise;
      events.push("first:end");
      return "first";
    });

    await firstEntered.promise;

    const secondTask = navigator.locks.request("web-locks-exclusive-test", (lock) => {
      expect(lock?.name).toBe("web-locks-exclusive-test");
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

    const bothEntered = Promise.withResolvers<void>();
    let activeHolders = 0;
    let maximumActiveHolders = 0;

    const acquireShared = (): Promise<string> =>
      navigator.locks.request("web-locks-shared-test", { mode: "shared" }, async (lock) => {
        expect(lock?.mode).toBe("shared");
        activeHolders += 1;
        if (activeHolders > maximumActiveHolders) {
          maximumActiveHolders = activeHolders;
        }
        if (activeHolders === 2) {
          bothEntered.resolve();
        }
        await bothEntered.promise;
        activeHolders -= 1;
        return "ok";
      });

    const results = await Promise.all([acquireShared(), acquireShared()]);
    expect(results).toEqual(["ok", "ok"]);
    expect(maximumActiveHolders).toBe(2);
  });

  test("supports ifAvailable, steal, query(), and rejects conflicting options", async () => {
    const held = Promise.withResolvers<void>();
    const release = Promise.withResolvers<void>();

    const holder = navigator.locks.request("web-locks-options-test", async () => {
      held.resolve();
      await release.promise;
    });

    await held.promise;

    const immediateResult = await navigator.locks.request(
      "web-locks-options-test",
      { ifAvailable: true },
      (lock) => lock,
    );
    expect(immediateResult).toBeNull();

    const snapshot = await navigator.locks.query();
    expect(snapshot.held?.some((entry) => entry.name === "web-locks-options-test")).toBe(true);

    let invalidError: unknown;
    try {
      await navigator.locks.request(
        "web-locks-options-test",
        { ifAvailable: true, steal: true },
        () => {},
      );
    } catch (error: unknown) {
      invalidError = error;
    }
    assertIsError(invalidError, DOMException);
    expect(invalidError.name).toBe("NotSupportedError");

    const stolen = await navigator.locks.request(
      "web-locks-options-test",
      { steal: true },
      (lock) => lock?.name ?? null,
    );
    expect(stolen).toBe("web-locks-options-test");

    release.resolve();
    await holder;
  });

  test("rejects pre-aborted and pending requests with AbortError", async () => {
    const preAborted = new AbortController();
    preAborted.abort();

    let preAbortError: unknown;
    try {
      await navigator.locks.request(
        "web-locks-abort-test",
        { signal: preAborted.signal },
        () => "unreachable",
      );
    } catch (error: unknown) {
      preAbortError = error;
    }
    assertIsError(preAbortError, DOMException);
    expect(preAbortError.name).toBe("AbortError");

    const held = Promise.withResolvers<void>();
    const release = Promise.withResolvers<void>();
    const holder = navigator.locks.request("web-locks-pending-abort-test", async () => {
      held.resolve();
      await release.promise;
    });
    await held.promise;

    const pendingController = new AbortController();
    const waitingRequest = navigator.locks.request(
      "web-locks-pending-abort-test",
      { signal: pendingController.signal },
      () => "unreachable",
    );
    pendingController.abort();

    let pendingAbortError: unknown;
    try {
      await waitingRequest;
    } catch (error: unknown) {
      pendingAbortError = error;
    }
    assertIsError(pendingAbortError, DOMException);
    expect(pendingAbortError.name).toBe("AbortError");

    release.resolve();
    await holder;
  });
});
