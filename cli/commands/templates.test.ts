import { packDirectory } from "ttunlov:archive/tar";
import { compressBytes } from "ttunlov:compression/zstd";
import { ensureDirectory, exists, writeBytes, writeText } from "ttunlov:io/filesystem";
import { TTUNLOV_VERSION } from "ttunlov:platform/build";
import { dirname, join } from "ttunlov:platform/path";
import { expect } from "ttunlov:test/expect";
import { describe, test } from "ttunlov:test/runner";

import { runTtunlov, withTemporaryDirectory } from "../testing/helpers.ts";

async function createMockTemplateArchive(
  outputPath: string,
  architectureDirectory: string,
): Promise<void> {
  const sourceDirectory = join(dirname(outputPath), `mock-${architectureDirectory}`);
  await Promise.all([
    ensureDirectory(join(sourceDirectory, architectureDirectory, "lib")),
    ensureDirectory(join(sourceDirectory, architectureDirectory, "include")),
  ]);
  await Promise.all([
    writeText(
      join(sourceDirectory, architectureDirectory, "lib", "libttunlov_host_template.a"),
      "!<arch>\n",
    ),
    writeText(
      join(sourceDirectory, architectureDirectory, "include", "hermes_host.h"),
      "/* mock header */\n",
    ),
  ]);
  const tarBytes = await packDirectory(sourceDirectory);
  const compressed = await compressBytes(tarBytes);
  await writeBytes(outputPath, compressed);
}

