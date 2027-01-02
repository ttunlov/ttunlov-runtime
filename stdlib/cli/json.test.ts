import type { OptionLoaderContext } from "ttunlov:cli/types";
import { createCommand, integerOption, parseCommand, stringOption } from "ttunlov:cli/command";
import { createJSONOptionLoader } from "ttunlov:cli/json";
import { createTemporaryDirectory, writeText } from "ttunlov:io/filesystem";
import { join } from "ttunlov:platform/path";
import { runFileOptionLoaderContractTests } from "ttunlov:test/_internal/contracts";
import { assertRejects } from "ttunlov:test/asserts";
import { expect } from "ttunlov:test/expect";
import { describe, test } from "ttunlov:test/runner";

const DEFAULT_CONTEXT: OptionLoaderContext = {
  commandPath: ["tool", "build"],
  arguments: { target: "linux" },
  cliOptions: {},
};

runFileOptionLoaderContractTests({
  createLoader: createJSONOptionLoader,
  extension: ".json",
  formatName: "JSON",
  renderConfig: ({ appName, nestedPort, nestedVerbose, rootHost, sectionName }) =>
    JSON.stringify({
      app_name: appName,
      root_host: rootHost,
      [sectionName]: {
        port: nestedPort,
        verbose: nestedVerbose,
      },
    }),
});

describe("createJSONOptionLoader (format-specific)", () => {
  test("returns undefined for non-object JSON root and throws on malformed JSON", async () => {
    await using temporaryDirectory = await createTemporaryDirectory({
      prefix: "ttunlov-cli-json-",
    });
    const arrayPath = join(temporaryDirectory.path, "array.json");
    const brokenPath = join(temporaryDirectory.path, "broken.json");
    await writeText(arrayPath, "[1, 2, 3]");
    await writeText(brokenPath, "{ invalid json");

    expect(await createJSONOptionLoader({ path: arrayPath })(DEFAULT_CONTEXT)).toBeUndefined();
    await assertRejects(async () => {
      await createJSONOptionLoader({ path: brokenPath })(DEFAULT_CONTEXT);
    });
  });

  test("integrates with parseCommand using dynamic --config path", async () => {
    await using temporaryDirectory = await createTemporaryDirectory({
      prefix: "ttunlov-cli-json-",
    });
    const configPath = join(temporaryDirectory.path, "server.json");
    await writeText(configPath, JSON.stringify({ host: "10.1.2.3", port: 7070 }));

    const command = createCommand({
      name: "server",
      options: {
        config: stringOption(),
        host: stringOption({ default: "127.0.0.1" }),
        port: integerOption({ default: 8080 }),
      },
    });

    const outcome = await parseCommand(command, ["--config", configPath], {
      optionLoaders: [
        createJSONOptionLoader({
          path: (context) =>
            typeof context.cliOptions["config"] === "string"
              ? context.cliOptions["config"]
              : undefined,
        }),
      ],
    });

    expect(outcome.kind).toBe("match");
    if (outcome.kind !== "match") {
      throw new Error(`Expected match outcome, got ${outcome.kind}`);
    }
    expect(outcome.options).toEqual({
      config: configPath,
      host: "10.1.2.3",
      port: 7070,
    });
  });
});
