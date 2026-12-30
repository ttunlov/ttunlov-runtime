import { createDirectory, writeText } from "ttunlov:io/filesystem";
import { join } from "ttunlov:platform/path";
import { expect } from "ttunlov:test/expect";
import { describe, test } from "ttunlov:test/runner";

import { runTtunlov, withTemporaryDirectory } from "../testing/helpers.ts";

describe("cli lint", () => {
  test("passes cleanly for cwd, explicit files, directories, and globs", async () => {
    await withTemporaryDirectory("ttunlov-cmd-lint-ok-", async (workDirectory) => {
      await createDirectory(join(workDirectory, "src"), { recursive: true });
      const filePath = join(workDirectory, "src/clean.ts");
      await writeText(
        filePath,
        "export function greet(name: string): string {\n  return name;\n}\n",
      );

      const [cwdOutput, fileOutput, directoryOutput, globOutput] = await Promise.all([
        runTtunlov(["lint"], { workingDirectory: workDirectory }),
        runTtunlov(["lint", filePath], { workingDirectory: workDirectory }),
        runTtunlov(["lint", "src"], { workingDirectory: workDirectory }),
        runTtunlov(["lint", "src/*.ts"], { workingDirectory: workDirectory }),
      ]);

      expect(cwdOutput.success).toBe(true);
      expect(fileOutput.success).toBe(true);
      expect(directoryOutput.success).toBe(true);
      expect(globOutput.success).toBe(true);
    });
  });

  test("exits non-zero and prints diagnostics for lint violations", async () => {
    await withTemporaryDirectory("ttunlov-cmd-lint-fail-", async (workDirectory) => {
      const filePath = join(workDirectory, "bad.ts");
      await writeText(
        filePath,
        "export function check(value: number): boolean {\n  debugger;\n  return value === value;\n}\n",
      );

      const output = await runTtunlov(["lint", filePath], {
        workingDirectory: workDirectory,
      });
      expect(output.success).toBe(false);
      expect(output.stderrText()).toContain("[ttunlov:lint]");
      expect(output.stderrText()).toContain("found");
    });
  });

  test("excludes matching files, directories, and globs via --exclude", async () => {
    await withTemporaryDirectory("ttunlov-cmd-lint-exclude-", async (workDirectory) => {
      await createDirectory(join(workDirectory, "src/generated"), { recursive: true });
      const violation = "export function bad(): void {\n  debugger;\n}\n";
      await Promise.all([
        writeText(join(workDirectory, "src/clean.ts"), "export const clean = 1;\n"),
        writeText(join(workDirectory, "src/bad.ts"), violation),
        writeText(join(workDirectory, "src/generated/out.ts"), violation),
        writeText(join(workDirectory, "src/extra.gen.ts"), violation),
      ]);

      const output = await runTtunlov(
        [
          "lint",
          "--exclude",
          "src/bad.ts",
          "--exclude",
          "src/generated",
          "--exclude",
          "**/*.gen.ts",
        ],
        { workingDirectory: workDirectory },
      );
      expect(output.success).toBe(true);
    });
  });
});
