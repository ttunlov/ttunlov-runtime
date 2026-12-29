/* oxlint-disable max-lines */
/**
 * `ttunlov:io/shell`: Spawns and executes child processes directly and streams process stdio.
 */
import type { Signal } from "ttunlov:runtime/lifecycle";
import type { AsyncDisposable } from "ttunlov:shared/types";
import { readStreamBytes } from "ttunlov:bytes/buffer";
import { decodeBytes } from "ttunlov:encoding/hex";
import { IOError } from "ttunlov:io/errors";
import { UnsupportedPlatformError } from "ttunlov:shared/errors";

/**
 * Thrown when spawning, streaming, or waiting on a child process fails.
 *
 * @example
 * ```ts
 * import { ShellError } from "ttunlov:io/shell";
 *
 * const error = new ShellError("Executable not found");
 * ```
 */
export class ShellError extends IOError {
  public constructor(message?: string, options?: ErrorOptions) {
    super(message, options);
    this.name = "ShellError";
  }
}

declare const $ttunlov_io_shell_bridge: __TtunlovHostChannelBridge;

/**
 * Standard I/O attachment modes for spawned child processes (`"inherit"`, `"null"`, `"pipe"`).
 *
 * @example
 * ```ts
 * import { spawn, STDIO_MODE } from "ttunlov:io/shell";
 *
 * await using child = spawn("echo", {
 *   arguments: ["hello"],
 *   stdout: STDIO_MODE.pipe,
 * });
 * await child.status;
 * ```
 */
export const STDIO_MODE = {
  inherit: "inherit",
  null: "null",
  pipe: "pipe",
} as const;

/**
 * Standard I/O attachment mode for a child process stream.
 *
 * @example
 * ```ts
 * import type { StdioMode } from "ttunlov:io/shell";
 * import { STDIO_MODE } from "ttunlov:io/shell";
 *
 * const mode: StdioMode = STDIO_MODE.pipe;
 * console.log(mode);
 * ```
 */
export type StdioMode = (typeof STDIO_MODE)[keyof typeof STDIO_MODE];

/**
 * Options for `spawn()`.
 *
 * @example
 * ```ts
 * import type { SpawnOptions } from "ttunlov:io/shell";
 * import { spawn, STDIO_MODE } from "ttunlov:io/shell";
 *
 * const options: SpawnOptions = {
 *   arguments: ["hello"],
 *   stdout: STDIO_MODE.pipe,
 * };
 * await using child = spawn("echo", options);
 * await child.status;
 * ```
 */
export interface SpawnOptions {
  /** Arguments passed to the executable (excluding `argv[0]`). */
  readonly arguments?: readonly string[];
  /** When `true`, starts with an empty environment instead of inheriting parent variables. */
  readonly clearEnvironment?: boolean;
  /** Environment variable overrides (`null` removes an inherited variable). */
  readonly environment?: Readonly<Record<string, string | null>>;
  /** Optional `AbortSignal` that terminates the child process when aborted. */
  readonly signal?: AbortSignal;
  /** Standard error mode (`"inherit"`, `"pipe"`, or `"null"`). Defaults to `"inherit"`. */
  readonly stderr?: StdioMode;
  /** Standard input mode (`"inherit"`, `"pipe"`, or `"null"`). Defaults to `"inherit"`. */
  readonly stdin?: StdioMode;
  /** Standard output mode (`"inherit"`, `"pipe"`, or `"null"`). Defaults to `"inherit"`. */
  readonly stdout?: StdioMode;
  /** Working directory for the child process. Defaults to the current working directory. */
  readonly workingDirectory?: string;
}

/**
 * Options for `exec()`.
 *
 * @example
 * ```ts
 * import type { ExecOptions } from "ttunlov:io/shell";
 * import { exec } from "ttunlov:io/shell";
 *
 * const options: ExecOptions = {
 *   arguments: ["-n"],
 *   input: "hello\n",
 * };
 * const output = await exec("cat", options);
 * console.log(output.stdoutText());
 * ```
 */
export interface ExecOptions {
  /** Arguments passed to the executable (excluding `argv[0]`). */
  readonly arguments?: readonly string[];
  /** When `true`, starts with an empty environment instead of inheriting parent variables. */
  readonly clearEnvironment?: boolean;
  /** Environment variable overrides (`null` removes an inherited variable). */
  readonly environment?: Readonly<Record<string, string | null>>;
  /** Optional bytes or UTF-8 string written to child `stdin` before closing it. */
  readonly input?: Uint8Array | string;
  /** Optional `AbortSignal` that terminates the child process when aborted. */
  readonly signal?: AbortSignal;
  /** Working directory for the child process. Defaults to the current working directory. */
  readonly workingDirectory?: string;
}

