/**
 * Cross-platform binary and bundle
 * packaging factories for Linux, Windows, macOS, iOS, and Android.
 *
 * @module ttunlov:toolchain/packaging
 */

declare const $ttunlov_toolchain_packaging_bridge: __TtunlovHostChannelBridge;

/**
 * Options for constructing a `PackagingError`.
 *
 * @example
 * ```ts
 * import type { PackagingErrorOptions } from "ttunlov:toolchain/packaging";
 * import { PackagingError } from "ttunlov:toolchain/packaging";
 *
 * const options: PackagingErrorOptions = { code: "InvalidBinary" };
 * throw new PackagingError("PE header is truncated", options);
 * ```
 */
export interface PackagingErrorOptions extends ErrorOptions {
  /** Machine-readable error category (for example `"IOError"`, `"InvalidBinary"`, or `"NotImplemented"`). */
  readonly code?: string;
}

/**
 * Thrown or rejected when packaging a native executable or bundle fails.
 *
 * @example
 * ```ts
 * import { createLinuxPackager, PackagingError } from "ttunlov:toolchain/packaging";
 *
 * const packager = createLinuxPackager();
 * try {
 *   await packager.package({ executablePath: "missing", outputPath: "dist/app" });
 * } catch (error: unknown) {
 *   if (error instanceof PackagingError) {
 *     console.error(error.code, error.message);
 *   }
 * }
 * ```
 */
export class PackagingError extends Error {
  /** Machine-readable error category, when reported by the packager. */
  readonly code: string | undefined;

  constructor(message?: string, options?: Readonly<PackagingErrorOptions>) {
    super(message, options);
    this.name = "PackagingError";
    this.code = options?.code;
  }
}

/**
 * Target operating systems supported by `ttunlov:toolchain/packaging`.
 *
 * @example
 * ```ts
 * import { PACKAGE_PLATFORMS } from "ttunlov:toolchain/packaging";
 *
 * console.log(PACKAGE_PLATFORMS.linux, PACKAGE_PLATFORMS.macos);
 * ```
 */
export const PACKAGE_PLATFORMS = {
  linux: "linux",
  windows: "windows",
  macos: "macos",
  ios: "ios",
  android: "android",
} as const;

/**
 * Target operating system union.
 *
 * @example
 * ```ts
 * import type { PackagePlatform } from "ttunlov:toolchain/packaging";
 * import { PACKAGE_PLATFORMS } from "ttunlov:toolchain/packaging";
 *
 * const platform: PackagePlatform = PACKAGE_PLATFORMS.linux;
 * console.log(platform);
 * ```
 */
export type PackagePlatform = (typeof PACKAGE_PLATFORMS)[keyof typeof PACKAGE_PLATFORMS];

/**
 * Windows PE subsystem modes.
 *
 * @example
 * ```ts
 * import { WINDOWS_SUBSYSTEMS } from "ttunlov:toolchain/packaging";
 *
 * console.log(WINDOWS_SUBSYSTEMS.console, WINDOWS_SUBSYSTEMS.windows);
 * ```
 */
export const WINDOWS_SUBSYSTEMS = {
  console: "console",
  windows: "windows",
} as const;

/**
 * Windows PE subsystem union (`"console"` or `"windows"`).
 *
 * @example
 * ```ts
 * import type { WindowsSubsystem } from "ttunlov:toolchain/packaging";
 * import { WINDOWS_SUBSYSTEMS } from "ttunlov:toolchain/packaging";
 *
 * const subsystem: WindowsSubsystem = WINDOWS_SUBSYSTEMS.console;
 * console.log(subsystem);
 * ```
 */
export type WindowsSubsystem = (typeof WINDOWS_SUBSYSTEMS)[keyof typeof WINDOWS_SUBSYSTEMS];

