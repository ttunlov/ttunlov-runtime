import { expect } from "ttunlov:test/expect";
import { describe, test } from "ttunlov:test/runner";
import {
  createLineSplitter,
  createLineStream,
  dedentLines,
  detectIndentation,
  detectLineEnding,
  indentLines,
  LINE_ENDING,
  normalizeLineEndings,
  resolveLineColumn,
  splitLines,
  stripByteOrderMark,
} from "ttunlov:text/lines";

describe("ttunlov:text/lines", () => {
  test("detectLineEnding, normalizeLineEndings, and stripByteOrderMark", () => {
    expect(detectLineEnding("a\r\nb")).toBe(LINE_ENDING.CRLF);
    expect(detectLineEnding("a\nb")).toBe(LINE_ENDING.LF);
    expect(detectLineEnding("single")).toBeNull();

    expect(normalizeLineEndings("a\r\nb\rc\n")).toBe("a\nb\nc\n");
    expect(normalizeLineEndings("a\nb\rc", LINE_ENDING.CRLF)).toBe("a\r\nb\r\nc");

    expect(stripByteOrderMark("\uFEFFhello")).toBe("hello");
    expect(stripByteOrderMark("hello")).toBe("hello");
  });

  test("splitLines and resolveLineColumn handle LF, CRLF, and CR", () => {
    expect(splitLines("")).toEqual([]);
    expect(splitLines("a\r\nb\rc\n")).toEqual(["a", "b", "c"]);
    expect(splitLines("a\r\nb\rc", { preserveLineEndings: true })).toEqual(["a\r\n", "b\r", "c"]);

    expect(resolveLineColumn("ab\ncd\r\nef", 0)).toEqual({ line: 1, column: 1 });
    expect(resolveLineColumn("ab\ncd\r\nef", 4)).toEqual({ line: 2, column: 2 });
    expect(resolveLineColumn("ab\ncd\r\nef", 8)).toEqual({ line: 3, column: 2 });
  });

  test("createLineSplitter and createLineStream handle CRLF split across chunk boundaries", async () => {
    const pushedLines: string[] = [];
    const splitter = createLineSplitter((line) => {
      pushedLines.push(line);
    });
    for (const chunk of ["first\r", "\nsecond\nthird"]) {
      splitter.push(chunk);
    }
    splitter.finish();
    expect(pushedLines).toEqual(["first", "second", "third"]);

    const sourceStream = new ReadableStream<string>({
      start(controller) {
        controller.enqueue("alpha\r");
        controller.enqueue("\nbeta\r");
        controller.enqueue("gamma");
        controller.close();
      },
    });
    const streamedLines: string[] = [];
    for await (const line of sourceStream.pipeThrough(createLineStream())) {
      streamedLines.push(line);
    }
    expect(streamedLines).toEqual(["alpha", "beta", "gamma"]);
  });

  test("detectIndentation, indentLines, and dedentLines", () => {
    expect(detectIndentation("a\nb")).toBeNull();
    expect(detectIndentation("fn main() {\n  let x = 1;\n    let y = 2;\n}")).toBe("  ");
    expect(detectIndentation("fn main() {\n    let x = 1;\n}")).toBe("    ");
    expect(detectIndentation("a\n\tb\n\t\tc")).toBe("\t");

    expect(indentLines("a\nb\n\nc", "  ")).toBe("  a\n  b\n\n  c");
    expect(indentLines("a\nb\n\nc", "  ", { indentFirstLine: false, indentBlankLines: true })).toBe(
      "a\n  b\n  \n  c",
    );

    expect(dedentLines("    a\n      b\n\n    c")).toBe("a\n  b\n\nc");
    expect(dedentLines("  a\n    b", { indentation: "  " })).toBe("a\n  b");
    expect(indentLines("a\r\n\r\nb", "  ")).toBe("  a\r\n\r\n  b");
    expect(dedentLines("  a\r\n\r\n  b")).toBe("a\r\n\r\nb");
  });
});
