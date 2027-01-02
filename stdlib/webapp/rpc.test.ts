/**
 * Unit and integration tests for `ttunlov:webapp/rpc`.
 */
import type { RPCCodec } from "ttunlov:rpc/codec";
import type { Middleware } from "ttunlov:webapp/middleware";
import { RPC_ENCODING } from "ttunlov:rpc/codec";
import { RPCRemoteError } from "ttunlov:rpc/errors";
import { byReference, getRPCCallContext } from "ttunlov:rpc/session";
import { decode as decodeCBOR, encode as encodeCBOR } from "ttunlov:serialize/cbor";
import { expect } from "ttunlov:test/expect";
import { describe, test } from "ttunlov:test/runner";
import { useMiddleware } from "ttunlov:webapp/middleware";
import { getRequestContext } from "ttunlov:webapp/request";
import { defineEndpoint, defineGroup, defineRouter } from "ttunlov:webapp/router";
import { createRPCClient, defineRPCEndpoint } from "ttunlov:webapp/rpc";
import { createWebApp } from "ttunlov:webapp/server";

const withAuthCheck: Middleware = (next) => (context) => {
  if (context.request.headers.get("x-api-key") !== "secret") {
    return new Response("Unauthorized", { status: 401 });
  }
  return next(context);
};

describe("ttunlov:webapp/rpc", () => {
  test("mounts RPC endpoints inside groups and middleware with RequestContext, RPCCallContext, pipelining, and .map()", async () => {
    let disposedTargets = 0;

    class ForbiddenDomainError extends Error {
      public constructor(message: string) {
        super(message);
        this.name = "ForbiddenDomainError";
      }
    }

    const api = {
      authenticate(user: string) {
        if (user === "blocked") {
          throw new ForbiddenDomainError("Account suspended");
        }
        const { request } = getRequestContext();
        const requestID = request.headers.get("x-request-id") ?? "none";
        return byReference({
          getFriendIDs() {
            return ["u1", "u2"];
          },
          whoAmI() {
            return {
              callPath: getRPCCallContext().path,
              requestID,
              user,
            };
          },
          [Symbol.dispose]() {
            disposedTargets += 1;
          },
        });
      },
      getUser(userID: string) {
        return { id: userID, label: `user:${userID}` };
      },
    };

    const router = defineRouter(
      defineGroup("/api", useMiddleware([withAuthCheck], defineRPCEndpoint("/rpc", api))),
    );
    const app = createWebApp({ router });

    let observedStatus = 0;
    using client = createRPCClient<typeof router>("/api/rpc", {
      baseURL: new URL("https://example.test"),
      fetch: app.fetch,
      onRequest(request) {
        request.headers.set("x-api-key", "secret");
        request.headers.set("x-request-id", "req-42");
      },
      onResponse(response) {
        observedStatus = response.status;
      },
    });

    // Same-tick pipelining + .map() + automatic server byReference() disposal
    using authed = client.authenticate("alice");
    const [me, friends] = await Promise.all([
      authed.whoAmI(),
      authed.getFriendIDs().map((id) => client.getUser(id)),
    ]);
    expect(observedStatus).toBe(200);
    expect(me).toEqual({
      callPath: ["whoAmI"],
      requestID: "req-42",
      user: "alice",
    });
    expect(friends).toEqual([
      { id: "u1", label: "user:u1" },
      { id: "u2", label: "user:u2" },
    ]);
    expect(disposedTargets).toBe(1);

    // Custom error crosses as RPCRemoteError preserving remoteName
    let caught: unknown;
    try {
      await client.authenticate("blocked");
    } catch (error: unknown) {
      caught = error;
    }
    expect(caught).toBeInstanceOf(RPCRemoteError);
    if (!(caught instanceof RPCRemoteError)) {
      throw new TypeError("Expected RPCRemoteError");
    }
    expect(caught.remoteName).toBe("ForbiddenDomainError");
    expect(caught.message).toBe("Account suspended");

    // Middleware rejection without x-api-key returns 401 before hitting RPC handler
    const unauthResponse = await app.fetch("https://example.test/api/rpc", {
      body: "[]",
      method: "POST",
    });
    expect(unauthResponse.status).toBe(401);
  });

  test("supports pluggable binary RPCCodec (CBOR) through defineRPCEndpoint and createRPCClient", async () => {
    const cborCodec: RPCCodec = {
      contentType: "application/cbor",
      encoding: RPC_ENCODING.binary,
      encode: (message) => encodeCBOR(message),
      decode: (payload) => {
        if (typeof payload === "string") {
          throw new TypeError("Expected binary CBOR payload");
        }
        return decodeCBOR(new Uint8Array(payload));
      },
    };

    const router = defineRouter(
      defineRPCEndpoint(
        "/rpc",
        {
          echoBytes(bytes: Readonly<Uint8Array>) {
            return bytes;
          },
        },
        { codec: cborCodec },
      ),
    );
    const app = createWebApp({ router });

    using client = createRPCClient<typeof router>("/rpc", {
      baseURL: new URL("https://example.test"),
      codec: cborCodec,
      fetch: app.fetch,
    });

    const echoed = await client.echoBytes(new Uint8Array([7, 8, 9]));
    expect([...echoed]).toEqual([7, 8, 9]);
  });

  test("createRPCClient dispatches in-process inside createWebApp without baseURL", async () => {
    const rpcEndpoint = defineRPCEndpoint("/rpc", {
      greet(name: string): string {
        return `Hello, ${name}!`;
      },
    });
    type TestRouter = readonly [typeof rpcEndpoint];
    const rpcClient = createRPCClient<TestRouter>("/rpc");
    const router = defineRouter(
      rpcEndpoint,
      defineEndpoint("/hello", async () => new Response(await rpcClient.greet("SSR"))),
    );
    const app = createWebApp({ router });
    const response = await app.fetch("https://example.test/hello");
    expect(response.status).toBe(200);
    expect(await response.text()).toBe("Hello, SSR!");
  });
});
