/**
 * `ttunlov:toolchain/_templating/types`: Shared types, constants, and error
 * classes for `ttunlov:toolchain/templating`.
 *
 * @module
 * @internal
 */
import type { BuildTemplate } from "ttunlov:platform/build";
import type { Architecture, OperatingSystem } from "ttunlov:platform/operating-system";
import type { TemplateDirectories, TemplateDirectory } from "ttunlov:toolchain/pathing";
import type { ResolvedTarget, TargetSlice } from "ttunlov:toolchain/targeting";

/**
 * Installation status values reported for an export template entry.
 *
 * @example
 * ```ts
 * import { TEMPLATE_INSTALL_STATUSES } from "ttunlov:toolchain/templating";
 *
 * console.log(TEMPLATE_INSTALL_STATUSES.installed, TEMPLATE_INSTALL_STATUSES.notInstalled);
 * ```
 */
export const TEMPLATE_INSTALL_STATUSES: {
  readonly installed: "installed";
  readonly notInstalled: "not-installed";
} = {
  installed: "installed",
  notInstalled: "not-installed",
} as const;

/**
 * Installation status union for an export template entry.
 *
 * @example
 * ```ts
 * import type { TemplateInstallStatus } from "ttunlov:toolchain/templating";
 * import { TEMPLATE_INSTALL_STATUSES } from "ttunlov:toolchain/templating";
 *
 * const status: TemplateInstallStatus = TEMPLATE_INSTALL_STATUSES.installed;
 * console.log(status);
 * ```
 */
export type TemplateInstallStatus =
  (typeof TEMPLATE_INSTALL_STATUSES)[keyof typeof TEMPLATE_INSTALL_STATUSES];

/**
 * Base error thrown when managing or installing export templates fails.
 *
 * @example
 * ```ts
 * import { TemplateError } from "ttunlov:toolchain/templating";
 *
 * const error = new TemplateError("Export template archive is missing a lib directory");
 * console.log(error.name, error.message);
 * ```
 */
export class TemplateError extends Error {
  constructor(message?: string, options?: Readonly<ErrorOptions>) {
    super(message, options);
    this.name = "TemplateError";
  }
}

/**
 * Error thrown when a requested export template is not present in the release
 * manifest or cannot be found at the remote download URL.
 *
 * @example
 * ```ts
 * import { TemplateNotFoundError } from "ttunlov:toolchain/templating";
 *
 * const error = new TemplateNotFoundError("Export template was not found");
 * console.log(error.name);
 * ```
 */
export class TemplateNotFoundError extends TemplateError {
  constructor(message?: string, options?: Readonly<ErrorOptions>) {
    super(message, options);
    this.name = "TemplateNotFoundError";
  }
}

/**
 * Error thrown when a downloaded or local export template archive does not
 * match the expected SHA-256 digest.
 *
 * @example
 * ```ts
 * import { TemplateChecksumError } from "ttunlov:toolchain/templating";
 *
 * const error = new TemplateChecksumError("SHA-256 checksum mismatch");
 * console.log(error.name);
 * ```
 */
export class TemplateChecksumError extends TemplateError {
  constructor(message?: string, options?: Readonly<ErrorOptions>) {
    super(message, options);
    this.name = "TemplateChecksumError";
  }
}

/**
 * Metadata and cache installation status for a single export template target.
 *
 * @example
 * ```ts
 * import type { TemplateEntry } from "ttunlov:toolchain/templating";
 * import { listTemplates } from "ttunlov:toolchain/templating";
 *
 * const entries: readonly TemplateEntry[] = await listTemplates();
 * for (const entry of entries) {
 *   console.log(entry.version, entry.target, entry.status);
 * }
 * ```
 */
export interface TemplateEntry {
  /** Release archive filename from the manifest, when known. */
  readonly archive: string | undefined;
  /** Target CPU architecture identifier. */
  readonly architecture: Architecture;
  /** Expected or installed concrete template directory layout for this triple. */
  readonly directory: TemplateDirectory;
  /** Target operating system identifier. */
  readonly platform: OperatingSystem;
  /** Lowercase hexadecimal SHA-256 digest from the manifest, when known. */
  readonly sha256: string | undefined;
  /** Whether this template is currently installed in the cache. */
  readonly status: TemplateInstallStatus;
  /** Display target string in `<platform>/<architecture>` form. */
  readonly target: string;
  /** Target triple identifier. */
  readonly triple: string;
  /** Toolchain version associated with this template. */
  readonly version: string;
}

/**
 * Result returned for each concrete target slice processed by `install()`.
 *
 * @example
 * ```ts
 * import type { InstalledTemplate } from "ttunlov:toolchain/templating";
 * import { resolveHostTarget } from "ttunlov:toolchain/targeting";
 * import { installTemplate } from "ttunlov:toolchain/templating";
 *
 * const results: readonly InstalledTemplate[] = await installTemplate(resolveHostTarget());
 * console.log(results[0]?.directory.root);
 * ```
 */
