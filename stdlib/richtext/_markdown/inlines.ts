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
  TextToken,
} from "ttunlov:richtext/_markdown/types";
import {
  CODE_AMP,
  CODE_ASTERISK,
  CODE_BACKSLASH,
  CODE_BACKTICK,
  CODE_BANG,
  CODE_CARET,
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
  isASCIIPunctuation,
  isUnicodePunctuation,
  isUnicodeWhitespace,
  normalizeReferenceLabel,
  readLinkDestination,
  readLinkTitle,
  tryDecodeEntityAt,
  unescapeString,
} from "ttunlov:richtext/_markdown/types";

// ---------------------------------------------------------------------------
// Inline parser (linear-time tokenizer + delimiter stack)
// ---------------------------------------------------------------------------

interface InlineParseState {
  readonly brackets: BracketEntry[];
  readonly delimiters: DelimiterEntry[];
  readonly failedCodeSpans: Set<number>;
  readonly references: ReadonlyMap<string, LinkReference>;
  readonly source: string;
  readonly tokens: InlineToken[];
}

/** Parses inline Markdown content into a tree of inline tokens. */
export function parseInlines(
  source: string,
  references: ReadonlyMap<string, LinkReference>,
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
      prev.text = prev.text.slice(0, prev.text.length - trailingSpaces);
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

function parseInlineEntity(state: InlineParseState, index: number): number {
  const entity = tryDecodeEntityAt(state.source, index);
  if (entity !== undefined) {
    state.tokens.push({ text: entity.decoded, type: "text" });
    return index + entity.rawLength;
  }
  state.tokens.push({ text: "&", type: "text" });
  return index + 1;
}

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

function tryParseFootnoteReference(state: InlineParseState, index: number): number | undefined {
  const source = state.source;
  if (index + 2 >= source.length || source.charCodeAt(index + 1) !== CODE_CARET) {
    return undefined;
  }
  let cursor = index + 2;
  while (cursor < source.length) {
    const code = source.charCodeAt(cursor);
    if (code === CODE_RBRACKET) {
      break;
    }
    if (code === CODE_SPACE || code === CODE_TAB || code === CODE_LF || code === CODE_LBRACKET) {
      return undefined;
    }
    cursor += 1;
  }
  if (
    cursor === index + 2 ||
    cursor >= source.length ||
    source.charCodeAt(cursor) !== CODE_RBRACKET
  ) {
    return undefined;
  }
  const label = source.slice(index + 2, cursor);
  state.tokens.push({ label, type: "footnoteReference" });
  return cursor + 1;
}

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
  const resolved = resolveLinkOrImage(state, opener, index);
  if (resolved === undefined) {
    state.tokens.push({ text: "]", type: "text" });
    return index + 1;
  }
  const innerTokens = state.tokens.splice(opener.tokenIndex + 1);
  const innerDelimiters = state.delimiters.splice(opener.delimiterIndex);
  const shiftedDelimiters = shiftDelimiterIndices(innerDelimiters, -(opener.tokenIndex + 1));
  const children = resolveDelimiters(innerTokens, shiftedDelimiters, 0);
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

function shiftDelimiterIndices(delimiters: DelimiterEntry[], delta: number): DelimiterEntry[] {
  return delimiters.map((entry) => ({
    active: entry.active,
    canClose: entry.canClose,
    canOpen: entry.canOpen,
    charCode: entry.charCode,
    length: entry.length,
    originalLength: entry.originalLength,
    tokenIndex: entry.tokenIndex + delta,
  }));
}

function deactivateOuterLinks(brackets: BracketEntry[]): void {
  for (let index = brackets.length - 1; index >= 0; index--) {
    const bracket = brackets[index];
    if (bracket !== undefined && !bracket.isImage) {
      bracket.active = false;
    }
  }
}

function resolveLinkOrImage(
  state: InlineParseState,
  opener: BracketEntry,
  closeIndex: number,
): LinkDestinationResult | undefined {
  const source = state.source;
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
      const found = state.references.get(lookupKey);
      if (found !== undefined) {
        return { destination: found.destination, nextIndex: refLabelEnd + 1, title: found.title };
      }
    }
  }
  const shortcut = state.references.get(normalizeReferenceLabel(innerLabel));
  if (shortcut !== undefined) {
    return { destination: shortcut.destination, nextIndex: afterClose, title: shortcut.title };
  }
  return undefined;
}

