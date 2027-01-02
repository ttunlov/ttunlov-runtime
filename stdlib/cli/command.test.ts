import type { ArgumentMap, CLIParseOutcome, OptionMap } from "ttunlov:cli/command";
import type { LogEntry } from "ttunlov:io/logger";
import {
  choiceArgument,
  choiceOption,
  CLI_ERROR_KIND,
  CLIParseError,
  countOption,
  createCommand,
  customArgument,
  customOption,
  flag,
  formatHelp,
  generateCompletions,
  integerArgument,
  integerOption,
  numberArgument,
  numberOption,
  parseCommand,
  positional,
  runCommand,
  SHELL_COMPLETION_TYPE,
  stringOption,
  variadic,
} from "ttunlov:cli/command";
import { createEnvironmentOptionLoader } from "ttunlov:cli/environment";
import { createJSONOptionLoader } from "ttunlov:cli/json";
import { createJSON5OptionLoader } from "ttunlov:cli/json5";
import { createJSONCOptionLoader } from "ttunlov:cli/jsonc";
import { createTOMLOptionLoader } from "ttunlov:cli/toml";
import { createYAMLOptionLoader } from "ttunlov:cli/yaml";
import { createTemporaryDirectory, writeText } from "ttunlov:io/filesystem";
import { createLogger, LOG_FORMAT } from "ttunlov:io/logger";
import { join } from "ttunlov:platform/path";
import { isPlainRecord } from "ttunlov:shared/values";
import { assertThrows, expect } from "ttunlov:test/expect";
import { describe, test } from "ttunlov:test/runner";
import { toCamelCase } from "ttunlov:text/case";

function expectMatch<TArguments extends ArgumentMap, TOptions extends OptionMap>(
  outcome: CLIParseOutcome<TArguments, TOptions>,
): Extract<CLIParseOutcome<TArguments, TOptions>, { readonly kind: "match" }> {
  expect(outcome.kind).toBe("match");
  if (outcome.kind !== "match") {
    throw new Error(
      `Expected match outcome, got ${outcome.kind}${
        outcome.kind === "error" ? `: ${outcome.formatted}` : ""
      }`,
    );
  }
  return outcome;
}

function expectError<TArguments extends ArgumentMap, TOptions extends OptionMap>(
  outcome: CLIParseOutcome<TArguments, TOptions>,
  expectedKind: CLIParseError["kind"],
): Extract<CLIParseOutcome<TArguments, TOptions>, { readonly kind: "error" }> {
  expect(outcome.kind).toBe("error");
  if (outcome.kind !== "error") {
    throw new Error(`Expected error outcome (${expectedKind}), got ${outcome.kind}`);
  }
  expect(outcome.error.kind).toBe(expectedKind);
  expect(outcome.error).toBeInstanceOf(CLIParseError);
  expect(outcome.exitCode).toBe(2);
  return outcome;
}

describe("createCommand schema validation", () => {
  test("rejects invalid command names, aliases, and option names", () => {
    assertThrows(() => createCommand({ name: "MyTool" }), TypeError);
    assertThrows(() => createCommand({ name: "tool", aliases: ["t"] }), TypeError);
    assertThrows(() => createCommand({ name: "tool", options: { x: flag() } }), TypeError);
    assertThrows(() => createCommand({ name: "tool", options: { help: flag() } }), TypeError);
    assertThrows(
      () => createCommand({ name: "tool", version: "1.0.0", options: { version: flag() } }),
      TypeError,
    );
    expect(createCommand({ name: "tool", options: { version: stringOption() } }).name).toBe("tool");
  });

  test("rejects invalid conflictsWith and requires targets", () => {
    assertThrows(
      () =>
        createCommand({
          name: "tool",
          options: { alpha: flag({ conflictsWith: ["alpha"] }) },
        }),
      TypeError,
    );
    assertThrows(
      () =>
        createCommand({
          name: "tool",
          options: { alpha: flag({ conflictsWith: ["missing"] }) },
        }),
      TypeError,
    );
    assertThrows(
      () =>
        createCommand({
          name: "tool",
          options: { alpha: flag({ requires: ["alpha"] }) },
        }),
      TypeError,
    );
    assertThrows(
      () =>
        createCommand({
          name: "tool",
          options: { alpha: flag({ requires: ["missing"] }) },
        }),
      TypeError,
    );
  });

  test("rejects invalid positional ordering and duplicate subcommands", () => {
    assertThrows(
      () =>
        createCommand({
          name: "tool",
          arguments: {
            items: variadic(),
            trailing: positional(),
          },
        }),
      TypeError,
    );
    assertThrows(
      () =>
        createCommand({
          name: "tool",
          arguments: {
            first: positional({ isOptional: true }),
            second: positional(),
          },
        }),
      TypeError,
    );
    assertThrows(
      () =>
        createCommand({
          name: "tool",
          subcommands: {
            first: createCommand({ name: "build" }),
            second: createCommand({ name: "build" }),
          },
        }),
      TypeError,
    );
    assertThrows(
      () =>
        createCommand({
          name: "tool",
          subcommands: {
            first: createCommand({ name: "build", aliases: ["compile"] }),
            second: createCommand({ name: "compile" }),
          },
        }),
      TypeError,
    );
    assertThrows(
      () =>
        createCommand({
          name: "tool",
          subcommands: {
            helpSub: createCommand({ name: "help" }),
          },
        }),
      TypeError,
    );
  });
});

