/**
 * `ttunlov:platform/build`: Compile-time toolchain and target build metadata constants.
 *
 * @module
 */

import type { Architecture, OperatingSystem } from "ttunlov:platform/operating-system";

// oxlint-disable-next-line no-underscore-dangle
declare const __ttunlov_build_version: string;
// oxlint-disable-next-line no-underscore-dangle
declare const __ttunlov_build_date: number;
// oxlint-disable-next-line no-underscore-dangle
declare const __ttunlov_target_triple: string;
// oxlint-disable-next-line no-underscore-dangle
declare const __ttunlov_target_architecture: Architecture;
// oxlint-disable-next-line no-underscore-dangle
declare const __ttunlov_target_operating_system: OperatingSystem;
// oxlint-disable-next-line no-underscore-dangle
declare const __ttunlov_is_release: boolean;

/**
 * Semantic version of the `ttunlov` toolchain that compiled this application.
 */
export const TTUNLOV_VERSION: string = __ttunlov_build_version;

/**
 * UTC build date of the `ttunlov` toolchain as an integer in compact ISO format (`YYYYMMDD`).
 */
export const TTUNLOV_BUILD_DATE: number = __ttunlov_build_date;

/**
 * LLVM target triple of the compiled binary (for example `"x86_64-unknown-linux-gnu"`).
 */
export const TARGET_TRIPLE: string = __ttunlov_target_triple;

/**
 * Normalized target CPU architecture identifier of the compiled binary.
 */
export const TARGET_ARCHITECTURE: Architecture = __ttunlov_target_architecture;

/**
 * Normalized target operating system identifier of the compiled binary.
 */
export const TARGET_OPERATING_SYSTEM: OperatingSystem = __ttunlov_target_operating_system;

/**
 * Whether this binary was compiled in release mode (`--release`).
 */
export const IS_RELEASE: boolean = __ttunlov_is_release;

/**
 * Whether this binary was compiled in debug mode (the inverse of `IS_RELEASE`).
 */
export const IS_DEBUG: boolean = !__ttunlov_is_release;
