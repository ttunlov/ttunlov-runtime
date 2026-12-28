import { readText, writeText } from "ttunlov:io/filesystem";
import { exec } from "ttunlov:io/shell";
import { join } from "ttunlov:platform/path";
import { expect } from "ttunlov:test/expect";
import { describe, test } from "ttunlov:test/runner";

import { runTtunlov, withTemporaryDirectory } from "../testing/helpers.ts";

describe("cli symbolicate", () => {
  test("symbolicates crash logs offline from file, stdin, and ttunlov.toml default map", async () => {
    await withTemporaryDirectory("ttunlov-cmd-symbolicate-", async (workDirectory) => {
      const entryPath = join(workDirectory, "crash.ts");
      const outputBinary = join(workDirectory, "crash_app");
      await writeText(
        entryPath,
        [
          "function triggerCrash(): never {",
          '  throw new Error("symbolicate-boom");',
          "}",
          "triggerCrash();",
        ].join("\n"),
      );

      const compileOutput = await runTtunlov([
        "compile",
        entryPath,
        "--release",
        "--output",
        outputBinary,
      ]);
      expect(compileOutput.success).toBe(true);

      const mapPath = `${outputBinary}.js.map`;
      const crashRun = await exec(outputBinary);
      expect(crashRun.success).toBe(false);
      const rawStack = crashRun.stderrText();
      expect(rawStack).toContain("symbolicate-boom");

      const crashLogPath = join(workDirectory, "crash.log");
      await writeText(crashLogPath, rawStack);
      await writeText(
        join(workDirectory, "ttunlov.toml"),
        `[symbolicate]\nmap = "${outputBinary}.js.map"\n`,
      );

      const [fileOutput, stdinOutput, tomlOutput] = await Promise.all([
        runTtunlov(["symbolicate", crashLogPath, "--map", mapPath]),
        runTtunlov(["symbolicate", "--map", mapPath], { input: rawStack }),
        runTtunlov(["symbolicate", crashLogPath], { workingDirectory: workDirectory }),
      ]);

      expect(fileOutput.success).toBe(true);
      expect(stdinOutput.success).toBe(true);
      expect(tomlOutput.success).toBe(true);

      const mapText = await readText(mapPath);
      expect(mapText).toContain('"mappings"');
      expect(fileOutput.stdoutText()).toContain("crash.ts:");
      expect(stdinOutput.stdoutText()).toContain("crash.ts:");
      expect(tomlOutput.stdoutText()).toContain("crash.ts:");
    });
  });

  test("rewrites live debug stack traces automatically", async () => {
    await withTemporaryDirectory("ttunlov-cmd-symbolicate-live-", async (workDirectory) => {
      const entryPath = join(workDirectory, "live_crash.ts");
      await writeText(
        entryPath,
        [
          "function explode(): never {",
          '  throw new Error("live-stack-boom");',
          "}",
          "explode();",
        ].join("\n"),
      );

      const runOutput = await runTtunlov(["run", "--no-cache", entryPath], {
        workingDirectory: workDirectory,
      });
      expect(runOutput.success).toBe(false);
      const stderr = runOutput.stderrText();
      expect(stderr).toContain("live-stack-boom");
      expect(stderr).toContain("live_crash.ts:");
    });
  });
});
