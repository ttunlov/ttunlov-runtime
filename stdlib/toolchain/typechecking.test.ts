/**
 * In-process tests for `ttunlov:toolchain/typechecking`.
 */
import type { TypeCheckLanguage } from "ttunlov:toolchain/typechecking";
import { createTemporaryDirectory, exists, writeText } from "ttunlov:io/filesystem";
import { join } from "ttunlov:platform/path";
import { assertRejects, assertThrows, expect } from "ttunlov:test/expect";
import { describe, test } from "ttunlov:test/runner";
import { LANGUAGES } from "ttunlov:toolchain/languages";
import {
  createTypeChecker,
  isTypeCheckLanguage,
  TypeCheckError,
} from "ttunlov:toolchain/typechecking";

describe("TypeCheckError", () => {
  test("preserves Error inheritance, name, message, code, and cause", () => {
    const cause = new Error("missing file");
    const error = new TypeCheckError("project setup failed", { code: "IOError", cause });

    expect(error instanceof Error).toBe(true);
    expect(error instanceof TypeCheckError).toBe(true);
    expect(error.name).toBe("TypeCheckError");
    expect(error.message).toBe("project setup failed");
    expect(error.code).toBe("IOError");
    expect(error.cause).toBe(cause);
  });
});

describe("isTypeCheckLanguage", () => {
  test("accepts TypeScript, TSX, and Svelte and rejects other languages", () => {
    const supported: readonly TypeCheckLanguage[] = [
      LANGUAGES.typescript,
      LANGUAGES.tsx,
      LANGUAGES.svelte,
    ];
    const unsupported = [
      LANGUAGES.javascript,
      LANGUAGES.jsx,
      LANGUAGES.css,
      LANGUAGES.scss,
      LANGUAGES.less,
      LANGUAGES.json,
      LANGUAGES.jsonc,
      LANGUAGES.json5,
      LANGUAGES.toml,
    ] as const;

    for (const language of supported) {
      expect(isTypeCheckLanguage(language)).toBe(true);
    }
    for (const language of unsupported) {
      expect(isTypeCheckLanguage(language)).toBe(false);
    }
  });
});

describe("createTypeChecker validation", () => {
  test("exposes bound projectRoot and optional buildInfoPath", () => {
    const checkerWithoutCache = createTypeChecker({ projectRoot: "." });
    expect(checkerWithoutCache.projectRoot).toBe(".");
    expect(checkerWithoutCache.buildInfoPath).toBeUndefined();

    const checkerWithCache = createTypeChecker({
      projectRoot: ".",
      buildInfoPath: ".ttunlov/cache/typecheck.tsbuildinfo",
    });
    expect(checkerWithCache.buildInfoPath).toBe(".ttunlov/cache/typecheck.tsbuildinfo");
  });

  test("throws TypeError on empty or invalid factory options", () => {
    assertThrows(() => createTypeChecker({ projectRoot: "" }), TypeError);
    assertThrows(() => createTypeChecker({ projectRoot: "   " }), TypeError);
    assertThrows(() => createTypeChecker({ projectRoot: ".", buildInfoPath: "  " }), TypeError);
  });

  test("validates entryPaths and returns empty diagnostics for an empty array", async () => {
    const checker = createTypeChecker({ projectRoot: "." });
    expect(await checker.check([])).toEqual([]);

    await assertRejects(
      () => checker.check("src/main.ts" as unknown as readonly string[]),
      TypeError,
    );
    await assertRejects(() => checker.check([""]), TypeError);
    await assertRejects(() => checker.check(["   "]), TypeError);
  });
});

describe("TypeChecker.check", () => {
  test("passes clean TypeScript modules and reports type errors on invalid code", async () => {
    await using temporaryDirectory = await createTemporaryDirectory({
      prefix: "ttunlov-typecheck-",
    });
    const cleanEntryPath = join(temporaryDirectory.path, "clean.ts");
    const brokenEntryPath = join(temporaryDirectory.path, "broken.ts");
    const buildInfoPath = join(temporaryDirectory.path, "cache.tsbuildinfo");

    await writeText(cleanEntryPath, "export const count: number = 42;\n");
    await writeText(brokenEntryPath, 'export const count: number = "not-a-number";\n');

    const checker = createTypeChecker({
      projectRoot: temporaryDirectory.path,
      buildInfoPath,
    });

    const cleanDiagnostics = await checker.check(["clean.ts"]);
    expect(cleanDiagnostics).toEqual([]);
    expect(await exists(buildInfoPath)).toBe(true);

    const brokenDiagnostics = await checker.check(["broken.ts"]);
    expect(brokenDiagnostics.length).toBeGreaterThan(0);
    expect(typeof brokenDiagnostics[0]?.message).toBe("string");
    expect(brokenDiagnostics[0]?.message.length).toBeGreaterThan(0);
  });

  test("rejects with TypeCheckError when projectRoot does not exist", async () => {
    const checker = createTypeChecker({
      projectRoot: "/nonexistent/ttunlov-typecheck-project-root",
    });

    await assertRejects(() => checker.check(["src/main.ts"]), TypeCheckError);
  });
});
