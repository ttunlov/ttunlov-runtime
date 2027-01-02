import type { ViewComponent } from "ttunlov:webapp/svelte";
import { createTemporaryDirectory, writeText } from "ttunlov:io/filesystem";
import { createWritableMemoryFileSystem } from "ttunlov:io/memory";
import { join } from "ttunlov:platform/path";
import { expect } from "ttunlov:test/expect";
import { describe, test } from "ttunlov:test/runner";
import { createBundler } from "ttunlov:toolchain/bundling";
import { createProjectDirectories } from "ttunlov:toolchain/pathing";
import { useMiddleware } from "ttunlov:webapp/middleware";
import {
  createMPAWebApp,
  exportMPAWebApp,
  injectHydrationIntoHTML,
  serveMPAWebApp,
  withMPA,
} from "ttunlov:webapp/mpa";
import { defineEndpoint, defineRouter } from "ttunlov:webapp/router";
import { createRPCClient, defineRPCEndpoint } from "ttunlov:webapp/rpc";
import { createCSPMiddleware, CSP_NONCE } from "ttunlov:webapp/security";
import { createWebApp } from "ttunlov:webapp/server";
import { prerenderRoutesToFileSystem, withSSG } from "ttunlov:webapp/ssg";
import { withSSR } from "ttunlov:webapp/ssr";
import { defineView } from "ttunlov:webapp/svelte";
import { createTestBrowserBundle } from "./_internal/test_fixtures.ts";

function createStubView<Props extends object = Record<string, unknown>>(
  render: (...argumentsList: readonly never[]) => void,
): ViewComponent<Props> {
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- intentional SSR stub matching Svelte runtime signature
  return render as unknown as ViewComponent<Props>;
}

const createSampleBundle = () =>
  createTestBrowserBundle({ bodyText: "hydrate", cssBody: "h1 { color: rebeccapurple; }" });

