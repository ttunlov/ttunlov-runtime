/**
 * JSON file option loader for `ttunlov:cli/command`.
 *
 * @module ttunlov:cli/json
 */
import type { FileOptionLoaderOptions, OptionLoader } from "ttunlov:cli/types";
import { createFileOptionLoader } from "ttunlov:cli/_internal/file-option-loader";

/**
 * Creates an `OptionLoader` that reads default CLI options from a JSON file.
 *
 * @param options File path, optional nested section, and transform settings.
 * @returns An `OptionLoader` compatible with `parseCommand()` and `runCommand()`.
 *
 * @example
 * ```ts
 * import { createCommand, runCommand, stringOption } from "ttunlov:cli/command";
 * import { createJSONOptionLoader } from "ttunlov:cli/json";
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
 *   optionLoaders: [createJSONOptionLoader({ path: "tool.config.json" })],
 * });
 * ```
 */
export function createJSONOptionLoader(options: FileOptionLoaderOptions): OptionLoader {
  return createFileOptionLoader("JSON", (source) => JSON.parse(source), options);
}
