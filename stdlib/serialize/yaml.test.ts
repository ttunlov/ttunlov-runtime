import { parse, stringify } from "ttunlov:serialize/yaml";
import { isPlainRecord } from "ttunlov:shared/values";
import { assertThrows, expect } from "ttunlov:test/expect";
import { describe, test } from "ttunlov:test/runner";

describe("YAML parse", () => {
  test("parses empty or null-like documents as null", () => {
    expect(parse("")).toBeNull();
    expect(parse("   \n\n  ")).toBeNull();
    expect(parse("# just a comment\n")).toBeNull();
    expect(parse("null\n")).toBeNull();
    expect(parse("Null\n")).toBeNull();
    expect(parse("NULL\n")).toBeNull();
    expect(parse("~\n")).toBeNull();
    expect(parse("---\n...\n")).toBeNull();
    expect(parse("%YAML 1.2\n---\n")).toBeNull();
  });

  test("parses document markers and inline comments", () => {
    expect(parse("---\nhost: 127.0.0.1 # loopback\nport: 8080\n...\n")).toEqual({
      host: "127.0.0.1",
      port: 8080,
    });
    expect(parse("--- hello\n...\n")).toBe("hello");
    expect(parse("url: https://example.com:8443/path#fragment\n")).toEqual({
      url: "https://example.com:8443/path#fragment",
    });
  });

  test("parses mappings, sequences, anchors, scalars, and unicode strings", () => {
    const input = `
defaults: &defaults
  timeout: 30
  enabled: true
server:
  defaults: *defaults
  host: 127.0.0.1
  port: 8080
  label: "café 日本語 🚀"
items:
  - alpha
  - beta
  - 42
`;
    expect(parse(input)).toEqual({
      defaults: { timeout: 30, enabled: true },
      server: {
        defaults: { timeout: 30, enabled: true },
        host: "127.0.0.1",
        port: 8080,
        label: "café 日本語 🚀",
      },
      items: ["alpha", "beta", 42],
    });
  });

  test("parses compact nested sequences, mappings, and indentless sequences", () => {
    const input = `
users:
  - name: Alice
    age: 30
  - name: Bob
    age: 25
matrix:
  - - 1
    - 2
  - - 3
    - 4
indentless:
- one
- two
`;
    expect(parse(input)).toEqual({
      users: [
        { name: "Alice", age: 30 },
        { name: "Bob", age: 25 },
      ],
      matrix: [
        [1, 2],
        [3, 4],
      ],
      indentless: ["one", "two"],
    });
  });

  test("supports explicit mapping keys and safe __proto__ properties", () => {
    const explicit = parse("? alpha\n: 1\n? beta\n: 2\n");
    expect(explicit).toEqual({ alpha: 1, beta: 2 });

    const withProto = parse('"__proto__":\n  safe: true\n');
    expect(isPlainRecord(withProto)).toBe(true);
    if (isPlainRecord(withProto)) {
      expect(Object.hasOwn(withProto, "__proto__")).toBe(true);
      expect(Object.getOwnPropertyDescriptor(withProto, "__proto__")?.value).toEqual({
        safe: true,
      });
    }
  });

  test("parses flow mappings and sequences with multiline and trailing commas", () => {
    const input = `
flowMap: {
  a: 1,
  b: [
    true,
    false,
    null,
  ],
  c: { nested: "ok", },
}
emptySeq: []
emptyMap: {}
`;
    expect(parse(input)).toEqual({
      flowMap: {
        a: 1,
        b: [true, false, null],
        c: { nested: "ok" },
      },
      emptySeq: [],
      emptyMap: {},
    });
  });

  test("supports anchors, deep-cloned aliases, and merge keys", () => {
    const input = `
base: &base
  host: localhost
  port: 8080
  retries: 3
extra: &extra
  port: 9090
  tls: true
service:
  <<: *base
  port: 443
mergedList:
  <<: [*extra, *base]
  tls: false
`;
    const parsed = parse(input);
    expect(isPlainRecord(parsed)).toBe(true);
    if (isPlainRecord(parsed)) {
      expect(parsed["service"]).toEqual({
        host: "localhost",
        port: 443,
        retries: 3,
      });
      expect(parsed["mergedList"]).toEqual({
        host: "localhost",
        port: 9090,
        retries: 3,
        tls: false,
      });
      expect(parsed["service"]).not.toBe(parsed["base"]);
    }
  });

  test("parses literal and folded block scalars with chomping and explicit indent", () => {
    const input = `
litClip: |
  line1
  line2
litStrip: |-
  line1
  line2
litKeep: |+
  line1
  line2

foldedClip: >
  hello
  world

  para2
foldedStrip: >-
  hello
  world
explicitIndent: |2
    indented
  base
`;
    const parsed = parse(input);
    expect(isPlainRecord(parsed)).toBe(true);
    if (isPlainRecord(parsed)) {
      expect(parsed["litClip"]).toBe("line1\nline2\n");
      expect(parsed["litStrip"]).toBe("line1\nline2");
      expect(parsed["litKeep"]).toBe("line1\nline2\n\n");
      expect(parsed["foldedClip"]).toBe("hello world\npara2\n");
      expect(parsed["foldedStrip"]).toBe("hello world");
      expect(parsed["explicitIndent"]).toBe("  indented\nbase\n");
    }
  });

  test("parses double-quoted YAML 1.2 escapes and single-quoted strings", () => {
    expect(parse('"\\0\\a\\b\\t\\n\\v\\f\\r\\e\\"\\/\\\\\\ \\N\\_\\L\\P"')).toBe(
      '\u0000\u0007\u0008\t\n\u000B\u000C\r\u001B"/\\ \u0085\u00A0\u2028\u2029',
    );
    expect(parse('"\\x41\\u0042\\U0001F680"')).toBe("AB🚀");
    expect(parse('"line1 \\\n   line2"')).toBe("line1 line2");
    expect(parse("'it''s a \\\\ literal'")).toBe("it's a \\\\ literal");
    expect(parse("'hello\n  world\n\n  para2'")).toBe("hello world\npara2");
  });

  test("resolves YAML 1.2 Core Schema plain scalars", () => {
    const input = `
boolTrue: [true, True, TRUE]
boolFalse: [false, False, FALSE]
ints: [0, 42, -7, +12, 0o10, 0xff]
floats: [3.14, -0.5, .25, 1e3, 2.5E-2]
nulls: [null, Null, NULL, ~]
`;
    expect(parse(input)).toEqual({
      boolTrue: [true, true, true],
      boolFalse: [false, false, false],
      ints: [0, 42, -7, 12, 8, 255],
      floats: [3.14, -0.5, 0.25, 1000, 0.025],
      nulls: [null, null, null, null],
    });
  });

  test("revives non-finite floats (.nan, .inf, -.inf)", () => {
    const parsed = parse("nan: .nan\npos: .inf\nneg: -.inf\n");
    expect(isPlainRecord(parsed)).toBe(true);
    if (isPlainRecord(parsed)) {
      expect(parsed["nan"]).toBeNaN();
      expect(parsed["pos"]).toBe(Number.POSITIVE_INFINITY);
      expect(parsed["neg"]).toBe(Number.NEGATIVE_INFINITY);
    }

    const variants = parse("a: .Inf\nb: .INF\nc: +.inf\nd: .NaN\ne: .NAN\n");
    expect(isPlainRecord(variants)).toBe(true);
    if (isPlainRecord(variants)) {
      expect(variants["a"]).toBe(Number.POSITIVE_INFINITY);
      expect(variants["b"]).toBe(Number.POSITIVE_INFINITY);
      expect(variants["c"]).toBe(Number.POSITIVE_INFINITY);
      expect(variants["d"]).toBeNaN();
      expect(variants["e"]).toBeNaN();
    }
  });

  test("supports explicit core tags", () => {
    const input = `
strNum: !!str 123
strBool: !!str true
explicitInt: !!int "42"
explicitFloat: !!float "3.5"
explicitBool: !!bool "TRUE"
explicitNull: !!null "null"
explicitSeq: !!seq [1, 2]
explicitMap: !!map { a: 1 }
`;
    expect(parse(input)).toEqual({
      strNum: "123",
      strBool: "true",
      explicitInt: 42,
      explicitFloat: 3.5,
      explicitBool: true,
      explicitNull: null,
      explicitSeq: [1, 2],
      explicitMap: { a: 1 },
    });
  });

  test("applies reviver bottom-up and omits properties returning undefined", () => {
    const revived = parse("host: 127.0.0.1\nport: 8080\ndrop: bye\n", (key, currentValue) => {
      let revivedValue: unknown = currentValue;
      if (key === "drop") {
        revivedValue = undefined;
      } else if (key === "port") {
        revivedValue = Number(currentValue) + 10;
      }
      return revivedValue;
    });
    expect(revived).toEqual({ host: "127.0.0.1", port: 8090 });
  });

  test("throws SyntaxError for malformed YAML", () => {
    assertThrows(() => parse("a: [1, 2"), SyntaxError);
    assertThrows(() => parse("a: { b: 1"), SyntaxError);
    assertThrows(() => parse('a: "unclosed'), SyntaxError);
    assertThrows(() => parse("a: 'unclosed"), SyntaxError);
    assertThrows(() => parse("key: value\n\tbadIndent: 1"), SyntaxError);
    assertThrows(() => parse("a: *missing"), SyntaxError);
    assertThrows(() => parse('a: "\\q"'), SyntaxError);
    assertThrows(() => parse('a: !!int "nope"'), SyntaxError);
    assertThrows(() => parse("a: !!seq { x: 1 }"), SyntaxError);
    assertThrows(() => parse("a: !!map [1, 2]"), SyntaxError);
  });
});

