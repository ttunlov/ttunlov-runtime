import type { RequestContext } from "ttunlov:webapp/request";
import { expect } from "ttunlov:test/expect";
import { describe, test } from "ttunlov:test/runner";
import { withMiddleware } from "ttunlov:webapp/middleware";
import { getRequestContext, withRequestContext } from "ttunlov:webapp/request";

function makeContext<Path extends string>(
  patternPath: Path,
  urlString: string,
): RequestContext<Path> {
  const url = new URL(urlString);
  const match = new URLPattern({ pathname: patternPath }).exec(url);
  if (match === null) {
    throw new Error(`Expected URLPattern ${patternPath} to match ${urlString}`);
  }
  return {
    match,
    parameters: match.pathname.groups as RequestContext<Path>["parameters"],
    request: new Request(url),
    url,
  };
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
    const firstContext = makeContext("/users/:id", "https://example.test/users/alice");
    const secondContext = makeContext("/users/:id", "https://example.test/users/bob");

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

    expect(await (firstResponse as Response).text()).toBe("alice:/users/alice");
    expect(await (secondResponse as Response).text()).toBe("bob:/users/bob");
    expect(() => getRequestContext()).toThrow(/requestContext/u);
  });
});
