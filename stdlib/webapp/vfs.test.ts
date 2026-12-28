import { createReadableMemoryFileSystem } from "ttunlov:io/memory";
import { createReadableVirtualFileSystem } from "ttunlov:io/vfs";
import { expect } from "ttunlov:test/expect";
import { describe, test } from "ttunlov:test/runner";
import { defineEndpoint, defineRouter } from "ttunlov:webapp/router";
import { createWebApp } from "ttunlov:webapp/server";
import { defineConstantFile, defineStaticDirectory, defineStaticFile } from "ttunlov:webapp/vfs";

describe("ttunlov:webapp/vfs", () => {
  test("defineConstantFile serves GET and HEAD with inferred Content-Type and Content-Length", async () => {
    const router = defineRouter(
      defineConstantFile("/robots.txt", {
        content: "User-agent: *\nAllow: /\n",
        headers: { "Cache-Control": "public, max-age=3600" },
      }),
      defineEndpoint("/robots.txt", () => new Response("fallback-post", { status: 405 })),
    );

    const app = createWebApp({ router });

    const getResponse = await app.fetch("https://example.test/robots.txt");
    expect(getResponse.status).toBe(200);
    expect(getResponse.headers.get("Content-Type")).toBe("text/plain; charset=utf-8");
    expect(getResponse.headers.get("Content-Length")).toBe("23");
    expect(getResponse.headers.get("Cache-Control")).toBe("public, max-age=3600");
    expect(await getResponse.text()).toBe("User-agent: *\nAllow: /\n");

    const headResponse = await app.fetch("https://example.test/robots.txt", { method: "HEAD" });
    expect(headResponse.status).toBe(200);
    expect(headResponse.headers.get("Content-Length")).toBe("23");
    expect(await headResponse.text()).toBe("");

    // Non-GET/HEAD falls through to the next route:
    const postResponse = await app.fetch("https://example.test/robots.txt", { method: "POST" });
    expect(postResponse.status).toBe(405);
  });

  test("defineStaticFile streams a single file and falls through on missing entries", async () => {
    const memoryFS = createReadableMemoryFileSystem({
      "public/app.js": "console.log('hi');",
      "public/icon.wasm": new Uint8Array([0, 97, 115, 109]),
    });

    const router = defineRouter(
      defineStaticFile("/app.js", {
        filePath: "public/app.js",
        fileSystem: memoryFS,
      }),
      defineStaticFile("/icon.wasm", {
        filePath: "public/icon.wasm",
        fileSystem: memoryFS,
      }),
      defineStaticFile("/missing.txt", {
        filePath: "public/missing.txt",
        fileSystem: memoryFS,
      }),
    );

    const app = createWebApp({ router });

    const jsResponse = await app.fetch("https://example.test/app.js");
    expect(jsResponse.status).toBe(200);
    expect(jsResponse.headers.get("Content-Type")).toBe("text/javascript; charset=utf-8");
    expect(await jsResponse.text()).toBe("console.log('hi');");

    const wasmResponse = await app.fetch("https://example.test/icon.wasm");
    expect(wasmResponse.status).toBe(200);
    expect(wasmResponse.headers.get("Content-Type")).toBe("application/wasm");
    expect(wasmResponse.headers.get("Content-Length")).toBe("4");
    expect(Array.from(new Uint8Array(await wasmResponse.arrayBuffer()))).toEqual([0, 97, 115, 109]);

    const missingResponse = await app.fetch("https://example.test/missing.txt");
    expect(missingResponse.status).toBe(404);
  });

  test("defineStaticDirectory supports directoryPath, glob filtering, indexFile, and traversal confinement", async () => {
    const memoryFS = createReadableMemoryFileSystem({
      "public/assets/app.js": "export const ok = true;",
      "public/assets/app.js.map": '{"version":3}',
      "public/docs/guide/index.html": "<h1>Guide</h1>",
      "public/docs/index.html": "<h1>Docs</h1>",
      "secret.txt": "do-not-leak",
    });

    const publicVFS = createReadableVirtualFileSystem({
      fileSystem: memoryFS,
      path: "public",
    });

    const router = defineRouter(
      defineStaticDirectory("/assets", {
        directoryPath: "assets",
        fileSystem: publicVFS,
        glob: "**/*.js",
      }),
      defineStaticDirectory("/docs", {
        directoryPath: "docs",
        fileSystem: publicVFS,
        indexFile: "index.html",
      }),
    );

    const app = createWebApp({ router });

    const jsResponse = await app.fetch("https://example.test/assets/app.js");
    expect(jsResponse.status).toBe(200);
    expect(jsResponse.headers.get("Content-Type")).toBe("text/javascript; charset=utf-8");
    expect(await jsResponse.text()).toBe("export const ok = true;");

    // Filtered out by glob:
    const mapResponse = await app.fetch("https://example.test/assets/app.js.map");
    expect(mapResponse.status).toBe(404);

    // Path traversal blocked cleanly (404, not 500):
    const escapeResponse = await app.fetch("https://example.test/assets/%2e%2e/%2e%2e/secret.txt");
    expect(escapeResponse.status).toBe(404);

    // indexFile resolution on root and nested directories:
    const docsRoot = await app.fetch("https://example.test/docs");
    expect(docsRoot.status).toBe(200);
    expect(docsRoot.headers.get("Content-Type")).toBe("text/html; charset=utf-8");
    expect(await docsRoot.text()).toBe("<h1>Docs</h1>");

    const docsTrailing = await app.fetch("https://example.test/docs/");
    expect(docsTrailing.status).toBe(200);
    expect(await docsTrailing.text()).toBe("<h1>Docs</h1>");

    const guideDir = await app.fetch("https://example.test/docs/guide");
    expect(guideDir.status).toBe(200);
    expect(await guideDir.text()).toBe("<h1>Guide</h1>");
  });
});