/**
 * Output package formats supported for macOS.
 *
 * @example
 * ```ts
 * import { MACOS_PACKAGE_FORMATS } from "ttunlov:toolchain/packaging";
 *
 * console.log(MACOS_PACKAGE_FORMATS.binary, MACOS_PACKAGE_FORMATS.appBundle);
 * ```
 */
export const MACOS_PACKAGE_FORMATS = {
  binary: "binary",
  appBundle: "app-bundle",
} as const;

/**
 * macOS package format union (`"binary"` or `"app-bundle"`).
 *
 * @example
 * ```ts
 * import type { MacOSPackageFormat } from "ttunlov:toolchain/packaging";
 * import { MACOS_PACKAGE_FORMATS } from "ttunlov:toolchain/packaging";
 *
 * const format: MacOSPackageFormat = MACOS_PACKAGE_FORMATS.appBundle;
 * console.log(format);
 * ```
 */
export type MacOSPackageFormat = (typeof MACOS_PACKAGE_FORMATS)[keyof typeof MACOS_PACKAGE_FORMATS];

/**
 * CPU architectures supported in macOS Mach-O slices.
 *
 * @example
 * ```ts
 * import { MACOS_ARCHITECTURES } from "ttunlov:toolchain/packaging";
 *
 * console.log(MACOS_ARCHITECTURES.arm64, MACOS_ARCHITECTURES.x86_64);
 * ```
 */
export const MACOS_ARCHITECTURES = {
  arm64: "arm64",
  x86_64: "x86-64",
} as const;

/**
 * macOS Mach-O slice architecture union (`"arm64"` or `"x86-64"`).
 *
 * @example
 * ```ts
 * import type { MacOSArchitecture } from "ttunlov:toolchain/packaging";
 * import { MACOS_ARCHITECTURES } from "ttunlov:toolchain/packaging";
 *
 * const architecture: MacOSArchitecture = MACOS_ARCHITECTURES.arm64;
 * console.log(architecture);
 * ```
 */
export type MacOSArchitecture = (typeof MACOS_ARCHITECTURES)[keyof typeof MACOS_ARCHITECTURES];

/**
 * Output package formats supported for iOS.
 *
 * @example
 * ```ts
 * import { IOS_PACKAGE_FORMATS } from "ttunlov:toolchain/packaging";
 *
 * console.log(IOS_PACKAGE_FORMATS.appBundle, IOS_PACKAGE_FORMATS.ipa);
 * ```
 */
export const IOS_PACKAGE_FORMATS = {
  appBundle: "app-bundle",
  ipa: "ipa",
} as const;

/**
 * iOS package format union (`"app-bundle"` or `"ipa"`).
 *
 * @example
 * ```ts
 * import type { IOSPackageFormat } from "ttunlov:toolchain/packaging";
 * import { IOS_PACKAGE_FORMATS } from "ttunlov:toolchain/packaging";
 *
 * const format: IOSPackageFormat = IOS_PACKAGE_FORMATS.appBundle;
 * console.log(format);
 * ```
 */
export type IOSPackageFormat = (typeof IOS_PACKAGE_FORMATS)[keyof typeof IOS_PACKAGE_FORMATS];

/**
 * Output package formats supported for Android.
 *
 * @example
 * ```ts
 * import { ANDROID_PACKAGE_FORMATS } from "ttunlov:toolchain/packaging";
 *
 * console.log(ANDROID_PACKAGE_FORMATS.apk, ANDROID_PACKAGE_FORMATS.aab);
 * ```
 */
export const ANDROID_PACKAGE_FORMATS = {
  apk: "apk",
  aab: "aab",
} as const;

/**
 * Android package format union (`"apk"` or `"aab"`).
 *
 * @example
 * ```ts
 * import type { AndroidPackageFormat } from "ttunlov:toolchain/packaging";
 * import { ANDROID_PACKAGE_FORMATS } from "ttunlov:toolchain/packaging";
 *
 * const format: AndroidPackageFormat = ANDROID_PACKAGE_FORMATS.apk;
 * console.log(format);
 * ```
 */
