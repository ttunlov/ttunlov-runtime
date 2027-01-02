/**
 * Cryptographic code-signing factories
 * for Apple (Mach-O, `.app`, `.ipa`) and Android (`.apk`, `.aab`) artifacts.
 *
 * @module ttunlov:toolchain/signing
 */

declare const $ttunlov_toolchain_signing_bridge: __TtunlovHostChannelBridge;

/**
 * Options for constructing a `SigningError`.
 *
 * @example
 * ```ts
 * import type { SigningErrorOptions } from "ttunlov:toolchain/signing";
 * import { SigningError } from "ttunlov:toolchain/signing";
 *
 * const options: SigningErrorOptions = { code: "NotFound" };
 * throw new SigningError("Signing target does not exist", options);
 * ```
 */
export interface SigningErrorOptions extends ErrorOptions {
  /** Machine-readable error category (for example `"NotFound"`, `"InvalidCredentials"`, or `"NotImplemented"`). */
  readonly code?: string;
}

/**
 * Thrown or rejected when code signing fails.
 *
 * @example
 * ```ts
 * import { APPLE_SIGNING_MODES, createAppleSigner, SigningError } from "ttunlov:toolchain/signing";
 *
 * const signer = createAppleSigner({
 *   mode: APPLE_SIGNING_MODES.adHoc,
 *   bundleIdentifier: "com.example.app",
 * });
 * try {
 *   await signer.sign("dist/MyApp.app");
 * } catch (error: unknown) {
 *   if (error instanceof SigningError) {
 *     console.error(error.code, error.message);
 *   }
 * }
 * ```
 */
export class SigningError extends Error {
  /** Machine-readable error category, when reported by the signer. */
  readonly code: string | undefined;

  constructor(message?: string, options?: Readonly<SigningErrorOptions>) {
    super(message, options);
    this.name = "SigningError";
    this.code = options?.code;
  }
}

/**
 * Apple code-signing credential modes.
 *
 * @example
 * ```ts
 * import { APPLE_SIGNING_MODES } from "ttunlov:toolchain/signing";
 *
 * console.log(APPLE_SIGNING_MODES.adHoc, APPLE_SIGNING_MODES.certificate);
 * ```
 */
export const APPLE_SIGNING_MODES = {
  adHoc: "ad-hoc",
  certificate: "certificate",
} as const;

/**
 * Apple code-signing mode union (`"ad-hoc"` or `"certificate"`).
 *
 * @example
 * ```ts
 * import type { AppleSigningMode } from "ttunlov:toolchain/signing";
 * import { APPLE_SIGNING_MODES } from "ttunlov:toolchain/signing";
 *
 * const mode: AppleSigningMode = APPLE_SIGNING_MODES.adHoc;
 * console.log(mode);
 * ```
 */
export type AppleSigningMode = (typeof APPLE_SIGNING_MODES)[keyof typeof APPLE_SIGNING_MODES];

/**
 * Result returned after signing an artifact on disk.
 *
 * @example
 * ```ts
 * import type { SignResult } from "ttunlov:toolchain/signing";
 *
 * const result: SignResult = { outputPath: "dist/MyApp.app" };
 * console.log(result.outputPath);
 * ```
 */
export interface SignResult {
  /** Path to the signed file or bundle written on disk. */
  readonly outputPath: string;
}

/**
 * Configuration for `createAppleSigner()`.
 *
 * @example
 * ```ts
 * import type { AppleSignerOptions } from "ttunlov:toolchain/signing";
 * import { APPLE_SIGNING_MODES } from "ttunlov:toolchain/signing";
 *
 * const options: AppleSignerOptions = {
 *   mode: APPLE_SIGNING_MODES.adHoc,
 *   bundleIdentifier: "com.example.app",
 * };
 * console.log(options.mode);
 * ```
 */
export interface AppleSignerOptions {
  /** Reverse-DNS bundle identifier embedded into the code signature. */
  readonly bundleIdentifier: string;
  /** Password decrypting `certificatePath`. */
  readonly certificatePassword?: string;
  /** Path to a PKCS#12 (`.p12`) signing certificate (required when `mode === "certificate"`). */
  readonly certificatePath?: string;
  /** Optional path to an entitlements `.plist` file. */
  readonly entitlementsPath?: string;
  /** Signing mode (`"ad-hoc"` for local/Apple Silicon execution or `"certificate"` for `.p12` distribution signing). */
  readonly mode: AppleSigningMode;
}

/**
 * Reusable signer handle for macOS and iOS Mach-O binaries, `.app` bundles,
 * and `.ipa` archives.
 *
 * @example
 * ```ts
 * import type { AppleSigner } from "ttunlov:toolchain/signing";
 * import { APPLE_SIGNING_MODES, createAppleSigner } from "ttunlov:toolchain/signing";
 *
 * const signer: AppleSigner = createAppleSigner({
 *   mode: APPLE_SIGNING_MODES.adHoc,
 *   bundleIdentifier: "com.example.app",
 * });
 * await signer.sign("dist/MyApp.app");
 * ```
 */
export interface AppleSigner {
  /**
   * Signs `targetPath` in place and resolves with the signed path.
   *
   * @param targetPath Path to the binary, `.app` bundle, or `.ipa` archive to sign.
   * @returns Signing result containing the signed artifact path.
   */
  readonly sign: (targetPath: string) => Promise<SignResult>;
}

