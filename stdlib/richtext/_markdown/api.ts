/** Public rendering entrypoints for Markdown to HTML and plain text.
 *
 * @module ttunlov:richtext/_markdown/api
 * @internal
 */
import type { RenderToHTMLOptions } from "ttunlov:richtext/_markdown/types";
import { parseDocument } from "ttunlov:richtext/_markdown/blocks";
import {
  renderDocumentToHTML,
  renderDocumentToPlainText,
} from "ttunlov:richtext/_markdown/renderer";
import { normalizeInput } from "ttunlov:richtext/_markdown/text";

/**
 * Renders a Markdown string to HTML.
 *
 * Supports standard Markdown and GitHub Flavored Markdown (tables, strikethrough,
 * task lists, alerts, and footnotes). Raw HTML is escaped by default unless
 * `options.allowRawHTML` is `true`.
 *
 * @param markdown Markdown string to render.
 * @param options Optional HTML rendering controls.
 * @returns Rendered HTML string.
 *
 * @example
 * ```ts
 * import * as Markdown from "ttunlov:richtext/markdown";
 *
 * const html = Markdown.renderToHTML("# Hello\n\nSome **bold** text.");
 * const label = Markdown.renderToHTML("Click **here**", { inline: true });
 * console.log(html, label);
 * ```
 */
export function renderToHTML(markdown: string, options?: RenderToHTMLOptions): string {
  const source = normalizeInput(markdown);
  if (source.length === 0) {
    return "";
  }
  const parsed = parseDocument(source);
  return renderDocumentToHTML(
    parsed,
    options?.allowRawHTML ?? false,
    options?.inline ?? false,
    options?.renderCodeBlock,
  );
}

/**
 * Renders a Markdown string to plain text by stripping formatting syntax and
 * raw HTML.
 *
 * @param markdown Markdown string to render.
 * @returns Plain text content.
 *
 * @example
 * ```ts
 * import * as Markdown from "ttunlov:richtext/markdown";
 *
 * const excerpt = Markdown.renderToPlainText("# Hello\n\nSome **bold** text.");
 * console.log(excerpt);
 * ```
 */
export function renderToPlainText(markdown: string): string {
  const source = normalizeInput(markdown);
  if (source.length === 0) {
    return "";
  }
  const parsed = parseDocument(source);
  return renderDocumentToPlainText(parsed);
}