describe("flags, short flags, and countOption", () => {
  test("parses default, inline boolean, and negatable flags", async () => {
    const command = createCommand({
      name: "tool",
      options: {
        color: flag({ default: true, isNegatable: true }),
        verbose: flag(),
      },
    });

    expect(expectMatch(await parseCommand(command, [])).options).toEqual({
      color: true,
      verbose: false,
    });

    expect(expectMatch(await parseCommand(command, ["--no-color", "--verbose"])).options).toEqual({
      color: false,
      verbose: true,
    });

    expect(
      expectMatch(await parseCommand(command, ["--color=false", "--verbose=yes"])).options,
    ).toEqual({
      color: false,
      verbose: true,
    });

    expect(
      expectMatch(await parseCommand(command, ["--no-color=false", "--verbose=0"])).options,
    ).toEqual({
      color: true,
      verbose: false,
    });

    expectError(await parseCommand(command, ["--verbose=maybe"]), CLI_ERROR_KIND.invalidValue);
    expectError(await parseCommand(command, ["--no-verbose"]), CLI_ERROR_KIND.unknownOption);
  });

  test("rejects short flags with suggestions and keeps negative numbers as values", async () => {
    const command = createCommand({
      name: "tool",
      version: "1.2.3",
      options: {
        port: integerOption(),
        offset: numberOption(),
      },
    });

    const helpHint = expectError(
      await parseCommand(command, ["-h"]),
      CLI_ERROR_KIND.shortOptionUnsupported,
    );
    expect(helpHint.error.suggestion).toBe("--help");

    const versionHint = expectError(
      await parseCommand(command, ["-V"]),
      CLI_ERROR_KIND.shortOptionUnsupported,
    );
    expect(versionHint.error.suggestion).toBe("--version");

    expectError(await parseCommand(command, ["-p"]), CLI_ERROR_KIND.shortOptionUnsupported);

    const negativeValues = expectMatch(
      await parseCommand(command, ["--port", "-5", "--offset", "-3.14"]),
    );
    expect(negativeValues.options).toEqual({ port: -5, offset: -3.14 });
  });

  test("counts repeated countOption flags and enforces maximum", async () => {
    const command = createCommand({
      name: "tool",
      options: {
        verbose: countOption({ maximum: 2 }),
      },
    });

    expect(expectMatch(await parseCommand(command, [])).options.verbose).toBe(0);
    expect(
      expectMatch(await parseCommand(command, ["--verbose", "--verbose"])).options.verbose,
    ).toBe(2);
    expectError(
      await parseCommand(command, ["--verbose", "--verbose", "--verbose"]),
      CLI_ERROR_KIND.invalidValue,
    );
    expectError(await parseCommand(command, ["--verbose=2"]), CLI_ERROR_KIND.invalidValue);
  });
});

