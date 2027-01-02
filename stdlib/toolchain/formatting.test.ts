/**
 * In-process tests for `ttunlov:toolchain/formatting`.
 */
import type { FormatLanguage } from "ttunlov:toolchain/formatting";
import { assertThrows } from "ttunlov:test/asserts";
import { expect } from "ttunlov:test/expect";
import { describe, test } from "ttunlov:test/runner";
import { check, format, FormatError, isFormatLanguage } from "ttunlov:toolchain/formatting";
import { LANGUAGES } from "ttunlov:toolchain/languages";

describe("FormatError", () => {
  test("preserves Error inheritance, name, message, and cause", () => {
    const cause = new SyntaxError("unexpected token");
    const error = new FormatError("formatting failed", { cause });

    expect(error instanceof Error).toBe(true);
    expect(error instanceof FormatError).toBe(true);
    expect(error.name).toBe("FormatError");
    expect(error.message).toBe("formatting failed");
    expect(error.cause).toBe(cause);
  });
});

describe("isFormatLanguage", () => {
  test("accepts every supported FormatLanguage and rejects svelte", () => {
    const supported: readonly FormatLanguage[] = [
      LANGUAGES.javascript,
      LANGUAGES.jsx,
      LANGUAGES.typescript,
      LANGUAGES.tsx,
      LANGUAGES.css,
      LANGUAGES.scss,
      LANGUAGES.less,
      LANGUAGES.json,
      LANGUAGES.jsonc,
      LANGUAGES.json5,
      LANGUAGES.toml,
    ];

    for (const language of supported) {
      expect(isFormatLanguage(language)).toBe(true);
    }
    expect(isFormatLanguage(LANGUAGES.svelte)).toBe(false);
  });
});

describe("format and check", () => {
  test("formats TypeScript, JavaScript, JSX, and TSX", () => {
    const formattedTypeScript = format("const   x:number=1", LANGUAGES.typescript);
    expect(formattedTypeScript).toBe("const x: number = 1;\n");
    expect(check(formattedTypeScript, LANGUAGES.typescript)).toBe(true);
    expect(check("const   x:number=1", LANGUAGES.typescript)).toBe(false);

    const formattedJavaScript = format(
      "export function add(a,b){return a+b}",
      LANGUAGES.javascript,
    );
    expect(check(formattedJavaScript, LANGUAGES.javascript)).toBe(true);

    const formattedJSX = format("export const el=<div>{  name }</div>", LANGUAGES.jsx);
    expect(check(formattedJSX, LANGUAGES.jsx)).toBe(true);

    const formattedTSX = format(
      "export const el=(props:{name:string})=><span>{props.name}</span>",
      LANGUAGES.tsx,
    );
    expect(check(formattedTSX, LANGUAGES.tsx)).toBe(true);
  });

  test("formats CSS, SCSS, and Less", () => {
    const formattedCSS = format("body{color:red;margin:0}", LANGUAGES.css);
    expect(check(formattedCSS, LANGUAGES.css)).toBe(true);

    const formattedSCSS = format("$accent:#09f;.button{color:$accent;}", LANGUAGES.scss);
    expect(check(formattedSCSS, LANGUAGES.scss)).toBe(true);

    const formattedLess = format("@accent:#09f;.button{color:@accent;}", LANGUAGES.less);
    expect(check(formattedLess, LANGUAGES.less)).toBe(true);
  });

  test("formats JSON, JSONC, JSON5, and TOML", () => {
    const formattedJSON = format('{"a":1,"b":[2,3]}', LANGUAGES.json);
    expect(check(formattedJSON, LANGUAGES.json)).toBe(true);

    const formattedJSONC = format('{/* comment */\n"a":1}', LANGUAGES.jsonc);
    expect(check(formattedJSONC, LANGUAGES.jsonc)).toBe(true);

    const formattedJSON5 = format("{a:1,b:'hello',}", LANGUAGES.json5);
    expect(check(formattedJSON5, LANGUAGES.json5)).toBe(true);

    const formattedTOML = format('[package]\nname="demo"\n', LANGUAGES.toml);
    expect(check(formattedTOML, LANGUAGES.toml)).toBe(true);
  });

  test("throws FormatError on syntax errors", () => {
    assertThrows(() => format("const = ;", LANGUAGES.typescript), FormatError);
    assertThrows(() => check("const = ;", LANGUAGES.typescript), FormatError);
  });

  test("throws TypeError on unsupported languages", () => {
    assertThrows(
      // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- intentional invalid-type input for runtime validation test
      () => format("<div></div>", LANGUAGES.svelte as unknown as FormatLanguage),
      TypeError,
    );
  });
});
