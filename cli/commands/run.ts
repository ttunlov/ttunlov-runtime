import { createCommand, flag, positional, stringOption } from "ttunlov:cli/command";
import { realPath } from "ttunlov:io/filesystem";
import { exit, onSignal, SIGNAL } from "ttunlov:runtime/lifecycle";
import { startHotReload } from "ttunlov:toolchain/hot-reload";
import { createProjectDirectories } from "ttunlov:toolchain/pathing";
import { createRunner } from "ttunlov:toolchain/running";
import { createToolchain, resolveHostTarget } from "ttunlov:toolchain/targeting";

import { resolveProjectManifest } from "../shared/manifest.ts";
import {
  CACHE_OPTIONS,
  pickToolchainOptions,
  reportMissingTemplateIfApplicable,
  resolveCacheMode,
  TOOLCHAIN_OPTIONS,
} from "../shared/native-build.ts";

export const runCommandDefinition = createCommand({
  name: "run",
  description: "Compile and run a TypeScript entry point",
  allowPassthroughArguments: true,
  arguments: {
    entryPoint: positional({ valueName: "ENTRY", description: "Entry point path" }),
  },
  options: {
    embedDirectory: stringOption({
      valueName: "PATH",
      description: "Embed a directory as a read-only VFSAR archive",
    }),
    hotReload: flag({
      description: "Watch project files and live-reload running applications on edit",
    }),
    ...CACHE_OPTIONS,
    ...TOOLCHAIN_OPTIONS,
  },
  async run({ arguments: parsedArguments, logger, options, rawArguments }) {
    const canonicalEntry = await realPath(parsedArguments.entryPoint);
    const manifest = await resolveProjectManifest(canonicalEntry);
    const cacheMode = resolveCacheMode(options);
    const project = createProjectDirectories(manifest.projectRoot);
    const shouldUseCache = cacheMode !== "disabled";
    const hostTarget = resolveHostTarget();
    const toolchain = createToolchain({
      target: hostTarget,
      ...pickToolchainOptions(options),
    });

    try {
      if (options.hotReload) {
        await using session = await startHotReload(canonicalEntry, {
          project,
          projectID: manifest.projectID,
          arguments: rawArguments,
          toolchain,
          shouldUseCache,
          ...(options.embedDirectory === undefined
            ? {}
            : { embedDirectory: options.embedDirectory }),
          ...(cacheMode === "rebuild" ? { rebuildCache: true } : {}),
        });
        const errorSubscription = session.onError((error) => {
          logger.scope("hot-reload").error(error.message);
        });
        const sigintSubscription = onSignal(SIGNAL.SIGINT, () => {
          void session.stop();
        });
        const sigtermSubscription = onSignal(SIGNAL.SIGTERM, () => {
          void session.stop();
        });

        try {
          const result = await session.status;
          if (!result.success) {
            exit(result.code ?? 1);
          }
        } finally {
          sigtermSubscription[Symbol.dispose]();
          sigintSubscription[Symbol.dispose]();
          errorSubscription[Symbol.dispose]();
        }
        return;
      }

      const runner = createRunner({
        project,
        projectID: manifest.projectID,
        toolchain,
        shouldUseCache,
      });
      const result = await runner.run(canonicalEntry, {
        arguments: rawArguments,
        ...(options.embedDirectory === undefined ? {} : { embedDirectory: options.embedDirectory }),
        ...(cacheMode === "rebuild" ? { rebuildCache: true } : {}),
      });
      if (!result.success) {
        exit(result.code ?? 1);
      }
    } catch (error: unknown) {
      reportMissingTemplateIfApplicable(error, hostTarget, logger);
      throw error;
    }
  },
});
