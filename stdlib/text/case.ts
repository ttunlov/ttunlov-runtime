/**
 * `ttunlov:text/case`: Pure-TypeScript identifier and text casing conversion utilities.
 */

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

function capitalizeWord(word: string): string {
  if (word.length === 0) {
    return "";
  }
  return word.charAt(0).toUpperCase() + word.slice(1);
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
  const words = splitWords(input);
  if (words.length === 0) {
    return "";
  }
  const [firstWord = "", ...remainingWords] = words;
  return firstWord + remainingWords.map((word) => capitalizeWord(word)).join("");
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
    .map((word) => capitalizeWord(word))
    .join("");
}
