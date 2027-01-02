/**
 * `ttunlov:richtext/_markdown/types`: Shared internal AST types, character and
 * regex lookup tables, and state contracts for `stdlib/richtext/markdown.ts`.
 * Not part of the public API surface.
 *
 * @module
 * @internal
 */

// ---------------------------------------------------------------------------
// Constants and hoisted lookup tables
// ---------------------------------------------------------------------------

export const CODE_TAB: number = 9;
export const CODE_LF: number = 10;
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

export const MAX_BLOCK_INDENT: number = 3;
export const CODE_BLOCK_INDENT: number = 4;
export const MAX_LIST_NUMBER_DIGITS: number = 9;
export const MAX_HEADING_LEVEL: number = 6;
export const MIN_FENCE_LENGTH: number = 3;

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

export const RE_HTML_BLOCK_6_TAG: RegExp = /^<\/?([A-Za-z][A-Za-z0-9-]*)(?:[\s/>]|$)/u;
export const RE_HTML_BLOCK_7_OPEN: RegExp =
  /^(?:<[A-Za-z][A-Za-z0-9-]*(?:\s+[A-Za-z_:][A-Za-z0-9_.:-]*(?:\s*=\s*(?:[^\s"'=<>`]+|'[^']*'|"[^"]*"))?)*\s*\/?>|<\/[A-Za-z][A-Za-z0-9-]*\s*>)[ \t]*$/u;

export const RE_INLINE_HTML: RegExp =
  /^(?:<[A-Za-z][A-Za-z0-9-]*(?:\s+[A-Za-z_:][A-Za-z0-9_.:-]*(?:\s*=\s*(?:[^\s"'=<>`]+|'[^']*'|"[^"]*"))?)*\s*\/?>|<\/[A-Za-z][A-Za-z0-9-]*\s*>|<!--(?!-?>)(?:[^-]|-(?!-))*-->|<\?[\s\S]*?\?>|<![A-Za-z][^>]*>|<!\[CDATA\[[\s\S]*?\]\]>)/u;

export const RE_AUTOLINK_URI: RegExp = /^<([A-Za-z][A-Za-z0-9+.-]{1,31}:[^\s<>]*)>/u;
export const RE_AUTOLINK_EMAIL: RegExp =
  /^<([A-Za-z0-9.!#$%&'*+/=?^_`{|}~-]+@[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?(?:\.[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?)*)>/u;
export const RE_GFM_ALERT: RegExp = /^\[!(NOTE|TIP|IMPORTANT|WARNING|CAUTION)\][ \t]*$/iu;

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
  /**
   * Optional custom renderer returning raw HTML for fenced and indented code blocks.
   */
  readonly renderCodeBlock?: (code: string, language: string) => string;
}

export type TableAlignment = "center" | "left" | "none" | "right";

export interface LinkReference {
  readonly destination: string;
  readonly title: string;
}

export interface ParsedDocument {
  readonly blocks: readonly BlockNode[];
  readonly references: Readonly<ReadonlyMap<string, LinkReference>>;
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
  readonly text: string;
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
  tokenIndex: number;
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
  readonly references: Readonly<ReadonlyMap<string, LinkReference>>;
  readonly renderCodeBlock: ((code: string, language: string) => string) | undefined;
}

export interface PlainTextRenderState {
  lastChar: string;
  readonly output: string[];
  pendingSeparator: string | undefined;
  readonly references: Readonly<ReadonlyMap<string, LinkReference>>;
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
