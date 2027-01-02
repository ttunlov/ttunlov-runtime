/**
 * `ttunlov:toolchain/hot-reload`: Watches a project for source changes,
 * recompiles dynamic shared units, and delivers live reload commands to a
 * running development host over a Unix domain socket.
 *
 * @module
 */
import type { UnixConnection } from "ttunlov:net/unix";
import type { AsyncDisposable, Disposable } from "ttunlov:shared/types";
import type { ProjectDirectories } from "ttunlov:toolchain/pathing";
import type { RunResult } from "ttunlov:toolchain/running";
import type { Toolchain } from "ttunlov:toolchain/targeting";
import { createCoalescingRunner } from "ttunlov:async/coalesce";
import { createAsyncQueue, QUEUE_OVERFLOW } from "ttunlov:async/queue";
import { encodeText as encodeUTF8Text } from "ttunlov:encoding/utf8";
import { createTemporaryDirectory, realPath, watch, writeText } from "ttunlov:io/filesystem";
import { spawn } from "ttunlov:io/shell";
import { serve as serveUnixSocket } from "ttunlov:net/unix";
import { join } from "ttunlov:platform/path";
import { createListenerRegistry } from "ttunlov:shared/listeners";
import {
  assertNonEmptyString,
  assertOptionalNonEmptyString,
} from "ttunlov:toolchain/_internal/validation";
import { buildDebugHostBinary, buildDebugHotUnit } from "ttunlov:toolchain/_running/build";

/**
 * Event emitted after a hot-reload unit is compiled and dispatched.
 *
 * @example
 * ```ts
 * import type { HotReloadEvent } from "ttunlov:toolchain/hot-reload";
 * import { startHotReload } from "ttunlov:toolchain/hot-reload";
 * import { createProjectDirectories } from "ttunlov:toolchain/pathing";
 *
 * await using session = await startHotReload("src/main.ts", {
 *   project: createProjectDirectories("."),
 *   projectID: "com.example.app",
 * });
 * session.onReload((event: HotReloadEvent) => {
 *   console.log(event.generation, event.mode, event.unitPath);
 * });
 * ```
 */
export interface HotReloadEvent {
  /** Monotonically increasing rebuild generation number. */
  readonly generation: number;
  /** Whether the unit was delivered to a live host (`"reload"`) or queued to respawn (`"respawn"`). */
  readonly mode: "reload" | "respawn";
  /** Path to the external `.js.map` file for this generation, when generated. */
  readonly sourceMapPath: string | undefined;
  /** Path to the compiled shared unit (`.so`) for this generation. */
  readonly unitPath: string;
}

/**
 * Configuration options for `startHotReload()`.
 *
 * @example
 * ```ts
 * import type { HotReloadOptions } from "ttunlov:toolchain/hot-reload";
 * import { startHotReload } from "ttunlov:toolchain/hot-reload";
 * import { createProjectDirectories } from "ttunlov:toolchain/pathing";
 *
 * const options: HotReloadOptions = {
 *   project: createProjectDirectories("."),
 *   projectID: "com.example.app",
 * };
 * await using session = await startHotReload("src/main.ts", options);
 * console.log(session.disposed);
 * ```
 */
export interface HotReloadOptions {
  /** Command-line arguments forwarded to the development host process. */
  readonly arguments?: readonly string[];
  /** Optional directory to embed as a read-only VFSAR archive in the dev host. */
  readonly embedDirectory?: string;
  /** Optional extra environment variables merged into the dev host environment. */
  readonly environment?: Readonly<Record<string, string>>;
  /** Project directory layout watched for changes and used for incremental caching. */
  readonly project: ProjectDirectories;
  /** Reverse-DNS project identifier embedded into the development host. */
  readonly projectID: string;
  /** Ignore and rebuild cached artifacts before starting the initial dev host. */
  readonly rebuildCache?: boolean;
  /**
   * Whether to use incremental bundling and linking caches under `project.cache`.
   *
   * @default `true`
   */
  readonly shouldUseCache?: boolean;
  /** Optional `AbortSignal` that stops the hot-reload session when aborted. */
  readonly signal?: AbortSignal;
  /** Optional reusable `Toolchain` handle. Defaults to the host toolchain. */
  readonly toolchain?: Toolchain;
}

