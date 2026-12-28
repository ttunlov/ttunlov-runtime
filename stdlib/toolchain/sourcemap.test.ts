/**
 * In-process tests for `ttunlov:toolchain/sourcemap`.
 */
import type { RawSourceMap, SourceMapping } from "ttunlov:toolchain/sourcemap";
import { assertThrows, expect } from "ttunlov:test/expect";
import { describe, test } from "ttunlov:test/runner";
import {
  chain,
  createSourceMapBuilder,
  parse,
  shift,
  SourceMapError,
  symbolicateStackTrace,
} from "ttunlov:toolchain/sourcemap";

describe("SourceMapError", () => {
  test("preserves Error inheritance, name, message, and cause", () => {
    const cause = new Error("root failure");
    const error = new SourceMapError("decode failed", { cause });

    expect(error instanceof Error).toBe(true);
    expect(error instanceof SourceMapError).toBe(true);
    expect(error.name).toBe("SourceMapError");
    expect(error.message).toBe("decode failed");
    expect(error.cause).toBe(cause);
  });
});

describe("parse", () => {
  test("parses from RawSourceMap object, JSON string, and UTF-8 bytes", () => {
    const rawMap: RawSourceMap = {
      version: 3,
      file: "bundle.js",
      sourceRoot: "src",
      sources: ["main.ts"],
      sourcesContent: ["export function run() {}\n"],
      names: ["run"],
      mappings: "AAAAA",
    };

    const fromObject = parse(rawMap);
    const fromString = parse(JSON.stringify(rawMap));
    const fromBytes = parse(new TextEncoder().encode(JSON.stringify(rawMap)));

    for (const sourceMap of [fromObject, fromString, fromBytes]) {
      expect(sourceMap.version).toBe(3);
      expect(sourceMap.file).toBe("bundle.js");
      expect(sourceMap.sourceRoot).toBe("src");
      expect(sourceMap.sources).toEqual(["main.ts"]);
      expect(sourceMap.names).toEqual(["run"]);
      expect(sourceMap.lookup(1, 1)).toEqual({
        source: "src/main.ts",
        line: 1,
        column: 1,
        name: "run",
      });
      expect(sourceMap.sourceContentFor("main.ts")).toBe("export function run() {}\n");
      expect(sourceMap.sourceContentFor("src/main.ts")).toBe("export function run() {}\n");
      expect(sourceMap.sourceContentFor("missing.ts")).toBeNull();
    }
  });

  test("does not prepend sourceRoot to absolute paths or URLs", () => {
    const rawMap: RawSourceMap = {
      version: 3,
      sourceRoot: "https://example.com/src/",
      sources: [
        "relative.ts",
        "/absolute/path.ts",
        "http://other.example/a.ts",
        "https://other.example/b.ts",
        "file:///local/c.ts",
        null,
      ],
      names: [],
      mappings: "AAAA;ACAA;ACAA;ACAA;ACAA;ACAA",
    };

    const sourceMap = parse(rawMap);
    expect(sourceMap.lookup(1, 1)?.source).toBe("https://example.com/src/relative.ts");
    expect(sourceMap.lookup(2, 1)?.source).toBe("/absolute/path.ts");
    expect(sourceMap.lookup(3, 1)?.source).toBe("http://other.example/a.ts");
    expect(sourceMap.lookup(4, 1)?.source).toBe("https://other.example/b.ts");
    expect(sourceMap.lookup(5, 1)?.source).toBe("file:///local/c.ts");
    expect(sourceMap.lookup(6, 1)).toBeNull();
  });

  test("handles empty mappings and invalid lookup coordinates", () => {
    const sourceMap = parse({
      version: 3,
      sources: [],
      names: [],
      mappings: "",
    });

    expect(sourceMap.lookup(1, 1)).toBeNull();
    expect(sourceMap.lookup(0, 1)).toBeNull();
    expect(sourceMap.lookup(1, 0)).toBeNull();
    expect(sourceMap.lookup(-1, 1)).toBeNull();
    expect(sourceMap.lookup(1.5, 1)).toBeNull();
    expect(Array.from(sourceMap.mappings())).toEqual([]);
  });

  test("rejects malformed inputs and invalid Source Map v3 schemas", () => {
    assertThrows(() => parse("{not json"), SourceMapError);
    assertThrows(() => parse(new Uint8Array([0xff, 0xfe])), SourceMapError);
    assertThrows(() => parse("[]"), SourceMapError);
    assertThrows(() => parse("null"), SourceMapError);
    assertThrows(() => parse('{"version": 2, "sources": [], "mappings": ""}'), SourceMapError);
    assertThrows(() => parse('{"version": 3, "sources": "bad", "mappings": ""}'), SourceMapError);
    assertThrows(() => parse('{"version": 3, "sources": [], "mappings": 123}'), SourceMapError);
    assertThrows(
      () => parse('{"version": 3, "sources": [], "names": "bad", "mappings": ""}'),
      SourceMapError,
    );
    assertThrows(
      () => parse('{"version": 3, "sources": [], "file": 42, "mappings": ""}'),
      SourceMapError,
    );
    assertThrows(
      () => parse('{"version": 3, "sources": [], "sourceRoot": 42, "mappings": ""}'),
      SourceMapError,
    );
    assertThrows(
      () => parse('{"version": 3, "sources": [], "sourcesContent": "bad", "mappings": ""}'),
      SourceMapError,
    );
    assertThrows(() => parse('{"version": 3, "sources": [123], "mappings": ""}'), SourceMapError);
    assertThrows(
      () => parse('{"version": 3, "sources": [], "names": [null], "mappings": ""}'),
      SourceMapError,
    );
  });

  test("rejects invalid VLQ encodings and out-of-bounds indices", () => {
    assertThrows(
      () => parse({ version: 3, sources: ["a.ts"], names: [], mappings: "!" }),
      SourceMapError,
    );
    assertThrows(
      () => parse({ version: 3, sources: ["a.ts"], names: [], mappings: "g" }),
      SourceMapError,
    );
    assertThrows(
      () => parse({ version: 3, sources: ["a.ts"], names: [], mappings: "ACAA" }),
      SourceMapError,
    );
    assertThrows(
      () => parse({ version: 3, sources: ["a.ts"], names: [], mappings: "AAAAE" }),
      SourceMapError,
    );
    assertThrows(
      () => parse({ version: 3, sources: ["a.ts"], names: [], mappings: "AA" }),
      SourceMapError,
    );
  });
});

