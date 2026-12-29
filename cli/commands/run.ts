import type { UnixConnection } from "ttunlov:net/unix";
import { createCoalescingRunner } from "ttunlov:async/coalesce";
import { createCommand, flag, positional, stringOption } from "ttunlov:cli/command";
import { createTemporaryDirectory, realPath, watch, writeText } from "ttunlov:io/filesystem";
import { spawn } from "ttunlov:io/shell";
import { serve as serveUnixSocket } from "ttunlov:net/unix";
import { basename, extname, join } from "ttunlov:platform/path";
import { exit, onSignal, SIGNAL } from "ttunlov:runtime/lifecycle";
import type { Logger } from "ttunlov:io/logger";

import type { ProjectManifest } from "../shared/manifest.ts";
import type { CacheMode } from "../shared/native-build.ts";
import type { ResolvedTarget, ToolchainDiscoveryOptions } from "../shared/targets.ts";
import { resolveProjectManifest } from "../shared/manifest.ts";
import {
  buildHotReloadUnit,
  buildNativeBinary,
  CACHE_OPTIONS,
  resolveCacheMode,
  spawnAndExitOnFailure,
  TOOLCHAIN_OPTIONS,
} from "../shared/native-build.ts";
import { resolveHostTarget } from "../shared/targets.ts";

interface CompiledHotUnit {
  readonly sourceMapPath?: string;
  readonly unitPath: string;
}

async function compileGeneration(
  entryPath: string,
  runDirectory: string,
  manifest: ProjectManifest,
  target: ResolvedTarget,
  generation: number,
  toolchainOptions?: ToolchainDiscoveryOptions,
): Promise<CompiledHotUnit> {
  const unitPath = join(runDirectory, `app_unit_${String(generation)}.so`);
  const sourceMap = await buildHotReloadUnit(
    entryPath,
    manifest,
    target,
    unitPath,
    toolchainOptions,
  );
  if (sourceMap === undefined) {
    return { unitPath };
  }
  const sourceMapPath = join(runDirectory, `app_unit_${String(generation)}.js.map`);
  await writeText(sourceMapPath, sourceMap);
  return { unitPath, sourceMapPath };
}

function formatReloadCommand(unit: CompiledHotUnit): string {
  return unit.sourceMapPath !== undefined
    ? `RELOAD\t${unit.unitPath}\t${unit.sourceMapPath}\n`
    : `RELOAD\t${unit.unitPath}\n`;
}

function buildHotReloadHostEnvironment(
  unit: CompiledHotUnit,
  socketPath: string,
): Record<string, string> {
  return {
    TTUNLOV_HOT_UNIT_PATH: unit.unitPath,
    TTUNLOV_HOT_CONTROL_SOCKET_PATH: socketPath,
    ...(unit.sourceMapPath !== undefined ? { TTUNLOV_HOT_SOURCEMAP_PATH: unit.sourceMapPath } : {}),
  };
}

async function openHotReloadControlChannel(socketPath: string): Promise<{
  readonly closeActiveConnection: () => Promise<void>;
  readonly sendControlCommand: (line: string) => Promise<void>;
  readonly server: Awaited<ReturnType<typeof serveUnixSocket>>;
}> {
  const textEncoder = new TextEncoder();
  let activeWriter: WritableStreamDefaultWriter<Uint8Array> | undefined;
  let activeConnection: UnixConnection | undefined;
  let pendingControlCommand: string | undefined;

  async function sendControlCommand(line: string): Promise<void> {
    if (activeWriter === undefined) {
      pendingControlCommand = line;
      return;
    }
    try {
      await activeWriter.write(textEncoder.encode(line));
    } catch {
      // Host process may have already exited.
    }
  }

  async function closeActiveConnection(): Promise<void> {
    if (activeWriter !== undefined) {
      try {
        await activeWriter.close();
      } catch {
        // Ignore close error if peer already closed.
      }
      activeWriter = undefined;
    }
    if (activeConnection !== undefined) {
      try {
        await activeConnection[Symbol.asyncDispose]();
      } catch {
        // Ignore close error if peer already closed.
      }
      activeConnection = undefined;
    }
  }

  const server = await serveUnixSocket({
    path: socketPath,
    onConnection(connection) {
      activeConnection = connection;
      activeWriter = connection.writable.getWriter();
      if (pendingControlCommand !== undefined) {
        const queued = pendingControlCommand;
        pendingControlCommand = undefined;
        void sendControlCommand(queued);
      }
    },
  });

  return { server, sendControlCommand, closeActiveConnection };
}

