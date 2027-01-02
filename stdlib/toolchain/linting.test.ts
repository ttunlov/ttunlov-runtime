/**
 * In-process tests for `ttunlov:toolchain/linting`.
 */
import type { LintLanguage } from "ttunlov:toolchain/linting";
import { assertThrows, expect } from "ttunlov:test/expect";
import { describe, test } from "ttunlov:test/runner";
import { LANGUAGES } from "ttunlov:toolchain/languages";
import { isLintLanguage, lint, LintError } from "ttunlov:toolchain/linting";

describe("LintError", () => {
  test("preserves Error inheritance, name, message, and cause", () => {
    const cause = new Error("engine fault");
    const error = new LintError("lint failed", { cause });

    expect(error instanceof Error).toBe(true);
    expect(error instanceof LintError).toBe(true);
    expect(error.name).toBe("LintError");
    expect(error.message).toBe("lint failed");
    expect(error.cause).toBe(cause);
  });
});

describe("isLintLanguage", () => {
  test("accepts supported LintLanguage values and rejects non-code languages", () => {
    const supported: readonly LintLanguage[] = [
      LANGUAGES.javascript,
      LANGUAGES.jsx,
      LANGUAGES.typescript,
      LANGUAGES.tsx,
      LANGUAGES.svelte,
    ];
    const unsupported = [
      LANGUAGES.css,
      LANGUAGES.scss,
      LANGUAGES.less,
      LANGUAGES.json,
      LANGUAGES.jsonc,
      LANGUAGES.json5,
      LANGUAGES.toml,
    ] as const;

    for (const language of supported) {
      expect(isLintLanguage(language)).toBe(true);
    }
    for (const language of unsupported) {
      expect(isLintLanguage(language)).toBe(false);
    }
  });
});

describe("lint", () => {
  test("returns no diagnostics for clean TypeScript and JavaScript code", () => {
    expect(lint("export const answer: number = 42;\n", LANGUAGES.typescript)).toEqual([]);
    expect(lint("export const answer = 42;\n", LANGUAGES.javascript)).toEqual([]);
  });

  test("reports structured diagnostics for rule violations", () => {
    const diagnostics = lint("export const flag = 1 == 2;\n", LANGUAGES.typescript);
    expect(diagnostics.length).toBeGreaterThan(0);

    const first = diagnostics[0];
    expect(first).toBeDefined();
    expect(first?.line).toBe(1);
    expect(first?.column).toBeGreaterThan(0);
    expect(typeof first?.ruleCode).toBe("string");
    expect(first?.ruleCode.length).toBeGreaterThan(0);
    expect(typeof first?.message).toBe("string");
    expect(first?.message.length).toBeGreaterThan(0);
  });

  test("lints JSX, TSX, and Svelte sources", () => {
    const jsxDiagnostics = lint("export const view = <div>ok</div>;\n", LANGUAGES.jsx);
    expect(Array.isArray(jsxDiagnostics)).toBe(true);

    const tsxDiagnostics = lint(
      "export const view = (text: string) => <span>{text}</span>;\n",
      LANGUAGES.tsx,
    );
    expect(Array.isArray(tsxDiagnostics)).toBe(true);

    const svelteClean = lint(
      '<script lang="ts">\n  export const label = "hello";\n</script>\n<p>{label}</p>\n',
      LANGUAGES.svelte,
    );
    expect(Array.isArray(svelteClean)).toBe(true);
  });

  test("throws TypeError on unsupported languages", () => {
    assertThrows(
      // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- intentional invalid-type input for runtime validation test
      () => lint("body { color: red; }", LANGUAGES.css as unknown as LintLanguage),
      TypeError,
    );
  });
});
