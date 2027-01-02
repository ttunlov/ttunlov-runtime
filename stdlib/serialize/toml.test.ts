import { parse, stringify } from "ttunlov:serialize/toml";
import { isPlainRecord } from "ttunlov:shared/values";
import { assertThrows, expect } from "ttunlov:test/expect";
import { describe, test } from "ttunlov:test/runner";

describe("TOML parse", () => {
  test("parses empty input into an empty object", () => {
    expect(parse("")).toEqual({});
    expect(parse("   \t\n# comment only\r\n\n")).toEqual({});
  });

  test("parses nested tables, arrays of tables, booleans, numbers, strings, and unicode", () => {
    const input = `
# Application configuration
title = "ttunlov 日本語 🚀"
enabled = true

[server]
host = "127.0.0.1"
port = 8080

[[routes]]
path = "/health"
timeout = 1.5

[[routes]]
path = "/metrics"
timeout = 2.0
`;
    expect(parse(input)).toEqual({
      title: "ttunlov 日本語 🚀",
      enabled: true,
      server: {
        host: "127.0.0.1",
        port: 8080,
      },
      routes: [
        { path: "/health", timeout: 1.5 },
        { path: "/metrics", timeout: 2 },
      ],
    });
  });

  test("revives non-finite floats (inf, -inf, nan) and preserves RFC 3339 datetimes as strings", () => {
    const input = `
positive = inf
negative = -inf
notANumber = nan
createdAt = 2026-12-22T02:00:00Z
`;
    const parsed = parse(input);
    expect(isPlainRecord(parsed)).toBe(true);
    if (isPlainRecord(parsed)) {
      expect(parsed["positive"]).toBe(Number.POSITIVE_INFINITY);
      expect(parsed["negative"]).toBe(Number.NEGATIVE_INFINITY);
      expect(parsed["notANumber"]).toBeNaN();
      expect(parsed["createdAt"]).toBe("2026-12-22T02:00:00Z");
    }
  });

  test("applies reviver bottom-up and omits properties returning undefined", () => {
    const revived = parse('host = "127.0.0.1"\nport = 8080\ndrop = "x"\n', (key, currentValue) => {
      let revivedValue: unknown = currentValue;
      if (key === "drop") {
        revivedValue = undefined;
      } else if (key === "port") {
        revivedValue = Number(currentValue) + 1;
      }
      return revivedValue;
    });
    expect(revived).toEqual({ host: "127.0.0.1", port: 8081 });
  });

  test("parses bare keys, quoted keys, empty keys, and dotted keys", () => {
    const input = `
bare_key-123 = "ok"
"127.0.0.1" = "loopback"
'literal key' = "value"
"" = "empty-basic"
a.b.c = 1
a.b.d = 2
`;
    expect(parse(input)).toEqual({
      "bare_key-123": "ok",
      "127.0.0.1": "loopback",
      "literal key": "value",
      "": "empty-basic",
      a: {
        b: {
          c: 1,
          d: 2,
        },
      },
    });
  });

  test("parses basic, multiline basic, literal, and multiline literal strings", () => {
    const input = [
      'escaped = "a\\tb\\nc\\r\\"\\\\\\b\\f\\u0041\\U0001F680"',
      'multi = """',
      "line 1 \\",
      "   line 2",
      'quoted ""here""',
      '"""',
      "lit = 'C:\\Users\\demo\\file.txt'",
      "mlit = '''",
      "raw \\n text",
      "''two''",
      "'''",
    ].join("\n");

    expect(parse(input)).toEqual({
      escaped: 'a\tb\nc\r"\\\b\fA🚀',
      multi: 'line 1 line 2\nquoted ""here""\n',
      lit: "C:\\Users\\demo\\file.txt",
      mlit: "raw \\n text\n''two''\n",
    });
  });

  test("parses integers in decimal, hex, octal, binary, and floats with exponents", () => {
    const input = `
dec = 1_000_000
neg = -42
pos = +17
hex = 0xdead_beef
oct = 0o755
bin = 0b1101_0110
flt = 12.34_56
exp = 1e06
negExp = -2.5e-2
posInf = +inf
negNan = -nan
posNan = +nan
flagFalse = false
`;
    const parsed = parse(input);
    expect(isPlainRecord(parsed)).toBe(true);
    if (isPlainRecord(parsed)) {
      expect(parsed["dec"]).toBe(1_000_000);
      expect(parsed["neg"]).toBe(-42);
      expect(parsed["pos"]).toBe(17);
      expect(parsed["hex"]).toBe(0xdeadbeef);
      expect(parsed["oct"]).toBe(0o755);
      expect(parsed["bin"]).toBe(0b11010110);
      expect(parsed["flt"]).toBe(12.3456);
      expect(parsed["exp"]).toBe(1e6);
      expect(parsed["negExp"]).toBe(-0.025);
      expect(parsed["posInf"]).toBe(Number.POSITIVE_INFINITY);
      expect(parsed["negNan"]).toBeNaN();
      expect(parsed["posNan"]).toBeNaN();
      expect(parsed["flagFalse"]).toBe(false);
    }
  });

  test("parses RFC 3339 offset date-times, local date-times, local dates, and local times", () => {
    const input = `
offset = 1979-05-27T07:32:00-07:00
offsetSpace = 1979-05-27 07:32:00.999999Z
localDateTime = 1979-05-27T07:32:00
localDate = 2024-02-29
localTime = 07:32:00.5
`;
    expect(parse(input)).toEqual({
      offset: "1979-05-27T07:32:00-07:00",
      offsetSpace: "1979-05-27 07:32:00.999999Z",
      localDateTime: "1979-05-27T07:32:00",
      localDate: "2024-02-29",
      localTime: "07:32:00.5",
    });
  });

  test("parses multiline arrays with trailing commas, comments, and inline tables", () => {
    const input = `
items = [
  1, # first
  "two",
  { a = 1, b.c = true },
]
empty = {}
emptyArray = []
`;
    expect(parse(input)).toEqual({
      items: [1, "two", { a: 1, b: { c: true } }],
      empty: {},
      emptyArray: [],
    });
  });

  test("allows defining super-table after sub-table and nested arrays of tables", () => {
    const input = `
[x.y.z]
value = 1

[x]
name = "root-x"

[[fruits]]
name = "apple"

[[fruits.varieties]]
name = "red delicious"

[[fruits.varieties]]
name = "granny smith"
`;
    expect(parse(input)).toEqual({
      x: {
        name: "root-x",
        y: {
          z: { value: 1 },
        },
      },
      fruits: [
        {
          name: "apple",
          varieties: [{ name: "red delicious" }, { name: "granny smith" }],
        },
      ],
    });
  });

  test("throws SyntaxError for malformed TOML", () => {
    assertThrows(() => parse("host = "), SyntaxError);
    assertThrows(() => parse("[unclosed\nkey = 1"), SyntaxError);
    assertThrows(() => parse("a = 1\na = 2"), SyntaxError);
    assertThrows(() => parse('a = 1\n"a" = 2'), SyntaxError);
    assertThrows(() => parse("n = 01"), SyntaxError);
    assertThrows(() => parse("f = 1."), SyntaxError);
    assertThrows(() => parse("f = .5"), SyntaxError);
    assertThrows(() => parse('s = "\\q"'), SyntaxError);
    assertThrows(() => parse('s = "\\uD800"'), SyntaxError);
    assertThrows(() => parse('s = "unterminated'), SyntaxError);
    assertThrows(() => parse("arr = [1, 2"), SyntaxError);
    assertThrows(() => parse("tbl = { a = 1, }"), SyntaxError);
    assertThrows(() => parse("tbl = { a = 1 }\ntbl.b = 2"), SyntaxError);
    assertThrows(() => parse("[a]\nx = 1\n[a]\ny = 2"), SyntaxError);
    assertThrows(() => parse("a.b = 1\n[a]\nc = 2"), SyntaxError);
    assertThrows(() => parse("a = 1 trailing"), SyntaxError);
    assertThrows(() => parse("d = 2023-02-29"), SyntaxError);
  });

  test("handles own __proto__ keys without prototype pollution", () => {
    const parsed = parse('__proto__ = "safe"\n[nested]\n__proto__ = 1\n');
    expect(isPlainRecord(parsed)).toBe(true);
    if (isPlainRecord(parsed)) {
      expect(Object.hasOwn(parsed, "__proto__")).toBe(true);
      expect(Object.getOwnPropertyDescriptor(parsed, "__proto__")?.value).toBe("safe");
      expect(Object.getPrototypeOf(parsed)).toBe(Object.prototype);
    }
  });
});