describe("ttunlov:webapp/mpa", () => {
  test("injectHydrationIntoHTML wraps body, injects links, escapes hydration JSON, and stamps nonce", () => {
    const bundle = createSampleBundle();
    const entry = bundle.entries["app"];
    expect(entry).toBeDefined();
    if (entry === undefined) {
      return;
    }

    const html = injectHydrationIntoHTML(
      "<!DOCTYPE html><html><head><title>Hi</title></head><body><h1>SSR</h1></body></html>",
      entry,
      {
        hydrationData: { note: "</script><script>alert(1)</script>" },
        mountID: "root",
        nonce: "nonce-123",
      },
    );

    expect(html).toContain('<link rel="stylesheet" href="/assets/app-87654321.css">');
    expect(html).toContain('<link rel="modulepreload" href="/chunks/shared-abcdef01.js">');
    expect(html).toContain('<body><div id="root"><h1>SSR</h1></div>');
    expect(html).toContain(
      '<script id="__ttunlov_hydration__" type="application/json" nonce="nonce-123">{"note":"\\u003c/script\\u003e\\u003cscript\\u003ealert(1)\\u003c/script\\u003e"}</script>',
    );
    expect(html).toContain(
      '<script type="module" nonce="nonce-123" src="/chunks/app-12345678.js"></script></body>',
    );
  });

  test("withMPA serves immutable assets and hydrates live SSR responses with CSP nonce", async () => {
    const bundle = createSampleBundle();
    const HomeView = createStubView(
      (renderer: { readonly push: (chunk: string) => void }): void => {
        renderer.push("<main>Server HTML</main>");
      },
    );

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
          ...withMPA(
            bundle,
            {
              hydrationData: (context) => ({ path: context.url.pathname }),
            },
            withSSR(defineView("/", HomeView)),
            defineEndpoint("/api/status", () => Response.json({ ok: true })),
          ),
        ),
      ),
    });

    const jsResponse = await app.fetch(new Request("http://localhost/chunks/app-12345678.js"));
    expect(jsResponse.status).toBe(200);
    expect(jsResponse.headers.get("Cache-Control")).toBe("public, max-age=31536000, immutable");
    expect(await jsResponse.text()).toBe('console.log("hydrate");');

    const pageResponse = await app.fetch(new Request("http://localhost/"));
    expect(pageResponse.status).toBe(200);
    const pageHTML = await pageResponse.text();
    expect(pageHTML).toContain('<div id="app"><!--[--><main>Server HTML</main><!--]--></div>');
    expect(pageHTML).toContain('{"path":"/"}');
    expect(pageHTML).toMatch(
      /<script type="module" nonce="[^"]+" src="\/chunks\/app-12345678\.js">/u,
    );

    const apiResponse = await app.fetch(new Request("http://localhost/api/status"));
    expect(await apiResponse.json()).toEqual({ ok: true });
  });

  test("withMPA ejects prerendered hydrated HTML and hashed assets via prerenderRoutesToFileSystem", async () => {
    const bundle = createSampleBundle();
    const AboutView = createStubView(
      (renderer: { readonly push: (chunk: string) => void }): void => {
        renderer.push("<article>About</article>");
      },
    );

    const memoryFS = createWritableMemoryFileSystem();
    const routes = withMPA(bundle, withSSG(true, withSSR(defineView("/about", AboutView))));

    const report = await prerenderRoutesToFileSystem(routes, {
      fileSystem: memoryFS,
      outputDirectory: "dist",
    });

    const emittedPaths = report.files.map((file) => file.filePath).toSorted();
    expect(emittedPaths).toEqual([
      "about/index.html",
      "assets/app-87654321.css",
      "chunks/app-12345678.js",
      "chunks/shared-abcdef01.js",
    ]);

    const aboutHTML = await memoryFS.readText("dist/about/index.html");
    expect(aboutHTML).toContain('<div id="app"><!--[--><article>About</article><!--]--></div>');
    expect(aboutHTML).toContain('<script type="module" src="/chunks/app-12345678.js"></script>');
  });

  test("bundles a hydrateApp browser entry and pairs it with SSR + SSG end to end", async () => {
    await using tempDir = await createTemporaryDirectory({ prefix: "ttunlov-mpa-e2e-" });
    await writeText(
      join(tempDir.path, "HomeView.svelte"),
      `<script lang="ts">
  let count = $state(0);
</script>
<button onclick={() => (count += 1)}>{count}</button>
<style>
  button { color: indigo; }
</style>
`,
    );
    await writeText(
      join(tempDir.path, "client.ts"),
      `import { hydrateApp, readHydrationData } from "ttunlov:webapp/client";
import { defineView } from "ttunlov:webapp/svelte";
import HomeView from "./HomeView.svelte";

const initial = readHydrationData<{ readonly greeting: string }>();
const root = (globalThis as { readonly document?: Document }).document?.getElementById("app");
if (root !== null && root !== undefined) {
  void hydrateApp({
    routes: [defineView("/", HomeView)],
    target: root,
  });
  void initial;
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

    const ServerHomeView = createStubView(
      (renderer: { readonly push: (chunk: string) => void }): void => {
        renderer.push("<button>0</button>");
      },
    );

    const memoryFS = createWritableMemoryFileSystem();
    const report = await prerenderRoutesToFileSystem(
      withMPA(
        bundle,
        { hydrationData: { greeting: "hello" } },
        withSSG(true, withSSR(defineView("/", ServerHomeView))),
      ),
      {
        fileSystem: memoryFS,
        outputDirectory: "dist",
      },
    );

    const paths = report.files.map((file) => file.filePath);
    expect(paths).toContain("index.html");
    expect(paths.some((path) => path.endsWith(".js"))).toBe(true);
    expect(paths.some((path) => path.startsWith("assets/") && path.endsWith(".css"))).toBe(true);

    const indexHTML = await memoryFS.readText("dist/index.html");
    expect(indexHTML).toContain('<div id="app"><!--[--><button>0</button><!--]--></div>');
    expect(indexHTML).toContain('{"greeting":"hello"}');
  });

  test("createMPAWebApp and exportMPAWebApp auto-wrap ViewRoutes", async () => {
    const bundle = createSampleBundle();
    const HomeView = createStubView(
      (renderer: { readonly push: (chunk: string) => void }): void => {
        renderer.push("<h1>Factory MPA</h1>");
      },
    );

    using app = await createMPAWebApp({
      bundle,
      hydrationData: { mode: "factory" },
      routes: [defineView("/", HomeView)],
    });

    const pageHTML = await (await app.fetch("http://localhost/")).text();
    expect(pageHTML).toContain('<div id="app"><!--[--><h1>Factory MPA</h1><!--]--></div>');
    expect(pageHTML).toContain('{"mode":"factory"}');
    expect(pageHTML).not.toContain('new EventSource("/__ttunlov_reload")');

    const memoryFS = createWritableMemoryFileSystem();
    const report = await exportMPAWebApp({
      bundle,
      fileSystem: memoryFS,
      hydrationData: { mode: "static" },
      outputDirectory: "out",
      prerenderAll: true,
      routes: [defineView("/", HomeView)],
    });
    expect(report.files.map((file) => file.filePath)).toContain("index.html");
    expect(await memoryFS.readText("out/index.html")).toContain('{"mode":"static"}');
  });

  test("serveMPAWebApp serves hydrated SSR HTML and disposes the underlying DisposableWebApp", async () => {
    const HomeView = createStubView(
      (renderer: { readonly push: (chunk: string) => void }): void => {
        renderer.push("<h1>Served MPA</h1>");
      },
    );

    const bundle = createSampleBundle();
    const server = await serveMPAWebApp({
      bundle,
      hostname: "127.0.0.1",
      port: 0,
      routes: [defineView("/", HomeView)],
    });

    try {
      expect(server.app.disposed).toBe(false);
      const response = await fetch(`http://${server.hostname}:${server.port}/`);
      expect(response.status).toBe(200);
      const html = await response.text();
      expect(html).toContain("<h1>Served MPA</h1>");
      expect(html).toContain('<script type="module" src="/chunks/app-12345678.js"></script>');
    } finally {
      await server[Symbol.asyncDispose]();
    }

    expect(server.disposed).toBe(true);
    expect(server.app.disposed).toBe(true);
  });

  test("withMPA captures SSR RPC calls into __ttunlov_rpc__ and exportMPAWebApp emits static JSON files", async () => {
    const rpcRoute = defineRPCEndpoint("/rpc", {
      getGreeting(name: string): string {
        return `Hello, ${name}!`;
      },
    });
    const rpcClient = createRPCClient<readonly [typeof rpcRoute]>("/rpc");
    const GreetingView = createStubView(
      (renderer: { readonly push: (chunk: (() => Promise<string>) | string) => void }): void => {
        renderer.push(async () => {
          const message = await rpcClient.getGreeting("MPA");
          return `<h1>${message}</h1>`;
        });
      },
    );

    const bundle = createSampleBundle();
    const routes = defineRouter(rpcRoute, defineView("/", GreetingView));

    // Live createMPAWebApp embeds captured RPC entries without staticBasePath
    using liveApp = await createMPAWebApp({ bundle, routes });
    const liveResponse = await liveApp.fetch("http://localhost/");
    expect(liveResponse.status).toBe(200);
    const liveHTML = await liveResponse.text();
    expect(liveHTML).toContain("<h1>Hello, MPA!</h1>");
    expect(liveHTML).toContain('<script id="__ttunlov_rpc__" type="application/json">');
    expect(liveHTML).toContain("Hello, MPA!");
    expect(liveHTML).not.toContain('"staticBasePath"');

    // Static exportMPAWebApp embeds staticBasePath and emits __ttunlov_rpc/<hash>.json
    const memoryFS = createWritableMemoryFileSystem();
    const report = await exportMPAWebApp({
      bundle,
      fileSystem: memoryFS,
      outputDirectory: "dist",
      routes,
    });
    const rpcFiles = report.files.filter((file) => file.filePath.startsWith("__ttunlov_rpc/"));
    expect(rpcFiles.length).toBe(1);
    const firstRPCFile = rpcFiles[0];
    expect(firstRPCFile).toBeDefined();
    if (firstRPCFile !== undefined) {
      expect(await memoryFS.readText(`dist/${firstRPCFile.filePath}`)).toContain("Hello, MPA!");
    }
    const exportedHTML = await memoryFS.readText("dist/index.html");
    expect(exportedHTML).toContain('"staticBasePath":"/__ttunlov_rpc"');
  });
});
