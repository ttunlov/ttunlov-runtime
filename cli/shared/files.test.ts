import { createDirectory, exists, writeText } from "ttunlov:io/filesystem";
import { join, relative } from "ttunlov:platform/path";
import { assertRejects, expect } from "ttunlov:test/expect";
import { describe, test } from "ttunlov:test/runner";
import { isFormatLanguage } from "ttunlov:toolchain/formatting";

import { withTemporaryDirectory } from "../testing/helpers.ts";
import {
  discoverFilesByLanguage,
  discoverTargetFiles,
  ensureDirectory,
  ensureParentDirectory,
} from "./files.ts";

describe("shared/files", () => {
  test("discovers files while skipping ignored directories", async () => {
    await withTemporaryDirectory("ttunlov-files-ignore-", async (rootDirectory) => {
      const keptFile = join(rootDirectory, "src/index.ts");
      const nestedKeptFile = join(rootDirectory, "src/nested/util.ts");
      await ensureParentDirectory(keptFile);
      await ensureParentDirectory(nestedKeptFile);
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
          await ensureParentDirectory(ignoredFile);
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
      await Promise.all([ensureParentDirectory(fileAlpha), ensureParentDirectory(fileNotes)]);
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

  test("ensures parent directories recursively and handles top-level filenames", async () => {
    await withTemporaryDirectory("ttunlov-files-parent-", async (rootDirectory) => {
      const deepFilePath = join(rootDirectory, "a/b/c/output.txt");
      await ensureParentDirectory(deepFilePath);
      expect(await exists(join(rootDirectory, "a/b/c"))).toBe(true);

      await ensureParentDirectory("plain.txt");
      await createDirectory(join(rootDirectory, "existing"), { recursive: true });
      await ensureParentDirectory(join(rootDirectory, "existing/file.txt"));
      expect(await exists(join(rootDirectory, "existing"))).toBe(true);
    });
  });

  test("ensures directories recursively, allows existing directories, and handles current directory", async () => {
    await withTemporaryDirectory("ttunlov-files-ensure-dir-", async (rootDirectory) => {
      const nestedDirectory = join(rootDirectory, "nested/level/output");
      await ensureDirectory(nestedDirectory);
      expect(await exists(nestedDirectory)).toBe(true);

      await ensureDirectory(nestedDirectory);
      await ensureDirectory(".");
      await ensureDirectory("");
      expect(await exists(nestedDirectory)).toBe(true);
    });
  });

  test("throws descriptive errors when a directory path or parent is blocked by a file", async () => {
    await withTemporaryDirectory("ttunlov-files-blocked-", async (rootDirectory) => {
      const blockingFilePath = join(rootDirectory, "blocker");
      await writeText(blockingFilePath, "not a directory\n");

      await assertRejects(
        () => ensureDirectory(blockingFilePath),
        "Path exists and is not a directory:",
      );
      await assertRejects(
        () => ensureDirectory(join(blockingFilePath, "nested/dir")),
        "Failed to create directory",
      );
      await assertRejects(
        () => ensureParentDirectory(join(blockingFilePath, "output.txt")),
        "Path exists and is not a directory:",
      );
      await assertRejects(
        () => ensureParentDirectory(join(blockingFilePath, "nested/output.txt")),
        "Failed to create directory",
      );
    });
  });
});