describe("typed options and constraints", () => {
  test("validates stringOption constraints and missing values", async () => {
    const command = createCommand({
      name: "tool",
      options: {
        name: stringOption({
          allowEmpty: false,
          minimumLength: 2,
          maximumLength: 8,
          pattern: /^[a-z]+$/u,
          validate: (candidate) => (candidate === "bad" ? "reserved name" : undefined),
        }),
        tag: stringOption({ isMultiple: true, minimumItems: 1, maximumItems: 2 }),
      },
    });

    expect(
      expectMatch(await parseCommand(command, ["--name", "alpha", "--tag", "one"])).options,
    ).toEqual({
      name: "alpha",
      tag: ["one"],
    });

    expect(
      expectMatch(await parseCommand(command, ["--name=beta", "--tag=one", "--tag", "two"]))
        .options,
    ).toEqual({
      name: "beta",
      tag: ["one", "two"],
    });

    expectError(
      await parseCommand(command, ["--name", "", "--tag", "one"]),
      CLI_ERROR_KIND.invalidValue,
    );
    expectError(
      await parseCommand(command, ["--name", "a", "--tag", "one"]),
      CLI_ERROR_KIND.invalidValue,
    );
    expectError(
      await parseCommand(command, ["--name", "toolongname", "--tag", "one"]),
      CLI_ERROR_KIND.invalidValue,
    );
    expectError(
      await parseCommand(command, ["--name", "123", "--tag", "one"]),
      CLI_ERROR_KIND.invalidValue,
    );
    expectError(
      await parseCommand(command, ["--name", "bad", "--tag", "one"]),
      CLI_ERROR_KIND.invalidValue,
    );
    expectError(await parseCommand(command, ["--name"]), CLI_ERROR_KIND.missingOptionValue);
    expectError(await parseCommand(command, []), CLI_ERROR_KIND.missingRequiredOption);
    expectError(
      await parseCommand(command, ["--tag", "a", "--tag", "b", "--tag", "c"]),
      CLI_ERROR_KIND.invalidValue,
    );
  });

  test("validates numberOption and integerOption parsing and bounds", async () => {
    const command = createCommand({
      name: "tool",
      options: {
        ratio: numberOption({ minimum: -1.5, maximum: 10.5 }),
        port: integerOption({ minimum: 1, maximum: 65535 }),
      },
    });

    expect(
      expectMatch(await parseCommand(command, ["--ratio", "2.5e0", "--port", "8080"])).options,
    ).toEqual({
      ratio: 2.5,
      port: 8080,
    });

    expectError(await parseCommand(command, ["--ratio", "NaN"]), CLI_ERROR_KIND.invalidValue);
    expectError(await parseCommand(command, ["--ratio", "Infinity"]), CLI_ERROR_KIND.invalidValue);
    expectError(await parseCommand(command, ["--ratio", "11"]), CLI_ERROR_KIND.invalidValue);
    expectError(await parseCommand(command, ["--port", "3.14"]), CLI_ERROR_KIND.invalidValue);
    expectError(await parseCommand(command, ["--port", "0"]), CLI_ERROR_KIND.invalidValue);
    expectError(
      await parseCommand(command, ["--port", "99999999999999999999"]),
      CLI_ERROR_KIND.invalidValue,
    );
  });

  test("validates choiceOption with closest-match suggestion and customOption parsing", async () => {
    const command = createCommand({
      name: "tool",
      options: {
        format: choiceOption(["json", "text", "yaml"], { default: "text" }),
        pair: customOption({
          parse: (rawValue) => {
            const parts = rawValue.split(":");
            if (parts.length !== 2) {
              throw new Error("expected key:value format");
            }
            return { key: parts[0] ?? "", entryValue: parts[1] ?? "" };
          },
          isRequired: true,
        }),
      },
    });

    expect(
      expectMatch(await parseCommand(command, ["--format", "json", "--pair", "env:prod"])).options,
    ).toEqual({
      format: "json",
      pair: { key: "env", entryValue: "prod" },
    });

    const invalidChoice = expectError(
      await parseCommand(command, ["--format", "jsno", "--pair", "a:b"]),
      CLI_ERROR_KIND.invalidValue,
    );
    expect(invalidChoice.error.suggestion).toBe("json");

    expectError(
      await parseCommand(command, ["--pair", "missing-colon"]),
      CLI_ERROR_KIND.invalidValue,
    );
    expectError(
      await parseCommand(command, ["--format", "yaml"]),
      CLI_ERROR_KIND.missingRequiredOption,
    );
  });

  test("enforces conflictsWith, requires, and unknown option suggestions", async () => {
    const command = createCommand({
      name: "tool",
      options: {
        json: flag({ conflictsWith: ["quiet"] }),
        quiet: flag(),
        token: stringOption({ requires: ["endpoint"] }),
        endpoint: stringOption(),
      },
    });

    expectError(await parseCommand(command, ["--json", "--quiet"]), CLI_ERROR_KIND.conflict);
    expectError(
      await parseCommand(command, ["--token", "secret"]),
      CLI_ERROR_KIND.missingRequirement,
    );
    expect(
      expectMatch(
        await parseCommand(command, ["--token", "secret", "--endpoint", "https://example.test"]),
      ).options.token,
    ).toBe("secret");

    const unknown = expectError(
      await parseCommand(command, ["--jso"]),
      CLI_ERROR_KIND.unknownOption,
    );
    expect(unknown.error.suggestion).toBe("--json");
  });
});

