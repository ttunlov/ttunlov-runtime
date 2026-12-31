import type { BrowserBundleResult } from "ttunlov:toolchain/bundling";
import { createTemporaryDirectory } from "ttunlov:io/filesystem";
import { expect } from "ttunlov:test/expect";
import { describe, test } from "ttunlov:test/runner";
import { watchRebuild } from "ttunlov:toolchain/hot-reload";
import { createProjectDirectories } from "ttunlov:toolchain/pathing";
import {
  createLiveReloadMiddleware,
  defineDevSPA,
  defineLiveReloadChannel,
  renderLiveReloadScript,
  withDevMPA,
  withLiveReload,
} from "ttunlov:webapp/hot-reload";
import { useMiddleware } from "ttunlov:webapp/middleware";
import { defineEndpoint, defineRouter } from "ttunlov:webapp/router";
import { createCSPMiddleware, CSP_NONCE } from "ttunlov:webapp/security";
import { createWebApp } from "ttunlov:webapp/server";
import { createTestBrowserBundle } from "./_internal/test_fixtures.ts";

function createBundle(jsHash: string, cssHash: string, bodyText = "v1"): BrowserBundleResult {
  return createTestBrowserBundle({ bodyText, cssHash, includeSharedChunk: false, jsHash });
}

async function readNextSSEChunk(reader: ReadableStreamDefaultReader<Uint8Array>): Promise<string> {
  const { value } = await reader.read();
  return value === undefined ? "" : new TextDecoder().decode(value);
}

