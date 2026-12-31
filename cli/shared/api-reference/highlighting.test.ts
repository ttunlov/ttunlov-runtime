import { expect } from "ttunlov:test/expect";
import { describe, test } from "ttunlov:test/runner";

import {
  buildHighlightStylesheetCSS,
  escapeHTML,
  highlightCodeHTML,
  highlightTypeScriptHTML,
  renderMarkdownToHTML,
} from "./highlighting.ts";

describe("api-reference/highlighting", () => {
  test("escapes HTML, highlights code, renders markdown, and builds theme CSS", () => {
    expect(escapeHTML(`<div title="a&b">`)).toBe("&lt;div title=&quot;a&amp;b&quot;&gt;");
    expect(highlightCodeHTML("ts", "")).toBe("");

    const highlighted = highlightTypeScriptHTML("export const answer = 42;");
    expect(highlighted).toContain("hl-");
    expect(highlighted).toContain("answer");

    const unknownLanguageHighlighted = highlightCodeHTML("nonexistent-language", "const x = 1;");
    expect(unknownLanguageHighlighted).toContain("x");

    const renderedMarkdown = renderMarkdownToHTML(
      "# Heading\n\n| A | B |\n| - | - |\n| 1 | 2 |\n\n```ts\nconst ok = true;\n```\n\n<script>alert(1)</script>",
    );
    expect(renderedMarkdown).toContain('<div class="table-wrap">');
    expect(renderedMarkdown).toContain('class="language-ts"');
    expect(renderedMarkdown).toContain("hl-");
    expect(renderedMarkdown).not.toContain("<script>");

    const stylesheetCSS = buildHighlightStylesheetCSS();
    expect(stylesheetCSS).toContain("@media (prefers-color-scheme: light)");
    expect(stylesheetCSS).toContain("@media (prefers-color-scheme: dark)");
    expect(stylesheetCSS).toContain(".hl-");
    expect(stylesheetCSS).not.toContain("background-color:");
  });
});