describe("positional arguments, variadic, and passthrough", () => {
  test("parses required, optional, defaulted, and typed positional arguments", async () => {
    const command = createCommand({
      name: "copy",
      arguments: {
        source: positional({ description: "Source path" }),
        count: integerArgument({ default: 1, minimum: 1 }),
        ratio: numberArgument({ isOptional: true, minimum: 0 }),
        mode: choiceArgument(["fast", "safe"], { isOptional: true }),
        tag: customArgument({
          isOptional: true,
          parse: (rawValue) => rawValue.toUpperCase(),
        }),
      },
    });

    expect(expectMatch(await parseCommand(command, ["a.ts"])).arguments).toEqual({
      source: "a.ts",
      count: 1,
      ratio: undefined,
      mode: undefined,
      tag: undefined,
    });

    expect(
      expectMatch(await parseCommand(command, ["a.ts", "3", "0.5", "safe", "v1"])).arguments,
    ).toEqual({
      source: "a.ts",
      count: 3,
      ratio: 0.5,
      mode: "safe",
      tag: "V1",
    });

    expectError(await parseCommand(command, []), CLI_ERROR_KIND.missingRequiredArgument);
    expectError(
      await parseCommand(command, ["a.ts", "1", "0.5", "safe", "v1", "extra"]),
      CLI_ERROR_KIND.unexpectedArgument,
    );
  });

  test("validates variadic arguments and item bounds", async () => {
    const command = createCommand({
      name: "sum",
      arguments: {
        numbers: variadic<number>({
          minimumItems: 1,
          maximumItems: 3,
          parse: Number,
          validate: (candidate) => (Number.isFinite(candidate) ? undefined : "must be finite"),
        }),
      },
    });

    expect(expectMatch(await parseCommand(command, ["1", "2"])).arguments).toEqual({
      numbers: [1, 2],
    });
    expectError(await parseCommand(command, []), CLI_ERROR_KIND.missingRequiredArgument);
    expectError(
      await parseCommand(command, ["1", "2", "3", "4"]),
      CLI_ERROR_KIND.unexpectedArgument,
    );
    expectError(await parseCommand(command, ["not-a-number"]), CLI_ERROR_KIND.invalidValue);
  });

  test("handles passthrough arguments after --", async () => {
    const positionalCommand = createCommand({
      name: "open",
      arguments: {
        target: positional(),
      },
    });
    const positionalOutcome = expectMatch(
      await parseCommand(positionalCommand, ["--", "--literal"]),
    );
    expect(positionalOutcome.arguments).toEqual({ target: "--literal" });
    expect(positionalOutcome.rawArguments).toEqual(["--literal"]);

    const passthroughCommand = createCommand({
      name: "exec",
      allowPassthroughArguments: true,
      options: {
        verbose: flag(),
      },
    });
    const passthroughOutcome = expectMatch(
      await parseCommand(passthroughCommand, ["--verbose", "--", "--inner", "arg1"]),
    );
    expect(passthroughOutcome.options).toEqual({ verbose: true });
    expect(passthroughOutcome.rawArguments).toEqual(["--inner", "arg1"]);
  });
});

