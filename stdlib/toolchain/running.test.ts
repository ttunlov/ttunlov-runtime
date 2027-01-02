/**
 * In-process tests for `ttunlov:toolchain/running` and `ttunlov:toolchain/hot-reload`.
 */
import { createTemporaryDirectory, exists, writeText } from "ttunlov:io/filesystem";
import { dirname, join } from "ttunlov:platform/path";
import {
  getHostTemplateDirectoryArguments,
  getTtunlovBinaryPath,
} from "ttunlov:test/_internal/binary";
import { assertThrows } from "ttunlov:test/asserts";
import { expect } from "ttunlov:test/expect";
import { describe, test } from "ttunlov:test/runner";
import { startHotReload } from "ttunlov:toolchain/hot-reload";
import {
  createProjectDirectories,
  createTemplateDirectory,
  createToolchainDirectories,
} from "ttunlov:toolchain/pathing";
import { createRunner, run } from "ttunlov:toolchain/running";
import { createToolchain } from "ttunlov:toolchain/targeting";

describe("toolchain/running", () => {
  test("validates required runner options", () => {
    const project = createProjectDirectories(".");
    assertThrows(() => createRunner({ project, projectID: "" }), TypeError);
  });

  test("compiles and runs an entry point with caching and exit status propagation", async () => {
    const templateArgs = await getHostTemplateDirectoryArguments();
    const templateDirectory = templateArgs[1];
    if (templateDirectory === undefined) {
      return;
    }
    const toolchain = createToolchain({
      toolchainDirectories: createToolchainDirectories({
        rootDirectory: dirname(dirname(getTtunlovBinaryPath())),
      }),
      templates: createTemplateDirectory(templateDirectory),
    });

    await using sandbox = await createTemporaryDirectory({ prefix: "ttunlov-running-test-" });
    const project = createProjectDirectories(sandbox.path);
    const okEntry = join(sandbox.path, "ok.ts");
    const failEntry = join(sandbox.path, "fail.ts");
    await Promise.all([
      writeText(okEntry, 'import { exit } from "ttunlov:runtime/lifecycle";\nexit(0);\n'),
      writeText(failEntry, 'import { exit } from "ttunlov:runtime/lifecycle";\nexit(42);\n'),
    ]);

    const runner = createRunner({
      project,
      projectID: "com.example.running",
      toolchain,
    });
    const okResult = await runner.run(okEntry);
    expect(okResult.success).toBe(true);
    expect(okResult.code).toBe(0);
    expect(await exists(join(project.cache.run, "ok.cache-key"))).toBe(true);

    const failResult = await run(failEntry, {
      project,
      projectID: "com.example.running",
      shouldUseCache: false,
      toolchain,
    });
    expect(failResult.success).toBe(false);
    expect(failResult.code).toBe(42);
  });
});

describe("toolchain/hot-reload", () => {
  test("validates required options before starting a session", async () => {
    let caughtError: unknown;
    try {
      await startHotReload("", {
        project: createProjectDirectories("."),
        projectID: "com.example.app",
      });
    } catch (error: unknown) {
      caughtError = error;
    }
    expect(caughtError instanceof TypeError).toBe(true);
  });
});
