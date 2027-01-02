import type { OptionLoaderContext } from "ttunlov:cli/types";
import { createJSONCOptionLoader } from "ttunlov:cli/jsonc";
import { createTemporaryDirectory, writeText } from "ttunlov:io/filesystem";
import { join } from "ttunlov:platform/path";
import { runFileOptionLoaderContractTests } from "ttunlov:test/_internal/contracts";
import { expect } from "ttunlov:test/expect";
import { describe, test } from "ttunlov:test/runner";

const DEFAULT_CONTEXT: OptionLoaderContext = {
  commandPath: ["tool", "check"],
  arguments: {},
  cliOptions: {},
};

runFileOptionLoaderContractTests({
  createLoader: createJSONCOptionLoader,
  extension: ".jsonc",
  formatName: "JSONC",
  renderConfig: ({ appName, nestedPort, nestedVerbose, rootHost, sectionName }) =>
    [
      "// JSONC config",
      "{",
      `  "app_name": ${JSON.stringify(appName)},`,
      `  "root_host": ${JSON.stringify(rootHost)},`,
      `  ${JSON.stringify(sectionName)}: {`,
      `    "port": ${nestedPort},`,
      `    "verbose": ${nestedVerbose},`,
      "  },",
      "}",
    ].join("\n"),
});

describe("createJSONCOptionLoader (format-specific)", () => {
  test("parses line comments, block comments, and trailing commas", async () => {
    await using temporaryDirectory = await createTemporaryDirectory({
      prefix: "ttunlov-cli-jsonc-",
    });
    const configPath = join(temporaryDirectory.path, "config.jsonc");
    await writeText(
      configPath,
      [
        "// top comment",
        "{",
        '  /* inline host */ "host": "127.0.0.2",',
        '  "port": 5123, // trailing comma allowed',
        "}",
      ].join("\n"),
    );

    const loader = createJSONCOptionLoader({ path: configPath });
    expect(await loader(DEFAULT_CONTEXT)).toEqual({
      host: "127.0.0.2",
      port: 5123,
    });
  });
});
