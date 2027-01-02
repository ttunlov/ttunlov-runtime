/**
 * Character classification, whitespace, comment, and newline cursor helpers for the TOML parser.
 *
 * @module ttunlov:serialize/_toml/cursor
 * @internal
 */
/* oxlint-disable unicorn/prefer-code-point -- hot ASCII-only byte/delimiter scanner uses charCodeAt */
import type { ParserState } from "ttunlov:serialize/_toml/types";

export function createSyntaxError(
  state: Readonly<Pick<ParserState, "source" | "length" | "position">>,
  message: string,
): SyntaxError {
  return new SyntaxError(`${message} at index ${String(state.position)}`);
}

export function isHorizontalWhitespace(characterCode: number): boolean {
  return characterCode === 0x20 /* space */ || characterCode === 0x09; /* tab */
}

export function isAsciiDigit(characterCode: number): boolean {
  return characterCode >= 0x30 && characterCode <= 0x39;
}

export function isHexDigit(characterCode: number): boolean {
  return (
    isAsciiDigit(characterCode) ||
    (characterCode >= 0x41 && characterCode <= 0x46) ||
    (characterCode >= 0x61 && characterCode <= 0x66)
  );
}

export function isBareKeyCharacter(characterCode: number): boolean {
  return (
    (characterCode >= 0x41 && characterCode <= 0x5a) ||
    (characterCode >= 0x61 && characterCode <= 0x7a) ||
    isAsciiDigit(characterCode) ||
    characterCode === 0x5f /* _ */ ||
    characterCode === 0x2d /* - */
  );
}

export function isDisallowedControlCharacter(characterCode: number): boolean {
  return (
    (characterCode >= 0x00 && characterCode <= 0x08) ||
    (characterCode >= 0x0a && characterCode <= 0x1f) ||
    characterCode === 0x7f
  );
}

export function isNewlineStart(
  state: Readonly<Pick<ParserState, "source" | "length" | "position">>,
): boolean {
  const characterCode = state.source.charCodeAt(state.position);
  if (characterCode === 0x0a /* \n */) {
    return true;
  }
  if (characterCode === 0x0d /* \r */) {
    if (state.source.charCodeAt(state.position + 1) === 0x0a /* \n */) {
      return true;
    }
    throw createSyntaxError(state, "Bare carriage return is not allowed in TOML");
  }
  return false;
}

export function consumeNewline(
  // oxlint-disable-next-line typescript/prefer-readonly-parameter-types -- advances TOML parser cursor in place
  state: ParserState,
): void {
  const characterCode = state.source.charCodeAt(state.position);
  if (characterCode === 0x0a /* \n */) {
    state.position += 1;
    return;
  }
  if (characterCode === 0x0d && state.source.charCodeAt(state.position + 1) === 0x0a) {
    state.position += 2;
    return;
  }
  throw createSyntaxError(state, "Expected newline");
}

export function skipHorizontalWhitespace(
  // oxlint-disable-next-line typescript/prefer-readonly-parameter-types -- advances TOML parser cursor in place
  state: ParserState,
): void {
  while (
    state.position < state.length &&
    isHorizontalWhitespace(state.source.charCodeAt(state.position))
  ) {
    state.position += 1;
  }
}

export function skipWhitespaceAndComments(
  // oxlint-disable-next-line typescript/prefer-readonly-parameter-types -- advances TOML parser cursor in place
  state: ParserState,
): void {
  while (state.position < state.length) {
    const characterCode = state.source.charCodeAt(state.position);
    if (isHorizontalWhitespace(characterCode)) {
      state.position += 1;
      continue;
    }
    if (isNewlineStart(state)) {
      consumeNewline(state);
      continue;
    }
    if (characterCode === 0x23 /* # */) {
      skipComment(state);
      continue;
    }
    break;
  }
}

export function skipComment(
  // oxlint-disable-next-line typescript/prefer-readonly-parameter-types -- advances TOML parser cursor in place
  state: ParserState,
): void {
  state.position += 1;
  while (state.position < state.length) {
    const characterCode = state.source.charCodeAt(state.position);
    if (characterCode === 0x0a || characterCode === 0x0d) {
      return;
    }
    if (isDisallowedControlCharacter(characterCode)) {
      throw createSyntaxError(state, "Invalid control character in comment");
    }
    state.position += 1;
  }
}

export function expectLineEnd(
  // oxlint-disable-next-line typescript/prefer-readonly-parameter-types -- advances TOML parser cursor in place
  state: ParserState,
  message: string,
): void {
  if (state.position >= state.length) {
    return;
  }
  if (isNewlineStart(state)) {
    consumeNewline(state);
    return;
  }
  throw createSyntaxError(state, message);
}

export function isValueTerminator(
  state: Readonly<Pick<ParserState, "source" | "length" | "position">>,
): boolean {
  if (state.position >= state.length) {
    return true;
  }
  const characterCode = state.source.charCodeAt(state.position);
  return (
    isHorizontalWhitespace(characterCode) ||
    characterCode === 0x0a ||
    characterCode === 0x0d ||
    characterCode === 0x23 /* # */ ||
    characterCode === 0x2c /* , */ ||
    characterCode === 0x5d /* ] */ ||
    characterCode === 0x7d /* } */
  );
}
