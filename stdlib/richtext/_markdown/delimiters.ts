/**
 * `ttunlov:richtext/_markdown/delimiters`: Emphasis, strong, and strikethrough
 * delimiter-stack resolution and token-tree construction for
 * `stdlib/richtext/markdown.ts`. Not part of the public API surface.
 *
 * @module
 * @internal
 */
import type { DelimiterEntry, InlineToken } from "ttunlov:richtext/_markdown/types";
import { CODE_TILDE } from "ttunlov:richtext/_markdown/types";

interface EmphasisRange {
  readonly closeTokenIndex: number;
  readonly openTokenIndex: number;
  readonly tag: "del" | "em" | "strong";
}

/** Resolves emphasis and strikethrough delimiters into a nested inline token tree. */
export function resolveDelimiters(
  // oxlint-disable-next-line typescript/prefer-readonly-parameter-types -- trims delimiter token text in place for linear-time resolution
  tokens: InlineToken[],
  // oxlint-disable-next-line typescript/prefer-readonly-parameter-types -- updates active flags and remaining counts on delimiter stack in place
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

function delimiterBottomKey(closer: Readonly<DelimiterEntry>): number {
  const mod = closer.originalLength % 3;
  const canOpenFlag = closer.canOpen ? 1 : 0;
  return (closer.charCode << 4) | (mod << 1) | canOpenFlag;
}

function findMatchingOpener(
  delimiters: readonly Readonly<DelimiterEntry>[],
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
  // oxlint-disable-next-line typescript/prefer-readonly-parameter-types -- trims matched delimiter token text in place
  tokens: InlineToken[],
  // oxlint-disable-next-line typescript/prefer-readonly-parameter-types -- updates matched and intermediate delimiter entries in place
  delimiters: DelimiterEntry[],
  openerIndex: number,
  closerIndex: number,
  // oxlint-disable-next-line typescript/prefer-readonly-parameter-types -- appends matched emphasis range to accumulator in place
  ranges: EmphasisRange[],
): void {
  const opener = delimiters[openerIndex];
  const closer = delimiters[closerIndex];
  if (opener === undefined || closer === undefined) {
    return;
  }
  const openToken = tokens[opener.tokenIndex];
  const closeToken = tokens[closer.tokenIndex];
  if (openToken?.type !== "text" || closeToken?.type !== "text") {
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
  tokens[opener.tokenIndex] = { text: openToken.text.slice(0, opener.length), type: "text" };
  tokens[closer.tokenIndex] = { text: closeToken.text.slice(0, closer.length), type: "text" };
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