export type AndroidPackageFormat =
  (typeof ANDROID_PACKAGE_FORMATS)[keyof typeof ANDROID_PACKAGE_FORMATS];

/**
 * Android native ABI names supported for `lib/<abi>/libapp.so` injection.
 *
 * @example
 * ```ts
 * import { ANDROID_ABIS } from "ttunlov:toolchain/packaging";
 *
 * console.log(ANDROID_ABIS.arm64V8a, ANDROID_ABIS.x86_64);
 * ```
 */
export const ANDROID_ABIS = {
  arm64V8a: "arm64-v8a",
  armeabiV7a: "armeabi-v7a",
  x86_64: "x86_64",
  x86: "x86",
} as const;

/**
 * Android native ABI union.
 *
 * @example
 * ```ts
 * import type { AndroidABI } from "ttunlov:toolchain/packaging";
 * import { ANDROID_ABIS } from "ttunlov:toolchain/packaging";
 *
 * const abi: AndroidABI = ANDROID_ABIS.arm64V8a;
 * console.log(abi);
 * ```
 */
export type AndroidABI = (typeof ANDROID_ABIS)[keyof typeof ANDROID_ABIS];

/**
 * Result returned after packaging an executable or bundle on disk.
 *
 * @example
 * ```ts
 * import type { PackageResult } from "ttunlov:toolchain/packaging";
 * import { createLinuxPackager } from "ttunlov:toolchain/packaging";
 *
 * const packager = createLinuxPackager();
 * const result: PackageResult = await packager.package({
 *   executablePath: "build/app",
 *   outputPath: "dist/app",
 * });
 * console.log(result.outputPath, result.sizeBytes);
 * ```
 */
export interface PackageResult {
  /** Final output file or bundle directory path written on disk. */
  readonly outputPath: string;
  /** Target platform that was packaged. */
  readonly platform: PackagePlatform;
  /** Output file size in bytes (or total written bytes for bundle directories). */
  readonly sizeBytes: number;
}

/**
 * Input paths for `LinuxPackager.package()`.
 *
 * @example
 * ```ts
 * import type { LinuxPackageInput } from "ttunlov:toolchain/packaging";
 *
 * const input: LinuxPackageInput = {
 *   executablePath: "build/app",
 *   outputPath: "dist/app",
 * };
 * console.log(input.outputPath);
 * ```
 */
export interface LinuxPackageInput {
  /** Path to the linked ELF executable. */
  readonly executablePath: string;
  /** Destination path for the packaged executable. */
  readonly outputPath: string;
}

/**
 * Packager handle emitting executable Linux ELF binaries.
 *
 * @example
 * ```ts
 * import type { LinuxPackager } from "ttunlov:toolchain/packaging";
 * import { createLinuxPackager } from "ttunlov:toolchain/packaging";
 *
 * const packager: LinuxPackager = createLinuxPackager();
 * await packager.package({ executablePath: "build/app", outputPath: "dist/app" });
 * ```
 */
export interface LinuxPackager {
  /**
   * Copies the ELF executable to `outputPath` and marks it executable (`0o755`).
   *
   * @param input Input executable path and destination path.
   * @returns Packaging result containing the output path, platform, and size in bytes.
   */
  readonly package: (input: LinuxPackageInput) => Promise<PackageResult>;
}

/**
 * Configuration for `createWindowsPackager()`.
 *
 * @example
 * ```ts
 * import type { WindowsPackagerOptions } from "ttunlov:toolchain/packaging";
 * import { WINDOWS_SUBSYSTEMS } from "ttunlov:toolchain/packaging";
 *
 * const options: WindowsPackagerOptions = {
 *   subsystem: WINDOWS_SUBSYSTEMS.windows,
 * };
 * console.log(options.subsystem);
 * ```
 */
