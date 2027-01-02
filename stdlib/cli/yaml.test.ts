import type { OptionLoaderContext } from "ttunlov:cli/types";
import { createCommand, integerOption, parseCommand, stringOption } from "ttunlov:cli/command";
import { createYAMLOptionLoader } from "ttunlov:cli/yaml";
import { createTemporaryDirectory, writeText } from "ttunlov:io/filesystem";
import { join } from "ttunlov:platform/path";
import { runFileOptionLoaderContractTests } from "ttunlov:test/_internal/contracts";
import { expect } from "ttunlov:test/expect";
import { describe, test } from "ttunlov:test/runner";

const DEFAULT_CONTEXT: OptionLoaderContext = {
  commandPath: ["tool", "deploy"],
  arguments: {},
  cliOptions: {},
};

runFileOptionLoaderContractTests({
  createLoader: createYAMLOptionLoader,
  extension: ".yaml",
  formatName: "YAML",
  renderConfig: ({ appName, nestedPort, nestedVerbose, rootHost, sectionName }) =>
    [
      `app_name: ${JSON.stringify(appName)}`,
      `root_host: ${JSON.stringify(rootHost)}`,
      `${sectionName}:`,
      `  port: ${nestedPort}`,
      `  verbose: ${nestedVerbose}`,
    ].join("\n"),
});

describe("createYAMLOptionLoader (format-specific)", () => {
  test("parses nested mappings and lists", async () => {
    await using temporaryDirectory = await createTemporaryDirectory({
      prefix: "ttunlov-cli-yaml-",
    });
    const configPath = join(temporaryDirectory.path, "config.yaml");
    await writeText(
      configPath,
      [
        "service:",
        "  host: 127.0.0.1",
        "  port: 8443",
        "  tags:",
        "    - api",
        "    - production",
      ].join("\n"),
    );

    const loader = createYAMLOptionLoader({ path: configPath });
    expect(await loader(DEFAULT_CONTEXT)).toEqual({
      service: {
        host: "127.0.0.1",
        port: 8443,
        tags: ["api", "production"],
      },
    });
  });

  test("integrates with parseCommand", async () => {
    await using temporaryDirectory = await createTemporaryDirectory({
      prefix: "ttunlov-cli-yaml-",
    });
    const configPath = join(temporaryDirectory.path, "app.yaml");
    await writeText(
      configPath,
      ["server:", "  host: yaml.local", "  port: 5500", "  tag:", "    - alpha", "    - beta"].join(
        "\n",
      ),
    );

    const command = createCommand({
      name: "app",
      options: {
        host: stringOption({ default: "127.0.0.1" }),
        port: integerOption({ default: 8080 }),
        tag: stringOption({ isMultiple: true }),
      },
    });

    const outcome = await parseCommand(command, [], {
      optionLoaders: [createYAMLOptionLoader({ path: configPath, section: "server" })],
    });

    expect(outcome.kind).toBe("match");
    if (outcome.kind !== "match") {
      throw new Error(`Expected match outcome, got ${outcome.kind}`);
    }
    expect(outcome.options).toEqual({
      host: "yaml.local",
      port: 5500,
      tag: ["alpha", "beta"],
    });
  });
});
