/**
 * In-process tests for `ttunlov:toolchain/compiling`.
 */
import { assertArray, assertIsError, assertRejects, assertThrows } from "ttunlov:test/asserts";
import { expect } from "ttunlov:test/expect";
import { describe, test } from "ttunlov:test/runner";
import { CompileError, createCompiler } from "ttunlov:toolchain/compiling";
import { createSourceMapBuilder } from "ttunlov:toolchain/sourcemap";

describe("CompileError", () => {
  test("preserves Error inheritance, name, message, code, and cause", () => {
    const cause = new Error("shift failure");
    const error = new CompileError("compile failed", { code: "SourceMapError", cause });

    assertIsError(error, Error);
    assertIsError(error, CompileError);
    expect(error.name).toBe("CompileError");
    expect(error.message).toBe("compile failed");
    expect(error.code).toBe("SourceMapError");
    expect(error.cause).toBe(cause);
  });
});

describe("createCompiler validation", () => {
  test("exposes bound defaults and explicit configuration flags", () => {
    const defaultCompiler = createCompiler({ projectID: "com.example.demo" });
    expect(defaultCompiler.projectID).toBe("com.example.demo");
    expect(defaultCompiler.release).toBe(false);
    expect(defaultCompiler.dynamicUnit).toBe(false);
    expect(defaultCompiler.embeddedArchivePath).toBeUndefined();

    const releaseCompiler = createCompiler({
      projectID: "com.example.release",
      release: true,
      dynamicUnit: true,
      embeddedArchivePath: "build/assets.vfsar",
    });
    expect(releaseCompiler.release).toBe(true);
    expect(releaseCompiler.dynamicUnit).toBe(true);
    expect(releaseCompiler.embeddedArchivePath).toBe("build/assets.vfsar");
  });

  test("throws TypeError on invalid factory options", () => {
    assertThrows(() => createCompiler({ projectID: "" }), TypeError);
    assertThrows(() => createCompiler({ projectID: "   " }), TypeError);
    assertThrows(
      () => createCompiler({ projectID: "com.example.app", embeddedArchivePath: "   " }),
      TypeError,
    );
  });

  test("rejects with TypeError on invalid compile input fields", async () => {
    const compiler = createCompiler({ projectID: "com.example.app" });

    // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- intentional invalid-type input for runtime validation test
    await assertRejects(() => compiler.compile({ code: 123 as unknown as string }), TypeError);
    await assertRejects(
      // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- intentional invalid-type input for runtime validation test
      () => compiler.compile({ code: "", workers: "bad" as unknown as readonly string[] }),
      TypeError,
    );
    await assertRejects(
      // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- intentional invalid-type input for runtime validation test
      () => compiler.compile({ code: "", usedModules: "bad" as unknown as readonly string[] }),
      TypeError,
    );
  });
});

describe("Compiler.compile", () => {
  test("prepares minimal JavaScript into Static Hermes output and app_config.c", async () => {
    const sourceMapBuilder = createSourceMapBuilder({ file: "bundle.js" });
    sourceMapBuilder.addMapping({
      generatedLine: 1,
      generatedColumn: 1,
      source: "src/mod.ts",
      originalLine: 1,
      originalColumn: 1,
      name: "start",
    });

    const compiler = createCompiler({ projectID: "com.example.minimal" });
    const compiled = await compiler.compile({
      code: 'console.log("hello");\n',
      usedModules: [],
      sourceMap: sourceMapBuilder.toString(),
    });

    expect(compiled.code).toContain("__boot");
    expect(compiled.appConfigC).toContain("com.example.minimal");
    assertArray(compiled.capabilities);
    expect(typeof compiled.needsToolchainBridge).toBe("boolean");
    expect(typeof compiled.isGUIApplication).toBe("boolean");
    expect(typeof compiled.sourceMap).toBe("string");
  });

  test("rejects with CompileError when embeddedArchivePath does not exist", async () => {
    const compiler = createCompiler({
      projectID: "com.example.missing-archive",
      embeddedArchivePath: "/nonexistent/ttunlov-assets.vfsar",
    });

    await assertRejects(() => compiler.compile({ code: 'console.log("ok");\n' }), CompileError);
  });
});
