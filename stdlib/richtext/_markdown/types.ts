/**
 * `ttunlov:richtext/_markdown/types`: Shared internal AST types, character and
 * regex lookup tables, input normalization, escaping helpers, and link
 * destination/title readers for `stdlib/richtext/markdown.ts`. Not part of
 * the public API surface.
 *
 * @module
 * @internal
 */
/* oxlint-disable unicorn/prefer-code-point -- hot ASCII-only byte/delimiter scanner uses charCodeAt */

import { decodeText } from "ttunlov:encoding/entities";

// ---------------------------------------------------------------------------
// Constants and hoisted lookup tables
// ---------------------------------------------------------------------------

export const CODE_TAB: number = 9;
export const CODE_LF: number = 10;
export const CODE_CR: number = 13;
export const CODE_SPACE: number = 32;
export const CODE_BANG: number = 33;
export const CODE_DQUOTE: number = 34;
export const CODE_HASH: number = 35;
export const CODE_AMP: number = 38;
export const CODE_SQUOTE: number = 39;
export const CODE_LPAREN: number = 40;
export const CODE_RPAREN: number = 41;
export const CODE_ASTERISK: number = 42;
export const CODE_PLUS: number = 43;
export const CODE_MINUS: number = 45;
export const CODE_DOT: number = 46;
export const CODE_ZERO: number = 48;
export const CODE_NINE: number = 57;
export const CODE_COLON: number = 58;
export const CODE_LT: number = 60;
export const CODE_EQUALS: number = 61;
export const CODE_GT: number = 62;
export const CODE_LBRACKET: number = 91;
export const CODE_BACKSLASH: number = 92;
export const CODE_RBRACKET: number = 93;
export const CODE_CARET: number = 94;
export const CODE_UNDERSCORE: number = 95;
export const CODE_BACKTICK: number = 96;
export const CODE_PIPE: number = 124;
export const CODE_TILDE: number = 126;

const HEX_CHARS: string = "0123456789ABCDEF";
export const MAX_BLOCK_INDENT: number = 3;
export const CODE_BLOCK_INDENT: number = 4;
export const MAX_LIST_NUMBER_DIGITS: number = 9;
export const MAX_HEADING_LEVEL: number = 6;
export const MIN_FENCE_LENGTH: number = 3;

const ASCII_PUNCTUATION: Uint8Array = new Uint8Array(128);
for (const character of "!\"#$%&'()*+,-./:;<=>?@[\\]^_`{|}~") {
  ASCII_PUNCTUATION[character.charCodeAt(0)] = 1;
}

const HREF_SAFE: Uint8Array = new Uint8Array([
  0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0,
  1, 0, 1, 1, 1, 0, 0, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 0, 1, 0, 1, 1, 1,
  1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 0, 0, 0, 1, 1, 0, 1, 1,
  1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 0, 0, 0, 1, 0,
]);

export const HTML_BLOCK_TYPE_6_TAGS: ReadonlySet<string> = new Set([
  "address",
  "article",
  "aside",
  "base",
  "basefont",
  "blockquote",
  "body",
  "caption",
  "center",
  "col",
  "colgroup",
  "dd",
  "details",
  "dialog",
  "dir",
  "div",
  "dl",
  "dt",
  "fieldset",
  "figcaption",
  "figure",
  "footer",
  "form",
  "frame",
  "frameset",
  "h1",
  "h2",
  "h3",
  "h4",
  "h5",
  "h6",
  "head",
  "header",
  "hr",
  "html",
  "iframe",
  "legend",
  "li",
  "link",
  "main",
  "menu",
  "menuitem",
  "nav",
  "noframes",
  "ol",
  "optgroup",
  "option",
  "p",
  "param",
  "search",
  "section",
  "summary",
  "table",
  "tbody",
  "td",
  "tfoot",
  "th",
  "thead",
  "title",
  "tr",
  "track",
  "ul",
]);

