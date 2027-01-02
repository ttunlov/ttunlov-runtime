/**
 * `ttunlov:richtext/_markdown/text`: Input normalization, character predicates,
 * HTML/href escaping, entity decoding, and link destination/title readers for
 * `stdlib/richtext/markdown.ts`. Not part of the public API surface.
 *
 * @module
 * @internal
 */
/* oxlint-disable unicorn/prefer-code-point -- hot ASCII-only byte/delimiter scanner uses charCodeAt */

import { decodeText, encodeText } from "ttunlov:encoding/entities";
import { normalizeLineEndings } from "ttunlov:text/lines";
import {
  CODE_AMP,
  CODE_BACKSLASH,
  CODE_CARET,
  CODE_DQUOTE,
  CODE_GT,
  CODE_LBRACKET,
  CODE_LF,
  CODE_LPAREN,
  CODE_LT,
  CODE_RBRACKET,
  CODE_RPAREN,
  CODE_SPACE,
  CODE_SQUOTE,
  CODE_TAB,
} from "ttunlov:richtext/_markdown/types";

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

const RE_HTML_BODY_SPECIAL: RegExp = /[&<>]/gu;
const HTML_BODY_REPLACEMENTS: Readonly<Record<string, string>> = {
  "&": "&amp;",
  "<": "&lt;",
  ">": "&gt;",
};
const RE_ENTITY: RegExp = /^&(?:#[0-9]{1,7}|#[xX][0-9a-fA-F]{1,6}|[A-Za-z][A-Za-z0-9]{1,31});/u;
const RE_UNICODE_WHITESPACE: RegExp = /\s/u;
const RE_UNICODE_PUNCTUATION: RegExp = /\p{P}|\p{S}/u;
const RE_WHITESPACE_RUN: RegExp = /\s+/gu;

// ---------------------------------------------------------------------------
// Input normalization, escaping, and character helpers
// ---------------------------------------------------------------------------

/** Normalizes CRLF/CR line endings and replaces NUL bytes with U+FFFD. */
export function normalizeInput(input: string): string {
  if (!input.includes("\r") && !input.includes("\0")) {
    return input;
  }
  return normalizeLineEndings(input).replaceAll("\0", "\uFFFD");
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
// oxlint-disable-next-line typescript/prefer-readonly-parameter-types -- appends escaped HTML chunks to caller-supplied output buffer in place
export function escapeHTMLBodyText(text: string, output: string[]): void {
  output.push(
    text.replaceAll(
      RE_HTML_BODY_SPECIAL,
      (character) => HTML_BODY_REPLACEMENTS[character] ?? character,
    ),
  );
}

/** Escapes HTML attribute text (`&`, `<`, `>`, `"`, `'`) into `output`. */
// oxlint-disable-next-line typescript/prefer-readonly-parameter-types -- appends escaped attribute chunks to caller-supplied output buffer in place
export function escapeHTMLAttribute(text: string, output: string[]): void {
  output.push(encodeText(text));
}

/** Percent-encodes and HTML-escapes a link or image destination into `output`. */
// oxlint-disable-next-line typescript/prefer-readonly-parameter-types -- appends encoded href chunks to caller-supplied output buffer in place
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
      output.push(encodeURIComponent(String.fromCodePoint(codePoint)));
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

/** Finds the closing `]` of a reference link label starting at `start`, or returns `undefined`. */
export function findReferenceLabelEnd(source: string, start: number): number | undefined {
  let cursor = start;
  while (cursor < source.length) {
    const code = source.charCodeAt(cursor);
    if (code === CODE_BACKSLASH && cursor + 1 < source.length) {
      cursor += 2;
      continue;
    }
    if (code === CODE_LBRACKET) {
      return undefined;
    }
    if (code === CODE_RBRACKET) {
      return cursor;
    }
    cursor += 1;
  }
  return undefined;
}

/** Scans a `[^label]` footnote prefix starting at `[` and returns the closing `]` index. */
export function scanFootnoteLabelEnd(source: string, start: number): number | undefined {
  if (
    start + 2 >= source.length ||
    source.charCodeAt(start) !== CODE_LBRACKET ||
    source.charCodeAt(start + 1) !== CODE_CARET
  ) {
    return undefined;
  }
  let cursor = start + 2;
  while (cursor < source.length) {
    const code = source.charCodeAt(cursor);
    if (code === CODE_RBRACKET) {
      return cursor === start + 2 ? undefined : cursor;
    }
    if (code === CODE_SPACE || code === CODE_TAB || code === CODE_LF || code === CODE_LBRACKET) {
      return undefined;
    }
    cursor += 1;
  }
  return undefined;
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