describe("YAML stringify and round-trips", () => {
  test("round-trips nested objects, arrays, booleans, null, numbers, and unicode", () => {
    const payload = {
      host: "127.0.0.1",
      port: 8080,
      enabled: true,
      empty: null,
      tags: ["one", "日本語"],
      nested: { items: [1, 2, 3], emptyObject: {}, emptyArray: [] },
    };
    const yamlText = stringify(payload);
    expect(typeof yamlText).toBe("string");
    expect(parse(yamlText)).toEqual(payload);
  });

  test("round-trips special strings and non-finite floats", () => {
    const payload = {
      boolString: "true",
      nullString: "null",
      tildeString: "~",
      numberString: "42",
      leadingSpace: " padded ",
      multiline: "line1\nline2",
      emptyString: "",
      colonString: "a: b",
      nanValue: Number.NaN,
      posInf: Number.POSITIVE_INFINITY,
      negInf: Number.NEGATIVE_INFINITY,
    };
    const yamlText = stringify(payload);
    const parsed = parse(yamlText);
    expect(isPlainRecord(parsed)).toBe(true);
    if (isPlainRecord(parsed)) {
      expect(parsed["boolString"]).toBe("true");
      expect(parsed["nullString"]).toBe("null");
      expect(parsed["tildeString"]).toBe("~");
      expect(parsed["numberString"]).toBe("42");
      expect(parsed["leadingSpace"]).toBe(" padded ");
      expect(parsed["multiline"]).toBe("line1\nline2");
      expect(parsed["emptyString"]).toBe("");
      expect(parsed["colonString"]).toBe("a: b");
      expect(parsed["nanValue"]).toBeNaN();
      expect(parsed["posInf"]).toBe(Number.POSITIVE_INFINITY);
      expect(parsed["negInf"]).toBe(Number.NEGATIVE_INFINITY);
    }
  });

  test("supports replacer allowlist, replacer function, null replacer, and toJSON", () => {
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
    expect(parse(stringify(record, null))).toEqual({
      host: "127.0.0.1",
      port: 8080,
      secretToken: "omit-me",
      custom: "converted",
    });
  });

  test("throws TypeError for undefined root, circular structures, and BigInt", () => {
    assertThrows(() => stringify(undefined), TypeError);
    assertThrows(() => stringify(123n), TypeError);

    const circular: Record<string, unknown> = {};
    circular["self"] = circular;
    assertThrows(() => stringify(circular), TypeError);
  });
});
