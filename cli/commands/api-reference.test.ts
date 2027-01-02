import { ensureDirectory, exists, readText, writeText } from "ttunlov:io/filesystem";
import { join } from "ttunlov:platform/path";
import { assertArray, assertPlainRecord } from "ttunlov:test/asserts";
import { expect } from "ttunlov:test/expect";
import { describe, test } from "ttunlov:test/runner";

import { parseJSONRecord, runTtunlov, withTemporaryDirectory } from "../testing/helpers.ts";

describe("cli api-reference", () => {
  test("generates HTML, Markdown, and JSON outputs and skips test files", async () => {
    await withTemporaryDirectory("ttunlov-cmd-apiref-", async (workDirectory) => {
      const sourceDirectory = join(workDirectory, "src");
      await ensureDirectory(sourceDirectory);
      await writeText(
        join(sourceDirectory, "math.ts"),
        [
          "/** Adds two numbers. */",
          "export function addNumbers(left: number, right: number): number {",
          "  return left + right;",
          "}",
          "/** @internal */",
          "export function secretMathHelper(): number {",
          "  return 42;",
          "}",
          "",
        ].join("\n"),
      );
      await writeText(
        join(sourceDirectory, "internal-utils.ts"),
        [
          "/**",
          " * Internal module.",
          " *",
          " * @module",
          " * @internal",
          " */",
          "export function hiddenModuleHelper(): number {",
          "  return 1;",
          "}",
          "",
        ].join("\n"),
      );
      await writeText(
        join(sourceDirectory, "math.test.ts"),
        "export function ignoredTestHelper(): number {\n  return 0;\n}\n",
      );

      const htmlDirectory = join(workDirectory, "out-html");
      const markdownDirectory = join(workDirectory, "out-md");
      const jsonFile = join(workDirectory, "nested/out.json");

      const [htmlOutput, markdownOutput, jsonOutput] = await Promise.all([
        runTtunlov(["api-reference", "--output-directory", htmlDirectory], {
          workingDirectory: sourceDirectory,
        }),
        runTtunlov(
          ["api-reference", "--output-format", "markdown", "--output-directory", markdownDirectory],
          { workingDirectory: sourceDirectory },
        ),
        runTtunlov(["api-reference", "--output-format", "json", "--output-file", jsonFile], {
          workingDirectory: sourceDirectory,
        }),
      ]);

      expect(htmlOutput.success).toBe(true);
      expect(markdownOutput.success).toBe(true);
      expect(jsonOutput.success).toBe(true);

      const [indexHTML, moduleHTML, highlightCSS] = await Promise.all([
        readText(join(htmlDirectory, "index.html")),
        readText(join(htmlDirectory, "math.html")),
        readText(join(htmlDirectory, "assets/highlight.css")),
      ]);
      expect(indexHTML).toContain('id="__ttunlov_rpc__"');
      expect(indexHTML).toContain("/__ttunlov_rpc");
      expect(indexHTML).toContain("addNumbers");
      expect(indexHTML).not.toContain("assets/search.js");
      expect(indexHTML).not.toContain("secretMathHelper");
      expect(indexHTML).not.toContain("hiddenModuleHelper");
      expect(indexHTML).not.toContain("ignoredTestHelper");
      expect(moduleHTML).toContain('id="__ttunlov_rpc__"');
      expect(moduleHTML).toContain("addNumbers");
      expect(moduleHTML).not.toContain("secretMathHelper");
      expect(highlightCSS).toContain(".hl-");
      expect(await exists(join(htmlDirectory, "assets/search.js"))).toBe(false);
      expect(await exists(join(htmlDirectory, "__ttunlov_rpc"))).toBe(true);
      expect(await exists(join(htmlDirectory, "internal-utils.html"))).toBe(false);
      expect(await exists(join(htmlDirectory, "math.test.html"))).toBe(false);

      const [indexMarkdown, moduleMarkdown] = await Promise.all([
        readText(join(markdownDirectory, "index.md")),
        readText(join(markdownDirectory, "math.md")),
      ]);
      expect(indexMarkdown).toContain("# API Reference");
      expect(indexMarkdown).toContain("math.ts");
      expect(moduleMarkdown).toContain("addNumbers");

      const payload = parseJSONRecord(await readText(jsonFile));
      expect(payload["schema_version"]).toBe(1);
      expect(payload["generated_by"]).toBe("ttunlov");
      const modules = payload["modules"];
      assertArray(modules, "Expected modules array");
      expect(
        modules.map((entry: unknown) => {
          assertPlainRecord(entry);
          return entry["path"];
        }),
      ).toEqual(["math.ts"]);
    });
  });

  test("applies ttunlov.toml defaults and lets CLI options override them", async () => {
    await withTemporaryDirectory("ttunlov-cmd-apiref-toml-", async (workDirectory) => {
      await writeText(join(workDirectory, "widget.ts"), "export const widgetVersion = 1;\n");
      await writeText(
        join(workDirectory, "ttunlov.toml"),
        [
          "[api_reference]",
          'output_format = "markdown"',
          'output_directory = "docs/from-toml"',
        ].join("\n"),
      );

      const [defaultOutput, overrideOutput] = await Promise.all([
        runTtunlov(["api-reference"], { workingDirectory: workDirectory }),
        runTtunlov(["api-reference", "--output-directory", "docs/from-cli"], {
          workingDirectory: workDirectory,
        }),
      ]);

      expect(defaultOutput.success).toBe(true);
      expect(overrideOutput.success).toBe(true);
      expect(await exists(join(workDirectory, "docs/from-toml/index.md"))).toBe(true);
      expect(await exists(join(workDirectory, "docs/from-cli/index.md"))).toBe(true);
    });
  });

  test("rejects incompatible format and destination combinations", async () => {
    await withTemporaryDirectory("ttunlov-cmd-apiref-invalid-", async (workDirectory) => {
      await writeText(join(workDirectory, "lib.ts"), "export const ready = true;\n");

      const [jsonWithDirectory, htmlWithFile] = await Promise.all([
        runTtunlov(["api-reference", "--output-format", "json", "--output-directory", "out"], {
          workingDirectory: workDirectory,
        }),
        runTtunlov(["api-reference", "--output-format", "html", "--output-file", "out.html"], {
          workingDirectory: workDirectory,
        }),
      ]);

      expect(jsonWithDirectory.success).toBe(false);
      expect(jsonWithDirectory.stderrText()).toContain(
        "--output-directory cannot be used with --output-format json",
      );
      expect(htmlWithFile.success).toBe(false);
      expect(htmlWithFile.stderrText()).toContain(
        "--output-file cannot be used with --output-format html",
      );
    });
  });

  test("resolves barrel re-exports from @internal submodules into full symbol docs", async () => {
    await withTemporaryDirectory("ttunlov-cmd-apiref-reexport-", async (workDirectory) => {
      await writeText(
        join(workDirectory, "_impl.ts"),
        [
          "/**",
          " * Internal implementation.",
          " *",
          " * @module",
          " * @internal",
          " */",
          "/** Formats a greeting message. */",
          "export function greet(name: string): string {",
          "  return `Hello, ${name}!`;",
          "}",
          "",
        ].join("\n"),
      );
      await writeText(
        join(workDirectory, "public.ts"),
        [
          "/**",
          " * Public facade module.",
          " *",
          " * @module",
          " */",
          'export { greet } from "./_impl";',
          "",
        ].join("\n"),
      );

      const jsonFile = join(workDirectory, "api.json");
      const output = await runTtunlov(
        ["api-reference", "--output-format", "json", "--output-file", jsonFile],
        { workingDirectory: workDirectory },
      );
      expect(output.success).toBe(true);

      const payload = parseJSONRecord(await readText(jsonFile));
      const modules = payload["modules"];
      assertArray(modules, "Expected modules array");
      expect(
        modules.map((entry: unknown) => {
          assertPlainRecord(entry);
          return entry["path"];
        }),
      ).toEqual(["public.ts"]);
      const firstModule: unknown = modules[0];
      assertPlainRecord(firstModule);
      const symbols = firstModule["symbols"];
      assertArray(symbols, "Expected module symbols array");
      expect(symbols).toHaveLength(1);
      const greetSymbol: unknown = symbols[0];
      assertPlainRecord(greetSymbol, "Expected symbol record");
      expect(greetSymbol["name"]).toBe("greet");
      expect(greetSymbol["kind"]).toBe("function");
      expect(greetSymbol["returnType"]).toBe("string");
      const parameters = greetSymbol["parameters"];
      assertArray(parameters, "Expected symbol parameters array");
      expect(
        parameters.map((parameter: unknown) => {
          assertPlainRecord(parameter);
          return parameter["name"];
        }),
      ).toEqual(["name"]);
      const docs = greetSymbol["docs"];
      assertPlainRecord(docs);
      expect(docs["summary"]).toBe("Formats a greeting message.");
    });
  });

  test("creates deeply nested output directories and fails cleanly when blocked by a file", async () => {
    await withTemporaryDirectory("ttunlov-cmd-apiref-dirs-", async (workDirectory) => {
      await writeText(join(workDirectory, "sample.ts"), "export const sampleValue = 1;\n");

      const nestedJSONFile = join(workDirectory, "deeply/nested/json/ref.json");
      const nestedDocsDirectory = join(workDirectory, "deeply/nested/docs/html");
      const nestedMarkdownDirectory = join(workDirectory, "deeply/nested/docs/md");

      const [jsonOutput, htmlOutput, markdownOutput] = await Promise.all([
        runTtunlov(["api-reference", "--output-format", "json", "--output-file", nestedJSONFile], {
          workingDirectory: workDirectory,
        }),
        runTtunlov(["api-reference", "--output-directory", nestedDocsDirectory], {
          workingDirectory: workDirectory,
        }),
        runTtunlov(
          [
            "api-reference",
            "--output-format",
            "markdown",
            "--output-directory",
            nestedMarkdownDirectory,
          ],
          { workingDirectory: workDirectory },
        ),
      ]);

      expect(jsonOutput.success).toBe(true);
      expect(htmlOutput.success).toBe(true);
      expect(markdownOutput.success).toBe(true);
      expect(await exists(nestedJSONFile)).toBe(true);
      expect(await exists(join(nestedDocsDirectory, "index.html"))).toBe(true);
      expect(await exists(join(nestedMarkdownDirectory, "index.md"))).toBe(true);

      const blockingFile = join(workDirectory, "blocking-file");
      await writeText(blockingFile, "not a directory\n");

      const [blockedJSON, blockedDirectory, blockedDirectoryParent] = await Promise.all([
        runTtunlov(
          [
            "api-reference",
            "--output-format",
            "json",
            "--output-file",
            join(blockingFile, "sub/ref.json"),
          ],
          { workingDirectory: workDirectory },
        ),
        runTtunlov(["api-reference", "--output-directory", blockingFile], {
          workingDirectory: workDirectory,
        }),
        runTtunlov(["api-reference", "--output-directory", join(blockingFile, "docs")], {
          workingDirectory: workDirectory,
        }),
      ]);

      expect(blockedJSON.success).toBe(false);
      expect(blockedJSON.stderrText()).toContain("Failed to create directory");
      expect(blockedDirectory.success).toBe(false);
      expect(blockedDirectory.stderrText()).toContain("Path exists and is not a directory");
      expect(blockedDirectoryParent.success).toBe(false);
      expect(blockedDirectoryParent.stderrText()).toContain("Failed to create directory");
    });
  });
});
