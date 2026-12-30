import { createDirectory, readText, writeText } from "ttunlov:io/filesystem";
import { join } from "ttunlov:platform/path";
import { expect } from "ttunlov:test/expect";
import { describe, test } from "ttunlov:test/runner";

import { runTtunlov, withTemporaryDirectory } from "../testing/helpers.ts";

describe("cli format", () => {
  test("reports unformatted files in check mode and formats them with --write", async () => {
    await withTemporaryDirectory("ttunlov-cmd-format-", async (workDirectory) => {
      await createDirectory(join(workDirectory, "src"), { recursive: true });
      const filePath = join(workDirectory, "src/messy.ts");
      await writeText(filePath, "export const   answer=   42\n");

      const checkOutput = await runTtunlov(["format", "src/*.ts"], {
        workingDirectory: workDirectory,
      });
      expect(checkOutput.success).toBe(false);
      expect(checkOutput.stderrText()).toContain("unformatted:");
      expect(checkOutput.stderrText()).toContain("1 file(s) need formatting");

      const writeOutput = await runTtunlov(["format", "--write", "src"], {
        workingDirectory: workDirectory,
      });
      expect(writeOutput.success).toBe(true);
      expect(writeOutput.stdoutText()).toContain("formatted");

      const formattedText = await readText(filePath);
      expect(formattedText).toBe("export const answer = 42;\n");

      const recheckOutput = await runTtunlov(["format"], {
        workingDirectory: workDirectory,
      });
      expect(recheckOutput.success).toBe(true);
    });
  });

  test("honors [format].write = true in ttunlov.toml", async () => {
    await withTemporaryDirectory("ttunlov-cmd-format-toml-", async (workDirectory) => {
      const filePath = join(workDirectory, "entry.ts");
      await writeText(filePath, "export const   ready=true\n");
      await writeText(join(workDirectory, "ttunlov.toml"), "[format]\nwrite = true\n");

      const formatOutput = await runTtunlov(["format"], {
        workingDirectory: workDirectory,
      });
      expect(formatOutput.success).toBe(true);
      expect(await readText(filePath)).toBe("export const ready = true;\n");
    });
  });

  test("excludes matching files, directories, and globs via --exclude", async () => {
    await withTemporaryDirectory("ttunlov-cmd-format-exclude-", async (workDirectory) => {
      await createDirectory(join(workDirectory, "src/generated"), { recursive: true });
      await Promise.all([
        writeText(join(workDirectory, "src/clean.ts"), "export const clean = 1;\n"),
        writeText(join(workDirectory, "src/messy.ts"), "export const   messy=   1\n"),
        writeText(join(workDirectory, "src/generated/out.ts"), "export const   out=   2\n"),
        writeText(join(workDirectory, "src/extra.gen.ts"), "export const   extra=   3\n"),
      ]);

      const output = await runTtunlov(
        [
          "format",
          "--exclude",
          "src/messy.ts",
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
