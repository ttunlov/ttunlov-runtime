/**
 * Numeric and date-time literal parsers for TOML documents.
 *
 * @module ttunlov:serialize/_toml/scalars
 * @internal
 */
/* oxlint-disable unicorn/prefer-code-point -- hot ASCII-only byte/delimiter scanner uses charCodeAt */
import type { ParserState } from "ttunlov:serialize/_toml/types";
import {
  createSyntaxError,
  isAsciiDigit,
  isHexDigit,
  isValueTerminator,
} from "ttunlov:serialize/_toml/cursor";

const HEX_INTEGER_PATTERN = /^0x[0-9A-Fa-f](?:_?[0-9A-Fa-f])*$/u;
const OCTAL_INTEGER_PATTERN = /^0o[0-7](?:_?[0-7])*$/u;
const BINARY_INTEGER_PATTERN = /^0b[01](?:_?[01])*$/u;
const DECIMAL_INTEGER_PATTERN = /^[+-]?(?:0|[1-9](?:_?[0-9])*)$/u;
const DECIMAL_FLOAT_PATTERN =
  /^[+-]?(?:0|[1-9](?:_?[0-9])*)(?:\.[0-9](?:_?[0-9])*(?:[eE][+-]?[0-9](?:_?[0-9])*)?|[eE][+-]?[0-9](?:_?[0-9])*)$/u;

export function parseNumberOrDateTime(
  // oxlint-disable-next-line typescript/prefer-readonly-parameter-types -- advances TOML parser cursor in place
  state: ParserState,
): number | string {
  const start = state.position;
  const firstCharacter = state.source.charCodeAt(start);

  if (
    firstCharacter === 0x69 ||
    firstCharacter === 0x6e ||
    ((firstCharacter === 0x2b || firstCharacter === 0x2d) &&
      (state.source.startsWith("inf", start + 1) || state.source.startsWith("nan", start + 1)))
  ) {
    return parseSpecialFloat(state);
  }

  // Check for date or time patterns before parsing as number.
  if (isDateOrTimeLookahead(state)) {
    return parseDateTimeString(state);
  }

  return parseNumericLiteral(state);
}

function parseSpecialFloat(
  // oxlint-disable-next-line typescript/prefer-readonly-parameter-types -- advances TOML parser cursor in place
  state: ParserState,
): number {
  const start = state.position;
  let sign = 1;
  const firstCharacter = state.source.charCodeAt(state.position);
  if (firstCharacter === 0x2b /* + */) {
    state.position += 1;
  } else if (firstCharacter === 0x2d /* - */) {
    sign = -1;
    state.position += 1;
  }

  if (state.source.startsWith("inf", state.position)) {
    state.position += 3;
    if (isValueTerminator(state)) {
      return sign === -1 ? Number.NEGATIVE_INFINITY : Number.POSITIVE_INFINITY;
    }
  } else if (state.source.startsWith("nan", state.position)) {
    state.position += 3;
    if (isValueTerminator(state)) {
      return Number.NaN;
    }
  }

  state.position = start;
  throw createSyntaxError(state, "Invalid special float literal");
}

function isDateOrTimeLookahead(
  state: Readonly<Pick<ParserState, "source" | "length" | "position">>,
): boolean {
  const slice = state.source.slice(state.position, state.position + 11);
  if (/^\d{4}-\d{2}-\d{2}/u.test(slice)) {
    return true;
  }
  return /^\d{2}:\d{2}:\d{2}/u.test(slice);
}