/**
 * Exit status reported once a child process terminates.
 *
 * @example
 * ```ts
 * import type { ProcessStatus } from "ttunlov:io/shell";
 * import { spawn } from "ttunlov:io/shell";
 *
 * await using child = spawn("true");
 * const status: ProcessStatus = await child.status;
 * console.log(status.success, status.code);
 * ```
 */
export interface ProcessStatus {
  /** Exit status code, or `null` when terminated by a signal. */
  readonly code: number | null;
  /** Terminating signal name, or `null` when the process exited normally. */
  readonly signal: Signal | null;
  /** `true` when the process exited normally with status code `0`. */
  readonly success: boolean;
}

/**
 * Captured output and exit status returned by `exec()`.
 *
 * @example
 * ```ts
 * import type { ExecOutput } from "ttunlov:io/shell";
 * import { exec } from "ttunlov:io/shell";
 *
 * const output: ExecOutput = await exec("echo", { arguments: ["ok"] });
 * console.log(output.stdoutText().trim());
 * ```
 */
export interface ExecOutput extends ProcessStatus {
  /** Captured raw `stderr` bytes. */
  readonly stderr: Uint8Array;
  /** Captured raw `stdout` bytes. */
  readonly stdout: Uint8Array;
  /** Decodes `stderr` as UTF-8 text. */
  stderrText(): string;
  /** Decodes `stdout` as UTF-8 text. */
  stdoutText(): string;
}

/**
 * Live handle for a spawned child process implementing `AsyncDisposable`.
 *
 * @example
 * ```ts
 * import type { ChildProcess } from "ttunlov:io/shell";
 * import { spawn } from "ttunlov:io/shell";
 *
 * await using child: ChildProcess = spawn("echo", { arguments: ["ready"] });
 * console.log(child.PID);
 * await child.status;
 * ```
 */
export interface ChildProcess extends AsyncDisposable {
  /** `true` once disposal has started or completed. */
  readonly disposed: boolean;
  /** Child operating system process ID (`PID`). */
  readonly PID: number;
  /** Resolves with the child process exit status when it terminates. */
  readonly status: Promise<ProcessStatus>;
  /** Readable `stderr` stream when spawned with `stderr: "pipe"`, otherwise `null`. */
  readonly stderr: ReadableStream<Uint8Array> | null;
  /** Writable `stdin` stream when spawned with `stdin: "pipe"`, otherwise `null`. */
  readonly stdin: WritableStream<Uint8Array> | null;
  /** Readable `stdout` stream when spawned with `stdout: "pipe"`, otherwise `null`. */
  readonly stdout: ReadableStream<Uint8Array> | null;
  /** Sends a signal to the child process (defaults to `SIGTERM`). */
  kill(signal?: Signal): void;
}

interface ShellEvent {
  readonly childId?: number;
  readonly code?: number | null;
  readonly done?: boolean;
  readonly error?: string;
  readonly hex?: string;
  readonly requestId?: number;
  readonly signal?: Signal | null;
  readonly success?: boolean;
  readonly type?: string;
}

interface PendingRead {
  readonly reject: (error: Error) => void;
  readonly resolve: (result: { readonly eof: boolean; readonly bytes: Uint8Array }) => void;
}

interface PendingWrite {
  readonly reject: (error: Error) => void;
  readonly resolve: () => void;
}

interface PendingExit {
  readonly reject: (error: Error) => void;
  readonly resolve: (status: ProcessStatus) => void;
}

const utf8Encoder = new TextEncoder();
const utf8Decoder = new TextDecoder();

let cachedShellChannel: ReturnType<typeof $ttunlov_create_host_channel> | undefined;

function getShellChannel(): ReturnType<typeof $ttunlov_create_host_channel> {
  if (cachedShellChannel === undefined) {
    cachedShellChannel = $ttunlov_create_host_channel(
      typeof $ttunlov_io_shell_bridge === "undefined" ? undefined : $ttunlov_io_shell_bridge,
      {
        defaultErrorName: "ShellError",
        errorConstructors: {
          Error,
          ShellError,
          TypeError,
          UnsupportedPlatformError,
        },
      },
    );
  }
  return cachedShellChannel;
}

