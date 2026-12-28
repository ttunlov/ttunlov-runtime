import { createChannelPair, openBroadcastChannel } from "ttunlov:runtime/channels";
import { StructuredCloneError } from "ttunlov:serialize/structured-clone";
import { expect } from "ttunlov:test/expect";
import { describe, test } from "ttunlov:test/runner";

function flushMicrotasks(): Promise<void> {
  return new Promise((resolve) => {
    queueMicrotask(() => {
      setTimeout(resolve, 10);
    });
  });
}

describe("ttunlov:runtime/channels", () => {
  test("createChannelPair delivers structured-clone messages between firstChannel and secondChannel", async () => {
    const { firstChannel, secondChannel } = createChannelPair<{
      createdAt: Date;
      label: string;
    }>();
    const received: { createdAt: Date; label: string }[] = [];

    using subscription = secondChannel.onMessage((message) => {
      received.push(message);
    });

    const timestamp = new Date("2026-06-01T12:00:00.000Z");
    firstChannel.send({ createdAt: timestamp, label: "ping" });
    await flushMicrotasks();

    expect(received).toHaveLength(1);
    expect(received[0]?.label).toBe("ping");
    expect(received[0]?.createdAt).toBeInstanceOf(Date);
    expect(received[0]?.createdAt.getTime()).toBe(timestamp.getTime());

    subscription[Symbol.dispose]();
    firstChannel.close();
    secondChannel.close();
    expect(firstChannel.disposed).toBe(true);
    expect(secondChannel.disposed).toBe(true);
  });

  test("createChannelPair rejects non-cloneable messages with StructuredCloneError", () => {
    const { firstChannel, secondChannel } = createChannelPair<unknown>();
    expect(() => firstChannel.send(() => "nope")).toThrow(StructuredCloneError);
    firstChannel.close();
    secondChannel.close();
  });

  test("createChannelPair supports sending before listener registration", async () => {
    const { firstChannel, secondChannel } = createChannelPair<string>();
    firstChannel.send("queued-before-subscribe");

    const received: string[] = [];
    using subscription = secondChannel.onMessage((message) => {
      received.push(message);
    });
    await flushMicrotasks();

    expect(received).toEqual(["queued-before-subscribe"]);
    subscription[Symbol.dispose]();
    firstChannel.close();
    secondChannel.close();
  });

  test("openBroadcastChannel delivers messages to other handles with the same name", async () => {
    const channelName = `ttunlov-test-broadcast-${String(Date.now())}`;
    using receiver = openBroadcastChannel<{ value: number }>(channelName);
    using sender = openBroadcastChannel<{ value: number }>(channelName);
    const received: number[] = [];

    using subscription = receiver.onMessage((message) => {
      received.push(message.value);
    });

    sender.send({ value: 42 });
    await flushMicrotasks();

    expect(received).toEqual([42]);
    subscription[Symbol.dispose]();
  });

  test("openBroadcastChannel throws after close", () => {
    const channel = openBroadcastChannel<string>(`ttunlov-closed-${String(Date.now())}`);
    channel.close();
    expect(channel.disposed).toBe(true);
    expect(() => channel.send("after-close")).toThrow();
  });
});
