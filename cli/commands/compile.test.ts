import {
  createDirectory,
  exists,
  readDirectory,
  readText,
  stat,
  writeText,
} from "ttunlov:io/filesystem";
import { exec } from "ttunlov:io/shell";
import { FILE_SYSTEM_ENTRY_KIND } from "ttunlov:io/types";
import { dirname, join } from "ttunlov:platform/path";
import { expect } from "ttunlov:test/expect";
import { describe, test } from "ttunlov:test/runner";

import { runTtunlov, withTemporaryDirectory } from "../testing/helpers.ts";

async function isFile(filePath: string): Promise<boolean> {
  if (!(await exists(filePath))) {
    return false;
  }
  const metadata = await stat(filePath);
  return metadata.kind === FILE_SYSTEM_ENTRY_KIND.file;
}

async function readCachedAppConfig(projectDirectory: string): Promise<string> {
  const cacheRoot = join(projectDirectory, ".ttunlov/cache");
  for await (const entry of readDirectory(cacheRoot)) {
    const candidatePath = join(entry.path, "app_config.c");
    if (await isFile(candidatePath)) {
      return readText(candidatePath);
    }
  }
  throw new Error(`No app_config.c found under ${cacheRoot}`);
}

async function assertCompileFails(
  entryPath: string,
  expectedStderrSubstring: string,
  caseLabel: string,
): Promise<void> {
  const outputBinaryPath = join(dirname(entryPath), "should_not_exist");
  const output = await runTtunlov(["compile", entryPath, "--output", outputBinaryPath]);
  if (output.success) {
    throw new Error(`[${caseLabel}] expected \`ttunlov compile\` to fail, but it exited 0`);
  }
  expect(output.stderrText()).toContain(expectedStderrSubstring);
  expect(await exists(outputBinaryPath)).toBe(false);
}

async function writeMultiModuleFixture(projectDirectory: string): Promise<string> {
  await Promise.all([
    createDirectory(join(projectDirectory, "shared"), { recursive: true }),
    createDirectory(join(projectDirectory, "utils"), { recursive: true }),
    createDirectory(join(projectDirectory, "sub"), { recursive: true }),
    createDirectory(join(projectDirectory, "vendor"), { recursive: true }),
  ]);

  await Promise.all([
    writeText(
      join(projectDirectory, "ttunlov.toml"),
      '[project]\nidentifier = "com.example.multi-app"\n',
    ),
    writeText(
      join(projectDirectory, "importmap.json"),
      JSON.stringify(
        {
          imports: {
            greeter: "./vendor/greeter.js",
            "@utils/": "./utils/",
          },
          scopes: {
            "/sub/": {
              "@utils/format.ts": "./sub/format_override.ts",
            },
          },
        },
        null,
        2,
      ),
    ),
    writeText(
      join(projectDirectory, "math.ts"),
      "export function add(left: number, right: number): number {\n  return left + right;\n}\n",
    ),
    writeText(
      join(projectDirectory, "shared/banner.ts"),
      'export function banner(): string {\n  return "TTUNLOV";\n}\n',
    ),
    writeText(
      join(projectDirectory, "utils/format.ts"),
      'export function tag(label: string): string {\n  return "[top:" + label + "]";\n}\n',
    ),
    writeText(
      join(projectDirectory, "sub/format_override.ts"),
      'export function tag(label: string): string {\n  return "[scoped:" + label + "]";\n}\n',
    ),
    writeText(
      join(projectDirectory, "sub/scoped.ts"),
      'import { tag } from "@utils/format.ts";\nimport { add } from "../math.ts";\nexport function scopedSum(): string {\n  return tag(String(add(20, 22)));\n}\n',
    ),
    writeText(
      join(projectDirectory, "vendor/greeter.js"),
      'export function greet(who) {\n  return "hi " + who;\n}\n',
    ),
    writeText(
      join(projectDirectory, "vendor/greeter.d.ts"),
      "export declare function greet(who: string): string;\n",
    ),
  ]);

  const entryPath = join(projectDirectory, "mod.ts");
  await writeText(
    entryPath,
    [
      'import { tag } from "@utils/format.ts";',
      'import { greet } from "greeter";',
      'import { add } from "./math.ts";',
      'import { scopedSum } from "./sub/scoped.ts";',
      'import { banner } from "/shared/banner.ts";',
      'console.log(banner() + "|" + String(add(1, 2)) + "|" + tag(greet("world")) + "|" + scopedSum());',
    ].join("\n"),
  );
  return entryPath;
}

