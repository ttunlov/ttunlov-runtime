import { getContext } from "svelte";

import type { RequestContext } from "ttunlov:webapp/request";
import type { ViewComponent } from "ttunlov:webapp/svelte";
import { HTTPRedirect, NotFoundError } from "ttunlov:net/http";
import { expect } from "ttunlov:test/expect";
import { describe, test } from "ttunlov:test/runner";
import { useMiddleware } from "ttunlov:webapp/middleware";
import { getRequestContext } from "ttunlov:webapp/request";
import { defineEndpoint, defineGroup, defineRouter } from "ttunlov:webapp/router";
import { createCSPMiddleware, CSP_NONCE, getCSPNonce } from "ttunlov:webapp/security";
import { createWebApp } from "ttunlov:webapp/server";
import {
  defineBoundary,
  defineLayout,
  defineView,
  renderView,
  REQUEST_CONTEXT_KEY,
} from "ttunlov:webapp/svelte";

function requireDefined<Value>(value: Value | null | undefined, label: string): Value {
  if (value === null || value === undefined) {
    throw new Error(`Expected ${label} to be defined`);
  }
  return value;
}

describe("ttunlov:webapp/svelte", () => {
  test("defineView renders direct and lazy Svelte components with Svelte and AsyncContext", async () => {
    const DirectView = ((
      renderer: { push(chunk: string): void },
      _props: Record<string, unknown>,
    ): void => {
      const fromSvelteContext = getContext<RequestContext<"/users/:id">>(REQUEST_CONTEXT_KEY);
      const fromAsyncContext = getRequestContext<"/users/:id">();
      renderer.push(
        `<main>${fromSvelteContext.parameters.id}:${fromAsyncContext.url.pathname}</main>`,
      );
    }) as unknown as ViewComponent;

    const directRoute = defineView("/users/:id", DirectView);
    const lazyRoute = defineView("/lazy/:id", () => Promise.resolve({ default: DirectView }));

    const directUrl = new URL("https://example.test/users/7");
    const directMatch = requireDefined(directRoute.urlPattern.exec(directUrl), "URLPattern match");
    const directResponse = (await directRoute.callback({
      match: directMatch,
      parameters: { id: "7" },
      request: new Request(directUrl),
      url: directUrl,
    })) as Response;

    expect(directResponse.status).toBe(200);
    expect(directResponse.headers.get("Content-Type")).toBe("text/html; charset=utf-8");
    const directHTML = await directResponse.text();
    expect(directHTML).toContain("<!DOCTYPE html>");
    expect(directHTML).toContain("<main>7:/users/7</main>");

    const lazyUrl = new URL("https://example.test/lazy/9");
    const lazyMatch = requireDefined(lazyRoute.urlPattern.exec(lazyUrl), "URLPattern match");
    const lazyResponse = (await lazyRoute.callback({
      match: lazyMatch,
      parameters: { id: "9" },
      request: new Request(lazyUrl),
      url: lazyUrl,
    })) as Response;
    expect(await lazyResponse.text()).toContain("<main>9:/lazy/9</main>");
  });

  test("defineLayout flattens nested layouts outermost to innermost around ViewRoutes", async () => {
    const OuterLayout = ((
      renderer: { push(chunk: string): void },
      props: { children?: (r: unknown) => void },
    ): void => {
      renderer.push('<div class="outer">');
      props.children?.(renderer);
      renderer.push("</div>");
    }) as unknown as ViewComponent;

    const InnerLayout = ((
      renderer: { push(chunk: string): void },
      props: { children?: (r: unknown) => void },
    ): void => {
      renderer.push('<section class="inner">');
      props.children?.(renderer);
      renderer.push("</section>");
    }) as unknown as ViewComponent;

    const PageView = ((
      renderer: { push(chunk: string): void },
      _props: Record<string, unknown>,
    ): void => {
      renderer.push("<h1>Hello</h1>");
    }) as unknown as ViewComponent;

    const routes = defineLayout(
      OuterLayout,
      defineGroup(
        "/pages",
        defineLayout(() => InnerLayout, defineView("/hello", PageView)),
      ),
      defineEndpoint("/api/ping", () => new Response("pong")),
    );

    expect(routes.length).toBe(2);
    const viewRoute = requireDefined(routes[0], "view route");
    const pingRoute = requireDefined(routes[1], "ping route");
    expect(viewRoute.path).toBe("/pages/hello");
    const viewUrl = new URL("https://example.test/pages/hello");
    const viewMatch = requireDefined(viewRoute.urlPattern.exec(viewUrl), "URLPattern match");
    const html = await (
      (await viewRoute.callback({
        match: viewMatch,
        parameters: {},
        request: new Request(viewUrl),
        url: viewUrl,
      })) as Response
    ).text();
    expect(html).toContain(
      '<div class="outer"><section class="inner"><h1>Hello</h1></section></div>',
    );

    const pingUrl = new URL("https://example.test/api/ping");
    const pingMatch = requireDefined(pingRoute.urlPattern.exec(pingUrl), "URLPattern match");
    const pingResponse = (await pingRoute.callback({
      match: pingMatch,
      parameters: {},
      request: new Request(pingUrl),
      url: pingUrl,
    })) as Response;
    expect(await pingResponse.text()).toBe("pong");
  });

  test("defineBoundary catches view errors with the innermost boundary and HTTP status", async () => {
    const OuterBoundary = ((
      renderer: { push(chunk: string): void },
      _props: { error?: unknown },
    ): void => {
      renderer.push("<p>outer-error</p>");
    }) as unknown as ViewComponent;

    const InnerBoundary = ((
      renderer: { push(chunk: string): void },
      props: { error?: { readonly message?: string } },
    ): void => {
      renderer.push(`<p>inner:${props.error?.message ?? "unknown"}</p>`);
    }) as unknown as ViewComponent;

    const BrokenView = ((_renderer: unknown, _props: Record<string, unknown>): void => {
      throw new NotFoundError("Missing post");
    }) as unknown as ViewComponent;

    const routes = defineBoundary(
      OuterBoundary,
      defineBoundary(() => InnerBoundary, defineView("/broken", BrokenView)),
    );

    const url = new URL("https://example.test/broken");
    const brokenRoute = requireDefined(routes[0], "broken route");
    const match = requireDefined(brokenRoute.urlPattern.exec(url), "URLPattern match");
    const response = (await brokenRoute.callback({
      match,
      parameters: {},
      request: new Request(url),
      url,
    })) as Response;

    expect(response.status).toBe(404);
    expect(await response.text()).toContain("<p>inner:Missing post</p>");

    // HTTPRedirect bypasses defineBoundary and returns a 303 redirect Response:
    const RedirectingView = ((_renderer: unknown, _props: Record<string, unknown>): void => {
      throw new HTTPRedirect("/login", 303);
    }) as unknown as ViewComponent;

    const redirectRoutes = defineBoundary(InnerBoundary, defineView("/secret", RedirectingView));
    const redirectRoute = requireDefined(redirectRoutes[0], "redirect route");
    const secretUrl = new URL("https://example.test/secret");
    const redirectResponse = (await redirectRoute.callback({
      match: requireDefined(redirectRoute.urlPattern.exec(secretUrl), "URLPattern match"),
      parameters: {},
      request: new Request(secretUrl),
      url: secretUrl,
    })) as Response;
    expect(redirectResponse.status).toBe(303);
    expect(redirectResponse.headers.get("Location")).toBe("/login");
  });

  test("defineView stamps active CSP nonce onto head style and script tags", async () => {
    const StyledView = ((
      renderer: {
        head(fn: (headRenderer: { push(chunk: string): void }) => void): void;
        push(chunk: string): void;
      },
      _props: Record<string, unknown>,
    ): void => {
      const nonce = getCSPNonce();
      renderer.head((headRenderer) => {
        headRenderer.push("<style>body{color:red}</style>");
      });
      renderer.push(`<p data-nonce="${nonce ?? ""}">styled</p>`);
    }) as unknown as ViewComponent;

    const router = defineRouter(
      useMiddleware(
        [
          createCSPMiddleware({
            directives: {
              defaultSrc: ["'self'"],
              styleSrc: ["'self'", CSP_NONCE],
            },
          }),
        ],
        defineView("/styled", StyledView),
      ),
    );
    const app = createWebApp({ router });

    const response = await app.fetch("https://example.test/styled");
    expect(response.status).toBe(200);
    const cspHeader = response.headers.get("content-security-policy") ?? "";
    const nonceMatch = /'nonce-([^']+)'/u.exec(cspHeader);
    expect(nonceMatch).not.toBeNull();
    const nonce = requireDefined(nonceMatch?.[1], "CSP nonce");
    const html = await response.text();
    expect(html).toContain(`<style nonce="${nonce}">body{color:red}</style>`);
    expect(html).toContain(`data-nonce="${nonce}"`);
  });

  test("defineView matches GET and HEAD only, falling through on POST to same-path handlers", async () => {
    const NotesPage = ((
      renderer: { push(chunk: string): void },
      _props: Record<string, unknown>,
    ): void => {
      renderer.push("<main>notes</main>");
    }) as unknown as ViewComponent;

    const router = defineRouter(
      defineView("/notes", NotesPage),
      defineEndpoint("/notes", () => new Response("created", { status: 201 })),
    );
    const app = createWebApp({ router });

    const getResponse = await app.fetch("https://example.test/notes");
    expect(getResponse.status).toBe(200);
    const getHTML = await getResponse.text();
    expect(getHTML).toContain("<main>notes</main>");

    const headResponse = await app.fetch("https://example.test/notes", { method: "HEAD" });
    expect(headResponse.status).toBe(200);
    expect(headResponse.headers.get("Content-Type")).toBe("text/html; charset=utf-8");
    expect(headResponse.headers.get("Content-Length")).toBe(
      String(new TextEncoder().encode(getHTML).byteLength),
    );
    expect(await headResponse.text()).toBe("");

    const postResponse = await app.fetch("https://example.test/notes", { method: "POST" });
    expect(postResponse.status).toBe(201);
    expect(await postResponse.text()).toBe("created");
  });

  test("renderView renders HTML5 document shell with props, layouts, custom status, and CSP nonce", async () => {
    const ShellLayout = ((
      renderer: { push(chunk: string): void },
      props: { children?: (r: unknown) => void },
    ): void => {
      renderer.push("<section>");
      props.children?.(renderer);
      renderer.push("</section>");
    }) as unknown as ViewComponent;

    const ErrorFormView = ((
      renderer: {
        head(fn: (headRenderer: { push(chunk: string): void }) => void): void;
        push(chunk: string): void;
      },
      props: { readonly error: string },
    ): void => {
      renderer.head((headRenderer) => {
        headRenderer.push("<style>.err{color:red}</style>");
      });
      renderer.push(`<p class="err">${props.error}</p>`);
    }) as unknown as ViewComponent<{ readonly error: string }>;

    const router = defineRouter(
      useMiddleware(
        [
          createCSPMiddleware({
            directives: {
              defaultSrc: ["'self'"],
              styleSrc: ["'self'", CSP_NONCE],
            },
          }),
        ],
        defineEndpoint("/submit", () =>
          renderView(ErrorFormView, {
            headers: { "x-form-state": "invalid" },
            lang: "fr",
            layouts: [ShellLayout],
            props: { error: "Required" },
            status: 422,
          }),
        ),
      ),
    );
    const app = createWebApp({
      onNotFound: (request) =>
        renderView(ErrorFormView, {
          props: { error: `Missing ${new URL(request.url).pathname}` },
          status: 404,
        }),
      router,
    });

    const formResponse = await app.fetch("https://example.test/submit", { method: "POST" });
    expect(formResponse.status).toBe(422);
    expect(formResponse.headers.get("x-form-state")).toBe("invalid");
    const cspHeader = formResponse.headers.get("content-security-policy") ?? "";
    const nonce = requireDefined(/'nonce-([^']+)'/u.exec(cspHeader)?.[1], "CSP nonce");
    const formHTML = await formResponse.text();
    expect(formHTML).toContain('<html lang="fr">');
    expect(formHTML).toContain('<meta charset="utf-8">');
    expect(formHTML).toContain(
      '<meta name="viewport" content="width=device-width, initial-scale=1">',
    );
    expect(formHTML).toContain(`<style nonce="${nonce}">.err{color:red}</style>`);
    expect(formHTML).toContain('<section><p class="err">Required</p></section>');

    const notFoundResponse = await app.fetch("https://example.test/nope");
    expect(notFoundResponse.status).toBe(404);
    const notFoundHTML = await notFoundResponse.text();
    expect(notFoundHTML).toContain('<html lang="en">');
    expect(notFoundHTML).toContain("Missing /nope");
  });

  test("defineView awaits async Svelte 5 SSR components, preserves AsyncContext, and catches async errors in defineBoundary", async () => {
    const AsyncView = ((
      renderer: {
        child(fn: (childRenderer: { push(chunk: string): void }) => Promise<void> | void): void;
      },
      _props: Record<string, unknown>,
    ): void => {
      renderer.child(async (childRenderer) => {
        const before = getRequestContext<"/async/:slug">().parameters.slug;
        await Promise.resolve();
        const after = getRequestContext<"/async/:slug">().parameters.slug;
        if (after === "missing") {
          throw new NotFoundError("Async note missing");
        }
        if (after === "redirect") {
          throw new HTTPRedirect("/target", 303);
        }
        childRenderer.push(`<article>${before}:${after}</article>`);
      });
    }) as unknown as ViewComponent;

    const ErrorBoundary = ((
      renderer: { push(chunk: string): void },
      props: { error?: { readonly message?: string } },
    ): void => {
      renderer.push(`<p>boundary:${props.error?.message ?? "unknown"}</p>`);
    }) as unknown as ViewComponent;

    const router = defineRouter(
      defineBoundary(ErrorBoundary, defineView("/async/:slug", AsyncView)),
    );
    const app = createWebApp({ router });

    const okResponse = await app.fetch("https://example.test/async/hello");
    expect(okResponse.status).toBe(200);
    expect(await okResponse.text()).toContain("<article>hello:hello</article>");

    const notFoundResponse = await app.fetch("https://example.test/async/missing");
    expect(notFoundResponse.status).toBe(404);
    expect(await notFoundResponse.text()).toContain("<p>boundary:Async note missing</p>");

    const redirectResponse = await app.fetch("https://example.test/async/redirect");
    expect(redirectResponse.status).toBe(303);
    expect(redirectResponse.headers.get("Location")).toBe("/target");
  });

  test("defineView and defineLayout run async load() in parallel with isolated props, lang, redirects, and boundaries", async () => {
    const timeline: string[] = [];

    const AppLayout = ((
      renderer: { push(chunk: string): void },
      props: {
        readonly children?: (r: unknown) => void;
        readonly sessionUser: string;
        readonly title?: string;
      },
    ): void => {
      renderer.push(
        `<div data-user="${props.sessionUser}" data-leaked="${props.title ?? "none"}">`,
      );
      props.children?.(renderer);
      renderer.push("</div>");
    }) as unknown as ViewComponent<{ readonly sessionUser: string }>;

    const PostView = ((
      renderer: { push(chunk: string): void },
      props: { readonly sessionUser?: string; readonly title: string },
    ): void => {
      renderer.push(
        `<article data-leaked="${props.sessionUser ?? "none"}">${props.title}</article>`,
      );
    }) as unknown as ViewComponent<{ readonly title: string }>;

    const ErrorBoundary = ((
      renderer: { push(chunk: string): void },
      props: { error?: { readonly message?: string } },
    ): void => {
      renderer.push(`<p>load-error:${props.error?.message ?? "unknown"}</p>`);
    }) as unknown as ViewComponent;

    const router = defineRouter(
      defineBoundary(
        ErrorBoundary,
        defineLayout(
          {
            component: AppLayout,
            async load() {
              timeline.push("layout:start");
              await Promise.resolve();
              const pathname = getRequestContext().url.pathname;
              timeline.push("layout:end");
              return { sessionUser: `user:${pathname}` };
            },
          },
          defineView("/posts/:slug", PostView, {
            lang: "es",
            async load(context) {
              timeline.push("view:start");
              await Promise.resolve();
              if (context.parameters.slug === "missing") {
                throw new NotFoundError("Post not found");
              }
              if (context.parameters.slug === "moved") {
                throw new HTTPRedirect("/posts/new", 301);
              }
              timeline.push("view:end");
              return { title: `Post ${context.parameters.slug}` };
            },
          }),
        ),
      ),
    );
    const app = createWebApp({ router });

    const okResponse = await app.fetch("https://example.test/posts/hello");
    expect(okResponse.status).toBe(200);
    const okHTML = await okResponse.text();
    expect(okHTML).toContain('<html lang="es">');
    expect(okHTML).toContain(
      '<div data-user="user:/posts/hello" data-leaked="none"><article data-leaked="none">Post hello</article></div>',
    );
    // Both loaders started before either finished (parallel execution, no waterfall).
    expect(timeline.slice(0, 2).toSorted()).toEqual(["layout:start", "view:start"]);

    const missingResponse = await app.fetch("https://example.test/posts/missing");
    expect(missingResponse.status).toBe(404);
    expect(await missingResponse.text()).toContain("<p>load-error:Post not found</p>");

    const redirectResponse = await app.fetch("https://example.test/posts/moved");
    expect(redirectResponse.status).toBe(301);
    expect(redirectResponse.headers.get("Location")).toBe("/posts/new");
  });
});