describe("createSourceMapBuilder", () => {
  test("round-trips mappings, greatest-lower-bound lookups, unmapped segments, and sourcesContent", () => {
    const builder = createSourceMapBuilder({ file: "out.js", sourceRoot: "src" });
    builder.addMapping({
      generatedLine: 1,
      generatedColumn: 10,
      source: "math.ts",
      originalLine: 5,
      originalColumn: 3,
      name: "add",
    });
    builder.addMapping({
      generatedLine: 1,
      generatedColumn: 1,
      source: "math.ts",
      originalLine: 1,
      originalColumn: 1,
    });
    builder.addMapping({
      generatedLine: 1,
      generatedColumn: 20,
    });
    builder.addMapping({
      generatedLine: 3,
      generatedColumn: 5,
      source: "entry.ts",
      originalLine: 12,
      originalColumn: 8,
      name: "main",
    });
    builder.setSourceContent("math.ts", "export const add = (a, b) => a + b;\n");
    builder.setSourceContent("entry.ts", null);

    const serialized = builder.toString();
    const raw = builder.toRawSourceMap();
    expect(JSON.parse(serialized)).toEqual(raw);

    const sourceMap = builder.toSourceMap();
    expect(sourceMap.lookup(1, 1)).toEqual({ source: "src/math.ts", line: 1, column: 1 });
    expect(sourceMap.lookup(1, 5)).toEqual({ source: "src/math.ts", line: 1, column: 1 });
    expect(sourceMap.lookup(1, 10)).toEqual({
      source: "src/math.ts",
      line: 5,
      column: 3,
      name: "add",
    });
    expect(sourceMap.lookup(1, 15)).toEqual({
      source: "src/math.ts",
      line: 5,
      column: 3,
      name: "add",
    });
    expect(sourceMap.lookup(1, 20)).toBeNull();
    expect(sourceMap.lookup(2, 1)).toBeNull();
    expect(sourceMap.lookup(3, 4)).toBeNull();
    expect(sourceMap.lookup(3, 5)).toEqual({
      source: "src/entry.ts",
      line: 12,
      column: 8,
      name: "main",
    });
    expect(sourceMap.sourceContentFor("math.ts")).toBe("export const add = (a, b) => a + b;\n");
    expect(sourceMap.sourceContentFor("entry.ts")).toBeNull();

    const iteratedMappings: readonly SourceMapping[] = Array.from(sourceMap.mappings());
    expect(iteratedMappings.length).toBe(4);
    expect(iteratedMappings[0]?.generatedColumn).toBe(1);
    expect(iteratedMappings[1]?.generatedColumn).toBe(10);
    expect(iteratedMappings[2]?.source).toBeUndefined();
    expect(iteratedMappings[3]?.generatedLine).toBe(3);
  });

  test("validates line and column arguments in addMapping", () => {
    const builder = createSourceMapBuilder();
    assertThrows(
      () => builder.addMapping({ generatedLine: 0, generatedColumn: 1 }),
      SourceMapError,
    );
    assertThrows(
      () => builder.addMapping({ generatedLine: 1, generatedColumn: 0 }),
      SourceMapError,
    );
    assertThrows(
      () =>
        builder.addMapping({
          generatedLine: 1,
          generatedColumn: 1,
          source: "a.ts",
          originalColumn: 1,
        }),
      SourceMapError,
    );
    assertThrows(
      () =>
        builder.addMapping({
          generatedLine: 1,
          generatedColumn: 1,
          source: "a.ts",
          originalLine: 1,
        }),
      SourceMapError,
    );
  });
});

