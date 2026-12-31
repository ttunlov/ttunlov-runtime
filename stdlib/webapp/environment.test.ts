import { createTemporaryDirectory, writeText } from "ttunlov:io/filesystem";
import { join } from "ttunlov:platform/path";
import { expect } from "ttunlov:test/expect";
import { describe, test } from "ttunlov:test/runner";
import { createBundler } from "ttunlov:toolchain/bundling";
import { createProjectDirectories } from "ttunlov:toolchain/pathing";
import { IS_BROWSER, IS_SERVER, isHotReloadEnabled } from "ttunlov:webapp/environment";
import { withLiveReload } from "ttunlov:webapp/hot-reload";
import { useMiddleware } from "ttunlov:webapp/middleware";
import { defineEndpoint, defineRouter } from "ttunlov:webapp/router";
import { createWebApp } from "ttunlov:webapp/server";

describe("ttunlov:webapp/environment", () => {
  test("IS_SERVER is true and IS_BROWSER is false in native server binaries", () => {
    expect(IS_SERVER).toBe(true);
    expect(IS_BROWSER).toBe(false);
    expect(isHotReloadEnabled()).toBe(false);
  });

  test("isHotReloadEnabled returns true inside withLiveReload middleware scope", async () => {
    let insideHotReload = false;
    let outsideHotReload = true;

    const app = createWebApp({
      router: defineRouter(
        useMiddleware(
          [withLiveReload],
          defineEndpoint("/dev", () => {
            insideHotReload = isHotReloadEnabled();
            return new Response("<!DOCTYPE html><html><body>ok</body></html>", {
              headers: { "Content-Type": "text/html; charset=utf-8" },
            });
          }),
        ),
        defineEndpoint("/prod", () => {
          outsideHotReload = isHotReloadEnabled();
          return new Response("ok");
        }),
      ),
    });

    await app.fetch("http://localhost/dev");
    await app.fetch("http://localhost/prod");

    expect(insideHotReload).toBe(true);
    expect(outsideHotReload).toBe(false);
  });

  test("Bundler.bundleBrowser sets IS_BROWSER to true and dead-code-eliminates server branch", async () => {
    await using tempDir = await createTemporaryDirectory({ prefix: "ttunlov-webapp-env-" });
    await writeText(
      join(tempDir.path, "client.ts"),
      `import { IS_BROWSER, IS_SERVER } from "ttunlov:webapp/environment";
if (IS_SERVER) {
  console.log("SERVER_ONLY_SENTINEL");
}
if (IS_BROWSER) {
  console.log("BROWSER_ONLY_SENTINEL");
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

    const entryAsset = bundle.assets.find((asset) => asset.isEntry);
    expect(entryAsset).toBeDefined();
    if (entryAsset !== undefined) {
      const code = new TextDecoder().decode(entryAsset.bytes);
      expect(code).toContain("BROWSER_ONLY_SENTINEL");
      expect(code).not.toContain("SERVER_ONLY_SENTINEL");
    }
  });
});