export interface WindowsPackagerOptions {
  /** Optional PE subsystem override (`"console"` or `"windows"`). */
  readonly subsystem?: WindowsSubsystem;
}

/**
 * Input paths for `WindowsPackager.package()`.
 *
 * @example
 * ```ts
 * import type { WindowsPackageInput } from "ttunlov:toolchain/packaging";
 *
 * const input: WindowsPackageInput = {
 *   executablePath: "build/app.exe",
 *   outputPath: "dist/app.exe",
 * };
 * console.log(input.outputPath);
 * ```
 */
export interface WindowsPackageInput {
  /** Path to the linked PE/COFF `.exe` binary. */
  readonly executablePath: string;
  /** Destination path for the packaged `.exe`. */
  readonly outputPath: string;
}

/**
 * Packager handle emitting Windows PE/COFF `.exe` binaries.
 *
 * @example
 * ```ts
 * import type { WindowsPackager } from "ttunlov:toolchain/packaging";
 * import { createWindowsPackager, WINDOWS_SUBSYSTEMS } from "ttunlov:toolchain/packaging";
 *
 * const packager: WindowsPackager = createWindowsPackager({
 *   subsystem: WINDOWS_SUBSYSTEMS.console,
 * });
 * await packager.package({ executablePath: "build/app.exe", outputPath: "dist/app.exe" });
 * ```
 */
export interface WindowsPackager {
  /**
   * Packages the PE executable and patches its subsystem header when configured.
   *
   * @param input Input executable path and destination path.
   * @returns Packaging result containing the output path, platform, and size in bytes.
   */
  readonly package: (input: WindowsPackageInput) => Promise<PackageResult>;
}

/**
 * Single architecture Mach-O slice input for `MacOSPackager.package()`.
 *
 * @example
 * ```ts
 * import type { MachOSliceInput } from "ttunlov:toolchain/packaging";
 * import { MACOS_ARCHITECTURES } from "ttunlov:toolchain/packaging";
 *
 * const slice: MachOSliceInput = {
 *   architecture: MACOS_ARCHITECTURES.arm64,
 *   executablePath: "build/app-arm64",
 * };
 * console.log(slice.architecture);
 * ```
 */
export interface MachOSliceInput {
  /** Target CPU architecture (`"arm64"` or `"x86-64"`). */
  readonly architecture: MacOSArchitecture;
  /** Path to the linked Mach-O executable for `architecture`. */
  readonly executablePath: string;
}

/**
 * Bundle metadata configuration for `createMacOSPackager()`.
 *
 * @example
 * ```ts
 * import type { MacOSPackagerOptions } from "ttunlov:toolchain/packaging";
 *
 * const options: MacOSPackagerOptions = {
 *   bundleIdentifier: "com.example.my-app",
 *   displayName: "MyApp",
 *   version: "1.0.0",
 * };
 * console.log(options.displayName);
 * ```
 */
export interface MacOSPackagerOptions {
  /** Reverse-DNS `CFBundleIdentifier` (`_` is normalized to `-`). Required for `"app-bundle"`. */
  readonly bundleIdentifier?: string;
  /** Human-readable app name and bundle executable filename. Required for `"app-bundle"`. */
  readonly displayName?: string;
  /** Optional `.icns` icon path copied into `Contents/Resources/`. */
  readonly iconPath?: string;
  /**
   * Application version string.
   *
   * @default `"1.0.0"`
   */
  readonly version?: string;
}

/**
 * Input slices and output format for `MacOSPackager.package()`.
 *
 * @example
 * ```ts
 * import type { MacOSPackageInput } from "ttunlov:toolchain/packaging";
 * import { MACOS_ARCHITECTURES, MACOS_PACKAGE_FORMATS } from "ttunlov:toolchain/packaging";
 *
 * const input: MacOSPackageInput = {
 *   format: MACOS_PACKAGE_FORMATS.appBundle,
 *   slices: [{ architecture: MACOS_ARCHITECTURES.arm64, executablePath: "build/app-arm64" }],
 *   outputPath: "dist/MyApp.app",
 * };
 * console.log(input.format);
 * ```
 */
