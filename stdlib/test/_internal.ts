/**
 * `ttunlov:test/_internal`: Internal shared helpers for first-party stdlib test suites.
 * Not part of the public `ttunlov:test` surface.
 *
 * @module
 * @internal
 */
import type { FileOptionLoaderOptions, OptionLoader, OptionLoaderContext } from "ttunlov:cli/types";
import type { ExecOptions, ExecOutput } from "ttunlov:io/shell";
import type { ErrorConstructorLike } from "ttunlov:test/expect";
import { readStreamBytes } from "ttunlov:bytes/buffer";
import { createCommand, flag, integerOption, parseCommand } from "ttunlov:cli/command";
import { createTemporaryDirectory, exists, writeText } from "ttunlov:io/filesystem";
import { exec } from "ttunlov:io/shell";
import { get as getEnvironment } from "ttunlov:platform/environment";
import { getOperatingSystem } from "ttunlov:platform/operating-system";
import { join } from "ttunlov:platform/path";
import { getWorkingDirectory } from "ttunlov:runtime/process";
import { assertRejects, expect } from "ttunlov:test/expect";
import { describe, test } from "ttunlov:test/runner";
import { toCamelCase } from "ttunlov:text/case";
import { defaultArchitectureForPlatform } from "ttunlov:toolchain/targeting";

/**
 * Resolves the compiled `ttunlov` CLI binary path from `TTUNLOV_BINARY_PATH`, falling
 * back to `target/stage2/bin/ttunlov` under the current working directory.
 *
 * @returns Path to the `ttunlov` binary.
 */
export function getTtunlovBinaryPath(): string {
  const configured = getEnvironment("TTUNLOV_BINARY_PATH");
  if (configured !== undefined && configured.length > 0) {
    return configured;
  }
  return join(getWorkingDirectory(), "target/stage2/bin/ttunlov");
}

/**
 * Returns `["--template-directory", <repo-template>]` when the in-repo host
 * export template exists under `templates/<os>/<arch>/`, or `[]` otherwise.
 */
export async function getHostTemplateDirectoryArguments(): Promise<readonly string[]> {
  const platform = getOperatingSystem();
  const hostTemplateDirectory = join(
    getWorkingDirectory(),
    "templates",
    platform,
    defaultArchitectureForPlatform(platform),
  );
  return (await exists(hostTemplateDirectory))
    ? ["--template-directory", hostTemplateDirectory]
    : [];
}

/**
 * Executes the resolved `ttunlov` CLI binary with the provided arguments and options.
 *
 * @param argumentsList CLI arguments excluding `argv[0]`.
 * @param options Optional execution configuration excluding `arguments`.
 * @returns Captured process output and exit status.
 */
export function runTtunlovCommand(
  argumentsList: readonly string[],
  options: Omit<ExecOptions, "arguments"> = {},
): Promise<ExecOutput> {
  return exec(getTtunlovBinaryPath(), {
    ...options,
    arguments: argumentsList,
  });
}

/**
 * Compiles `entryPath` to `outputPath` with the resolved `ttunlov` CLI binary,
 * automatically supplying `--template-directory` when the host template exists.
 *
 * @param entryPath Source entry file passed to `ttunlov compile`.
 * @param outputPath Destination binary path passed to `--output`.
 * @param extraArguments Additional CLI flags appended after `--output <outputPath>`.
 * @returns Captured compiler output and exit status.
 */
export async function compileTestBinary(
  entryPath: string,
  outputPath: string,
  extraArguments: readonly string[] = [],
): Promise<ExecOutput> {
  const templateArguments = await getHostTemplateDirectoryArguments();
  return runTtunlovCommand([
    "compile",
    ...templateArguments,
    entryPath,
    "--output",
    outputPath,
    ...extraArguments,
  ]);
}

/**
 * Creates a `ReadableStream` that synchronously enqueues `chunks` and closes.
 *
 * @param chunks Ordered chunks to emit from the stream.
 * @returns Readable stream emitting each chunk in order.
 */
export function createChunkStream<Chunk>(chunks: readonly Chunk[]): ReadableStream<Chunk> {
  return new ReadableStream<Chunk>({
    start(controller): void {
      for (const chunk of chunks) {
        controller.enqueue(chunk);
      }
      controller.close();
    },
  });
}

/**
 * Drains a `ReadableStream` sequentially into an array of emitted chunks,
 * always releasing the stream reader lock.
 *
 * @param stream Source stream to drain.
 * @returns Ordered array of chunks yielded before stream close.
 */
export async function collectStreamChunks<Chunk>(stream: ReadableStream<Chunk>): Promise<Chunk[]> {
  const reader = stream.getReader();
  const chunks: Chunk[] = [];
  try {
    while (true) {
      // oxlint-disable-next-line no-await-in-loop -- sequential ReadableStream drain
      const step = await reader.read();
      if (step.done) {
        break;
      }
      chunks.push(step.value);
    }
  } finally {
    reader.releaseLock();
  }
  return chunks;
}

/**
 * Drains a `ReadableStream<string>` to completion and returns the concatenated
 * text, always releasing the stream reader lock.
 *
 * @param stream Source string stream to read.
 * @returns Concatenated string from all yielded chunks.
 */