function parseDateTimeString(
  // oxlint-disable-next-line typescript/prefer-readonly-parameter-types -- advances TOML parser cursor in place
  state: ParserState,
): string {
  const start = state.position;
  const slice = state.source.slice(start);

  // Offset date-time or local date-time (allows 'T', 't', or single space delimiter).
  const dateTimeMatch =
    /^(\d{4})-(\d{2})-(\d{2})(?:([Tt ])(\d{2}):(\d{2}):(\d{2})(?:\.(\d+))?(Z|z|([+-])(\d{2}):(\d{2}))?)?/u.exec(
      slice,
    );
  if (dateTimeMatch !== null) {
    const year = Number(dateTimeMatch[1]);
    const month = Number(dateTimeMatch[2]);
    const day = Number(dateTimeMatch[3]);
    const dateError = validateCalendarDate(year, month, day);
    if (dateError !== undefined) {
      throw createSyntaxError(state, dateError);
    }

    const hasTime = dateTimeMatch[4] !== undefined;
    if (hasTime) {
      const hour = Number(dateTimeMatch[5]);
      const minute = Number(dateTimeMatch[6]);
      const second = Number(dateTimeMatch[7]);
      const timeError = validateClockTime(hour, minute, second);
      if (timeError !== undefined) {
        throw createSyntaxError(state, timeError);
      }

      const offsetSign = dateTimeMatch[10];
      if (offsetSign !== undefined) {
        const offsetHour = Number(dateTimeMatch[11]);
        const offsetMinute = Number(dateTimeMatch[12]);
        if (offsetHour > 23 || offsetMinute > 59) {
          throw createSyntaxError(state, "Invalid timezone offset in date-time");
        }
      }
    }

    const token = dateTimeMatch[0];
    state.position += token.length;
    if (!isValueTerminator(state)) {
      throw createSyntaxError(state, "Unexpected trailing characters after date-time");
    }
    return token;
  }

  // Local time: HH:MM:SS(.frac)?
  const timeMatch = /^(\d{2}):(\d{2}):(\d{2})(?:\.(\d+))?/u.exec(slice);
  if (timeMatch !== null) {
    const hour = Number(timeMatch[1]);
    const minute = Number(timeMatch[2]);
    const second = Number(timeMatch[3]);
    const timeError = validateClockTime(hour, minute, second);
    if (timeError !== undefined) {
      throw createSyntaxError(state, timeError);
    }

    const token = timeMatch[0];
    state.position += token.length;
    if (!isValueTerminator(state)) {
      throw createSyntaxError(state, "Unexpected trailing characters after time");
    }
    return token;
  }

  throw createSyntaxError(state, "Invalid date or time literal");
}

function validateCalendarDate(year: number, month: number, day: number): string | undefined {
  if (month < 1 || month > 12) {
    return "Invalid month in date literal";
  }
  const isLeapYear = (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0;
  const daysInMonth =
    [31, isLeapYear ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31][month - 1] ?? 0;
  if (day < 1 || day > daysInMonth) {
    return "Invalid day in date literal";
  }
  return undefined;
}

function validateClockTime(hour: number, minute: number, second: number): string | undefined {
  if (hour > 23 || minute > 59 || second > 60) {
    return "Invalid time component in date-time or time literal";
  }
  return undefined;
}

function parseNumericLiteral(
  // oxlint-disable-next-line typescript/prefer-readonly-parameter-types -- advances TOML parser cursor in place
  state: ParserState,
): number {
  const start = state.position;
  let end = start;
  while (end < state.length) {
    const characterCode = state.source.charCodeAt(end);
    if (
      isAsciiDigit(characterCode) ||
      isHexDigit(characterCode) ||
      characterCode === 0x5f /* _ */ ||
      characterCode === 0x2b /* + */ ||
      characterCode === 0x2d /* - */ ||
      characterCode === 0x2e /* . */ ||
      characterCode === 0x78 /* x */ ||
      characterCode === 0x6f /* o */ ||
      characterCode === 0x62 /* b */
    ) {
      end += 1;
      continue;
    }
    break;
  }

  const rawToken = state.source.slice(start, end);
  state.position = end;
  if (!isValueTerminator(state) || rawToken.length === 0) {
    throw createSyntaxError(state, `Invalid numeric literal '${rawToken}'`);
  }

  if (HEX_INTEGER_PATTERN.test(rawToken)) {
    return Number.parseInt(rawToken.slice(2).replaceAll("_", ""), 16);
  }
  if (OCTAL_INTEGER_PATTERN.test(rawToken)) {
    return Number.parseInt(rawToken.slice(2).replaceAll("_", ""), 8);
  }
  if (BINARY_INTEGER_PATTERN.test(rawToken)) {
    return Number.parseInt(rawToken.slice(2).replaceAll("_", ""), 2);
  }

  if (DECIMAL_INTEGER_PATTERN.test(rawToken)) {
    return Number(rawToken.replaceAll("_", ""));
  }

  if (DECIMAL_FLOAT_PATTERN.test(rawToken)) {
    return Number(rawToken.replaceAll("_", ""));
  }

  throw createSyntaxError(state, `Invalid numeric literal '${rawToken}'`);
}
