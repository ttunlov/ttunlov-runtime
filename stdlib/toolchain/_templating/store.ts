/**
 * `ttunlov:toolchain/_templating/store`: Export template cache store factory
 * and top-level convenience operations for `ttunlov:toolchain/templating`.
 *
 * @module
 * @internal
 */
import type { BuildTemplate } from "ttunlov:platform/build";
import type { TemplateDirectories } from "ttunlov:toolchain/pathing";
import type { ResolvedTarget, TargetSlice } from "ttunlov:toolchain/targeting";
import type {
  InstalledTemplate,
  InstallTemplateOptions,
  ListTemplatesOptions,
  PruneTemplatesOptions,
  RemoveTemplateOptions,
  TemplateEntry,
  TemplateStore,
  TemplateStoreInstallOptions,
  TemplateStoreListOptions,
  TemplateStoreOptions,
  TemplateStorePruneOptions,
  TemplateStoreRemoveOptions,
} from "ttunlov:toolchain/_templating/types";
import { unpackDirectory } from "ttunlov:archive/tar";
import { createDecompressStream } from "ttunlov:compression/zstd";
import { createHasher, DIGEST_ALGORITHMS } from "ttunlov:crypto/digest";
import { encodeBytes as encodeHex } from "ttunlov:encoding/hex";
import {
  createTemporaryDirectory,
  ensureDirectory,
  openReadStream,
  readDirectory,
  remove,
  rename,
} from "ttunlov:io/filesystem";
import { TTUNLOV_REPOSITORY_URL, TTUNLOV_TEMPLATES } from "ttunlov:platform/build";
import { join } from "ttunlov:platform/path";
import { hasPathKind } from "ttunlov:toolchain/_internal/discovery";
import {
  assertNonEmptyString,
  assertOptionalNonEmptyString,
} from "ttunlov:toolchain/_internal/validation";
import { createTemplateDirectory, TEMPLATE_DIRECTORIES } from "ttunlov:toolchain/pathing";
import {
  compareTemplateEntries,
  compareTemplateVersions,
  formatTemplateTarget,
  lookupSliceByTriple,
  resolveTargetSlices,
  resolveTemplateDownloadURL,
} from "ttunlov:toolchain/_templating/target";
import {
  TEMPLATE_INSTALL_STATUSES,
  TemplateChecksumError,
  TemplateError,
  TemplateNotFoundError,
} from "ttunlov:toolchain/_templating/types";

async function listChildDirectoryNames(parentDirectory: string): Promise<readonly string[]> {
  if (!(await hasPathKind(parentDirectory, "directory"))) {
    return [];
  }
  const names: string[] = [];
  for await (const entry of readDirectory(parentDirectory)) {
    if (entry.kind === "directory" && !entry.name.startsWith(".")) {
      names.push(entry.name);
    }
  }
  return names;
}

async function listTemplatesForVersion(
  directories: TemplateDirectories,
  version: string,
  manifestForVersion: readonly BuildTemplate[],
  installedOnly: boolean,
): Promise<readonly TemplateEntry[]> {
  const versionDirectory = directories.versionDirectory(version);
  const installedTriples = new Set(await listChildDirectoryNames(versionDirectory));
  const manifestByTriple = new Map<string, BuildTemplate>(
    manifestForVersion.map((entry) => [entry.triple, entry]),
  );
  const allTriples = new Set<string>([...manifestByTriple.keys(), ...installedTriples]);
  const entries: TemplateEntry[] = [];

  for (const triple of allTriples) {
    const isInstalled = installedTriples.has(triple);
    if (installedOnly && !isInstalled) {
      continue;
    }
    const manifestEntry = manifestByTriple.get(triple);
    const knownSlice = lookupSliceByTriple(triple);
    const platform = manifestEntry?.platform ?? knownSlice?.platform;
    const architecture = manifestEntry?.architecture ?? knownSlice?.architecture;
    if (platform === undefined || architecture === undefined) {
      continue;
    }
    entries.push({
      version,
      platform,
      architecture,
      triple,
      target: formatTemplateTarget(platform, architecture),
      status: isInstalled
        ? TEMPLATE_INSTALL_STATUSES.installed
        : TEMPLATE_INSTALL_STATUSES.notInstalled,
      directory: directories.tripleDirectory(triple, version),
      archive: manifestEntry?.archive,
      sha256: manifestEntry?.sha256,
    });
  }

  return entries;
}

