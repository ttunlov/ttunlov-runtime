/**
 * `ttunlov:runtime/environment`: Read-only runtime environment flags derived
 * at startup from `TTUNLOV_RUNTIME_*` environment variables.
 *
 * @module
 */

import { get as getEnvironmentVariable } from "ttunlov:platform/environment";

/**
 * Whether the runtime was started in forced headless mode
 * (`TTUNLOV_RUNTIME_HEADLESS=1`).
 *
 * @example
 * ```ts
 * import { IS_HEADLESS } from "ttunlov:runtime/environment";
 *
 * if (IS_HEADLESS) {
 *   console.log("Running in forced headless mode");
 * }
 * ```
 */
export const IS_HEADLESS: boolean = getEnvironmentVariable("TTUNLOV_RUNTIME_HEADLESS") === "1";
