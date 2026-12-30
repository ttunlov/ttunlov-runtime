/**
 * `ttunlov:text/glob`: Compiles and matches glob patterns against paths and strings.
 */
import type { Disposable } from "ttunlov:shared/types";

/**
 * Configuration dictionary accepted by `createGlobMatcher()` and `test()`.
 *
 * @example
 * ```ts
 * import type { GlobOptions } from "ttunlov:text/glob";
 *
 * const options: GlobOptions = { caseInsensitive: true, literalSeparator: true };
 * ```
 */
export interface GlobOptions {
  /**
   * Treat pattern matching as case-insensitive.
   *
   * @default `false`
   */
  readonly caseInsensitive?: boolean;
  /**
   * Prevent `*` and `?` from matching path separators (`/`).
   *
   * @default `true`
   */
  readonly literalSeparator?: boolean;
}

/**
 * Compiled, reusable glob pattern matcher supporting single or multi-pattern
 * matching.
 *
 * @example
 * ```ts
 * import type { GlobMatcher } from "ttunlov:text/glob";
 * import { createGlobMatcher } from "ttunlov:text/glob";
 *
 * using matcher: GlobMatcher = createGlobMatcher("src/**\/*.ts");
 * console.log(matcher.test("src/mod.ts"));
 * ```
 */
export interface GlobMatcher extends Disposable {
  /** Whether case-insensitive matching is enabled. */
  readonly caseInsensitive: boolean;
  /** `true` after this matcher has been disposed. */
  readonly disposed: boolean;
  /** Whether `*` and `?` are prevented from matching path separators (`/`). */
  readonly literalSeparator: boolean;
  /** Original pattern list compiled into this matcher. */
  readonly patterns: readonly string[];
  /** Evaluates to `"GlobMatcher"`. */
  readonly [Symbol.toStringTag]: string;
  /**
   * Filters `inputs`, returning only entries that match at least one pattern.
   *
   * @param inputs Input strings to test.
   * @returns Matching input strings in original order.
   */
  filter(inputs: readonly string[]): readonly string[];
  /**
   * Returns the zero-based indices of all patterns that match `input`.
   *
   * @param input Input string to test.
   * @returns Zero-based indices of matching patterns.
   */
  matches(input: string): readonly number[];
  /**
   * Returns `true` if `input` matches any pattern in this matcher.
   *
   * @param input Input string to test.
   * @returns `true` when at least one pattern matches `input`.
   */
  test(input: string): boolean;
  /** Marks this matcher as disposed. */
  [Symbol.dispose](): void;
}

const REGEX_METACHARACTERS = new Set([".", "+", "^", "$", "(", ")", "|", "\\", "[", "]", "{", "}"]);

function escapeRegexCharacter(character: string): string {
  return REGEX_METACHARACTERS.has(character) ? `\\${character}` : character;
}

interface ParseSegmentResult {
  readonly nextIndex: number;
  readonly regexSource: string;
}

function compileCharacterClass(
  pattern: string,
  openingBracketIndex: number,
  literalSeparator: boolean,
): ParseSegmentResult {
  let index = openingBracketIndex + 1;
  if (index >= pattern.length) {
    throw new SyntaxError(`Unclosed character class '[' in glob pattern: ${pattern}`);
  }

  let isNegated = false;
  const firstCharacter = pattern.charAt(index);
  if (firstCharacter === "!" || firstCharacter === "^") {
    isNegated = true;
    index += 1;
  }

  let classBody = isNegated && literalSeparator ? "/" : "";
  let hasContent = false;

  while (index < pattern.length) {
    const character = pattern.charAt(index);
    if (character === "]" && hasContent) {
      const prefix = isNegated ? "[^" : "[";
      return {
        nextIndex: index + 1,
        regexSource: `${prefix}${classBody}]`,
      };
    }

    if (character === "\\") {
      if (index + 1 >= pattern.length) {
        throw new SyntaxError(`Unclosed character class '[' in glob pattern: ${pattern}`);
      }
      const escapedCharacter = pattern.charAt(index + 1);
      classBody += escapeRegexCharacter(escapedCharacter);
      hasContent = true;
      index += 2;
      continue;
    }

    if (character === "]") {
      classBody += "\\]";
    } else if (character === "[") {
      classBody += "\\[";
    } else {
      classBody += character;
    }

    hasContent = true;
    index += 1;
  }

  throw new SyntaxError(`Unclosed character class '[' in glob pattern: ${pattern}`);
}