export async function collectStreamStrings(stream: ReadableStream<string>): Promise<string> {
  const chunks = await collectStreamChunks(stream);
  return chunks.join("");
}

/**
 * Configuration for {@link runByteCodecContractTests}.
 */
export interface ByteCodecContractConfig {
  readonly createDecodeStream: () => TransformStream<string, Uint8Array>;
  readonly createEncodeStream: () => TransformStream<Uint8Array | string, string>;
  readonly decodeBytes: (encoded: string) => Uint8Array;
  readonly decodeText: (encoded: string) => string;
  readonly encodeBytes: (bytes: Readonly<Uint8Array>) => string;
  readonly encodeText: (text: string) => string;
  readonly formatName: string;
  readonly invalidInputError?: ErrorConstructorLike | undefined;
  readonly invalidInputs?: readonly string[] | undefined;
  readonly vectors?: readonly (readonly [string, string])[] | undefined;
}

/**
 * Registers shared contract tests for a byte-to-text codec: empty round-trips,
 * known `[plainText, expectedEncoded]` vectors, multi-byte UTF-8 round-trips,
 * invalid-input `toThrow` assertions, and chunked stream encode/decode round-trips.
 *
 * @param config Format-specific codec functions and optional test vectors.
 */
export function runByteCodecContractTests(config: ByteCodecContractConfig): void {
  describe(`${config.formatName} codec contract`, () => {
    test("round-trips empty payloads", () => {
      expect(config.encodeBytes(new Uint8Array(0))).toBe("");
      expect(Array.from(config.decodeBytes(""))).toEqual([]);
      expect(config.encodeText("")).toBe("");
      expect(config.decodeText("")).toBe("");
    });

    if (config.vectors !== undefined && config.vectors.length > 0) {
      const vectors = config.vectors;
      test("matches known text vectors", () => {
        for (const [plainText, expectedEncoded] of vectors) {
          expect(config.encodeText(plainText)).toBe(expectedEncoded);
          expect(config.decodeText(expectedEncoded)).toBe(plainText);
        }
      });
    }

    test("round-trips multi-byte UTF-8 text", () => {
      const sample = "café 🚀";
      expect(config.decodeText(config.encodeText(sample))).toBe(sample);
    });

    if (
      config.invalidInputs !== undefined &&
      config.invalidInputs.length > 0 &&
      config.invalidInputError !== undefined
    ) {
      const expectedError = config.invalidInputError;
      const invalidInputs = config.invalidInputs;
      test("rejects invalid encoded inputs", () => {
        for (const invalidInput of invalidInputs) {
          expect(() => config.decodeBytes(invalidInput)).toThrow(expectedError);
        }
      });
    }

    test("round-trips chunked encode and decode streams", async () => {
      const sample = "café 🚀";
      const sampleBytes = new TextEncoder().encode(sample);
      const encodeInput = createChunkStream<Uint8Array | string>([
        sampleBytes.subarray(0, 1),
        "afé ",
        sampleBytes.subarray(6),
      ]);
      const encoded = await collectStreamStrings(
        encodeInput.pipeThrough(config.createEncodeStream()),
      );
      expect(encoded).toBe(config.encodeText(sample));

      const decodeInput = createChunkStream<string>([
        encoded.slice(0, 1),
        encoded.slice(1, 4),
        encoded.slice(4),
      ]);
      const decoded = await readStreamBytes(decodeInput.pipeThrough(config.createDecodeStream()));
      expect(new TextDecoder().decode(decoded)).toBe(sample);
    });
  });
}

/**
 * Returns a promise that resolves after `milliseconds` have elapsed.
 *
 * @param milliseconds Delay duration in milliseconds.
 */
export function delayMilliseconds(milliseconds: number): Promise<void> {
  return new Promise<void>((resolve): void => {
    setTimeout(resolve, milliseconds);
  });
}

/**
 * Configuration for {@link runFileOptionLoaderContractTests}.
 */
export interface FileOptionLoaderContractConfig {
  readonly createLoader: (options: FileOptionLoaderOptions) => OptionLoader;
  readonly extension: string;
  readonly formatName: string;
  readonly renderConfig: (sections: {
    readonly appName: string;
    readonly nestedPort: number;
    readonly nestedVerbose: boolean;
    readonly rootHost: string;
    readonly sectionName: string;
  }) => string;
}

/**
 * Registers shared contract tests for a file-backed CLI option loader:
 * nested section selection (string, array, function, missing), `mapKey` and
 * `transform` hooks (including `undefined` suppression), missing optional vs.
 * required files and empty dynamic paths, and `parseCommand` integration.
 *
 * @param config Format-specific loader factory and document renderer.
 */
