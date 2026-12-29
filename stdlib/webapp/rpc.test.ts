import type { Route } from "ttunlov:webapp/router";
import { expect } from "ttunlov:test/expect";
import { describe, test } from "ttunlov:test/runner";
import { useMiddleware, withGuard } from "ttunlov:webapp/middleware";
import { getRequestContext } from "ttunlov:webapp/request";
import { defineEndpoint, defineGroup, defineRouter } from "ttunlov:webapp/router";
import {
  createRPCClient,
  defineAggregate,
  defineForm,
  defineProcedure,
  defineSubscription,
  defineSubscriptionChannel,
  RPC_KIND,
  RPCError,
} from "ttunlov:webapp/rpc";

function createInMemoryFetch(routes: readonly Route[]): typeof globalThis.fetch {
  return ((input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    try {
      const request = input instanceof Request ? input : new Request(input, init);
      const url = new URL(request.url);

      const dispatchFrom = async (startIndex: number): Promise<Response> => {
        let matchedIndex = -1;
        let matchedRoute: Route | undefined;
        let matchResult: URLPatternResult | null = null;
        for (let index = startIndex; index < routes.length; index += 1) {
          const candidate = routes[index];
          if (candidate === undefined) {
            continue;
          }
          const candidateMatch = candidate.urlPattern.exec(url);
          if (candidateMatch !== null) {
            matchedIndex = index;
            matchedRoute = candidate;
            matchResult = candidateMatch;
            break;
          }
        }
        if (matchedRoute === undefined || matchResult === null) {
          return new Response("Not Found", { status: 404 });
        }
        const response = await matchedRoute.callback({
          match: matchResult,
          parameters: (matchResult.pathname.groups ?? {}) as Record<string, string>,
          request,
          url,
        });
        if (response instanceof Response) {
          return response;
        }
        if (response === null) {
          return new Response("Not Found", { status: 404 });
        }
        return dispatchFrom(matchedIndex + 1);
      };

      return dispatchFrom(0);
    } catch (error: unknown) {
      return Promise.reject(error);
    }
  }) as typeof globalThis.fetch;
}

