/**
 * Tests for `ttunlov:platform/text` line-ending constants, detection, and normalization helpers.
 */
import { getOperatingSystem, OPERATING_SYSTEM } from "ttunlov:platform/operating-system";
import { detectLineEnding, EOL, LINE_ENDING, normalizeLineEndings } from "ttunlov:platform/text";
import { expect } from "ttunlov:test/expect";
import { describe, test } from "ttunlov:test/runner";

describe("ttunlov:platform/text", () => {
  test("LINE_ENDING and EOL match host platform conventions", () => {
    expect(LINE_ENDING.LF).toBe("\n");
    expect(LINE_ENDING.CRLF).toBe("\r\n");

    const expectedEOL =
      getOperatingSystem() === OPERATING_SYSTEM.windows ? LINE_ENDING.CRLF : LINE_ENDING.LF;
    expect(EOL).toBe(expectedEOL);
  });

  test("detectLineEnding finds the first LF or CRLF sequence", () => {
    expect(detectLineEnding("")).toBeNull();
    expect(detectLineEnding("single line without newline")).toBeNull();
    expect(detectLineEnding("carriage\ronly")).toBeNull();
    expect(detectLineEnding("first\nsecond\r\nthird")).toBe(LINE_ENDING.LF);
    expect(detectLineEnding("first\r\nsecond\nthird")).toBe(LINE_ENDING.CRLF);
    expect(detectLineEnding("\nleading")).toBe(LINE_ENDING.LF);
    expect(detectLineEnding("\r\nleading")).toBe(LINE_ENDING.CRLF);
  });

  test("normalizeLineEndings converts mixed endings to target or host EOL", () => {
    const mixedInput = "alpha\r\nbeta\rgamma\ndelta";
    expect(normalizeLineEndings(mixedInput, LINE_ENDING.LF)).toBe("alpha\nbeta\ngamma\ndelta");
    expect(normalizeLineEndings(mixedInput, LINE_ENDING.CRLF)).toBe(
      "alpha\r\nbeta\r\ngamma\r\ndelta",
    );
    expect(normalizeLineEndings(mixedInput)).toBe(`alpha${EOL}beta${EOL}gamma${EOL}delta`);
    expect(normalizeLineEndings("no breaks")).toBe("no breaks");
    expect(normalizeLineEndings("")).toBe("");
  });
});
