import { assertThrows } from "ttunlov:test/asserts";
import { expect } from "ttunlov:test/expect";
import { describe, test } from "ttunlov:test/runner";
import { hasANSI, strip } from "ttunlov:text/ansi";
import {
  createHighlighter,
  getThemeCSS,
  HighlightError,
  listLanguages,
  listThemes,
  renderANSI,
  renderHTML,
  tokenize,
} from "ttunlov:text/highlight";

describe("listLanguages and listThemes", () => {
  test("returns non-empty lists containing known languages and themes", () => {
    const languages = listLanguages();
    expect(languages.length).toBeGreaterThan(0);
    const hasJavaScriptOrTypeScript = languages.some(
      (entry) => entry.extensions.includes("js") || entry.extensions.includes("ts"),
    );
    expect(hasJavaScriptOrTypeScript).toBe(true);

    const themes = listThemes();
    expect(themes.length).toBeGreaterThan(0);
    expect(themes).toContain("OneHalfDark");
  });
});

describe("renderHTML, renderANSI, tokenize, and getThemeCSS", () => {
  test("renders HTML with inline styles and with classPrefix", () => {
    const inlineHTML = renderHTML("const count = 42;", "js");
    expect(inlineHTML).toContain("<pre");
    expect(inlineHTML).toContain("const");

    const classedHTML = renderHTML("const count = 42;", "js", {
      theme: "OneHalfDark",
      classPrefix: "hl-",
    });
    expect(classedHTML).toContain('class="hl-');
  });

  test("renders ANSI output preserving source text", () => {
    const ansi = renderANSI("fn main() {}", "rust", { theme: "OneHalfDark" });
    expect(hasANSI(ansi)).toBe(true);
    expect(strip(ansi)).toContain("fn main() {}");

    const withBackground = renderANSI("fn main() {}", "rust", {
      theme: "OneHalfDark",
      includeBackground: true,
    });
    expect(hasANSI(withBackground)).toBe(true);
  });

  test("tokenizes source code into lines of styled tokens", () => {
    const lines = tokenize("const a = 1;\nconst b = 2;", "js", { theme: "OneHalfDark" });
    expect(lines).toHaveLength(2);
    const firstLine = lines[0] ?? [];
    expect(firstLine.length).toBeGreaterThan(0);
    const joinedFirstLine = firstLine.map((token) => token.text).join("");
    expect(joinedFirstLine).toContain("const a = 1;");
    const firstToken = firstLine[0];
    expect(firstToken).toBeDefined();
    expect(typeof firstToken?.isBold).toBe("boolean");
    expect(typeof firstToken?.isItalic).toBe("boolean");
    expect(typeof firstToken?.isUnderline).toBe("boolean");
    expect(typeof firstToken?.foreground.red).toBe("number");
  });

  test("generates theme CSS matching classPrefix", () => {
    const css = getThemeCSS("OneHalfDark", { classPrefix: "code-" });
    expect(css).toContain(".code-");
  });

  test("throws HighlightError for unknown language or theme", () => {
    assertThrows(() => {
      renderHTML("x", "definitely-not-a-language-xyz");
    }, HighlightError);
    assertThrows(() => {
      getThemeCSS("DefinitelyNotAThemeXYZ");
    }, HighlightError);
  });
});

describe("createHighlighter", () => {
  test("creates a reusable highlighter handle and disposes cleanly", () => {
    const highlighter = createHighlighter({
      defaultTheme: "OneHalfDark",
      classPrefix: "tok-",
    });
    expect(highlighter.disposed).toBe(false);
    expect(highlighter.listLanguages().length).toBeGreaterThan(0);
    expect(highlighter.listThemes()).toContain("OneHalfDark");
    expect(highlighter.renderHTML("let x = 1;", "js")).toContain("tok-");
    expect(strip(highlighter.renderANSI("let x = 1;", "js"))).toContain("let x = 1;");
    expect(highlighter.tokenize("let x = 1;", "js")).toHaveLength(1);
    expect(highlighter.getThemeCSS()).toContain(".tok-");

    highlighter[Symbol.dispose]();
    expect(highlighter.disposed).toBe(true);
    highlighter[Symbol.dispose]();
    assertThrows(() => {
      highlighter.renderHTML("let x = 1;", "js");
    }, HighlightError);
  });
});
