/**
 * `ttunlov:richtext/_markdown/inlines`: Linear-time inline tokenizer, link and
 * image resolver, and emphasis/strikethrough delimiter stack for
 * `stdlib/richtext/markdown.ts`. Not part of the public API surface.
 *
 * @module
 * @internal
 */
/* oxlint-disable unicorn/prefer-code-point -- hot ASCII-only byte/delimiter scanner uses charCodeAt */

import type {
  BracketEntry,
  DelimiterEntry,
  InlineToken,
  LinkDestinationResult,
  LinkReference,
} from "ttunlov:richtext/_markdown/types";
import { resolveDelimiters } from "ttunlov:richtext/_markdown/delimiters";
import {
  findReferenceLabelEnd,
  isASCIIPunctuation,
  isUnicodePunctuation,
  isUnicodeWhitespace,
  normalizeReferenceLabel,
  readLinkDestination,
  readLinkTitle,
  scanFootnoteLabelEnd,
  tryDecodeEntityAt,
  unescapeString,
} from "ttunlov:richtext/_markdown/text";
import {
  CODE_AMP,
  CODE_ASTERISK,
  CODE_BACKSLASH,
  CODE_BACKTICK,
  CODE_BANG,
  CODE_LBRACKET,
  CODE_LF,
  CODE_LPAREN,
  CODE_LT,
  CODE_RBRACKET,
  CODE_RPAREN,
  CODE_SPACE,
  CODE_TAB,
  CODE_TILDE,
  CODE_UNDERSCORE,
  RE_AUTOLINK_EMAIL,
  RE_AUTOLINK_URI,
  RE_INLINE_HTML,
} from "ttunlov:richtext/_markdown/types";

// ---------------------------------------------------------------------------
// Inline parser (linear-time tokenizer + delimiter stack)
// ---------------------------------------------------------------------------

interface InlineParseState {
  readonly brackets: BracketEntry[];
  readonly delimiters: DelimiterEntry[];
  readonly failedCodeSpans: Set<number>;
  readonly references: Readonly<ReadonlyMap<string, LinkReference>>;
  readonly source: string;
  readonly tokens: InlineToken[];
}

/** Parses inline Markdown content into a tree of inline tokens. */
export function parseInlines(
  source: string,
  references: Readonly<ReadonlyMap<string, LinkReference>>,
): readonly InlineToken[] {
  if (source.length === 0) {
    return [];
  }
  const state: InlineParseState = {
    brackets: [],
    delimiters: [],
    failedCodeSpans: new Set<number>(),
    references,
    source,
    tokens: [],
  };
  let cursor = 0;
  let textStart = 0;
  while (cursor < source.length) {
    const code = source.charCodeAt(cursor);
    if (!isInlineSpecialChar(code)) {
      cursor += 1;
      continue;
    }
    if (textStart < cursor) {
      state.tokens.push({ text: source.slice(textStart, cursor), type: "text" });
    }
    cursor = dispatchInlineChar(state, cursor, code);
    textStart = cursor;
  }
  if (textStart < source.length) {
    state.tokens.push({ text: source.slice(textStart), type: "text" });
  }
  return resolveDelimiters(state.tokens, state.delimiters, 0);
}

function isInlineSpecialChar(code: number): boolean {
  return (
    code === CODE_BACKSLASH ||
    code === CODE_BACKTICK ||
    code === CODE_ASTERISK ||
    code === CODE_UNDERSCORE ||
    code === CODE_TILDE ||
    code === CODE_LBRACKET ||
    code === CODE_RBRACKET ||
    code === CODE_BANG ||
    code === CODE_LT ||
    code === CODE_AMP ||
    code === CODE_LF
  );
}

// oxlint-disable-next-line typescript/prefer-readonly-parameter-types -- mutates inline scanner tokens and stacks in place for linear-time parsing
function dispatchInlineChar(state: InlineParseState, index: number, code: number): number {
  if (code === CODE_BACKSLASH) {
    return parseBackslash(state, index);
  }
  if (code === CODE_BACKTICK) {
    return parseCodeSpan(state, index);
  }
  if (code === CODE_LF) {
    return parseLineBreak(state, index);
  }
  if (code === CODE_AMP) {
    return parseInlineEntity(state, index);
  }
  if (code === CODE_LT) {
    return parseAutolinkOrInlineHTML(state, index);
  }
  if (code === CODE_ASTERISK || code === CODE_UNDERSCORE || code === CODE_TILDE) {
    return parseDelimiterRun(state, index, code);
  }
  if (code === CODE_BANG) {
    return parseBangOrImageOpen(state, index);
  }
  if (code === CODE_LBRACKET) {
    return parseBracketOpen(state, index);
  }
  return parseBracketClose(state, index);
}