export interface InstalledTemplate {
  /** `true` when the template was already cached and skipped without reinstalling. */
  readonly alreadyInstalled: boolean;
  /** Installed concrete template directory layout for this triple. */
  readonly directory: TemplateDirectory;
  /** Display target string in `<platform>/<architecture>` form. */
  readonly target: string;
  /** Target triple identifier. */
  readonly triple: string;
  /** Toolchain version under which the template is installed. */
  readonly version: string;
}

/**
 * Configuration options for `createTemplateStore()`.
 *
 * @example
 * ```ts
 * import type { TemplateStoreOptions } from "ttunlov:toolchain/templating";
 * import { createTemplateDirectories } from "ttunlov:toolchain/pathing";
 * import { createTemplateStore } from "ttunlov:toolchain/templating";
 *
 * const options: TemplateStoreOptions = {
 *   directories: createTemplateDirectories({ rootDirectory: "/tmp/ttunlov-templates" }),
 * };
 * const store = createTemplateStore(options);
 * console.log(store.directories.root);
 * ```
 */
export interface TemplateStoreOptions {
  /**
   * Export template cache directory layout bound to this store.
   *
   * @default `TEMPLATE_DIRECTORIES`
   */
  readonly directories?: TemplateDirectories;
  /**
   * Release template manifest entries used for discovery and checksum verification.
   *
   * @default `TTUNLOV_TEMPLATES`
   */
  readonly manifest?: readonly BuildTemplate[];
  /**
   * Base repository URL hosting release archives.
   *
   * @default `TTUNLOV_REPOSITORY_URL`
   */
  readonly repositoryURL?: string;
}

/**
 * Options for `TemplateStore.list()`.
 *
 * @example
 * ```ts
 * import type { TemplateStoreListOptions } from "ttunlov:toolchain/templating";
 * import { createTemplateStore } from "ttunlov:toolchain/templating";
 *
 * const options: TemplateStoreListOptions = { installedOnly: true };
 * const store = createTemplateStore();
 * const entries = await store.list(options);
 * console.log(entries.length);
 * ```
 */
export interface TemplateStoreListOptions {
  /**
   * List templates across every cached version instead of a single version.
   *
   * @default `false`
   */
  readonly allVersions?: boolean;
  /**
   * Include only templates currently installed on disk.
   *
   * @default `false`
   */
  readonly installedOnly?: boolean;
  /**
   * Specific toolchain version to inspect. Cannot be combined with `allVersions: true`.
   *
   * @default store `version`
   */
  readonly version?: string;
}

/**
 * Options for top-level `listTemplates()`.
 *
 * @example
 * ```ts
 * import type { ListTemplatesOptions } from "ttunlov:toolchain/templating";
 * import { listTemplates } from "ttunlov:toolchain/templating";
 *
 * const options: ListTemplatesOptions = { allVersions: true };
 * const entries = await listTemplates(options);
 * console.log(entries.length);
 * ```
 */
export interface ListTemplatesOptions extends TemplateStoreOptions, TemplateStoreListOptions {}

/**
 * Options for `TemplateStore.install()`.
 *
 * @example
 * ```ts
 * import type { TemplateStoreInstallOptions } from "ttunlov:toolchain/templating";
 * import { resolveHostTarget } from "ttunlov:toolchain/targeting";
 * import { createTemplateStore } from "ttunlov:toolchain/templating";
 *
 * const options: TemplateStoreInstallOptions = { force: true };
 * const store = createTemplateStore();
 * await store.install(resolveHostTarget(), options);
 * ```
 */
export interface TemplateStoreInstallOptions {
  /** Local `.tar.zst` archive path to unpack instead of downloading from the network. */
  readonly archivePath?: string;
  /**
   * Reinstall even when the target template directory already exists.
   *
   * @default `false`
   */
  readonly force?: boolean;
  /**
   * Override the repository URL used to construct the download link.
   *
   * @default store `repositoryURL`
   */
  readonly repositoryURL?: string;
  /**
   * Whether to verify the archive SHA-256 digest against the manifest.
   *
   * @default `true`
   */
  readonly shouldVerifyChecksum?: boolean;
  /** Optional `AbortSignal` to cancel an in-flight download. */
  readonly signal?: AbortSignal;
  /**
   * Specific toolchain version under which to install the template.
   *
   * @default store `version`
   */
  readonly version?: string;
}

/**
 * Options for top-level `installTemplate()`.
 *
 * @example
 * ```ts
 * import type { InstallTemplateOptions } from "ttunlov:toolchain/templating";
 * import { resolveHostTarget } from "ttunlov:toolchain/targeting";
 * import { installTemplate } from "ttunlov:toolchain/templating";
 *
 * const options: InstallTemplateOptions = { force: true };
 * await installTemplate(resolveHostTarget(), options);
 * ```
 */
export interface InstallTemplateOptions extends TemplateStoreOptions, TemplateStoreInstallOptions {}

