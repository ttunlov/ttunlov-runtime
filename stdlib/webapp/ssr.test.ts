/**
 * Unit and integration tests for `ttunlov:webapp/ssr`.
 */
import type { ViewComponent } from "ttunlov:webapp/svelte";
import { HTTPRedirect, NotFoundError } from "ttunlov:net/http";
import { expect } from "ttunlov:test/expect";
import { describe, test } from "ttunlov:test/runner";
import { getAppContext } from "ttunlov:webapp/client";
import { applyHeaders, useMiddleware } from "ttunlov:webapp/middleware";
import { getRequestContext } from "ttunlov:webapp/request";
import { defineEndpoint, defineGroup, defineRouter } from "ttunlov:webapp/router";
import { createCSPMiddleware, CSP_NONCE, getCSPNonce } from "ttunlov:webapp/security";
import { createWebApp } from "ttunlov:webapp/server";
import { createSSRWebApp, renderView, serveSSRWebApp, withSSR } from "ttunlov:webapp/ssr";
import { defineBoundary, defineLayout, defineView, getRouteContext } from "ttunlov:webapp/svelte";

function requireDefined<Value>(value: Value | null | undefined, label: string): Value {
  if (value === null || value === undefined) {
    throw new Error(`Expected ${label} to be defined`);
  }
  return value;
}

