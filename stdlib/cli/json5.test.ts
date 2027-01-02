import type { OptionLoaderContext } from "ttunlov:cli/types";
import { createJSON5OptionLoader } from "ttunlov:cli/json5";
import { createTemporaryDirectory, writeText } from "ttunlov:io/filesystem";
import { join } from "ttunlov:platform/path";
import { runFileOptionLoaderContractTests } from "ttunlov:test/_internal/contracts";
import { expect } from "ttunlov:test/expect";
import { describe, test } from "ttunlov:test/runner";

const DEFAULT_CONTEXT: OptionLoaderContext = {
  commandPath: ["tool", "serve"],
  arguments: {},
  cliOptions: {},
};

runFileOptionLoaderContractTests({
  createLoader: createJSON5OptionLoader,
  extension: ".json5",
  formatName: "JSON5",
  renderConfig: ({ appName, nestedPort, nestedVerbose, rootHost, sectionName }) =>
    [
      "// JSON5 config",
      "{",
      `  app_name: '${appName}',`,
      `  root_host: '${rootHost}',`,
      `  ${sectionName}: {`,
      `    port: ${nestedPort},`,
      `    verbose: ${nestedVerbose},`,
      "  },",
      "}",
    ].join("\n"),
});

describe("createJSON5OptionLoader (format-specific)", () => {
  test("parses comments, trailing commas, unquoted keys, and single-quoted strings", async () => {
    await using temporaryDirectory = await createTemporaryDirectory({
      prefix: "ttunlov-cli-json5-",
    });
    const configPath = join(temporaryDirectory.path, "config.json5");
    await writeText(
      configPath,
      [
        "// line comment",
        "{",
        "  /* block comment */",
        "  host: '0.0.0.0',",
        "  port: 4567,",
        "}",
      ].join("\n"),
    );

    const loader = createJSON5OptionLoader({ path: configPath });
    expect(await loader(DEFAULT_CONTEXT)).toEqual({
      host: "0.0.0.0",
      port: 4567,
    });
  });
});
