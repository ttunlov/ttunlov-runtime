/**
 * TOML file option loader for `ttunlov:cli/command`.
 *
 * @module ttunlov:cli/toml
 */
import type { FileOptionLoaderOptions, OptionLoader } from "ttunlov:cli/types";
import { createFileOptionLoader } from "ttunlov:cli/_internal/file-option-loader";
import { parse as parseTOML } from "ttunlov:serialize/toml";

/**
 * Creates an `OptionLoader` that reads default CLI options from a TOML file.
 *
 * @param options File path, optional nested section, and transform settings.
 * @returns An `OptionLoader` compatible with `parseCommand()` and `runCommand()`.
 *
 * @example
 * ```ts
 * import { createCommand, runCommand, stringOption } from "ttunlov:cli/command";
 * import { createTOMLOptionLoader } from "ttunlov:cli/toml";
 * import { toCamelCase } from "ttunlov:text/case";
 *
 * const app = createCommand({
 *   name: "tool",
 *   options: { outputFile: stringOption() },
 *   run({ options }) {
 *     console.log(options.outputFile);
 *   },
 * });
 *
 * await runCommand(app, {
 *   optionLoaders: [
 *     createTOMLOptionLoader({ path: "tool.toml", section: "build", mapKey: toCamelCase }),
 *   ],
 * });
 * ```
 */
export function createTOMLOptionLoader(options: FileOptionLoaderOptions): OptionLoader {
  return createFileOptionLoader("TOML", parseTOML, options);
}
