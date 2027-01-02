import { parse, stringify } from "ttunlov:serialize/json5";
import { isPlainRecord } from "ttunlov:shared/values";
import { assertThrows, expect } from "ttunlov:test/expect";
import { describe, test } from "ttunlov:test/runner";

describe("JSON5 parse", () => {
  test("parses comments, trailing commas, unquoted keys, single quotes, and hex numbers", () => {
    const input = `{
      // line comment
      unquoted: 'single-quoted',
      hex: 0x1f90,
      /* block comment */
      list: [1, 2, 3,],
      unicode: 'café 日本語 🚀',
    }`;
    expect(parse(input)).toEqual({
      unquoted: "single-quoted",
      hex: 8080,
      list: [1, 2, 3],
      unicode: "café 日本語 🚀",
    });
  });

  test("parses signed numbers and leading or trailing decimals", () => {
    const parsed = parse("{ pos: +42, neg: -7, leading: .5, trailing: 5. }");
    expect(isPlainRecord(parsed)).toBe(true);
    if (isPlainRecord(parsed)) {
      expect(parsed["pos"]).toBe(42);
      expect(parsed["neg"]).toBe(-7);
      expect(parsed["leading"]).toBe(0.5);
      expect(parsed["trailing"]).toBe(5);
    }
  });

  test("parses Infinity, NaN, exponents, negative zero, and uppercase hex", () => {
    const parsed = parse(
      `{
        posInf: Infinity,
        explicitPosInf: +Infinity,
        negInf: -Infinity,
        nan: NaN,
        posNan: +NaN,
        negNan: -NaN,
        negZero: -0,
        hexUpper: 0XFF,
        negHex: -0x10,
        negHexZero: -0x0,
        exp: 1.5e2,
        negExp: .5E-1,
        trailingExp: 5.e+1,
        zeroExp: 0e10,
      }`,
    );
    expect(isPlainRecord(parsed)).toBe(true);
    if (isPlainRecord(parsed)) {
      expect(parsed["posInf"]).toBe(Number.POSITIVE_INFINITY);
      expect(parsed["explicitPosInf"]).toBe(Number.POSITIVE_INFINITY);
      expect(parsed["negInf"]).toBe(Number.NEGATIVE_INFINITY);
      expect(Number.isNaN(parsed["nan"])).toBe(true);
      expect(Number.isNaN(parsed["posNan"])).toBe(true);
      expect(Number.isNaN(parsed["negNan"])).toBe(true);
      expect(Object.is(parsed["negZero"], -0)).toBe(true);
      expect(parsed["hexUpper"]).toBe(255);
      expect(parsed["negHex"]).toBe(-16);
      expect(Object.is(parsed["negHexZero"], -0)).toBe(true);
      expect(parsed["exp"]).toBe(150);
      expect(parsed["negExp"]).toBe(0.05);
      expect(parsed["trailingExp"]).toBe(50);
      expect(parsed["zeroExp"]).toBe(0);
    }
  });

  test("parses strings with line continuations, escapes, and unescaped line separators", () => {
    const input = `{
      multiLf: 'hello \\\nworld',
      multiCr: 'hello \\\rworld',
      multiCrLf: 'hello \\\r\nworld',
      multiLs: 'hello \\\u2028world',
      multiPs: 'hello \\\u2029world',
      unescapedLs: 'a\u2028b',
      unescapedPs: 'a\u2029b',
      escapes: "\\'\\"\\\\\\b\\f\\n\\r\\t\\v\\0\\x41\\u0042\\z",
      singleQuoteInDouble: "it's",
      doubleQuoteInSingle: 'say "hi"',
    }`;
    const parsed = parse(input);
    expect(isPlainRecord(parsed)).toBe(true);
    if (isPlainRecord(parsed)) {
      expect(parsed["multiLf"]).toBe("hello world");
      expect(parsed["multiCr"]).toBe("hello world");
      expect(parsed["multiCrLf"]).toBe("hello world");
      expect(parsed["multiLs"]).toBe("hello world");
      expect(parsed["multiPs"]).toBe("hello world");
      expect(parsed["unescapedLs"]).toBe("a\u2028b");
      expect(parsed["unescapedPs"]).toBe("a\u2029b");
      expect(parsed["escapes"]).toBe("'\"\\\b\f\n\r\t\v\0ABz");
      expect(parsed["singleQuoteInDouble"]).toBe("it's");
      expect(parsed["doubleQuoteInSingle"]).toBe('say "hi"');
    }
  });

  test("parses Unicode and escaped unquoted identifier keys and JSON5 whitespace", () => {
    const input =
      "\uFEFF\u00A0\t\v\f { $_key1: 1, café: 2, \\u0061b: 3, // end\u2028 'quoted': 4, } \u2029\u2003";
    const parsed = parse(input);
    expect(isPlainRecord(parsed)).toBe(true);
    if (isPlainRecord(parsed)) {
      expect(parsed["$_key1"]).toBe(1);
      expect(parsed["café"]).toBe(2);
      expect(parsed["ab"]).toBe(3);
      expect(parsed["quoted"]).toBe(4);
    }
  });

  test("guards against prototype pollution for __proto__ keys", () => {
    const parsed = parse("{ __proto__: { polluted: true }, safe: 1 }");
    expect(isPlainRecord(parsed)).toBe(true);
    if (isPlainRecord(parsed)) {
      expect(Object.prototype.hasOwnProperty.call(parsed, "__proto__")).toBe(true);
      expect(Object.getPrototypeOf(parsed)).toBe(Object.prototype);
      expect(Object.getOwnPropertyDescriptor(parsed, "__proto__")?.value).toEqual({
        polluted: true,
      });
      expect(parsed["safe"]).toBe(1);
    }
    expect(({} as Record<string, unknown>)["polluted"]).toBeUndefined();
  });

  test("parses top-level primitives, empty containers, and trailing comments", () => {
    expect(parse("true")).toBe(true);
    expect(parse("false")).toBe(false);
    expect(parse("null")).toBe(null);
    expect(parse("'hello' // trailing comment")).toBe("hello");
    expect(parse("/* lead */ {} /* trail */")).toEqual({});
    expect(parse("[]")).toEqual([]);
  });

  test("applies reviver bottom-up and omits properties returning undefined", () => {
    const revived = parse(
      "{ count: 2, remove: 'gone', nested: { flag: true } }",
      (key, currentValue) => {
        let revivedValue: unknown = currentValue;
        if (key === "count") {
          revivedValue = Number(currentValue) * 5;
        } else if (key === "remove") {
          revivedValue = undefined;
        }
        return revivedValue;
      },
    );
    expect(revived).toEqual({ count: 10, nested: { flag: true } });
  });

  test("throws SyntaxError on empty or malformed JSON5 input", () => {
    assertThrows(() => parse(""), SyntaxError);
    assertThrows(() => parse("   // comment only"), SyntaxError);
    assertThrows(() => parse("/* unterminated comment"), SyntaxError);
    assertThrows(() => parse("{ unclosed: 'string }"), SyntaxError);
    assertThrows(() => parse("{ a: [1, 2 }"), SyntaxError);
    assertThrows(() => parse("123 trailing"), SyntaxError);
    assertThrows(() => parse("[, 1]"), SyntaxError);
    assertThrows(() => parse("[1, , 2]"), SyntaxError);
    assertThrows(() => parse("01"), SyntaxError);
    assertThrows(() => parse("0x"), SyntaxError);
    assertThrows(() => parse("."), SyntaxError);
    assertThrows(() => parse("1e"), SyntaxError);
    assertThrows(() => parse("'raw\nnewline'"), SyntaxError);
    assertThrows(() => parse("'\\01'"), SyntaxError);
    assertThrows(() => parse("'\\1'"), SyntaxError);
    assertThrows(() => parse("'\\x4'"), SyntaxError);
    assertThrows(() => parse("'\\u004'"), SyntaxError);
    assertThrows(() => parse("{ 123: 1 }"), SyntaxError);
    assertThrows(() => parse("{ \\u0031: 1 }"), SyntaxError);
  });
});

