/* oxlint-disable unicorn/require-post-message-target-origin -- ttunlov Channel/Broadcast postMessage is not window.postMessage */
import { createAbortScope } from "ttunlov:async/abort";
import { ChannelError, createChannel, openBroadcast } from "ttunlov:runtime/channels";
import { StructuredCloneError } from "ttunlov:serialize/structured-clone";
import { expect } from "ttunlov:test/expect";
import { describe, test } from "ttunlov:test/runner";

function createDeferredMessage<TMessage>(timeoutMilliseconds = 2000): {
  readonly wait: () => Promise<TMessage>;
  readonly resolve: (message: TMessage) => void;
} {
  let resolvePromise: ((message: TMessage) => void) | undefined;
  const promise = new Promise<TMessage>((resolve) => {
    resolvePromise = resolve;
  });
  return {
    async wait(): Promise<TMessage> {
      using scope = createAbortScope({ timeoutMilliseconds });
      return await scope.race(promise);
    },
    resolve(message: TMessage) {
      resolvePromise?.(message);
    },
  };
}

describe("ttunlov:runtime/channels", () => {
  test("createChannel delivers structured-clone messages between paired endpoints", async () => {
    type TimestampedLabel = { readonly createdAt: Readonly<Date>; readonly label: string };
    const [left, right] = createChannel<TimestampedLabel>();
    const received: TimestampedLabel[] = [];
    const firstMessage = createDeferredMessage<TimestampedLabel>();

    using subscription = right.onMessage((message) => {
      received.push(message);
      firstMessage.resolve(message);
    });

    const timestamp = new Date("2026-06-01T12:00:00.000Z");
    left.postMessage({ createdAt: timestamp, label: "ping" });
    await firstMessage.wait();

    expect(received).toHaveLength(1);
    expect(received[0]?.label).toBe("ping");
    expect(received[0]?.createdAt).toBeInstanceOf(Date);
    expect(received[0]?.createdAt.getTime()).toBe(timestamp.getTime());

    subscription[Symbol.dispose]();
    left[Symbol.dispose]();
    right[Symbol.dispose]();
    expect(left.disposed).toBe(true);
    expect(right.disposed).toBe(true);
  });

  test("createChannel supports asymmetric request/response typing and transferable options", async () => {
    type RequestMessage = { readonly bytes: Readonly<Uint8Array>; readonly kind: "hash" };
    type ResponseMessage = { readonly length: number };

    const [client, server] = createChannel<RequestMessage, ResponseMessage>();
    using clientHandle = client;
    using serverHandle = server;

    const replies: ResponseMessage[] = [];
    const firstReply = createDeferredMessage<ResponseMessage>();
    using serverSubscription = serverHandle.onMessage((request) => {
      serverHandle.postMessage({ length: request.bytes.byteLength });
    });
    using clientSubscription = clientHandle.onMessage((response) => {
      replies.push(response);
      firstReply.resolve(response);
    });

    const payload = new Uint8Array([1, 2, 3, 4]);
    clientHandle.postMessage({ bytes: payload, kind: "hash" }, { transfer: [payload.buffer] });
    await firstReply.wait();

    expect(replies).toEqual([{ length: 4 }]);
    expect(serverSubscription.disposed).toBe(false);
    expect(clientSubscription.disposed).toBe(false);
  });

  test("createChannel rejects non-cloneable messages with StructuredCloneError", () => {
    const [left, right] = createChannel();
    using leftHandle = left;
    using rightHandle = right;
    expect(() => {
      leftHandle.postMessage(() => "nope");
    }).toThrow(StructuredCloneError);
    expect(rightHandle.disposed).toBe(false);
  });

  test("createChannel supports posting before listener registration", async () => {
    const [left, right] = createChannel<string>();
    using leftHandle = left;
    using rightHandle = right;
    leftHandle.postMessage("queued-before-subscribe");

    const received: string[] = [];
    const firstMessage = createDeferredMessage<string>();
    using subscription = rightHandle.onMessage((message) => {
      received.push(message);
      firstMessage.resolve(message);
    });
    await firstMessage.wait();

    expect(received).toEqual(["queued-before-subscribe"]);
    subscription[Symbol.dispose]();
  });

  test("openBroadcast delivers messages via initial onMessage option and throws ChannelError after dispose", async () => {
    const channelName = `ttunlov-test-broadcast-${String(Date.now())}`;
    const received: number[] = [];
    const firstMessage = createDeferredMessage<number>();

    using receiver = openBroadcast<{ readonly value: number }>(channelName, {
      onMessage(message) {
        received.push(message.value);
        firstMessage.resolve(message.value);
      },
    });
    using sender = openBroadcast<{ readonly value: number }>(channelName);

    expect(receiver.name).toBe(channelName);
    sender.postMessage({ value: 42 });
    await firstMessage.wait();

    expect(received).toEqual([42]);

    const closed = openBroadcast<string>(`ttunlov-closed-${String(Date.now())}`);
    closed[Symbol.dispose]();
    expect(closed.disposed).toBe(true);
    expect(() => {
      closed.postMessage("after-dispose");
    }).toThrow(ChannelError);
  });
});
