/**
 * In-process tests for `ttunlov:toolchain/testing`.
 */
import { createTemporaryDirectory, ensureDirectory, writeText } from "ttunlov:io/filesystem";
import { dirname, join, relative } from "ttunlov:platform/path";
import {
  getHostTemplateDirectoryArguments,
  getTtunlovBinaryPath,
} from "ttunlov:test/_internal/binary";
import { assertRejects, assertThrows } from "ttunlov:test/asserts";
import { expect } from "ttunlov:test/expect";
import { describe, test } from "ttunlov:test/runner";
import {
  createProjectDirectories,
  createTemplateDirectory,
  createToolchainDirectories,
} from "ttunlov:toolchain/pathing";
import { createToolchain } from "ttunlov:toolchain/targeting";
import { createTestRunner, TestError } from "ttunlov:toolchain/testing";

function buildTestFixture(suiteName: string, testName: string, assertion: string): string {
  return [
    'import { expect } from "ttunlov:test/expect";',
    'import { describe, test } from "ttunlov:test/runner";',
    `describe(${JSON.stringify(suiteName)}, () => {`,
    `  test(${JSON.stringify(testName)}, () => {`,
    `    ${assertion}`,
    "  });",
    "});",
    "",
  ].join("\n");
}

describe("TestError", () => {
  test("preserves Error inheritance, name, message, code, and cause", () => {
    const cause = new Error("missing test file");
    const error = new TestError("discovery failed", { code: "DiscoveryFailed", cause });

    expect(error instanceof Error).toBe(true);
    expect(error instanceof TestError).toBe(true);
    expect(error.name).toBe("TestError");
    expect(error.message).toBe("discovery failed");
    expect(error.code).toBe("DiscoveryFailed");
    expect(error.cause).toBe(cause);
  });
});