async function openTemplateArchiveStream(
  slice: TargetSlice,
  manifestEntry: BuildTemplate | undefined,
  version: string,
  repositoryURL: string,
  options?: TemplateStoreInstallOptions,
): Promise<{
  readonly expectedSHA256: string | undefined;
  readonly stream: ReadableStream<Uint8Array>;
}> {
  const shouldVerify = options?.shouldVerifyChecksum ?? true;
  if (options?.archivePath !== undefined) {
    assertNonEmptyString(options.archivePath, "options.archivePath");
    return {
      stream: openReadStream(options.archivePath),
      expectedSHA256: shouldVerify ? manifestEntry?.sha256 : undefined,
    };
  }
  if (manifestEntry === undefined) {
    const targetLabel = formatTemplateTarget(slice.platform, slice.architecture);
    throw new TemplateNotFoundError(
      `Export template '${targetLabel}' (${slice.clangTriple}) is not listed in the manifest for version '${version}'`,
    );
  }
  const downloadURL = resolveTemplateDownloadURL(manifestEntry, { repositoryURL, version });
  const response = await fetch(
    downloadURL,
    options?.signal === undefined ? undefined : { signal: options.signal },
  );
  if (response.status === 404) {
    throw new TemplateNotFoundError(`Export template archive was not found at '${downloadURL}'`);
  }
  if (!response.ok) {
    throw new TemplateError(
      `Failed to download export template from '${downloadURL}' (HTTP ${String(response.status)})`,
    );
  }
  if (response.body === null) {
    throw new TemplateError(
      `Download response from '${downloadURL}' did not include a readable body`,
    );
  }
  return {
    stream: response.body,
    expectedSHA256: shouldVerify ? manifestEntry.sha256 : undefined,
  };
}

async function resolveStagedPayloadDirectory(
  stagingPath: string,
  slice: TargetSlice,
): Promise<string> {
  const nestedTemplate = createTemplateDirectory(join(stagingPath, slice.architecture));
  if (await hasPathKind(nestedTemplate.lib, "directory")) {
    return nestedTemplate.root;
  }
  const flatTemplate = createTemplateDirectory(stagingPath);
  if (await hasPathKind(flatTemplate.lib, "directory")) {
    return flatTemplate.root;
  }
  throw new TemplateError(
    `Extracted archive for '${formatTemplateTarget(slice.platform, slice.architecture)}' is missing a lib directory`,
  );
}

async function unpackAndVerifyArchive(
  sourceStream: ReadableStream<Uint8Array>,
  stagingPath: string,
  expectedSHA256: string | undefined,
  targetLabel: string,
): Promise<void> {
  if (expectedSHA256 === undefined) {
    await unpackDirectory(sourceStream.pipeThrough(createDecompressStream()), stagingPath);
    return;
  }
  using hasher = createHasher(DIGEST_ALGORITHMS.sha256);
  const hashingTransform = new TransformStream<Uint8Array, Uint8Array>({
    transform(chunk, controller) {
      hasher.update(chunk);
      controller.enqueue(chunk);
    },
  });
  const tarStream = sourceStream
    .pipeThrough(hashingTransform)
    .pipeThrough(createDecompressStream());
  await unpackDirectory(tarStream, stagingPath);
  const actualDigest = encodeHex(await hasher.finalize()).toLowerCase();
  const normalizedExpected = expectedSHA256.toLowerCase();
  if (actualDigest !== normalizedExpected) {
    throw new TemplateChecksumError(
      `SHA-256 checksum mismatch for '${targetLabel}': expected ${normalizedExpected}, got ${actualDigest}`,
    );
  }
}

