import type { RequestContext } from "ttunlov:webapp/request";
import { expect } from "ttunlov:test/expect";
import { describe, test } from "ttunlov:test/runner";
import { withMiddleware } from "ttunlov:webapp/middleware";
import { getRequestContext, withRequestContext } from "ttunlov:webapp/request";

function makeUserContext(urlString: string): RequestContext<"/users/:id"> {
  const url = new URL(urlString);
  const match = new URLPattern({ pathname: "/users/:id" }).exec(url);
  const id = match?.pathname.groups["id"];
  if (match === null || id === undefined) {
    throw new Error(`Expected URLPattern /users/:id to match ${urlString}`);
  }
  return {
    match,
    parameters: { id },
    request: new Request(url),
    url,
  };
}

function requireResponse(value: unknown, label: string): Response {
  if (!(value instanceof Response)) {
    throw new TypeError(`Expected ${label} to be a Response`);
  }
  return value;
}

function delay(milliseconds: number): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, milliseconds);
  });
}

describe("ttunlov:webapp/request", () => {
  test("getRequestContext throws outside a withRequestContext scope", () => {
    expect(() => getRequestContext()).toThrow(/requestContext/u);
  });

  test("withRequestContext binds and isolates concurrent async request scopes", async () => {
    const firstContext = makeUserContext("https://example.test/users/alice");
    const secondContext = makeUserContext("https://example.test/users/bob");

    const handler = withMiddleware([withRequestContext], async () => {
      const initial = getRequestContext<"/users/:id">();
      await delay(initial.parameters.id === "alice" ? 15 : 5);
      const afterDelay = getRequestContext<"/users/:id">();
      return new Response(`${afterDelay.parameters.id}:${afterDelay.url.pathname}`);
    });

    const [firstResponse, secondResponse] = await Promise.all([
      handler(firstContext),
      handler(secondContext),
    ]);

    expect(await requireResponse(firstResponse, "first response").text()).toBe(
      "alice:/users/alice",
    );
    expect(await requireResponse(secondResponse, "second response").text()).toBe("bob:/users/bob");
    expect(() => getRequestContext()).toThrow(/requestContext/u);
  });
});