describe("ttunlov:webapp/hot-reload", () => {
  test("renderLiveReloadScript includes EventSource path and optional CSP nonce", () => {
    const script = renderLiveReloadScript({
      nonce: "nonce-xyz",
      reloadPath: "/__dev_sse",
    });

    expect(script).toContain('<script type="module" nonce="nonce-xyz">');
    expect(script).toContain('new EventSource("/__dev_sse")');
    expect(script).toContain('addEventListener("connected"');
    expect(script).toContain('addEventListener("css"');
    expect(script).toContain('addEventListener("reload"');
    expect(script).toContain('addEventListener("error"');
  });

  test("withLiveReload and createLiveReloadMiddleware inject script into HTML responses with CSP nonce and skips JSON", async () => {
    const app = createWebApp({
      router: defineRouter(
        useMiddleware(
          [
            createCSPMiddleware({
              directives: {
                defaultSrc: ["'self'"],
                scriptSrc: ["'self'", CSP_NONCE],
              },
            }),
            withLiveReload,
          ],
          defineEndpoint(
            "/page",
            () =>
              new Response("<!DOCTYPE html><html><body><h1>Hi</h1></body></html>", {
                headers: { "Content-Type": "text/html; charset=utf-8" },
              }),
          ),
          defineEndpoint("/api", () => Response.json({ ok: true })),
        ),
        useMiddleware(
          [createLiveReloadMiddleware({ reloadPath: "/__custom_reload" })],
          defineEndpoint(
            "/custom",
            () =>
              new Response("<!DOCTYPE html><html><body><h1>Custom</h1></body></html>", {
                headers: { "Content-Type": "text/html; charset=utf-8" },
              }),
          ),
        ),
      ),
    });

    const htmlResponse = await app.fetch(new Request("http://localhost/page"));
    expect(htmlResponse.status).toBe(200);
    const htmlBody = await htmlResponse.text();
    expect(htmlBody).toContain("<h1>Hi</h1>");
    expect(htmlBody).toMatch(/<script type="module" nonce="[^"]+">/u);
    expect(htmlBody).toContain('new EventSource("/__ttunlov_reload")');

    const customHTML = await (await app.fetch(new Request("http://localhost/custom"))).text();
    expect(customHTML).toContain('new EventSource("/__custom_reload")');

    const jsonResponse = await app.fetch(new Request("http://localhost/api"));
    expect(await jsonResponse.json()).toEqual({ ok: true });
  });

  test("defineLiveReloadChannel streams connected, css, reload, and error events", async () => {
    await using tempDir = await createTemporaryDirectory({ prefix: "ttunlov-hot-reload-" });
    let buildStep = 0;
    const bundles = [
      createBundle("js1", "css1", "v1"),
      createBundle("js1", "css2", "v1"),
      createBundle("js2", "css2", "v2"),
    ];

    using session = await watchRebuild<BrowserBundleResult>({
      project: createProjectDirectories(tempDir.path),
      rebuild() {
        const index = buildStep;
        buildStep += 1;
        if (index === 3) {
          throw new Error("Syntax error in App.svelte");
        }
        const selected = bundles[index] ?? bundles[2];
        if (selected === undefined) {
          throw new Error("Unexpected missing test bundle");
        }
        return selected;
      },
    });

    const app = createWebApp({
      router: defineRouter(defineLiveReloadChannel("/__ttunlov_reload", { session })),
    });

    const abortController = new AbortController();
    const response = await app.fetch(
      new Request("http://localhost/__ttunlov_reload", { signal: abortController.signal }),
    );
    expect(response.status).toBe(200);
    expect(response.headers.get("Content-Type")).toContain("text/event-stream");
    expect(response.body).not.toBeNull();
    if (response.body === null) {
      return;
    }

    const reader = response.body.getReader();
    try {
      const connectedChunk = await readNextSSEChunk(reader);
      expect(connectedChunk).toContain("event: connected");
      expect(connectedChunk).toContain('"generation":1');
      expect(connectedChunk).toContain('"instanceID":"');

      await session.rebuild();
      const cssChunk = await readNextSSEChunk(reader);
      expect(cssChunk).toContain("event: css");
      expect(cssChunk).toContain("/assets/app-css2.css");

      await session.rebuild();
      const reloadChunk = await readNextSSEChunk(reader);
      expect(reloadChunk).toContain("event: reload");
      expect(reloadChunk).toContain('"generation":3');

      await session.rebuild();
      const errorChunk = await readNextSSEChunk(reader);
      expect(errorChunk).toContain("event: error");
      expect(errorChunk).toContain("Syntax error in App.svelte");
    } finally {
      abortController.abort();
      await reader.cancel();
    }
  });

  test("defineDevSPA dynamically serves rebuilt assets with no-store and injects live-reload script", async () => {
    await using tempDir = await createTemporaryDirectory({ prefix: "ttunlov-dev-spa-" });
    let buildStep = 0;

    using session = await watchRebuild<BrowserBundleResult>({
      project: createProjectDirectories(tempDir.path),
      rebuild() {
        buildStep += 1;
        return buildStep === 1
          ? createBundle("aaa", "111", "first")
          : createBundle("bbb", "222", "second");
      },
    });

    const app = createWebApp({
      router: defineRouter(defineDevSPA(session, { title: "Dev SPA" })),
    });

    const initialHTML = await (await app.fetch(new Request("http://localhost/"))).text();
    expect(initialHTML).toContain("<title>Dev SPA</title>");
    expect(initialHTML).toContain("/chunks/app-aaa.js");
    expect(initialHTML).toContain('new EventSource("/__ttunlov_reload")');

    const initialAsset = await app.fetch(new Request("http://localhost/chunks/app-aaa.js"));
    expect(initialAsset.status).toBe(200);
    expect(initialAsset.headers.get("Cache-Control")).toBe("no-store");
    expect(await initialAsset.text()).toBe('console.log("first");');

    await session.rebuild();

    const updatedHTML = await (await app.fetch(new Request("http://localhost/dashboard"))).text();
    expect(updatedHTML).toContain("/chunks/app-bbb.js");
    expect(updatedHTML).toContain("/assets/app-222.css");

    const updatedAsset = await app.fetch(new Request("http://localhost/chunks/app-bbb.js"));
    expect(updatedAsset.status).toBe(200);
    expect(await updatedAsset.text()).toBe('console.log("second");');
  });

  test("withDevMPA dynamically serves rebuilt assets and injects hydration plus live-reload into SSR HTML", async () => {
    await using tempDir = await createTemporaryDirectory({ prefix: "ttunlov-dev-mpa-" });
    let buildStep = 0;

    using session = await watchRebuild<BrowserBundleResult>({
      project: createProjectDirectories(tempDir.path),
      rebuild() {
        buildStep += 1;
        return buildStep === 1
          ? createBundle("m1", "c1", "first-mpa")
          : createBundle("m2", "c2", "second-mpa");
      },
    });

    const app = createWebApp({
      router: defineRouter(
        withDevMPA(
          session,
          { hydrationData: { mode: "dev" } },
          defineEndpoint(
            "/",
            () =>
              new Response("<!DOCTYPE html><html><head></head><body><h1>MPA</h1></body></html>", {
                headers: { "Content-Type": "text/html; charset=utf-8" },
              }),
          ),
        ),
      ),
    });

    const firstHTML = await (await app.fetch(new Request("http://localhost/"))).text();
    expect(firstHTML).toContain('<div id="app"><h1>MPA</h1></div>');
    expect(firstHTML).toContain('{"mode":"dev"}');
    expect(firstHTML).toContain("/chunks/app-m1.js");
    expect(firstHTML).toContain('new EventSource("/__ttunlov_reload")');

    await session.rebuild();

    const secondHTML = await (await app.fetch(new Request("http://localhost/"))).text();
    expect(secondHTML).toContain("/chunks/app-m2.js");
    expect(secondHTML).toContain("/assets/app-c2.css");

    const rebuiltAsset = await app.fetch(new Request("http://localhost/chunks/app-m2.js"));
    expect(rebuiltAsset.status).toBe(200);
    expect(rebuiltAsset.headers.get("Cache-Control")).toBe("no-store");
    expect(await rebuiltAsset.text()).toBe('console.log("second-mpa");');

    const defaultOptionsApp = createWebApp({
      router: defineRouter(
        withDevMPA(
          session,
          defineEndpoint(
            "/",
            () =>
              new Response("<!DOCTYPE html><html><head></head><body><h1>Bare</h1></body></html>", {
                headers: { "Content-Type": "text/html; charset=utf-8" },
              }),
          ),
        ),
      ),
    });
    const bareHTML = await (await defaultOptionsApp.fetch(new Request("http://localhost/"))).text();
    expect(bareHTML).toContain('<div id="app"><h1>Bare</h1></div>');
    expect(bareHTML).toContain("/chunks/app-m2.js");
  });
});