/**
 * Running hot-reload development session with structured event listeners and
 * idempotent `AsyncDisposable` shutdown.
 *
 * @example
 * ```ts
 * import type { HotReloadSession } from "ttunlov:toolchain/hot-reload";
 * import { startHotReload } from "ttunlov:toolchain/hot-reload";
 * import { createProjectDirectories } from "ttunlov:toolchain/pathing";
 *
 * await using session: HotReloadSession = await startHotReload("src/main.ts", {
 *   project: createProjectDirectories("."),
 *   projectID: "com.example.app",
 * });
 * await session.stop();
 * ```
 */
export interface HotReloadSession extends AsyncDisposable {
  /** `true` once `stop()` or `[Symbol.asyncDispose]()` has started. */
  readonly disposed: boolean;
  /** Resolves with the final host exit summary once the session ends. */
  readonly status: Promise<RunResult>;
  /**
   * Subscribes to rebuild errors emitted during file-change recompilation.
   *
   * @param handler Callback invoked with each rebuild error.
   * @returns Disposable subscription handle.
   */
  readonly onError: (handler: (error: Error) => void) => Disposable;
  /**
   * Subscribes to reload and respawn events emitted after successful rebuilds.
   *
   * @param handler Callback invoked with each `HotReloadEvent`.
   * @returns Disposable subscription handle.
   */
  readonly onReload: (handler: (event: HotReloadEvent) => void) => Disposable;
  /**
   * Stops file watching, signals the dev host to shut down, and releases all
   * session resources. Safe to call multiple times.
   */
  readonly stop: () => Promise<void>;
}

/**
 * Event emitted by `watchRebuild()` after a successful rebuild.
 *
 * @example
 * ```ts
 * import type { RebuildWatchEvent } from "ttunlov:toolchain/hot-reload";
 *
 * function logEvent(event: RebuildWatchEvent<string>): void {
 *   console.log(event.generation, event.result);
 * }
 * console.log(typeof logEvent);
 * ```
 */
export interface RebuildWatchEvent<Result> {
  /** Monotonically increasing rebuild generation number. */
  readonly generation: number;
  /** Output value returned by the rebuild callback. */
  readonly result: Result;
}

/**
 * Configuration options for `watchRebuild()`.
 *
 * @example
 * ```ts
 * import type { RebuildWatchOptions } from "ttunlov:toolchain/hot-reload";
 * import { createProjectDirectories } from "ttunlov:toolchain/pathing";
 *
 * const options: RebuildWatchOptions<number> = {
 *   project: createProjectDirectories("."),
 *   rebuild: () => Promise.resolve(1),
 * };
 * console.log(options.project.root);
 * ```
 */
export interface RebuildWatchOptions<Result> {
  /** Project directory layout whose root is watched for source changes. */
  readonly project: ProjectDirectories;
  /** Optional `AbortSignal` that stops watching when aborted. */
  readonly signal?: AbortSignal;
  /** Sync or async callback invoked initially and whenever project files change. */
  readonly rebuild: () => Promise<Result> | Result;
}

/**
 * Active watch-and-rebuild session returned by `watchRebuild()`.
 *
 * @example
 * ```ts
 * import type { RebuildWatchSession } from "ttunlov:toolchain/hot-reload";
 *
 * function inspectSession<Result>(session: RebuildWatchSession<Result>): number {
 *   return session.generation;
 * }
 * console.log(typeof inspectSession);
 * ```
 */
export interface RebuildWatchSession<Result> extends Disposable {
  /** Most recent successful rebuild output. */
  readonly current: Result;
  /** `true` once `[Symbol.dispose]()` has been called. */
  readonly disposed: boolean;
  /** Current rebuild generation number (starts at `1`). */
  readonly generation: number;
  /** Most recent rebuild error, or `undefined` when the latest build succeeded. */
  readonly lastError: Error | undefined;
  /** Subscribes to errors thrown during subsequent rebuilds. */
  readonly onError: (handler: (error: Error) => void) => Disposable;
  /** Subscribes to successful rebuild events. */
  readonly onReload: (handler: (event: RebuildWatchEvent<Result>) => void) => Disposable;
  /** Manually triggers a coalesced rebuild and resolves with the latest result. */
  readonly rebuild: () => Promise<Result>;
}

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

function formatReloadCommand(unit: CompiledHotUnit): string {
  return unit.sourceMapPath === undefined
    ? `RELOAD\t${unit.unitPath}\n`
    : `RELOAD\t${unit.unitPath}\t${unit.sourceMapPath}\n`;
}