async function buildHotReloadHostBinary(
  canonicalEntry: string,
  runDirectory: string,
  manifest: ProjectManifest,
  target: ResolvedTarget,
  cacheMode: CacheMode,
  embedDirectory?: string,
  toolchainOptions?: ToolchainDiscoveryOptions,
): Promise<string> {
  const hostBinaryPath = join(runDirectory, `${manifest.applicationName}-dev-host`);
  await buildNativeBinary({
    entryPath: canonicalEntry,
    manifest,
    target,
    outputPath: hostBinaryPath,
    release: false,
    dynamicUnit: true,
    ...(embedDirectory !== undefined ? { embedDirectory } : {}),
    ...toolchainOptions,
    cacheMode,
  });
  return hostBinaryPath;
}

function watchProjectForRebuilds(
  projectRoot: string,
  signal: AbortSignal,
  onChange: () => void,
): ReturnType<typeof watch> {
  return watch({
    paths: [projectRoot],
    recursive: true,
    onEvent(event) {
      if (
        signal.aborted ||
        event.paths.some((path) => path.includes("/.ttunlov/") || path.includes("/.git/"))
      ) {
        return;
      }
      onChange();
    },
  });
}

function createHotReloadRebuildRunner(options: {
  readonly canonicalEntry: string;
  readonly getIsChildRunning: () => boolean;
  readonly logger: Logger;
  readonly manifest: ProjectManifest;
  readonly onRespawnReady: (unit: CompiledHotUnit) => void;
  readonly runDirectory: string;
  readonly sendReloadCommand: (line: string) => Promise<void>;
  readonly signal: AbortSignal;
  readonly target: ResolvedTarget;
  readonly toolchainOptions?: ToolchainDiscoveryOptions;
}) {
  let generation = 0;
  return createCoalescingRunner(
    async () => {
      generation += 1;
      const nextUnit = await compileGeneration(
        options.canonicalEntry,
        options.runDirectory,
        options.manifest,
        options.target,
        generation,
        options.toolchainOptions,
      );
      if (options.signal.aborted) {
        return;
      }
      if (options.getIsChildRunning()) {
        await options.sendReloadCommand(formatReloadCommand(nextUnit));
      } else {
        options.onRespawnReady(nextUnit);
      }
    },
    {
      signal: options.signal,
      onError(error: unknown) {
        options.logger
          .scope("hot-reload")
          .error(error instanceof Error ? error.message : String(error));
      },
    },
  );
}