async function installTargetSlice(
  slice: TargetSlice,
  directories: TemplateDirectories,
  version: string,
  repositoryURL: string,
  manifest: readonly BuildTemplate[],
  options?: TemplateStoreInstallOptions,
): Promise<InstalledTemplate> {
  const targetLabel = formatTemplateTarget(slice.platform, slice.architecture);
  const versionDirectory = directories.versionDirectory(version);
  const destination = directories.tripleDirectory(slice.clangTriple, version);
  const isForce = options?.force ?? false;
  if (!isForce && (await hasPathKind(destination.root, "directory"))) {
    return {
      version,
      triple: slice.clangTriple,
      target: targetLabel,
      directory: destination,
      alreadyInstalled: true,
    };
  }

  const manifestEntry = manifest.find((entry) => entry.triple === slice.clangTriple);
  const { stream, expectedSHA256 } = await openTemplateArchiveStream(
    slice,
    manifestEntry,
    version,
    repositoryURL,
    options,
  );

  await ensureDirectory(versionDirectory);
  await using stagingDirectory = await createTemporaryDirectory({
    parentDirectory: versionDirectory,
    prefix: ".staging-",
  });
  await unpackAndVerifyArchive(stream, stagingDirectory.path, expectedSHA256, targetLabel);
  const payloadDirectory = await resolveStagedPayloadDirectory(stagingDirectory.path, slice);

  if (isForce && (await hasPathKind(destination.root, "directory"))) {
    await remove(destination.root, { recursive: true });
  }
  await rename(payloadDirectory, destination.root);

  return {
    version,
    triple: slice.clangTriple,
    target: targetLabel,
    directory: destination,
    alreadyInstalled: false,
  };
}

interface ResolvedStoreContext {
  readonly directories: TemplateDirectories;
  readonly manifest: readonly BuildTemplate[];
  readonly repositoryURL: string;
}

async function listStoreTemplates(
  context: ResolvedStoreContext,
  listOptions?: TemplateStoreListOptions,
): Promise<readonly TemplateEntry[]> {
  assertOptionalNonEmptyString(listOptions?.version, "options.version");
  const allVersions = listOptions?.allVersions ?? false;
  const installedOnly = listOptions?.installedOnly ?? false;
  if (allVersions && listOptions?.version !== undefined) {
    throw new TypeError("Cannot combine options.allVersions with options.version");
  }

  if (!allVersions) {
    const targetVersion = listOptions?.version ?? context.directories.version;
    const manifestForVersion =
      targetVersion === context.directories.version ? context.manifest : [];
    const entries = await listTemplatesForVersion(
      context.directories,
      targetVersion,
      manifestForVersion,
      installedOnly,
    );
    return [...entries].toSorted(compareTemplateEntries);
  }

  const cachedVersions = await listChildDirectoryNames(context.directories.root);
  const versionsToInspect = new Set<string>(cachedVersions);
  if (context.manifest.length > 0) {
    versionsToInspect.add(context.directories.version);
  }
  const batches = await Promise.all(
    [...versionsToInspect].map((candidateVersion) =>
      listTemplatesForVersion(
        context.directories,
        candidateVersion,
        candidateVersion === context.directories.version ? context.manifest : [],
        installedOnly,
      ),
    ),
  );
  return batches.flat().toSorted(compareTemplateEntries);
}

function installStoreTemplates(
  context: ResolvedStoreContext,
  target: ResolvedTarget | TargetSlice,
  installOptions?: TemplateStoreInstallOptions,
): Promise<readonly InstalledTemplate[]> {
  assertOptionalNonEmptyString(installOptions?.archivePath, "options.archivePath");
  assertOptionalNonEmptyString(installOptions?.repositoryURL, "options.repositoryURL");
  assertOptionalNonEmptyString(installOptions?.version, "options.version");

  const slices = resolveTargetSlices(target);
  if (installOptions?.archivePath !== undefined && slices.length > 1) {
    throw new TypeError("Cannot install from options.archivePath for a multi-architecture target");
  }
  const targetVersion = installOptions?.version ?? context.directories.version;
  const targetRepositoryURL = installOptions?.repositoryURL ?? context.repositoryURL;
  const manifestForVersion = targetVersion === context.directories.version ? context.manifest : [];

  return Promise.all(
    slices.map((slice) =>
      installTargetSlice(
        slice,
        context.directories,
        targetVersion,
        targetRepositoryURL,
        manifestForVersion,
        installOptions,
      ),
    ),
  );
}

async function removeStoreTemplates(
  context: ResolvedStoreContext,
  target: ResolvedTarget | TargetSlice,
  removeOptions?: TemplateStoreRemoveOptions,
): Promise<readonly string[]> {
  assertOptionalNonEmptyString(removeOptions?.version, "options.version");
  const targetVersion = removeOptions?.version ?? context.directories.version;
  const slices = resolveTargetSlices(target);
  const removedTriples = await Promise.all(
    slices.map(async (slice) => {
      const targetDirectory = context.directories.tripleDirectory(
        slice.clangTriple,
        targetVersion,
      ).root;
      if (!(await hasPathKind(targetDirectory, "directory"))) {
        return null;
      }
      await remove(targetDirectory, { recursive: true });
      return slice.clangTriple;
    }),
  );
  return removedTriples.filter((triple): triple is string => triple !== null);
}