/**
 * Configuration for `createAndroidSigner()`.
 *
 * @example
 * ```ts
 * import type { AndroidSignerOptions } from "ttunlov:toolchain/signing";
 * import { APPLICATION_DIRECTORIES, join } from "ttunlov:platform/path";
 *
 * const options: AndroidSignerOptions = {
 *   keystorePath: join(APPLICATION_DIRECTORIES.data, "signing", "android", "debug.keystore"),
 *   createDebugIfMissing: true,
 * };
 * console.log(options.keystorePath);
 * ```
 */
export interface AndroidSignerOptions {
  /**
   * Automatically generates a cached debug keystore at `keystorePath` when missing.
   *
   * @default `false`
   */
  readonly createDebugIfMissing?: boolean;
  /**
   * Key alias inside `keystorePath`.
   *
   * @default `"androiddebugkey"` for auto-created debug keystores
   */
  readonly keyAlias?: string;
  /**
   * Password for the signing key entry.
   *
   * @default `keystorePassword`
   */
  readonly keyPassword?: string;
  /** Password for `keystorePath`. */
  readonly keystorePassword?: string;
  /** Path to the PKCS#12 or JKS signing keystore. */
  readonly keystorePath: string;
}

/**
 * Reusable signer handle for Android `.apk` and `.aab` packages using APK
 * Signature Scheme v2/v3.
 *
 * @example
 * ```ts
 * import type { AndroidSigner } from "ttunlov:toolchain/signing";
 * import { APPLICATION_DIRECTORIES, join } from "ttunlov:platform/path";
 * import { createAndroidSigner } from "ttunlov:toolchain/signing";
 *
 * const signer: AndroidSigner = createAndroidSigner({
 *   keystorePath: join(APPLICATION_DIRECTORIES.data, "signing", "android", "debug.keystore"),
 *   createDebugIfMissing: true,
 * });
 * await signer.sign("dist/app-unsigned.apk", "dist/app.apk");
 * ```
 */
export interface AndroidSigner {
  /**
   * Signs `inputPath` and writes the signed package to `outputPath`.
   *
   * @param inputPath Path to the unsigned `.apk` or `.aab` package.
   * @param outputPath Destination path for the signed package.
   * @returns Signing result containing the signed package path.
   */
  readonly sign: (inputPath: string, outputPath: string) => Promise<SignResult>;
}

const SIGNING_CHANNEL = $ttunlov_create_host_channel(
  typeof $ttunlov_toolchain_signing_bridge === "undefined"
    ? undefined
    : $ttunlov_toolchain_signing_bridge,
  {
    defaultErrorName: "SigningError",
    errorConstructors: {
      SigningError,
      TypeError,
    },
  },
);

/**
 * Creates a reusable `AppleSigner` for signing macOS and iOS artifacts.
 *
 * @param options Apple signing mode, bundle identifier, and optional certificate/entitlements paths.
 * @returns An `AppleSigner` handle.
 * @supports native
 *
 * @example
 * ```ts
 * import { APPLE_SIGNING_MODES, createAppleSigner } from "ttunlov:toolchain/signing";
 *
 * const signer = createAppleSigner({
 *   mode: APPLE_SIGNING_MODES.adHoc,
 *   bundleIdentifier: "com.example.app",
 * });
 * await signer.sign("dist/MyApp.app");
 * ```
 */
export function createAppleSigner(options: AppleSignerOptions): AppleSigner {
  return {
    sign(targetPath: string): Promise<SignResult> {
      return SIGNING_CHANNEL.callAsync<SignResult>("sign_apple", {
        mode: options.mode,
        bundleIdentifier: options.bundleIdentifier,
        targetPath,
        entitlementsPath: options.entitlementsPath,
        certificatePath: options.certificatePath,
        certificatePassword: options.certificatePassword,
      });
    },
  };
}

/**
 * Creates a reusable `AndroidSigner` for signing Android `.apk` and `.aab`
 * packages.
 *
 * @param options Keystore path, credentials, and optional debug keystore auto-generation flag.
 * @returns An `AndroidSigner` handle.
 * @supports native
 *
 * @example
 * ```ts
 * import { APPLICATION_DIRECTORIES, join } from "ttunlov:platform/path";
 * import { createAndroidSigner } from "ttunlov:toolchain/signing";
 *
 * const signer = createAndroidSigner({
 *   keystorePath: join(APPLICATION_DIRECTORIES.data, "signing", "android", "debug.keystore"),
 *   createDebugIfMissing: true,
 * });
 * await signer.sign("dist/app-unsigned.apk", "dist/app.apk");
 * ```
 */
export function createAndroidSigner(options: AndroidSignerOptions): AndroidSigner {
  return {
    sign(inputPath: string, outputPath: string): Promise<SignResult> {
      return SIGNING_CHANNEL.callAsync<SignResult>("sign_android", {
        keystorePath: options.keystorePath,
        keyAlias: options.keyAlias,
        keystorePassword: options.keystorePassword,
        keyPassword: options.keyPassword,
        createDebugIfMissing: options.createDebugIfMissing,
        inputPath,
        outputPath,
      });
    },
  };
}
