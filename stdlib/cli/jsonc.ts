/**
 * JSONC file option loader for `ttunlov:cli/command`.
 *
 * @module ttunlov:cli/jsonc
 */
import type { FileOptionLoaderOptions, OptionLoader } from "ttunlov:cli/types";
import { createFileOptionLoader } from "ttunlov:cli/_internal/file-option-loader";
import { parse as parseJSONC } from "ttunlov:serialize/jsonc";

/**
 * Creates an `OptionLoader` that reads default CLI options from a JSONC file.
 *
 * @param options File path, optional nested section, and transform settings.
 * @returns An `OptionLoader` compatible with `parseCommand()` and `runCommand()`.
 *
 * @example
 * ```ts
 * import { createCommand, runCommand, stringOption } from "ttunlov:cli/command";
 * import { createJSONCOptionLoader } from "ttunlov:cli/jsonc";
 *
 * const app = createCommand({
 *   name: "tool",
 *   options: { output: stringOption() },
 *   run({ options }) {
 *     console.log(options.output);
 *   },
 * });
 *
 * await runCommand(app, {
 *   optionLoaders: [createJSONCOptionLoader({ path: "tool.config.jsonc" })],
 * });
 * ```
 */
export function createJSONCOptionLoader(options: FileOptionLoaderOptions): OptionLoader {
  return createFileOptionLoader("JSONC", parseJSONC, options);
}
