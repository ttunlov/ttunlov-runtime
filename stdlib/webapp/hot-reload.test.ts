import type { BrowserBundleResult } from "ttunlov:toolchain/bundling";
import { encodeText } from "ttunlov:encoding/utf8";
import { createTemporaryDirectory } from "ttunlov:io/filesystem";
import { expect } from "ttunlov:test/expect";
import { describe, test } from "ttunlov:test/runner";
import { watchRebuild } from "ttunlov:toolchain/hot-reload";
import { createProjectDirectories } from "ttunlov:toolchain/pathing";
import {
  defineDevSPA,
  defineLiveReloadChannel,
  renderLiveReloadScript,
  withLiveReload,
} from "ttunlov:webapp/hot-reload";
import { useMiddleware } from "ttunlov:webapp/middleware";
import { defineEndpoint, defineRouter } from "ttunlov:webapp/router";
import { createCSPMiddleware, CSP_NONCE } from "ttunlov:webapp/security";
import { createWebApp } from "ttunlov:webapp/server";

function createBundle(jsHash: string, cssHash: string, bodyText = "v1"): BrowserBundleResult {
  return {
    assets: [
      {
        bytes: encodeText(`console.log("${bodyText}");`),
        contentType: "text/javascript; charset=utf-8",
        filePath: `chunks/app-${jsHash}.js`,
        isEntry: true,
        isSourceMap: false,
      },
      {
        bytes: encodeText(`body { content: "${cssHash}"; }`),
        contentType: "text/css; charset=utf-8",
        filePath: `assets/app-${cssHash}.css`,
        isEntry: false,
        isSourceMap: false,
      },
    ],
    entries: {
      app: {
        preloadPaths: [],
        scriptPath: `/chunks/app-${jsHash}.js`,
        stylePaths: [`/assets/app-${cssHash}.css`],
      },
    },
    inputFiles: ["src/client.ts"],
  };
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

  test("withLiveReload injects script into HTML responses with CSP nonce and skips JSON", async () => {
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
            withLiveReload(),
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
      ),
    });

    const htmlResponse = await app.fetch(new Request("http://localhost/page"));
    expect(htmlResponse.status).toBe(200);
    const htmlBody = await htmlResponse.text();
    expect(htmlBody).toContain("<h1>Hi</h1>");
    expect(htmlBody).toMatch(/<script type="module" nonce="[^"]+">/u);
    expect(htmlBody).toContain('new EventSource("/__ttunlov_reload")');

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
});
