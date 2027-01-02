/**
 * Shared `Reviver` and `Replacer` callback types
 * used across `ttunlov:serialize/*` format modules.
 *
 * @module ttunlov:serialize/types
 */

/**
 * Transformation callback invoked by `parse()` or `decode()` for each
 * key-value pair from innermost values up to the root `""` key. Returning
 * `undefined` omits the property from the result.
 *
 * @example
 * ```ts
 * import type { Reviver } from "ttunlov:serialize/types";
 * import { parse } from "ttunlov:serialize/jsonc";
 *
 * const reviver: Reviver = (key, value) => (key === "secret" ? undefined : value);
 * console.log(parse('{"host":"localhost","secret":"omit"}', reviver));
 * ```
 */
export type Reviver = (this: unknown, key: string, value: unknown) => unknown;

/**
 * Replacer callback signature matching `JSON.stringify()`.
 *
 * @example
 * ```ts
 * import type { JSONReplacerFunction } from "ttunlov:serialize/types";
 *
 * const replacer: JSONReplacerFunction = (key, value) => (key === "secret" ? undefined : value);
 * console.log(JSON.stringify({ host: "localhost", secret: "omit" }, replacer));
 * ```
 */
export type JSONReplacerFunction = (this: unknown, key: string, value: unknown) => unknown;

/**
 * Filter callback or property allowlist accepted by `stringify()` or
 * `encode()`.
 *
 * @example
 * ```ts
 * import type { Replacer } from "ttunlov:serialize/types";
 * import { stringify } from "ttunlov:serialize/json5";
 *
 * const replacer: Replacer = ["host", "port"];
 * console.log(stringify({ host: "localhost", port: 8080, secret: "omit" }, replacer));
 * ```
 */
export type Replacer = JSONReplacerFunction | readonly (number | string)[] | null;