function compileBraceGroup(
  pattern: string,
  openingBraceIndex: number,
  literalSeparator: boolean,
  isAtPathSegmentStart: boolean,
): ParseSegmentResult {
  const alternatives: string[] = [];
  let index = openingBraceIndex + 1;

  while (index < pattern.length) {
    const branch = compileGlobSegment(pattern, index, literalSeparator, true, isAtPathSegmentStart);
    alternatives.push(branch.regexSource);
    index = branch.nextIndex;

    if (index >= pattern.length) {
      break;
    }

    const delimiter = pattern.charAt(index);
    if (delimiter === ",") {
      index += 1;
      continue;
    }
    if (delimiter === "}") {
      return {
        nextIndex: index + 1,
        regexSource: `(?:${alternatives.join("|")})`,
      };
    }
  }

  throw new SyntaxError(`Unclosed brace group '{' in glob pattern: ${pattern}`);
}

function compileGlobSegment(
  pattern: string,
  startIndex: number,
  literalSeparator: boolean,
  isInsideBraceGroup: boolean,
  startsAtPathSegment = true,
): ParseSegmentResult {
  let regexSource = "";
  let index = startIndex;
  let isAtPathSegmentStart = startsAtPathSegment;

  while (index < pattern.length) {
    const character = pattern.charAt(index);

    if (isInsideBraceGroup && (character === "," || character === "}")) {
      return { nextIndex: index, regexSource };
    }

    if (character === "}") {
      throw new SyntaxError(`Unmatched closing brace '}' in glob pattern: ${pattern}`);
    }

    if (character === "\\") {
      if (index + 1 < pattern.length) {
        regexSource += escapeRegexCharacter(pattern.charAt(index + 1));
        index += 2;
      } else {
        regexSource += "\\\\";
        index += 1;
      }
      isAtPathSegmentStart = false;
      continue;
    }

    if (character === "[") {
      const compiledClass = compileCharacterClass(pattern, index, literalSeparator);
      regexSource += compiledClass.regexSource;
      index = compiledClass.nextIndex;
      isAtPathSegmentStart = false;
      continue;
    }

    if (character === "{") {
      const compiledBrace = compileBraceGroup(
        pattern,
        index,
        literalSeparator,
        isAtPathSegmentStart,
      );
      regexSource += compiledBrace.regexSource;
      index = compiledBrace.nextIndex;
      isAtPathSegmentStart = false;
      continue;
    }

    if (character === "?") {
      regexSource += literalSeparator ? "[^/]" : "[\\s\\S]";
      index += 1;
      isAtPathSegmentStart = false;
      continue;
    }

    if (character === "*") {
      let starEndIndex = index;
      while (starEndIndex < pattern.length && pattern.charAt(starEndIndex) === "*") {
        starEndIndex += 1;
      }
      const isDoubleStar = starEndIndex - index >= 2;
      index = starEndIndex;

      if (!literalSeparator) {
        regexSource += "[\\s\\S]*";
        isAtPathSegmentStart = false;
        continue;
      }

      if (isDoubleStar) {
        if (isAtPathSegmentStart && index < pattern.length && pattern.charAt(index) === "/") {
          regexSource += "(?:[\\s\\S]*/)?";
          index += 1;
          isAtPathSegmentStart = true;
        } else {
          regexSource += "[\\s\\S]*";
          isAtPathSegmentStart = false;
        }
        continue;
      }

      regexSource += "[^/]*";
      isAtPathSegmentStart = false;
      continue;
    }

    regexSource += escapeRegexCharacter(character);
    isAtPathSegmentStart = character === "/";
    index += 1;
  }

  return { nextIndex: index, regexSource };
}

function compileGlobPattern(
  pattern: string,
  caseInsensitive: boolean,
  literalSeparator: boolean,
): RegExp {
  const compiled = compileGlobSegment(pattern, 0, literalSeparator, false);
  const flags = caseInsensitive ? "i" : "";
  return new RegExp(`^${compiled.regexSource}$`, flags);
}

