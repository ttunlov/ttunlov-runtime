/**
 * `ttunlov:text/case`: Pure-TypeScript identifier and text casing conversion utilities.
 */

const TITLE_CASE_WORD_PATTERN = /(^|\s|[^\p{L}\p{N}])(\p{L})(\p{L}*)/gu;

function splitWords(input: string): readonly string[] {
  const separated = input
    .replaceAll(/([A-Z]+)([A-Z][a-z])/gu, "$1 $2")
    .replaceAll(/([a-z0-9])([A-Z])/gu, "$1 $2")
    .replaceAll(/[-_\s]+/gu, " ")
    .trim();

  if (separated.length === 0) {
    return [];
  }

  return separated.toLowerCase().split(" ");
}

/**
 * Converts `input` from `camelCase`, `PascalCase`, `kebab-case`, `snake_case`, spaces,
 * or acronym-mixed forms into `camelCase`.
 *
 * @param input Input string to convert.
 * @returns Converted `camelCase` string, or `""` when `input` contains no words.
 *
 * @example
 * ```ts
 * import { toCamelCase } from "ttunlov:text/case";
 *
 * console.log(toCamelCase("background-color")); // "backgroundColor"
 * console.log(toCamelCase("HTTPServer")); // "httpServer"
 * ```
 */
export function toCamelCase(input: string): string {
  const [firstWord = "", ...remainingWords] = splitWords(input);
  return firstWord + remainingWords.map((word) => toCapitalized(word)).join("");
}

/**
 * Converts `input` from `camelCase`, `PascalCase`, `kebab-case`, `snake_case`, spaces,
 * or acronym-mixed forms into lowercase `kebab-case`.
 *
 * @param input Input string to convert.
 * @returns Converted `kebab-case` string, or `""` when `input` contains no words.
 *
 * @example
 * ```ts
 * import { toKebabCase } from "ttunlov:text/case";
 *
 * console.log(toKebabCase("signKey")); // "sign-key"
 * console.log(toKebabCase("backgroundColor")); // "background-color"
 * ```
 */
export function toKebabCase(input: string): string {
  return splitWords(input).join("-");
}

/**
 * Converts `input` from `camelCase`, `PascalCase`, `kebab-case`, `snake_case`, spaces,
 * or acronym-mixed forms into lowercase `snake_case`.
 *
 * @param input Input string to convert.
 * @returns Converted `snake_case` string, or `""` when `input` contains no words.
 *
 * @example
 * ```ts
 * import { toSnakeCase } from "ttunlov:text/case";
 *
 * console.log(toSnakeCase("signKey")); // "sign_key"
 * console.log(toSnakeCase("HTTPServer")); // "http_server"
 * ```
 */
export function toSnakeCase(input: string): string {
  return splitWords(input).join("_");
}

/**
 * Converts `input` from `camelCase`, `PascalCase`, `kebab-case`, `snake_case`, spaces,
 * or acronym-mixed forms into `PascalCase`.
 *
 * @param input Input string to convert.
 * @returns Converted `PascalCase` string, or `""` when `input` contains no words.
 *
 * @example
 * ```ts
 * import { toPascalCase } from "ttunlov:text/case";
 *
 * console.log(toPascalCase("sign-key")); // "SignKey"
 * console.log(toPascalCase("background_color")); // "BackgroundColor"
 * ```
 */
export function toPascalCase(input: string): string {
  return splitWords(input)
    .map((word) => toCapitalized(word))
    .join("");
}

/**
 * Converts `input` to Unicode-aware title case, uppercasing the first letter
 * of each word boundary while lowercasing subsequent letters in each word.
 *
 * @param input Input string to convert.
 * @returns Title-cased string preserving original whitespace and punctuation.
 *
 * @example
 * ```ts
 * import { toTitleCase } from "ttunlov:text/case";
 *
 * console.log(toTitleCase("hello WORLD, café-bar")); // "Hello World, Café-Bar"
 * ```
 */
export function toTitleCase(input: string): string {
  return input.replaceAll(
    TITLE_CASE_WORD_PATTERN,
    (_match, prefix: string, first: string, rest: string) => {
      return `${prefix}${first.toUpperCase()}${rest.toLowerCase()}`;
    },
  );
}

/**
 * Uppercases the first character of `input` and lowercases the remainder.
 *
 * @param input Input string to convert.
 * @returns Capitalized string, or `""` when `input` is empty.
 *
 * @example
 * ```ts
 * import { toCapitalized } from "ttunlov:text/case";
 *
 * console.log(toCapitalized("hELLO WORLD")); // "Hello world"
 * ```
 */
export function toCapitalized(input: string): string {
  if (input.length === 0) {
    return input;
  }
  return input.charAt(0).toUpperCase() + input.slice(1).toLowerCase();
}
