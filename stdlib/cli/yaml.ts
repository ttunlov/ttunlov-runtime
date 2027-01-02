/**
 * YAML file option loader for `ttunlov:cli/command`.
 *
 * @module ttunlov:cli/yaml
 */
import type { FileOptionLoaderOptions, OptionLoader } from "ttunlov:cli/types";
import { createFileOptionLoader } from "ttunlov:cli/_internal/file-option-loader";
import { parse as parseYAML } from "ttunlov:serialize/yaml";

/**
 * Creates an `OptionLoader` that reads default CLI options from a YAML file.
 *
 * @param options File path, optional nested section, and transform settings.
 * @returns An `OptionLoader` compatible with `parseCommand()` and `runCommand()`.
 *
 * @example
 * ```ts
 * import { createCommand, runCommand, stringOption } from "ttunlov:cli/command";
 * import { createYAMLOptionLoader } from "ttunlov:cli/yaml";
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
 *   optionLoaders: [createYAMLOptionLoader({ path: "tool.config.yaml" })],
 * });
 * ```
 */
export function createYAMLOptionLoader(options: FileOptionLoaderOptions): OptionLoader {
  return createFileOptionLoader("YAML", parseYAML, options);
}
