/**
 * In-process tests for `ttunlov:toolchain/bundling`.
 */
import { decodeBytes as decodeUTF8 } from "ttunlov:encoding/utf8";
import { createTemporaryDirectory, writeText } from "ttunlov:io/filesystem";
import { join } from "ttunlov:platform/path";
import { assertArray, assertExists, assertIsError, assertRejects } from "ttunlov:test/asserts";
import { expect } from "ttunlov:test/expect";
import { describe, test } from "ttunlov:test/runner";
import { BundleError, createBundler } from "ttunlov:toolchain/bundling";
import { createProjectDirectories } from "ttunlov:toolchain/pathing";

describe("BundleError", () => {
  test("preserves Error inheritance, name, message, code, and cause", () => {
    const cause = new Error("missing entry");
    const error = new BundleError("bundle failed", { code: "ResolutionError", cause });

    assertIsError(error, Error);
    assertIsError(error, BundleError);
    expect(error.name).toBe("BundleError");
    expect(error.message).toBe("bundle failed");
    expect(error.code).toBe("ResolutionError");
    expect(error.cause).toBe(cause);
  });
});

describe("createBundler validation", () => {
  test("exposes bound project and shouldUseCache toggle", () => {
    const project = createProjectDirectories(".");
    const bundlerWithCache = createBundler({ project });
    expect(bundlerWithCache.project).toBe(project);
    expect(bundlerWithCache.shouldUseCache).toBe(true);

    const bundlerWithoutCache = createBundler({
      project,
      shouldUseCache: false,
    });
    expect(bundlerWithoutCache.shouldUseCache).toBe(false);
  });

  test("rejects with TypeError on invalid entryPath arguments", async () => {
    const bundler = createBundler({ project: createProjectDirectories(".") });
    await assertRejects(() => bundler.bundleLibrary({ entryPath: "" }), TypeError);
    await assertRejects(() => bundler.bundleLibrary({ entryPath: "   " }), TypeError);
    await assertRejects(() => bundler.bundleApplication({ entryPath: "" }), TypeError);
    await assertRejects(() => bundler.bundleApplication({ entryPath: "   " }), TypeError);
    await assertRejects(() => bundler.bundleBrowser({ entries: {} }), TypeError);
    await assertRejects(() => bundler.bundleBrowser({ entries: { main: "  " } }), TypeError);
  });
});