const buildNestedCommand = () =>
  createCommand({
    name: "my-tool",
    version: "2.1.0",
    description: "Main CLI description",
    longDescription: "Extended CLI details.",
    afterHelp: "Docs: https://example.test/docs",
    examples: [{ command: "my-tool remote add origin", description: "Register a remote" }],
    subcommands: {
      remote: createCommand({
        name: "remote",
        aliases: ["rem"],
        description: "Manage remotes",
        subcommands: {
          add: createCommand({
            name: "add",
            aliases: ["create"],
            description: "Add a remote",
            options: {
              format: choiceOption(["json", "text"], {
                default: "text",
                description: "Output format",
              }),
              dryRun: flag({ isNegatable: true, description: "Preview changes" }),
              secret: stringOption({ isHidden: true, description: "Hidden token" }),
            },
            run() {},
          }),
        },
      }),
    },
  });

describe("subcommands, aliases, help, version, and completions", () => {
  test("resolves nested subcommands, aliases, and subcommand errors", async () => {
    const command = buildNestedCommand();

    const matched = expectMatch(
      await parseCommand(command, ["rem", "create", "--format", "json", "--dry-run"]),
    );
    expect(matched.commandPath).toEqual(["my-tool", "remote", "add"]);
    expect(matched.options).toEqual({ format: "json", dryRun: true, secret: undefined });

    expectError(await parseCommand(command, []), CLI_ERROR_KIND.subcommandRequired);

    const unknownSub = expectError(
      await parseCommand(command, ["remot"]),
      CLI_ERROR_KIND.unknownCommand,
    );
    expect(unknownSub.error.suggestion).toBe("remote");
  });

  test("renders help, version, and help subcommand output", async () => {
    const command = buildNestedCommand();

    const versionOutcome = await parseCommand(command, ["--version"]);
    expect(versionOutcome).toEqual({ kind: "version", text: "my-tool 2.1.0" });

    const helpOutcome = await parseCommand(command, ["help", "remote", "add"], { useColor: false });
    expect(helpOutcome.kind).toBe("help");
    if (helpOutcome.kind !== "help") {
      throw new Error(`Expected help outcome, got ${helpOutcome.kind}`);
    }
    expect(helpOutcome.commandPath).toEqual(["my-tool", "remote", "add"]);
    expect(helpOutcome.text).toContain("Usage: my-tool remote add [OPTIONS]");
    expect(helpOutcome.text).toContain("--format <VALUE>");
    expect(helpOutcome.text).toContain("[default: text]");
    expect(helpOutcome.text).toContain("[possible values: json, text]");
    expect(helpOutcome.text).toContain("--[no-]dry-run");
    expect(helpOutcome.text).not.toContain("--secret");

    const rootHelp = formatHelp(command, { useColor: false });
    expect(rootHelp).toContain("Main CLI description");
    expect(rootHelp).toContain("Extended CLI details.");
    expect(rootHelp).toContain("[aliases: rem]");
    expect(rootHelp).toContain("Examples:");
    expect(rootHelp).toContain("Docs: https://example.test/docs");
    expect(rootHelp).toContain("--version");

    expectError(await parseCommand(command, ["help", "nope"]), CLI_ERROR_KIND.unknownCommand);
  });

  test("generates shell completions for bash, zsh, fish, and powershell", () => {
    const command = buildNestedCommand();

    const bash = generateCompletions(command, SHELL_COMPLETION_TYPE.bash);
    expect(bash).toContain("_my_tool_completions()");
    expect(bash).toContain("complete -F _my_tool_completions my-tool");
    expect(bash).toContain("remote");
    expect(bash).toContain("rem");
    expect(bash).toContain("--no-dry-run");
    expect(bash).toContain("json text");
    expect(bash).not.toContain("--secret");

    const zsh = generateCompletions(command, SHELL_COMPLETION_TYPE.zsh);
    expect(zsh).toContain("#compdef my-tool");
    expect(zsh).toContain("--format[Output format]:value:(json text)");
    expect(zsh).toContain("--no-dry-run");
    expect(zsh).not.toContain("--secret");

    const fish = generateCompletions(command, SHELL_COMPLETION_TYPE.fish);
    expect(fish).toContain("complete -c my-tool");
    expect(fish).toContain("-l 'format' -r -a 'json text'");
    expect(fish).toContain("-l 'no-dry-run'");
    expect(fish).not.toContain("--secret");

    const powershell = generateCompletions(command, SHELL_COMPLETION_TYPE.powershell);
    expect(powershell).toContain("Register-ArgumentCompleter -Native -CommandName 'my-tool'");
    expect(powershell).toContain("--no-dry-run");
    expect(powershell).not.toContain("--secret");
  });
});

