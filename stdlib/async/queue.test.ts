import {
  createAsyncQueue,
  QUEUE_OVERFLOW,
  QueueClosedError,
  QueueFullError,
} from "ttunlov:async/queue";
import { expect } from "ttunlov:test/expect";
import { describe, test } from "ttunlov:test/runner";

async function collectQueue<Item>(receiver: Readonly<AsyncIterable<Item>>): Promise<Item[]> {
  const collected: Item[] = [];
  for await (const item of receiver) {
    collected.push(item);
  }
  return collected;
}

describe("ttunlov:async/queue", () => {
  test("validates capacity and overflow options", () => {
    expect(() => createAsyncQueue({ capacity: 0 })).toThrow(RangeError);
    expect(() => createAsyncQueue({ capacity: -2 })).toThrow(RangeError);
    expect(() => createAsyncQueue({ capacity: 1.5 })).toThrow(RangeError);
    // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- intentional invalid-type input for runtime validation test
    expect(() => createAsyncQueue({ overflow: "invalid" as never })).toThrow(RangeError);
  });

  test("delivers FIFO items across async iteration and drains buffered items on sender dispose", async () => {
    const [sender, receiver] = createAsyncQueue<string>();
    expect(receiver.capacity).toBe(Number.POSITIVE_INFINITY);

    await sender.push("first");
    expect(sender.tryPush("second")).toBe(true);
    expect(receiver.size).toBe(2);

    sender[Symbol.dispose]();
    expect(sender.disposed).toBe(true);
    expect(sender.closed).toBe(true);
    expect(receiver.closed).toBe(false);

    expect(await collectQueue(receiver)).toEqual(["first", "second"]);
    expect(receiver.size).toBe(0);
    expect(receiver.closed).toBe(true);
    await expect(sender.push("after-close")).rejects.toThrow(QueueClosedError);
  });

  test("applies backpressure when bounded with block policy and supports per-op abort", async () => {
    const [sender, receiver] = createAsyncQueue<number>({ capacity: 2 });
    await sender.push(1);
    await sender.push(2);
    expect(sender.tryPush(3)).toBe(false);

    let thirdResolved = false;
    const thirdPush = (async (): Promise<void> => {
      await sender.push(3);
      thirdResolved = true;
    })();

    const abortController = new AbortController();
    const abortedPush = sender.push(4, { signal: abortController.signal });
    abortController.abort(new Error("push cancelled"));
    await expect(abortedPush).rejects.toThrow("push cancelled");
    expect(thirdResolved).toBe(false);

    const first = await receiver.pull();
    expect(first).toEqual({ done: false, value: 1 });
    await thirdPush;
    expect(thirdResolved).toBe(true);

    sender[Symbol.dispose]();
    expect(await collectQueue(receiver)).toEqual([2, 3]);
  });

  test("supports dropOldest, dropNewest, and throw overflow policies", async () => {
    const [oldestSender, oldestReceiver] = createAsyncQueue<number>({
      capacity: 2,
      overflow: QUEUE_OVERFLOW.dropOldest,
    });
    await oldestSender.push(1);
    await oldestSender.push(2);
    expect(oldestSender.tryPush(3)).toBe(true);
    await oldestSender.push(4);
    oldestSender[Symbol.dispose]();
    expect(await collectQueue(oldestReceiver)).toEqual([3, 4]);

    const [newestSender, newestReceiver] = createAsyncQueue<number>({
      capacity: 2,
      overflow: QUEUE_OVERFLOW.dropNewest,
    });
    await newestSender.push(1);
    await newestSender.push(2);
    expect(newestSender.tryPush(3)).toBe(false);
    await newestSender.push(4);
    newestSender[Symbol.dispose]();
    expect(await collectQueue(newestReceiver)).toEqual([1, 2]);

    const [throwSender, throwReceiver] = createAsyncQueue<number>({
      capacity: 1,
      overflow: QUEUE_OVERFLOW.throw,
    });
    await throwSender.push(1);
    expect(throwSender.tryPush(2)).toBe(false);
    await expect(throwSender.push(2)).rejects.toThrow(QueueFullError);
    throwReceiver[Symbol.dispose]();
  });

  test("propagates sender.fail, receiver dispose, and lifecycle signal abort", async () => {
    const [failSender, failReceiver] = createAsyncQueue<string>();
    const pendingPull = failReceiver.pull();
    failSender.fail(new Error("producer crashed"));
    await expect(pendingPull).rejects.toThrow("producer crashed");
    expect(failSender.closed).toBe(true);
    expect(failReceiver.closed).toBe(true);

    const [closeSender, closeReceiver] = createAsyncQueue<number>({ capacity: 1 });
    await closeSender.push(1);
    const blockedPush = closeSender.push(2);
    closeReceiver[Symbol.dispose]();
    await expect(blockedPush).rejects.toThrow(QueueClosedError);

    const lifecycleController = new AbortController();
    const [signalSender, signalReceiver] = createAsyncQueue<string>({
      signal: lifecycleController.signal,
    });
    const waitingPull = signalReceiver.pull();
    lifecycleController.abort(new Error("lifecycle aborted"));
    await expect(waitingPull).rejects.toThrow("lifecycle aborted");
    expect(signalSender.closed).toBe(true);
  });
});
