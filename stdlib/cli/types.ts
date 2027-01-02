/**
 * Shared types for `ttunlov:cli/command` and built-in
 * option loader modules (`ttunlov:cli/json`, `ttunlov:cli/json5`,
 * `ttunlov:cli/jsonc`, `ttunlov:cli/toml`, `ttunlov:cli/yaml`,
 * `ttunlov:cli/environment`).
 *
 * @module ttunlov:cli/types
 */

/**
 * Context passed to every `OptionLoader` when resolving default option values
 * for a matched CLI command.
 *
 * @example
 * ```ts
 * import type { OptionLoaderContext } from "ttunlov:cli/types";
 *
 * function describeContext(context: OptionLoaderContext): string {
 *   return context.commandPath.join(" ");
 * }
 * ```
 */
export interface OptionLoaderContext {
  /** Validated positional arguments already parsed for the matched command. */
  readonly arguments: Readonly<Record<string, unknown>>;
  /** Options explicitly provided on the command line (useful for e.g. `--config`). */
  readonly cliOptions: Readonly<Record<string, unknown>>;
  /** Resolved command path (for example `["ttunlov", "compile"]`). */
  readonly commandPath: readonly string[];
}

/**
 * Synchronous or asynchronous function returning a plain record of option
 * values keyed directly by `camelCase` option names (or `undefined` when no
 * values apply).
 *
 * @example
 * ```ts
 * import type { OptionLoader } from "ttunlov:cli/types";
 *
 * const staticLoader: OptionLoader = () => ({ release: true });
 * ```
 */
export type OptionLoader = (
  context: OptionLoaderContext,
) =>
  | Readonly<Record<string, unknown>>
  | undefined
  | Promise<Readonly<Record<string, unknown>> | undefined>;

/**
 * Configuration shared by file-backed option loaders (`ttunlov:cli/json`,
 * `ttunlov:cli/json5`, `ttunlov:cli/jsonc`, `ttunlov:cli/toml`,
 * `ttunlov:cli/yaml`).
 *
 * @example
 * ```ts
 * import type { FileOptionLoaderOptions } from "ttunlov:cli/types";
 * import { toCamelCase } from "ttunlov:text/case";
 *
 * const options: FileOptionLoaderOptions = {
 *   path: "app.toml",
 *   section: "build",
 *   mapKey: toCamelCase,
 * };
 * ```
 */
export interface FileOptionLoaderOptions {
  /**
   * When `true`, throws if the resolved file does not exist.
   * When `false`, missing files return `undefined`.
   *
   * @default `false`
   */
  readonly isRequired?: boolean;
  /**
   * Optional key transform applied to loaded object keys before returning
   * (for example `toCamelCase` from `ttunlov:text/case`).
   */
  readonly mapKey?: (key: string) => string;
  /**
   * Static file path or sync/async resolver returning a path.
   * Returning `undefined` skips loading without error.
   */
  readonly path:
    | string
    | ((context: OptionLoaderContext) => string | undefined | Promise<string | undefined>);
  /**
   * Optional nested section path inside the parsed document (for example
   * `"compile"`, `["commands", "compile"]`, or a resolver function).
   */
  readonly section?:
    | string
    | readonly string[]
    | ((context: OptionLoaderContext) => string | readonly string[] | undefined);
  /**
   * Optional post-parse transform or validation hook run on the resolved section.
   */
  readonly transform?: (
    values: Readonly<Record<string, unknown>>,
    context: OptionLoaderContext,
  ) => Readonly<Record<string, unknown>> | undefined;
}

/**
 * Configuration for `createEnvironmentOptionLoader()` in `ttunlov:cli/environment`.
 *
 * @example
 * ```ts
 * import type { EnvironmentOptionLoaderOptions } from "ttunlov:cli/types";
 *
 * const options: EnvironmentOptionLoaderOptions = {
 *   prefix: "MY_APP_",
 * };
 * ```
 */
export interface EnvironmentOptionLoaderOptions {
  /**
   * Optional custom environment reader.
   *
   * @default `ttunlov:platform/environment`
   */
  readonly getEnvironment?: () => Readonly<Record<string, string>>;
  /**
   * Key transform applied to prefix-matched variable names after stripping `prefix`.
   *
   * @default `toCamelCase`
   */
  readonly mapKey?: (variableName: string) => string;
  /** Environment variable prefix to match and strip (for example `"MY_APP_"`). */
  readonly prefix?: string;
  /**
   * Optional explicit mapping from `camelCase` option key to environment variable
   * name (for example `{ outputFile: "MY_APP_OUTPUT_FILE" }`).
   */
  readonly variables?: Readonly<Record<string, string>>;
}
