/**
 * `ttunlov:platform/build`: Compile-time toolchain and target build metadata constants.
 *
 * @module
 */

import type { Architecture, OperatingSystem } from "ttunlov:platform/operating-system";

declare const $ttunlov_build_version: string;
declare const $ttunlov_build_date: number;
declare const $ttunlov_target_triple: string;
declare const $ttunlov_target_architecture: Architecture;
declare const $ttunlov_target_operating_system: OperatingSystem;
declare const $ttunlov_is_release: boolean;

/**
 * Semantic version of the `ttunlov` toolchain that compiled this application.
 *
 * @example
 * ```ts
 * import { TTUNLOV_VERSION } from "ttunlov:platform/build";
 *
 * console.log(TTUNLOV_VERSION);
 * ```
 */
export const TTUNLOV_VERSION: string = $ttunlov_build_version;

/**
 * UTC build date of the `ttunlov` toolchain as an integer in compact `YYYYMMDD` format.
 *
 * @example
 * ```ts
 * import { TTUNLOV_BUILD_DATE } from "ttunlov:platform/build";
 *
 * console.log(TTUNLOV_BUILD_DATE);
 * ```
 */
export const TTUNLOV_BUILD_DATE: number = $ttunlov_build_date;

/**
 * Target triple of the compiled binary (for example `"x86_64-unknown-linux-gnu"`).
 *
 * @example
 * ```ts
 * import { TARGET_TRIPLE } from "ttunlov:platform/build";
 *
 * console.log(TARGET_TRIPLE);
 * ```
 */
export const TARGET_TRIPLE: string = $ttunlov_target_triple;

/**
 * Normalized target CPU architecture identifier of the compiled binary.
 *
 * @example
 * ```ts
 * import { TARGET_ARCHITECTURE } from "ttunlov:platform/build";
 *
 * console.log(TARGET_ARCHITECTURE);
 * ```
 */
export const TARGET_ARCHITECTURE: Architecture = $ttunlov_target_architecture;

/**
 * Normalized target operating system identifier of the compiled binary.
 *
 * @example
 * ```ts
 * import { TARGET_OPERATING_SYSTEM } from "ttunlov:platform/build";
 *
 * console.log(TARGET_OPERATING_SYSTEM);
 * ```
 */
export const TARGET_OPERATING_SYSTEM: OperatingSystem = $ttunlov_target_operating_system;

/**
 * Whether this binary was compiled in release mode (`--release`).
 *
 * @example
 * ```ts
 * import { IS_RELEASE } from "ttunlov:platform/build";
 *
 * if (IS_RELEASE) {
 *   console.log("Running release build");
 * }
 * ```
 */
export const IS_RELEASE: boolean = $ttunlov_is_release;

/**
 * Whether this binary was compiled in debug mode (the inverse of `IS_RELEASE`).
 *
 * @example
 * ```ts
 * import { IS_DEBUG } from "ttunlov:platform/build";
 *
 * if (IS_DEBUG) {
 *   console.log("Running debug build");
 * }
 * ```
 */
export const IS_DEBUG: boolean = !$ttunlov_is_release;