const shellChannel = {
  call<Result>(operation: string, payload?: unknown): Result {
    return getShellChannel().call<Result>(operation, payload);
  },
  callBinary(operation: string, payload: unknown, binaryData: Uint8Array): Uint8Array<ArrayBuffer> {
    return getShellChannel().callBinary(operation, payload, binaryData);
  },
  onEvents<Event>(listener: (event: Event) => void): void {
    getShellChannel().onEvents<Event>(listener);
  },
};

let nextRequestIdentifier = 1;
let isWakeInstalled = false;
const pendingReads = new Map<number, PendingRead>();
const pendingWrites = new Map<number, PendingWrite>();
const pendingExits = new Map<number, PendingExit>();

function handleShellEvent(event: ShellEvent): void {
  if (event.type === "read_result" && event.requestId !== undefined) {
    const pending = pendingReads.get(event.requestId);
    if (pending !== undefined) {
      pendingReads.delete(event.requestId);
      if (event.error === undefined) {
        pending.resolve({
          eof: event.done === true,
          bytes: decodeBytes(event.hex ?? ""),
        });
      } else {
        pending.reject(new ShellError(event.error));
      }
    }
    return;
  }

  if (event.type === "write_result" && event.requestId !== undefined) {
    const pending = pendingWrites.get(event.requestId);
    if (pending !== undefined) {
      pendingWrites.delete(event.requestId);
      if (event.error === undefined) {
        pending.resolve();
      } else {
        pending.reject(new ShellError(event.error));
      }
    }
    return;
  }

  if (event.type === "child_exit" && event.childId !== undefined) {
    const pending = pendingExits.get(event.childId);
    if (pending !== undefined) {
      pendingExits.delete(event.childId);
      pending.resolve({
        success: event.success === true,
        code: event.code ?? null,
        signal: event.signal ?? null,
      });
    }
    return;
  }

  if (event.type === "child_exit_error" && event.childId !== undefined) {
    const pending = pendingExits.get(event.childId);
    if (pending !== undefined) {
      pendingExits.delete(event.childId);
      pending.reject(new ShellError(event.error ?? "Failed waiting for child process"));
    }
  }
}

function ensureWakeInstalled(): void {
  if (!isWakeInstalled && typeof $ttunlov_io_shell_bridge !== "undefined") {
    shellChannel.onEvents<ShellEvent>(handleShellEvent);
    isWakeInstalled = true;
  }
}

function allocateRequestIdentifier(): number {
  const id = nextRequestIdentifier;
  nextRequestIdentifier += 1;
  return id;
}

function enqueuePendingRequest<Result>(
  pendingMap: Map<
    number,
    { readonly resolve: (result: Result) => void; readonly reject: (error: Error) => void }
  >,
  dispatch: (requestId: number) => void,
): Promise<Result> {
  ensureWakeInstalled();
  const requestId = allocateRequestIdentifier();
  return new Promise<Result>((resolve, reject) => {
    pendingMap.set(requestId, { resolve, reject });
    try {
      dispatch(requestId);
    } catch (error: unknown) {
      pendingMap.delete(requestId);
      reject(error instanceof Error ? error : new ShellError(String(error)));
    }
  });
}

function createPullReadableStream(
  pullChunk: (requestId: number) => void,
): ReadableStream<Uint8Array> {
  return new ReadableStream<Uint8Array>({
    async pull(controller): Promise<void> {
      const result = await enqueuePendingRequest(pendingReads, pullChunk);
      if (result.eof) {
        controller.close();
      } else if (result.bytes.byteLength > 0) {
        controller.enqueue(result.bytes);
      }
    },
  });
}

function createBinaryWritableStream(
  writeChunk: (requestId: number, chunk: Uint8Array) => void,
  onClose?: (requestId: number) => void,
): WritableStream<Uint8Array> {
  return new WritableStream<Uint8Array>({
    async write(chunk): Promise<void> {
      const bytes = $ttunlov_bytes_from_source(chunk);
      await enqueuePendingRequest(pendingWrites, (requestId) => {
        writeChunk(requestId, bytes);
      });
    },
    async close(): Promise<void> {
      if (onClose === undefined) {
        return;
      }
      await enqueuePendingRequest(pendingWrites, onClose);
    },
  });
}

/**
 * Standard input stream of the current process (`ReadableStream<Uint8Array>`).
 *
 * @example
 * ```ts
 * import { stdin } from "ttunlov:io/shell";
 *
 * const reader = stdin.getReader();
 * const firstChunk = await reader.read();
 * console.log(firstChunk.done);
 * reader.releaseLock();
 * ```
 */
export const stdin: ReadableStream<Uint8Array> = /* #__PURE__ */ createPullReadableStream(
  (requestId) => {
    shellChannel.call<Record<string, never>>("read_host_stdin", { requestId });
  },
);