describe("createTestRunner", () => {
  test("validates required string options and exposes bound properties", () => {
    const customToolchain = createToolchain();
    const project = createProjectDirectories(".");
    const runner = createTestRunner({
      project,
      projectID: "com.example.tests",
      toolchain: customToolchain,
    });
    expect(runner.project).toBe(project);
    expect(runner.projectID).toBe("com.example.tests");
    expect(runner.shouldUseCache).toBe(true);
    expect(runner.toolchain).toBe(customToolchain);

    assertThrows(() => createTestRunner({ project, projectID: "" }), TypeError);
  });

  test("discovers default test files, relative explicit files, and globs while ignoring build dirs", async () => {
    await using sandbox = await createTemporaryDirectory({ prefix: "ttunlov-testing-discover-" });
    await Promise.all([
      ensureDirectory(join(sandbox.path, "src")),
      ensureDirectory(join(sandbox.path, "node_modules")),
      ensureDirectory(join(sandbox.path, ".ttunlov")),
    ]);
    await Promise.all([
      writeText(join(sandbox.path, "src", "alpha.test.ts"), "export {};\n"),
      writeText(join(sandbox.path, "src", "beta_test.ts"), "export {};\n"),
      writeText(join(sandbox.path, "src", "helper.ts"), "export {};\n"),
      writeText(join(sandbox.path, "node_modules", "skip.test.ts"), "export {};\n"),
      writeText(join(sandbox.path, ".ttunlov", "skip.test.ts"), "export {};\n"),
    ]);

    const runner = createTestRunner({
      project: createProjectDirectories(sandbox.path),
      projectID: "com.example.discover",
    });

    const toRelative = (files: readonly string[]): string[] =>
      files.map((filePath) => relative(sandbox.path, filePath)).toSorted();

    expect(toRelative(await runner.discover())).toEqual(["src/alpha.test.ts", "src/beta_test.ts"]);
    expect(toRelative(await runner.discover(["src/alpha.test.ts"]))).toEqual(["src/alpha.test.ts"]);
    expect(toRelative(await runner.discover(["src/*.ts"]))).toEqual([
      "src/alpha.test.ts",
      "src/beta_test.ts",
      "src/helper.ts",
    ]);

    await assertRejects(() => runner.discover(["missing.test.ts"]), TestError);
  });

  test("validates run options up front and returns empty passing summary for no files", async () => {
    const runner = createTestRunner({
      project: createProjectDirectories("."),
      projectID: "com.example.empty",
    });

    const summary = await runner.run([]);
    expect(summary.success).toBe(true);
    expect(summary.files).toEqual([]);
    expect(summary.passedShards).toBe(0);
    expect(summary.failedShards).toBe(0);
    expect(summary.shardResults).toEqual([]);

    await assertRejects(() => runner.run([], { shardCount: 0 }), TypeError);
    await assertRejects(() => runner.run([], { shardCount: 1.5 }), TypeError);
    await assertRejects(() => runner.run([], { concurrency: 0 }), TypeError);
  });

  test("compiles and executes sharded test files with caching and failure reporting", async () => {
    const templateArgs = await getHostTemplateDirectoryArguments();
    const templateDirectory = templateArgs[1];
    if (templateDirectory === undefined) {
      return;
    }
    const toolchainDirectory = dirname(dirname(getTtunlovBinaryPath()));

    await using sandbox = await createTemporaryDirectory({ prefix: "ttunlov-testing-run-" });
    const passFile = join(sandbox.path, "a-pass.test.ts");
    const failFile = join(sandbox.path, "b-fail.test.ts");
    const cacheDirectory = join(sandbox.path, ".ttunlov", "cache");
    await Promise.all([
      writeText(
        passFile,
        buildTestFixture("passing shard", "adds numbers", "expect(1 + 2).toBe(3);"),
      ),
      writeText(
        failFile,
        buildTestFixture("failing shard", "fails intentionally", "expect(1).toBe(2);"),
      ),
    ]);

    const toolchain = createToolchain({
      toolchainDirectories: createToolchainDirectories({ rootDirectory: toolchainDirectory }),
      templates: createTemplateDirectory(templateDirectory),
    });
    const runner = createTestRunner({
      project: createProjectDirectories(sandbox.path, { cacheDirectory }),
      projectID: "com.example.testing-run",
      toolchain,
    });

    const singleSummary = await runner.run([passFile], { shardCount: 1 });
    expect(singleSummary.success).toBe(true);
    expect(singleSummary.passedShards).toBe(1);
    expect(singleSummary.failedShards).toBe(0);
    expect(singleSummary.shardResults.length).toBe(1);

    // Warm-cache hit should reuse the cached shard binary without rebuilding.
    const cachedSummary = await runner.run([passFile], { shardCount: 1 });
    expect(cachedSummary.success).toBe(true);
    expect(cachedSummary.passedShards).toBe(1);

    // Editing a tracked input file must invalidate the shard manifest cache.
    await writeText(
      passFile,
      buildTestFixture("passing shard", "detects edit", "expect(1).toBe(99);"),
    );
    const invalidatedSummary = await runner.run([passFile], { shardCount: 1 });
    expect(invalidatedSummary.success).toBe(false);
    expect(invalidatedSummary.failedShards).toBe(1);

    await writeText(
      passFile,
      buildTestFixture("passing shard", "adds numbers", "expect(1 + 2).toBe(3);"),
    );

    const suiteEvents: string[] = [];
    const shardEvents: number[] = [];
    using suiteSubscription = runner.onSuite((event) => {
      suiteEvents.push(`${event.shardIndex}:${event.suite.name}`);
    });
    using shardSubscription = runner.onShard((result) => {
      shardEvents.push(result.shardIndex);
    });

    const shardedSummary = await runner.run([passFile, failFile], { shardCount: 2 });
    expect(shardedSummary.success).toBe(false);
    expect(shardedSummary.passedShards).toBe(1);
    expect(shardedSummary.failedShards).toBe(1);
    expect(shardedSummary.shardResults.length).toBe(2);
    expect(shardedSummary.shardResults[0]?.success).toBe(true);
    expect(shardedSummary.shardResults[0]?.suites[0]?.name).toBe("passing shard");
    expect(shardedSummary.shardResults[1]?.success).toBe(false);
    expect(shardedSummary.shardResults[1]?.suites[0]?.name).toBe("failing shard");
    expect(shardedSummary.shardResults[1]?.failures[0]?.name).toBe(
      "failing shard > fails intentionally",
    );
    expect(suiteEvents.toSorted()).toEqual(["0:passing shard", "1:failing shard"]);
    expect(shardEvents.toSorted((left, right) => left - right)).toEqual([0, 1]);

    suiteSubscription[Symbol.dispose]();
    shardSubscription[Symbol.dispose]();
    expect(suiteSubscription.disposed).toBe(true);
    expect(shardSubscription.disposed).toBe(true);
  });
});
