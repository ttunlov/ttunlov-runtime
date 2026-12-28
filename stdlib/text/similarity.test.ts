import { expect } from "ttunlov:test/expect";
import { describe, test } from "ttunlov:test/runner";
import { computeLevenshteinDistance, findClosestMatch } from "ttunlov:text/similarity";

describe("computeLevenshteinDistance", () => {
  test("computes expected distances for identical, empty, and edited strings", () => {
    expect(computeLevenshteinDistance("", "")).toBe(0);
    expect(computeLevenshteinDistance("same", "same")).toBe(0);
    expect(computeLevenshteinDistance("", "abc")).toBe(3);
    expect(computeLevenshteinDistance("abc", "")).toBe(3);
    expect(computeLevenshteinDistance("kitten", "sitting")).toBe(3);
    expect(computeLevenshteinDistance("--prot", "--port")).toBe(2);
    expect(computeLevenshteinDistance("color", "colour")).toBe(1);
  });
});

describe("findClosestMatch", () => {
  test("returns closest candidate within default distance and length bound", () => {
    const flags = ["--port", "--host", "--verbose"];
    expect(findClosestMatch("--prot", flags)).toBe("--port");
    expect(findClosestMatch("--verbos", flags)).toBe("--verbose");
    expect(findClosestMatch("xyzzy", flags)).toBeUndefined();
    expect(findClosestMatch("--port", [])).toBeUndefined();
  });

  test("honors caseSensitive and maximumDistance options", () => {
    expect(findClosestMatch("HELP", ["help", "version"])).toBe("help");
    expect(findClosestMatch("HELP", ["help", "version"], { caseSensitive: true })).toBeUndefined();
    expect(findClosestMatch("helo", ["help"], { maximumDistance: 1 })).toBe("help");
    expect(findClosestMatch("hxxx", ["help"], { maximumDistance: 1 })).toBeUndefined();
  });

  test("applies length bound of max(2, floor(length / 2))", () => {
    expect(findClosestMatch("ab", ["cd"], { maximumDistance: 5 })).toBe("cd");
    expect(findClosestMatch("abc", ["xyz"], { maximumDistance: 5 })).toBeUndefined();
  });
});