describe("chain", () => {
  test("composes intermediate maps, caches resolver calls, and preserves unmapped entries", () => {
    const upstreamBuilder = createSourceMapBuilder({ file: "compiled.js" });
    upstreamBuilder.addMapping({
      generatedLine: 1,
      generatedColumn: 1,
      source: "src/original.ts",
      originalLine: 10,
      originalColumn: 4,
      name: "originalFunction",
    });
    upstreamBuilder.setSourceContent("src/original.ts", "export function originalFunction() {}\n");
    const upstreamMap = upstreamBuilder.toSourceMap();

    const downstreamBuilder = createSourceMapBuilder({ file: "bundle.js" });
    downstreamBuilder.addMapping({
      generatedLine: 5,
      generatedColumn: 1,
      source: "compiled.js",
      originalLine: 1,
      originalColumn: 1,
    });
    downstreamBuilder.addMapping({
      generatedLine: 6,
      generatedColumn: 1,
      source: "compiled.js",
      originalLine: 1,
      originalColumn: 1,
    });
    downstreamBuilder.addMapping({
      generatedLine: 7,
      generatedColumn: 1,
      source: "vendor.js",
      originalLine: 2,
      originalColumn: 3,
      name: "vendorCall",
    });
    downstreamBuilder.addMapping({
      generatedLine: 8,
      generatedColumn: 1,
    });
    downstreamBuilder.setSourceContent("vendor.js", "function vendorCall() {}\n");
    const downstreamMap = downstreamBuilder.toSourceMap();

    const resolvedSources: string[] = [];
    const composed = chain(downstreamMap, (source) => {
      resolvedSources.push(source);
      return source === "compiled.js" ? upstreamMap : null;
    });

    expect(resolvedSources).toEqual(["compiled.js", "vendor.js"]);
    expect(composed.file).toBe("bundle.js");
    expect(composed.lookup(5, 1)).toEqual({
      source: "src/original.ts",
      line: 10,
      column: 4,
      name: "originalFunction",
    });
    expect(composed.lookup(7, 1)).toEqual({
      source: "vendor.js",
      line: 2,
      column: 3,
      name: "vendorCall",
    });
    expect(composed.lookup(8, 1)).toBeNull();
    expect(composed.sourceContentFor("src/original.ts")).toBe(
      "export function originalFunction() {}\n",
    );
    expect(composed.sourceContentFor("vendor.js")).toBe("function vendorCall() {}\n");
  });
});