export interface MacOSPackageInput {
  /** Output format (`"binary"` or `"app-bundle"`). */
  readonly format: MacOSPackageFormat;
  /** Destination path for the binary or `.app` directory. */
  readonly outputPath: string;
  /** 1 slice for a thin binary, or 2 slices (`arm64` + `x86-64`) stitched into a 16 KB universal fat Mach-O. */
  readonly slices: readonly MachOSliceInput[];
}

/**
 * Packager handle emitting macOS standalone binaries or `.app` bundles.
 *
 * @example
 * ```ts
 * import type { MacOSPackager } from "ttunlov:toolchain/packaging";
 * import {
 *   createMacOSPackager,
 *   MACOS_ARCHITECTURES,
 *   MACOS_PACKAGE_FORMATS,
 * } from "ttunlov:toolchain/packaging";
 *
 * const packager: MacOSPackager = createMacOSPackager({
 *   bundleIdentifier: "com.example.app",
 *   displayName: "MyApp",
 * });
 * await packager.package({
 *   format: MACOS_PACKAGE_FORMATS.appBundle,
 *   slices: [{ architecture: MACOS_ARCHITECTURES.arm64, executablePath: "build/app-arm64" }],
 *   outputPath: "dist/MyApp.app",
 * });
 * ```
 */
export interface MacOSPackager {
  /**
   * Stitches universal slices when needed and writes the macOS binary or `.app` bundle.
   *
   * @param input Output format, destination path, and architecture slices.
   * @returns Packaging result containing the output path, platform, and size in bytes.
   */
  readonly package: (input: MacOSPackageInput) => Promise<PackageResult>;
}

/**
 * Bundle metadata configuration for `createIOSPackager()`.
 *
 * @example
 * ```ts
 * import type { IOSPackagerOptions } from "ttunlov:toolchain/packaging";
 *
 * const options: IOSPackagerOptions = {
 *   bundleIdentifier: "com.example.app",
 *   displayName: "MyApp",
 *   version: "1.0.0",
 *   minimumOSVersion: "15.0",
 * };
 * console.log(options.bundleIdentifier);
 * ```
 */
export interface IOSPackagerOptions {
  /** Reverse-DNS `CFBundleIdentifier` (`_` is normalized to `-`). */
  readonly bundleIdentifier: string;
  /** Human-readable app name and bundle executable filename. */
  readonly displayName: string;
  /**
   * Minimum deployment target version.
   *
   * @default `"15.0"`
   */
  readonly minimumOSVersion?: string;
  /**
   * Application version string.
   *
   * @default `"1.0.0"`
   */
  readonly version?: string;
}

/**
 * Input binary and output format for `IOSPackager.package()`.
 *
 * @example
 * ```ts
 * import type { IOSPackageInput } from "ttunlov:toolchain/packaging";
 * import { IOS_PACKAGE_FORMATS } from "ttunlov:toolchain/packaging";
 *
 * const input: IOSPackageInput = {
 *   format: IOS_PACKAGE_FORMATS.appBundle,
 *   executablePath: "build/app-ios",
 *   outputPath: "dist/MyApp.app",
 * };
 * console.log(input.outputPath);
 * ```
 */
export interface IOSPackageInput {
  /** Path to the linked `arm64` iOS executable. */
  readonly executablePath: string;
  /** Output format (`"app-bundle"` or `"ipa"`). */
  readonly format: IOSPackageFormat;
  /** Destination path for the `.app` directory or `.ipa` archive. */
  readonly outputPath: string;
}

