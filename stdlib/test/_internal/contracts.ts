/**
 * Reusable contract test harnesses for first-party stdlib codecs and CLI
 * option loaders.
 *
 * @module
 * @internal
 */
import type { FileOptionLoaderOptions, OptionLoader, OptionLoaderContext } from "ttunlov:cli/types";
import type { ErrorConstructorLike } from "ttunlov:test/asserts";
import { readStreamBytes } from "ttunlov:bytes/buffer";
import { createCommand, flag, integerOption, parseCommand } from "ttunlov:cli/command";
import { createTemporaryDirectory, writeText } from "ttunlov:io/filesystem";
import { join } from "ttunlov:platform/path";
import { collectStreamStrings, createChunkStream } from "ttunlov:test/_internal/streams";
import { assertRejects } from "ttunlov:test/asserts";
import { expect } from "ttunlov:test/expect";
import { describe, test } from "ttunlov:test/runner";
import { toCamelCase } from "ttunlov:text/case";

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

/**
 * Registers shared contract tests for a file-backed CLI option loader:
 * nested section selection (string, array, function, missing), `mapKey` and
 * `transform` hooks (including `undefined` suppression), missing optional vs.
 * required files and empty dynamic paths, and `parseCommand` integration.
 *
 * @param config Format-specific loader factory and document renderer.
 */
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