describe("cli templates", () => {
  test("installs from a local archive, lists sorted versions, removes, and prunes", async () => {
    await withTemporaryDirectory("ttunlov-cmd-templates-", async (workDirectory) => {
      const templatesRoot = join(workDirectory, "templates-cache");
      const archivePath = join(workDirectory, "ttunlov-template-linux-x86-64.tar.zst");
      await createMockTemplateArchive(archivePath, "x86-64");

      const installOutput = await runTtunlov([
        "templates",
        "install",
        "linux/x86-64",
        "--archive",
        archivePath,
        "--no-verify-checksum",
        "--templates-directory",
        templatesRoot,
      ]);
      expect(installOutput.success).toBe(true);
      expect(`${installOutput.stdoutText()}${installOutput.stderrText()}`).toContain(
        "Installed linux/x86-64 (x86_64-unknown-linux-gnu)",
      );
      expect(
        await exists(join(templatesRoot, TTUNLOV_VERSION, "x86_64-unknown-linux-gnu", "lib")),
      ).toBe(true);

      const repeatInstall = await runTtunlov([
        "templates",
        "install",
        "linux/x86-64",
        "--archive",
        archivePath,
        "--no-verify-checksum",
        "--templates-directory",
        templatesRoot,
      ]);
      expect(repeatInstall.success).toBe(true);
      expect(`${repeatInstall.stdoutText()}${repeatInstall.stderrText()}`).toContain(
        "Already installed linux/x86-64",
      );

      const forceInstall = await runTtunlov([
        "templates",
        "install",
        "linux/x86-64",
        "--archive",
        archivePath,
        "--no-verify-checksum",
        "--force",
        "--templates-directory",
        templatesRoot,
      ]);
      expect(forceInstall.success).toBe(true);
      expect(`${forceInstall.stdoutText()}${forceInstall.stderrText()}`).toContain(
        "Installed linux/x86-64",
      );

      // Seed an older cached version to verify --all sorting and pruning.
      await ensureDirectory(join(templatesRoot, "0.0.1", "aarch64-unknown-linux-gnu", "lib"));

      const listAll = await runTtunlov([
        "templates",
        "list",
        "--all",
        "--installed",
        "--templates-directory",
        templatesRoot,
      ]);
      expect(listAll.success).toBe(true);
      const tableText = listAll.stdoutText();
      expect(tableText).toContain("VERSION");
      expect(tableText).toContain("TARGET");
      expect(tableText).toContain("TRIPLE");
      expect(tableText).toContain("STATUS");
      expect(tableText.indexOf("0.0.1")).toBeLessThan(tableText.indexOf(TTUNLOV_VERSION));
      expect(tableText).toContain("linux/arm64");
      expect(tableText).toContain("linux/x86-64");

      const listOldVersion = await runTtunlov([
        "templates",
        "list",
        "--version",
        "0.0.1",
        "--templates-directory",
        templatesRoot,
      ]);
      expect(listOldVersion.success).toBe(true);
      expect(listOldVersion.stdoutText()).toContain("0.0.1");
      expect(listOldVersion.stdoutText()).not.toContain("x86_64-unknown-linux-gnu");

      const pruneDefault = await runTtunlov([
        "templates",
        "prune",
        "--templates-directory",
        templatesRoot,
      ]);
      expect(pruneDefault.success).toBe(true);
      expect(await exists(join(templatesRoot, "0.0.1"))).toBe(false);
      expect(await exists(join(templatesRoot, TTUNLOV_VERSION))).toBe(true);

      const removeOutput = await runTtunlov([
        "templates",
        "remove",
        "linux/x86-64",
        "--templates-directory",
        templatesRoot,
      ]);
      expect(removeOutput.success).toBe(true);
      expect(await exists(join(templatesRoot, TTUNLOV_VERSION, "x86_64-unknown-linux-gnu"))).toBe(
        false,
      );

      const pruneAll = await runTtunlov([
        "templates",
        "prune",
        "--all",
        "--templates-directory",
        templatesRoot,
      ]);
      expect(pruneAll.success).toBe(true);
      expect(await exists(join(templatesRoot, TTUNLOV_VERSION))).toBe(false);
    });
  });

  test("rejects conflicting flags and invalid target specifiers", async () => {
    const [allWithTarget, versionWithAll, invalidTarget] = await Promise.all([
      runTtunlov(["templates", "install", "--all", "linux/x86-64"]),
      runTtunlov(["templates", "list", "--all", "--version", "0.1.0"]),
      runTtunlov(["templates", "remove", "not-a-target"]),
    ]);

    expect(allWithTarget.success).toBe(false);
    expect(versionWithAll.success).toBe(false);
    expect(invalidTarget.success).toBe(false);
  });

  test("emits an actionable missing-template hint on compile, run, and test without auto-downloading", async () => {
    await withTemporaryDirectory("ttunlov-cmd-template-hint-", async (workDirectory) => {
      const entryPath = join(workDirectory, "hello.ts");
      const testPath = join(workDirectory, "sample.test.ts");
      const missingTemplateDirectory = join(workDirectory, "missing-template");
      await Promise.all([
        writeText(entryPath, 'console.log("hello");\n'),
        writeText(
          testPath,
          'import { expect } from "ttunlov:test/expect";\nimport { describe, test } from "ttunlov:test/runner";\ndescribe("s", () => { test("t", () => { expect(1).toBe(1); }); });\n',
        ),
      ]);

      const [compileResult, runResult, testResult] = await Promise.all([
        runTtunlov(
          [
            "compile",
            entryPath,
            "--output",
            join(workDirectory, "hello"),
            "--template-directory",
            missingTemplateDirectory,
          ],
          { workingDirectory: workDirectory },
        ),
        runTtunlov(["run", entryPath, "--template-directory", missingTemplateDirectory], {
          workingDirectory: workDirectory,
        }),
        runTtunlov(["test", testPath, "--template-directory", missingTemplateDirectory], {
          workingDirectory: workDirectory,
        }),
      ]);

      for (const commandResult of [compileResult, runResult, testResult]) {
        expect(commandResult.success).toBe(false);
        const combined = `${commandResult.stdoutText()}${commandResult.stderrText()}`;
        expect(combined).toContain("ttunlov templates install");
      }
      expect(await exists(missingTemplateDirectory)).toBe(false);
    });
  });
});