describe("JSON5 stringify and round-trips", () => {
  test("round-trips nested objects, arrays, booleans, null, numbers, and unicode", () => {
    const payload = {
      host: "127.0.0.1",
      port: 8080,
      enabled: true,
      nothing: null,
      tags: ["alpha", "日本語"],
      nested: { emptyObject: {}, emptyArray: [] },
    };
    const compact = stringify(payload);
    expect(typeof compact).toBe("string");
    expect(parse(compact)).toEqual(payload);

    const pretty = stringify(payload, null, 2);
    expect(pretty).toContain("\n  ");
    expect(parse(pretty)).toEqual(payload);
  });

  test("supports replacer function, allowlist array, string space, and toJSON", () => {
    const record = {
      host: "localhost",
      port: 3000,
      secret: "omit",
      custom: {
        toJSON(): string {
          return "json-value";
        },
      },
    };
    expect(parse(stringify(record, ["host", "custom"]))).toEqual({
      host: "localhost",
      custom: "json-value",
    });
    expect(stringify({ a: 1 }, null, "\t")).toBe('{\n\t"a": 1\n}');
    expect(
      parse(stringify(record, (key, currentValue) => (key === "port" ? 4000 : currentValue))),
    ).toMatchObject({ host: "localhost", port: 4000, secret: "omit" });
  });

  test("throws TypeError for undefined root, circular structures, and BigInt", () => {
    assertThrows(() => stringify(undefined), TypeError);
    assertThrows(() => stringify(42n), TypeError);

    const circular: Record<string, unknown> = {};
    circular["self"] = circular;
    assertThrows(() => stringify(circular), TypeError);
  });
});