/**
 * Standard output stream of the current process (`WritableStream<Uint8Array>`).
 *
 * @example
 * ```ts
 * import { stdout } from "ttunlov:io/shell";
 *
 * const writer = stdout.getWriter();
 * await writer.write(new TextEncoder().encode("hello\n"));
 * writer.releaseLock();
 * ```
 */
export const stdout: WritableStream<Uint8Array> = /* #__PURE__ */ createBinaryWritableStream(
  (requestId, bytes) => {
    shellChannel.callBinary("write_host_stdio", { stream: "stdout", requestId }, bytes);
  },
);

/**
 * Standard error stream of the current process (`WritableStream<Uint8Array>`).
 *
 * @example
 * ```ts
 * import { stderr } from "ttunlov:io/shell";
 *
 * const writer = stderr.getWriter();
 * await writer.write(new TextEncoder().encode("warning\n"));
 * writer.releaseLock();
 * ```
 */
export const stderr: WritableStream<Uint8Array> = /* #__PURE__ */ createBinaryWritableStream(
  (requestId, bytes) => {
    shellChannel.callBinary("write_host_stdio", { stream: "stderr", requestId }, bytes);
  },
);

/**
 * Returns whether the given current-process stdio stream is connected to an interactive terminal.
 *
 * @param stream One of `"stdin"`, `"stdout"`, or `"stderr"`.
 * @returns `true` if connected to a TTY, otherwise `false`.
 * @supports native linux macos windows
 *
 * @example
 * ```ts
 * import { isTTY } from "ttunlov:io/shell";
 *
 * console.log(`stdout is TTY: ${isTTY("stdout")}`);
 * ```
 */
export function isTTY(stream: "stdin" | "stdout" | "stderr"): boolean {
  const response = shellChannel.call<{ readonly isTTY: boolean }>("is_tty", { stream });
  return response.isTTY;
}

/**
 * Spawns an executable directly without invoking a shell and returns a live `ChildProcess` handle.
 *
 * @param command Executable name or filesystem path.
 * @param options Arguments, working directory, environment overrides, stdio modes, and `AbortSignal`.
 * @returns Live `ChildProcess` handle implementing `AsyncDisposable`.
 * @throws `ShellError` When `options.signal` is already aborted or the executable cannot be spawned.
 * @throws `UnsupportedPlatformError` On mobile platforms.
 * @supports native linux macos windows
 *
 * @example
 * ```ts
 * import { spawn, STDIO_MODE } from "ttunlov:io/shell";
 *
 * await using child = spawn("echo", {
 *   arguments: ["hello"],
 *   stdout: STDIO_MODE.pipe,
 * });
 * const status = await child.status;
 * console.log(status.success, status.code);
 * ```
 */
function createChildStdioStreams(
  childId: number,
  spawned: {
    readonly hasStderr: boolean;
    readonly hasStdin: boolean;
    readonly hasStdout: boolean;
  },
): {
  readonly stderrStream: ReadableStream<Uint8Array> | null;
  readonly stdinStream: WritableStream<Uint8Array> | null;
  readonly stdoutStream: ReadableStream<Uint8Array> | null;
} {
  const stdinStream = spawned.hasStdin
    ? createBinaryWritableStream(
        (requestId, bytes) => {
          shellChannel.callBinary("write_child_stdin", { childId, requestId }, bytes);
        },
        (requestId) => {
          shellChannel.call<Record<string, never>>("close_child_stdin", {
            childId,
            requestId,
          });
        },
      )
    : null;

  const stdoutStream = spawned.hasStdout
    ? createPullReadableStream((requestId) => {
        shellChannel.call<Record<string, never>>("read_child_stream", {
          childId,
          stream: "stdout",
          requestId,
        });
      })
    : null;

  const stderrStream = spawned.hasStderr
    ? createPullReadableStream((requestId) => {
        shellChannel.call<Record<string, never>>("read_child_stream", {
          childId,
          stream: "stderr",
          requestId,
        });
      })
    : null;

  return { stderrStream, stdinStream, stdoutStream };
}

