import {
  createRedirectResponse,
  ForbiddenError,
  HTTPRedirect,
  NotFoundError,
  serve,
} from "ttunlov:net/http";
import { expect } from "ttunlov:test/expect";
import { describe, test } from "ttunlov:test/runner";
import { applyHeaders, isGET, isPOST, withMiddleware } from "ttunlov:webapp/middleware";
import { getRequestContext } from "ttunlov:webapp/request";
import { defineEndpoint, defineGroup, defineRouter } from "ttunlov:webapp/router";
import { createRPCClient, defineRPCEndpoint } from "ttunlov:webapp/rpc";
import { createWebApp, matchRoute, serveWebApp } from "ttunlov:webapp/server";

describe("ttunlov:webapp/server", () => {
  test("matchRoute handles linear fallthrough, null halt, and binds RequestContext", async () => {
    const router = defineRouter(
      defineEndpoint(
        "/items/:id",
        withMiddleware([isPOST], () => new Response("created", { status: 201 })),
      ),
      defineEndpoint(
        "/items/:id",
        withMiddleware([isGET], () => {
          const { parameters } = getRequestContext<"/items/:id">();
          return Response.json({ id: parameters.id });
        }),
      ),
      defineEndpoint("/halt", () => null),
      defineEndpoint("/halt", () => new Response("unreachable")),
    );

    const getResponse = await matchRoute(router, new Request("https://example.test/items/42"));
    if (!(getResponse instanceof Response)) {
      throw new TypeError("Expected Response from matchRoute");
    }
    expect(getResponse.status).toBe(200);
    expect(await getResponse.json()).toEqual({ id: "42" });

    const haltOutcome = await matchRoute(router, new Request("https://example.test/halt"));
    expect(haltOutcome).toBeNull();

    const missOutcome = await matchRoute(router, new Request("https://example.test/missing"));
    expect(missOutcome).toBeUndefined();
  });

  test("createWebApp returns default and custom 404 / error responses", async () => {
    const router = defineRouter(
      defineEndpoint("/boom", () => {
        throw Object.assign(new Error("Teapot"), { status: 418 });
      }),
    );

    const defaultApp = createWebApp({ router });
    const notFound = await defaultApp.fetch(new Request("https://example.test/nope"));
    expect(notFound.status).toBe(404);
    expect(await notFound.text()).toBe("Not Found");

    const boom = await defaultApp.fetch(new Request("https://example.test/boom"));
    expect(boom.status).toBe(418);
    expect(await boom.text()).toBe("Teapot");

    const customApp = createWebApp({
      onError: (error, request) =>
        Response.json(
          {
            error: error instanceof Error ? error.message : "unknown",
            path: new URL(request.url).pathname,
          },
          { status: 502 },
        ),
      onNotFound: (request) =>
        Response.json({ missing: new URL(request.url).pathname }, { status: 404 }),
      router,
    });

    const customNotFound = await customApp.fetch("https://example.test/unknown");
    expect(customNotFound.status).toBe(404);
    expect(await customNotFound.json()).toEqual({ missing: "/unknown" });

    const customError = await customApp.fetch("https://example.test/boom");
    expect(customError.status).toBe(502);
    expect(await customError.json()).toEqual({ error: "Teapot", path: "/boom" });
  });

  test("createWebApp composes directly with createRPCClient and ttunlov:net/http serve()", async () => {
    const router = defineRouter(
      defineEndpoint("/health", () => Response.json({ ok: true })),
      defineGroup(
        "/api",
        defineRPCEndpoint("/rpc", {
          add(left: number, right: number) {
            return left + right;
          },
        }),
      ),
    );

    const app = createWebApp({ router });

    // 1. Direct in-memory composition with createRPCClient (zero cast, zero socket):
    using inMemoryAPI = createRPCClient<typeof router>("/api/rpc", {
      baseURL: new URL("https://example.test"),
      fetch: app.fetch,
    });
    expect(await inMemoryAPI.add(2, 3)).toBe(5);

    // 2. Direct composition with ttunlov:net/http serve({ onRequest: app.fetch }):
    await using server = await serve({
      hostname: "127.0.0.1",
      onRequest: app.fetch,
      port: 0,
    });

    const baseURL = new URL(`http://${server.hostname}:${server.port}`);
    const healthResponse = await fetch(new URL("/health", baseURL));
    expect(healthResponse.status).toBe(200);
    expect(await healthResponse.json()).toEqual({ ok: true });

    using liveAPI = createRPCClient<typeof router>("/api/rpc", { baseURL });
    expect(await liveAPI.add(10, 32)).toBe(42);
  });

  test("createWebApp handles createRedirectResponse, thrown HTTPRedirect, and HTTPError subclasses", async () => {
    const router = defineRouter(
      defineEndpoint("/old", () => createRedirectResponse("/new", 301)),
      defineEndpoint("/private", () => {
        throw new HTTPRedirect("/login", 303, { "X-Reason": "auth" });
      }),
      defineEndpoint("/forbidden", () => {
        throw new ForbiddenError("Admins only");
      }),
      defineEndpoint("/missing-item", () => {
        throw new NotFoundError("Item 99 not found");
      }),
    );

    const app = createWebApp({ router });

    const moved = await app.fetch("https://example.test/old");
    expect(moved.status).toBe(301);
    expect(moved.headers.get("Location")).toBe("/new");

    const loginRedirect = await app.fetch("https://example.test/private");
    expect(loginRedirect.status).toBe(303);
    expect(loginRedirect.headers.get("Location")).toBe("/login");
    expect(loginRedirect.headers.get("X-Reason")).toBe("auth");

    const forbidden = await app.fetch("https://example.test/forbidden");
    expect(forbidden.status).toBe(403);
    expect(await forbidden.text()).toBe("Admins only");

    const notFound = await app.fetch("https://example.test/missing-item");
    expect(notFound.status).toBe(404);
    expect(await notFound.text()).toBe("Item 99 not found");
  });

  test("createWebApp applies global options.middleware across all routes", async () => {
    const app = createWebApp({
      middleware: [applyHeaders({ "X-App-Middleware": "active" })],
      router: defineRouter(defineEndpoint("/ping", () => new Response("pong"))),
    });

    const response = await app.fetch("https://example.test/ping");
    expect(response.status).toBe(200);
    expect(response.headers.get("X-App-Middleware")).toBe("active");
    expect(await response.text()).toBe("pong");
  });

  test("serveWebApp binds an HTTP server, exposes app, and disposes cleanly", async () => {
    const server = await serveWebApp({
      hostname: "127.0.0.1",
      port: 0,
      router: defineRouter(defineEndpoint("/health", () => Response.json({ ok: true }))),
    });

    try {
      expect(server.port).toBeGreaterThan(0);
      expect(server.disposed).toBe(false);
      const response = await fetch(`http://${server.hostname}:${server.port}/health`);
      expect(response.status).toBe(200);
      expect(await response.json()).toEqual({ ok: true });

      const inProcess = await server.app.fetch("https://example.test/health");
      expect(await inProcess.json()).toEqual({ ok: true });
    } finally {
      await server[Symbol.asyncDispose]();
    }

    expect(server.disposed).toBe(true);
  });
});
