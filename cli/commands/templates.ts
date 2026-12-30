import type { Logger } from "ttunlov:io/logger";
import type { ResolvedTarget } from "ttunlov:toolchain/targeting";
import type { TemplateEntry, TemplateStore } from "ttunlov:toolchain/templating";
import { writeStreamText } from "ttunlov:bytes/buffer";
import { createCommand, flag, stringOption, variadic } from "ttunlov:cli/command";
import { stdout } from "ttunlov:io/shell";
import { TTUNLOV_TEMPLATES } from "ttunlov:platform/build";
import { exit } from "ttunlov:runtime/lifecycle";
import { createTemplateDirectories } from "ttunlov:toolchain/pathing";
import { resolveHostTarget, resolveTarget, TargetError } from "ttunlov:toolchain/targeting";
import {
  createTemplateStore,
  parseTemplateTarget,
  TemplateError,
} from "ttunlov:toolchain/templating";

const TEMPLATES_DIRECTORY_OPTION = {
  templatesDirectory: stringOption({
    valueName: "PATH",
    description: "Override the export templates cache root directory",
  }),
};

function createStoreFromOptions(templatesDirectory?: string): TemplateStore {
  return createTemplateStore(
    templatesDirectory === undefined
      ? {}
      : { directories: createTemplateDirectories({ rootDirectory: templatesDirectory }) },
  );
}

function formatTemplatesTable(entries: readonly TemplateEntry[]): string {
  const versionHeader = "VERSION";
  const targetHeader = "TARGET";
  const tripleHeader = "TRIPLE";
  const statusHeader = "STATUS";

  const versionWidth = Math.max(
    versionHeader.length,
    ...entries.map((entry) => entry.version.length),
  );
  const targetWidth = Math.max(targetHeader.length, ...entries.map((entry) => entry.target.length));
  const tripleWidth = Math.max(tripleHeader.length, ...entries.map((entry) => entry.triple.length));

  const headerLine = `${versionHeader.padEnd(versionWidth)}  ${targetHeader.padEnd(targetWidth)}  ${tripleHeader.padEnd(tripleWidth)}  ${statusHeader}`;
  const rowLines = entries.map(
    (entry) =>
      `${entry.version.padEnd(versionWidth)}  ${entry.target.padEnd(targetWidth)}  ${entry.triple.padEnd(tripleWidth)}  ${entry.status}`,
  );
  return `${[headerLine, ...rowLines].join("\n")}\n`;
}

function parseTargetSpecifiers(
  specifiers: readonly string[],
  templateLogger: Logger,
): readonly ResolvedTarget[] {
  const resolvedTargets: ResolvedTarget[] = [];
  for (const specifier of specifiers) {
    try {
      resolvedTargets.push(parseTemplateTarget(specifier));
    } catch (error: unknown) {
      if (error instanceof TypeError || error instanceof TargetError) {
        templateLogger.error(error.message);
        exit(1);
      }
      throw error;
    }
  }
  return resolvedTargets;
}

function resolveInstallTargets(
  specifiers: readonly string[],
  shouldInstallAll: boolean,
  archivePath: string | undefined,
  templateLogger: Logger,
): readonly ResolvedTarget[] {
  if (shouldInstallAll && specifiers.length > 0) {
    templateLogger.error("Cannot combine '--all' with explicit target specifiers");
    exit(1);
  }
  if (archivePath !== undefined && specifiers.length > 1) {
    templateLogger.error("'--archive' can only be used with a single target");
    exit(1);
  }
  if (shouldInstallAll) {
    if (TTUNLOV_TEMPLATES.length === 0) {
      templateLogger.error(
        "No release template manifest is compiled into this ttunlov binary; specify explicit targets with '--archive' or '--base-url'",
      );
      exit(1);
    }
    return TTUNLOV_TEMPLATES.map((entry) => resolveTarget(entry.platform, entry.architecture));
  }
  if (specifiers.length === 0) {
    return [resolveHostTarget()];
  }
  return parseTargetSpecifiers(specifiers, templateLogger);
}

const templatesListCommand = createCommand({
  name: "list",
  description: "List available and installed export templates",
  options: {
    installed: flag({
      description: "Show only installed export templates",
    }),
    version: stringOption({
      valueName: "VERSION",
      description: "List export templates for a specific toolchain version",
      conflictsWith: ["all"],
    }),
    all: flag({
      description: "List export templates across all cached versions",
      conflictsWith: ["version"],
    }),
    ...TEMPLATES_DIRECTORY_OPTION,
  },
  async run({ logger, options }) {
    const templateLogger = logger.scope("templates");
    const store = createStoreFromOptions(options.templatesDirectory);
    const entries = await store.list({
      installedOnly: options.installed,
      allVersions: options.all,
      ...(options.version === undefined ? {} : { version: options.version }),
    });
    if (entries.length === 0) {
      templateLogger.info("No export templates found.");
      return;
    }
    await writeStreamText(stdout, formatTemplatesTable(entries));
  },
});

