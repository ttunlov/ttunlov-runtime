import { expect } from "ttunlov:test/expect";
import { describe, test } from "ttunlov:test/runner";
import { createStyler } from "ttunlov:text/ansi";
import { formatAlignedRows } from "ttunlov:text/format";

describe("formatAlignedRows", () => {
  test("returns empty string for empty rows", () => {
    expect(formatAlignedRows([])).toBe("");
  });

  test("aligns two-column rows with default indent 0 and gap 2", () => {
    const formatted = formatAlignedRows([
      ["--help", "Print help"],
      ["--version", "Print version"],
    ]);
    expect(formatted).toBe("--help     Print help\n--version  Print version");
  });

  test("applies custom indent and gap and clamps negative values to 0", () => {
    expect(
      formatAlignedRows(
        [
          ["a", "one"],
          ["bbb", "two"],
        ],
        { indent: 2, gap: 3 },
      ),
    ).toBe("  a     one\n  bbb   two");

    expect(
      formatAlignedRows(
        [
          ["a", "b"],
          ["cc", "d"],
        ],
        { indent: -4, gap: -2 },
      ),
    ).toBe("a b\nccd");
  });

  test("measures visible widths ignoring ANSI escape sequences", () => {
    const styler = createStyler({ enabled: true });
    const coloredShort = styler.cyan("-h");
    const formatted = formatAlignedRows([
      [coloredShort, "Short"],
      ["--help", "Long"],
    ]);
    expect(formatted).toBe(`${coloredShort}      Short\n--help  Long`);
  });

  test("handles empty rows, jagged columns, and trims trailing whitespace", () => {
    const formatted = formatAlignedRows([["only"], [], ["first", "second", "third"]]);
    expect(formatted).toBe("only\n\nfirst  second  third");
  });
});
