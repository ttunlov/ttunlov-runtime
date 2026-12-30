import type { UnixConnection } from "ttunlov:net/unix";
import { createCoalescingRunner } from "ttunlov:async/coalesce";
import { createAsyncQueue, QUEUE_OVERFLOW } from "ttunlov:async/queue";
import { createCommand, flag, positional, stringOption } from "ttunlov:cli/command";
import { encodeText as encodeUTF8Text } from "ttunlov:encoding/utf8";
import { createTemporaryDirectory, realPath, watch, writeText } from "ttunlov:io/filesystem";
import { spawn } from "ttunlov:io/shell";
import { serve as serveUnixSocket } from "ttunlov:net/unix";
import { basename, extname, join } from "ttunlov:platform/path";
import { exit, onSignal, SIGNAL } from "ttunlov:runtime/lifecycle";
import type { Logger } from "ttunlov:io/logger";
import type { ResolvedTarget, ToolchainDiscoveryOptions } from "ttunlov:toolchain/targeting";
import { resolveHostTarget } from "ttunlov:toolchain/targeting";

import type { ProjectManifest } from "../shared/manifest.ts";
import type { NativeBuildOptions } from "../shared/native-build.ts";
import { resolveProjectManifest } from "../shared/manifest.ts";
import {
  buildHotReloadUnit,
  buildNativeBinary,
  CACHE_OPTIONS,
  pickToolchainOptions,
  resolveCacheMode,
  spawnAndExitOnFailure,
  TOOLCHAIN_OPTIONS,
} from "../shared/native-build.ts";

interface CompiledHotUnit {
  readonly sourceMapPath?: string;
  readonly unitPath: string;
}

async function writeHotUnitSourceMap(
  runDirectory: string,
  generation: number,
  unitPath: string,
  sourceMap: string | undefined,
): Promise<CompiledHotUnit> {
  if (sourceMap === undefined) {
    return { unitPath };
  }
  const sourceMapPath = join(runDirectory, `app_unit_${String(generation)}.js.map`);
  await writeText(sourceMapPath, sourceMap);
  return { unitPath, sourceMapPath };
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
  return await writeHotUnitSourceMap(runDirectory, generation, unitPath, sourceMap);
}

function formatReloadCommand(unit: CompiledHotUnit): string {
  return unit.sourceMapPath === undefined
    ? `RELOAD\t${unit.unitPath}\n`
    : `RELOAD\t${unit.unitPath}\t${unit.sourceMapPath}\n`;
}

function buildHotReloadHostEnvironment(
  unit: CompiledHotUnit,
  socketPath: string,
): Record<string, string> {
  return {
    TTUNLOV_HOT_UNIT_PATH: unit.unitPath,
    TTUNLOV_HOT_CONTROL_SOCKET_PATH: socketPath,
    ...(unit.sourceMapPath === undefined ? {} : { TTUNLOV_HOT_SOURCEMAP_PATH: unit.sourceMapPath }),
  };
}