// oxlint-disable-next-line typescript/prefer-readonly-parameter-types -- appends escaped text or break token to inline parser state in place
function parseBackslash(state: InlineParseState, index: number): number {
  const source = state.source;
  if (index + 1 >= source.length) {
    state.tokens.push({ text: "\\", type: "text" });
    return index + 1;
  }
  const nextCode = source.charCodeAt(index + 1);
  if (nextCode === CODE_LF) {
    state.tokens.push({ isHard: true, type: "break" });
    return skipLeadingLineSpaces(source, index + 2);
  }
  if (isASCIIPunctuation(nextCode)) {
    state.tokens.push({ text: source[index + 1] ?? "", type: "text" });
    return index + 2;
  }
  state.tokens.push({ text: "\\", type: "text" });
  return index + 1;
}

// oxlint-disable-next-line typescript/prefer-readonly-parameter-types -- updates trailing text token and appends break token in place
function parseLineBreak(state: InlineParseState, index: number): number {
  const tokens = state.tokens;
  let isHard = false;
  const lastToken = tokens.at(-1);
  if (lastToken !== undefined && lastToken.type === "text") {
    const prev = lastToken;
    let trailingSpaces = 0;
    let pos = prev.text.length - 1;
    while (pos >= 0 && prev.text.charCodeAt(pos) === CODE_SPACE) {
      trailingSpaces += 1;
      pos -= 1;
    }
    if (trailingSpaces >= 2) {
      isHard = true;
    }
    if (trailingSpaces > 0) {
      tokens[tokens.length - 1] = {
        text: prev.text.slice(0, prev.text.length - trailingSpaces),
        type: "text",
      };
    }
  }
  tokens.push({ isHard, type: "break" });
  return skipLeadingLineSpaces(state.source, index + 1);
}

function skipLeadingLineSpaces(source: string, index: number): number {
  let cursor = index;
  while (cursor < source.length) {
    const code = source.charCodeAt(cursor);
    if (code === CODE_SPACE || code === CODE_TAB) {
      cursor += 1;
    } else {
      break;
    }
  }
  return cursor;
}

// oxlint-disable-next-line typescript/prefer-readonly-parameter-types -- appends decoded entity or literal ampersand token to inline parser state in place
function parseInlineEntity(state: InlineParseState, index: number): number {
  const entity = tryDecodeEntityAt(state.source, index);
  if (entity !== undefined) {
    state.tokens.push({ text: entity.decoded, type: "text" });
    return index + entity.rawLength;
  }
  state.tokens.push({ text: "&", type: "text" });
  return index + 1;
}

// oxlint-disable-next-line typescript/prefer-readonly-parameter-types -- appends code span token and caches failed tick counts in inline parser state in place
function parseCodeSpan(state: InlineParseState, index: number): number {
  const source = state.source;
  let endOpen = index;
  while (endOpen < source.length && source.charCodeAt(endOpen) === CODE_BACKTICK) {
    endOpen += 1;
  }
  const tickCount = endOpen - index;
  if (state.failedCodeSpans.has(tickCount)) {
    state.tokens.push({ text: source.slice(index, endOpen), type: "text" });
    return endOpen;
  }
  let cursor = endOpen;
  while (cursor < source.length) {
    if (source.charCodeAt(cursor) === CODE_BACKTICK) {
      const closeStart = cursor;
      while (cursor < source.length && source.charCodeAt(cursor) === CODE_BACKTICK) {
        cursor += 1;
      }
      if (cursor - closeStart === tickCount) {
        const content = normalizeCodeSpanContent(source.slice(endOpen, closeStart));
        state.tokens.push({ text: content, type: "code" });
        return cursor;
      }
    } else {
      cursor += 1;
    }
  }
  state.failedCodeSpans.add(tickCount);
  state.tokens.push({ text: source.slice(index, endOpen), type: "text" });
  return endOpen;
}

function normalizeCodeSpanContent(raw: string): string {
  const singleLine = raw.includes("\n") ? raw.replaceAll("\n", " ") : raw;
  if (
    singleLine.length >= 2 &&
    singleLine.charCodeAt(0) === CODE_SPACE &&
    singleLine.charCodeAt(singleLine.length - 1) === CODE_SPACE &&
    !isAllSpaces(singleLine)
  ) {
    return singleLine.slice(1, -1);
  }
  return singleLine;
}

function isAllSpaces(text: string): boolean {
  for (let index = 0; index < text.length; index++) {
    if (text.charCodeAt(index) !== CODE_SPACE) {
      return false;
    }
  }
  return true;
}

