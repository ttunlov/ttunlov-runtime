import { choiceOption, createCommand, flag, positional, stringOption } from "ttunlov:cli/command";
import { realPath, writeText } from "ttunlov:io/filesystem";
import { createTypeChecker } from "ttunlov:toolchain/typechecking";

import { ensureParentDirectory } from "../shared/files.ts";
import { resolveProjectManifest } from "../shared/manifest.ts";
import {
  buildNativeBinary,
  CACHE_OPTIONS,
  reportTypeDiagnostics,
  resolveCacheMode,
  TOOLCHAIN_OPTIONS,
} from "../shared/native-build.ts";
import {
  defaultArchitectureForPlatform,
  detectHostPlatform,
  resolveTarget,
  TARGET_ARCHITECTURES,
  TARGET_PLATFORMS,
} from "../shared/targets.ts";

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

    // `compile` runs strict type-checking by default.
    const checker = createTypeChecker({ projectRoot: manifest.projectRoot });
    const diagnostics = await checker.check([canonicalEntry]);
    if (diagnostics.length > 0) {
      reportTypeDiagnostics(diagnostics, logger);
    }

    const platform = options.targetPlatform ?? detectHostPlatform();
    const architecture = options.targetArchitecture ?? defaultArchitectureForPlatform(platform);
    const target = resolveTarget(platform, architecture);

    const defaultOutput =
      platform === TARGET_PLATFORMS.windows ? `${manifest.projectID}.exe` : manifest.projectID;
    const outputPath = options.output ?? defaultOutput;
    await ensureParentDirectory(outputPath);

    const cacheMode = resolveCacheMode(options);

    const result = await buildNativeBinary({
      entryPath: canonicalEntry,
      manifest,
      target,
      outputPath,
      release: options.release,
      ...(options.embedDirectory === undefined ? {} : { embedDirectory: options.embedDirectory }),
      ...(options.templateDirectory === undefined
        ? {}
        : { templateDirectory: options.templateDirectory }),
      ...(options.toolchainDirectory === undefined
        ? {}
        : { toolchainDirectory: options.toolchainDirectory }),
      cacheMode,
    });

    if (options.release && result.sourceMap !== undefined) {
      await writeText(`${outputPath}.js.map`, result.sourceMap);
    }
  },
});