describe("cli compile", () => {
  test("compiles hello world binary, aborts on type error, and supports cache flags", async () => {
    await withTemporaryDirectory("ttunlov-cmd-compile-hello-", async (workDirectory) => {
      const helloPath = join(workDirectory, "hello.ts");
      await writeText(
        helloPath,
        'const message: string = "Hello, world!";\nconsole.log(message);\n',
      );

      const compiledBinaryPath = join(workDirectory, "hello_native");
      const compileOutput = await runTtunlov([
        "compile",
        helloPath,
        "--output",
        compiledBinaryPath,
      ]);
      expect(compileOutput.success).toBe(true);
      expect(await isFile(compiledBinaryPath)).toBe(true);

      const executionOutput = await exec(compiledBinaryPath);
      expect(executionOutput.success).toBe(true);
      expect(executionOutput.stdoutText()).toBe("Hello, world!\n");

      const rebuildBinaryPath = join(workDirectory, "hello_rebuilt");
      const rebuildOutput = await runTtunlov([
        "compile",
        helloPath,
        "--rebuild-cache",
        "--output",
        rebuildBinaryPath,
      ]);
      expect(rebuildOutput.success).toBe(true);
      expect(await isFile(rebuildBinaryPath)).toBe(true);

      const noCacheDirectory = join(workDirectory, "no-cache-project");
      await createDirectory(noCacheDirectory, { recursive: true });
      const noCacheEntry = join(noCacheDirectory, "entry.ts");
      const noCacheBinary = join(noCacheDirectory, "entry_bin");
      await writeText(noCacheEntry, 'console.log("no-cache");\n');
      const noCacheOutput = await runTtunlov([
        "compile",
        noCacheEntry,
        "--no-cache",
        "--output",
        noCacheBinary,
      ]);
      expect(noCacheOutput.success).toBe(true);
      expect(await exists(join(noCacheDirectory, ".ttunlov/cache"))).toBe(false);

      const invalidPath = join(workDirectory, "invalid.ts");
      await writeText(invalidPath, 'const count: number = "not a number";\nconsole.log(count);\n');
      await assertCompileFails(invalidPath, "type-checking failed", "type_error");
    });
  });

  test("compiles release binary with external .js.map", async () => {
    await withTemporaryDirectory("ttunlov-cmd-compile-release-", async (workDirectory) => {
      const entryPath = join(workDirectory, "release.ts");
      const outputBinary = join(workDirectory, "release_app");
      await writeText(
        entryPath,
        'function greet(): void { console.log("release-ok"); }\ngreet();\n',
      );

      const compileOutput = await runTtunlov([
        "compile",
        entryPath,
        "--release",
        "--output",
        outputBinary,
      ]);
      expect(compileOutput.stderrText()).toBe("");
      expect(compileOutput.success).toBe(true);
      expect(await isFile(outputBinary)).toBe(true);
      expect(await isFile(`${outputBinary}.js.map`)).toBe(true);

      const executionOutput = await exec(outputBinary);
      expect(executionOutput.stderrText()).toBe("");
      expect(executionOutput.success).toBe(true);
      expect(executionOutput.stdoutText()).toBe("release-ok\n");
    });
  });

  test("compiles multi-module project with manifest and importmap", async () => {
    await withTemporaryDirectory("ttunlov-cmd-compile-multi-", async (projectDirectory) => {
      await withTemporaryDirectory("ttunlov-cmd-compile-out-", async (outputDirectory) => {
        const entryPath = await writeMultiModuleFixture(projectDirectory);
        const compileOutput = await runTtunlov(["compile", entryPath], {
          workingDirectory: outputDirectory,
        });
        expect(compileOutput.success).toBe(true);

        const defaultBinaryPath = join(outputDirectory, "com.example.multi-app");
        expect(await isFile(defaultBinaryPath)).toBe(true);

        const executionOutput = await exec(defaultBinaryPath);
        expect(executionOutput.success).toBe(true);
        expect(executionOutput.stdoutText()).toBe("TTUNLOV|3|[top:hi world]|[scoped:42]\n");

        const appConfigSource = await readCachedAppConfig(projectDirectory);
        expect(appConfigSource).toContain('.project_id = "com.example.multi-app"');
      });
    });
  });

  test("derives deterministic SHA-256 project identifier when manifest is omitted", async () => {
    await withTemporaryDirectory("ttunlov-cmd-compile-id-parent-", async (parentDirectory) => {
      await withTemporaryDirectory("ttunlov-cmd-compile-id-out1-", async (firstOutputDirectory) => {
        await withTemporaryDirectory(
          "ttunlov-cmd-compile-id-out2-",
          async (secondOutputDirectory) => {
            const projectDirectory = join(parentDirectory, "123-Notes App!");
            await createDirectory(projectDirectory, { recursive: true });
            const entryPath = join(projectDirectory, "hello.ts");
            await writeText(entryPath, 'console.log("fallback ok");\n');

            const firstCompile = await runTtunlov(["compile", entryPath], {
              workingDirectory: firstOutputDirectory,
            });
            expect(firstCompile.success).toBe(true);

            const emittedNames: string[] = [];
            for await (const entry of readDirectory(firstOutputDirectory)) {
              emittedNames.push(entry.name);
            }
            const expectedPrefix = "ttunlov.a123-notesapp.h";
            const derivedIdentifier = emittedNames.find(
              (name) =>
                name.startsWith(expectedPrefix) &&
                /^[0-9a-f]{8}$/u.test(name.slice(expectedPrefix.length)),
            );
            expect(derivedIdentifier).toBeDefined();

            const secondCompile = await runTtunlov(["compile", entryPath], {
              workingDirectory: secondOutputDirectory,
            });
            expect(secondCompile.success).toBe(true);
            if (derivedIdentifier !== undefined) {
              expect(await isFile(join(secondOutputDirectory, derivedIdentifier))).toBe(true);
              const appConfigSource = await readCachedAppConfig(projectDirectory);
              expect(appConfigSource).toContain(`.project_id = "${derivedIdentifier}"`);
            }
          },
        );
      });
    });
  });

  test("rejects invalid imports, importmaps, and manifests", async () => {
    const cases: readonly {
      readonly expectedError: string;
      readonly label: string;
      readonly setup: (directoryPath: string) => Promise<string>;
    }[] = [
      {
        label: "extensionless",
        expectedError: "explicit file extension",
        async setup(directoryPath) {
          await writeText(join(directoryPath, "util.ts"), "export const x = 1;\n");
          const entryPath = join(directoryPath, "entry.ts");
          await writeText(entryPath, 'import { x } from "./util";\nconsole.log(x);\n');
          return entryPath;
        },
      },
      {
        label: "remote-map",
        expectedError: "remote target",
        async setup(directoryPath) {
          await writeText(
            join(directoryPath, "importmap.json"),
            '{"imports": {"lib": "https://cdn.example.com/lib.js"}}\n',
          );
          const entryPath = join(directoryPath, "entry.ts");
          await writeText(entryPath, 'console.log("hi");\n');
          return entryPath;
        },
      },
      {
        label: "unmapped-bare",
        expectedError: "unmapped bare specifier",
        async setup(directoryPath) {
          const entryPath = join(directoryPath, "entry.ts");
          await writeText(entryPath, 'import { z } from "zod";\nconsole.log(z);\n');
          return entryPath;
        },
      },
      {
        label: "unknown-manifest-key",
        expectedError: "unknown key",
        async setup(directoryPath) {
          await writeText(join(directoryPath, "ttunlov.toml"), '[signing]\nidentity = "abc"\n');
          const entryPath = join(directoryPath, "entry.ts");
          await writeText(entryPath, 'console.log("hi");\n');
          return entryPath;
        },
      },
      {
        label: "invalid-project-id",
        expectedError: "invalid project id",
        async setup(directoryPath) {
          await writeText(
            join(directoryPath, "ttunlov.toml"),
            '[project]\nidentifier = "Com.Example"\n',
          );
          const entryPath = join(directoryPath, "entry.ts");
          await writeText(entryPath, 'console.log("hi");\n');
          return entryPath;
        },
      },
    ];

    await Promise.all(
      cases.map((testCase) =>
        withTemporaryDirectory(
          `ttunlov-cmd-compile-bad-${testCase.label}-`,
          async (directoryPath) => {
            const entryPath = await testCase.setup(directoryPath);
            await assertCompileFails(entryPath, testCase.expectedError, testCase.label);
          },
        ),
      ),
    );
  });

  test("rewrites stack trace for unhandled top-level async rejection", async () => {
    await withTemporaryDirectory("ttunlov-cmd-compile-async-reject-", async (workDirectory) => {
      const entryPath = join(workDirectory, "boom.ts");
      await writeText(
        entryPath,
        [
          "function failLater(): Promise<void> {",
          "  return new Promise<void>((_resolve, reject) => {",
          "    setTimeout(() => {",
          '      reject(new Error("async-timer-boom"));',
          "    }, 5);",
          "  });",
          "}",
          "await failLater();",
        ].join("\n"),
      );

      const outputBinary = join(workDirectory, "boom_app");
      const compileOutput = await runTtunlov(["compile", entryPath, "--output", outputBinary]);
      expect(compileOutput.success).toBe(true);

      const executionOutput = await exec(outputBinary);
      expect(executionOutput.success).toBe(false);
      const stderr = executionOutput.stderrText();
      expect(stderr).toContain("async-timer-boom");
      expect(stderr).toContain("boom.ts:");
    });
  });

  test("compiles and runs framework-agnostic .tsx and .jsx modules via importmap and [jsx]", async () => {
    await withTemporaryDirectory("ttunlov-cmd-compile-jsx-", async (workDirectory) => {
      await writeText(
        join(workDirectory, "ttunlov.toml"),
        '[project]\nidentifier = "com.example.jsxapp"\n\n[jsx]\nimport_source = "custom-jsx"\n',
      );
      await writeText(
        join(workDirectory, "importmap.json"),
        '{\n  "imports": {\n    "custom-jsx/jsx-runtime": "./runtime.ts"\n  }\n}\n',
      );
      await writeText(
        join(workDirectory, "runtime.ts"),
        [
          "export interface VNode {",
          "  readonly props: Readonly<Record<string, unknown>>;",
          "  readonly tag: unknown;",
          "}",
          'export const Fragment = "fragment";',
          "export function jsx(tag: unknown, props: Readonly<Record<string, unknown>>): VNode {",
          "  return { tag, props };",
          "}",
          "export function jsxs(tag: unknown, props: Readonly<Record<string, unknown>>): VNode {",
          "  return { tag, props };",
          "}",
          "export declare namespace JSX {",
          "  export interface IntrinsicElements {",
          "    readonly [elementName: string]: Readonly<Record<string, unknown>>;",
          "  }",
          "}",
        ].join("\n"),
      );
      await writeText(
        join(workDirectory, "Greeting.tsx"),
        [
          'import type { VNode } from "./runtime.ts";',
          "export function Greeting(name: string): VNode {",
          "  return <section><h1>Hello {name}</h1></section>;",
          "}",
        ].join("\n"),
      );
      await writeText(
        join(workDirectory, "Classic.jsx"),
        [
          "/** @jsx h */",
          "/** @jsxFrag Frag */",
          "function h(tag, props, ...children) {",
          "  return { tag, props, children };",
          "}",
          'const Frag = "frag";',
          "export function ClassicBadge(label) {",
          "  return <><span>{label}</span></>;",
          "}",
        ].join("\n"),
      );
      const entryPath = join(workDirectory, "mod.ts");
      await writeText(
        entryPath,
        [
          'import { ClassicBadge } from "./Classic.jsx";',
          'import { Greeting } from "./Greeting.tsx";',
          'console.log(JSON.stringify({ greeting: Greeting("world"), badge: ClassicBadge("ok") }));',
        ].join("\n"),
      );

      const outputBinary = join(workDirectory, "jsx_app");
      const compileOutput = await runTtunlov([
        "compile",
        "--no-cache",
        entryPath,
        "--output",
        outputBinary,
      ]);
      expect(compileOutput.success).toBe(true);

      const executionOutput = await exec(outputBinary);
      expect(executionOutput.success).toBe(true);
      const parsed = JSON.parse(executionOutput.stdoutText().trim()) as {
        readonly badge: { readonly tag: string };
        readonly greeting: { readonly tag: string };
      };
      expect(parsed.greeting.tag).toBe("section");
      expect(parsed.badge.tag).toBe("frag");
    });
  });

  test("creates deeply nested output directories and fails cleanly when blocked by a file", async () => {
    await withTemporaryDirectory("ttunlov-cmd-compile-dirs-", async (workDirectory) => {
      const entryPath = join(workDirectory, "entry.ts");
      await writeText(entryPath, 'console.log("nested ok");\n');

      const nestedOutput = join(workDirectory, "deeply/nested/dir/app");
      const nestedResult = await runTtunlov(["compile", entryPath, "--output", nestedOutput]);
      expect(nestedResult.success).toBe(true);
      expect(await isFile(nestedOutput)).toBe(true);

      const blockingFile = join(workDirectory, "blocking-file");
      await writeText(blockingFile, "not a directory\n");
      const blockedResult = await runTtunlov([
        "compile",
        entryPath,
        "--output",
        join(blockingFile, "sub/app"),
      ]);
      expect(blockedResult.success).toBe(false);
      expect(blockedResult.stderrText()).toContain("Failed to create directory");
    });
  });

  test("emits sidecar .vfsar and .js.map with stripped executable extension and reads via ttunlov:io/embedded", async () => {
    await withTemporaryDirectory("ttunlov-cmd-compile-sidecar-", async (workDirectory) => {
      await createDirectory(join(workDirectory, "assets/nested"), { recursive: true });
      await Promise.all([
        writeText(join(workDirectory, "assets/greeting.txt"), "hello sidecar"),
        writeText(join(workDirectory, "assets/nested/info.json"), '{"sidecar":true}'),
      ]);

      const entryPath = join(workDirectory, "mod.ts");
      await writeText(
        entryPath,
        [
          'import { exists, readDirectory, readText, stat } from "ttunlov:io/embedded";',
          'const greeting = await readText("greeting.txt");',
          'const jsonText = await readText("nested/info.json");',
          'const hasGreeting = await exists("greeting.txt");',
          'const metadata = await stat("greeting.txt");',
          "const rootEntries: string[] = [];",
          "for await (const entry of readDirectory()) {",
          "  rootEntries.push(`${entry.name}:${entry.kind}`);",
          "}",
          "console.log(",
          '  [greeting, jsonText, String(hasGreeting), String(metadata.sizeBytes), rootEntries.join(",")].join("|"),',
          ");",
        ].join("\n"),
      );

      const outputBinary = join(workDirectory, "demo.bin");
      const sidecarArchive = join(workDirectory, "demo.vfsar");
      const sidecarMap = join(workDirectory, "demo.js.map");
      const compileOutput = await runTtunlov([
        "compile",
        "--no-cache",
        "--release",
        "--embed-directory",
        join(workDirectory, "assets"),
        "--embed-as-sidecar",
        "--output",
        outputBinary,
        entryPath,
      ]);
      expect(compileOutput.success).toBe(true);
      expect(await isFile(outputBinary)).toBe(true);
      expect(await isFile(sidecarArchive)).toBe(true);
      expect(await isFile(sidecarMap)).toBe(true);
      expect(await exists(`${outputBinary}.vfsar`)).toBe(false);
      expect(await exists(`${outputBinary}.js.map`)).toBe(false);

      const executionOutput = await exec(outputBinary);
      expect(executionOutput.success).toBe(true);
      expect(executionOutput.stdoutText().trim()).toBe(
        'hello sidecar|{"sidecar":true}|true|13|greeting.txt:file,nested:directory',
      );

      const missingEmbedDir = await runTtunlov([
        "compile",
        "--embed-as-sidecar",
        "--output",
        join(workDirectory, "invalid.bin"),
        entryPath,
      ]);
      expect(missingEmbedDir.success).toBe(false);
    });
  });
});
