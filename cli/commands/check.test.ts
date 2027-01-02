import { createDirectory, writeText } from "ttunlov:io/filesystem";
import { join } from "ttunlov:platform/path";
import { expect } from "ttunlov:test/expect";
import { describe, test } from "ttunlov:test/runner";

import { runTtunlov, withTemporaryDirectory } from "../testing/helpers.ts";

describe("cli check", () => {
  test("passes on clean TypeScript files across cwd, file, directory, and glob inputs", async () => {
    await withTemporaryDirectory("ttunlov-cmd-check-ok-", async (workDirectory) => {
      await createDirectory(join(workDirectory, "src"), { recursive: true });
      const filePath = join(workDirectory, "src/valid.ts");
      await writeText(
        filePath,
        "export function double(value: number): number {\n  return value * 2;\n}\n",
      );

      const [cwdOutput, fileOutput, directoryOutput, globOutput] = await Promise.all([
        runTtunlov(["check"], { workingDirectory: workDirectory }),
        runTtunlov(["check", filePath], { workingDirectory: workDirectory }),
        runTtunlov(["check", "src"], { workingDirectory: workDirectory }),
        runTtunlov(["check", "src/*.ts"], { workingDirectory: workDirectory }),
      ]);

      expect(cwdOutput.success).toBe(true);
      expect(fileOutput.success).toBe(true);
      expect(directoryOutput.success).toBe(true);
      expect(globOutput.success).toBe(true);
    });
  });

  test("fails when explicit paths match no supported files", async () => {
    await withTemporaryDirectory("ttunlov-cmd-check-empty-", async (workDirectory) => {
      await writeText(join(workDirectory, "notes.txt"), "plain text\n");
      const output = await runTtunlov(["check", "notes.txt"], {
        workingDirectory: workDirectory,
      });
      expect(output.success).toBe(false);
      expect(output.stderrText()).toContain(
        "no matching JavaScript, TypeScript, or Svelte files found",
      );
    });
  });

  test("reports syntax lint, type-aware lint, and TypeScript diagnostics in one pass", async () => {
    await withTemporaryDirectory("ttunlov-cmd-check-all-", async (workDirectory) => {
      await writeText(
        join(workDirectory, "issues.ts"),
        [
          "async function fetchCount(): Promise<number> {",
          "  return 1;",
          "}",
          "export async function run(flag: number): Promise<void> {",
          "  debugger;",
          "  fetchCount();",
          '  const wrong: number = "nope";',
          "  void flag;",
          "  void wrong;",
          "}",
          "",
        ].join("\n"),
      );

      const output = await runTtunlov(["check", "issues.ts"], {
        workingDirectory: workDirectory,
      });
      const stderr = output.stderrText();
      expect(output.success).toBe(false);
      expect(stderr).toContain("[no-debugger]");
      expect(stderr).toContain("[typescript/no-floating-promises]");
      expect(stderr).toContain("TS2322:");
    });
  });

  test("rejects excluded runtime standard library globals matching ttunlov typecheck", async () => {
    await withTemporaryDirectory("ttunlov-cmd-check-excluded-libs-", async (workDirectory) => {
      await Promise.all([
        writeText(join(workDirectory, "sab.ts"), "export const buf = new SharedArrayBuffer(8);\n"),
        writeText(join(workDirectory, "atomics.ts"), "export const ok = Atomics.isLockFree(4);\n"),
      ]);

      const [sabOutput, atomicsOutput] = await Promise.all([
        runTtunlov(["check", "sab.ts"], { workingDirectory: workDirectory }),
        runTtunlov(["check", "atomics.ts"], { workingDirectory: workDirectory }),
      ]);

      expect(sabOutput.success).toBe(false);
      expect(sabOutput.stderrText()).toContain("Cannot find name 'SharedArrayBuffer'");
      expect(atomicsOutput.success).toBe(false);
      expect(atomicsOutput.stderrText()).toContain("Cannot find name 'Atomics'");
    });
  });

  test("excludes matching files, directories, and globs via --exclude and ttunlov.toml", async () => {
    await withTemporaryDirectory("ttunlov-cmd-check-exclude-", async (workDirectory) => {
      await createDirectory(join(workDirectory, "src/generated"), { recursive: true });
      await Promise.all([
        writeText(join(workDirectory, "src/valid.ts"), "export const ok: number = 1;\n"),
        writeText(join(workDirectory, "src/broken.ts"), 'export const bad: number = "nope";\n'),
        writeText(
          join(workDirectory, "src/generated/out.ts"),
          "export function bad(): void {\n  debugger;\n}\n",
        ),
        writeText(
          join(workDirectory, "src/extra.gen.ts"),
          'export const globBad: number = "nope";\n',
        ),
      ]);

      const excludedOutput = await runTtunlov(
        [
          "check",
          "--exclude",
          "src/broken.ts",
          "--exclude",
          "src/generated",
          "--exclude",
          "**/*.gen.ts",
        ],
        { workingDirectory: workDirectory },
      );
      expect(excludedOutput.success).toBe(true);

      await writeText(
        join(workDirectory, "ttunlov.toml"),
        '[check]\nexclude = ["src/broken.ts", "src/generated", "**/*.gen.ts"]\n',
      );
      const tomlExcludedOutput = await runTtunlov(["check"], { workingDirectory: workDirectory });
      expect(tomlExcludedOutput.success).toBe(true);
    });
  });
});