describe("Bundler", () => {
  test("bundles a minimal library module with optional declarations and sourceMap", async () => {
    await using temporaryDirectory = await createTemporaryDirectory({
      prefix: "ttunlov-bundle-lib-",
    });
    const entryPath = join(temporaryDirectory.path, "mod.ts");
    await writeText(
      entryPath,
      "export function doubleValue(number: number): number {\n  return number * 2;\n}\n",
    );

    const bundler = createBundler({
      project: createProjectDirectories(temporaryDirectory.path),
      shouldUseCache: false,
    });
    const libraryResult = await bundler.bundleLibrary({
      entryPath: "mod.ts",
      declarations: true,
      sourceMap: true,
    });

    expect(libraryResult.code).toContain("doubleValue");
    expect(typeof libraryResult.sourceMap).toBe("string");
    expect(typeof libraryResult.declarations).toBe("string");
    expect(libraryResult.declarations).toContain("doubleValue");

    const minimalResult = await bundler.bundleLibrary({
      entryPath: "mod.ts",
      declarations: false,
      sourceMap: false,
    });
    expect(minimalResult.code).toContain("doubleValue");
    expect(minimalResult.sourceMap).toBeUndefined();
    expect(minimalResult.declarations).toBeUndefined();
  });

  test("bundles a minimal application module and reports usedModules", async () => {
    await using temporaryDirectory = await createTemporaryDirectory({
      prefix: "ttunlov-bundle-app-",
    });
    const entryPath = join(temporaryDirectory.path, "mod.ts");
    await writeText(entryPath, 'console.log("bundled");\n');

    const bundler = createBundler({
      project: createProjectDirectories(temporaryDirectory.path),
      shouldUseCache: false,
    });
    const applicationResult = await bundler.bundleApplication({
      entryPath: "mod.ts",
      sourceMap: true,
    });

    expect(applicationResult.code).toContain("bundled");
    assertArray(applicationResult.workers);
    assertArray(applicationResult.usedModules);
    expect(typeof applicationResult.sourceMap).toBe("string");
  });

  test("rejects with BundleError when entry file does not exist", async () => {
    await using temporaryDirectory = await createTemporaryDirectory({
      prefix: "ttunlov-bundle-missing-",
    });
    const bundler = createBundler({
      project: createProjectDirectories(temporaryDirectory.path),
      shouldUseCache: false,
    });

    await assertRejects(
      () => bundler.bundleLibrary({ entryPath: "does-not-exist.ts" }),
      BundleError,
    );
    await assertRejects(
      () => bundler.bundleApplication({ entryPath: "does-not-exist.ts" }),
      BundleError,
    );
  });

  test("bundles multi-entry browser ESM with Svelte CSS extraction, pure-TS RPC inlining, and native rejection", async () => {
    await using temporaryDirectory = await createTemporaryDirectory({
      prefix: "ttunlov-bundle-browser-",
    });
    await writeText(
      join(temporaryDirectory.path, "shared.ts"),
      'export const BANNER = "shared-browser-banner";\nexport function greet(name: string): string { return `${BANNER}:${name}`; }\n',
    );
    await writeText(
      join(temporaryDirectory.path, "App.svelte"),
      [
        '<script lang="ts">',
        '  import { createHTTPClient } from "ttunlov:rpc/http";',
        '  import { greet } from "./shared.ts";',
        '  const client = createHTTPClient<{ ping(): string }>(new URL("https://api.example.test/rpc"));',
        '  let text = $state(greet("home"));',
        "</script>",
        "<main>{text} {typeof client}</main>",
        "<style>",
        "  main { color: seagreen; }",
        "</style>",
      ].join("\n"),
    );
    await writeText(
      join(temporaryDirectory.path, "home.ts"),
      'import { mount } from "svelte";\nimport App from "./App.svelte";\nexport function start(target: HTMLElement) { return mount(App, { target }); }\n',
    );
    await writeText(
      join(temporaryDirectory.path, "about.ts"),
      'import { greet } from "./shared.ts";\nconsole.log(greet("about"));\n',
    );
    await writeText(
      join(temporaryDirectory.path, "native-bad.ts"),
      'import { readText } from "ttunlov:io/filesystem";\nconsole.log(readText);\n',
    );

    const bundler = createBundler({
      project: createProjectDirectories(temporaryDirectory.path),
      shouldUseCache: false,
    });

    const result = await bundler.bundleBrowser({
      entries: {
        about: "about.ts",
        home: "home.ts",
      },
      publicPath: "/assets/",
      sourceMap: true,
    });

    const homeEntry = result.entries["home"];
    const aboutEntry = result.entries["about"];
    assertExists(homeEntry);
    expect(homeEntry.scriptPath).toStartWith("/assets/home-");
    expect(homeEntry.scriptPath).toEndWith(".js");
    expect(homeEntry.stylePaths.length).toBeGreaterThan(0);
    expect(homeEntry.preloadPaths.length).toBeGreaterThan(0);
    expect(aboutEntry?.preloadPaths).toEqual(homeEntry.preloadPaths);

    const cssAsset = result.assets.find((asset) => asset.filePath.endsWith(".css"));
    expect(cssAsset?.contentType).toBe("text/css; charset=utf-8");
    expect(cssAsset === undefined ? "" : decodeUTF8(cssAsset.bytes)).toContain("seagreen");

    const homeAsset = result.assets.find(
      (asset) => asset.isEntry && asset.filePath.startsWith("home-"),
    );
    const homeCode = homeAsset === undefined ? "" : decodeUTF8(homeAsset.bytes);
    expect(homeCode).not.toContain("__ttunlov_register_component_css");
    expect(homeCode).not.toContain("__boot(");

    await assertRejects(
      () => bundler.bundleBrowser({ entries: { bad: "native-bad.ts" } }),
      BundleError,
    );
  });
});