export const GFM_ALERT_CLASSES: Readonly<Record<string, string>> = {
  CAUTION: "markdown-alert-caution",
  IMPORTANT: "markdown-alert-important",
  NOTE: "markdown-alert-note",
  TIP: "markdown-alert-tip",
  WARNING: "markdown-alert-warning",
};

export const RE_HTML_BLOCK_1_OPEN: RegExp = /^<(?:pre|script|style|textarea)(?:[\s>]|$)/iu;
export const RE_HTML_BLOCK_1_CLOSE: RegExp = /<\/(?:pre|script|style|textarea)>/iu;
export const RE_HTML_BLOCK_2_OPEN: RegExp = /^<!--/u;
export const RE_HTML_BLOCK_2_CLOSE: RegExp = /-->/u;
export const RE_HTML_BLOCK_3_OPEN: RegExp = /^<\?/u;
export const RE_HTML_BLOCK_3_CLOSE: RegExp = /\?>/u;
export const RE_HTML_BLOCK_4_OPEN: RegExp = /^<![A-Za-z]/u;
export const RE_HTML_BLOCK_4_CLOSE: RegExp = />/u;
export const RE_HTML_BLOCK_5_OPEN: RegExp = /^<!\[CDATA\[/u;
export const RE_HTML_BLOCK_5_CLOSE: RegExp = /\]\]>/u;
export const RE_HTML_BLOCK_6_TAG: RegExp = /^<\/?([A-Za-z][A-Za-z0-9-]*)(?:[\s/>]|$)/u;
export const RE_HTML_BLOCK_7_OPEN: RegExp =
  /^(?:<[A-Za-z][A-Za-z0-9-]*(?:\s+[A-Za-z_:][A-Za-z0-9_.:-]*(?:\s*=\s*(?:[^\s"'=<>`]+|'[^']*'|"[^"]*"))?)*\s*\/?>|<\/[A-Za-z][A-Za-z0-9-]*\s*>)[ \t]*$/u;

export const RE_INLINE_HTML: RegExp =
  /^(?:<[A-Za-z][A-Za-z0-9-]*(?:\s+[A-Za-z_:][A-Za-z0-9_.:-]*(?:\s*=\s*(?:[^\s"'=<>`]+|'[^']*'|"[^"]*"))?)*\s*\/?>|<\/[A-Za-z][A-Za-z0-9-]*\s*>|<!--(?!-?>)(?:[^-]|-(?!-))*-->|<\?[\s\S]*?\?>|<![A-Za-z][^>]*>|<!\[CDATA\[[\s\S]*?\]\]>)/u;

export const RE_AUTOLINK_URI: RegExp = /^<([A-Za-z][A-Za-z0-9+.-]{1,31}:[^\s<>]*)>/u;
export const RE_AUTOLINK_EMAIL: RegExp =
  /^<([A-Za-z0-9.!#$%&'*+/=?^_`{|}~-]+@[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?(?:\.[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?)*)>/u;
const RE_ENTITY: RegExp = /^&(?:#[0-9]{1,7}|#[xX][0-9a-fA-F]{1,6}|[A-Za-z][A-Za-z0-9]{1,31});/u;
export const RE_GFM_ALERT: RegExp = /^\[!(NOTE|TIP|IMPORTANT|WARNING|CAUTION)\][ \t]*$/iu;
const RE_UNICODE_WHITESPACE: RegExp = /\s/u;
const RE_UNICODE_PUNCTUATION: RegExp = /\p{P}|\p{S}/u;
const RE_WHITESPACE_RUN: RegExp = /\s+/gu;

// ---------------------------------------------------------------------------
// Public options and internal AST and state interfaces
// ---------------------------------------------------------------------------

/**
 * Options controlling HTML output in `renderToHTML()`.
 *
 * @example
 * ```ts
 * import type { RenderToHTMLOptions } from "ttunlov:richtext/markdown";
 * import { renderToHTML } from "ttunlov:richtext/markdown";
 *
 * const options: RenderToHTMLOptions = { allowRawHTML: false, inline: true };
 * console.log(renderToHTML("Hello **world**", options));
 * ```
 */
export interface RenderToHTMLOptions {
  /**
   * Allow raw HTML blocks and inline tags instead of escaping them.
   *
   * @default `false`
   */
  readonly allowRawHTML?: boolean;
  /**
   * Omit the wrapping `<p>` element when rendering a single paragraph.
   *
   * @default `false`
   */
  readonly inline?: boolean;
}

export type TableAlignment = "center" | "left" | "none" | "right";

export interface LinkReference {
  readonly destination: string;
  readonly title: string;
}

export interface ParsedDocument {
  readonly blocks: readonly BlockNode[];
  readonly references: ReadonlyMap<string, LinkReference>;
}

export interface ParagraphBlock {
  readonly content: string;
  readonly type: "paragraph";
}

export interface HeadingBlock {
  readonly content: string;
  readonly level: number;
  readonly type: "heading";
}

export interface ThematicBreakBlock {
  readonly type: "thematicBreak";
}

export interface CodeBlock {
  readonly content: string;
  readonly info: string;
  readonly isFenced: boolean;
  readonly type: "codeBlock";
}

export interface HTMLBlock {
  readonly content: string;
  readonly type: "htmlBlock";
}

export interface BlockQuoteBlock {
  readonly alertClass: string | undefined;
  readonly children: readonly BlockNode[];
  readonly type: "blockQuote";
}

export interface ListItemBlock {
  readonly children: readonly BlockNode[];
  readonly taskChecked: boolean | undefined;
  readonly type: "listItem";
}

export interface ListBlock {
  readonly isOrdered: boolean;
  readonly isTight: boolean;
  readonly items: readonly ListItemBlock[];
  readonly start: number;
  readonly type: "list";
}

export interface TableBlock {
  readonly alignments: readonly TableAlignment[];
  readonly headerCells: readonly string[];
  readonly rows: readonly (readonly string[])[];
  readonly type: "table";
}

export interface FootnoteDefinitionBlock {
  readonly children: readonly BlockNode[];
  readonly label: string;
  readonly type: "footnoteDefinition";
}

export type BlockNode =
  | BlockQuoteBlock
  | CodeBlock
  | FootnoteDefinitionBlock
  | HTMLBlock
  | HeadingBlock
  | ListBlock
  | ParagraphBlock
  | TableBlock
  | ThematicBreakBlock;

export interface TextToken {
  text: string;
  readonly type: "text";
}

export interface CodeSpanToken {
  readonly text: string;
  readonly type: "code";
}

export interface InlineHTMLToken {
  readonly html: string;
  readonly type: "inlineHTML";
}

export interface BreakToken {
  readonly isHard: boolean;
  readonly type: "break";
}

export interface EmphasisToken {
  readonly children: readonly InlineToken[];
  readonly tag: "del" | "em" | "strong";
  readonly type: "emphasis";
}

export interface LinkToken {
  readonly children: readonly InlineToken[];
  readonly destination: string;
  readonly isEmail: boolean;
  readonly isImage: boolean;
  readonly title: string;
  readonly type: "link";
}

export interface FootnoteReferenceToken {
  readonly label: string;
  readonly type: "footnoteReference";
}

export type InlineToken =
  | BreakToken
  | CodeSpanToken
  | EmphasisToken
  | FootnoteReferenceToken
  | InlineHTMLToken
  | LinkToken
  | TextToken;

export interface DelimiterEntry {
  active: boolean;
  readonly canClose: boolean;
  readonly canOpen: boolean;
  readonly charCode: number;
  length: number;
  readonly originalLength: number;
  readonly tokenIndex: number;
}

export interface BracketEntry {
  active: boolean;
  readonly delimiterIndex: number;
  readonly isImage: boolean;
  readonly sourceIndex: number;
  readonly tokenIndex: number;
}

export interface BlockParseContext {
  readonly references: Map<string, LinkReference>;
}

export interface HTMLRenderState {
  readonly allowRawHTML: boolean;
  endNewline: boolean;
  readonly footnoteNumbers: Map<string, number>;
  readonly output: string[];
  readonly references: ReadonlyMap<string, LinkReference>;
}

export interface PlainTextRenderState {
  lastChar: string;
  readonly output: string[];
  pendingSeparator: string | undefined;
  readonly references: ReadonlyMap<string, LinkReference>;
}

export interface FenceHeader {
  readonly charCode: number;
  readonly indent: number;
  readonly info: string;
  readonly length: number;
}

export interface ListMarker {
  readonly contentColumn: number;
  readonly contentOffset: number;
  readonly delimiter: number;
  readonly isEmptyLine: boolean;
  readonly isOrdered: boolean;
  readonly markerIndent: number;
  readonly start: number;
}

export interface LinkDestinationResult {
  readonly destination: string;
  readonly nextIndex: number;
  readonly title: string;
}

// ---------------------------------------------------------------------------
// Input normalization, escaping, and character helpers
// ---------------------------------------------------------------------------

/** Normalizes CRLF/CR line endings and replaces NUL bytes with U+FFFD. */
export function normalizeInput(input: string): string {
  if (!input.includes("\r") && !input.includes("\0")) {
    return input;
  }
  const parts: string[] = [];
  let spanStart = 0;
  for (let index = 0; index < input.length; index++) {
    const code = input.charCodeAt(index);
    if (code === CODE_CR) {
      if (spanStart < index) {
        parts.push(input.slice(spanStart, index));
      }
      parts.push("\n");
      if (index + 1 < input.length && input.charCodeAt(index + 1) === CODE_LF) {
        index += 1;
      }
      spanStart = index + 1;
    } else if (code === 0) {
      if (spanStart < index) {
        parts.push(input.slice(spanStart, index));
      }
      parts.push("\uFFFD");
      spanStart = index + 1;
    }
  }
  if (spanStart < input.length) {
    parts.push(input.slice(spanStart));
  }
  return parts.join("");
}

/** Returns `true` when `code` is an ASCII punctuation character. */
export function isASCIIPunctuation(code: number): boolean {
  return code < 128 && ASCII_PUNCTUATION[code] === 1;
}

/** Returns `true` when the character at `index` is Unicode whitespace or out of bounds. */
export function isUnicodeWhitespace(text: string, index: number): boolean {
  if (index < 0 || index >= text.length) {
    return true;
  }
  const code = text.charCodeAt(index);
  if (code === CODE_SPACE || code === CODE_TAB || code === CODE_LF) {
    return true;
  }
  if (code < 128) {
    return false;
  }
  return RE_UNICODE_WHITESPACE.test(text[index] ?? "");
}

/** Returns `true` when the character at `index` is ASCII or Unicode punctuation. */
export function isUnicodePunctuation(text: string, index: number): boolean {
  if (index < 0 || index >= text.length) {
    return false;
  }
  const code = text.charCodeAt(index);
  if (code < 128) {
    return ASCII_PUNCTUATION[code] === 1;
  }
  return RE_UNICODE_PUNCTUATION.test(text[index] ?? "");
}

/** Escapes `&`, `<`, and `>` in HTML body text into `output`. */
export function escapeHTMLBodyText(text: string, output: string[]): void {
  let spanStart = 0;
  for (let index = 0; index < text.length; index++) {
    const code = text.charCodeAt(index);
    let replacement: string | undefined;
    if (code === CODE_AMP) {
      replacement = "&amp;";
    } else if (code === CODE_LT) {
      replacement = "&lt;";
    } else if (code === CODE_GT) {
      replacement = "&gt;";
    }
    if (replacement !== undefined) {
      if (spanStart < index) {
        output.push(text.slice(spanStart, index));
      }
      output.push(replacement);
      spanStart = index + 1;
    }
  }
  if (spanStart < text.length) {
    output.push(text.slice(spanStart));
  }
}

/** Escapes HTML attribute text (`&`, `<`, `>`, `"`, `'`) into `output`. */
export function escapeHTMLAttribute(text: string, output: string[]): void {
  let spanStart = 0;
  for (let index = 0; index < text.length; index++) {
    const code = text.charCodeAt(index);
    let replacement: string | undefined;
    if (code === CODE_AMP) {
      replacement = "&amp;";
    } else if (code === CODE_LT) {
      replacement = "&lt;";
    } else if (code === CODE_GT) {
      replacement = "&gt;";
    } else if (code === CODE_DQUOTE) {
      replacement = "&quot;";
    } else if (code === CODE_SQUOTE) {
      replacement = "&#39;";
    }
    if (replacement !== undefined) {
      if (spanStart < index) {
        output.push(text.slice(spanStart, index));
      }
      output.push(replacement);
      spanStart = index + 1;
    }
  }
  if (spanStart < text.length) {
    output.push(text.slice(spanStart));
  }
}

function appendPercentEncodedByte(byteValue: number, output: string[]): void {
  output.push("%", HEX_CHARS[(byteValue >> 4) & 0xf] ?? "0", HEX_CHARS[byteValue & 0xf] ?? "0");
}

function appendPercentEncodedCodePoint(codePoint: number, output: string[]): void {
  if (codePoint < 0x80) {
    appendPercentEncodedByte(codePoint, output);
  } else if (codePoint < 0x800) {
    appendPercentEncodedByte(0xc0 | (codePoint >> 6), output);
    appendPercentEncodedByte(0x80 | (codePoint & 0x3f), output);
  } else if (codePoint < 0x10000) {
    appendPercentEncodedByte(0xe0 | (codePoint >> 12), output);
    appendPercentEncodedByte(0x80 | ((codePoint >> 6) & 0x3f), output);
    appendPercentEncodedByte(0x80 | (codePoint & 0x3f), output);
  } else {
    appendPercentEncodedByte(0xf0 | (codePoint >> 18), output);
    appendPercentEncodedByte(0x80 | ((codePoint >> 12) & 0x3f), output);
    appendPercentEncodedByte(0x80 | ((codePoint >> 6) & 0x3f), output);
    appendPercentEncodedByte(0x80 | (codePoint & 0x3f), output);
  }
}

/** Percent-encodes and HTML-escapes a link or image destination into `output`. */
export function escapeHref(url: string, output: string[]): void {
  let spanStart = 0;
  for (let index = 0; index < url.length; index++) {
    const code = url.charCodeAt(index);
    if (code < 128 && HREF_SAFE[code] === 1) {
      continue;
    }
    if (spanStart < index) {
      output.push(url.slice(spanStart, index));
    }
    if (code === CODE_AMP) {
      output.push("&amp;");
    } else if (code === CODE_SQUOTE) {
      output.push("&#x27;");
    } else {
      const codePoint = url.codePointAt(index) ?? 0;
      appendPercentEncodedCodePoint(codePoint, output);
      if (codePoint > 0xffff) {
        index += 1;
      }
    }
    spanStart = index + 1;
  }
  if (spanStart < url.length) {
    output.push(url.slice(spanStart));
  }
}

/** Attempts to decode an HTML entity starting at `index` in `text`. */
export function tryDecodeEntityAt(
  text: string,
  index: number,
): { readonly decoded: string; readonly rawLength: number } | undefined {
  const entityMatch = RE_ENTITY.exec(text.slice(index));
  if (entityMatch === null) {
    return undefined;
  }
  const rawEntity = entityMatch[0];
  const decoded = decodeText(rawEntity);
  if (decoded === rawEntity) {
    return undefined;
  }
  return { decoded, rawLength: rawEntity.length };
}

/** Unescapes backslash-escaped ASCII punctuation and HTML entities in `text`. */
export function unescapeString(text: string): string {
  if (!text.includes("\\") && !text.includes("&")) {
    return text;
  }
  const parts: string[] = [];
  let spanStart = 0;
  for (let index = 0; index < text.length; index++) {
    const code = text.charCodeAt(index);
    if (
      code === CODE_BACKSLASH &&
      index + 1 < text.length &&
      isASCIIPunctuation(text.charCodeAt(index + 1))
    ) {
      if (spanStart < index) {
        parts.push(text.slice(spanStart, index));
      }
      parts.push(text[index + 1] ?? "");
      index += 1;
      spanStart = index + 1;
    } else if (code === CODE_AMP) {
      const entity = tryDecodeEntityAt(text, index);
      if (entity !== undefined) {
        if (spanStart < index) {
          parts.push(text.slice(spanStart, index));
        }
        parts.push(entity.decoded);
        index += entity.rawLength - 1;
        spanStart = index + 1;
      }
    }
  }
  if (spanStart < text.length) {
    parts.push(text.slice(spanStart));
  }
  return parts.join("");
}

/** Normalizes a reference link label for case- and whitespace-insensitive lookup. */
export function normalizeReferenceLabel(label: string): string {
  return label.trim().replaceAll(RE_WHITESPACE_RUN, " ").toLowerCase();
}

// ---------------------------------------------------------------------------
// Shared link destination and title readers
// ---------------------------------------------------------------------------

/** Reads a bare or angle-bracketed link destination starting at `start`. */
export function readLinkDestination(
  source: string,
  start: number,
): { readonly destination: string; readonly nextIndex: number } | undefined {
  if (start >= source.length) {
    return undefined;
  }
  if (source.charCodeAt(start) === CODE_LT) {
    return readAngleBracketDestination(source, start + 1);
  }
  let cursor = start;
  let parenDepth = 0;
  while (cursor < source.length) {
    const code = source.charCodeAt(cursor);
    if (code <= CODE_SPACE || code === 127) {
      break;
    }
    if (code === CODE_BACKSLASH && cursor + 1 < source.length) {
      cursor += 2;
      continue;
    }
    if (code === CODE_LPAREN) {
      parenDepth += 1;
    } else if (code === CODE_RPAREN) {
      if (parenDepth === 0) {
        break;
      }
      parenDepth -= 1;
    }
    cursor += 1;
  }
  if (parenDepth !== 0) {
    return undefined;
  }
  return { destination: source.slice(start, cursor), nextIndex: cursor };
}

function readAngleBracketDestination(
  source: string,
  start: number,
): { readonly destination: string; readonly nextIndex: number } | undefined {
  let cursor = start;
  while (cursor < source.length) {
    const code = source.charCodeAt(cursor);
    if (code === CODE_LF || code === CODE_LT) {
      return undefined;
    }
    if (code === CODE_BACKSLASH && cursor + 1 < source.length) {
      cursor += 2;
      continue;
    }
    if (code === CODE_GT) {
      return { destination: source.slice(start, cursor), nextIndex: cursor + 1 };
    }
    cursor += 1;
  }
  return undefined;
}

/** Reads a quoted or parenthesized link title starting at `start`. */
export function readLinkTitle(
  source: string,
  start: number,
): { readonly nextIndex: number; readonly title: string } | undefined {
  const opener = source.charCodeAt(start);
  let closer: number;
  if (opener === CODE_DQUOTE || opener === CODE_SQUOTE) {
    closer = opener;
  } else if (opener === CODE_LPAREN) {
    closer = CODE_RPAREN;
  } else {
    return undefined;
  }
  let cursor = start + 1;
  while (cursor < source.length) {
    const code = source.charCodeAt(cursor);
    if (code === CODE_BACKSLASH && cursor + 1 < source.length) {
      cursor += 2;
      continue;
    }
    if (code === closer) {
      return { nextIndex: cursor + 1, title: source.slice(start + 1, cursor) };
    }
    if (opener === CODE_LPAREN && code === CODE_LPAREN) {
      return undefined;
    }
    cursor += 1;
  }
  return undefined;
}
