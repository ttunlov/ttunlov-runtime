import type { RequestContext } from "ttunlov:webapp/request";
import type { EndpointCallback, Route } from "ttunlov:webapp/router";
import { HTTP_METHOD } from "ttunlov:net/http";
import { assertExists, assertInstanceOf } from "ttunlov:test/asserts";
import { expect } from "ttunlov:test/expect";
import { describe, test } from "ttunlov:test/runner";
import {
  applyHeaders,
  isGET,
  isMethod,
  isPOST,
  useMiddleware,
  withGuard,
  withMiddleware,
} from "ttunlov:webapp/middleware";

const allowedEndpoint: EndpointCallback = () => new Response("Allowed", { status: 200 });

function createRequestContext(urlString: string, method = "GET"): RequestContext {
  const url = new URL(urlString);
  const request = new Request(url, { method });
  const pattern = new URLPattern({ pathname: url.pathname });
  const match = pattern.exec(url);
  assertExists(match, "Expected URLPattern match");
  return {
    match,
    parameters: {},
    request,
    url,
  };
}

describe("ttunlov:webapp/middleware", () => {
  test("withMiddleware composes right-to-left (outermost first)", () => {
    const order: string[] = [];
    const first = (callback: EndpointCallback): EndpointCallback => {
      return (context) => {
        order.push("first-before");
        const result = callback(context);
        order.push("first-after");
        return result;
      };
    };
    const second = (callback: EndpointCallback): EndpointCallback => {
      return (context) => {
        order.push("second-before");
        const result = callback(context);
        order.push("second-after");
        return result;
      };
    };

    const composed = withMiddleware([first, second], () => {
      order.push("handler");
      return new Response("ok");
    });

    const response = composed(createRequestContext("https://example.test/"));
    expect(response).toBeInstanceOf(Response);
    expect(order).toEqual([
      "first-before",
      "second-before",
      "handler",
      "second-after",
      "first-after",
    ]);
  });

  test("isGET, isPOST, and isMethod filter requests and fall through with undefined", () => {
    const getHandler = withMiddleware([isGET], () => new Response("get-ok"));
    const postHandler = withMiddleware([isPOST], () => new Response("post-ok"));
    const deleteHandler = withMiddleware(
      [isMethod(HTTP_METHOD.delete)],
      () => new Response("del-ok"),
    );

    expect(getHandler(createRequestContext("https://example.test/", "GET"))).toBeInstanceOf(
      Response,
    );
    expect(getHandler(createRequestContext("https://example.test/", "POST"))).toBeUndefined();
    expect(postHandler(createRequestContext("https://example.test/", "POST"))).toBeInstanceOf(
      Response,
    );
    expect(deleteHandler(createRequestContext("https://example.test/", "DELETE"))).toBeInstanceOf(
      Response,
    );
  });

  test("applyHeaders decorates Response headers and ignores non-Response values", async () => {
    const decorated = withMiddleware(
      [applyHeaders({ "Cache-Control": "no-store", "X-Frame-Options": "DENY" })],
      () => new Response("body"),
    );
    const response = await decorated(createRequestContext("https://example.test/"));
    assertInstanceOf(response, Response, "Expected decorated response");
    expect(response.headers.get("Cache-Control")).toBe("no-store");
    expect(response.headers.get("X-Frame-Options")).toBe("DENY");

    const fallthrough = withMiddleware([applyHeaders({ "X-Test": "1" })], () => {
      // Intentional fallthrough returning undefined.
    });
    expect(await fallthrough(createRequestContext("https://example.test/"))).toBeUndefined();
  });

  test("withGuard returns fallback when predicate fails and runs callback when it passes", async () => {
    const guarded = withMiddleware(
      [
        withGuard(
          (context) => context.request.headers.get("x-token") === "secret",
          new Response("Forbidden", { status: 403 }),
        ),
      ],
      allowedEndpoint,
    );

    const deniedContext = createRequestContext("https://example.test/");
    const denied = await guarded(deniedContext);
    assertInstanceOf(denied, Response, "Expected denied response");
    expect(denied.status).toBe(403);

    const allowedUrl = new URL("https://example.test/");
    const allowedRequest = new Request(allowedUrl, { headers: { "x-token": "secret" } });
    const allowedMatch = new URLPattern({ pathname: "/" }).exec(allowedUrl);
    assertExists(allowedMatch, "Expected URLPattern match");
    const allowed = await guarded({
      match: allowedMatch,
      parameters: {},
      request: allowedRequest,
      url: allowedUrl,
    });
    assertInstanceOf(allowed, Response, "Expected allowed response");
    expect(allowed.status).toBe(200);
  });

  test("useMiddleware flattens nested RouteItems and wraps every route", async () => {
    const routeA: Route<"/a"> = {
      callback: () => new Response("a"),
      path: "/a",
      urlPattern: new URLPattern({ pathname: "/a" }),
    };
    const routeB: Route<"/b"> = {
      callback: () => new Response("b"),
      path: "/b",
      urlPattern: new URLPattern({ pathname: "/b" }),
    };

    const wrapped = useMiddleware([applyHeaders({ "X-Wrapped": "yes" })], routeA, [routeB]);
    expect(wrapped.length).toBe(2);
    const wrappedRouteA = wrapped[0];
    const wrappedRouteB = wrapped[1];
    assertExists(wrappedRouteA, "Expected wrapped route 0");
    assertExists(wrappedRouteB, "Expected wrapped route 1");
    const responseA = await wrappedRouteA.callback(createRequestContext("https://example.test/a"));
    assertInstanceOf(responseA, Response, "Expected wrapped route 0 response");
    const responseB = await wrappedRouteB.callback(createRequestContext("https://example.test/b"));
    assertInstanceOf(responseB, Response, "Expected wrapped route 1 response");
    expect(responseA.headers.get("X-Wrapped")).toBe("yes");
    expect(responseB.headers.get("X-Wrapped")).toBe("yes");
  });
});