/**
 * Packager handle emitting iOS `.app` bundles or `.ipa` archives.
 *
 * @example
 * ```ts
 * import type { IOSPackager } from "ttunlov:toolchain/packaging";
 * import { createIOSPackager, IOS_PACKAGE_FORMATS } from "ttunlov:toolchain/packaging";
 *
 * const packager: IOSPackager = createIOSPackager({
 *   bundleIdentifier: "com.example.app",
 *   displayName: "MyApp",
 * });
 * await packager.package({
 *   format: IOS_PACKAGE_FORMATS.appBundle,
 *   executablePath: "build/app-ios",
 *   outputPath: "dist/MyApp.app",
 * });
 * ```
 */
export interface IOSPackager {
  /**
   * Assembles the iOS `.app` bundle or `.ipa` archive at `outputPath`.
   *
   * @param input Input executable path, output format, and destination path.
   * @returns Packaging result containing the output path, platform, and size in bytes.
   */
  readonly package: (input: IOSPackageInput) => Promise<PackageResult>;
}

/**
 * Per-ABI native library entry for `AndroidPackager.package()`.
 *
 * @example
 * ```ts
 * import type { AndroidLibraryInput } from "ttunlov:toolchain/packaging";
 * import { ANDROID_ABIS } from "ttunlov:toolchain/packaging";
 *
 * const library: AndroidLibraryInput = {
 *   abi: ANDROID_ABIS.arm64V8a,
 *   sharedLibraryPath: "build/arm64-v8a/libapp.so",
 * };
 * console.log(library.abi);
 * ```
 */
export interface AndroidLibraryInput {
  /** Android ABI directory under `lib/`. */
  readonly abi: AndroidABI;
  /** Path to the linked `libapp.so` shared library for `abi`. */
  readonly sharedLibraryPath: string;
}

/**
 * Shell template and manifest metadata configuration for `createAndroidPackager()`.
 *
 * @example
 * ```ts
 * import type { AndroidPackagerOptions } from "ttunlov:toolchain/packaging";
 *
 * const options: AndroidPackagerOptions = {
 *   packageIdentifier: "com.example.app",
 *   applicationLabel: "MyApp",
 *   shellTemplatePath: "templates/android/shell.apk",
 * };
 * console.log(options.packageIdentifier);
 * ```
 */
export interface AndroidPackagerOptions {
  /** Human-readable Android application label. */
  readonly applicationLabel: string;
  /** Reverse-DNS Android package name (`-` is normalized to `_`). */
  readonly packageIdentifier: string;
  /** Path to the prebuilt `.apk` or `.aab` shell template from the export template. */
  readonly shellTemplatePath: string;
}

/**
 * Input libraries and output format for `AndroidPackager.package()`.
 *
 * @example
 * ```ts
 * import type { AndroidPackageInput } from "ttunlov:toolchain/packaging";
 * import { ANDROID_ABIS, ANDROID_PACKAGE_FORMATS } from "ttunlov:toolchain/packaging";
 *
 * const input: AndroidPackageInput = {
 *   format: ANDROID_PACKAGE_FORMATS.apk,
 *   libraries: [{ abi: ANDROID_ABIS.arm64V8a, sharedLibraryPath: "build/libapp.so" }],
 *   outputPath: "dist/app-unsigned.apk",
 * };
 * console.log(input.format);
 * ```
 */
export interface AndroidPackageInput {
  /** Output format (`"apk"` or `"aab"`). */
  readonly format: AndroidPackageFormat;
  /** One or more ABI-specific `libapp.so` binaries to inject. */
  readonly libraries: readonly AndroidLibraryInput[];
  /** Destination path for the unsigned `.apk` or `.aab`. */
  readonly outputPath: string;
}

