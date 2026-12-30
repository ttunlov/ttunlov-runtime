import { packDirectory } from "ttunlov:archive/vfsar";
import { choiceOption, createCommand, flag, positional, stringOption } from "ttunlov:cli/command";
import { ensureDirectory, realPath, writeBytes, writeText } from "ttunlov:io/filesystem";
import { getOperatingSystem } from "ttunlov:platform/operating-system";
import { dirname } from "ttunlov:platform/path";
import { createProjectDirectories } from "ttunlov:toolchain/pathing";
import {
  defaultArchitectureForPlatform,
  resolveTarget,
  TARGET_ARCHITECTURES,
  TARGET_PLATFORMS,
} from "ttunlov:toolchain/targeting";
import { createTypeChecker } from "ttunlov:toolchain/typechecking";

import { resolveProjectManifest } from "../shared/manifest.ts";
import {
  buildNativeBinary,
  CACHE_OPTIONS,
  pickToolchainOptions,
  reportMissingTemplateIfApplicable,
  reportTypeDiagnostics,
  resolveCacheMode,
  resolveSidecarPath,
  TOOLCHAIN_OPTIONS,
} from "../shared/native-build.ts";

export const compileCommand = createCommand({
  name: "compile",
  description: "Compile a TypeScript entry point into a native binary",
  arguments: {
    entryPoint: positional({
      valueName: "ENTRY",
      description: "Entry point path",
    }),
  },
  options: {
    output: stringOption({
      valueName: "PATH",
      description: "Output binary path",
    }),
    embedDirectory: stringOption({
      valueName: "PATH",
      description: "Embed a directory as a read-only VFSAR archive",
    }),
    embedAsSidecar: flag({
      description: "Emit the embedded directory as a sidecar .vfsar archive next to the binary",
      requires: ["embedDirectory"],
    }),
    release: flag({
      description: "Build a stripped release binary with an external .js.map",
    }),
    targetPlatform: choiceOption(
      [
        TARGET_PLATFORMS.windows,
        TARGET_PLATFORMS.macos,
        TARGET_PLATFORMS.linux,
        TARGET_PLATFORMS.android,
        TARGET_PLATFORMS.ios,
      ] as const,
      {
        description: "Target operating system (default: host)",
      },
    ),
    targetArchitecture: choiceOption(
      [
        TARGET_ARCHITECTURES.x86_64,
        TARGET_ARCHITECTURES.x86,
        TARGET_ARCHITECTURES.arm64,
        TARGET_ARCHITECTURES.arm32,
        TARGET_ARCHITECTURES.universal,
      ] as const,
      {
        description: "Target CPU architecture (default: per platform)",
      },
    ),
    ...CACHE_OPTIONS,
    ...TOOLCHAIN_OPTIONS,
  },
  async run({ arguments: parsedArguments, logger, options }) {
    const canonicalEntry = await realPath(parsedArguments.entryPoint);
    const manifest = await resolveProjectManifest(canonicalEntry);
    const cacheMode = resolveCacheMode(options);

    // `compile` runs strict type-checking by default.
    const checker = createTypeChecker({
      project: createProjectDirectories(manifest.projectRoot),
      shouldUseCache: cacheMode !== "disabled",
    });
    const diagnostics = await checker.check([canonicalEntry]);
    if (diagnostics.length > 0) {
      reportTypeDiagnostics(diagnostics, logger);
    }

    const platform = options.targetPlatform ?? getOperatingSystem();
    const architecture = options.targetArchitecture ?? defaultArchitectureForPlatform(platform);
    const target = resolveTarget(platform, architecture);

    const defaultOutput =
      platform === TARGET_PLATFORMS.windows ? `${manifest.projectID}.exe` : manifest.projectID;
    const outputPath = options.output ?? defaultOutput;
    await ensureDirectory(dirname(outputPath));

    const shouldInlineArchive = options.embedDirectory !== undefined && !options.embedAsSidecar;
    let result: Awaited<ReturnType<typeof buildNativeBinary>>;
    try {
      result = await buildNativeBinary({
        entryPath: canonicalEntry,
        manifest,
        target,
        outputPath,
        release: options.release,
        ...(shouldInlineArchive ? { embedDirectory: options.embedDirectory } : {}),
        ...pickToolchainOptions(options),
        cacheMode,
      });
    } catch (error: unknown) {
      reportMissingTemplateIfApplicable(error, target, logger);
      throw error;
    }

    if (options.embedDirectory !== undefined && options.embedAsSidecar) {
      await writeBytes(
        resolveSidecarPath(outputPath, ".vfsar"),
        await packDirectory(options.embedDirectory),
      );
    }

    if (options.release && result.sourceMap !== undefined) {
      await writeText(resolveSidecarPath(outputPath, ".js.map"), result.sourceMap);
    }
  },
});
