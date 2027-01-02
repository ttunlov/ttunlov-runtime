import { createDirectory, writeText } from "ttunlov:io/filesystem";
import { join } from "ttunlov:platform/path";
import { expect } from "ttunlov:test/expect";
import { describe, test } from "ttunlov:test/runner";

import { runTtunlov, withTemporaryDirectory } from "../testing/helpers.ts";

describe("cli typecheck", () => {
  test("passes for cwd, explicit files, directories, and globs on valid TypeScript", async () => {
    await withTemporaryDirectory("ttunlov-cmd-typecheck-ok-", async (workDirectory) => {
      await createDirectory(join(workDirectory, "src"), { recursive: true });
      const filePath = join(workDirectory, "src/valid.ts");
      await writeText(
        filePath,
        "export function square(value: number): number {\n  return value * value;\n}\n",
      );

      const [cwdOutput, fileOutput, directoryOutput, globOutput] = await Promise.all([
        runTtunlov(["typecheck"], { workingDirectory: workDirectory }),
        runTtunlov(["typecheck", filePath], { workingDirectory: workDirectory }),
        runTtunlov(["typecheck", "src"], { workingDirectory: workDirectory }),
        runTtunlov(["typecheck", "src/*.ts"], { workingDirectory: workDirectory }),
      ]);

      expect(cwdOutput.success).toBe(true);
      expect(fileOutput.success).toBe(true);
      expect(directoryOutput.success).toBe(true);
      expect(globOutput.success).toBe(true);
    });
  });

  test("fails when explicit paths match no TypeScript or Svelte files", async () => {
    await withTemporaryDirectory("ttunlov-cmd-typecheck-empty-", async (workDirectory) => {
      await writeText(join(workDirectory, "notes.txt"), "plain text\n");
      const output = await runTtunlov(["typecheck", "notes.txt"], {
        workingDirectory: workDirectory,
      });
      expect(output.success).toBe(false);
      expect(output.stderrText()).toContain("no matching TypeScript or Svelte files found");
    });
  });

  test("reports strict type diagnostics, non-erasable syntax, and mixed value/type imports", async () => {
    await withTemporaryDirectory("ttunlov-cmd-typecheck-strict-", async (workDirectory) => {
      await writeText(
        join(workDirectory, "types.ts"),
        "export interface User { readonly name: string; }\n",
      );

      const cases: readonly (readonly [string, string])[] = [
        ["type-mismatch.ts", 'const count: number = "wrong";\nvoid count;\n'],
        ["enum-syntax.ts", "enum Color { Red, Blue }\nvoid Color.Red;\n"],
        [
          "param-property.ts",
          "class Box { constructor(public readonly id: number) {} }\nvoid new Box(1);\n",
        ],
        [
          "mixed-import.ts",
          'import { User } from "./types.ts";\nconst user: User = { name: "Ada" };\nvoid user;\n',
        ],
      ];

      await Promise.all(
        cases.map(([fileName, source]) => writeText(join(workDirectory, fileName), source)),
      );

      const outputs = await Promise.all(
        cases.map(([fileName]) =>
          runTtunlov(["typecheck", fileName], { workingDirectory: workDirectory }),
        ),
      );

      for (const output of outputs) {
        expect(output.success).toBe(false);
        expect(output.stderrText()).toContain("type-checking failed");
      }
    });
  });

  test("rejects forbidden ambient globals and excluded runtime APIs", async () => {
    await withTemporaryDirectory("ttunlov-cmd-typecheck-globals-", async (workDirectory) => {
      const cases: readonly (readonly [string, string])[] = [
        ["window.ts", "void window;\n"],
        ["document.ts", "void document;\n"],
        ["process.ts", "void process.env;\n"],
        ["buffer.ts", 'void Buffer.from("hi");\n'],
        ["sab.ts", "void new SharedArrayBuffer(8);\n"],
        ["atomics.ts", "void Atomics.isLockFree(4);\n"],
        ["wasm.ts", "void WebAssembly.validate(new Uint8Array());\n"],
        ["xhr.ts", "void new XMLHttpRequest();\n"],
        ["idb.ts", "void indexedDB;\n"],
      ];

      await Promise.all(
        cases.map(([fileName, source]) => writeText(join(workDirectory, fileName), source)),
      );

      const outputs = await Promise.all(
        cases.map(([fileName]) =>
          runTtunlov(["typecheck", fileName], { workingDirectory: workDirectory }),
        ),
      );

      for (const output of outputs) {
        expect(output.success).toBe(false);
        expect(output.stderrText()).toContain("type-checking failed");
      }
    });
  });

  test("excludes matching files, directories, and globs via --exclude and ttunlov.toml", async () => {
    await withTemporaryDirectory("ttunlov-cmd-typecheck-exclude-", async (workDirectory) => {
      await createDirectory(join(workDirectory, "src/generated"), { recursive: true });
      await Promise.all([
        writeText(join(workDirectory, "src/valid.ts"), "export const ok: number = 1;\n"),
        writeText(join(workDirectory, "src/broken.ts"), 'export const bad: number = "nope";\n'),
        writeText(
          join(workDirectory, "src/generated/out.ts"),
          'export const genBad: number = "nope";\n',
        ),
        writeText(
          join(workDirectory, "src/extra.gen.ts"),
          'export const globBad: number = "nope";\n',
        ),
      ]);

      const excludedOutput = await runTtunlov(
        [
          "typecheck",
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
        '[typecheck]\nexclude = ["src/broken.ts", "src/generated", "**/*.gen.ts"]\n',
      );
      const tomlExcludedOutput = await runTtunlov(["typecheck"], {
        workingDirectory: workDirectory,
      });
      expect(tomlExcludedOutput.success).toBe(true);
    });
  });
});