/**
 * Options for `TemplateStore.remove()`.
 *
 * @example
 * ```ts
 * import type { TemplateStoreRemoveOptions } from "ttunlov:toolchain/templating";
 * import { resolveHostTarget } from "ttunlov:toolchain/targeting";
 * import { createTemplateStore } from "ttunlov:toolchain/templating";
 *
 * const options: TemplateStoreRemoveOptions = { version: "0.1.0" };
 * const store = createTemplateStore();
 * await store.remove(resolveHostTarget(), options);
 * ```
 */
export interface TemplateStoreRemoveOptions {
  /**
   * Specific toolchain version from which to remove the template.
   *
   * @default store `version`
   */
  readonly version?: string;
}

/**
 * Options for top-level `removeTemplate()`.
 *
 * @example
 * ```ts
 * import type { RemoveTemplateOptions } from "ttunlov:toolchain/templating";
 * import { resolveHostTarget } from "ttunlov:toolchain/targeting";
 * import { removeTemplate } from "ttunlov:toolchain/templating";
 *
 * const options: RemoveTemplateOptions = { version: "0.1.0" };
 * await removeTemplate(resolveHostTarget(), options);
 * ```
 */
export interface RemoveTemplateOptions
  extends Pick<TemplateStoreOptions, "directories">, TemplateStoreRemoveOptions {}

/**
 * Options for `TemplateStore.prune()`.
 *
 * @example
 * ```ts
 * import type { TemplateStorePruneOptions } from "ttunlov:toolchain/templating";
 * import { createTemplateStore } from "ttunlov:toolchain/templating";
 *
 * const options: TemplateStorePruneOptions = { allVersions: true };
 * const store = createTemplateStore();
 * const pruned = await store.prune(options);
 * console.log(pruned);
 * ```
 */
export interface TemplateStorePruneOptions {
  /**
   * Remove every cached version directory, including the active store version.
   *
   * @default `false`
   */
  readonly allVersions?: boolean;
  /**
   * Remove only this specific cached version directory. Cannot be combined with `allVersions: true`.
   */
  readonly version?: string;
}

/**
 * Options for top-level `pruneTemplates()`.
 *
 * @example
 * ```ts
 * import type { PruneTemplatesOptions } from "ttunlov:toolchain/templating";
 * import { pruneTemplates } from "ttunlov:toolchain/templating";
 *
 * const options: PruneTemplatesOptions = { allVersions: false };
 * const pruned = await pruneTemplates(options);
 * console.log(pruned);
 * ```
 */
export interface PruneTemplatesOptions
  extends Pick<TemplateStoreOptions, "directories">, TemplateStorePruneOptions {}

/**
 * Configured export template cache handle for listing, installing, removing,
 * and pruning cached export templates.
 *
 * @example
 * ```ts
 * import type { TemplateStore } from "ttunlov:toolchain/templating";
 * import { createTemplateStore } from "ttunlov:toolchain/templating";
 *
 * const store: TemplateStore = createTemplateStore();
 * const entries = await store.list();
 * console.log(entries.length);
 * ```
 */
export interface TemplateStore {
  /** Export template directory layout bound to this store. */
  readonly directories: TemplateDirectories;
  /** Release template manifest entries bound to this store. */
  readonly manifest: readonly BuildTemplate[];
  /** Base repository URL bound to this store. */
  readonly repositoryURL: string;
  /**
   * Resolves the GitHub Release archive download URL for `template`.
   *
   * @param template Manifest entry describing the archive.
   * @param version Optional version override.
   * @returns Full archive download URL.
   */
  readonly resolveDownloadURL: (template: BuildTemplate, version?: string) => string;
  /**
   * Lists available and installed export templates sorted by version, then target.
   *
   * @param options Optional version and installation filters.
   * @returns Sorted template entries.
   */
  readonly list: (options?: TemplateStoreListOptions) => Promise<readonly TemplateEntry[]>;
  /**
   * Downloads (or reads from a local archive), verifies, and installs the export
   * template for each concrete slice in `target`.
   *
   * @param target Resolved compilation target or concrete target slice.
   * @param options Optional archive source, force, checksum, and abort controls.
   * @returns Installation results for each concrete slice in `target`.
   */
  readonly install: (
    target: ResolvedTarget | TargetSlice,
    options?: TemplateStoreInstallOptions,
  ) => Promise<readonly InstalledTemplate[]>;
  /**
   * Removes cached export template directories for each concrete slice in `target`.
   *
   * @param target Resolved compilation target or concrete target slice.
   * @param options Optional version override.
   * @returns Target triples whose cached directories were removed.
   */
  readonly remove: (
    target: ResolvedTarget | TargetSlice,
    options?: TemplateStoreRemoveOptions,
  ) => Promise<readonly string[]>;
  /**
   * Prunes cached export template version directories.
   *
   * @param options Optional scope restricting pruning to one version or all versions.
   * @returns Sorted list of pruned version strings.
   */
  readonly prune: (options?: TemplateStorePruneOptions) => Promise<readonly string[]>;
}
