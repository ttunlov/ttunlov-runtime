import { ensureDirectory, writeText } from "ttunlov:io/filesystem";
import { dirname, join, relative } from "ttunlov:platform/path";
import { assertRejects } from "ttunlov:test/asserts";
import { expect } from "ttunlov:test/expect";
import { describe, test } from "ttunlov:test/runner";
import { isFormatLanguage } from "ttunlov:toolchain/formatting";

import { withTemporaryDirectory } from "../testing/helpers.ts";
import { discoverFilesByLanguage, discoverTargetFiles } from "./files.ts";

describe("shared/files", () => {
  test("discovers files while skipping ignored directories", async () => {
    await withTemporaryDirectory("ttunlov-files-ignore-", async (rootDirectory) => {
      const keptFile = join(rootDirectory, "src/mod.ts");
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
      expect(relativePaths).toEqual(["src/mod.ts", "src/nested/util.ts"]);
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

  test("excludes matching files, directories, globs, and ignores missing exclude paths", async () => {
    await withTemporaryDirectory("ttunlov-files-exclude-", async (rootDirectory) => {
      const keptFile = join(rootDirectory, "src/keep.ts");
      const excludedFile = join(rootDirectory, "src/skip.ts");
      const excludedDirectoryFile = join(rootDirectory, "src/generated/out.ts");
      const excludedGlobFile = join(rootDirectory, "src/nested/model.gen.ts");
      await Promise.all([
        ensureDirectory(dirname(excludedDirectoryFile)),
        ensureDirectory(dirname(excludedGlobFile)),
      ]);
      await Promise.all([
        writeText(keptFile, "export const keep = 1;\n"),
        writeText(excludedFile, "export const skip = 2;\n"),
        writeText(excludedDirectoryFile, "export const out = 3;\n"),
        writeText(excludedGlobFile, "export const gen = 4;\n"),
      ]);

      const exclude = ["src/skip.ts", "src/generated", "**/*.gen.ts", "does-not-exist"];
      const discovered = await discoverTargetFiles([], undefined, rootDirectory, exclude);
      const relativePaths = discovered.map((filePath) => relative(rootDirectory, filePath));
      expect(relativePaths).toEqual(["src/keep.ts"]);

      const explicitExcluded = await discoverTargetFiles(
        [excludedFile, keptFile],
        undefined,
        rootDirectory,
        ["src/skip.ts"],
      );
      expect(explicitExcluded.map((filePath) => relative(rootDirectory, filePath))).toEqual([
        "src/keep.ts",
      ]);

      const byLanguage = await discoverFilesByLanguage(
        [],
        isFormatLanguage,
        rootDirectory,
        exclude,
      );
      expect(byLanguage.map((entry) => relative(rootDirectory, entry.filePath))).toEqual([
        "src/keep.ts",
      ]);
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
