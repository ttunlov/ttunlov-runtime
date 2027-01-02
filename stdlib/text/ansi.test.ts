import { assertThrows } from "ttunlov:test/asserts";
import { expect } from "ttunlov:test/expect";
import { describe, test } from "ttunlov:test/runner";
import {
  ANSI_COLOR,
  bgBlack,
  bgBlue,
  bgBrightBlack,
  bgBrightBlue,
  bgBrightCyan,
  bgBrightGreen,
  bgBrightMagenta,
  bgBrightRed,
  bgBrightWhite,
  bgBrightYellow,
  bgColor256,
  bgCyan,
  bgGreen,
  bgMagenta,
  bgRed,
  bgRGB,
  bgWhite,
  bgYellow,
  black,
  blue,
  bold,
  brightBlack,
  brightBlue,
  brightCyan,
  brightGreen,
  brightMagenta,
  brightRed,
  brightWhite,
  brightYellow,
  color256,
  createStyler,
  cyan,
  dim,
  green,
  hasANSI,
  hyperlink,
  inverse,
  italic,
  magenta,
  red,
  rgb,
  strikethrough,
  strip,
  style,
  underline,
  white,
  yellow,
} from "ttunlov:text/ansi";

const ESCAPE = "\u001B";
const BELL = "\u0007";

describe("ANSI_COLOR", () => {
  test("exposes all 16 standard named color constants", () => {
    expect(Object.keys(ANSI_COLOR)).toHaveLength(16);
    expect(ANSI_COLOR.black).toBe("black");
    expect(ANSI_COLOR.red).toBe("red");
    expect(ANSI_COLOR.green).toBe("green");
    expect(ANSI_COLOR.yellow).toBe("yellow");
    expect(ANSI_COLOR.blue).toBe("blue");
    expect(ANSI_COLOR.magenta).toBe("magenta");
    expect(ANSI_COLOR.cyan).toBe("cyan");
    expect(ANSI_COLOR.white).toBe("white");
    expect(ANSI_COLOR.brightBlack).toBe("brightBlack");
    expect(ANSI_COLOR.brightRed).toBe("brightRed");
    expect(ANSI_COLOR.brightGreen).toBe("brightGreen");
    expect(ANSI_COLOR.brightYellow).toBe("brightYellow");
    expect(ANSI_COLOR.brightBlue).toBe("brightBlue");
    expect(ANSI_COLOR.brightMagenta).toBe("brightMagenta");
    expect(ANSI_COLOR.brightCyan).toBe("brightCyan");
    expect(ANSI_COLOR.brightWhite).toBe("brightWhite");
  });
});