export function spawn(command: string, options?: SpawnOptions): ChildProcess {
  if (options?.signal?.aborted) {
    throw new ShellError("Child process spawn aborted", { cause: options.signal.reason });
  }
  ensureWakeInstalled();

  const spawned = shellChannel.call<{
    readonly childId: number;
    readonly pid: number;
    readonly hasStdin: boolean;
    readonly hasStdout: boolean;
    readonly hasStderr: boolean;
  }>("spawn", {
    command: String(command),
    arguments: options?.arguments ? [...options.arguments] : [],
    workingDirectory: options?.workingDirectory,
    environment: options?.environment ?? {},
    clearEnvironment: options?.clearEnvironment === true,
    stdin: options?.stdin ?? STDIO_MODE.inherit,
    stdout: options?.stdout ?? STDIO_MODE.inherit,
    stderr: options?.stderr ?? STDIO_MODE.inherit,
  });

  const childId = spawned.childId;
  let isDisposed = false;
  let isExited = false;

  const statusPromise = new Promise<ProcessStatus>((resolve, reject) => {
    pendingExits.set(childId, {
      resolve(status) {
        isExited = true;
        resolve(status);
      },
      reject(error) {
        isExited = true;
        reject(error);
      },
    });
  });

  const killChild = (signal?: Signal): void => {
    if (isExited) {
      return;
    }
    shellChannel.call<Record<string, never>>("kill_child", {
      childId,
      signal: signal ?? null,
    });
  };

  if (options?.signal !== undefined) {
    const abortSignal = options.signal;
    const onAbort = (): void => {
      try {
        killChild();
      } catch {
        // Best-effort termination on abort.
      }
    };
    abortSignal.addEventListener("abort", onAbort, { once: true });
    void statusPromise.finally(() => {
      abortSignal.removeEventListener("abort", onAbort);
    });
  }

  const { stderrStream, stdinStream, stdoutStream } = createChildStdioStreams(childId, spawned);

  return {
    PID: spawned.pid,
    get disposed(): boolean {
      return isDisposed;
    },
    status: statusPromise,
    stdin: stdinStream,
    stdout: stdoutStream,
    stderr: stderrStream,
    kill: killChild,
    async [Symbol.asyncDispose](): Promise<void> {
      if (isDisposed) {
        return;
      }
      isDisposed = true;
      shellChannel.call<Record<string, never>>("dispose_child", { childId });
      try {
        await statusPromise;
      } catch {
        // Disposal is idempotent and must not throw on wait errors.
      }
    },
  };
}

/**
 * Executes a command directly to completion, capturing its exit status, `stdout`, and `stderr`.
 *
 * Non-zero exit codes resolve normally with `success: false`. Rejects with `ShellError` only
 * when the executable cannot be spawned or `options.signal` is aborted.
 *
 * @param command Executable name or filesystem path.
 * @param options Arguments, working directory, environment overrides, optional `input`, and `AbortSignal`.
 * @returns Promise resolving to an `ExecOutput` object.
 * @throws `ShellError` When the executable cannot be spawned or `options.signal` aborts.
 * @throws `UnsupportedPlatformError` On mobile platforms.
 * @supports native linux macos windows
 *
 * @example
 * ```ts
 * import { exec } from "ttunlov:io/shell";
 *
 * const output = await exec("echo", { arguments: ["hello"] });
 * console.log(output.success, output.stdoutText().trim());
 * ```
 */
export async function exec(command: string, options?: ExecOptions): Promise<ExecOutput> {
  const { input, ...spawnOptions } = options ?? {};
  const hasInput = input !== undefined;
  let stdoutBytes: Uint8Array;
  let stderrBytes: Uint8Array;
  let status: ProcessStatus;
  {
    await using child = spawn(command, {
      ...spawnOptions,
      stdin: hasInput ? STDIO_MODE.pipe : STDIO_MODE.null,
      stdout: STDIO_MODE.pipe,
      stderr: STDIO_MODE.pipe,
    });

    const writeInputPromise = (async (): Promise<void> => {
      if (!hasInput || child.stdin === null) {
        return;
      }
      const writer = child.stdin.getWriter();
      try {
        const payload = typeof input === "string" ? utf8Encoder.encode(input) : input;
        if (payload.byteLength > 0) {
          await writer.write(payload);
        }
        await writer.close();
      } finally {
        writer.releaseLock();
      }
    })();

    [stdoutBytes, stderrBytes, status] = await Promise.all([
      readStreamBytes(child.stdout),
      readStreamBytes(child.stderr),
      child.status,
      writeInputPromise,
    ]);
  }

  if (options?.signal?.aborted) {
    throw new ShellError("Child process execution aborted", { cause: options.signal.reason });
  }

  return {
    success: status.success,
    code: status.code,
    signal: status.signal,
    stdout: stdoutBytes,
    stderr: stderrBytes,
    stdoutText(): string {
      return utf8Decoder.decode(stdoutBytes);
    },
    stderrText(): string {
      return utf8Decoder.decode(stderrBytes);
    },
  };
}
