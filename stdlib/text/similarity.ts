/**
 * Computes string edit distances and finds closest matches.
 *
 * @module ttunlov:text/similarity
 */

const DEFAULT_MAXIMUM_DISTANCE = 3;

/**
 * Options controlling closest-match candidate selection in `findClosestMatch()`.
 *
 * @example
 * ```ts
 * import type { ClosestMatchOptions } from "ttunlov:text/similarity";
 *
 * const options: ClosestMatchOptions = { maximumDistance: 2, caseSensitive: true };
 * ```
 */
export interface ClosestMatchOptions {
  /**
   * Whether character comparisons should preserve letter casing.
   *
   * @default `false`
   */
  readonly caseSensitive?: boolean;
  /**
   * Maximum edit distance allowed for a candidate to qualify as a match.
   *
   * @default `3`
   */
  readonly maximumDistance?: number;
}

/**
 * Computes the Levenshtein edit distance (minimum single-character insertions, deletions,
 * or substitutions) required to transform `source` into `target`.
 *
 * @param source First input string.
 * @param target Second input string.
 * @returns Non-negative integer edit distance (`0` when `source === target`).
 *
 * @example
 * ```ts
 * import { computeLevenshteinDistance } from "ttunlov:text/similarity";
 *
 * console.log(computeLevenshteinDistance("kitten", "sitting")); // 3
 * console.log(computeLevenshteinDistance("--prot", "--port")); // 2
 * ```
 */
export function computeLevenshteinDistance(source: string, target: string): number {
  if (source === target) {
    return 0;
  }
  if (source.length === 0) {
    return target.length;
  }
  if (target.length === 0) {
    return source.length;
  }

  let previousRow: number[] = [];
  for (let column = 0; column <= target.length; column += 1) {
    previousRow.push(column);
  }

  for (let row = 1; row <= source.length; row += 1) {
    const currentRow: number[] = [row];
    for (let column = 1; column <= target.length; column += 1) {
      // oxlint-disable-next-line unicorn/prefer-code-point -- ASCII-only charCodeAt lookup
      const cost = source.charCodeAt(row - 1) === target.charCodeAt(column - 1) ? 0 : 1;
      const deletion = (previousRow[column] ?? 0) + 1;
      const insertion = (currentRow[column - 1] ?? 0) + 1;
      const substitution = (previousRow[column - 1] ?? 0) + cost;
      currentRow.push(Math.min(deletion, insertion, substitution));
    }
    previousRow = currentRow;
  }

  return previousRow[target.length] ?? 0;
}

/**
 * Finds the closest matching string from `candidates` for `input` using Levenshtein edit distance.
 *
 * A candidate qualifies only when its distance is at most `options.maximumDistance` (default `3`)
 * and at most `Math.max(2, Math.floor(candidate.length / 2))`.
 *
 * @param input User-supplied string to match against known candidates.
 * @param candidates Ordered list of valid candidate strings.
 * @param options Optional distance threshold and case-sensitivity settings.
 * @returns The closest candidate string, or `undefined` when no candidate is close enough.
 *
 * @example
 * ```ts
 * import { findClosestMatch } from "ttunlov:text/similarity";
 *
 * console.log(findClosestMatch("--prot", ["--port", "--host", "--verbose"])); // "--port"
 * console.log(findClosestMatch("xyzzy", ["--port", "--host"])); // undefined
 * ```
 */
export function findClosestMatch(
  input: string,
  candidates: readonly string[],
  options?: ClosestMatchOptions,
): string | undefined {
  const maximumDistance = options?.maximumDistance ?? DEFAULT_MAXIMUM_DISTANCE;
  const caseSensitive = options?.caseSensitive ?? false;
  const normalizedInput = caseSensitive ? input : input.toLowerCase();

  let bestCandidate: string | undefined;
  let bestDistance = maximumDistance + 1;

  for (let index = 0; index < candidates.length; index += 1) {
    const candidate = candidates[index];
    if (candidate === undefined) {
      continue;
    }
    const normalizedCandidate = caseSensitive ? candidate : candidate.toLowerCase();
    const distance = computeLevenshteinDistance(normalizedInput, normalizedCandidate);
    const lengthBound = Math.max(2, Math.floor(candidate.length / 2));
    if (distance < bestDistance && distance <= lengthBound) {
      bestDistance = distance;
      bestCandidate = candidate;
    }
  }

  return bestCandidate;
}
