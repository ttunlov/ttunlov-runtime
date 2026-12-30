/**
 * In-process tests for `ttunlov:toolchain/bundling`.
 */
import { createTemporaryDirectory, writeText } from "ttunlov:io/filesystem";
import { join } from "ttunlov:platform/path";
import { assertRejects, expect } from "ttunlov:test/expect";
import { describe, test } from "ttunlov:test/runner";
import { BundleError, createBundler } from "ttunlov:toolchain/bundling";
import { createProjectDirectories } from "ttunlov:toolchain/pathing";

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
    expect(Array.isArray(applicationResult.workers)).toBe(true);
    expect(Array.isArray(applicationResult.usedModules)).toBe(true);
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
});