async function openControlChannel(socketPath: string): Promise<{
  readonly closeActiveConnection: () => Promise<void>;
  readonly sendCommand: (line: string) => Promise<void>;
  readonly server: Awaited<ReturnType<typeof serveUnixSocket>>;
}> {
  let activeWriter: WritableStreamDefaultWriter<Uint8Array> | undefined;
  let activeConnection: UnixConnection | undefined;
  let pendingCommand: string | undefined;

  async function sendCommand(line: string): Promise<void> {
    if (activeWriter === undefined) {
      pendingCommand = line;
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
        // Ignore close errors if peer already disconnected.
      }
      activeWriter = undefined;
    }
    if (activeConnection !== undefined) {
      try {
        await activeConnection[Symbol.asyncDispose]();
      } catch {
        // Ignore disposal errors if peer already disconnected.
      }
      activeConnection = undefined;
    }
  }

  const server = await serveUnixSocket({
    path: socketPath,
    onConnection(connection) {
      activeConnection = connection;
      activeWriter = connection.writable.getWriter();
      if (pendingCommand !== undefined) {
        const queued = pendingCommand;
        pendingCommand = undefined;
        void sendCommand(queued);
      }
    },
  });

  return { server, sendCommand, closeActiveConnection };
}

interface HotReloadLoopState {
  readonly argumentsList: readonly string[] | undefined;
  readonly closeActiveConnection: () => Promise<void>;
  readonly environment: Readonly<Record<string, string>> | undefined;
  readonly hostBinaryPath: string;
  readonly respawnReceiver: Readonly<ReturnType<typeof createAsyncQueue<CompiledHotUnit>>[1]>;
  readonly setActiveChild: (killChild: (() => void) | undefined) => void;
  readonly signal: AbortSignal;
  readonly socketPath: string;
}

async function runHotReloadLoop(
  currentUnit: CompiledHotUnit,
  state: HotReloadLoopState,
): Promise<RunResult> {
  if (state.signal.aborted) {
    return { code: 0, signal: null, success: true };
  }
  const child = spawn(state.hostBinaryPath, {
    ...(state.argumentsList === undefined ? {} : { arguments: [...state.argumentsList] }),
    environment: {
      ...state.environment,
      TTUNLOV_HOT_UNIT_PATH: currentUnit.unitPath,
      TTUNLOV_HOT_CONTROL_SOCKET_PATH: state.socketPath,
      ...(currentUnit.sourceMapPath === undefined
        ? {}
        : { TTUNLOV_HOT_SOURCEMAP_PATH: currentUnit.sourceMapPath }),
    },
  });
  state.setActiveChild(() => {
    child.kill();
  });
  const childStatus = await child.status;
  state.setActiveChild(undefined);
  await state.closeActiveConnection();
  if (state.signal.aborted) {
    return { code: 0, signal: null, success: true };
  }
  const nextUnit = await state.respawnReceiver.pull();
  if (nextUnit.done === true || state.signal.aborted) {
    return state.signal.aborted
      ? { code: 0, signal: null, success: true }
      : {
          code: childStatus.code,
          signal: childStatus.signal,
          success: childStatus.success,
        };
  }
  return runHotReloadLoop(nextUnit.value, state);
}

function createHotRebuildRunner(options: {
  readonly canonicalEntry: string;
  readonly emitError: (error: Error) => void;
  readonly emitReload: (event: HotReloadEvent) => void;
  readonly getIsChildRunning: () => boolean;
  readonly onRespawnReady: (unit: CompiledHotUnit) => void;
  readonly project: ProjectDirectories;
  readonly projectID: string;
  readonly runDirectory: string;
  readonly sendCommand: (line: string) => Promise<void>;
  readonly shouldUseCache: boolean;
  readonly signal: AbortSignal;
  readonly toolchain?: Toolchain;
}) {
  const MAX_IN_PROCESS_RELOADS = 4;
  let generation = 0;
  let inProcessReloadCount = 0;
  return createCoalescingRunner(
    async () => {
      generation += 1;
      const unitPath = join(options.runDirectory, `app_unit_${String(generation)}.so`);
      const sourceMap = await buildDebugHotUnit({
        entryPath: options.canonicalEntry,
        project: options.project,
        projectID: options.projectID,
        outputSharedLibraryPath: unitPath,
        shouldUseCache: options.shouldUseCache,
        ...(options.toolchain === undefined ? {} : { toolchain: options.toolchain }),
      });
      const nextUnit = await writeHotUnitSourceMap(
        options.runDirectory,
        generation,
        unitPath,
        sourceMap,
      );
      if (options.signal.aborted) {
        return;
      }
      if (options.getIsChildRunning() && inProcessReloadCount < MAX_IN_PROCESS_RELOADS) {
        inProcessReloadCount += 1;
        await options.sendCommand(formatReloadCommand(nextUnit));
        options.emitReload({
          generation,
          mode: "reload",
          sourceMapPath: nextUnit.sourceMapPath,
          unitPath: nextUnit.unitPath,
        });
      } else {
        inProcessReloadCount = 0;
        options.onRespawnReady(nextUnit);
        if (options.getIsChildRunning()) {
          await options.sendCommand("SHUTDOWN\n");
        }
        options.emitReload({
          generation,
          mode: "respawn",
          sourceMapPath: nextUnit.sourceMapPath,
          unitPath: nextUnit.unitPath,
        });
      }
    },
    {
      signal: options.signal,
      onError(error: unknown) {
        options.emitError(error instanceof Error ? error : new Error(String(error)));
      },
    },
  );
}

