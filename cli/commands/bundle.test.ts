import { exists, readText, writeText } from "ttunlov:io/filesystem";
import { join } from "ttunlov:platform/path";
import { expect } from "ttunlov:test/expect";
import { describe, test } from "ttunlov:test/runner";

import { runTtunlov, withTemporaryDirectory } from "../testing/helpers.ts";

describe("cli bundle", () => {
  test("bundles a TypeScript library with declarations and source map for importmap consumption", async () => {
    await withTemporaryDirectory("ttunlov-cmd-bundle-", async (workDirectory) => {
      const libraryEntry = join(workDirectory, "lib.ts");
      const outputBundle = join(workDirectory, "dist/math-library.js");
      await writeText(
        libraryEntry,
        "export function doubleNumber(value: number): number {\n  return value * 2;\n}\n",
      );

      const bundleOutput = await runTtunlov([
        "bundle",
        libraryEntry,
        "--output-file",
        outputBundle,
        "--output-declarations",
      ]);
      expect(bundleOutput.success).toBe(true);
      expect(await exists(outputBundle)).toBe(true);
      expect(await exists(`${outputBundle}.map`)).toBe(true);
      expect(await exists(join(workDirectory, "dist/math-library.d.ts"))).toBe(true);

      const declarationText = await readText(join(workDirectory, "dist/math-library.d.ts"));
      expect(declarationText).toContain("doubleNumber");

      await writeText(
        join(workDirectory, "importmap.json"),
        JSON.stringify({
          imports: {
            "math-library": "./dist/math-library.js",
          },
        }),
      );
      const consumerEntry = join(workDirectory, "consumer.ts");
      await writeText(
        consumerEntry,
        'import { doubleNumber } from "math-library";\nconsole.log(String(doubleNumber(21)));\n',
      );

      const runOutput = await runTtunlov(["run", consumerEntry], {
        workingDirectory: workDirectory,
      });
      expect(runOutput.success).toBe(true);
      expect(runOutput.stdoutText()).toBe("42\n");
    });
  });

  test("reads bundle defaults from ttunlov.toml", async () => {
    await withTemporaryDirectory("ttunlov-cmd-bundle-toml-", async (workDirectory) => {
      const entryPath = join(workDirectory, "entry.ts");
      await writeText(entryPath, "export const greeting: string = 'hello';\n");
      await writeText(
        join(workDirectory, "ttunlov.toml"),
        ["[bundle]", 'output_file = "out/lib.js"', "output_declarations = true"].join("\n"),
      );

      const bundleOutput = await runTtunlov(["bundle", entryPath], {
        workingDirectory: workDirectory,
      });
      expect(bundleOutput.success).toBe(true);
      expect(await exists(join(workDirectory, "out/lib.js"))).toBe(true);
      expect(await exists(join(workDirectory, "out/lib.js.map"))).toBe(true);
      expect(await exists(join(workDirectory, "out/lib.d.ts"))).toBe(true);
    });
  });

  test("bundles a library that imports Svelte runtime helpers", async () => {
    await withTemporaryDirectory("ttunlov-cmd-bundle-svelte-", async (workDirectory) => {
      const entryPath = join(workDirectory, "component-lib.ts");
      const outputBundle = join(workDirectory, "dist/component-lib.js");
      await writeText(
        entryPath,
        [
          'import { untrack } from "svelte";',
          "export function readUntracked<ItemType>(reader: () => ItemType): ItemType {",
          "  return untrack(reader);",
          "}",
        ].join("\n"),
      );

      const bundleOutput = await runTtunlov(["bundle", entryPath, "--output-file", outputBundle]);
      expect(bundleOutput.success).toBe(true);
      expect(await exists(outputBundle)).toBe(true);
      expect(await exists(`${outputBundle}.map`)).toBe(true);
    });
  });

  test("creates deeply nested output directories and fails cleanly when blocked by a file", async () => {
    await withTemporaryDirectory("ttunlov-cmd-bundle-dirs-", async (workDirectory) => {
      const entryPath = join(workDirectory, "lib.ts");
      await writeText(entryPath, "export const answer = 42;\n");

      const nestedOutput = join(workDirectory, "deeply/nested/dir/out.js");
      const nestedResult = await runTtunlov([
        "bundle",
        entryPath,
        "--output-file",
        nestedOutput,
        "--output-declarations",
      ]);
      expect(nestedResult.success).toBe(true);
      expect(await exists(nestedOutput)).toBe(true);
      expect(await exists(`${nestedOutput}.map`)).toBe(true);
      expect(await exists(join(workDirectory, "deeply/nested/dir/out.d.ts"))).toBe(true);

      const blockingFile = join(workDirectory, "blocking-file");
      await writeText(blockingFile, "not a directory\n");
      const blockedResult = await runTtunlov([
        "bundle",
        entryPath,
        "--output-file",
        join(blockingFile, "sub/out.js"),
      ]);
      expect(blockedResult.success).toBe(false);
      expect(blockedResult.stderrText()).toContain("Failed to create directory");
    });
  });
});
