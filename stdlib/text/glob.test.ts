import { assertThrows } from "ttunlov:test/asserts";
import { expect } from "ttunlov:test/expect";
import { describe, test } from "ttunlov:test/runner";
import { createGlobMatcher, hasGlobSyntax, test as matchGlob } from "ttunlov:text/glob";

describe("hasGlobSyntax", () => {
  test("detects glob metacharacters", () => {
    expect(hasGlobSyntax("src/**/*.ts")).toBe(true);
    expect(hasGlobSyntax("file?.txt")).toBe(true);
    expect(hasGlobSyntax("[a-z].js")).toBe(true);
    expect(hasGlobSyntax("{ts,js}")).toBe(true);
  });

  test("returns false for literal paths", () => {
    expect(hasGlobSyntax("src/mod.ts")).toBe(false);
    expect(hasGlobSyntax("")).toBe(false);
    expect(hasGlobSyntax("a/b/c.d.e")).toBe(false);
  });
});

describe("glob test()", () => {
  test("matches single star and question mark respecting literalSeparator default", () => {
    expect(matchGlob("*.ts", "mod.ts")).toBe(true);
    expect(matchGlob("*.ts", "src/mod.ts")).toBe(false);
    expect(matchGlob("*.ts", "src/mod.ts", { literalSeparator: false })).toBe(true);

    expect(matchGlob("a?c", "abc")).toBe(true);
    expect(matchGlob("a?c", "a/c")).toBe(false);
    expect(matchGlob("a?c", "a/c", { literalSeparator: false })).toBe(true);
  });

  test("matches doublestar across zero or more path segments", () => {
    expect(matchGlob("src/**/*.ts", "src/mod.ts")).toBe(true);
    expect(matchGlob("src/**/*.ts", "src/app/sub/mod.ts")).toBe(true);
    expect(matchGlob("src/**/*.ts", "src/mod.js")).toBe(false);
    expect(matchGlob("**/README.md", "README.md")).toBe(true);
    expect(matchGlob("**/README.md", "docs/README.md")).toBe(true);
  });

  test("supports character classes and negated classes", () => {
    expect(matchGlob("file[0-9].txt", "file4.txt")).toBe(true);
    expect(matchGlob("file[0-9].txt", "filea.txt")).toBe(false);
    expect(matchGlob("file[!0-9].txt", "filea.txt")).toBe(true);
    expect(matchGlob("file[!0-9].txt", "file4.txt")).toBe(false);
    expect(matchGlob("file[^0-9].txt", "file/.txt")).toBe(false);
    expect(matchGlob("file[^0-9].txt", "file/.txt", { literalSeparator: false })).toBe(true);
  });

  test("supports brace alternations and case-insensitive matching", () => {
    expect(matchGlob("src/**/*.{ts,svelte}", "src/App.svelte")).toBe(true);
    expect(matchGlob("src/**/*.{ts,svelte}", "src/mod.ts")).toBe(true);
    expect(matchGlob("src/**/*.{ts,svelte}", "src/style.css")).toBe(false);

    expect(matchGlob("README.md", "readme.md")).toBe(false);
    expect(matchGlob("README.md", "readme.md", { caseInsensitive: true })).toBe(true);
  });

  test("escapes regex metacharacters and backslash escapes", () => {
    expect(matchGlob("a.b+c(1).ts", "a.b+c(1).ts")).toBe(true);
    expect(matchGlob("a.b+c(1).ts", "axb+c(1).ts")).toBe(false);
    expect(matchGlob("a\\[b\\].ts", "a[b].ts")).toBe(true);
    expect(matchGlob("a\\[b\\].ts", "ab.ts")).toBe(false);
    expect(matchGlob("a\\{b,c\\}.ts", "a{b,c}.ts")).toBe(true);
    expect(matchGlob("a\\{b,c\\}.ts", "ab.ts")).toBe(false);
  });

  test("throws SyntaxError for invalid glob patterns", () => {
    assertThrows(() => {
      matchGlob("[abc", "a");
    }, SyntaxError);
    assertThrows(() => {
      matchGlob("{a,b", "a");
    }, SyntaxError);
    assertThrows(() => {
      matchGlob("a}b", "ab");
    }, SyntaxError);
  });
});

describe("createGlobMatcher", () => {
  test("supports test, matches, filter, metadata, and disposal", () => {
    const matcher = createGlobMatcher(["src/**/*.ts", "**/*.test.ts"], {
      caseInsensitive: false,
      literalSeparator: true,
    });
    expect(Object.prototype.toString.call(matcher)).toBe("[object GlobMatcher]");
    expect(matcher.patterns).toEqual(["src/**/*.ts", "**/*.test.ts"]);
    expect(matcher.caseInsensitive).toBe(false);
    expect(matcher.literalSeparator).toBe(true);
    expect(matcher.disposed).toBe(false);

    expect(matcher.test("src/mod.ts")).toBe(true);
    expect(matcher.test("README.md")).toBe(false);
    expect(matcher.matches("src/app.test.ts")).toEqual([0, 1]);
    expect(matcher.matches("src/app.ts")).toEqual([0]);
    expect(matcher.matches("docs/guide.md")).toEqual([]);
    expect(matcher.filter(["src/a.ts", "README.md", "tests/b.test.ts"])).toEqual([
      "src/a.ts",
      "tests/b.test.ts",
    ]);

    matcher[Symbol.dispose]();
    expect(matcher.disposed).toBe(true);
    matcher[Symbol.dispose]();
    assertThrows(() => {
      matcher.test("src/a.ts");
    }, TypeError);
    assertThrows(() => {
      matcher.matches("src/a.ts");
    }, TypeError);
    assertThrows(() => {
      matcher.filter(["src/a.ts"]);
    }, TypeError);
  });
});
