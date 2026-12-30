import { TTUNLOV_VERSION } from "ttunlov:platform/build";
import { dirname, join } from "ttunlov:platform/path";
import { expect } from "ttunlov:test/expect";
import { describe, test } from "ttunlov:test/runner";
import { CLI_DIRECTORIES } from "ttunlov:toolchain/pathing";

import { getTtunlovBinaryPath, runTtunlov } from "../testing/helpers.ts";

describe("cli path", () => {
  test("prints raw bare paths without logger prefixes for each concept", async () => {
    const binaryPath = await getTtunlovBinaryPath();
    const expectedToolchainRoot = dirname(dirname(binaryPath));
    const expectedTemplates = join(CLI_DIRECTORIES.cache, "templates", TTUNLOV_VERSION);

    const checks: readonly (readonly [string, string])[] = [
      ["cache", CLI_DIRECTORIES.cache],
      ["config", CLI_DIRECTORIES.config],
      ["data", CLI_DIRECTORIES.data],
      ["state", CLI_DIRECTORIES.state],
      ["templates", expectedTemplates],
      ["toolchain", expectedToolchainRoot],
      ["executable", binaryPath],
    ];

    const outputs = await Promise.all(
      checks.map(async ([concept, expectedPath]) => ({
        concept,
        expectedPath,
        result: await runTtunlov(["path", concept]),
      })),
    );

    for (const { expectedPath, result } of outputs) {
      expect(result.success).toBe(true);
      expect(result.stdoutText()).toBe(`${expectedPath}\n`);
      expect(result.stderrText()).toBe("");
    }
  });

  test("prints all paths as an aligned table or JSON when no concept is given", async () => {
    const [tableResult, jsonResult] = await Promise.all([
      runTtunlov(["path"]),
      runTtunlov(["path", "--json"]),
    ]);

    expect(tableResult.success).toBe(true);
    const tableOutput = tableResult.stdoutText();
    for (const concept of [
      "cache",
      "config",
      "data",
      "executable",
      "state",
      "templates",
      "toolchain",
    ]) {
      expect(tableOutput).toContain(concept);
    }

    expect(jsonResult.success).toBe(true);
    const parsed = JSON.parse(jsonResult.stdoutText()) as Record<string, string>;
    expect(parsed["cache"]).toBe(CLI_DIRECTORIES.cache);
    expect(parsed["templates"]).toBe(join(CLI_DIRECTORIES.cache, "templates", TTUNLOV_VERSION));
  });

  test("exits non-zero on an unknown path concept", async () => {
    const result = await runTtunlov(["path", "not-a-concept"]);
    expect(result.success).toBe(false);
    expect(`${result.stdoutText()}${result.stderrText()}`).toContain("Unknown path concept");
  });
});