function registerSectionSelectionTest(
  config: FileOptionLoaderContractConfig,
  defaultContext: OptionLoaderContext,
): void {
  test("selects root and nested sections via string, array, function, and missing resolvers", async () => {
    await using temporaryDirectory = await createTemporaryDirectory({
      prefix: `ttunlov-cli-${config.formatName.toLowerCase()}-`,
    });
    const configPath = join(temporaryDirectory.path, `config.${config.extension}`);
    await writeText(
      configPath,
      config.renderConfig({
        appName: "demo",
        nestedPort: 9191,
        nestedVerbose: true,
        rootHost: "localhost",
        sectionName: "build",
      }),
    );

    const rootValues = await config.createLoader({ path: configPath })(defaultContext);
    expect(rootValues).toBeDefined();
    expect(rootValues?.["app_name"]).toBe("demo");
    expect(rootValues?.["root_host"]).toBe("localhost");

    expect(
      await config.createLoader({ path: configPath, section: "build" })(defaultContext),
    ).toEqual({
      port: 9191,
      verbose: true,
    });

    expect(
      await config.createLoader({ path: configPath, section: ["build"] })(defaultContext),
    ).toEqual({
      port: 9191,
      verbose: true,
    });

    expect(
      await config.createLoader({
        path: configPath,
        section: (context) => context.commandPath[1],
      })(defaultContext),
    ).toEqual({
      port: 9191,
      verbose: true,
    });

    expect(
      await config.createLoader({ path: configPath, section: "missing" })(defaultContext),
    ).toBeUndefined();
  });
}

function registerTransformTest(
  config: FileOptionLoaderContractConfig,
  defaultContext: OptionLoaderContext,
): void {
  test("applies mapKey, transform, and undefined suppression", async () => {
    await using temporaryDirectory = await createTemporaryDirectory({
      prefix: `ttunlov-cli-${config.formatName.toLowerCase()}-`,
    });
    const configPath = join(temporaryDirectory.path, `config.${config.extension}`);
    await writeText(
      configPath,
      config.renderConfig({
        appName: "demo",
        nestedPort: 4040,
        nestedVerbose: true,
        rootHost: "127.0.0.1",
        sectionName: "build",
      }),
    );

    const transformed = await config.createLoader({
      path: configPath,
      section: "build",
      mapKey: toCamelCase,
      transform: (values, context) => ({
        ...values,
        targetName: String(context.arguments["target"]),
      }),
    })(defaultContext);
    expect(transformed).toEqual({
      port: 4040,
      verbose: true,
      targetName: "linux",
    });

    const suppressed = await config.createLoader({
      path: configPath,
      section: "build",
      transform: () => {
        // Intentionally suppress loaded options.
      },
    })(defaultContext);
    expect(suppressed).toBeUndefined();
  });
}

function registerMissingFileTest(
  config: FileOptionLoaderContractConfig,
  defaultContext: OptionLoaderContext,
): void {
  test("handles missing optional file, required file, and empty dynamic path", async () => {
    await using temporaryDirectory = await createTemporaryDirectory({
      prefix: `ttunlov-cli-${config.formatName.toLowerCase()}-`,
    });
    const missingPath = join(temporaryDirectory.path, `missing.${config.extension}`);

    expect(await config.createLoader({ path: missingPath })(defaultContext)).toBeUndefined();
    expect(
      await config.createLoader({
        path: () => {
          // Intentionally omit dynamic path.
        },
      })(defaultContext),
    ).toBeUndefined();
    expect(await config.createLoader({ path: () => "" })(defaultContext)).toBeUndefined();

    await assertRejects(async () => {
      await config.createLoader({ path: missingPath, isRequired: true })(defaultContext);
    });
  });
}

function registerParseCommandIntegrationTest(config: FileOptionLoaderContractConfig): void {
  test("integrates with parseCommand using camelCase key mapping", async () => {
    await using temporaryDirectory = await createTemporaryDirectory({
      prefix: `ttunlov-cli-${config.formatName.toLowerCase()}-`,
    });
    const configPath = join(temporaryDirectory.path, `server.${config.extension}`);
    await writeText(
      configPath,
      config.renderConfig({
        appName: "demo",
        nestedPort: 7070,
        nestedVerbose: true,
        rootHost: "10.1.2.3",
        sectionName: "build",
      }),
    );

    const command = createCommand({
      name: "app",
      options: {
        port: integerOption({ default: 8080 }),
        verbose: flag(),
      },
    });

    const outcome = await parseCommand(command, [], {
      optionLoaders: [
        config.createLoader({
          path: configPath,
          section: "build",
          mapKey: toCamelCase,
        }),
      ],
    });

    expect(outcome.kind).toBe("match");
    if (outcome.kind !== "match") {
      throw new Error(`Expected match outcome, got ${outcome.kind}`);
    }
    expect(outcome.options).toEqual({
      port: 7070,
      verbose: true,
    });
  });
}

export function runFileOptionLoaderContractTests(config: FileOptionLoaderContractConfig): void {
  const defaultContext: OptionLoaderContext = {
    commandPath: ["tool", "build"],
    arguments: { target: "linux" },
    cliOptions: {},
  };

  describe(`${config.formatName} option loader contract`, () => {
    registerSectionSelectionTest(config, defaultContext);
    registerTransformTest(config, defaultContext);
    registerMissingFileTest(config, defaultContext);
    registerParseCommandIntegrationTest(config);
  });
}