/**
 * Packager handle emitting unsigned Android `.apk` or `.aab` packages.
 *
 * @example
 * ```ts
 * import type { AndroidPackager } from "ttunlov:toolchain/packaging";
 * import {
 *   ANDROID_ABIS,
 *   ANDROID_PACKAGE_FORMATS,
 *   createAndroidPackager,
 * } from "ttunlov:toolchain/packaging";
 *
 * const packager: AndroidPackager = createAndroidPackager({
 *   packageIdentifier: "com.example.app",
 *   applicationLabel: "MyApp",
 *   shellTemplatePath: "templates/android/shell.apk",
 * });
 * await packager.package({
 *   format: ANDROID_PACKAGE_FORMATS.apk,
 *   libraries: [{ abi: ANDROID_ABIS.arm64V8a, sharedLibraryPath: "build/libapp.so" }],
 *   outputPath: "dist/app-unsigned.apk",
 * });
 * ```
 */
export interface AndroidPackager {
  /**
   * Injects native libraries, patches `AndroidManifest.xml`, aligns entries, and writes `outputPath`.
   *
   * @param input Output format, ABI-specific libraries, and destination path.
   * @returns Packaging result containing the output path, platform, and size in bytes.
   */
  readonly package: (input: AndroidPackageInput) => Promise<PackageResult>;
}

const PACKAGING_CHANNEL = $ttunlov_create_host_channel(
  typeof $ttunlov_toolchain_packaging_bridge === "undefined"
    ? undefined
    : $ttunlov_toolchain_packaging_bridge,
  {
    defaultErrorName: "PackagingError",
    errorConstructors: {
      PackagingError,
      TypeError,
    },
  },
);

/**
 * Creates a `LinuxPackager` that finalizes linked ELF executables.
 *
 * @returns A `LinuxPackager` handle.
 * @supports native
 *
 * @example
 * ```ts
 * import { createLinuxPackager } from "ttunlov:toolchain/packaging";
 *
 * const packager = createLinuxPackager();
 * const result = await packager.package({
 *   executablePath: "build/app",
 *   outputPath: "dist/app",
 * });
 * console.log(result.outputPath);
 * ```
 */
export function createLinuxPackager(): LinuxPackager {
  return {
    package(input: LinuxPackageInput): Promise<PackageResult> {
      return PACKAGING_CHANNEL.callAsync<PackageResult>("package_linux", {
        executablePath: input.executablePath,
        outputPath: input.outputPath,
      });
    },
  };
}

/**
 * Creates a `WindowsPackager` that finalizes PE/COFF `.exe` executables and
 * optionally patches the PE subsystem header.
 *
 * @param options Optional Windows PE subsystem configuration.
 * @returns A `WindowsPackager` handle.
 * @supports native
 *
 * @example
 * ```ts
 * import { createWindowsPackager, WINDOWS_SUBSYSTEMS } from "ttunlov:toolchain/packaging";
 *
 * const packager = createWindowsPackager({ subsystem: WINDOWS_SUBSYSTEMS.windows });
 * const result = await packager.package({
 *   executablePath: "build/app.exe",
 *   outputPath: "dist/app.exe",
 * });
 * console.log(result.outputPath);
 * ```
 */
export function createWindowsPackager(options?: WindowsPackagerOptions): WindowsPackager {
  const subsystem = options?.subsystem;
  return {
    package(input: WindowsPackageInput): Promise<PackageResult> {
      return PACKAGING_CHANNEL.callAsync<PackageResult>("package_windows", {
        executablePath: input.executablePath,
        outputPath: input.outputPath,
        subsystem,
      });
    },
  };
}

/**
 * Creates a `MacOSPackager` that stitches universal Mach-O binaries and
 * assembles `.app` bundles with `Info.plist`.
 *
 * @param options Optional macOS bundle metadata (required for `"app-bundle"` output).
 * @returns A `MacOSPackager` handle.
 * @supports native
 *
 * @example
 * ```ts
 * import {
 *   createMacOSPackager,
 *   MACOS_ARCHITECTURES,
 *   MACOS_PACKAGE_FORMATS,
 * } from "ttunlov:toolchain/packaging";
 *
 * const packager = createMacOSPackager({
 *   bundleIdentifier: "com.example.app",
 *   displayName: "MyApp",
 * });
 * const result = await packager.package({
 *   format: MACOS_PACKAGE_FORMATS.appBundle,
 *   slices: [{ architecture: MACOS_ARCHITECTURES.arm64, executablePath: "build/app-arm64" }],
 *   outputPath: "dist/MyApp.app",
 * });
 * console.log(result.outputPath);
 * ```
 */
