import { ensureDirectory, writeText } from "ttunlov:io/filesystem";
import { dirname, join, relative } from "ttunlov:platform/path";
import { assertRejects, expect } from "ttunlov:test/expect";
import { describe, test } from "ttunlov:test/runner";
import { isFormatLanguage } from "ttunlov:toolchain/formatting";

import { withTemporaryDirectory } from "../testing/helpers.ts";
import { discoverFilesByLanguage, discoverTargetFiles } from "./files.ts";

describe("shared/files", () => {
  test("discovers files while skipping ignored directories", async () => {
    await withTemporaryDirectory("ttunlov-files-ignore-", async (rootDirectory) => {
      const keptFile = join(rootDirectory, "src/index.ts");
      const nestedKeptFile = join(rootDirectory, "src/nested/util.ts");
      await ensureDirectory(dirname(keptFile));
      await ensureDirectory(dirname(nestedKeptFile));
      await writeText(keptFile, "export const a = 1;\n");
      await writeText(nestedKeptFile, "export const b = 2;\n");

      const ignoredDirectories = [
        ".git",
        ".ttunlov",
        "node_modules",
        "target",
        "dist",
        "vendor",
        "patches",
      ];
      await Promise.all(
        ignoredDirectories.map(async (ignoredName) => {
          const ignoredFile = join(rootDirectory, ignoredName, "skip.ts");
          await ensureDirectory(dirname(ignoredFile));
          await writeText(ignoredFile, "export const skipped = true;\n");
        }),
      );

      const discovered = await discoverTargetFiles([], undefined, rootDirectory);
      const relativePaths = discovered.map((filePath) => relative(rootDirectory, filePath));
      expect(relativePaths).toEqual(["src/index.ts", "src/nested/util.ts"]);
    });
  });

  test("resolves explicit files, directories, globs, and deduplicates results", async () => {
    await withTemporaryDirectory("ttunlov-files-globs-", async (rootDirectory) => {
      const fileAlpha = join(rootDirectory, "src/alpha.ts");
      const fileBeta = join(rootDirectory, "src/beta.ts");
      const fileNotes = join(rootDirectory, "docs/notes.md");
      await Promise.all([ensureDirectory(dirname(fileAlpha)), ensureDirectory(dirname(fileNotes))]);
      await Promise.all([
        writeText(fileAlpha, "export const alpha = 1;\n"),
        writeText(fileBeta, "export const beta = 2;\n"),
        writeText(fileNotes, "# Notes\n"),
      ]);

      const discovered = await discoverTargetFiles(
        [fileAlpha, "src/*.ts", join(rootDirectory, "docs")],
        (filePath) => filePath.endsWith(".ts"),
        rootDirectory,
      );
      const relativePaths = discovered.map((filePath) => relative(rootDirectory, filePath));
      expect(relativePaths).toEqual(["src/alpha.ts", "src/beta.ts"]);
    });
  });

  test("discovers files by language guard", async () => {
    await withTemporaryDirectory("ttunlov-files-lang-", async (rootDirectory) => {
      const typeScriptFile = join(rootDirectory, "app.ts");
      const jsonFile = join(rootDirectory, "data.json");
      const binaryFile = join(rootDirectory, "blob.bin");
      await Promise.all([
        writeText(typeScriptFile, "export const ok = true;\n"),
        writeText(jsonFile, '{"ok":true}\n'),
        writeText(binaryFile, "binary"),
      ]);

      const discovered = await discoverFilesByLanguage([], isFormatLanguage, rootDirectory);
      const relativePaths = discovered.map((entry) => relative(rootDirectory, entry.filePath));
      expect(relativePaths).toEqual(["app.ts", "data.json"]);
      expect(discovered[0]?.language).toBe("typescript");
      expect(discovered[1]?.language).toBe("json");
    });
  });

  test("throws an error when an explicit path does not exist", async () => {
    await withTemporaryDirectory("ttunlov-files-missing-", async (rootDirectory) => {
      const missingPath = join(rootDirectory, "does-not-exist.ts");
      await assertRejects(
        () => discoverTargetFiles([missingPath], undefined, rootDirectory),
        "Path does not exist:",
      );
    });
  });
});