// oxlint-disable-next-line typescript/prefer-readonly-parameter-types -- appends autolink or inline HTML token to inline parser state in place
function parseAutolinkOrInlineHTML(state: InlineParseState, index: number): number {
  const slice = state.source.slice(index);
  const uriMatch = RE_AUTOLINK_URI.exec(slice);
  if (uriMatch !== null) {
    const url = uriMatch[1] ?? "";
    state.tokens.push({
      children: [{ text: url, type: "text" }],
      destination: url,
      isEmail: false,
      isImage: false,
      title: "",
      type: "link",
    });
    return index + uriMatch[0].length;
  }
  const emailMatch = RE_AUTOLINK_EMAIL.exec(slice);
  if (emailMatch !== null) {
    const email = emailMatch[1] ?? "";
    state.tokens.push({
      children: [{ text: email, type: "text" }],
      destination: email,
      isEmail: true,
      isImage: false,
      title: "",
      type: "link",
    });
    return index + emailMatch[0].length;
  }
  const htmlMatch = RE_INLINE_HTML.exec(slice);
  if (htmlMatch !== null) {
    state.tokens.push({ html: htmlMatch[0], type: "inlineHTML" });
    return index + htmlMatch[0].length;
  }
  state.tokens.push({ text: "<", type: "text" });
  return index + 1;
}

// oxlint-disable-next-line typescript/prefer-readonly-parameter-types -- appends delimiter token and delimiter stack entry to inline parser state in place
function parseDelimiterRun(state: InlineParseState, index: number, charCode: number): number {
  const source = state.source;
  let end = index;
  while (end < source.length && source.charCodeAt(end) === charCode) {
    end += 1;
  }
  const length = end - index;
  const tokenIndex = state.tokens.length;
  state.tokens.push({ text: source.slice(index, end), type: "text" });
  if (charCode === CODE_TILDE && length > 2) {
    return end;
  }
  const beforeWhitespace = isUnicodeWhitespace(source, index - 1);
  const afterWhitespace = isUnicodeWhitespace(source, end);
  const beforePunctuation = isUnicodePunctuation(source, index - 1);
  const afterPunctuation = isUnicodePunctuation(source, end);
  const leftFlanking =
    !afterWhitespace && (!afterPunctuation || beforeWhitespace || beforePunctuation);
  const rightFlanking =
    !beforeWhitespace && (!beforePunctuation || afterWhitespace || afterPunctuation);
  const canOpen =
    charCode === CODE_UNDERSCORE
      ? leftFlanking && (!rightFlanking || beforePunctuation)
      : leftFlanking;
  const canClose =
    charCode === CODE_UNDERSCORE
      ? rightFlanking && (!leftFlanking || afterPunctuation)
      : rightFlanking;
  if (canOpen || canClose) {
    state.delimiters.push({
      active: true,
      canClose,
      canOpen,
      charCode,
      length,
      originalLength: length,
      tokenIndex,
    });
  }
  return end;
}

// oxlint-disable-next-line typescript/prefer-readonly-parameter-types -- appends image bracket entry and token to inline parser state in place
function parseBangOrImageOpen(state: InlineParseState, index: number): number {
  if (index + 1 < state.source.length && state.source.charCodeAt(index + 1) === CODE_LBRACKET) {
    const tokenIndex = state.tokens.length;
    state.tokens.push({ text: "![", type: "text" });
    state.brackets.push({
      active: true,
      delimiterIndex: state.delimiters.length,
      isImage: true,
      sourceIndex: index,
      tokenIndex,
    });
    return index + 2;
  }
  state.tokens.push({ text: "!", type: "text" });
  return index + 1;
}

// oxlint-disable-next-line typescript/prefer-readonly-parameter-types -- appends bracket entry and token to inline parser state in place
function parseBracketOpen(state: InlineParseState, index: number): number {
  const footnote = tryParseFootnoteReference(state, index);
  if (footnote !== undefined) {
    return footnote;
  }
  const tokenIndex = state.tokens.length;
  state.tokens.push({ text: "[", type: "text" });
  state.brackets.push({
    active: true,
    delimiterIndex: state.delimiters.length,
    isImage: false,
    sourceIndex: index,
    tokenIndex,
  });
  return index + 1;
}

// oxlint-disable-next-line typescript/prefer-readonly-parameter-types -- appends footnote reference token to inline parser state in place
function tryParseFootnoteReference(state: InlineParseState, index: number): number | undefined {
  const source = state.source;
  const labelEnd = scanFootnoteLabelEnd(source, index);
  if (labelEnd === undefined) {
    return undefined;
  }
  const label = source.slice(index + 2, labelEnd);
  state.tokens.push({ label, type: "footnoteReference" });
  return labelEnd + 1;
}

