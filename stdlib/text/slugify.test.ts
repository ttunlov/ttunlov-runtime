import { expect } from "ttunlov:test/expect";
import { describe, test } from "ttunlov:test/runner";
import { slugify } from "ttunlov:text/slugify";

describe("slugify", () => {
  test("converts ASCII text, punctuation, and whitespace into lowercase slugs", () => {
    expect(slugify("Hello, World!")).toBe("hello-world");
    expect(slugify("  Multiple   Spaces---and__Symbols  ")).toBe("multiple-spaces-and-symbols");
    expect(slugify("API v2.0 Release")).toBe("api-v2-0-release");
    expect(slugify("My Test String!!!1!1")).toBe("my-test-string-1-1");
    expect(slugify("test\nit   now!")).toBe("test-it-now");
    expect(slugify("  --test_-_cool")).toBe("test-cool");
    expect(slugify("You & Me")).toBe("you-me");
    expect(slugify("user@example.com")).toBe("user-example-com");
  });

  test("transliterates Latin diacritics to ASCII", () => {
    expect(slugify("Café & Crème Brûlée!")).toBe("cafe-creme-brulee");
    expect(slugify("Über Straße")).toBe("uber-strasse");
    expect(slugify("Æúű--cool?")).toBe("aeuu-cool");
  });

  test("transliterates CJK characters to ASCII", () => {
    expect(slugify("日本語テスト")).toBe("ri-ben-yu-tesuto");
  });

  test("transliterates Cyrillic and Greek scripts to ASCII", () => {
    expect(slugify("Привет мир")).toBe("privet-mir");
    expect(slugify("Ελληνικά")).toBe("ellenika");
  });

  test("handles emoji and symbol boundaries without leading or trailing hyphens", () => {
    expect(slugify("Launch 🚀 Today!")).toBe("launch-rocket-today");
    expect(slugify("alpha ★ beta")).toBe("alpha-beta");
  });

  test("returns empty string for empty or punctuation-only input", () => {
    expect(slugify("")).toBe("");
    expect(slugify("!!! ???")).toBe("");
    expect(slugify("   \t\n  ")).toBe("");
  });
});