async function openHotReloadControlChannel(socketPath: string): Promise<{
  readonly closeActiveConnection: () => Promise<void>;
  readonly sendControlCommand: (line: string) => Promise<void>;
  readonly server: Awaited<ReturnType<typeof serveUnixSocket>>;
}> {
  let activeWriter: WritableStreamDefaultWriter<Uint8Array> | undefined;
  let activeConnection: UnixConnection | undefined;
  let pendingControlCommand: string | undefined;

  async function sendControlCommand(line: string): Promise<void> {
    if (activeWriter === undefined) {
      pendingControlCommand = line;
      return;
    }
    try {
      await activeWriter.write(encodeUTF8Text(line));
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

type SharedBuildOptions = Omit<NativeBuildOptions, "outputPath">;
type HotReloadRespawnReceiver = ReturnType<typeof createAsyncQueue<CompiledHotUnit>>[1];

interface HotReloadLoopContext {
  readonly closeActiveConnection: () => Promise<void>;
  readonly hostBinaryPath: string;
  readonly rawArguments: readonly string[];
  readonly respawnReceiver: HotReloadRespawnReceiver;
  readonly setActiveChild: (child: ReturnType<typeof spawn> | undefined) => void;
  readonly signal: AbortSignal;
  readonly socketPath: string;
}

async function runHotReloadLoop(
  currentUnit: CompiledHotUnit,
  context: HotReloadLoopContext,
): Promise<number> {
  if (context.signal.aborted) {
    return 0;
  }
  const child = spawn(context.hostBinaryPath, {
    arguments: [...context.rawArguments],
    environment: buildHotReloadHostEnvironment(currentUnit, context.socketPath),
  });
  context.setActiveChild(child);
  const status = await child.status;
  context.setActiveChild(undefined);
  const lastExitCode = status.success ? 0 : (status.code ?? 1);
  await context.closeActiveConnection();
  if (context.signal.aborted) {
    return 0;
  }
  const nextUnit = await context.respawnReceiver.pull();
  if (nextUnit.done || context.signal.aborted) {
    return context.signal.aborted ? 0 : lastExitCode;
  }
  return runHotReloadLoop(nextUnit.value, context);
}

async function runHotReloadSession(
  sharedBuildOptions: SharedBuildOptions,
  runDirectory: string,
  rawArguments: readonly string[],
  logger: Logger,
  toolchainOptions: ToolchainDiscoveryOptions,
): Promise<number> {
  const { entryPath: canonicalEntry, manifest, target } = sharedBuildOptions;
  const hostBinaryPath = join(runDirectory, `${manifest.applicationName}-dev-host`);
  const initialUnitPath = join(runDirectory, "app_unit_0.so");
  const initialBuild = await buildNativeBinary({
    ...sharedBuildOptions,
    outputPath: hostBinaryPath,
    initialSharedUnitPath: initialUnitPath,
    dynamicUnit: true,
  });
  const initialUnit = await writeHotUnitSourceMap(
    runDirectory,
    0,
    initialUnitPath,
    initialBuild.sourceMap,
  );
  const socketPath = join(runDirectory, "hot-reload.sock");
  const controlChannel = await openHotReloadControlChannel(socketPath);
  await using controlServer = controlChannel.server;
  void controlServer;

  const shutdownController = new AbortController();
  const [respawnSender, respawnReceiver] = createAsyncQueue<CompiledHotUnit>({
    capacity: 1,
    overflow: QUEUE_OVERFLOW.dropOldest,
  });
  let activeChild: ReturnType<typeof spawn> | undefined;

  const rebuildRunner = createHotReloadRebuildRunner({
    canonicalEntry,
    runDirectory,
    manifest,
    target,
    logger,
    signal: shutdownController.signal,
    getIsChildRunning: () => activeChild !== undefined,
    sendReloadCommand: controlChannel.sendControlCommand,
    onRespawnReady(nextUnit) {
      respawnSender.tryPush(nextUnit);
    },
    toolchainOptions,
  });

  const handleShutdown = (): void => {
    shutdownController.abort();
    respawnSender[Symbol.dispose]();
    void controlChannel.sendControlCommand("SHUTDOWN\n");
    activeChild?.kill();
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

  return runHotReloadLoop(initialUnit, {
    closeActiveConnection: controlChannel.closeActiveConnection,
    hostBinaryPath,
    rawArguments,
    respawnReceiver,
    setActiveChild(child) {
      activeChild = child;
    },
    signal: shutdownController.signal,
    socketPath,
  });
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
    const toolchainOptions = pickToolchainOptions(options);

    const sharedBuildOptions: SharedBuildOptions = {
      entryPath: canonicalEntry,
      manifest,
      target,
      release: false,
      ...(options.embedDirectory === undefined ? {} : { embedDirectory: options.embedDirectory }),
      ...toolchainOptions,
      cacheMode,
    };

    if (options.hotReload) {
      await using runDirectory = await createTemporaryDirectory({ prefix: "ttunlov-hot-" });
      const exitCode = await runHotReloadSession(
        sharedBuildOptions,
        runDirectory.path,
        rawArguments,
        logger,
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
      await buildNativeBinary({ ...sharedBuildOptions, outputPath: binaryPath });
      await spawnAndExitOnFailure(binaryPath, rawArguments);
      return;
    }

    const entryStem = basename(canonicalEntry, extname(canonicalEntry));
    const runCacheDirectory = join(manifest.projectRoot, ".ttunlov", "run");
    const cachedBinaryPath = join(runCacheDirectory, entryStem);
    const cachedKeyPath = join(runCacheDirectory, `${entryStem}.cache-key`);

    await buildNativeBinary({
      ...sharedBuildOptions,
      outputPath: cachedBinaryPath,
      cachedRunKeyPath: cachedKeyPath,
    });

    await spawnAndExitOnFailure(cachedBinaryPath, rawArguments);
  },
});
