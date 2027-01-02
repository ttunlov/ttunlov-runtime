/**
 * `ttunlov:platform/environment`: Reads and mutates process environment variables.
 */

declare const $ttunlov_platform_environment_bridge: __TtunlovHostChannelBridge;

/**
 * Thrown when an environment variable name or value is invalid.
 *
 * @example
 * ```ts
 * import { EnvironmentError, get } from "ttunlov:platform/environment";
 *
 * try {
 *   get("");
 * } catch (error: unknown) {
 *   if (error instanceof EnvironmentError) {
 *     console.error(error.message);
 *   }
 * }
 * ```
 */
export class EnvironmentError extends Error {
  constructor(message?: string, options?: Readonly<ErrorOptions>) {
    super(message, options);
    this.name = "EnvironmentError";
  }
}

let cachedPlatformEnvironmentChannel: ReturnType<typeof $ttunlov_create_host_channel> | undefined;

function getPlatformEnvironmentChannel(): ReturnType<typeof $ttunlov_create_host_channel> {
  if (cachedPlatformEnvironmentChannel === undefined) {
    cachedPlatformEnvironmentChannel = $ttunlov_create_host_channel(
      typeof $ttunlov_platform_environment_bridge === "undefined"
        ? undefined
        : $ttunlov_platform_environment_bridge,
      {
        defaultErrorName: "EnvironmentError",
        errorConstructors: {
          EnvironmentError,
          Error,
          TypeError,
        },
      },
    );
  }
  return cachedPlatformEnvironmentChannel;
}

const platformEnvironmentChannel = {
  call<Result>(operation: string, payload?: unknown): Result {
    return getPlatformEnvironmentChannel().call<Result>(operation, payload);
  },
};

/**
 * Reads an environment variable by name, returning `undefined` when unset.
 *
 * @param name Environment variable name to look up.
 * @returns Current string value, or `undefined` if not set.
 * @throws `EnvironmentError` When `name` is empty or contains `=` or NUL.
 * @supports native
 *
 * @example
 * ```ts
 * import { get } from "ttunlov:platform/environment";
 *
 * const port = get("PORT") ?? "8080";
 * console.log(port);
 * ```
 */
export function get(name: string): string | undefined {
  const response = platformEnvironmentChannel.call<{ readonly value: string | null }>("get", {
    name: String(name),
  });
  return response.value === null ? undefined : response.value;
}

/**
 * Returns whether an environment variable is currently set.
 *
 * @param name Environment variable name to check.
 * @returns `true` if set, otherwise `false`.
 * @throws `EnvironmentError` When `name` is empty or contains `=` or NUL.
 * @supports native
 *
 * @example
 * ```ts
 * import { has } from "ttunlov:platform/environment";
 *
 * if (has("DEBUG")) {
 *   console.log("Debug mode enabled");
 * }
 * ```
 */
export function has(name: string): boolean {
  return get(name) !== undefined;
}

/**
 * Sets an environment variable to `value` for the current process.
 *
 * @param name Environment variable name to set.
 * @param value String value to assign.
 * @throws `EnvironmentError` When `name` is invalid or `value` contains NUL.
 * @supports native
 *
 * @example
 * ```ts
 * import { set } from "ttunlov:platform/environment";
 *
 * set("LOG_LEVEL", "debug");
 * ```
 */
export function set(name: string, value: string): void {
  platformEnvironmentChannel.call<Record<string, never>>("set", {
    name: String(name),
    value: String(value),
  });
}

/**
 * Removes an environment variable for the current process.
 *
 * @param name Environment variable name to remove.
 * @returns `true` if the variable was set before removal, otherwise `false`.
 * @throws `EnvironmentError` When `name` is empty or contains `=` or NUL.
 * @supports native
 *
 * @example
 * ```ts
 * import { remove } from "ttunlov:platform/environment";
 *
 * remove("TEMP_TOKEN");
 * ```
 */
export function remove(name: string): boolean {
  const response = platformEnvironmentChannel.call<{ readonly removed: boolean }>("remove", {
    name: String(name),
  });
  return response.removed;
}

/**
 * Returns a sorted array of all currently set environment variable names.
 *
 * @returns Sorted list of environment variable names.
 * @supports native
 *
 * @example
 * ```ts
 * import { keys } from "ttunlov:platform/environment";
 *
 * console.log(keys().length);
 * ```
 */
export function keys(): readonly string[] {
  return Object.keys(toObject()).toSorted();
}

/**
 * Returns a sorted array of `[name, value]` pairs for all set environment variables.
 *
 * @returns Sorted array of `[name, value]` tuples.
 * @supports native
 *
 * @example
 * ```ts
 * import { entries } from "ttunlov:platform/environment";
 *
 * for (const [name, value] of entries()) {
 *   console.log(`${name}=${value}`);
 * }
 * ```
 */
export function entries(): readonly (readonly [string, string])[] {
  return Object.entries(toObject()).toSorted(
    ([leftKey]: readonly [string, string], [rightKey]: readonly [string, string]) =>
      leftKey < rightKey ? -1 : leftKey > rightKey ? 1 : 0,
  );
}

/**
 * Returns a plain object snapshot of all currently set environment variables.
 *
 * @returns Record mapping each variable name to its string value.
 * @supports native
 *
 * @example
 * ```ts
 * import { toObject } from "ttunlov:platform/environment";
 *
 * const snapshot = toObject();
 * console.log(snapshot.HOME);
 * ```
 */
export function toObject(): Readonly<Record<string, string>> {
  const response = platformEnvironmentChannel.call<{
    readonly variables: Readonly<Record<string, string>>;
  }>("to_object", {});
  return response.variables;
}