describe("ttunlov:webapp/rpc", () => {
  test("defineProcedure, onRequest, onResponse, getRequestContext, and RPCError work end-to-end", async () => {
    const seenResponses: number[] = [];

    const router = defineRouter(
      defineEndpoint("/health", () => Response.json({ status: "ok" })),
      defineGroup(
        "/rpc",
        defineProcedure("/echo", (input: { readonly text: string }) => {
          const { request } = getRequestContext();
          const token = request.headers.get("x-auth-token") ?? "none";
          return { text: input.text, token };
        }),
        defineProcedure("/fail", () => {
          throw Object.assign(new Error("Forbidden resource"), { status: 403 });
        }),
      ),
    );

    const api = createRPCClient<typeof router>({
      fetch: createInMemoryFetch(router),
      onRequest: (request) => {
        request.headers.set("x-auth-token", "secret-123");
      },
      onResponse: (response) => {
        seenResponses.push(response.status);
      },
      url: new URL("https://example.test"),
    });

    const echo = await api.rpc.echo({ text: "hello" });
    expect(echo).toEqual({ text: "hello", token: "secret-123" });
    expect(seenResponses).toEqual([200]);

    let caughtError: unknown = null;
    try {
      await api.rpc.fail();
    } catch (error) {
      caughtError = error;
    }
    expect(caughtError instanceof RPCError).toBe(true);
    expect((caughtError as RPCError).status).toBe(403);
    expect((caughtError as RPCError).message).toBe("Forbidden resource");
    expect(seenResponses).toEqual([200, 403]);
  });

  test("defineAggregate coalesces concurrent microtask calls into one HTTP request", async () => {
    let fetchCount = 0;
    const seenBatches: (readonly string[])[] = [];

    const router = defineRouter(
      defineGroup(
        "/rpc",
        defineGroup(
          "/posts",
          defineAggregate("/byID", (ids: readonly string[]) => {
            seenBatches.push(ids);
            return (id) => ({ id, title: `Post ${id}` });
          }),
        ),
      ),
    );

    const baseFetch = createInMemoryFetch(router);
    const countingFetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      fetchCount += 1;
      return await baseFetch(input, init);
    }) as typeof globalThis.fetch;

    const api = createRPCClient<typeof router>({
      fetch: countingFetch,
      url: new URL("https://example.test"),
    });

    const [first, second] = await Promise.all([api.rpc.posts.byID("a"), api.rpc.posts.byID("b")]);

    expect(fetchCount).toBe(1);
    expect(seenBatches).toEqual([["a", "b"]]);
    expect(first).toEqual({ id: "a", title: "Post a" });
    expect(second).toEqual({ id: "b", title: "Post b" });

    const single = await api.rpc.posts.byID("c");
    expect(fetchCount).toBe(2);
    expect(single).toEqual({ id: "c", title: "Post c" });
  });

  test("defineSubscription and defineSubscriptionChannel stream typed events over SSE", async () => {
    let channelCleanups = 0;

    const router = defineRouter(
      defineGroup(
        "/rpc",
        defineSubscription("/count", async function* (input: { readonly max: number }) {
          for (let step = 1; step <= input.max; step += 1) {
            await Promise.resolve();
            yield { step };
          }
        }),
        defineSubscriptionChannel("/room", (input: { readonly name: string }, { done, push }) => {
          push({ kind: "joined", room: input.name });
          setTimeout(() => {
            push({ kind: "message", room: input.name });
            done();
          }, 5);
          return () => {
            channelCleanups += 1;
          };
        }),
      ),
    );

    const api = createRPCClient<typeof router>({
      fetch: createInMemoryFetch(router),
      url: new URL("https://example.test"),
    });

    const countEvents: { readonly step: number }[] = [];
    for await (const event of api.rpc.count({ max: 3 })) {
      countEvents.push(event);
    }
    expect(countEvents).toEqual([{ step: 1 }, { step: 2 }, { step: 3 }]);

    const roomEvents: { readonly kind: string; readonly room: string }[] = [];
    for await (const event of api.rpc.room({ name: "general" })) {
      if (
        typeof event === "object" &&
        event !== null &&
        "kind" in event &&
        "room" in event &&
        typeof event.kind === "string" &&
        typeof event.room === "string"
      ) {
        roomEvents.push({ kind: event.kind, room: event.room });
      }
    }
    expect(roomEvents).toEqual([
      { kind: "joined", room: "general" },
      { kind: "message", room: "general" },
    ]);
    expect(channelCleanups).toBe(1);
  });

  test("defineForm exposes action, method, and typed submit with middleware", async () => {
    const requireAuth = withGuard(
      ({ request }) => request.headers.get("authorization") === "Bearer ok",
      Response.json({ error: "Unauthorized" }, { status: 401 }),
    );

    const router = defineRouter(
      defineGroup(
        "/rpc",
        useMiddleware(
          [requireAuth],
          defineForm("/create", (formData) => {
            const title = String(formData.get("title") ?? "");
            return { created: title, path: getRequestContext().url.pathname };
          }),
        ),
      ),
    );

    expect(router[0]?.kind).toBe(RPC_KIND.form);

    const api = createRPCClient<typeof router>({
      fetch: createInMemoryFetch(router),
      onRequest: (request) => {
        request.headers.set("authorization", "Bearer ok");
      },
      url: new URL("https://example.test"),
    });

    expect(api.rpc.create.action).toBe("https://example.test/rpc/create");
    expect(api.rpc.create.method).toBe("POST");

    const formData = new FormData();
    formData.set("title", "First Post");
    const result = await api.rpc.create.submit(formData);
    expect(result).toEqual({ created: "First Post", path: "/rpc/create" });
  });

  test("createRPCClient throws TypeError when url is omitted outside a browser location", () => {
    expect(() => createRPCClient()).toThrow(TypeError);
  });
});