describe("createStyler (enabled)", () => {
  const styler = createStyler({ enabled: true });

  test("reports enabled as true", () => {
    expect(styler.enabled).toBe(true);
  });

  test("applies SGR text decoration flags", () => {
    expect(styler.bold("hi")).toBe(`${ESCAPE}[1mhi${ESCAPE}[22m`);
    expect(styler.dim("hi")).toBe(`${ESCAPE}[2mhi${ESCAPE}[22m`);
    expect(styler.italic("hi")).toBe(`${ESCAPE}[3mhi${ESCAPE}[23m`);
    expect(styler.underline("hi")).toBe(`${ESCAPE}[4mhi${ESCAPE}[24m`);
    expect(styler.inverse("hi")).toBe(`${ESCAPE}[7mhi${ESCAPE}[27m`);
    expect(styler.strikethrough("hi")).toBe(`${ESCAPE}[9mhi${ESCAPE}[29m`);
  });

  test("applies all 16 foreground colors", () => {
    expect(styler.black("x")).toBe(`${ESCAPE}[30mx${ESCAPE}[39m`);
    expect(styler.red("x")).toBe(`${ESCAPE}[31mx${ESCAPE}[39m`);
    expect(styler.green("x")).toBe(`${ESCAPE}[32mx${ESCAPE}[39m`);
    expect(styler.yellow("x")).toBe(`${ESCAPE}[33mx${ESCAPE}[39m`);
    expect(styler.blue("x")).toBe(`${ESCAPE}[34mx${ESCAPE}[39m`);
    expect(styler.magenta("x")).toBe(`${ESCAPE}[35mx${ESCAPE}[39m`);
    expect(styler.cyan("x")).toBe(`${ESCAPE}[36mx${ESCAPE}[39m`);
    expect(styler.white("x")).toBe(`${ESCAPE}[37mx${ESCAPE}[39m`);
    expect(styler.brightBlack("x")).toBe(`${ESCAPE}[90mx${ESCAPE}[39m`);
    expect(styler.brightRed("x")).toBe(`${ESCAPE}[91mx${ESCAPE}[39m`);
    expect(styler.brightGreen("x")).toBe(`${ESCAPE}[92mx${ESCAPE}[39m`);
    expect(styler.brightYellow("x")).toBe(`${ESCAPE}[93mx${ESCAPE}[39m`);
    expect(styler.brightBlue("x")).toBe(`${ESCAPE}[94mx${ESCAPE}[39m`);
    expect(styler.brightMagenta("x")).toBe(`${ESCAPE}[95mx${ESCAPE}[39m`);
    expect(styler.brightCyan("x")).toBe(`${ESCAPE}[96mx${ESCAPE}[39m`);
    expect(styler.brightWhite("x")).toBe(`${ESCAPE}[97mx${ESCAPE}[39m`);
  });

  test("applies all 16 background colors", () => {
    expect(styler.bgBlack("x")).toBe(`${ESCAPE}[40mx${ESCAPE}[49m`);
    expect(styler.bgRed("x")).toBe(`${ESCAPE}[41mx${ESCAPE}[49m`);
    expect(styler.bgGreen("x")).toBe(`${ESCAPE}[42mx${ESCAPE}[49m`);
    expect(styler.bgYellow("x")).toBe(`${ESCAPE}[43mx${ESCAPE}[49m`);
    expect(styler.bgBlue("x")).toBe(`${ESCAPE}[44mx${ESCAPE}[49m`);
    expect(styler.bgMagenta("x")).toBe(`${ESCAPE}[45mx${ESCAPE}[49m`);
    expect(styler.bgCyan("x")).toBe(`${ESCAPE}[46mx${ESCAPE}[49m`);
    expect(styler.bgWhite("x")).toBe(`${ESCAPE}[47mx${ESCAPE}[49m`);
    expect(styler.bgBrightBlack("x")).toBe(`${ESCAPE}[100mx${ESCAPE}[49m`);
    expect(styler.bgBrightRed("x")).toBe(`${ESCAPE}[101mx${ESCAPE}[49m`);
    expect(styler.bgBrightGreen("x")).toBe(`${ESCAPE}[102mx${ESCAPE}[49m`);
    expect(styler.bgBrightYellow("x")).toBe(`${ESCAPE}[103mx${ESCAPE}[49m`);
    expect(styler.bgBrightBlue("x")).toBe(`${ESCAPE}[104mx${ESCAPE}[49m`);
    expect(styler.bgBrightMagenta("x")).toBe(`${ESCAPE}[105mx${ESCAPE}[49m`);
    expect(styler.bgBrightCyan("x")).toBe(`${ESCAPE}[106mx${ESCAPE}[49m`);
    expect(styler.bgBrightWhite("x")).toBe(`${ESCAPE}[107mx${ESCAPE}[49m`);
  });

  test("applies 24-bit RGB colors and clamps out-of-range or non-finite channels", () => {
    expect(styler.rgb("hi", { red: 10, green: 20, blue: 30 })).toBe(
      `${ESCAPE}[38;2;10;20;30mhi${ESCAPE}[39m`,
    );
    expect(styler.bgRGB("hi", { red: -5, green: 127.6, blue: 999 })).toBe(
      `${ESCAPE}[48;2;0;128;255mhi${ESCAPE}[49m`,
    );
    expect(styler.rgb("hi", { red: Number.NaN, green: Number.POSITIVE_INFINITY, blue: 0 })).toBe(
      `${ESCAPE}[38;2;0;0;0mhi${ESCAPE}[39m`,
    );
  });

  test("applies 8-bit 256-color palette indices and clamps bounds", () => {
    expect(styler.color256("hi", 208)).toBe(`${ESCAPE}[38;5;208mhi${ESCAPE}[39m`);
    expect(styler.bgColor256("hi", 24)).toBe(`${ESCAPE}[48;5;24mhi${ESCAPE}[49m`);
    expect(styler.color256("hi", -10)).toBe(`${ESCAPE}[38;5;0mhi${ESCAPE}[39m`);
    expect(styler.color256("hi", 300)).toBe(`${ESCAPE}[38;5;255mhi${ESCAPE}[39m`);
  });

  test("combines multiple styles and deduplicates bold/dim close code 22", () => {
    const combined = styler.style("alert", {
      foreground: "red",
      background: "yellow",
      isBold: true,
      isDim: true,
      isItalic: true,
      isUnderline: true,
    });
    expect(combined).toBe(
      `${ESCAPE}[31;43;1;2;3;4malert${ESCAPE}[24m${ESCAPE}[23m${ESCAPE}[22m${ESCAPE}[49m${ESCAPE}[39m`,
    );
  });

  test("restores outer foreground and bold/dim codes across nested resets", () => {
    const nestedColor = styler.red(`a ${styler.green("b")} c`);
    expect(nestedColor).toBe(`${ESCAPE}[31ma ${ESCAPE}[32mb${ESCAPE}[31m c${ESCAPE}[39m`);
    expect(strip(nestedColor)).toBe("a b c");

    const nestedBold = styler.bold(`a ${styler.dim("b")} c`);
    expect(nestedBold).toBe(`${ESCAPE}[1ma ${ESCAPE}[2mb${ESCAPE}[22m${ESCAPE}[1m c${ESCAPE}[22m`);
    expect(strip(nestedBold)).toBe("a b c");
  });

  test("returns empty string and empty options unchanged", () => {
    expect(styler.red("")).toBe("");
    expect(styler.style("plain", {})).toBe("plain");
    expect(styler.hyperlink("", "https://example.com")).toBe("");
  });

  test("throws RangeError for unknown color name and TypeError for invalid color type", () => {
    assertThrows(() => {
      // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- intentional invalid-type input for runtime validation test
      styler.style("x", { foreground: "purple" as "red" });
    }, RangeError);
    assertThrows(() => {
      // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- intentional invalid-type input for runtime validation test
      styler.style("x", { foreground: null as unknown as "red" });
    }, TypeError);
  });

  test("formats OSC-8 hyperlinks and strips control characters from URLs", () => {
    expect(styler.hyperlink("Docs", "https://example.com/docs")).toBe(
      `${ESCAPE}]8;;https://example.com/docs${BELL}Docs${ESCAPE}]8;;${BELL}`,
    );
    expect(styler.hyperlink("Docs", new URL("https://example.com/guide"))).toBe(
      `${ESCAPE}]8;;https://example.com/guide${BELL}Docs${ESCAPE}]8;;${BELL}`,
    );
    expect(styler.hyperlink("Safe", "https://example.com/\u0007evil\u001B")).toBe(
      `${ESCAPE}]8;;https://example.com/evil${BELL}Safe${ESCAPE}]8;;${BELL}`,
    );
  });
});

