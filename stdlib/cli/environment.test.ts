import type { OptionLoaderContext } from "ttunlov:cli/types";
import {
  createCommand,
  flag,
  integerOption,
  parseCommand,
  stringOption,
} from "ttunlov:cli/command";
import { createEnvironmentOptionLoader } from "ttunlov:cli/environment";
import { expect } from "ttunlov:test/expect";
import { describe, test } from "ttunlov:test/runner";

const EMPTY_CONTEXT: OptionLoaderContext = {
  commandPath: ["app"],
  arguments: {},
  cliOptions: {},
};

describe("createEnvironmentOptionLoader", () => {
  test("matches prefixed variables, strips prefix, and transforms keys to camelCase", async () => {
    const loader = createEnvironmentOptionLoader({
      prefix: "MY_APP_",
      getEnvironment: () => ({
        MY_APP_HOST: "0.0.0.0",
        MY_APP_SERVER_PORT: "8081",
        OTHER_HOST: "ignored",
        MY_APP_: "empty-after-prefix",
      }),
    });

    const loaded = await loader(EMPTY_CONTEXT);
    expect(loaded).toEqual({
      host: "0.0.0.0",
      serverPort: "8081",
    });
  });

  test("supports explicit variables mapping", async () => {
    const loader = createEnvironmentOptionLoader({
      variables: {
        outputFile: "CUSTOM_OUT",
        logLevel: "CUSTOM_LEVEL",
        missingKey: "NOT_SET",
      },
      getEnvironment: () => ({
        CUSTOM_OUT: "/tmp/out.txt",
        CUSTOM_LEVEL: "debug",
      }),
    });

    const loaded = await loader(EMPTY_CONTEXT);
    expect(loaded).toEqual({
      outputFile: "/tmp/out.txt",
      logLevel: "debug",
    });
  });

  test("applies custom mapKey only to prefix-matched variables", async () => {
    const loader = createEnvironmentOptionLoader({
      prefix: "APP_",
      variables: {
        explicitOption: "EXPLICIT_VAR",
      },
      mapKey: (variableName) => `custom_${variableName.toLowerCase()}`,
      getEnvironment: () => ({
        APP_PORT: "9000",
        EXPLICIT_VAR: "explicit-value",
      }),
    });

    const loaded = await loader(EMPTY_CONTEXT);
    expect(loaded).toEqual({
      custom_port: "9000",
      explicitOption: "explicit-value",
    });
  });

  test("gives explicit variables precedence over prefix-matched variables", async () => {
    const loader = createEnvironmentOptionLoader({
      prefix: "APP_",
      variables: {
        host: "OVERRIDE_HOST",
      },
      getEnvironment: () => ({
        APP_HOST: "from-prefix",
        OVERRIDE_HOST: "from-explicit",
      }),
    });

    const loaded = await loader(EMPTY_CONTEXT);
    expect(loaded).toEqual({
      host: "from-explicit",
    });
  });

  test("preserves empty string values and omits undefined variables", async () => {
    const loader = createEnvironmentOptionLoader({
      prefix: "APP_",
      variables: {
        token: "APP_TOKEN",
        absent: "MISSING_TOKEN",
      },
      getEnvironment: () => ({
        APP_EMPTY: "",
        APP_TOKEN: "",
      }),
    });

    const loaded = await loader(EMPTY_CONTEXT);
    expect(loaded).toEqual({
      empty: "",
      token: "",
    });
  });

  test("returns undefined when no variables match or prefix is empty", async () => {
    const noPrefixLoader = createEnvironmentOptionLoader({
      prefix: "",
      getEnvironment: () => ({
        HOST: "localhost",
      }),
    });
    expect(await noPrefixLoader(EMPTY_CONTEXT)).toBeUndefined();

    const unmatchedLoader = createEnvironmentOptionLoader({
      prefix: "UNMATCHED_",
      variables: {
        host: "MISSING_HOST",
      },
      getEnvironment: () => ({
        OTHER_HOST: "localhost",
      }),
    });
    expect(await unmatchedLoader(EMPTY_CONTEXT)).toBeUndefined();
  });

  test("reads dynamically from getEnvironment on each invocation", async () => {
    let currentEnvironment: Readonly<Record<string, string>> = { APP_PORT: "3000" };
    const loader = createEnvironmentOptionLoader({
      prefix: "APP_",
      getEnvironment: () => currentEnvironment,
    });

    expect(await loader(EMPTY_CONTEXT)).toEqual({ port: "3000" });

    currentEnvironment = { APP_PORT: "4000", APP_DEBUG: "true" };
    expect(await loader(EMPTY_CONTEXT)).toEqual({ port: "4000", debug: "true" });
  });

  test("integrates with parseCommand option coercion", async () => {
    const command = createCommand({
      name: "server",
      options: {
        host: stringOption({ default: "127.0.0.1" }),
        port: integerOption({ default: 8080 }),
        verbose: flag(),
      },
    });

    const outcome = await parseCommand(command, [], {
      optionLoaders: [
        createEnvironmentOptionLoader({
          prefix: "SERVER_",
          getEnvironment: () => ({
            SERVER_HOST: "10.0.0.1",
            SERVER_PORT: "9090",
            SERVER_VERBOSE: "true",
          }),
        }),
      ],
    });

    expect(outcome.kind).toBe("match");
    if (outcome.kind !== "match") {
      throw new Error(`Expected match outcome, got ${outcome.kind}`);
    }
    expect(outcome.options).toEqual({
      host: "10.0.0.1",
      port: 9090,
      verbose: true,
    });
  });
});