const IGNORED_WATCH_SEGMENTS = new Set([".ttunlov", ".git"]);

function isIgnoredWatchPath(path: string): boolean {
  return path.split(/[\\/]/u).some((segment) => IGNORED_WATCH_SEGMENTS.has(segment));
}

function watchProjectDirectory(
  projectRoot: string,
  signal: AbortSignal,
  onChange: () => void,
): ReturnType<typeof watch> {
  return watch({
    paths: [projectRoot],
    recursive: true,
    onEvent(event) {
      if (signal.aborted || event.paths.some(isIgnoredWatchPath)) {
        return;
      }
      onChange();
    },
  });
}

async function prepareHotReloadArtifacts(
  canonicalEntry: string,
  runDirectoryPath: string,
  options: HotReloadOptions,
): Promise<{ readonly hostBinaryPath: string; readonly initialUnit: CompiledHotUnit }> {
  const hostBinaryPath = join(runDirectoryPath, `${options.projectID}-dev-host`);
  const initialUnitPath = join(runDirectoryPath, "app_unit_0.so");
  const initialBuild = await buildDebugHostBinary({
    entryPath: canonicalEntry,
    project: options.project,
    projectID: options.projectID,
    outputPath: hostBinaryPath,
    initialSharedUnitPath: initialUnitPath,
    dynamicUnit: true,
    shouldUseCache: options.shouldUseCache ?? true,
    ...(options.embedDirectory === undefined ? {} : { embedDirectory: options.embedDirectory }),
    ...(options.rebuildCache === undefined ? {} : { rebuildCache: options.rebuildCache }),
    ...(options.toolchain === undefined ? {} : { toolchain: options.toolchain }),
  });
  const initialUnit = await writeHotUnitSourceMap(
    runDirectoryPath,
    0,
    initialUnitPath,
    initialBuild.sourceMap,
  );
  return { hostBinaryPath, initialUnit };
}

function validateHotReloadInputs(entryPath: string, options: HotReloadOptions): void {
  assertNonEmptyString(entryPath, "entryPath");
  assertNonEmptyString(options.projectID, "options.projectID");
  assertOptionalNonEmptyString(options.embedDirectory, "options.embedDirectory");
}

function attachExitCleanup<Result>(
  promise: Readonly<Promise<Result>>,
  cleanup: () => Promise<void>,
): Promise<Result> {
  return promise.then(
    async (value) => {
      await cleanup();
      return value;
    },
    async (error: unknown) => {
      await cleanup();
      throw error;
    },
  );
}

async function disposeHotReloadResources(resources: {
  readonly closeActiveConnection: () => Promise<void>;
  readonly projectWatcher: Disposable;
  readonly respawnSender: Disposable;
  readonly runDirectory: AsyncDisposable;
  readonly server: AsyncDisposable;
}): Promise<void> {
  resources.projectWatcher[Symbol.dispose]();
  resources.respawnSender[Symbol.dispose]();
  await resources.closeActiveConnection();
  await resources.server[Symbol.asyncDispose]();
  await resources.runDirectory[Symbol.asyncDispose]();
}

