import { createDirectory, writeText } from "ttunlov:io/filesystem";
import { join } from "ttunlov:platform/path";
import { expect } from "ttunlov:test/expect";
import { describe, test } from "ttunlov:test/runner";

import { runTtunlov, withTemporaryDirectory } from "../testing/helpers.ts";

describe("cli test", () => {
  test("discovers and runs tests from cwd, directories, explicit files, and globs", async () => {
    await withTemporaryDirectory("ttunlov-cmd-test-discover-", async (workDirectory) => {
      await createDirectory(join(workDirectory, "suite"), { recursive: true });
      const passingFile = join(workDirectory, "suite/math.test.ts");
      await writeText(
        passingFile,
        [
          'import { expect } from "ttunlov:test/expect";',
          'import { test } from "ttunlov:test/runner";',
          'test("adds values", () => {',
          "  expect(2 + 2).toBe(4);",
          "});",
          'test("multiplies values", () => {',
          "  expect(3 * 3).toBe(9);",
          "});",
        ].join("\n"),
      );

      const [cwdOutput, directoryOutput, fileOutput, globOutput, filteredOutput, verboseOutput] =
        await Promise.all([
          runTtunlov(["test", "--no-cache"], { workingDirectory: workDirectory }),
          runTtunlov(["test", "--no-cache", "suite"], { workingDirectory: workDirectory }),
          runTtunlov(["test", "--no-cache", passingFile], { workingDirectory: workDirectory }),
          runTtunlov(["test", "--no-cache", "suite/*.test.ts"], {
            workingDirectory: workDirectory,
          }),
          runTtunlov(["test", "--no-cache", "--filter", "adds"], {
            workingDirectory: workDirectory,
          }),
          runTtunlov(["test", "--no-cache", "--verbose"], { workingDirectory: workDirectory }),
        ]);

      expect(cwdOutput.success).toBe(true);
      expect(cwdOutput.stdoutText()).toContain("2 passed");
      expect(directoryOutput.success).toBe(true);
      expect(fileOutput.success).toBe(true);
      expect(globOutput.success).toBe(true);
      expect(filteredOutput.success).toBe(true);
      expect(filteredOutput.stdoutText()).toContain("1 passed");
      expect(verboseOutput.success).toBe(true);
      expect(verboseOutput.stdoutText()).toContain("✓ adds values");
      expect(verboseOutput.stdoutText()).toContain("✓ multiplies values");
    });
  });

  test("exits non-zero when a test fails and applies [test] defaults from ttunlov.toml", async () => {
    await withTemporaryDirectory("ttunlov-cmd-test-fail-", async (workDirectory) => {
      await writeText(
        join(workDirectory, "checks.test.ts"),
        [
          'import { expect } from "ttunlov:test/expect";',
          'import { test } from "ttunlov:test/runner";',
          'test("passing case", () => {',
          "  expect(true).toBe(true);",
          "});",
          'test("failing case", () => {',
          "  expect(1).toBe(2);",
          "});",
        ].join("\n"),
      );

      const failingOutput = await runTtunlov(["test"], { workingDirectory: workDirectory });
      expect(failingOutput.success).toBe(false);
      expect(failingOutput.stdoutText()).toContain("1 failed");

      await writeText(
        join(workDirectory, "ttunlov.toml"),
        '[test]\nfilter = "passing"\nno_cache = true\n',
      );
      const filteredByToml = await runTtunlov(["test"], { workingDirectory: workDirectory });
      expect(filteredByToml.success).toBe(true);
      expect(filteredByToml.stdoutText()).toContain("1 passed");
    });
  });

  test("excludes matching test files, directories, and globs via --exclude", async () => {
    await withTemporaryDirectory("ttunlov-cmd-test-exclude-", async (workDirectory) => {
      await createDirectory(join(workDirectory, "suite/skipped"), { recursive: true });
      const passingSource = [
        'import { expect } from "ttunlov:test/expect";',
        'import { test } from "ttunlov:test/runner";',
        'test("passes", () => {',
        "  expect(1).toBe(1);",
        "});",
      ].join("\n");
      const failingSource = [
        'import { expect } from "ttunlov:test/expect";',
        'import { test } from "ttunlov:test/runner";',
        'test("fails", () => {',
        "  expect(1).toBe(2);",
        "});",
      ].join("\n");

      await Promise.all([
        writeText(join(workDirectory, "suite/good.test.ts"), passingSource),
        writeText(join(workDirectory, "suite/bad.test.ts"), failingSource),
        writeText(join(workDirectory, "suite/skipped/dir.test.ts"), failingSource),
        writeText(join(workDirectory, "suite/extra.slow.test.ts"), failingSource),
      ]);

      const output = await runTtunlov(
        [
          "test",
          "--no-cache",
          "--exclude",
          "suite/bad.test.ts",
          "--exclude",
          "suite/skipped",
          "--exclude",
          "**/*.slow.test.ts",
        ],
        { workingDirectory: workDirectory },
      );
      expect(output.success).toBe(true);
      expect(output.stdoutText()).toContain("1 passed");
    });
  });
});
