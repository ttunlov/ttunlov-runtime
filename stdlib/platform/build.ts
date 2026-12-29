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
 */
export const TTUNLOV_VERSION: string = $ttunlov_build_version;

/**
 * UTC build date of the `ttunlov` toolchain as an integer in compact ISO format (`YYYYMMDD`).
 */
export const TTUNLOV_BUILD_DATE: number = $ttunlov_build_date;

/**
 * LLVM target triple of the compiled binary (for example `"x86_64-unknown-linux-gnu"`).
 */
export const TARGET_TRIPLE: string = $ttunlov_target_triple;

/**
 * Normalized target CPU architecture identifier of the compiled binary.
 */
export const TARGET_ARCHITECTURE: Architecture = $ttunlov_target_architecture;

/**
 * Normalized target operating system identifier of the compiled binary.
 */
export const TARGET_OPERATING_SYSTEM: OperatingSystem = $ttunlov_target_operating_system;

/**
 * Whether this binary was compiled in release mode (`--release`).
 */
export const IS_RELEASE: boolean = $ttunlov_is_release;

/**
 * Whether this binary was compiled in debug mode (the inverse of `IS_RELEASE`).
 */
export const IS_DEBUG: boolean = !$ttunlov_is_release;