async function runHotReloadSession(
  canonicalEntry: string,
  runDirectory: string,
  manifest: ProjectManifest,
  target: ResolvedTarget,
  cacheMode: CacheMode,
  rawArguments: readonly string[],
  logger: Logger,
  embedDirectory?: string,
  toolchainOptions?: ToolchainDiscoveryOptions,
): Promise<number> {
  const hostBinaryPath = await buildHotReloadHostBinary(
    canonicalEntry,
    runDirectory,
    manifest,
    target,
    cacheMode,
    embedDirectory,
    toolchainOptions,
  );
  const initialUnit = await compileGeneration(
    canonicalEntry,
    runDirectory,
    manifest,
    target,
    0,
    toolchainOptions,
  );
  const socketPath = join(runDirectory, "hot-reload.sock");
  const controlChannel = await openHotReloadControlChannel(socketPath);
  await using controlServer = controlChannel.server;
  void controlServer;

  const shutdownController = new AbortController();
  let activeChild: ReturnType<typeof spawn> | undefined;
  let isChildRunning = false;
  let respawnResolver: ((unit: CompiledHotUnit | null) => void) | undefined;

  const rebuildRunner = createHotReloadRebuildRunner({
    canonicalEntry,
    runDirectory,
    manifest,
    target,
    logger,
    signal: shutdownController.signal,
    getIsChildRunning: () => isChildRunning,
    sendReloadCommand: controlChannel.sendControlCommand,
    onRespawnReady(nextUnit) {
      if (respawnResolver !== undefined) {
        const resolve = respawnResolver;
        respawnResolver = undefined;
        resolve(nextUnit);
      }
    },
    ...(toolchainOptions !== undefined ? { toolchainOptions } : {}),
  });

  const handleShutdown = (): void => {
    shutdownController.abort();
    void controlChannel.sendControlCommand("SHUTDOWN\n");
    activeChild?.kill();
    if (respawnResolver !== undefined) {
      const resolve = respawnResolver;
      respawnResolver = undefined;
      resolve(null);
    }
  };

  using sigintSubscription = onSignal(SIGNAL.SIGINT, handleShutdown);
  using sigtermSubscription = onSignal(SIGNAL.SIGTERM, handleShutdown);
  using projectWatcher = watchProjectForRebuilds(
    manifest.projectRoot,
    shutdownController.signal,
    () => {
      void rebuildRunner.run();
    },
  );
  void sigintSubscription;
  void sigtermSubscription;
  void projectWatcher;

  let currentUnit: CompiledHotUnit | null = initialUnit;
  let lastExitCode = 0;
  const waitForRespawn = (): Promise<CompiledHotUnit | null> =>
    new Promise((resolve) => {
      respawnResolver = resolve;
    });

  while (!shutdownController.signal.aborted && currentUnit !== null) {
    activeChild = spawn(hostBinaryPath, {
      arguments: [...rawArguments],
      environment: buildHotReloadHostEnvironment(currentUnit, socketPath),
    });
    isChildRunning = true;
    const status = await activeChild.status;
    isChildRunning = false;
    lastExitCode = !status.success ? (status.code ?? 1) : 0;
    await controlChannel.closeActiveConnection();

    if (shutdownController.signal.aborted) {
      break;
    }
    currentUnit = await waitForRespawn();
  }

  return shutdownController.signal.aborted ? 0 : lastExitCode;
}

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
    hotReload: flag({ description: "Watch project files and hot-reload on changes" }),
    ...CACHE_OPTIONS,
    ...TOOLCHAIN_OPTIONS,
  },
  async run({ arguments: parsedArguments, logger, options, rawArguments }) {
    const canonicalEntry = await realPath(parsedArguments.entryPoint);
    const manifest = await resolveProjectManifest(canonicalEntry);
    const target = resolveHostTarget();
    const cacheMode = resolveCacheMode(options);
    const toolchainOptions: ToolchainDiscoveryOptions = {
      ...(options.templateDirectory !== undefined
        ? { templateDirectory: options.templateDirectory }
        : {}),
      ...(options.toolchainDirectory !== undefined
        ? { toolchainDirectory: options.toolchainDirectory }
        : {}),
    };

    if (options.hotReload) {
      await using runDirectory = await createTemporaryDirectory({ prefix: "ttunlov-hot-" });
      const exitCode = await runHotReloadSession(
        canonicalEntry,
        runDirectory.path,
        manifest,
        target,
        cacheMode,
        rawArguments,
        logger,
        options.embedDirectory,
        toolchainOptions,
      );
      if (exitCode !== 0) {
        exit(exitCode);
      }
      return;
    }

    if (cacheMode === "disabled") {
      await using runDirectory = await createTemporaryDirectory({ prefix: "ttunlov-run-" });
      const binaryPath = join(runDirectory.path, manifest.applicationName);
      await buildNativeBinary({
        entryPath: canonicalEntry,
        manifest,
        target,
        outputPath: binaryPath,
        release: false,
        ...(options.embedDirectory !== undefined ? { embedDirectory: options.embedDirectory } : {}),
        ...toolchainOptions,
        cacheMode,
      });
      await spawnAndExitOnFailure(binaryPath, rawArguments);
      return;
    }

    const entryStem = basename(canonicalEntry, extname(canonicalEntry));
    const runCacheDirectory = join(manifest.projectRoot, ".ttunlov", "run");
    const cachedBinaryPath = join(runCacheDirectory, entryStem);
    const cachedKeyPath = join(runCacheDirectory, `${entryStem}.cache-key`);

    await buildNativeBinary({
      entryPath: canonicalEntry,
      manifest,
      target,
      outputPath: cachedBinaryPath,
      release: false,
      ...(options.embedDirectory !== undefined ? { embedDirectory: options.embedDirectory } : {}),
      ...toolchainOptions,
      cacheMode,
      cachedRunBinaryPath: cachedBinaryPath,
      cachedRunKeyPath: cachedKeyPath,
    });

    await spawnAndExitOnFailure(cachedBinaryPath, rawArguments);
  },
});
