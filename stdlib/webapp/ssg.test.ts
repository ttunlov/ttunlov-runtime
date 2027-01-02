import type { ViewComponent } from "ttunlov:webapp/svelte";
import { createWritableMemoryFileSystem } from "ttunlov:io/memory";
import { expect } from "ttunlov:test/expect";
import { describe, test } from "ttunlov:test/runner";
import { useMiddleware } from "ttunlov:webapp/middleware";
import {
  createSSGWebApp,
  exportSSGWebApp,
  PRERENDER_FILE_FORMAT,
  prerenderRoutes,
  prerenderRoutesToFileSystem,
  serveSSGWebApp,
  withSSG,
} from "ttunlov:webapp/ssg";
import { getRequestContext } from "ttunlov:webapp/request";
import { defineEndpoint, defineRouter } from "ttunlov:webapp/router";
import { createWebApp } from "ttunlov:webapp/server";
import { withSSR } from "ttunlov:webapp/ssr";
import { defineLayout, defineView } from "ttunlov:webapp/svelte";
import { defineConstantFile, defineStaticDirectory } from "ttunlov:webapp/vfs";

function createStubView<Props extends object = Record<string, unknown>>(
  render: (...argumentsList: readonly never[]) => void,
): ViewComponent<Props> {
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- intentional SSR stub matching Svelte runtime signature
  return render as unknown as ViewComponent<Props>;
}