describe("optionLoaders precedence, conflicts, and runCommand hooks", () => {
  test("applies precedence across JSON, JSON5, JSONC, TOML, YAML, environment, and CLI flags", async () => {
    await using temporaryDirectory = await createTemporaryDirectory({
      prefix: "ttunlov-cli-option-loaders-",
    });

    const baseJsonPath = join(temporaryDirectory.path, "base.json");
    const overrideJson5Path = join(temporaryDirectory.path, "override.json5");
    const overrideJsoncPath = join(temporaryDirectory.path, "override.jsonc");
    const overrideTomlPath = join(temporaryDirectory.path, "override.toml");
    const overrideYamlPath = join(temporaryDirectory.path, "override.yaml");

    await writeText(
      baseJsonPath,
      '{ "host": "json-host", "port": 3000, "verbose": false, "api_key": "from-json" }',
    );
    await writeText(overrideJson5Path, "{ /* comment */ host: 'json5-host', port: 4000, }\n");
    await writeText(overrideJsoncPath, '// line comment\n{ "host": "jsonc-host" }\n');
    await writeText(overrideTomlPath, "[serve]\nport = 5000\nverbose = true\n");
    await writeText(overrideYamlPath, "serve:\n  host: yaml-host\n");

    const applicationCommand = createCommand({
      name: "server",
      subcommands: {
        serve: createCommand({
          name: "serve",
          options: {
            host: stringOption({ default: "127.0.0.1" }),
            port: integerOption({ default: 8080 }),
            verbose: flag({ isNegatable: true }),
            apiKey: stringOption({ isRequired: true }),
          },
          run() {},
        }),
      },
    });

    const optionLoaders = [
      createJSONOptionLoader({ path: baseJsonPath, mapKey: toCamelCase }),
      createJSON5OptionLoader({ path: overrideJson5Path }),
      createJSONCOptionLoader({ path: overrideJsoncPath }),
      createTOMLOptionLoader({ path: overrideTomlPath, section: "serve" }),
      createYAMLOptionLoader({ path: overrideYamlPath, section: "serve" }),
      createEnvironmentOptionLoader({
        prefix: "APP_",
        getEnvironment: () => ({ APP_PORT: "6000" }),
      }),
    ];

    const fromLoaders = expectMatch(
      await parseCommand(applicationCommand, ["serve"], { optionLoaders }),
    );
    expect(fromLoaders.options).toEqual({
      host: "yaml-host",
      port: 6000,
      verbose: true,
      apiKey: "from-json",
    });

    const withCliOverride = expectMatch(
      await parseCommand(applicationCommand, ["serve", "--port", "9000", "--no-verbose"], {
        optionLoaders,
      }),
    );
    expect(withCliOverride.options).toEqual({
      host: "yaml-host",
      port: 9000,
      verbose: false,
      apiKey: "from-json",
    });
  });

  test("lets explicit CLI options supersede conflicting values from optionLoaders", async () => {
    const command = createCommand({
      name: "tool",
      options: {
        json: flag({ conflictsWith: ["quiet"] }),
        quiet: flag({ conflictsWith: ["json"] }),
        verbose: countOption({ maximum: 3 }),
      },
    });

    const fromCli = expectMatch(
      await parseCommand(command, ["--quiet"], {
        optionLoaders: [() => ({ json: true, verbose: 2 })],
      }),
    );
    expect(fromCli.options).toEqual({
      json: false,
      quiet: true,
      verbose: 2,
    });

    expectError(
      await parseCommand(command, [], {
        optionLoaders: [() => ({ json: true, quiet: true })],
      }),
      CLI_ERROR_KIND.conflict,
    );
  });

  test("invokes runCommand hooks for match, help, version, and error outcomes", async () => {
    let observedPort: number | undefined;
    let observedPath: readonly string[] = [];
    const outputLines: string[] = [];
    const exitCodes: number[] = [];
    const loggedEntries: LogEntry[] = [];
    const customLogger = createLogger({
      sinks: [
        new WritableStream<LogEntry>({
          write(entry): void {
            loggedEntries.push(entry);
          },
        }),
      ],
    });

    const command = createCommand({
      name: "serve",
      version: "3.0.0",
      options: {
        port: integerOption({ default: 8080 }),
      },
      run: ({ options, commandPath, logger }) => {
        observedPort = options.port;
        observedPath = commandPath;
        logger.info(`started:${options.port}`);
        return Promise.resolve();
      },
    });

    await runCommand(command, {
      argv: ["--port", "4242"],
      logger: customLogger,
      writeOutput: (text) => {
        outputLines.push(text);
      },
      onExit: (code) => {
        exitCodes.push(code);
      },
    });
    expect(observedPort).toBe(4242);
    expect(observedPath).toEqual(["serve"]);
    expect(exitCodes).toEqual([]);
    expect(loggedEntries.length).toBe(1);
    expect(loggedEntries[0]?.record.message).toBe("started:4242");
    expect(customLogger.disposed).toBe(false);

    await runCommand(command, {
      argv: ["--version"],
      logger: customLogger,
      writeOutput: (text) => {
        outputLines.push(text);
      },
    });
    expect(outputLines).toEqual(["serve 3.0.0"]);
    expect(loggedEntries.length).toBe(1);

    await runCommand(command, {
      argv: ["--help"],
      logger: customLogger,
      useColor: false,
      writeOutput: (text) => {
        outputLines.push(text);
      },
    });
    expect(outputLines.length).toBe(2);
    expect(outputLines[1]).toContain("Usage: serve [OPTIONS]");
    expect(loggedEntries.length).toBe(1);

    await runCommand(command, {
      argv: ["--unknown"],
      logger: customLogger,
      useColor: false,
      onExit: (code) => {
        exitCodes.push(code);
      },
    });
    expect(loggedEntries.length).toBe(2);
    expect(loggedEntries[1]?.record.level).toBe("error");
    expect(loggedEntries[1]?.formatted).toContain("error:");
    expect(loggedEntries[1]?.formatted).not.toContain("error: error:");
    expect(exitCodes).toEqual([2]);

    await customLogger[Symbol.asyncDispose]();
  });

  test("propagates isGlobal options before and after subcommands and invokes beforeRun", async () => {
    const entries: LogEntry[] = [];
    await using customLogger = createLogger({
      sinks: [
        new WritableStream<LogEntry>({
          write(entry): void {
            entries.push(entry);
          },
        }),
      ],
    });

    const app = createCommand({
      name: "tool",
      options: {
        logFormat: choiceOption([LOG_FORMAT.text, LOG_FORMAT.jsonl] as const, {
          default: LOG_FORMAT.text,
          description: "Output format",
          isGlobal: true,
        }),
      },
      beforeRun({ logger, options }) {
        logger.setFormat(options.logFormat);
      },
      subcommands: {
        ping: createCommand({
          name: "ping",
          run({ logger }) {
            logger.info("pong");
          },
        }),
      },
    });

    // Global option before subcommand
    await runCommand(app, { argv: ["--log-format", "jsonl", "ping"], logger: customLogger });
    // Global option after subcommand
    await runCommand(app, { argv: ["ping", "--log-format", "text"], logger: customLogger });

    expect(entries.length).toBe(2);
    const firstEntry = entries[0];
    const secondEntry = entries[1];
    if (firstEntry === undefined || secondEntry === undefined) {
      throw new Error("Expected two logged entries");
    }
    expect(firstEntry.format).toBe(LOG_FORMAT.jsonl);
    expect(firstEntry.record.scope).toBe("tool:ping");
    const firstPayload: unknown = JSON.parse(firstEntry.formatted);
    expect(isPlainRecord(firstPayload)).toBe(true);
    if (isPlainRecord(firstPayload)) {
      expect(firstPayload["message"]).toBe("pong");
    }
    expect(secondEntry.format).toBe(LOG_FORMAT.text);
    expect(secondEntry.formatted).toContain("info: [tool:ping] pong");
  });
});