describe("ttunlov:webapp/ssr", () => {
  test("withSSR renders direct and lazy Svelte components with AsyncContext", async () => {
    const DirectView = ((
      renderer: { push(chunk: string): void },
      _props: Record<string, unknown>,
    ): void => {
      const fromAsyncContext = getRequestContext<"/users/:id">();
      renderer.push(
        `<main>${fromAsyncContext.parameters.id}:${fromAsyncContext.url.pathname}</main>`,
      );
    }) as unknown as ViewComponent;

    const router = withSSR(
      defineView("/users/:id", DirectView),
      defineView("/lazy/:id", () => Promise.resolve({ default: DirectView })),
    );
    const app = createWebApp({ router });

    const directResponse = await app.fetch("https://example.test/users/7");
    expect(directResponse.status).toBe(200);
    expect(directResponse.headers.get("Content-Type")).toBe("text/html; charset=utf-8");
    const directHTML = await directResponse.text();
    expect(directHTML).toContain("<!DOCTYPE html>");
    expect(directHTML).toContain("<main>7:/users/7</main>");

    const lazyResponse = await app.fetch("https://example.test/lazy/9");
    expect(await lazyResponse.text()).toContain("<main>9:/lazy/9</main>");
  });

  test("withSSR flattens nested layouts outermost to innermost and passes non-view routes through", async () => {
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

    const router = withSSR(
      defineLayout(
        OuterLayout,
        defineGroup(
          "/pages",
          defineLayout(() => InnerLayout, defineView("/hello", PageView)),
        ),
        defineEndpoint("/api/ping", () => new Response("pong")),
      ),
    );
    const app = createWebApp({ router });

    const html = await (await app.fetch("https://example.test/pages/hello")).text();
    expect(html).toContain(
      '<div class="outer"><!--[--><section class="inner"><!--[--><h1>Hello</h1><!--]--></section><!--]--></div>',
    );
    expect(await (await app.fetch("https://example.test/api/ping")).text()).toBe("pong");
  });

  test("withSSR catches view errors with the innermost boundary and lets HTTPRedirect pass through", async () => {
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

    const RedirectingView = ((_renderer: unknown, _props: Record<string, unknown>): void => {
      throw new HTTPRedirect("/login", 303);
    }) as unknown as ViewComponent;

    const router = withSSR(
      defineBoundary(
        OuterBoundary,
        defineBoundary(() => InnerBoundary, defineView("/broken", BrokenView)),
      ),
      defineBoundary(InnerBoundary, defineView("/secret", RedirectingView)),
    );
    const app = createWebApp({ router });

    const brokenResponse = await app.fetch("https://example.test/broken");
    expect(brokenResponse.status).toBe(404);
    expect(await brokenResponse.text()).toContain("<p>inner:Missing post</p>");

    const redirectResponse = await app.fetch("https://example.test/secret");
    expect(redirectResponse.status).toBe(303);
    expect(redirectResponse.headers.get("Location")).toBe("/login");
  });

  test("withSSR stamps active CSP nonce onto head style and script tags and falls through on POST", async () => {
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
        withSSR(defineView("/styled", StyledView)),
      ),
      defineEndpoint("/styled", () => new Response("created", { status: 201 })),
    );
    const app = createWebApp({ router });

    const response = await app.fetch("https://example.test/styled");
    expect(response.status).toBe(200);
    const cspHeader = response.headers.get("content-security-policy") ?? "";
    const nonce = requireDefined(/'nonce-([^']+)'/u.exec(cspHeader)?.[1], "CSP nonce");
    const html = await response.text();
    expect(html).toContain(`<style nonce="${nonce}">body{color:red}</style>`);
    expect(html).toContain(`data-nonce="${nonce}"`);

    const headResponse = await app.fetch("https://example.test/styled", { method: "HEAD" });
    expect(headResponse.status).toBe(200);
    expect(await headResponse.text()).toBe("");

    const postResponse = await app.fetch("https://example.test/styled", { method: "POST" });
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
    expect(formHTML).toContain(`<style nonce="${nonce}">.err{color:red}</style>`);
    expect(formHTML).toContain('<section><!--[--><p class="err">Required</p><!--]--></section>');

    const notFoundResponse = await app.fetch("https://example.test/nope");
    expect(notFoundResponse.status).toBe(404);
    expect(await notFoundResponse.text()).toContain("Missing /nope");
  });

  test("withSSR preserves RequestContext across async Svelte 5 SSR with lang, redirects, and boundaries", async () => {
    interface AsyncServerRenderer {
      child(callback: (childRenderer: AsyncServerRenderer) => Promise<void> | void): void;
      push(chunk: (() => Promise<string>) | string): void;
    }

    const AppLayout = ((
      renderer: AsyncServerRenderer,
      props: { readonly children?: (r: unknown) => void },
    ): void => {
      renderer.child(async (child) => {
        await Promise.resolve();
        const pathname = getRequestContext().url.pathname;
        child.push(`<div data-user="user:${pathname}">`);
        props.children?.(child);
        child.push("</div>");
      });
    }) as unknown as ViewComponent;

    const PostView = ((renderer: AsyncServerRenderer): void => {
      renderer.push(async () => {
        await Promise.resolve();
        const { parameters } = getRequestContext<"/posts/:slug">();
        if (parameters.slug === "missing") {
          throw new NotFoundError("Post not found");
        }
        if (parameters.slug === "moved") {
          throw new HTTPRedirect("/posts/new", 301);
        }
        return `<article>Post ${parameters.slug}</article>`;
      });
    }) as unknown as ViewComponent;

    const ErrorBoundary = ((
      renderer: { push(chunk: string): void },
      props: { error?: { readonly message?: string } },
    ): void => {
      renderer.push(`<p>async-error:${props.error?.message ?? "unknown"}</p>`);
    }) as unknown as ViewComponent;

    const router = withSSR(
      defineBoundary(
        ErrorBoundary,
        defineLayout(AppLayout, defineView("/posts/:slug", PostView, { lang: "es" })),
      ),
    );
    const app = createWebApp({ router });

    const okResponse = await app.fetch("https://example.test/posts/hello");
    expect(okResponse.status).toBe(200);
    const okHTML = await okResponse.text();
    expect(okHTML).toContain('<html lang="es">');
    expect(okHTML).toContain(
      '<div data-user="user:/posts/hello"><!--[--><article>Post hello</article><!--]--></div>',
    );

    const missingResponse = await app.fetch("https://example.test/posts/missing");
    expect(missingResponse.status).toBe(404);
    expect(await missingResponse.text()).toContain("<p>async-error:Post not found</p>");

    const redirectResponse = await app.fetch("https://example.test/posts/moved");
    expect(redirectResponse.status).toBe(301);
    expect(redirectResponse.headers.get("Location")).toBe("/posts/new");
  });

  test("withSSR seeds isomorphic getRouteContext() and leaves getAppContext() undefined on the server", async () => {
    let seenClientApp: unknown = "unset";

    const UserView = ((
      renderer: { push(chunk: string): void },
      _props: Record<string, unknown>,
    ): void => {
      const route = getRouteContext<"/users/:id">();
      seenClientApp = getAppContext();
      renderer.push(
        `<p>${route.parameters.id}|${route.url.pathname}|${route.match?.pathname.input ?? "none"}</p>`,
      );
    }) as unknown as ViewComponent;

    const app = createWebApp({
      router: withSSR(defineView("/users/:id", UserView)),
    });

    const response = await app.fetch("https://example.test/users/42");
    expect(response.status).toBe(200);
    expect(await response.text()).toContain("<p>42|/users/42|/users/42</p>");
    expect(seenClientApp).toBeUndefined();
  });

  test("createSSRWebApp auto-wraps ViewRoutes, middleware, notFound component, and hotReload", async () => {
    const HomeView = ((renderer: { push(chunk: string): void }): void => {
      renderer.push("<h1>SSR Home</h1>");
    }) as unknown as ViewComponent;
    const NotFoundView = ((
      renderer: { push(chunk: string): void },
      props: { readonly pathname?: string },
    ): void => {
      renderer.push(`<p>Missing:${props.pathname ?? ""}</p>`);
    }) as unknown as ViewComponent;

    const app = createSSRWebApp({
      hotReload: true,
      middleware: [applyHeaders({ "X-SSR": "1" })],
      notFound: NotFoundView,
      routes: [defineView("/", HomeView)],
    });

    const okResponse = await app.fetch("https://example.test/");
    expect(okResponse.status).toBe(200);
    expect(okResponse.headers.get("X-SSR")).toBe("1");
    const okHTML = await okResponse.text();
    expect(okHTML).toContain("<h1>SSR Home</h1>");
    expect(okHTML).toContain('new EventSource("/__ttunlov_reload")');

    const missingResponse = await app.fetch("https://example.test/nope");
    expect(missingResponse.status).toBe(404);
    expect(await missingResponse.text()).toContain("<p>Missing:/nope</p>");
  });

  test("serveSSRWebApp binds an HTTP server and renders Svelte views", async () => {
    const HomeView = ((renderer: { push(chunk: string): void }): void => {
      renderer.push("<h1>Served SSR</h1>");
    }) as unknown as ViewComponent;

    await using server = await serveSSRWebApp({
      hostname: "127.0.0.1",
      port: 0,
      routes: [defineView("/", HomeView)],
    });

    const response = await fetch(`http://${server.hostname}:${server.port}/`);
    expect(response.status).toBe(200);
    expect(await response.text()).toContain("<h1>Served SSR</h1>");
  });
});