// oxlint-disable-next-line typescript/prefer-readonly-parameter-types -- resolves link/image bracket in place on inline parser state stacks
function parseBracketClose(state: InlineParseState, index: number): number {
  if (state.brackets.length === 0) {
    state.tokens.push({ text: "]", type: "text" });
    return index + 1;
  }
  const opener = state.brackets.pop();
  if (opener === undefined || !opener.active) {
    state.tokens.push({ text: "]", type: "text" });
    return index + 1;
  }
  const resolved = resolveLinkOrImage(state.source, state.references, opener, index);
  if (resolved === undefined) {
    state.tokens.push({ text: "]", type: "text" });
    return index + 1;
  }
  const innerTokens = state.tokens.splice(opener.tokenIndex + 1);
  const innerDelimiters = state.delimiters.splice(opener.delimiterIndex);
  const tokenShift = -(opener.tokenIndex + 1);
  for (const entry of innerDelimiters) {
    entry.tokenIndex += tokenShift;
  }
  const children = resolveDelimiters(innerTokens, innerDelimiters, 0);
  state.tokens[opener.tokenIndex] = {
    children,
    destination: resolved.destination,
    isEmail: false,
    isImage: opener.isImage,
    title: resolved.title,
    type: "link",
  };
  if (!opener.isImage) {
    deactivateOuterLinks(state.brackets);
  }
  return resolved.nextIndex;
}

// oxlint-disable-next-line typescript/prefer-readonly-parameter-types -- marks enclosing link bracket entries inactive in place
function deactivateOuterLinks(brackets: BracketEntry[]): void {
  for (let index = brackets.length - 1; index >= 0; index--) {
    const bracket = brackets[index];
    if (bracket !== undefined && !bracket.isImage) {
      bracket.active = false;
    }
  }
}

function resolveLinkOrImage(
  source: string,
  references: Readonly<ReadonlyMap<string, LinkReference>>,
  opener: Readonly<BracketEntry>,
  closeIndex: number,
): LinkDestinationResult | undefined {
  const afterClose = closeIndex + 1;
  if (afterClose < source.length && source.charCodeAt(afterClose) === CODE_LPAREN) {
    const inlineTarget = parseInlineLinkTarget(source, afterClose + 1);
    if (inlineTarget !== undefined) {
      return inlineTarget;
    }
  }
  const labelStart = opener.isImage ? opener.sourceIndex + 2 : opener.sourceIndex + 1;
  const innerLabel = source.slice(labelStart, closeIndex);
  if (afterClose < source.length && source.charCodeAt(afterClose) === CODE_LBRACKET) {
    const refLabelEnd = findReferenceLabelEnd(source, afterClose + 1);
    if (refLabelEnd !== undefined) {
      const explicitLabel = source.slice(afterClose + 1, refLabelEnd);
      const lookupKey = normalizeReferenceLabel(
        explicitLabel.length > 0 ? explicitLabel : innerLabel,
      );
      const found = references.get(lookupKey);
      if (found !== undefined) {
        return { destination: found.destination, nextIndex: refLabelEnd + 1, title: found.title };
      }
    }
  }
  const shortcut = references.get(normalizeReferenceLabel(innerLabel));
  if (shortcut !== undefined) {
    return { destination: shortcut.destination, nextIndex: afterClose, title: shortcut.title };
  }
  return undefined;
}

function parseInlineLinkTarget(source: string, start: number): LinkDestinationResult | undefined {
  let cursor = skipInlineWhitespace(source, start);
  if (cursor < source.length && source.charCodeAt(cursor) === CODE_RPAREN) {
    return { destination: "", nextIndex: cursor + 1, title: "" };
  }
  const dest = readLinkDestination(source, cursor);
  if (dest === undefined) {
    return undefined;
  }
  cursor = skipInlineWhitespace(source, dest.nextIndex);
  let title = "";
  if (
    cursor > dest.nextIndex &&
    cursor < source.length &&
    source.charCodeAt(cursor) !== CODE_RPAREN
  ) {
    const titleResult = readLinkTitle(source, cursor);
    if (titleResult === undefined) {
      return undefined;
    }
    title = titleResult.title;
    cursor = skipInlineWhitespace(source, titleResult.nextIndex);
  }
  if (cursor >= source.length || source.charCodeAt(cursor) !== CODE_RPAREN) {
    return undefined;
  }
  return {
    destination: unescapeString(dest.destination),
    nextIndex: cursor + 1,
    title: unescapeString(title),
  };
}

function skipInlineWhitespace(source: string, start: number): number {
  let cursor = start;
  while (cursor < source.length) {
    const code = source.charCodeAt(cursor);
    if (code === CODE_SPACE || code === CODE_TAB || code === CODE_LF) {
      cursor += 1;
    } else {
      break;
    }
  }
  return cursor;
}
