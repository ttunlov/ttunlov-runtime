import type { OptionLoaderContext } from "ttunlov:cli/types";
import {
  createCommand,
  flag,
  integerOption,
  parseCommand,
  stringOption,
} from "ttunlov:cli/command";
import { createTOMLOptionLoader } from "ttunlov:cli/toml";
import { createTemporaryDirectory, writeText } from "ttunlov:io/filesystem";
import { join } from "ttunlov:platform/path";
import { runFileOptionLoaderContractTests } from "ttunlov:test/_internal/contracts";
import { expect } from "ttunlov:test/expect";
import { describe, test } from "ttunlov:test/runner";
import { toCamelCase } from "ttunlov:text/case";

const DEFAULT_CONTEXT: OptionLoaderContext = {
  commandPath: ["tool", "compile"],
  arguments: {},
  cliOptions: {},
};

runFileOptionLoaderContractTests({
  createLoader: createTOMLOptionLoader,
  extension: ".toml",
  formatName: "TOML",
  renderConfig: ({ appName, nestedPort, nestedVerbose, rootHost, sectionName }) =>
    [
      `app_name = ${JSON.stringify(appName)}`,
      `root_host = ${JSON.stringify(rootHost)}`,
      "",
      `[${sectionName}]`,
      `port = ${nestedPort}`,
      `verbose = ${nestedVerbose}`,
    ].join("\n"),
});

describe("createTOMLOptionLoader (format-specific)", () => {
  test("parses top-level keys and tables", async () => {
    await using temporaryDirectory = await createTemporaryDirectory({
      prefix: "ttunlov-cli-toml-",
    });
    const configPath = join(temporaryDirectory.path, "config.toml");
    await writeText(
      configPath,
      ['host = "localhost"', "port = 3030", "", "[build]", "release = true"].join("\n"),
    );

    const rootLoader = createTOMLOptionLoader({ path: configPath });
    expect(await rootLoader(DEFAULT_CONTEXT)).toEqual({
      host: "localhost",
      port: 3030,
      build: { release: true },
    });
  });

  test("integrates with parseCommand using snake_case to camelCase mapping", async () => {
    await using temporaryDirectory = await createTemporaryDirectory({
      prefix: "ttunlov-cli-toml-",
    });
    const configPath = join(temporaryDirectory.path, "app.toml");
    await writeText(
      configPath,
      ["[serve]", 'bind_host = "0.0.0.0"', "port = 9191", "enable_tls = true"].join("\n"),
    );

    const command = createCommand({
      name: "app",
      options: {
        bindHost: stringOption({ default: "127.0.0.1" }),
        port: integerOption({ default: 8080 }),
        enableTls: flag(),
      },
    });

    const outcome = await parseCommand(command, [], {
      optionLoaders: [
        createTOMLOptionLoader({
          path: configPath,
          section: "serve",
          mapKey: toCamelCase,
        }),
      ],
    });

    expect(outcome.kind).toBe("match");
    if (outcome.kind !== "match") {
      throw new Error(`Expected match outcome, got ${outcome.kind}`);
    }
    expect(outcome.options).toEqual({
      bindHost: "0.0.0.0",
      port: 9191,
      enableTls: true,
    });
  });
});
