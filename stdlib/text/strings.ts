/**
 * `ttunlov:text/strings`: Provides string trimming, padding, splitting, and transformation utilities.
 *
 * @module
 */

function buildCodePointSet(characters: string): ReadonlySet<number> {
  const codePoints = new Set<number>();
  for (const character of characters) {
    const codePoint = character.codePointAt(0);
    if (codePoint !== undefined) {
      codePoints.add(codePoint);
    }
  }
  return codePoints;
}

function findTrimStartIndex(input: string, codePoints: ReadonlySet<number>): number {
  let index = 0;
  while (index < input.length) {
    const codePoint = input.codePointAt(index);
    if (codePoint === undefined || !codePoints.has(codePoint)) {
      break;
    }
    index += codePoint > 0xff_ff ? 2 : 1;
  }
  return index;
}

function findTrimEndIndex(
  input: string,
  minimumIndex: number,
  codePoints: ReadonlySet<number>,
): number {
  let end = input.length;
  while (end > minimumIndex) {
    let width = 1;
    let codePoint = input.codePointAt(end - 1);
    if (end - 2 >= minimumIndex) {
      const pairCodePoint = input.codePointAt(end - 2);
      if (pairCodePoint !== undefined && pairCodePoint > 0xff_ff) {
        codePoint = pairCodePoint;
        width = 2;
      }
    }
    if (codePoint === undefined || !codePoints.has(codePoint)) {
      break;
    }
    end -= width;
  }
  return end;
}

function trimWithOptionalCharacters(
  input: string,
  characters: string | undefined,
  trimWhitespace: () => string,
  trimCodePoints: (codePoints: ReadonlySet<number>) => string,
): string {
  if (characters === undefined) {
    return trimWhitespace();
  }
  if (input.length === 0 || characters.length === 0) {
    return input;
  }
  return trimCodePoints(buildCodePointSet(characters));
}

/**
 * Removes leading and trailing characters contained in `characters` from
 * `input`, or removes leading and trailing whitespace when `characters` is
 * omitted.
 *
 * @param input Input string to trim.
 * @param characters Optional string whose Unicode characters should be removed from both ends.
 * @returns Trimmed string.
 *
 * @example
 * ```ts
 * import { trimCharacters } from "ttunlov:text/strings";
 *
 * console.log(trimCharacters("///hello/world///", "/")); // "hello/world"
 * console.log(trimCharacters("  hello  ")); // "hello"
 * ```
 */
export function trimCharacters(input: string, characters?: string | undefined): string {
  return trimWithOptionalCharacters(
    input,
    characters,
    () => input.trim(),
    (codePoints) => {
      const start = findTrimStartIndex(input, codePoints);
      const end = findTrimEndIndex(input, start, codePoints);
      return input.slice(start, end);
    },
  );
}

/**
 * Removes leading characters contained in `characters` from `input`, or
 * removes leading whitespace when `characters` is omitted.
 *
 * @param input Input string to trim.
 * @param characters Optional string whose Unicode characters should be removed from the start.
 * @returns Start-trimmed string.
 *
 * @example
 * ```ts
 * import { trimStartCharacters } from "ttunlov:text/strings";
 *
 * console.log(trimStartCharacters("00042", "0")); // "42"
 * console.log(trimStartCharacters("  hello  ")); // "hello  "
 * ```
 */
export function trimStartCharacters(input: string, characters?: string | undefined): string {
  return trimWithOptionalCharacters(
    input,
    characters,
    () => input.trimStart(),
    (codePoints) => input.slice(findTrimStartIndex(input, codePoints)),
  );
}

/**
 * Removes trailing characters contained in `characters` from `input`, or
 * removes trailing whitespace when `characters` is omitted.
 *
 * @param input Input string to trim.
 * @param characters Optional string whose Unicode characters should be removed from the end.
 * @returns End-trimmed string.
 *
 * @example
 * ```ts
 * import { trimEndCharacters } from "ttunlov:text/strings";
 *
 * console.log(trimEndCharacters("hello!!!", "!")); // "hello"
 * console.log(trimEndCharacters("  hello  ")); // "  hello"
 * ```
 */
export function trimEndCharacters(input: string, characters?: string | undefined): string {
  return trimWithOptionalCharacters(
    input,
    characters,
    () => input.trimEnd(),
    (codePoints) => input.slice(0, findTrimEndIndex(input, 0, codePoints)),
  );
}
