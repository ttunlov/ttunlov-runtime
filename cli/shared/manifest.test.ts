import type { OptionLoaderContext } from "ttunlov:cli/types";
import { createDirectory, realPath, writeText } from "ttunlov:io/filesystem";
import { join } from "ttunlov:platform/path";
import { assertRejects, expect } from "ttunlov:test/expect";
import { describe, test } from "ttunlov:test/runner";

import { withTemporaryDirectory } from "../testing/helpers.ts";
import { createProjectTOMLOptionLoader, resolveProjectManifest } from "./manifest.ts";

function createOptionContext(
  subcommand: string,
  parsedArguments: Readonly<Record<string, unknown>>,
): OptionLoaderContext {
  return {
    commandPath: ["ttunlov", subcommand],
    arguments: parsedArguments,
    cliOptions: {},
  };
}

describe("shared/manifest", () => {
  test("resolves explicit project identifier and walks up to project root", async () => {
    await withTemporaryDirectory("ttunlov-manifest-explicit-", async (rootDirectory) => {
      const canonicalRoot = await realPath(rootDirectory);
      const nestedDirectory = join(canonicalRoot, "src/feature");
      await createDirectory(nestedDirectory, { recursive: true });
      const entryPath = join(nestedDirectory, "mod.ts");
      await writeText(entryPath, "console.log('hi');\n");
      await writeText(
        join(canonicalRoot, "ttunlov.toml"),
        '[project]\nidentifier = "com.example.my-app"\nversion = "1.2.3"\n',
      );

      const manifest = await resolveProjectManifest(entryPath);
      expect(manifest.projectRoot).toBe(canonicalRoot);
      expect(manifest.projectID).toBe("com.example.my-app");
      expect(manifest.version).toBe("1.2.3");
      expect(manifest.applicationName.length).toBeGreaterThan(0);
    });
  });

  test("derives a deterministic SHA-256 project identifier when manifest is absent", async () => {
    await withTemporaryDirectory("ttunlov-manifest-auto-", async (parentDirectory) => {
      const projectDirectory = join(parentDirectory, "42-Cool App!");
      await createDirectory(projectDirectory, { recursive: true });
      const canonicalProjectDirectory = await realPath(projectDirectory);
      await writeText(join(canonicalProjectDirectory, "importmap.json"), '{"imports":{}}\n');
      const entryPath = join(canonicalProjectDirectory, "mod.ts");
      await writeText(entryPath, "console.log('auto');\n");

      const first = await resolveProjectManifest(entryPath);
      const second = await resolveProjectManifest(entryPath);
      expect(first.projectRoot).toBe(canonicalProjectDirectory);
      expect(first.applicationName).toBe("a42-coolapp");
      expect(first.projectID).toBe(second.projectID);
      expect(first.projectID).toMatch(/^ttunlov\.a42-coolapp\.h[0-9a-f]{8}$/u);
    });
  });

  test("loads command sections and resolves relative paths against project root", async () => {
    await withTemporaryDirectory("ttunlov-manifest-loader-", async (rootDirectory) => {
      const canonicalRoot = await realPath(rootDirectory);
      const entryPath = join(canonicalRoot, "src/mod.ts");
      await createDirectory(join(canonicalRoot, "src"), { recursive: true });
      await writeText(entryPath, "export const value = 1;\n");
      await writeText(
        join(canonicalRoot, "ttunlov.toml"),
        [
          "[api_reference]",
          'output_format = "markdown"',
          'output_directory = "docs/api"',
          "",
          "[bundle]",
          'output_file = "dist/lib.js"',
          "output_declarations = true",
          "",
          "[compile]",
          'output = "build/app"',
          'embed_directory = "assets"',
          "release = true",
          'target_platform = "linux"',
          'target_architecture = "x86-64"',
          "no_cache = true",
          "",
          "[format]",
          "write = true",
          "",
          "[run]",
          'embed_directory = "runtime-assets"',
          "hot_reload = true",
          "rebuild_cache = true",
          "",
          "[symbolicate]",
          'map = "build/app.js.map"',
          "",
          "[test]",
          'filter = "smoke"',
          "no_cache = true",
          "",
          "[check]",
          "[lint]",
          "[typecheck]",
        ].join("\n"),
      );

      const loadOptions = createProjectTOMLOptionLoader();
      expect(
        await loadOptions(createOptionContext("api-reference", { entryPoint: entryPath })),
      ).toEqual({
        outputFormat: "markdown",
        outputDirectory: join(canonicalRoot, "docs/api"),
      });
      expect(await loadOptions(createOptionContext("bundle", { entryPoint: entryPath }))).toEqual({
        outputFile: join(canonicalRoot, "dist/lib.js"),
        outputDeclarations: true,
      });
      expect(await loadOptions(createOptionContext("compile", { entryPoint: entryPath }))).toEqual({
        output: join(canonicalRoot, "build/app"),
        embedDirectory: join(canonicalRoot, "assets"),
        release: true,
        targetPlatform: "linux",
        targetArchitecture: "x86-64",
        noCache: true,
      });
      expect(await loadOptions(createOptionContext("format", { paths: [entryPath] }))).toEqual({
        write: true,
      });
      expect(await loadOptions(createOptionContext("run", { entryPoint: entryPath }))).toEqual({
        embedDirectory: join(canonicalRoot, "runtime-assets"),
        hotReload: true,
        rebuildCache: true,
      });
      expect(
        await loadOptions(createOptionContext("symbolicate", { paths: [canonicalRoot] })),
      ).toEqual({
        map: join(canonicalRoot, "build/app.js.map"),
      });
      expect(await loadOptions(createOptionContext("test", { paths: [canonicalRoot] }))).toEqual({
        filter: "smoke",
        noCache: true,
      });
      expect(
        await loadOptions(createOptionContext("unknown-command", { paths: [canonicalRoot] })),
      ).toBeUndefined();
      expect(
        await loadOptions({
          commandPath: ["ttunlov"],
          arguments: {},
          cliOptions: {},
        }),
      ).toBeUndefined();
    });
  });

  test("loads exclude arrays for check, format, lint, test, and typecheck sections", async () => {
    await withTemporaryDirectory("ttunlov-manifest-exclude-", async (directoryPath) => {
      const canonicalRoot = await realPath(directoryPath);
      await writeText(
        join(directoryPath, "ttunlov.toml"),
        [
          "[check]",
          'exclude = ["src/check-ignored"]',
          "[format]",
          'exclude = ["docs/**"]',
          "[lint]",
          'exclude = ["**/*.gen.ts"]',
          "[test]",
          'exclude = ["fixtures", "**/*.slow.test.ts"]',
          "[typecheck]",
          'exclude = ["src/generated"]',
        ].join("\n"),
      );

      const loadOptions = createProjectTOMLOptionLoader();
      expect(await loadOptions(createOptionContext("check", { paths: [canonicalRoot] }))).toEqual({
        exclude: ["src/check-ignored"],
      });
      expect(await loadOptions(createOptionContext("format", { paths: [canonicalRoot] }))).toEqual({
        exclude: ["docs/**"],
      });
      expect(await loadOptions(createOptionContext("lint", { paths: [canonicalRoot] }))).toEqual({
        exclude: ["**/*.gen.ts"],
      });
      expect(await loadOptions(createOptionContext("test", { paths: [canonicalRoot] }))).toEqual({
        exclude: ["fixtures", "**/*.slow.test.ts"],
      });
      expect(
        await loadOptions(createOptionContext("typecheck", { paths: [canonicalRoot] })),
      ).toEqual({
        exclude: ["src/generated"],
      });
    });
  });

  test("rejects unknown top-level keys, unknown section keys, invalid types, and invalid choices", async () => {
    const invalidCases: readonly (readonly [string, string, string])[] = [
      ["unknown-top", 'bogus = "nope"\n', "unknown key 'bogus'"],
      ["non-table-section", 'format = "yes"\n', "[format] must be a table"],
      ["unknown-section-key", "[format]\ncheck = true\n", "unknown key 'format.check'"],
      ["bad-string-type", "[test]\nfilter = 123\n", "'test.filter' must be a string"],
      ["bad-boolean-type", '[format]\nwrite = "true"\n', "'format.write' must be a boolean"],
      ["bad-jsx-key", '[jsx]\nbogus = "x"\n', "unknown key 'jsx.bogus'"],
      [
        "conflicting-jsx",
        '[jsx]\nimport_source = "preact"\nfactory = "h"\n',
        "'jsx.import_source' cannot be combined",
      ],
      [
        "fragment-without-factory",
        '[jsx]\nfragment = "Fragment"\n',
        "'jsx.fragment' requires 'jsx.factory'",
      ],
      [
        "bad-format-choice",
        '[api_reference]\noutput_format = "pdf"\n',
        "invalid 'api_reference.output_format' value 'pdf'",
      ],
      [
        "bad-platform-choice",
        '[compile]\ntarget_platform = "plan9"\n',
        "invalid 'compile.target_platform' value 'plan9'",
      ],
      [
        "bad-arch-choice",
        '[compile]\ntarget_architecture = "mips"\n',
        "invalid 'compile.target_architecture' value 'mips'",
      ],
      [
        "non-string-project-id",
        "[project]\nidentifier = 42\n",
        "invalid project id (must be a string)",
      ],
      ["invalid-project-id", '[project]\nidentifier = "BadId"\n', "invalid project id 'BadId'"],
      [
        "non-string-project-version",
        "[project]\nversion = 1\n",
        "'project.version' must be a string",
      ],
      [
        "empty-project-version",
        '[project]\nversion = "   "\n',
        "'project.version' must not be empty",
      ],
      [
        "cache-conflict",
        "[compile]\nno_cache = true\nrebuild_cache = true\n",
        "cannot both be true",
      ],
      [
        "api-both-outputs",
        '[api_reference]\noutput_directory = "docs"\noutput_file = "out.json"\n',
        "cannot both be set",
      ],
      [
        "api-json-dir",
        '[api_reference]\noutput_format = "json"\noutput_directory = "docs"\n',
        "cannot be used when 'api_reference.output_format' is 'json'",
      ],
      [
        "api-html-file",
        '[api_reference]\noutput_format = "html"\noutput_file = "out.html"\n',
        "cannot be used when 'api_reference.output_format' is 'html'",
      ],
      [
        "bad-exclude-type",
        '[lint]\nexclude = "src/generated"\n',
        "'lint.exclude' must be an array of strings",
      ],
      [
        "bad-exclude-entry",
        '[typecheck]\nexclude = [""]\n',
        "'typecheck.exclude' entries must be non-empty strings",
      ],
    ];

    await Promise.all(
      invalidCases.map(([label, tomlSource, expectedError]) =>
        withTemporaryDirectory(`ttunlov-manifest-err-${label}-`, async (directoryPath) => {
          const entryPath = join(directoryPath, "mod.ts");
          await writeText(entryPath, "console.log('x');\n");
          await writeText(join(directoryPath, "ttunlov.toml"), tomlSource);
          await assertRejects(() => resolveProjectManifest(entryPath), expectedError);
        }),
      ),
    );
  });
});