describe("shift", () => {
  test("shifts generated coordinates and preserves source contents", () => {
    const builder = createSourceMapBuilder({ file: "wrapped.js" });
    builder.addMapping({
      generatedLine: 1,
      generatedColumn: 1,
      source: "src/main.ts",
      originalLine: 3,
      originalColumn: 2,
      name: "boot",
    });
    builder.setSourceContent("src/main.ts", "export function boot() {}\n");
    const originalMap = builder.toSourceMap();

    const shifted = shift(originalMap, 2, 4);
    expect(shifted.file).toBe("wrapped.js");
    expect(shifted.lookup(1, 1)).toBeNull();
    expect(shifted.lookup(3, 5)).toEqual({
      source: "src/main.ts",
      line: 3,
      column: 2,
      name: "boot",
    });
    expect(shifted.sourceContentFor("src/main.ts")).toBe("export function boot() {}\n");

    const shiftedBack = shift(shifted, -2, -4);
    expect(shiftedBack.lookup(1, 1)).toEqual({
      source: "src/main.ts",
      line: 3,
      column: 2,
      name: "boot",
    });
  });

  test("rejects non-integer offsets and out-of-range shifts", () => {
    const builder = createSourceMapBuilder();
    builder.addMapping({
      generatedLine: 1,
      generatedColumn: 1,
      source: "src/main.ts",
      originalLine: 1,
      originalColumn: 1,
    });
    const sourceMap = builder.toSourceMap();

    assertThrows(() => shift(sourceMap, 1.5), SourceMapError);
    assertThrows(() => shift(sourceMap, 0, 0.5), SourceMapError);
    assertThrows(() => shift(sourceMap, -1, 0), SourceMapError);
    assertThrows(() => shift(sourceMap, 0, -1), SourceMapError);
  });
});

describe("symbolicateStackTrace", () => {
  test("rewrites mapped frames and preserves headers, native frames, and unmapped lines", () => {
    const builder = createSourceMapBuilder({ file: "bundle.js" });
    builder.addMapping({
      generatedLine: 1,
      generatedColumn: 1,
      source: "src/app.ts",
      originalLine: 12,
      originalColumn: 5,
      name: "explode",
    });
    builder.addMapping({
      generatedLine: 2,
      generatedColumn: 1,
      source: "src/app.ts",
      originalLine: 20,
      originalColumn: 3,
    });
    const sourceMap = builder.toSourceMap();

    const rawStack = [
      "Error: boom",
      "    at ?anon_0_ (bundle.js:1:1)",
      "    at namedCaller (bundle.js:2:1)",
      "    at anonymous (bundle.js:2:1)",
      "    at bundle.js:1:1",
      "    at Array.forEach (native)",
      "    at missing (bundle.js:99:1)",
      "",
    ].join("\n");

    const expectedStack = [
      "Error: boom",
      "    at explode (src/app.ts:12:5)",
      "    at namedCaller (src/app.ts:20:3)",
      "    at <anonymous> (src/app.ts:20:3)",
      "    at explode (src/app.ts:12:5)",
      "    at Array.forEach (native)",
      "    at missing (bundle.js:99:1)",
      "",
    ].join("\n");

    expect(sourceMap.symbolicateStackTrace(rawStack)).toBe(expectedStack);
    expect(symbolicateStackTrace(rawStack, sourceMap)).toBe(expectedStack);
    expect(symbolicateStackTrace(rawStack, builder.toString())).toBe(expectedStack);
    expect(symbolicateStackTrace("", sourceMap)).toBe("");
  });

  test("rejects unparseable raw source map input", () => {
    assertThrows(() => symbolicateStackTrace("Error: fail\n", "not json"), SourceMapError);
  });
});
