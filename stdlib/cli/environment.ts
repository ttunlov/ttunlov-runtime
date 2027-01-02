/**
 * Environment variable option loader for
 * `ttunlov:cli/command`.
 *
 * @module ttunlov:cli/environment
 */
import type { EnvironmentOptionLoaderOptions, OptionLoader } from "ttunlov:cli/types";
import { toObject } from "ttunlov:platform/environment";
import { toCamelCase } from "ttunlov:text/case";

/**
 * Creates an `OptionLoader` that reads default CLI options from process
 * environment variables, matching by prefix and/or explicit variable mappings.
 *
 * @param options Prefix, explicit variable mappings, key transform, and optional environment source.
 * @returns An `OptionLoader` compatible with `parseCommand()` and `runCommand()`.
 *
 * @example
 * ```ts
 * import { createCommand, integerOption, runCommand } from "ttunlov:cli/command";
 * import { createEnvironmentOptionLoader } from "ttunlov:cli/environment";
 *
 * const app = createCommand({
 *   name: "server",
 *   options: { port: integerOption({ default: 3000 }) },
 *   run({ options }) {
 *     console.log(options.port);
 *   },
 * });
 *
 * await runCommand(app, {
 *   optionLoaders: [createEnvironmentOptionLoader({ prefix: "SERVER_" })],
 * });
 * ```
 */
export function createEnvironmentOptionLoader(
  options: EnvironmentOptionLoaderOptions = {},
): OptionLoader {
  const mapKey = options.mapKey ?? toCamelCase;
  return (): Readonly<Record<string, unknown>> | undefined => {
    const environment =
      options.getEnvironment === undefined ? toObject() : options.getEnvironment();
    const loaded: Record<string, unknown> = {};
    let matchedAny = false;

    if (options.prefix !== undefined && options.prefix.length > 0) {
      const prefix = options.prefix;
      for (const [variableName, rawValue] of Object.entries(environment)) {
        if (!variableName.startsWith(prefix)) {
          continue;
        }
        const stripped = variableName.slice(prefix.length);
        if (stripped.length === 0) {
          continue;
        }
        loaded[mapKey(stripped)] = rawValue;
        matchedAny = true;
      }
    }

    if (options.variables !== undefined) {
      for (const [optionKey, variableName] of Object.entries(options.variables)) {
        const rawValue = environment[variableName];
        if (rawValue !== undefined) {
          loaded[optionKey] = rawValue;
          matchedAny = true;
        }
      }
    }

    return matchedAny ? loaded : undefined;
  };
}