/**
 * Compiles one or more glob patterns into a reusable `GlobMatcher`.
 *
 * Supports `*`, `**`, `?`, character classes (`[a-z]`, `[!0-9]`), and brace
 * alternations (`{ts,svelte}`).
 *
 * @param patterns Single glob pattern or array of glob patterns.
 * @param options Optional matching behavior flags.
 * @returns Disposable `GlobMatcher` handle.
 * @throws `SyntaxError` When any pattern contains invalid glob syntax.
 *
 * @example
 * ```ts
 * import { createGlobMatcher } from "ttunlov:text/glob";
 *
 * using matcher = createGlobMatcher(["src/**\/*.{ts,svelte}", "docs/**\/*.md"]);
 * console.log(matcher.test("src/ui/App.svelte"));
 * console.log(matcher.filter(["src/mod.ts", "README.txt", "docs/guide.md"]));
 * ```
 */
export function createGlobMatcher(
  patterns: string | readonly string[],
  options?: GlobOptions,
): GlobMatcher {
  const normalizedPatterns = typeof patterns === "string" ? [patterns] : patterns.map(String);
  const frozenPatterns: readonly string[] = [...normalizedPatterns];
  const caseInsensitive = options?.caseInsensitive ?? false;
  const literalSeparator = options?.literalSeparator ?? true;

  const compiledExpressions = normalizedPatterns.map((pattern) =>
    compileGlobPattern(pattern, caseInsensitive, literalSeparator),
  );

  let isDisposed = false;

  function ensureOpen(): void {
    if (isDisposed) {
      throw new TypeError("GlobMatcher has been disposed");
    }
  }

  return {
    get [Symbol.toStringTag](): string {
      return "GlobMatcher";
    },
    get patterns(): readonly string[] {
      return frozenPatterns;
    },
    get caseInsensitive(): boolean {
      return caseInsensitive;
    },
    get literalSeparator(): boolean {
      return literalSeparator;
    },
    get disposed(): boolean {
      return isDisposed;
    },
    test(input: string): boolean {
      ensureOpen();
      const candidate = String(input);
      return compiledExpressions.some((expression) => expression.test(candidate));
    },
    matches(input: string): readonly number[] {
      ensureOpen();
      const candidate = String(input);
      const matchingIndices: number[] = [];
      for (const [patternIndex, expression] of compiledExpressions.entries()) {
        if (expression.test(candidate)) {
          matchingIndices.push(patternIndex);
        }
      }
      return matchingIndices;
    },
    filter(inputs: readonly string[]): readonly string[] {
      ensureOpen();
      const matchedEntries: string[] = [];
      for (const entry of inputs) {
        const candidate = String(entry);
        if (compiledExpressions.some((expression) => expression.test(candidate))) {
          matchedEntries.push(candidate);
        }
      }
      return matchedEntries;
    },
    [Symbol.dispose](): void {
      if (isDisposed) {
        return;
      }
      isDisposed = true;
    },
  };
}

/**
 * Tests whether `input` matches a single glob `pattern` in one call.
 *
 * @param pattern Glob pattern string.
 * @param input Path or string to test.
 * @param options Optional matching behavior flags.
 * @returns `true` if `input` matches `pattern`, otherwise `false`.
 * @throws `SyntaxError` When `pattern` contains invalid glob syntax.
 *
 * @example
 * ```ts
 * import * as Glob from "ttunlov:text/glob";
 *
 * console.log(Glob.test("src/**\/*.ts", "src/app/mod.ts"));
 * ```
 */
export function test(pattern: string, input: string, options?: GlobOptions): boolean {
  const compiledExpression = compileGlobPattern(
    String(pattern),
    options?.caseInsensitive ?? false,
    options?.literalSeparator ?? true,
  );
  return compiledExpression.test(String(input));
}

/**
 * Returns `true` if `pattern` contains glob metacharacters (`*`, `?`, `[`, or `{`).
 *
 * @param pattern Candidate path or glob pattern string.
 * @returns Whether `pattern` contains glob syntax characters.
 *
 * @example
 * ```ts
 * import { hasGlobSyntax } from "ttunlov:text/glob";
 *
 * console.log(hasGlobSyntax("src/**\/*.ts")); // true
 * console.log(hasGlobSyntax("src/mod.ts")); // false
 * ```
 */
export function hasGlobSyntax(pattern: string): boolean {
  return /[*?[{]/u.test(pattern);
}
