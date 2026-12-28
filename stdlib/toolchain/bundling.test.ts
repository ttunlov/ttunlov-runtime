/**
 * In-process tests for `ttunlov:toolchain/bundling`.
 */
import { createTemporaryDirectory, writeText } from "ttunlov:io/filesystem";
import { join } from "ttunlov:platform/path";
import { assertRejects, assertThrows, expect } from "ttunlov:test/expect";
import { describe, test } from "ttunlov:test/runner";
import { BundleError, createBundler } from "ttunlov:toolchain/bundling";

describe("BundleError", () => {
  test("preserves Error inheritance, name, message, code, and cause", () => {
    const cause = new Error("missing entry");
    const error = new BundleError("bundle failed", { code: "ResolutionError", cause });

    expect(error instanceof Error).toBe(true);
    expect(error instanceof BundleError).toBe(true);
    expect(error.name).toBe("BundleError");
    expect(error.message).toBe("bundle failed");
    expect(error.code).toBe("ResolutionError");
    expect(error.cause).toBe(cause);
  });
});

describe("createBundler validation", () => {
  test("exposes bound projectRoot and optional cacheDirectory", () => {
    const bundlerWithoutCache = createBundler({ projectRoot: "." });
    expect(bundlerWithoutCache.projectRoot).toBe(".");
    expect(bundlerWithoutCache.cacheDirectory).toBeUndefined();

    const bundlerWithCache = createBundler({
      projectRoot: ".",
      cacheDirectory: ".ttunlov/cache/bundle",
    });
    expect(bundlerWithCache.cacheDirectory).toBe(".ttunlov/cache/bundle");
  });

  test("throws TypeError on invalid factory options", () => {
    assertThrows(() => createBundler({ projectRoot: "" }), TypeError);
    assertThrows(() => createBundler({ projectRoot: "   " }), TypeError);
    assertThrows(() => createBundler({ projectRoot: ".", cacheDirectory: "   " }), TypeError);
  });

  test("rejects with TypeError on invalid entryPath arguments", async () => {
    const bundler = createBundler({ projectRoot: "." });
    await assertRejects(() => bundler.bundleLibrary({ entryPath: "" }), TypeError);
    await assertRejects(() => bundler.bundleLibrary({ entryPath: "   " }), TypeError);
    await assertRejects(() => bundler.bundleApplication({ entryPath: "" }), TypeError);
    await assertRejects(() => bundler.bundleApplication({ entryPath: "   " }), TypeError);
  });
});

describe("Bundler", () => {
  test("bundles a minimal library module with optional declarations and sourceMap", async () => {
    await using temporaryDirectory = await createTemporaryDirectory({
      prefix: "ttunlov-bundle-lib-",
    });
    const entryPath = join(temporaryDirectory.path, "index.ts");
    await writeText(
      entryPath,
      "export function doubleValue(number: number): number {\n  return number * 2;\n}\n",
    );

    const bundler = createBundler({ projectRoot: temporaryDirectory.path });
    const libraryResult = await bundler.bundleLibrary({
      entryPath: "index.ts",
      declarations: true,
      sourceMap: true,
    });

    expect(libraryResult.code).toContain("doubleValue");
    expect(typeof libraryResult.sourceMap).toBe("string");
    expect(typeof libraryResult.declarations).toBe("string");
    expect(libraryResult.declarations).toContain("doubleValue");

    const minimalResult = await bundler.bundleLibrary({
      entryPath: "index.ts",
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
    const entryPath = join(temporaryDirectory.path, "main.ts");
    await writeText(entryPath, 'console.log("bundled");\n');

    const bundler = createBundler({ projectRoot: temporaryDirectory.path });
    const applicationResult = await bundler.bundleApplication({
      entryPath: "main.ts",
      sourceMap: true,
    });

    expect(applicationResult.code).toContain("bundled");
    expect(Array.isArray(applicationResult.workers)).toBe(true);
    expect(Array.isArray(applicationResult.usedModules)).toBe(true);
    expect(typeof applicationResult.sourceMap).toBe("string");
  });

  test("rejects with BundleError when entry file does not exist", async () => {
    await using temporaryDirectory = await createTemporaryDirectory({
      prefix: "ttunlov-bundle-missing-",
    });
    const bundler = createBundler({ projectRoot: temporaryDirectory.path });

    await assertRejects(
      () => bundler.bundleLibrary({ entryPath: "does-not-exist.ts" }),
      BundleError,
    );
    await assertRejects(
      () => bundler.bundleApplication({ entryPath: "does-not-exist.ts" }),
      BundleError,
    );
  });
});
