/**
 * JSON5 file option loader for `ttunlov:cli/command`.
 *
 * @module ttunlov:cli/json5
 */
import type { FileOptionLoaderOptions, OptionLoader } from "ttunlov:cli/types";
import { createFileOptionLoader } from "ttunlov:cli/_internal/file-option-loader";
import { parse as parseJSON5 } from "ttunlov:serialize/json5";

/**
 * Creates an `OptionLoader` that reads default CLI options from a JSON5 file.
 *
 * @param options File path, optional nested section, and transform settings.
 * @returns An `OptionLoader` compatible with `parseCommand()` and `runCommand()`.
 *
 * @example
 * ```ts
 * import { createCommand, runCommand, stringOption } from "ttunlov:cli/command";
 * import { createJSON5OptionLoader } from "ttunlov:cli/json5";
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
 *   optionLoaders: [createJSON5OptionLoader({ path: "tool.config.json5" })],
 * });
 * ```
 */
export function createJSON5OptionLoader(options: FileOptionLoaderOptions): OptionLoader {
  return createFileOptionLoader("JSON5", parseJSON5, options);
}