function createHotReloadSessionHandle(state: {
  readonly errorListeners: { readonly add: (listener: (error: Error) => void) => Disposable };
  readonly isDisposed: () => boolean;
  readonly reloadListeners: {
    readonly add: (listener: (event: HotReloadEvent) => void) => Disposable;
  };
  readonly statusPromise: Readonly<HotReloadSession["status"]>;
  readonly stop: () => Promise<void>;
}): HotReloadSession {
  return {
    get disposed(): boolean {
      return state.isDisposed();
    },
    status: state.statusPromise,
    onError: (listener) => state.errorListeners.add(listener),
    onReload: (listener) => state.reloadListeners.add(listener),
    stop: state.stop,
    [Symbol.asyncDispose]: () => state.stop(),
  };
}

async function initializeHotReloadRuntime(
  entryPath: string,
  options: HotReloadOptions,
): Promise<{
  readonly canonicalEntry: string;
  readonly controlChannel: Awaited<ReturnType<typeof openControlChannel>>;
  readonly hostBinaryPath: string;
  readonly initialUnit: CompiledHotUnit;
  readonly runDirectory: Awaited<ReturnType<typeof createTemporaryDirectory>>;
  readonly socketPath: string;
}> {
  validateHotReloadInputs(entryPath, options);
  const canonicalEntry = await realPath(entryPath);
  const runDirectory = await createTemporaryDirectory({ prefix: "ttunlov-hot-" });
  const { hostBinaryPath, initialUnit } = await prepareHotReloadArtifacts(
    canonicalEntry,
    runDirectory.path,
    options,
  );
  const socketPath = join(runDirectory.path, "hot-reload.sock");
  const controlChannel = await openControlChannel(socketPath);
  return {
    canonicalEntry,
    controlChannel,
    hostBinaryPath,
    initialUnit,
    runDirectory,
    socketPath,
  };
}

/**
 * Compiles the development host and initial shared unit, watches
 * `options.project.root` for changes, and returns an `AsyncDisposable`
 * `HotReloadSession`.
 *
 * @param entryPath Path to the TypeScript or Svelte entry point.
 * @param options Project, cache, toolchain, argument, and abort options.
 * @returns Active `HotReloadSession` handle.
 * @supports native
 * @throws `TypeError` When required string fields are empty.
 *
 * @example
 * ```ts
 * import { startHotReload } from "ttunlov:toolchain/hot-reload";
 * import { createProjectDirectories } from "ttunlov:toolchain/pathing";
 *
 * await using session = await startHotReload("src/main.ts", {
 *   project: createProjectDirectories("."),
 *   projectID: "com.example.app",
 * });
 * const result = await session.status;
 * console.log(result.code);
 * ```
 */
export async function startHotReload(
  entryPath: string,
  options: HotReloadOptions,
): Promise<HotReloadSession> {
  const { canonicalEntry, controlChannel, hostBinaryPath, initialUnit, runDirectory, socketPath } =
    await initializeHotReloadRuntime(entryPath, options);
  const shutdownController = new AbortController();
  const [respawnSender, respawnReceiver] = createAsyncQueue<CompiledHotUnit>({
    capacity: 1,
    overflow: QUEUE_OVERFLOW.dropOldest,
  });
  const errorListeners = createListenerRegistry<(error: Error) => void>();
  const reloadListeners = createListenerRegistry<(event: HotReloadEvent) => void>();
  let killActiveChild: (() => void) | undefined;
  let isDisposed = false;

  const rebuildRunner = createHotRebuildRunner({
    canonicalEntry,
    project: options.project,
    projectID: options.projectID,
    runDirectory: runDirectory.path,
    shouldUseCache: options.shouldUseCache ?? true,
    signal: shutdownController.signal,
    sendCommand: controlChannel.sendCommand,
    getIsChildRunning: () => killActiveChild !== undefined,
    onRespawnReady: (nextUnit) => {
      respawnSender.tryPush(nextUnit);
    },
    emitError: (error) => {
      errorListeners.notify(error);
    },
    emitReload: (event) => {
      reloadListeners.notify(event);
    },
    ...(options.toolchain === undefined ? {} : { toolchain: options.toolchain }),
  });

  const projectWatcher = watchProjectDirectory(
    options.project.root,
    shutdownController.signal,
    () => void rebuildRunner.run(),
  );
  const resources = {
    closeActiveConnection: controlChannel.closeActiveConnection,
    projectWatcher,
    respawnSender,
    runDirectory,
    server: controlChannel.server,
  };

  let stopPromise: Promise<void> | undefined;
  const stop = (): Promise<void> => {
    isDisposed = true;
    stopPromise ??= (async (): Promise<void> => {
      shutdownController.abort();
      void controlChannel.sendCommand("SHUTDOWN\n");
      killActiveChild?.();
      await statusPromise.catch(() => {});
      await disposeHotReloadResources(resources);
    })();
    return stopPromise;
  };
  const onAbort = (): void => {
    void stop();
  };
  options.signal?.addEventListener("abort", onAbort, { once: true });

  const statusPromise = attachExitCleanup(
    runHotReloadLoop(initialUnit, {
      argumentsList: options.arguments,
      closeActiveConnection: controlChannel.closeActiveConnection,
      environment: options.environment,
      hostBinaryPath,
      respawnReceiver,
      setActiveChild: (killChild) => {
        killActiveChild = killChild;
      },
      signal: shutdownController.signal,
      socketPath,
    }),
    async () => {
      options.signal?.removeEventListener("abort", onAbort);
      if (!isDisposed) {
        isDisposed = true;
        shutdownController.abort();
        await disposeHotReloadResources(resources);
      }
    },
  );
  if (options.signal?.aborted === true) {
    await stop();
  }
  return createHotReloadSessionHandle({
    errorListeners,
    isDisposed: () => isDisposed,
    reloadListeners,
    statusPromise,
    stop,
  });
}

