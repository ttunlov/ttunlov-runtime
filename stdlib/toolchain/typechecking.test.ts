/**
 * In-process tests for `ttunlov:toolchain/typechecking`.
 */
import type { TypeCheckLanguage } from "ttunlov:toolchain/typechecking";
import { createTemporaryDirectory, exists, writeText } from "ttunlov:io/filesystem";
import { join } from "ttunlov:platform/path";
import { assertRejects } from "ttunlov:test/asserts";
import { expect } from "ttunlov:test/expect";
import { describe, test } from "ttunlov:test/runner";
import { LANGUAGES } from "ttunlov:toolchain/languages";
import { createProjectDirectories } from "ttunlov:toolchain/pathing";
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
  test("exposes bound project and shouldUseCache toggle", () => {
    const project = createProjectDirectories(".");
    const checkerWithCache = createTypeChecker({ project });
    expect(checkerWithCache.project).toBe(project);
    expect(checkerWithCache.shouldUseCache).toBe(true);

    const checkerWithoutCache = createTypeChecker({ project, shouldUseCache: false });
    expect(checkerWithoutCache.shouldUseCache).toBe(false);
  });

  test("validates entryPaths and returns empty diagnostics for an empty array", async () => {
    const checker = createTypeChecker({ project: createProjectDirectories(".") });
    expect(await checker.check([])).toEqual([]);

    await assertRejects(
      // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- intentional invalid-type input for runtime validation test
      () => checker.check("src/mod.ts" as unknown as readonly string[]),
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
    const project = createProjectDirectories(temporaryDirectory.path);
    const cleanEntryPath = join(temporaryDirectory.path, "clean.ts");
    const brokenEntryPath = join(temporaryDirectory.path, "broken.ts");

    await writeText(cleanEntryPath, "export const count: number = 42;\n");
    await writeText(brokenEntryPath, 'export const count: number = "not-a-number";\n');

    const checker = createTypeChecker({ project });

    const cleanDiagnostics = await checker.check(["clean.ts"]);
    expect(cleanDiagnostics).toEqual([]);
    expect(await exists(project.cache.typecheckBuildInfo)).toBe(true);

    const brokenDiagnostics = await checker.check(["broken.ts"]);
    expect(brokenDiagnostics.length).toBeGreaterThan(0);
    expect(typeof brokenDiagnostics[0]?.message).toBe("string");
    expect(brokenDiagnostics[0]?.message.length).toBeGreaterThan(0);
  });

  test("rejects with TypeCheckError when projectRoot does not exist", async () => {
    const checker = createTypeChecker({
      project: createProjectDirectories("/nonexistent/ttunlov-typecheck-project-root"),
    });

    await assertRejects(() => checker.check(["src/mod.ts"]), TypeCheckError);
  });
});

describe("TypeChecker.checkAndLint", () => {
  test("returns both type diagnostics and type-aware lint diagnostics in one pass", async () => {
    await using temporaryDirectory = await createTemporaryDirectory({
      prefix: "ttunlov-typecheck-lint-",
    });
    const project = createProjectDirectories(temporaryDirectory.path);
    await writeText(join(temporaryDirectory.path, "clean.ts"), "export const total: number = 7;\n");
    await writeText(
      join(temporaryDirectory.path, "issues.ts"),
      [
        "async function loadValue(): Promise<number> {",
        "  return 1;",
        "}",
        "export async function run(): Promise<void> {",
        "  loadValue();",
        '  const wrong: number = "oops";',
        "  void wrong;",
        "}",
        "",
      ].join("\n"),
    );

    const checker = createTypeChecker({ project });
    expect(await checker.checkAndLint([])).toEqual({
      typeDiagnostics: [],
      lintDiagnostics: [],
    });

    const cleanResult = await checker.checkAndLint(["clean.ts"]);
    expect(cleanResult).toEqual({
      typeDiagnostics: [],
      lintDiagnostics: [],
    });

    const issueResult = await checker.checkAndLint(["issues.ts"]);
    expect(issueResult.typeDiagnostics.some((item) => item.code === "TS2322")).toBe(true);
    expect(
      issueResult.lintDiagnostics.some(
        (item) => item.ruleCode === "typescript/no-floating-promises",
      ),
    ).toBe(true);
  });
});