async function pruneStoreTemplates(
  context: ResolvedStoreContext,
  pruneOptions?: TemplateStorePruneOptions,
): Promise<readonly string[]> {
  assertOptionalNonEmptyString(pruneOptions?.version, "options.version");
  const allVersions = pruneOptions?.allVersions ?? false;
  if (allVersions && pruneOptions?.version !== undefined) {
    throw new TypeError("Cannot combine options.allVersions with options.version");
  }

  if (pruneOptions?.version !== undefined) {
    const versionDirectory = context.directories.versionDirectory(pruneOptions.version);
    if (!(await hasPathKind(versionDirectory, "directory"))) {
      return [];
    }
    await remove(versionDirectory, { recursive: true });
    return [pruneOptions.version];
  }

  const cachedVersions = await listChildDirectoryNames(context.directories.root);
  const versionsToRemove = allVersions
    ? cachedVersions
    : cachedVersions.filter((candidate) => candidate !== context.directories.version);
  await Promise.all(
    versionsToRemove.map((candidate) =>
      remove(context.directories.versionDirectory(candidate), {
        recursive: true,
      }),
    ),
  );
  return [...versionsToRemove].toSorted(compareTemplateVersions);
}

/**
 * Creates a configured `TemplateStore` handle bound to a template directory
 * layout, repository URL, and release template manifest.
 *
 * @param options Optional overrides for template directories, repository URL, and manifest.
 * @returns Configured `TemplateStore` handle.
 * @supports native
 * @throws `TypeError` When any provided string option is empty.
 *
 * @example
 * ```ts
 * import { createTemplateStore } from "ttunlov:toolchain/templating";
 *
 * const store = createTemplateStore();
 * const entries = await store.list();
 * console.log(entries.length);
 * ```
 */
export function createTemplateStore(options?: TemplateStoreOptions): TemplateStore {
  assertOptionalNonEmptyString(options?.repositoryURL, "options.repositoryURL");

  const context: ResolvedStoreContext = {
    directories: options?.directories ?? TEMPLATE_DIRECTORIES,
    repositoryURL: options?.repositoryURL ?? TTUNLOV_REPOSITORY_URL,
    manifest: options?.manifest ?? TTUNLOV_TEMPLATES,
  };

  return {
    directories: context.directories,
    manifest: context.manifest,
    repositoryURL: context.repositoryURL,

    resolveDownloadURL(
      template: BuildTemplate,
      targetVersion: string = context.directories.version,
    ): string {
      return resolveTemplateDownloadURL(template, {
        repositoryURL: context.repositoryURL,
        version: targetVersion,
      });
    },

    list(listOptions?: TemplateStoreListOptions): Promise<readonly TemplateEntry[]> {
      return listStoreTemplates(context, listOptions);
    },

    install(
      target: ResolvedTarget | TargetSlice,
      installOptions?: TemplateStoreInstallOptions,
    ): Promise<readonly InstalledTemplate[]> {
      return installStoreTemplates(context, target, installOptions);
    },

    remove(
      target: ResolvedTarget | TargetSlice,
      removeOptions?: TemplateStoreRemoveOptions,
    ): Promise<readonly string[]> {
      return removeStoreTemplates(context, target, removeOptions);
    },

    prune(pruneOptions?: TemplateStorePruneOptions): Promise<readonly string[]> {
      return pruneStoreTemplates(context, pruneOptions);
    },
  };
}

/**
 * Lists available and installed export templates sorted by version, then target.
 *
 * @param options Optional directory layout, manifest, version, and installation filters.
 * @returns Sorted template entries.
 * @supports native
 * @throws `TypeError` When `options.allVersions` and `options.version` are both provided.
 *
 * @example
 * ```ts
 * import { listTemplates } from "ttunlov:toolchain/templating";
 *
 * const entries = await listTemplates();
 * console.log(entries.length);
 * ```
 */