function findReferenceLabelEnd(source: string, start: number): number | undefined {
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

// ---------------------------------------------------------------------------
// Delimiter resolution (emphasis, strong, and strikethrough)
// ---------------------------------------------------------------------------

interface EmphasisRange {
  readonly closeTokenIndex: number;
  readonly openTokenIndex: number;
  readonly tag: "del" | "em" | "strong";
}

function resolveDelimiters(
  tokens: InlineToken[],
  delimiters: DelimiterEntry[],
  bottom: number,
): readonly InlineToken[] {
  if (delimiters.length === 0) {
    return tokens;
  }
  const openersBottom = new Map<number, number>();
  const ranges: EmphasisRange[] = [];
  let closerIndex = bottom;
  while (closerIndex < delimiters.length) {
    const closer = delimiters[closerIndex];
    if (closer === undefined || !closer.active || !closer.canClose || closer.length === 0) {
      closerIndex += 1;
      continue;
    }
    const bottomKey = delimiterBottomKey(closer);
    const minOpener = openersBottom.get(bottomKey) ?? bottom - 1;
    const openerIndex = findMatchingOpener(delimiters, closerIndex, minOpener);
    if (openerIndex === -1) {
      openersBottom.set(bottomKey, closerIndex - 1);
      if (!closer.canOpen) {
        closer.active = false;
      }
      closerIndex += 1;
      continue;
    }
    applyDelimiterMatch(tokens, delimiters, openerIndex, closerIndex, ranges);
    if (closer.length === 0) {
      closerIndex += 1;
    }
  }
  if (ranges.length === 0) {
    return tokens;
  }
  return buildTokenTree(tokens, ranges, 0, tokens.length);
}

function delimiterBottomKey(closer: DelimiterEntry): number {
  const mod = closer.originalLength % 3;
  const canOpenFlag = closer.canOpen ? 1 : 0;
  return (closer.charCode << 4) | (mod << 1) | canOpenFlag;
}

function findMatchingOpener(
  delimiters: readonly DelimiterEntry[],
  closerIndex: number,
  minOpener: number,
): number {
  const closer = delimiters[closerIndex];
  if (closer === undefined) {
    return -1;
  }
  for (let index = closerIndex - 1; index > minOpener; index--) {
    const opener = delimiters[index];
    if (
      opener === undefined ||
      !opener.active ||
      !opener.canOpen ||
      opener.length === 0 ||
      opener.charCode !== closer.charCode
    ) {
      continue;
    }
    if (closer.charCode === CODE_TILDE) {
      if (opener.length === closer.length) {
        return index;
      }
      continue;
    }
    if (
      (opener.canClose || closer.canOpen) &&
      closer.originalLength % 3 !== 0 &&
      (opener.originalLength + closer.originalLength) % 3 === 0
    ) {
      continue;
    }
    return index;
  }
  return -1;
}

function applyDelimiterMatch(
  tokens: InlineToken[],
  delimiters: DelimiterEntry[],
  openerIndex: number,
  closerIndex: number,
  ranges: EmphasisRange[],
): void {
  const opener = delimiters[openerIndex];
  const closer = delimiters[closerIndex];
  if (opener === undefined || closer === undefined) {
    return;
  }
  const useDelims =
    closer.charCode === CODE_TILDE
      ? closer.length
      : opener.length >= 2 && closer.length >= 2
        ? 2
        : 1;
  opener.length -= useDelims;
  closer.length -= useDelims;
  const openToken = tokens[opener.tokenIndex] as TextToken;
  const closeToken = tokens[closer.tokenIndex] as TextToken;
  openToken.text = openToken.text.slice(0, opener.length);
  closeToken.text = closeToken.text.slice(0, closer.length);
  for (let between = openerIndex + 1; between < closerIndex; between++) {
    const entry = delimiters[between];
    if (entry !== undefined) {
      entry.active = false;
    }
  }
  const tag: "del" | "em" | "strong" =
    closer.charCode === CODE_TILDE ? "del" : useDelims === 2 ? "strong" : "em";
  ranges.push({ closeTokenIndex: closer.tokenIndex, openTokenIndex: opener.tokenIndex, tag });
}

function buildTokenTree(
  tokens: readonly InlineToken[],
  ranges: readonly EmphasisRange[],
  start: number,
  end: number,
): InlineToken[] {
  const result: InlineToken[] = [];
  let cursor = start;
  while (cursor < end) {
    const outermost = findOutermostRangeAt(ranges, cursor, end);
    if (outermost !== undefined) {
      const innerRanges = ranges.filter(
        (range) =>
          range !== outermost &&
          range.openTokenIndex >= outermost.openTokenIndex &&
          range.closeTokenIndex <= outermost.closeTokenIndex,
      );
      const children = buildTokenTree(
        tokens,
        innerRanges,
        outermost.openTokenIndex,
        outermost.closeTokenIndex + 1,
      );
      result.push({ children, tag: outermost.tag, type: "emphasis" });
      cursor = outermost.closeTokenIndex + 1;
      continue;
    }
    const token = tokens[cursor];
    if (token !== undefined && (token.type !== "text" || token.text.length > 0)) {
      result.push(token);
    }
    cursor += 1;
  }
  return result;
}

function findOutermostRangeAt(
  ranges: readonly EmphasisRange[],
  openIndex: number,
  maxEnd: number,
): EmphasisRange | undefined {
  let best: EmphasisRange | undefined;
  for (const range of ranges) {
    if (
      range.openTokenIndex === openIndex &&
      range.closeTokenIndex < maxEnd &&
      (best === undefined || range.closeTokenIndex >= best.closeTokenIndex)
    ) {
      best = range;
    }
  }
  return best;
}