describe("createStyler (disabled)", () => {
  const plainStyler = createStyler({ enabled: false });

  test("returns input text unchanged without escape sequences", () => {
    expect(plainStyler.enabled).toBe(false);
    expect(plainStyler.bold("hello")).toBe("hello");
    expect(plainStyler.red("hello")).toBe("hello");
    expect(plainStyler.bgBlue("hello")).toBe("hello");
    expect(plainStyler.rgb("hello", { red: 1, green: 2, blue: 3 })).toBe("hello");
    expect(plainStyler.color256("hello", 42)).toBe("hello");
    expect(plainStyler.hyperlink("Docs", "https://example.com")).toBe("Docs");
  });
});

describe("strip and hasANSI", () => {
  const styler = createStyler({ enabled: true });

  test("detects and strips SGR sequences and OSC-8 hyperlinks", () => {
    const colored = styler.bold(styler.cyan("status"));
    expect(hasANSI(colored)).toBe(true);
    expect(strip(colored)).toBe("status");

    const linkedBell = styler.hyperlink("click", "https://example.com");
    expect(hasANSI(linkedBell)).toBe(true);
    expect(strip(linkedBell)).toBe("click");

    const linkedST = `${ESCAPE}]8;;https://example.com${ESCAPE}\\click${ESCAPE}]8;;${ESCAPE}\\`;
    expect(hasANSI(linkedST)).toBe(true);
    expect(strip(linkedST)).toBe("click");
  });

  test("reports false and leaves plain text unchanged", () => {
    expect(hasANSI("plain text")).toBe(false);
    expect(hasANSI("")).toBe(false);
    expect(strip("plain text")).toBe("plain text");
  });
});

describe("default exported helpers", () => {
  test("preserve visible text when stripped regardless of TTY detection", () => {
    const helpers = [
      bold,
      dim,
      italic,
      underline,
      inverse,
      strikethrough,
      black,
      red,
      green,
      yellow,
      blue,
      magenta,
      cyan,
      white,
      brightBlack,
      brightRed,
      brightGreen,
      brightYellow,
      brightBlue,
      brightMagenta,
      brightCyan,
      brightWhite,
      bgBlack,
      bgRed,
      bgGreen,
      bgYellow,
      bgBlue,
      bgMagenta,
      bgCyan,
      bgWhite,
      bgBrightBlack,
      bgBrightRed,
      bgBrightGreen,
      bgBrightYellow,
      bgBrightBlue,
      bgBrightMagenta,
      bgBrightCyan,
      bgBrightWhite,
    ];
    for (const helper of helpers) {
      expect(strip(helper("sample"))).toBe("sample");
    }
    expect(strip(style("sample", { foreground: "cyan", isBold: true }))).toBe("sample");
    expect(strip(hyperlink("Docs", "https://example.com"))).toBe("Docs");
    expect(strip(rgb("sample", { red: 100, green: 150, blue: 200 }))).toBe("sample");
    expect(strip(bgRGB("sample", { red: 10, green: 20, blue: 30 }))).toBe("sample");
    expect(strip(color256("sample", 208))).toBe("sample");
    expect(strip(bgColor256("sample", 24))).toBe("sample");
  });
});
