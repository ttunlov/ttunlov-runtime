/**
 * Unit and loopback integration tests for `ttunlov:rpc/http`.
 */
import type { HTTPRequestHandler } from "ttunlov:net/http";
import type { RPCCodec } from "ttunlov:rpc/codec";
import { serve } from "ttunlov:net/http";
import { RPC_ENCODING } from "ttunlov:rpc/codec";
import { RPCDisposedError, RPCRemoteError, RPCTransportError } from "ttunlov:rpc/errors";
import {
  createHTTPBatchSession,
  createHTTPClient,
  createHTTPHandler,
  handleHTTPRequest,
} from "ttunlov:rpc/http";
import { byReference } from "ttunlov:rpc/session";
import { decode as decodeCBOR, encode as encodeCBOR } from "ttunlov:serialize/cbor";
import { createDependencyContext } from "ttunlov:shared/dependency-injection";
import { assertRejects, assertThrows, expect } from "ttunlov:test/expect";
import { describe, test } from "ttunlov:test/runner";

describe("ttunlov:rpc/http", () => {
  test("supports reusable createHTTPClient, pipelined createHTTPBatchSession, onRequest hooks, and target disposal over ttunlov:net/http", async () => {
    let serverDisposedCount = 0;
    const [withAuthHeader, getAuthHeader] = createDependencyContext<string, HTTPRequestHandler>(
      (request: Request) => request.headers.get("authorization") ?? "",
      "authorization",
    );

    class UnauthorizedError extends Error {
      public constructor(message: string) {
        super(message);
        this.name = "UnauthorizedError";
      }
    }

    const api = {
      authenticate(token: string) {
        if (token !== "secret") {
          throw new UnauthorizedError("Bad token");
        }
        return byReference({
          getFriendIDs() {
            return ["u1", "u2"];
          },
          whoAmI() {
            return { auth: getAuthHeader() };
          },
          [Symbol.dispose]() {
            serverDisposedCount += 1;
          },
        });
      },
      getUser(userID: string) {
        return { id: userID, name: `User ${userID}` };
      },
    };

    const rpcHandler = createHTTPHandler(api);
    await using server = await serve({
      hostname: "127.0.0.1",
      port: 0,
      onRequest: withAuthHeader((request: Request) => rpcHandler(request)),
    });

    const endpointURL = new URL(`http://${server.hostname}:${String(server.port)}/rpc`);

    // 1. Reusable stateless client across multiple ticks
    using client = createHTTPClient<typeof api>(endpointURL, {
      onRequest(request) {
        request.headers.set("Authorization", "Bearer secret");
      },
    });
    const [user1, user2] = await Promise.all([client.getUser("u1"), client.getUser("u2")]);
    expect(user1).toEqual({ id: "u1", name: "User u1" });
    expect(user2).toEqual({ id: "u2", name: "User u2" });
    expect(await client.getUser("u3")).toEqual({ id: "u3", name: "User u3" });

    // 2. One-shot pipelined batch session with capability + remote .map() + automatic server disposal
    {
      await using session = createHTTPBatchSession<typeof api>(endpointURL, {
        onRequest(request) {
          request.headers.set("Authorization", "Bearer secret");
        },
      });
      using authed = session.remote.authenticate("secret");
      const [me, friends] = await Promise.all([
        authed.whoAmI(),
        authed.getFriendIDs().map((id) => session.remote.getUser(id)),
      ]);
      expect(me).toEqual({ auth: "Bearer secret" });
      expect(friends).toEqual([
        { id: "u1", name: "User u1" },
        { id: "u2", name: "User u2" },
      ]);
    }
    expect(serverDisposedCount).toBe(1);

    // 3. Remote custom error preserves remoteName
    let caughtError: unknown;
    try {
      await client.authenticate("wrong");
    } catch (error: unknown) {
      caughtError = error;
    }
    expect(caughtError).toBeInstanceOf(RPCRemoteError);
    if (caughtError instanceof RPCRemoteError) {
      expect(caughtError.remoteName).toBe("UnauthorizedError");
    }

    // 4. Disposed client rejects further calls synchronously
    client[Symbol.dispose]();
    expect(client.disposed).toBe(true);
    assertThrows(() => client.getUser("u4"), RPCDisposedError);
  });

  test("supports binary RPCCodec (CBOR) and enforces HTTP method, body size, and status checks", async () => {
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

    const api = {
      echoBytes(bytes: Readonly<Uint8Array>) {
        return bytes;
      },
    };
    const handler = createHTTPHandler(api, { codec: cborCodec });

    const client = createHTTPClient<typeof api>(new URL("https://rpc.example.test/cbor"), {
      codec: cborCodec,
      fetch: (input) => handler(input instanceof Request ? input : new Request(input)),
    });
    const echoed = await client.echoBytes(new Uint8Array([9, 8, 7]));
    expect([...echoed]).toEqual([9, 8, 7]);
    client[Symbol.dispose]();

    // Non-POST -> 405
    const getResponse = await handleHTTPRequest(
      new Request("https://rpc.example.test/rpc", { method: "GET" }),
      api,
    );
    expect(getResponse.status).toBe(405);

    // Oversized body -> 413
    const largeResponse = await handleHTTPRequest(
      new Request("https://rpc.example.test/rpc", {
        body: "x".repeat(64),
        method: "POST",
      }),
      api,
      { maximumBodyBytes: 16 },
    );
    expect(largeResponse.status).toBe(413);

    // Malformed JSON -> 400
    const badResponse = await handleHTTPRequest(
      new Request("https://rpc.example.test/rpc", {
        body: "{bad",
        method: "POST",
      }),
      api,
    );
    expect(badResponse.status).toBe(400);

    // Non-2xx response -> RPCTransportError on client
    const failingClient = createHTTPClient<typeof api>(new URL("https://rpc.example.test/fail"), {
      fetch: () => Promise.resolve(new Response("Service Unavailable", { status: 503 })),
    });
    await assertRejects(
      () => Promise.resolve(failingClient.echoBytes(new Uint8Array([1]))),
      RPCTransportError,
    );
    failingClient[Symbol.dispose]();
  });
});
