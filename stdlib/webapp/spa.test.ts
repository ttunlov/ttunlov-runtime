import type { BrowserBundleResult } from "ttunlov:toolchain/bundling";
import { createTemporaryDirectory, writeText } from "ttunlov:io/filesystem";
import { createWritableMemoryFileSystem } from "ttunlov:io/memory";
import { join } from "ttunlov:platform/path";
import { expect } from "ttunlov:test/expect";
import { describe, test } from "ttunlov:test/runner";
import { createTemplate } from "ttunlov:text/jinja2";
import { createBundler } from "ttunlov:toolchain/bundling";
import { createProjectDirectories } from "ttunlov:toolchain/pathing";
import { useMiddleware } from "ttunlov:webapp/middleware";
import { defineEndpoint, defineRouter } from "ttunlov:webapp/router";
import { createCSPMiddleware, CSP_NONCE } from "ttunlov:webapp/security";
import { createWebApp } from "ttunlov:webapp/server";
import {
  createSPAWebApp,
  defineSPA,
  exportSPAWebApp,
  renderSPAShell,
  serveSPAWebApp,
} from "ttunlov:webapp/spa";
import { prerenderRoutesToFileSystem } from "ttunlov:webapp/ssg";
import { createTestBrowserBundle } from "./_internal/test_fixtures.ts";

const createSampleBundle = () => createTestBrowserBundle({ cssBody: "body { color: navy; }" });

