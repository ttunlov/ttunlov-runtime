/**
 * Unit tests for `ttunlov:rpc/session`.
 */
import type { RPCEncoding } from "ttunlov:rpc/codec";
import type { RPCTransport } from "ttunlov:rpc/types";
import { createAbortScope } from "ttunlov:async/abort";
import { createAsyncQueue } from "ttunlov:async/queue";
import { JSON_RPC_CODEC, RPC_ENCODING } from "ttunlov:rpc/codec";
import {
  RPCDisposedError,
  RPCMethodNotFoundError,
  RPCRemoteError,
  RPCTransportError,
} from "ttunlov:rpc/errors";
import { byReference, createRPCSession, getRPCCallContext, isRPCTarget } from "ttunlov:rpc/session";
import { assertRejects, assertThrows, expect } from "ttunlov:test/expect";
import { describe, test } from "ttunlov:test/runner";

function createTestTransportPair(encoding: RPCEncoding = RPC_ENCODING.json): {
  readonly left: RPCTransport;
  readonly right: RPCTransport;
  readonly sentByLeft: unknown[];
} {
  const [leftToRightSend, leftToRightReceive] = createAsyncQueue<unknown>();
  const [rightToLeftSend, rightToLeftReceive] = createAsyncQueue<unknown>();
  const sentByLeft: unknown[] = [];

  const cloneMessage = (message: unknown): unknown => {
    if (encoding === RPC_ENCODING.json) {
      return JSON_RPC_CODEC.decode(JSON_RPC_CODEC.encode(message));
    }
    return message;
  };

  const makeEndpoint = (
    sender: Readonly<typeof leftToRightSend>,
    receiver: Readonly<typeof rightToLeftReceive>,
    onSend?: (message: unknown) => void,
  ): RPCTransport => ({
    encoding,
    send(message: unknown) {
      onSend?.(message);
      const cloned = cloneMessage(message);
      sender.tryPush(cloned);
    },
    async receive(): Promise<unknown> {
      const next = await receiver.pull();
      if (next.done === true) {
        throw new RPCTransportError("Test transport closed");
      }
      return next.value;
    },
    abort() {
      sender[Symbol.dispose]();
      receiver[Symbol.dispose]();
    },
  });

  return {
    left: makeEndpoint(leftToRightSend, rightToLeftReceive, (message) => {
      sentByLeft.push(message);
    }),
    right: makeEndpoint(rightToLeftSend, leftToRightReceive),
    sentByLeft,
  };
}