describe("TOML stringify and round-trips", () => {
  test("round-trips plain nested objects, arrays, and pretty-printed output", () => {
    const record = {
      name: "app",
      enabled: true,
      server: {
        host: "127.0.0.1",
        port: 8080,
      },
      tags: ["fast", "typed", "日本語"],
    };

    const compact = stringify(record);
    expect(parse(compact)).toEqual(record);

    const pretty = stringify(record, null, 2);
    expect(parse(pretty)).toEqual(record);

    const prettyWithStringSpace = stringify(record, null, "  ");
    expect(parse(prettyWithStringSpace)).toEqual(record);
  });

  test("round-trips non-finite floats, quoted keys, escaped strings, and arrays of tables", () => {
    const record = {
      "key with spaces": 'quote " and slash \\ and newline\n',
      positiveInfinity: Number.POSITIVE_INFINITY,
      negativeInfinity: Number.NEGATIVE_INFINITY,
      notANumber: Number.NaN,
      emptyTable: {},
      emptyArray: [],
      routes: [
        { path: "/a", method: "GET" },
        { path: "/b", method: "POST" },
      ],
    };

    const serialized = stringify(record);
    expect(serialized).toContain("inf");
    expect(serialized).toContain("-inf");
    expect(serialized).toContain("nan");
    const parsed = parse(serialized);
    expect(isPlainRecord(parsed)).toBe(true);
    if (isPlainRecord(parsed)) {
      expect(parsed["key with spaces"]).toBe(record["key with spaces"]);
      expect(parsed["positiveInfinity"]).toBe(Number.POSITIVE_INFINITY);
      expect(parsed["negativeInfinity"]).toBe(Number.NEGATIVE_INFINITY);
      expect(parsed["notANumber"]).toBeNaN();
      expect(parsed["emptyTable"]).toEqual({});
      expect(parsed["emptyArray"]).toEqual([]);
      expect(parsed["routes"]).toEqual(record.routes);
    }
  });

  test("supports replacer allowlist, replacer function, and toJSON", () => {
    const record = {
      host: "127.0.0.1",
      port: 8080,
      secretToken: "omit-me",
      custom: {
        toJSON(): string {
          return "converted";
        },
      },
    };
    expect(parse(stringify(record, ["host", "custom"]))).toEqual({
      host: "127.0.0.1",
      custom: "converted",
    });
    expect(
      parse(
        stringify(record, (key, currentValue) =>
          key === "secretToken" ? undefined : currentValue,
        ),
      ),
    ).toEqual({
      host: "127.0.0.1",
      port: 8080,
      custom: "converted",
    });
  });

  test("throws TypeError for non-object roots, null values, circular structures, and BigInt", () => {
    assertThrows(() => stringify(undefined), TypeError);
    assertThrows(() => stringify(null), TypeError);
    assertThrows(() => stringify([1, 2, 3]), TypeError);
    assertThrows(() => stringify("scalar"), TypeError);
    assertThrows(() => stringify({ empty: null }), TypeError);
    assertThrows(() => stringify({ count: 5n }), TypeError);

    const circular: Record<string, unknown> = {};
    circular["self"] = circular;
    assertThrows(() => stringify(circular), TypeError);
  });
});