const templatesInstallCommand = createCommand({
  name: "install",
  description: "Download or unpack export templates into the local cache",
  arguments: {
    targets: variadic({
      valueName: "TARGETS",
      description: "Target specifiers in <platform>/<architecture> form (default: host target)",
    }),
  },
  options: {
    all: flag({
      description: "Install all export templates listed in the compiled-in release manifest",
      conflictsWith: ["archive"],
    }),
    force: flag({
      description: "Reinstall even if the export template is already cached",
    }),
    baseUrl: stringOption({
      valueName: "URL",
      description: "Override the release repository base URL used to download templates",
    }),
    archive: stringOption({
      valueName: "PATH",
      description: "Install from a local .tar.zst template archive instead of downloading",
      conflictsWith: ["all"],
    }),
    noVerifyChecksum: flag({
      description: "Skip SHA-256 checksum verification against the compiled-in release manifest",
    }),
    ...TEMPLATES_DIRECTORY_OPTION,
  },
  async run({ arguments: parsedArguments, logger, options }) {
    const templateLogger = logger.scope("templates");
    const store = createStoreFromOptions(options.templatesDirectory);
    const targets = resolveInstallTargets(
      parsedArguments.targets,
      options.all,
      options.archive,
      templateLogger,
    );

    const installOptions = {
      force: options.force,
      shouldVerifyChecksum: !options.noVerifyChecksum,
      ...(options.archive === undefined ? {} : { archivePath: options.archive }),
      ...(options.baseUrl === undefined ? {} : { repositoryURL: options.baseUrl }),
    };

    try {
      const resultsByTarget = await Promise.all(
        targets.map((target) => store.install(target, installOptions)),
      );
      for (const installedSlices of resultsByTarget) {
        for (const installedSlice of installedSlices) {
          if (installedSlice.alreadyInstalled) {
            templateLogger.info(
              `Already installed ${installedSlice.target} (${installedSlice.triple}) at ${installedSlice.directory.root}`,
            );
          } else {
            templateLogger.info(
              `Installed ${installedSlice.target} (${installedSlice.triple}) to ${installedSlice.directory.root}`,
            );
          }
        }
      }
    } catch (error: unknown) {
      if (error instanceof TemplateError || error instanceof TypeError) {
        templateLogger.error(error.message);
        exit(1);
      }
      throw error;
    }
  },
});

const templatesRemoveCommand = createCommand({
  name: "remove",
  description: "Remove installed export templates from the local cache",
  arguments: {
    targets: variadic({
      valueName: "TARGETS",
      description: "Target specifiers in <platform>/<architecture> form to remove",
      minimumItems: 1,
    }),
  },
  options: {
    version: stringOption({
      valueName: "VERSION",
      description: "Remove export templates from a specific toolchain version",
    }),
    ...TEMPLATES_DIRECTORY_OPTION,
  },
  async run({ arguments: parsedArguments, logger, options }) {
    const templateLogger = logger.scope("templates");
    const store = createStoreFromOptions(options.templatesDirectory);
    const targets = parseTargetSpecifiers(parsedArguments.targets, templateLogger);
    const removeOptions = options.version === undefined ? {} : { version: options.version };

    const removals = await Promise.all(
      targets.map(async (target) => ({
        target,
        removedTriples: await store.remove(target, removeOptions),
      })),
    );
    for (const { target, removedTriples } of removals) {
      if (removedTriples.length === 0) {
        templateLogger.warn(
          `Export template ${target.platform}/${target.architecture} is not installed`,
        );
      } else {
        for (const triple of removedTriples) {
          templateLogger.info(`Removed ${target.platform}/${target.architecture} (${triple})`);
        }
      }
    }
  },
});

const templatesPruneCommand = createCommand({
  name: "prune",
  description: "Remove cached export template version directories",
  options: {
    version: stringOption({
      valueName: "VERSION",
      description: "Prune only a specific cached toolchain version",
      conflictsWith: ["all"],
    }),
    all: flag({
      description: "Prune all cached template versions including the current version",
      conflictsWith: ["version"],
    }),
    ...TEMPLATES_DIRECTORY_OPTION,
  },
  async run({ logger, options }) {
    const templateLogger = logger.scope("templates");
    const store = createStoreFromOptions(options.templatesDirectory);
    const prunedVersions = await store.prune({
      allVersions: options.all,
      ...(options.version === undefined ? {} : { version: options.version }),
    });
    if (prunedVersions.length === 0) {
      templateLogger.info("No cached template versions to prune.");
      return;
    }
    for (const version of prunedVersions) {
      templateLogger.info(`Pruned cached export templates for version ${version}`);
    }
  },
});

export const templatesCommand = createCommand({
  name: "templates",
  description: "Manage cached export templates for cross-platform compilation",
  subcommands: {
    install: templatesInstallCommand,
    list: templatesListCommand,
    prune: templatesPruneCommand,
    remove: templatesRemoveCommand,
  },
});
