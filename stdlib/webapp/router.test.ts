import { expect } from "ttunlov:test/expect";
import { describe, test } from "ttunlov:test/runner";
import {
  defineEndpoint,
  defineGroup,
  defineRouter,
  defineStream,
  defineStreamChannel,
} from "ttunlov:webapp/router";

function requireDefined<Value>(value: Value | null | undefined, label: string): Value {
  if (value === null || value === undefined) {
    throw new Error(`Expected ${label} to be defined`);
  }
  return value;
}

function requireResponse(value: unknown, label: string): Response {
  if (!(value instanceof Response)) {
    throw new TypeError(`Expected ${label} to be a Response`);
  }
  return value;
}

describe("ttunlov:webapp/router", () => {
  test("defineEndpoint compiles a URLPattern and preserves path and callback", async () => {
    const route = defineEndpoint("/users/:id", ({ parameters }) => {
      return Response.json({ id: parameters.id });
    });

    expect(route.path).toBe("/users/:id");
    const url = new URL("https://example.test/users/42");
    const match = requireDefined(route.urlPattern.exec(url), "URLPattern match");
    expect(match.pathname.groups["id"]).toBe("42");

    const response = requireResponse(
      await route.callback({
        match,
        parameters: { id: requireDefined(match.pathname.groups["id"], "id parameter") },
        request: new Request(url),
        url,
      }),
      "endpoint response",
    );
    expect(await response.json()).toEqual({ id: "42" });
  });

  test("defineGroup flattens nested groups and prefixes paths and URLPatterns", () => {
    const routes = defineGroup(
      "/api/",
      defineEndpoint("/", () => new Response("root")),
      defineGroup(
        "/v1",
        defineEndpoint("/health", () => new Response("ok")),
        defineEndpoint("/users/:id", () => new Response("user")),
      ),
    );

    expect(routes.map((route) => route.path)).toEqual([
      "/api",
      "/api/v1/health",
      "/api/v1/users/:id",
    ]);
    expect(routes[0]?.urlPattern.test("https://example.test/api")).toBe(true);
    expect(routes[1]?.urlPattern.test("https://example.test/api/v1/health")).toBe(true);
    expect(
      routes[2]?.urlPattern.exec("https://example.test/api/v1/users/99")?.pathname.groups["id"],
    ).toBe("99");
  });

  test("defineGroup with root or empty prefix preserves child paths unchanged", () => {
    const child = defineEndpoint("/status", () => new Response("ok"));
    expect(defineGroup("/", child).map((route) => route.path)).toEqual(["/status"]);
    expect(defineGroup("", child).map((route) => route.path)).toEqual(["/status"]);
  });

  test("defineRouter flattens arbitrary route entries into a flat Router", () => {
    const router = defineRouter(
      defineEndpoint("/health", () => new Response("ok")),
      defineGroup(
        "/blog",
        defineEndpoint("/", () => new Response("index")),
        defineEndpoint("/:slug", () => new Response("post")),
      ),
    );

    expect(router.map((route) => route.path)).toEqual(["/health", "/blog", "/blog/:slug"]);
  });

  test("defineStream encodes single events, sync/async generators, and void returns", async () => {
    const singleRoute = defineStream(
      "/events/single/:id",
      ({ parameters }) => ({
        data: { id: parameters.id, ok: true },
        event: "status",
        id: "evt-1",
        retryMilliseconds: 2500,
      }),
      { headers: { "X-Custom-Stream": "yes" } },
    );

    const singleUrl = new URL("https://example.test/events/single/42");
    const singleResponse = requireResponse(
      await singleRoute.callback({
        match: requireDefined(singleRoute.urlPattern.exec(singleUrl), "URLPattern match"),
        parameters: { id: "42" },
        request: new Request(singleUrl),
        url: singleUrl,
      }),
      "single stream response",
    );

    expect(singleResponse.status).toBe(200);
    expect(singleResponse.headers.get("Content-Type")).toBe("text/event-stream; charset=utf-8");
    expect(singleResponse.headers.get("Cache-Control")).toBe("no-cache");
    expect(singleResponse.headers.get("X-Custom-Stream")).toBe("yes");
    expect(await singleResponse.text()).toBe(
      'event: status\nid: evt-1\nretry: 2500\ndata: {"id":"42","ok":true}\n\n',
    );

    const syncRoute = defineStream("/events/sync", function* () {
      yield { data: "line one\nline two", event: "note" };
      yield { data: { tick: 2 }, event: "tick" };
    });

    const syncUrl = new URL("https://example.test/events/sync");
    const syncResponse = requireResponse(
      await syncRoute.callback({
        match: requireDefined(syncRoute.urlPattern.exec(syncUrl), "URLPattern match"),
        parameters: {},
        request: new Request(syncUrl),
        url: syncUrl,
      }),
      "sync stream response",
    );
    expect(await syncResponse.text()).toBe(
      'event: note\ndata: line one\ndata: line two\n\nevent: tick\ndata: {"tick":2}\n\n',
    );

    const asyncRoute = defineStream("/events/ticks", async function* () {
      yield { data: { step: 1 }, event: "step" };
      await Promise.resolve();
      yield { data: { step: 2 }, event: "step" };
    });

    const asyncUrl = new URL("https://example.test/events/ticks");
    const asyncResponse = requireResponse(
      await asyncRoute.callback({
        match: requireDefined(asyncRoute.urlPattern.exec(asyncUrl), "URLPattern match"),
        parameters: {},
        request: new Request(asyncUrl),
        url: asyncUrl,
      }),
      "async stream response",
    );
    expect(await asyncResponse.text()).toBe(
      'event: step\ndata: {"step":1}\n\nevent: step\ndata: {"step":2}\n\n',
    );

    const emptyRoute = defineStream("/events/empty", () => {
      // No stream opened.
    });
    const emptyUrl = new URL("https://example.test/events/empty");
    const emptyResponse = await emptyRoute.callback({
      match: requireDefined(emptyRoute.urlPattern.exec(emptyUrl), "URLPattern match"),
      parameters: {},
      request: new Request(emptyUrl),
      url: emptyUrl,
    });
    expect(emptyResponse).toBeNull();
  });

  test("defineStreamChannel pushes events, runs cleanup on done and abort, and propagates errors", async () => {
    let doneCleanupCount = 0;
    const channelRoute = defineStreamChannel("/events/rooms/:room", ({ parameters }, controls) => {
      controls.push({ data: { room: parameters.room }, event: "connected" });
      setTimeout(() => {
        controls.push({ data: { text: "hello" }, event: "message" });
        controls.done();
      }, 5);
      return () => {
        doneCleanupCount += 1;
      };
    });

    const channelUrl = new URL("https://example.test/events/rooms/general");
    const channelResponse = requireResponse(
      await channelRoute.callback({
        match: requireDefined(channelRoute.urlPattern.exec(channelUrl), "URLPattern match"),
        parameters: { room: "general" },
        request: new Request(channelUrl),
        url: channelUrl,
      }),
      "channel stream response",
    );

    expect(await channelResponse.text()).toBe(
      'event: connected\ndata: {"room":"general"}\n\nevent: message\ndata: {"text":"hello"}\n\n',
    );
    expect(doneCleanupCount).toBe(1);

    let abortCleanupCount = 0;
    const abortController = new AbortController();
    const abortableRoute = defineStreamChannel("/events/live", (_context, controls) => {
      controls.push({ data: "ready", event: "ready" });
      setTimeout(() => {
        abortController.abort();
      }, 5);
      return () => {
        abortCleanupCount += 1;
      };
    });

    const abortUrl = new URL("https://example.test/events/live");
    const abortResponse = requireResponse(
      await abortableRoute.callback({
        match: requireDefined(abortableRoute.urlPattern.exec(abortUrl), "URLPattern match"),
        parameters: {},
        request: new Request(abortUrl, { signal: abortController.signal }),
        url: abortUrl,
      }),
      "abortable stream response",
    );

    expect(await abortResponse.text()).toBe("event: ready\ndata: ready\n\n");
    expect(abortCleanupCount).toBe(1);

    let errorCleanupCount = 0;
    const failingRoute = defineStreamChannel("/events/fail", (_context, controls) => {
      controls.error(new Error("stream boom"));
      return () => {
        errorCleanupCount += 1;
      };
    });

    const failUrl = new URL("https://example.test/events/fail");
    const failResponse = requireResponse(
      await failingRoute.callback({
        match: requireDefined(failingRoute.urlPattern.exec(failUrl), "URLPattern match"),
        parameters: {},
        request: new Request(failUrl),
        url: failUrl,
      }),
      "failing stream response",
    );

    let caughtMessage = "";
    try {
      await failResponse.text();
    } catch (caughtError) {
      caughtMessage = caughtError instanceof Error ? caughtError.message : String(caughtError);
    }
    expect(caughtMessage).toBe("stream boom");
    expect(errorCleanupCount).toBe(1);
  });
});