/**
 * Runs an initial `options.rebuild()`, then watches `options.project.root` for
 * source changes and triggers coalesced rebuilds, emitting `onReload` and
 * `onError` events to subscribers.
 *
 * @param options Project directories, rebuild callback, and optional `AbortSignal`.
 * @returns Live `RebuildWatchSession` implementing `Disposable`.
 *
 * @example
 * ```ts
 * import { createBundler } from "ttunlov:toolchain/bundling";
 * import { watchRebuild } from "ttunlov:toolchain/hot-reload";
 * import { createProjectDirectories } from "ttunlov:toolchain/pathing";
 *
 * async function startDevWatch(): Promise<void> {
 *   const project = createProjectDirectories(".");
 *   const bundler = createBundler({ project });
 *   using session = await watchRebuild({
 *     project,
 *     rebuild: () => bundler.bundleBrowser({ entries: { app: "src/client.ts" } }),
 *   });
 *   console.log(session.generation);
 * }
 * console.log(typeof startDevWatch);
 * ```
 */
export async function watchRebuild<Result>(
  options: RebuildWatchOptions<Result>,
): Promise<RebuildWatchSession<Result>> {
  const initialResult = await options.rebuild();
  const shutdownController = new AbortController();
  const errorListeners = createListenerRegistry<(error: Error) => void>();
  const reloadListeners = createListenerRegistry<(event: RebuildWatchEvent<Result>) => void>();

  let currentResult = initialResult;
  let generation = 1;
  let isDisposed = false;
  let lastError: Error | undefined;

  const runner = createCoalescingRunner(
    async () => {
      if (shutdownController.signal.aborted) {
        return;
      }
      const nextResult = await options.rebuild();
      if (shutdownController.signal.aborted) {
        return;
      }
      currentResult = nextResult;
      generation += 1;
      lastError = undefined;
      reloadListeners.notify({ generation, result: nextResult });
    },
    {
      signal: shutdownController.signal,
      onError(thrownError: unknown) {
        const error = thrownError instanceof Error ? thrownError : new Error(String(thrownError));
        lastError = error;
        errorListeners.notify(error);
      },
    },
  );

  const projectWatcher = watchProjectDirectory(
    options.project.root,
    shutdownController.signal,
    () => void runner.run(),
  );

  const dispose = (): void => {
    if (isDisposed) {
      return;
    }
    isDisposed = true;
    options.signal?.removeEventListener("abort", onAbort);
    shutdownController.abort();
    projectWatcher[Symbol.dispose]();
  };

  const onAbort = (): void => {
    dispose();
  };
  options.signal?.addEventListener("abort", onAbort, { once: true });
  if (options.signal?.aborted === true) {
    dispose();
  }

  return {
    get current(): Result {
      return currentResult;
    },
    get disposed(): boolean {
      return isDisposed;
    },
    get generation(): number {
      return generation;
    },
    get lastError(): Error | undefined {
      return lastError;
    },
    onError: (listener) => errorListeners.add(listener),
    onReload: (listener) => reloadListeners.add(listener),
    async rebuild(): Promise<Result> {
      await runner.run();
      return currentResult;
    },
    [Symbol.dispose](): void {
      dispose();
    },
  };
}
