import { createTaskGroup, TaskGroupClosedError } from "ttunlov:async/group";
import { delayMilliseconds } from "ttunlov:test/_internal/streams";
import { assertIsError } from "ttunlov:test/asserts";
import { expect } from "ttunlov:test/expect";
import { describe, test } from "ttunlov:test/runner";

describe("ttunlov:async/group", () => {
  test("tracks spawned and external promises, including nested tasks spawned during drain", async () => {
    const order: string[] = [];
    await using group = createTaskGroup();

    const firstResult = group.run(async () => {
      await delayMilliseconds(5);
      order.push("first");
      void group.run(async () => {
        await delayMilliseconds(5);
        order.push("nested");
      });
      return 42;
    });

    const external = Promise.withResolvers<void>();
    void group.track(external.promise);
    expect(group.size).toBe(2);

    external.resolve();
    await group.drain();

    expect(await firstResult).toBe(42);
    expect(order).toEqual(["first", "nested"]);
    expect(group.size).toBe(0);
  });

  test("failFast aborts sibling tasks and rethrows first error after all tasks settle", async () => {
    let siblingAborted = false;
    let siblingCleanedUp = false;

    const group = createTaskGroup({ failFast: true });

    void group.run(async (signal) => {
      await new Promise<void>((resolve) => {
        signal.addEventListener(
          "abort",
          () => {
            siblingAborted = true;
            setTimeout(() => {
              siblingCleanedUp = true;
              resolve();
            }, 5);
          },
          { once: true },
        );
      });
    });

    void group.run(async () => {
      await delayMilliseconds(5);
      throw new Error("worker failed");
    });

    await expect(group.drain()).rejects.toThrow("worker failed");
    expect(siblingAborted).toBe(true);
    expect(siblingCleanedUp).toBe(true);
    expect(group.size).toBe(0);

    await group[Symbol.asyncDispose]();
    expect(group.disposed).toBe(true);
    expect(() => group.track(Promise.resolve())).toThrow(TaskGroupClosedError);
  });

  test("routes errors to onError without rejecting drain and supports drain cancellation", async () => {
    const errors: unknown[] = [];
    const group = createTaskGroup({
      onError(error) {
        errors.push(error);
      },
    });

    void group.run(() => {
      throw new Error("captured error");
    });

    await group.drain();
    expect(errors).toHaveLength(1);
    const firstError: unknown = errors[0];
    assertIsError(firstError, Error);
    expect(firstError.message).toBe("captured error");

    const pending = Promise.withResolvers<void>();
    void group.track(pending.promise);

    const drainController = new AbortController();
    const drainPromise = group.drain({ signal: drainController.signal });
    drainController.abort(new Error("stop waiting"));
    await expect(drainPromise).rejects.toThrow("stop waiting");
    expect(group.signal.aborted).toBe(false);

    pending.resolve();
    await group[Symbol.asyncDispose]();
  });
});
