/**
 * `ttunlov:richtext/html`: HTML escaping utilities for safely interpolating
 * untrusted text into HTML documents and attributes.
 *
 * @module
 */

const HTML_ESCAPE_PATTERN = /[&<>"'/]/gu;
const HTML_ESCAPE_TABLE: Readonly<Record<string, string>> = {
  "&": "&amp;",
  "<": "&lt;",
  ">": "&gt;",
  '"': "&quot;",
  "'": "&#39;",
  "/": "&#x2F;",
};

/**
 * Escapes HTML special characters (`&`, `<`, `>`, `"`, `'`, `/`) so untrusted
 * text can be safely interpolated into HTML body text or quoted attributes.
 *
 * @param text Raw string to escape.
 * @returns HTML-escaped string.
 *
 * @example
 * ```ts
 * import { escapeHTML } from "ttunlov:richtext/html";
 *
 * console.log(escapeHTML('<a href="x">A & B</a>'));
 * // "&lt;a href=&quot;x&quot;&gt;A &amp; B&lt;&#x2F;a&gt;"
 * ```
 */
export function escapeHTML(text: string): string {
  return text.replaceAll(
    HTML_ESCAPE_PATTERN,
    (character) => HTML_ESCAPE_TABLE[character] ?? character,
  );
}