describe("ttunlov:rpc/session", () => {
  test("byReference tags plain objects and rejects non-objects", () => {
    const plain = { value: 1 };
    expect(isRPCTarget(plain)).toBe(false);
    const tagged = byReference(plain);
    expect(tagged).toBe(plain);
    expect(isRPCTarget(tagged)).toBe(true);
    // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- intentional invalid-type input for runtime validation test
    assertThrows(() => byReference(null as unknown as object), TypeError);
    assertThrows(() => getRPCCallContext(), Error);
  });

  test("invokes nested procedures, transfers rich JS values, and preserves built-in and custom errors", async () => {
    class CustomDomainError extends Error {
      public constructor(message: string) {
        super(message);
        this.name = "CustomDomainError";
      }
    }

    const serverAPI = {
      echo(payload: {
        readonly big: bigint;
        readonly bytes: Readonly<Uint8Array>;
        readonly date: Date;
        readonly map: Readonly<ReadonlyMap<string, number>>;
        readonly missing: undefined;
        readonly pattern: RegExp;
        readonly set: Readonly<ReadonlySet<string>>;
        readonly url: URL;
      }) {
        return payload;
      },
      math: {
        add(left: number, right: number) {
          return left + right;
        },
      },
      failBuiltin() {
        throw new RangeError("Must be positive");
      },
      failCustom() {
        throw new CustomDomainError("Insufficient balance");
      },
    };

    const { left, right } = createTestTransportPair(RPC_ENCODING.json);
    await using server = createRPCSession(right, { local: serverAPI });
    await using client = createRPCSession<typeof serverAPI>(left);
    expect(server.disposed).toBe(false);

    expect(await client.remote.math.add(20, 22)).toBe(42);

    const input = {
      big: 9_007_199_254_740_993n,
      bytes: new Uint8Array([1, 2, 3, 4]),
      date: new Date("2026-06-01T12:00:00.000Z"),
      map: new Map([["a", 1]]),
      missing: undefined,
      pattern: /^abc$/giu,
      set: new Set(["x", "y"]),
      url: new URL("https://ttunlov.dev/rpc"),
    };
    const echoed = await client.remote.echo(input);
    expect(echoed.big).toBe(input.big);
    expect([...echoed.bytes]).toEqual([1, 2, 3, 4]);
    expect(echoed.date.getTime()).toBe(input.date.getTime());
    expect(echoed.map.get("a")).toBe(1);
    expect(echoed.missing).toBe(undefined);
    expect(echoed.pattern.source).toBe("^abc$");
    expect(echoed.pattern.flags).toBe("giu");
    expect(echoed.set.has("y")).toBe(true);
    expect(echoed.url.href).toBe("https://ttunlov.dev/rpc");

    await assertRejects(() => Promise.resolve(client.remote.failBuiltin()), RangeError);

    let caughtCustom: unknown;
    try {
      await Promise.resolve(client.remote.failCustom());
    } catch (error: unknown) {
      caughtCustom = error;
    }
    expect(caughtCustom).toBeInstanceOf(RPCRemoteError);
    if (caughtCustom instanceof RPCRemoteError) {
      expect(caughtCustom.remoteName).toBe("CustomDomainError");
      expect(caughtCustom.message).toBe("Insufficient balance");
    }

    await assertRejects(
      () =>
        Promise.resolve(
          // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- intentional missing-method call to verify RPCMethodNotFoundError
          (client.remote as unknown as { missingMethod(): Promise<void> }).missingMethod(),
        ),
      RPCMethodNotFoundError,
    );
  });

  test("supports byReference capabilities, promise pipelining, remote map(), callbacks, and disposal", async () => {
    let sessionDisposedCount = 0;
    const notifications: string[] = [];

    const serverAPI = {
      authenticate(token: string) {
        if (token !== "ok") {
          throw new Error("Unauthorized");
        }
        return byReference({
          getFriendIDs() {
            return ["u1", "u2", "u3"];
          },
          getPath() {
            return getRPCCallContext().path;
          },
          subscribe(onEvent: (event: string) => void) {
            onEvent("welcome");
            return byReference({
              [Symbol.dispose]() {
                sessionDisposedCount += 1;
              },
            });
          },
          [Symbol.dispose]() {
            sessionDisposedCount += 1;
          },
        });
      },
      getUser(userID: string) {
        return { id: userID, label: `user:${userID}` };
      },
      logEvent(event: string) {
        notifications.push(event);
      },
    };

    const { left, right, sentByLeft } = createTestTransportPair(RPC_ENCODING.structured);
    await using server = createRPCSession(right, { local: serverAPI });
    await using client = createRPCSession<typeof serverAPI>(left);
    expect(server.disposed).toBe(false);

    // Promise pipelining + single-round-trip .map()
    using authed = client.remote.authenticate("ok");
    const friendIDs = authed.getFriendIDs();
    const mappedFriends = await friendIDs.map((id) => client.remote.getUser(id));
    expect(mappedFriends).toEqual([
      { id: "u1", label: "user:u1" },
      { id: "u2", label: "user:u2" },
      { id: "u3", label: "user:u3" },
    ]);

    // Ambient RPCCallContext exposes invoked property path
    expect(await authed.getPath()).toEqual(["getPath"]);

    // Bidirectional callback passed by reference + disposable subscription handle
    const receivedEvents: string[] = [];
    {
      using subscription = await authed.subscribe((event) => {
        receivedEvents.push(event);
      });
      expect(subscription.disposed).toBe(false);
    }
    expect(receivedEvents).toEqual(["welcome"]);

    // Fire-and-forget notification sends push + release without pull
    const beforeCount = sentByLeft.length;
    {
      using handle = client.remote.logEvent("clicked");
      expect(handle.disposed).toBe(false);
    }
    const notificationMessages = sentByLeft
      .slice(beforeCount)
      .filter((message): message is readonly unknown[] => Array.isArray(message));
    expect(notificationMessages.some((message) => message[0] === "push")).toBe(true);
    expect(notificationMessages.some((message) => message[0] === "release")).toBe(true);
    expect(notificationMessages.some((message) => message[0] === "pull")).toBe(false);

    // Wait one tick for async release + notification delivery
    await client.remote.getUser("sync");
    expect(notifications).toEqual(["clicked"]);

    authed[Symbol.dispose]();
    expect(authed.disposed).toBe(true);
    assertThrows(() => authed.getFriendIDs(), RPCDisposedError);

    await client.remote.getUser("sync2");
    expect(sessionDisposedCount).toBe(2);
  });

  test("notifies onClose and disposes remaining server exports on disconnect", async () => {
    let disposedOnDisconnect = false;
    const serverAPI = {
      openResource() {
        return byReference({
          ping() {
            return "alive";
          },
          [Symbol.dispose]() {
            disposedOnDisconnect = true;
          },
        });
      },
    };

    const { left, right } = createTestTransportPair(RPC_ENCODING.structured);
    const server = createRPCSession(right, { local: serverAPI });
    const client = createRPCSession<typeof serverAPI>(left);

    let resolveServerClosed: ((reason: Error | undefined) => void) | undefined;
    const serverClosedPromise = new Promise<Error | undefined>((resolve) => {
      resolveServerClosed = resolve;
    });
    using serverCloseSub = server.onClose((reason) => {
      resolveServerClosed?.(reason);
    });
    expect(serverCloseSub.disposed).toBe(false);

    const resource = await client.remote.openResource();
    expect(await resource.ping()).toBe("alive");

    // Client disconnects without explicitly disposing `resource`
    await client[Symbol.asyncDispose]();
    expect(client.disposed).toBe(true);

    using scope = createAbortScope({ timeoutMilliseconds: 2000 });
    const closeReason = await scope.race(serverClosedPromise);
    expect(server.disposed).toBe(true);
    expect(disposedOnDisconnect).toBe(true);
    expect(closeReason).toBeInstanceOf(RPCTransportError);
  });
});