export function listTemplates(options?: ListTemplatesOptions): Promise<readonly TemplateEntry[]> {
  const store = createTemplateStore({
    ...(options?.directories === undefined ? {} : { directories: options.directories }),
    ...(options?.manifest === undefined ? {} : { manifest: options.manifest }),
    ...(options?.repositoryURL === undefined ? {} : { repositoryURL: options.repositoryURL }),
  });
  return store.list({
    ...(options?.allVersions === undefined ? {} : { allVersions: options.allVersions }),
    ...(options?.installedOnly === undefined ? {} : { installedOnly: options.installedOnly }),
    ...(options?.version === undefined ? {} : { version: options.version }),
  });
}

/**
 * Downloads (or reads from a local archive), verifies, and installs the export
 * template for each concrete slice in `target`.
 *
 * @param target Resolved compilation target or concrete target slice.
 * @param options Optional directory layout, archive source, force, checksum, and abort controls.
 * @returns Installation results for each concrete slice in `target`.
 * @supports native
 * @throws `TemplateChecksumError` When the archive SHA-256 digest does not match the manifest.
 * @throws `TemplateError` When the download fails or the archive layout is invalid.
 * @throws `TemplateNotFoundError` When the target is missing from the manifest or remote server.
 * @throws `TypeError` When options are invalid or `archivePath` is paired with a multi-slice target.
 *
 * @example
 * ```ts
 * import { resolveHostTarget } from "ttunlov:toolchain/targeting";
 * import { installTemplate } from "ttunlov:toolchain/templating";
 *
 * const installed = await installTemplate(resolveHostTarget());
 * console.log(installed[0]?.directory);
 * ```
 */
export function installTemplate(
  target: ResolvedTarget | TargetSlice,
  options?: InstallTemplateOptions,
): Promise<readonly InstalledTemplate[]> {
  const store = createTemplateStore({
    ...(options?.directories === undefined ? {} : { directories: options.directories }),
    ...(options?.manifest === undefined ? {} : { manifest: options.manifest }),
    ...(options?.repositoryURL === undefined ? {} : { repositoryURL: options.repositoryURL }),
  });
  return store.install(target, {
    ...(options?.archivePath === undefined ? {} : { archivePath: options.archivePath }),
    ...(options?.force === undefined ? {} : { force: options.force }),
    ...(options?.shouldVerifyChecksum === undefined
      ? {}
      : { shouldVerifyChecksum: options.shouldVerifyChecksum }),
    ...(options?.signal === undefined ? {} : { signal: options.signal }),
    ...(options?.version === undefined ? {} : { version: options.version }),
  });
}

/**
 * Removes cached export template directories for each concrete slice in `target`.
 *
 * @param target Resolved compilation target or concrete target slice.
 * @param options Optional directory layout and version overrides.
 * @returns Target triples whose cached directories were removed.
 * @supports native
 * @throws `TypeError` When any provided string option is empty.
 *
 * @example
 * ```ts
 * import { resolveHostTarget } from "ttunlov:toolchain/targeting";
 * import { removeTemplate } from "ttunlov:toolchain/templating";
 *
 * const removed = await removeTemplate(resolveHostTarget());
 * console.log(removed);
 * ```
 */
export function removeTemplate(
  target: ResolvedTarget | TargetSlice,
  options?: RemoveTemplateOptions,
): Promise<readonly string[]> {
  const store = createTemplateStore(
    options?.directories === undefined ? undefined : { directories: options.directories },
  );
  return store.remove(
    target,
    options?.version === undefined ? undefined : { version: options.version },
  );
}

/**
 * Prunes cached export template version directories.
 *
 * @param options Optional directory layout and version scope controls.
 * @returns Sorted list of pruned version strings.
 * @supports native
 * @throws `TypeError` When `options.allVersions` and `options.version` are both provided.
 *
 * @example
 * ```ts
 * import { pruneTemplates } from "ttunlov:toolchain/templating";
 *
 * const pruned = await pruneTemplates();
 * console.log(pruned);
 * ```
 */
export function pruneTemplates(options?: PruneTemplatesOptions): Promise<readonly string[]> {
  const store = createTemplateStore(
    options?.directories === undefined ? undefined : { directories: options.directories },
  );
  return store.prune({
    ...(options?.allVersions === undefined ? {} : { allVersions: options.allVersions }),
    ...(options?.version === undefined ? {} : { version: options.version }),
  });
}
