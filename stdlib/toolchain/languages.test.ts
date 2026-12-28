/**
 * In-process tests for `ttunlov:toolchain/languages`.
 */
import type { Language } from "ttunlov:toolchain/languages";
import { expect } from "ttunlov:test/expect";
import { describe, test } from "ttunlov:test/runner";
import { detectLanguageFromExtension, LANGUAGES } from "ttunlov:toolchain/languages";

describe("LANGUAGES", () => {
  test("exposes all canonical language identifiers", () => {
    const expectedEntries: readonly (readonly [string, Language])[] = [
      ["javascript", "javascript"],
      ["jsx", "jsx"],
      ["typescript", "typescript"],
      ["tsx", "tsx"],
      ["svelte", "svelte"],
      ["css", "css"],
      ["scss", "scss"],
      ["less", "less"],
      ["json", "json"],
      ["jsonc", "jsonc"],
      ["json5", "json5"],
      ["toml", "toml"],
    ];

    expect(Object.keys(LANGUAGES).length).toBe(expectedEntries.length);
    for (const [key, value] of expectedEntries) {
      expect(LANGUAGES[key as keyof typeof LANGUAGES]).toBe(value);
    }
  });
});

describe("detectLanguageFromExtension", () => {
  test("maps all recognized JavaScript and TypeScript extensions", () => {
    expect(detectLanguageFromExtension("index.js")).toBe(LANGUAGES.javascript);
    expect(detectLanguageFromExtension("module.mjs")).toBe(LANGUAGES.javascript);
    expect(detectLanguageFromExtension("legacy.cjs")).toBe(LANGUAGES.javascript);
    expect(detectLanguageFromExtension("component.jsx")).toBe(LANGUAGES.jsx);
    expect(detectLanguageFromExtension("src/main.ts")).toBe(LANGUAGES.typescript);
    expect(detectLanguageFromExtension("src/worker.mts")).toBe(LANGUAGES.typescript);
    expect(detectLanguageFromExtension("src/config.cts")).toBe(LANGUAGES.typescript);
    expect(detectLanguageFromExtension("src/App.tsx")).toBe(LANGUAGES.tsx);
  });

  test("maps Svelte, stylesheet, JSON, and TOML extensions", () => {
    expect(detectLanguageFromExtension("src/App.svelte")).toBe(LANGUAGES.svelte);
    expect(detectLanguageFromExtension("styles/main.css")).toBe(LANGUAGES.css);
    expect(detectLanguageFromExtension("styles/theme.scss")).toBe(LANGUAGES.scss);
    expect(detectLanguageFromExtension("styles/legacy.less")).toBe(LANGUAGES.less);
    expect(detectLanguageFromExtension("importmap.json")).toBe(LANGUAGES.json);
    expect(detectLanguageFromExtension("settings.jsonc")).toBe(LANGUAGES.jsonc);
    expect(detectLanguageFromExtension("manifest.json5")).toBe(LANGUAGES.json5);
    expect(detectLanguageFromExtension("ttunlov.toml")).toBe(LANGUAGES.toml);
  });

  test("handles uppercase and mixed-case extensions", () => {
    expect(detectLanguageFromExtension("SRC/MAIN.TS")).toBe(LANGUAGES.typescript);
    expect(detectLanguageFromExtension("src/App.Svelte")).toBe(LANGUAGES.svelte);
    expect(detectLanguageFromExtension("CONFIG.JSON5")).toBe(LANGUAGES.json5);
    expect(detectLanguageFromExtension("Project.TOML")).toBe(LANGUAGES.toml);
  });

  test("handles declaration files and multi-dot filenames", () => {
    expect(detectLanguageFromExtension("types/global.d.ts")).toBe(LANGUAGES.typescript);
    expect(detectLanguageFromExtension("archive.backup.js")).toBe(LANGUAGES.javascript);
    expect(detectLanguageFromExtension("config.local.json")).toBe(LANGUAGES.json);
  });

  test("returns undefined for unrecognized or missing extensions", () => {
    expect(detectLanguageFromExtension("README.md")).toBeUndefined();
    expect(detectLanguageFromExtension("Makefile")).toBeUndefined();
    expect(detectLanguageFromExtension("src/native.rs")).toBeUndefined();
    expect(detectLanguageFromExtension("src/file.")).toBeUndefined();
    expect(detectLanguageFromExtension("")).toBeUndefined();
    expect(detectLanguageFromExtension(".gitignore")).toBeUndefined();
  });
});