describe("ttunlov:webapp/spa", () => {
  test("renderSPAShell renders default HTML5 shell with escaped attributes and nonce", () => {
    const bundle = createSampleBundle();
    const entry = bundle.entries["app"];
    expect(entry).toBeDefined();
    if (entry === undefined) {
      return;
    }

    const html = renderSPAShell(entry, {
      head: '<meta name="description" content="Demo">',
      lang: "en-US",
      mountID: "root",
      nonce: "nonce-abc",
      title: "Docs & <Guides>",
    });

    expect(html.startsWith("<!DOCTYPE html>")).toBe(true);
    expect(html).toContain('<html lang="en-US">');
    expect(html).toContain("<title>Docs &amp; &lt;Guides&gt;</title>");
    expect(html).toContain('<link rel="stylesheet" href="/assets/app-87654321.css">');
    expect(html).toContain('<link rel="modulepreload" href="/chunks/shared-abcdef01.js">');
    expect(html).toContain('<meta name="description" content="Demo">');
    expect(html).toContain('<div id="root"></div>');
    expect(html).toContain(
      '<script type="module" nonce="nonce-abc" src="/chunks/app-12345678.js"></script>',
    );
  });

  test("renderSPAShell supports custom Jinja2 string and compiled templates", () => {
    const bundle = createSampleBundle();
    const entry = bundle.entries["app"];
    expect(entry).toBeDefined();
    if (entry === undefined) {
      return;
    }

    const templateSource =
      '<html lang="{{ lang }}"><title>{{ title }} - {{ data.version }}</title><div id="{{ mountID }}"></div><script src="{{ scriptPath }}"></script></html>';

    const fromString = renderSPAShell(entry, {
      template: templateSource,
      templateData: { version: "2.0" },
      title: "Custom",
    });
    expect(fromString).toBe(
      '<html lang="en"><title>Custom - 2.0</title><div id="app"></div><script src="/chunks/app-12345678.js"></script></html>',
    );

    const compiled = createTemplate(templateSource);
    const fromCompiled = renderSPAShell(entry, {
      mountID: "main",
      template: compiled,
      templateData: { version: "3.0" },
      title: "Compiled",
    });
    expect(fromCompiled).toBe(
      '<html lang="en"><title>Compiled - 3.0</title><div id="main"></div><script src="/chunks/app-12345678.js"></script></html>',
    );
  });

  test("defineSPA serves immutable assets, client fallbacks, and CSP nonces in createWebApp", async () => {
    const bundle = createSampleBundle();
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
          ],
          ...defineSPA(bundle, { title: "Live SPA" }),
        ),
      ),
    });

    const jsResponse = await app.fetch(new Request("http://localhost/chunks/app-12345678.js"));
    expect(jsResponse.status).toBe(200);
    expect(jsResponse.headers.get("Cache-Control")).toBe("public, max-age=31536000, immutable");
    expect(jsResponse.headers.get("Content-Type")).toContain("javascript");
    expect(await jsResponse.text()).toBe('console.log("app");');

    const headResponse = await app.fetch(
      new Request("http://localhost/assets/app-87654321.css", { method: "HEAD" }),
    );
    expect(headResponse.status).toBe(200);
    expect(await headResponse.text()).toBe("");

    const rootResponse = await app.fetch(new Request("http://localhost/"));
    expect(rootResponse.status).toBe(200);
    expect(rootResponse.headers.get("Content-Type")).toBe("text/html; charset=utf-8");
    const rootHTML = await rootResponse.text();
    expect(rootHTML).toContain("<title>Live SPA</title>");
    expect(rootHTML).toMatch(
      /<script type="module" nonce="[^"]+" src="\/chunks\/app-12345678\.js">/u,
    );

    const deepResponse = await app.fetch(new Request("http://localhost/users/42/settings"));
    expect(deepResponse.status).toBe(200);
    expect(await deepResponse.text()).toContain('<div id="app"></div>');
  });

  test("defineSPA validates entryName for multi-entry bundles", () => {
    const bundle = createSampleBundle();
    const appEntry = bundle.entries["app"];
    expect(appEntry).toBeDefined();
    if (appEntry === undefined) {
      return;
    }

    const multiEntryBundle: BrowserBundleResult = {
      ...bundle,
      entries: {
        admin: appEntry,
        app: appEntry,
      },
    };

    expect(() => defineSPA(multiEntryBundle)).toThrow(TypeError);
    expect(() => defineSPA(multiEntryBundle, { entryName: "missing" })).toThrow(RangeError);
    expect(defineSPA(multiEntryBundle, { entryName: "admin" }).length).toBeGreaterThan(0);
  });

  test("defineSPA ejects index.html, fallback, and hashed assets via prerenderRoutesToFileSystem", async () => {
    const bundle = createSampleBundle();
    const memoryFS = createWritableMemoryFileSystem();
    const routes = defineSPA(bundle, {
      fallback: "200.html",
      title: "Static SPA",
    });

    const report = await prerenderRoutesToFileSystem(routes, {
      fileSystem: memoryFS,
      outputDirectory: "dist",
      prerenderAll: true,
    });

    const emittedPaths = report.files.map((file) => file.filePath).toSorted();
    expect(emittedPaths).toEqual([
      "200.html",
      "assets/app-87654321.css",
      "chunks/app-12345678.js",
      "chunks/shared-abcdef01.js",
      "index.html",
    ]);
    expect(report.skipped).toEqual(["/*"]);

    const indexHTML = await memoryFS.readText("dist/index.html");
    const fallbackHTML = await memoryFS.readText("dist/200.html");
    expect(indexHTML).toContain("<title>Static SPA</title>");
    expect(fallbackHTML).toBe(indexHTML);
  });

  test("bundles a Svelte 5 SPA entry and ejects it to a static directory end to end", async () => {
    await using tempDir = await createTemporaryDirectory({ prefix: "ttunlov-spa-e2e-" });
    await writeText(
      join(tempDir.path, "AppLayout.svelte"),
      `<script lang="ts">
  import type { Snippet } from "svelte";
  let { children }: { children: Snippet } = $props();
</script>
<main>{@render children()}</main>
<style>
  main { padding: 1rem; }
</style>
`,
    );
    await writeText(
      join(tempDir.path, "HomeView.svelte"),
      `<script lang="ts">
  import { getRouteContext } from "ttunlov:webapp/svelte";
  const route = getRouteContext();
</script>
<h1>{route.url.pathname}</h1>
<style>
  h1 { color: teal; }
</style>
`,
    );
    await writeText(
      join(tempDir.path, "client.ts"),
      `import { mountApp } from "ttunlov:webapp/client";
import { defineLayout, defineView } from "ttunlov:webapp/svelte";
import AppLayout from "./AppLayout.svelte";

const root = (globalThis as { readonly document?: Document }).document?.getElementById("app");
if (root !== null && root !== undefined) {
  void mountApp({
    routes: defineLayout(
      AppLayout,
      defineView("/", () => import("./HomeView.svelte")),
    ),
    target: root,
  });
}
`,
    );

    const bundler = createBundler({
      project: createProjectDirectories(tempDir.path),
      shouldUseCache: false,
    });
    const bundle = await bundler.bundleBrowser({
      entries: { app: join(tempDir.path, "client.ts") },
      minify: true,
    });

    const memoryFS = createWritableMemoryFileSystem();
    const report = await prerenderRoutesToFileSystem(
      defineSPA(bundle, { fallback: "200.html", title: "E2E SPA" }),
      {
        fileSystem: memoryFS,
        outputDirectory: "dist",
        prerenderAll: true,
      },
    );

    const paths = report.files.map((file) => file.filePath);
    expect(paths).toContain("index.html");
    expect(paths).toContain("200.html");
    expect(paths.some((path) => path.endsWith(".js"))).toBe(true);
    expect(paths.some((path) => path.startsWith("assets/") && path.endsWith(".css"))).toBe(true);

    const indexHTML = await memoryFS.readText("dist/index.html");
    expect(indexHTML).toContain("<title>E2E SPA</title>");
    expect(indexHTML).toContain('<script type="module" src="');
    expect(indexHTML).toContain('<link rel="stylesheet" href="/assets/');
  });

  test("createSPAWebApp and exportSPAWebApp work with a prebuilt bundle and extra API routes", async () => {
    const bundle = createSampleBundle();
    using app = await createSPAWebApp({
      bundle,
      hotReload: true,
      routes: [defineEndpoint("/api/ping", () => Response.json({ ok: true }))],
      title: "Factory SPA",
    });

    const apiResponse = await app.fetch("http://localhost/api/ping");
    expect(await apiResponse.json()).toEqual({ ok: true });

    const htmlResponse = await app.fetch("http://localhost/dashboard");
    const html = await htmlResponse.text();
    expect(html).toContain("<title>Factory SPA</title>");
    expect(html).toContain('new EventSource("/__ttunlov_reload")');

    const memoryFS = createWritableMemoryFileSystem();
    const report = await exportSPAWebApp({
      bundle,
      fallback: "200.html",
      fileSystem: memoryFS,
      outputDirectory: "out",
      title: "Exported SPA",
    });
    expect(report.files.map((file) => file.filePath)).toContain("200.html");
    expect(await memoryFS.readText("out/index.html")).toContain("<title>Exported SPA</title>");
  });

  test("serveSPAWebApp serves the SPA shell and disposes the underlying DisposableWebApp", async () => {
    const bundle = createSampleBundle();
    const server = await serveSPAWebApp({
      bundle,
      hostname: "127.0.0.1",
      port: 0,
      title: "Served SPA",
    });

    try {
      expect(server.app.disposed).toBe(false);
      const response = await fetch(`http://${server.hostname}:${server.port}/any-route`);
      expect(response.status).toBe(200);
      expect(await response.text()).toContain("<title>Served SPA</title>");
    } finally {
      await server[Symbol.asyncDispose]();
    }

    expect(server.disposed).toBe(true);
    expect(server.app.disposed).toBe(true);
  });
});