export function createMacOSPackager(options?: MacOSPackagerOptions): MacOSPackager {
  return {
    package(input: MacOSPackageInput): Promise<PackageResult> {
      return PACKAGING_CHANNEL.callAsync<PackageResult>("package_macos", {
        format: input.format,
        slices: input.slices,
        outputPath: input.outputPath,
        bundleIdentifier: options?.bundleIdentifier,
        displayName: options?.displayName,
        version: options?.version,
        iconPath: options?.iconPath,
      });
    },
  };
}

/**
 * Creates an `IOSPackager` that assembles iOS `.app` bundles or `.ipa` archives.
 *
 * @param options iOS bundle metadata (`bundleIdentifier`, `displayName`, optional version and minimum OS version).
 * @returns An `IOSPackager` handle.
 * @supports native
 *
 * @example
 * ```ts
 * import { createIOSPackager, IOS_PACKAGE_FORMATS } from "ttunlov:toolchain/packaging";
 *
 * const packager = createIOSPackager({
 *   bundleIdentifier: "com.example.app",
 *   displayName: "MyApp",
 * });
 * const result = await packager.package({
 *   format: IOS_PACKAGE_FORMATS.appBundle,
 *   executablePath: "build/app-ios",
 *   outputPath: "dist/MyApp.app",
 * });
 * console.log(result.outputPath);
 * ```
 */
export function createIOSPackager(options: IOSPackagerOptions): IOSPackager {
  return {
    package(input: IOSPackageInput): Promise<PackageResult> {
      return PACKAGING_CHANNEL.callAsync<PackageResult>("package_ios", {
        format: input.format,
        executablePath: input.executablePath,
        outputPath: input.outputPath,
        bundleIdentifier: options.bundleIdentifier,
        displayName: options.displayName,
        version: options.version,
        minimumOSVersion: options.minimumOSVersion,
      });
    },
  };
}

/**
 * Creates an `AndroidPackager` that injects native ABI libraries into an
 * Android `.apk` or `.aab` shell template.
 *
 * @param options Android package metadata and shell template path.
 * @returns An `AndroidPackager` handle.
 * @supports native
 *
 * @example
 * ```ts
 * import {
 *   ANDROID_ABIS,
 *   ANDROID_PACKAGE_FORMATS,
 *   createAndroidPackager,
 * } from "ttunlov:toolchain/packaging";
 *
 * const packager = createAndroidPackager({
 *   packageIdentifier: "com.example.app",
 *   applicationLabel: "MyApp",
 *   shellTemplatePath: "templates/android/shell.apk",
 * });
 * const result = await packager.package({
 *   format: ANDROID_PACKAGE_FORMATS.apk,
 *   libraries: [{ abi: ANDROID_ABIS.arm64V8a, sharedLibraryPath: "build/libapp.so" }],
 *   outputPath: "dist/app-unsigned.apk",
 * });
 * console.log(result.outputPath);
 * ```
 */
export function createAndroidPackager(options: AndroidPackagerOptions): AndroidPackager {
  return {
    package(input: AndroidPackageInput): Promise<PackageResult> {
      return PACKAGING_CHANNEL.callAsync<PackageResult>("package_android", {
        format: input.format,
        shellTemplatePath: options.shellTemplatePath,
        libraries: input.libraries,
        outputPath: input.outputPath,
        packageIdentifier: options.packageIdentifier,
        applicationLabel: options.applicationLabel,
      });
    },
  };
}
