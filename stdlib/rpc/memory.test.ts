/**
 * Unit tests for `ttunlov:rpc/memory`.
 */
import type { RPCCodec } from "ttunlov:rpc/codec";
import { createAbortScope } from "ttunlov:async/abort";
import { JSON_RPC_CODEC, RPC_ENCODING } from "ttunlov:rpc/codec";
import { RPCTransportError } from "ttunlov:rpc/errors";
import { createMemorySessionPair, createMemoryTransportPair } from "ttunlov:rpc/memory";
import { byReference, createRPCSession } from "ttunlov:rpc/session";
import { decode as decodeCBOR, encode as encodeCBOR } from "ttunlov:serialize/cbor";
import { assertIsError } from "ttunlov:test/asserts";
import { expect } from "ttunlov:test/expect";
import { describe, test } from "ttunlov:test/runner";

describe("ttunlov:rpc/memory", () => {
  test("creates bidirectional session pairs with cross-inferred types and structured-clone isolation", async () => {
    const receivedOnServer: { readonly bytes: Uint8Array; readonly tags: string[] }[] = [];

    const clientAPI = {
      clientVersion() {
        return "client-1.0";
      },
    };
    const serverAPI = {
      // oxlint-disable-next-line typescript/prefer-readonly-parameter-types -- mutates server-side cloned RPC payload in place to verify structured-clone isolation
      inspectPayload(payload: { readonly bytes: Uint8Array; readonly tags: string[] }) {
        receivedOnServer.push(payload);
        payload.tags.push("server-mutated");
        payload.bytes[0] = 99;
        return payload;
      },
      authenticate() {
        return byReference({
          getIDs() {
            return ["a", "b"];
          },
        });
      },
      formatItem(id: string) {
        return `item:${id}`;
      },
    };

    const [client, server] = createMemorySessionPair({
      left: { local: clientAPI },
      right: { local: serverAPI },
    });
    await using leftSession = client;
    await using rightSession = server;

    // Cross-direction invocation
    expect(await rightSession.remote.clientVersion()).toBe("client-1.0");

    // Structured-clone isolation prevents shared mutable state between peers
    const originalTags = ["initial"];
    const originalBytes = new Uint8Array([1, 2, 3]);
    const returned = await leftSession.remote.inspectPayload({
      bytes: originalBytes,
      tags: originalTags,
    });
    expect(originalTags).toEqual(["initial"]);
    expect([...originalBytes]).toEqual([1, 2, 3]);
    expect(returned.tags).toEqual(["initial", "server-mutated"]);
    expect([...returned.bytes]).toEqual([99, 2, 3]);
    expect(receivedOnServer).toHaveLength(1);

    // Pipelining + remote .map()
    using authed = leftSession.remote.authenticate();
    const mapped = await authed.getIDs().map((id) => leftSession.remote.formatItem(id));
    expect(mapped).toEqual(["item:a", "item:b"]);
  });

  test("supports pluggable JSON and binary codecs and propagates disconnect disposal", async () => {
    const cborCodec: RPCCodec = {
      contentType: "application/cbor",
      encoding: RPC_ENCODING.binary,
      encode: (message) => encodeCBOR(message),
      decode: (payload) => {
        if (!(payload instanceof Uint8Array)) {
          throw new TypeError("Expected binary CBOR payload");
        }
        return decodeCBOR(payload);
      },
    };

    // JSON codec round-trip
    {
      const [client, server] = createMemorySessionPair({
        codec: JSON_RPC_CODEC,
        right: {
          local: {
            echoDate(date: Date) {
              return date;
            },
          },
        },
      });
      await using leftSession = client;
      await using rightSession = server;
      expect(rightSession.disposed).toBe(false);

      const input = new Date("2026-06-15T00:00:00.000Z");
      const echoed = await leftSession.remote.echoDate(input);
      expect(echoed.getTime()).toBe(input.getTime());
    }

    // Binary CBOR codec + low-level transport pair + disconnect disposal
    let disposedOnDisconnect = false;
    const [clientTransport, serverTransport] = createMemoryTransportPair({ codec: cborCodec });
    expect(clientTransport.encoding).toBe(RPC_ENCODING.binary);
    expect(serverTransport.encoding).toBe(RPC_ENCODING.binary);

    const serverAPI = {
      openHandle(bytes: Readonly<Uint8Array>) {
        return byReference({
          echo() {
            return bytes;
          },
          [Symbol.dispose]() {
            disposedOnDisconnect = true;
          },
        });
      },
    };

    const server = createRPCSession(serverTransport, { local: serverAPI });
    const client = createRPCSession<typeof serverAPI>(clientTransport);

    let resolveClosed: ((reason: Error | undefined) => void) | undefined;
    const closedPromise = new Promise<Error | undefined>((resolve) => {
      resolveClosed = resolve;
    });
    using closeSubscription = server.onClose((reason) => {
      resolveClosed?.(reason);
    });
    expect(closeSubscription.disposed).toBe(false);

    const handle = await client.remote.openHandle(new Uint8Array([4, 5, 6]));
    expect([...(await handle.echo())]).toEqual([4, 5, 6]);

    await client[Symbol.asyncDispose]();
    using scope = createAbortScope({ timeoutMilliseconds: 2000 });
    const closeReason = await scope.race(closedPromise);
    expect(server.disposed).toBe(true);
    expect(disposedOnDisconnect).toBe(true);
    assertIsError(closeReason, RPCTransportError);
  });
});
