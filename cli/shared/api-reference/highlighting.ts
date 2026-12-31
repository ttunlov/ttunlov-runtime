import { decodeText, encodeText } from "ttunlov:encoding/entities";
import { renderToHTML } from "ttunlov:richtext/markdown";
import { getThemeCSS, renderHTML } from "ttunlov:text/highlight";

export { encodeText as escapeHTML } from "ttunlov:encoding/entities";

function normalizeHighlightLanguage(language: string): string {
  const trimmed = language.trim().toLowerCase();
  if (trimmed.length === 0 || trimmed === "ts" || trimmed === "typescript") {
    return "ts";
  }
  if (trimmed === "js" || trimmed === "javascript" || trimmed === "mjs" || trimmed === "cjs") {
    return "js";
  }
  if (trimmed === "sh" || trimmed === "bash" || trimmed === "shell" || trimmed === "zsh") {
    return "bash";
  }
  return trimmed;
}

export function highlightCodeHTML(language: string, source: string): string {
  if (source.length === 0) {
    return "";
  }
  const resolved = normalizeHighlightLanguage(language);
  try {
    return renderHTML(source, resolved, { classPrefix: "hl-" });
  } catch {
    if (resolved !== "ts") {
      try {
        return renderHTML(source, "ts", { classPrefix: "hl-" });
      } catch {
        return encodeText(source);
      }
    }
    return encodeText(source);
  }
}

export function highlightTypeScriptHTML(source: string): string {
  return highlightCodeHTML("ts", source);
}

function stripBackgroundRules(css: string): string {
  return css
    .split("\n")
    .filter((line) => !line.trim().startsWith("background-color:"))
    .join("\n");
}

export function buildHighlightStylesheetCSS(): string {
  const lightCSS = stripBackgroundRules(getThemeCSS("InspiredGitHub", { classPrefix: "hl-" }));
  const darkCSS = stripBackgroundRules(getThemeCSS("OneHalfDark", { classPrefix: "hl-" }));
  return `@media (prefers-color-scheme: light) {\n${lightCSS}\n}\n@media (prefers-color-scheme: dark) {\n${darkCSS}\n}\n`;
}

export function renderMarkdownToHTML(markdown: string): string {
  const rawHTML = renderToHTML(markdown, { allowRawHTML: false });
  const wrappedTables = rawHTML.replaceAll(
    /<table>[\s\S]*?<\/table>/gu,
    (tableHTML) => `<div class="table-wrap">\n${tableHTML}</div>\n`,
  );
  return wrappedTables.replaceAll(
    /<pre><code(?:\s+class="language-([^"]*)")?>([\s\S]*?)<\/code><\/pre>/gu,
    (_fullMatch, languageMatch: string | undefined, escapedCode: string) => {
      const language = languageMatch ?? "";
      const decodedCode = decodeText(escapedCode);
      const highlighted = highlightCodeHTML(language, decodedCode);
      const classAttribute = language.length > 0 ? ` class="language-${encodeText(language)}"` : "";
      return `<pre><code${classAttribute}>${highlighted}</code></pre>`;
    },
  );
}