describe("ttunlov:webapp/ssg", () => {
  test("prerenders static views, layouts, and endpoints once with ETag, 304, HEAD, and opt-out", async () => {
    let aboutRenderCount = 0;
    let dynamicRenderCount = 0;
    let sitemapRenderCount = 0;

    const ShellLayout = createStubView(
      (
        renderer: { readonly push: (chunk: string) => void },
        props: { readonly children?: (r: unknown) => void },
      ): void => {
        renderer.push("<main>");
        props.children?.(renderer);
        renderer.push("</main>");
      },
    );

    const AboutView = createStubView(
      (renderer: { readonly push: (chunk: string) => void }): void => {
        aboutRenderCount += 1;
        renderer.push(`<h1>About v${aboutRenderCount}</h1>`);
      },
    );

    const AccountView = createStubView(
      (
        renderer: { readonly push: (chunk: string) => void },
        _props: Readonly<Record<string, unknown>>,
      ): void => {
        dynamicRenderCount += 1;
        renderer.push(`<p>Account #${dynamicRenderCount}</p>`);
      },
    );

    const rawRoutes = defineRouter(
      withSSG(
        true,
        withSSR(
          defineLayout(
            ShellLayout,
            defineView("/about", AboutView),
            withSSG(false, defineView("/account", AccountView)),
          ),
        ),
        defineEndpoint("/sitemap.xml", (context) => {
          sitemapRenderCount += 1;
          return new Response(
            `<urlset origin="${context.url.origin}" n="${sitemapRenderCount}"/>`,
            {
              headers: { "Content-Type": "application/xml; charset=utf-8" },
            },
          );
        }),
      ),
    );

    const router = await prerenderRoutes(rawRoutes, { origin: "https://site.test" });
    expect(aboutRenderCount).toBe(1);
    expect(sitemapRenderCount).toBe(1);
    expect(dynamicRenderCount).toBe(0);

    const app = createWebApp({ router });

    const firstAbout = await app.fetch("https://site.test/about");
    expect(firstAbout.status).toBe(200);
    const aboutETag = firstAbout.headers.get("ETag");
    expect(aboutETag).not.toBeNull();
    expect(await firstAbout.text()).toContain("<main><!--[--><h1>About v1</h1><!--]--></main>");

    const secondAbout = await app.fetch("https://site.test/about");
    expect(await secondAbout.text()).toContain("<main><!--[--><h1>About v1</h1><!--]--></main>");
    expect(aboutRenderCount).toBe(1);

    const notModified = await app.fetch("https://site.test/about", {
      headers: { "If-None-Match": aboutETag ?? "" },
    });
    expect(notModified.status).toBe(304);
    expect(await notModified.text()).toBe("");

    const headSitemap = await app.fetch("https://site.test/sitemap.xml", { method: "HEAD" });
    expect(headSitemap.status).toBe(200);
    expect(headSitemap.headers.get("Content-Type")).toBe("application/xml; charset=utf-8");
    expect(await headSitemap.text()).toBe("");

    const getSitemap = await app.fetch("https://site.test/sitemap.xml");
    expect(await getSitemap.text()).toBe('<urlset origin="https://site.test" n="1"/>');
    expect(sitemapRenderCount).toBe(1);

    // Opted-out route renders fresh on every request:
    expect(await (await app.fetch("https://site.test/account")).text()).toContain("Account #1");
    expect(await (await app.fetch("https://site.test/account")).text()).toContain("Account #2");
    expect(dynamicRenderCount).toBe(2);
  });

  test("prerenders parameterized endpoints and views via function rule and falls back live on cache miss or POST", async () => {
    const renderedSlugs: string[] = [];

    const rawRoutes = defineRouter(
      useMiddleware(
        [
          (next) => async (context) => {
            const response = await next(context);
            if (response instanceof Response) {
              response.headers.set("X-Middleware", "ran");
            }
            return response;
          },
        ],
        withSSG(
          () => Promise.resolve([{ slug: "hello" }, { slug: "world" }]),
          defineEndpoint("/api/posts/:slug.json", (context) => {
            if (context.request.method === "POST") {
              return Response.json({ updated: context.parameters.slug }, { status: 201 });
            }
            renderedSlugs.push(context.parameters.slug);
            return Response.json({ slug: context.parameters.slug });
          }),
        ),
      ),
    );

    const router = await prerenderRoutes(rawRoutes);
    expect(renderedSlugs.toSorted()).toEqual(["hello", "world"]);

    const app = createWebApp({ router });

    const cachedHello = await app.fetch("https://site.test/api/posts/hello.json");
    expect(cachedHello.status).toBe(200);
    expect(cachedHello.headers.get("X-Middleware")).toBe("ran");
    expect(await cachedHello.json()).toEqual({ slug: "hello" });
    expect(renderedSlugs.length).toBe(2);

    // Un-prerendered slug falls back to live execution:
    const liveNew = await app.fetch("https://site.test/api/posts/fresh.json");
    expect(liveNew.status).toBe(200);
    expect(await liveNew.json()).toEqual({ slug: "fresh" });
    expect(renderedSlugs.length).toBe(3);

    // POST delegates to live handler even for a prerendered slug:
    const postHello = await app.fetch("https://site.test/api/posts/hello.json", { method: "POST" });
    expect(postHello.status).toBe(201);
    expect(await postHello.json()).toEqual({ updated: "hello" });
  });

  test("throws at startup when a parameterized route uses prerender: true without an entries function", async () => {
    const routes = defineRouter(
      withSSG(
        true,
        defineEndpoint("/posts/:slug", (context) => new Response(context.parameters.slug)),
      ),
    );

    let thrownMessage = "";
    try {
      await prerenderRoutes(routes);
    } catch (error) {
      thrownMessage = error instanceof Error ? error.message : String(error);
    }
    expect(thrownMessage).toContain('Parameterized route "/posts/:slug"');
  });

  test("prerenderRoutes supports prerenderAll while honoring withSSG(false) opt-out", async () => {
    let staticHits = 0;
    let dynamicHits = 0;

    const rawRoutes = defineRouter(
      defineEndpoint("/static", () => {
        staticHits += 1;
        return new Response(`static:${staticHits}`);
      }),
      withSSG(
        false,
        defineEndpoint("/dynamic", () => {
          dynamicHits += 1;
          return new Response(`dynamic:${dynamicHits}`);
        }),
      ),
    );

    const router = await prerenderRoutes(rawRoutes, { prerenderAll: true });
    expect(staticHits).toBe(1);
    expect(dynamicHits).toBe(0);

    const app = createWebApp({ router });
    expect(await (await app.fetch("https://site.test/static")).text()).toBe("static:1");
    expect(await (await app.fetch("https://site.test/static")).text()).toBe("static:1");
    expect(await (await app.fetch("https://site.test/dynamic")).text()).toBe("dynamic:1");
    expect(await (await app.fetch("https://site.test/dynamic")).text()).toBe("dynamic:2");
  });

  test("prerenderRoutesToFileSystem writes views, endpoints, and static directories in directory and file formats", async () => {
    const sourceVFS = createWritableMemoryFileSystem();
    await sourceVFS.createDirectory("public/css", { recursive: true });
    await sourceVFS.writeText("public/css/app.css", "body { color: black; }");
    await sourceVFS.writeText("public/secret.txt", "ignored by glob");

    const HomeView = createStubView(
      (
        renderer: { readonly push: (chunk: string) => void },
        _props: Readonly<Record<string, unknown>>,
      ): void => {
        renderer.push("<h1>Home</h1>");
      },
    );

    const PostView = createStubView(
      (renderer: { readonly push: (chunk: string) => void }): void => {
        const { parameters } = getRequestContext<"/posts/:slug">();
        renderer.push(`<article>${parameters.slug}</article>`);
      },
    );

    const routes = defineRouter(
      withSSR(defineView("/", HomeView), defineView("/about", HomeView)),
      withSSG(() => [{ slug: "first" }], withSSR(defineView("/posts/:slug", PostView))),
      defineEndpoint("/sitemap.xml", () => new Response("<urlset/>")),
      defineConstantFile("/robots.txt", { content: "User-agent: *\nAllow: /\n" }),
      defineStaticDirectory("/assets", {
        directoryPath: "public",
        fileSystem: sourceVFS,
        glob: "**/*.css",
      }),
      withSSG(
        false,
        defineEndpoint("/api/live", () => new Response("live")),
      ),
    );

    // 1. Default (prerenderAll: false) emits only explicitly tagged routes:
    const selectiveOutput = createWritableMemoryFileSystem();
    const selectiveReport = await prerenderRoutesToFileSystem(routes, {
      fileSystem: selectiveOutput,
      outputDirectory: "dist",
    });
    expect(selectiveReport.files.map((entry) => entry.filePath)).toEqual([
      "posts/first/index.html",
    ]);
    expect(selectiveReport.skipped).toContain("/");
    expect(selectiveReport.skipped).toContain("/api/live");

    // 2. prerenderAll: true (directory format) emits everything except withSSG(false):
    const dirOutput = createWritableMemoryFileSystem();
    const dirReport = await prerenderRoutesToFileSystem(routes, {
      fileSystem: dirOutput,
      outputDirectory: "dist",
      prerenderAll: true,
    });
    expect(dirReport.skipped).toEqual(["/api/live"]);
    expect(dirReport.files.map((entry) => entry.filePath)).toEqual([
      "index.html",
      "about/index.html",
      "posts/first/index.html",
      "sitemap.xml",
      "robots.txt",
      "assets/css/app.css",
    ]);
    expect(await dirOutput.readText("dist/index.html")).toContain("<h1>Home</h1>");
    expect(await dirOutput.readText("dist/about/index.html")).toContain("<h1>Home</h1>");
    expect(await dirOutput.readText("dist/posts/first/index.html")).toContain(
      "<article>first</article>",
    );
    expect(await dirOutput.readText("dist/sitemap.xml")).toBe("<urlset/>");
    expect(await dirOutput.readText("dist/robots.txt")).toBe("User-agent: *\nAllow: /\n");
    expect(await dirOutput.readText("dist/assets/css/app.css")).toBe("body { color: black; }");

    // 3. file format emits /about -> about.html and /posts/first -> posts/first.html:
    const fileOutput = createWritableMemoryFileSystem();
    const fileReport = await prerenderRoutesToFileSystem(routes, {
      fileSystem: fileOutput,
      format: PRERENDER_FILE_FORMAT.file,
      prerenderAll: true,
    });
    expect(fileReport.files.map((entry) => entry.filePath)).toEqual([
      "index.html",
      "about.html",
      "posts/first.html",
      "sitemap.xml",
      "robots.txt",
      "assets/css/app.css",
    ]);
    expect(await fileOutput.readText("about.html")).toContain("<h1>Home</h1>");
    expect(await fileOutput.readText("posts/first.html")).toContain("<article>first</article>");
  });

  test("createSSGWebApp and exportSSGWebApp auto-wrap ViewRoutes with SSR", async () => {
    const HomeView = createStubView(
      (renderer: { readonly push: (chunk: string) => void }): void => {
        renderer.push("<h1>Static Home</h1>");
      },
    );

    const app = await createSSGWebApp({
      prerenderAll: true,
      routes: [defineView("/", HomeView)],
    });
    const response = await app.fetch("https://example.test/");
    expect(response.status).toBe(200);
    expect(response.headers.get("ETag")).toBeDefined();
    expect(await response.text()).toContain("<h1>Static Home</h1>");

    const memoryFS = createWritableMemoryFileSystem();
    const report = await exportSSGWebApp({
      fileSystem: memoryFS,
      outputDirectory: "dist",
      prerenderAll: true,
      routes: [defineView("/", HomeView)],
    });
    expect(report.files.map((entry) => entry.filePath)).toEqual(["index.html"]);
    expect(await memoryFS.readText("dist/index.html")).toContain("<h1>Static Home</h1>");
  });

  test("exportSSGWebApp defaults prerenderAll to true and resolves parameterized routes via entries", async () => {
    const memoryFS = createWritableMemoryFileSystem();
    const report = await exportSSGWebApp({
      entries: {
        "/posts/:slug": () => [{ slug: "alpha" }, { slug: "beta" }],
      },
      fileSystem: memoryFS,
      outputDirectory: "dist",
      routes: [
        defineEndpoint("/", () => new Response("<h1>Feed</h1>")),
        defineEndpoint(
          "/posts/:slug",
          (context) => new Response(`<article>${context.parameters.slug}</article>`),
        ),
      ],
    });
    expect(report.files.map((entry) => entry.filePath)).toEqual([
      "index.html",
      "posts/alpha/index.html",
      "posts/beta/index.html",
    ]);
    expect(await memoryFS.readText("dist/posts/alpha/index.html")).toBe("<article>alpha</article>");
    expect(await memoryFS.readText("dist/posts/beta/index.html")).toBe("<article>beta</article>");
  });

  test("exportSSGWebApp expands multi-segment regex-qualified parameterized routes", async () => {
    const memoryFS = createWritableMemoryFileSystem();
    const report = await exportSSGWebApp({
      entries: {
        "/:modulePath(.+).html": () => [
          { modulePath: "math" },
          { modulePath: "ttunlov/webapp/client" },
        ],
      },
      fileSystem: memoryFS,
      outputDirectory: "dist",
      routes: [
        defineEndpoint(
          "/:modulePath(.+).html",
          (context) => new Response(`<h1>${context.parameters.modulePath}</h1>`),
        ),
      ],
    });
    expect(report.files.map((entry) => entry.filePath)).toEqual([
      "math.html",
      "ttunlov/webapp/client.html",
    ]);
    expect(await memoryFS.readText("dist/math.html")).toBe("<h1>math</h1>");
    expect(await memoryFS.readText("dist/ttunlov/webapp/client.html")).toBe(
      "<h1>ttunlov/webapp/client</h1>",
    );
  });

  test("serveSSGWebApp serves prerendered routes over HTTP with ETag", async () => {
    const HomeView = createStubView(
      (renderer: { readonly push: (chunk: string) => void }): void => {
        renderer.push("<h1>Served SSG</h1>");
      },
    );

    await using server = await serveSSGWebApp({
      hostname: "127.0.0.1",
      port: 0,
      prerenderAll: true,
      routes: [defineView("/", HomeView)],
    });

    const response = await fetch(`http://${server.hostname}:${server.port}/`);
    expect(response.status).toBe(200);
    expect(response.headers.get("ETag")).toBeDefined();
    expect(await response.text()).toContain("<h1>Served SSG</h1>");
  });
});
