import { parse, stringify } from "ttunlov:serialize/jsonc";
import { assertThrows } from "ttunlov:test/asserts";
import { expect } from "ttunlov:test/expect";
import { describe, test } from "ttunlov:test/runner";

describe("JSONC parse", () => {
  test("parses line comments, block comments, and trailing commas", () => {
    const input = `{
      // Server host
      "host": "127.0.0.1",
      /* Multi-line
         block comment */
      "port": 8080,
      "tags": [
        "one", // trailing item comment
        "two", /* trailing comma follows */
      ],
    }`;
    expect(parse(input)).toEqual({
      host: "127.0.0.1",
      port: 8080,
      tags: ["one", "two"],
    });
  });

  test("preserves comment-like sequences and trailing commas inside strings", () => {
    const input = `{
      "url": "https://example.com/a/*b*/c",
      "escaped": "quote: \\"//still string\\",]",
      "unicode": "héllo 🌍 日本語",
    }`;
    expect(parse(input)).toEqual({
      url: "https://example.com/a/*b*/c",
      escaped: 'quote: "//still string",]',
      unicode: "héllo 🌍 日本語",
    });
  });

  test("supports CRLF line comments and reviver callback", () => {
    const input = '{\r\n  // port setting\r\n  "port": 8080,\r\n  "omit": true,\r\n}\r\n';
    const revived = parse(input, (key, currentValue) => {
      let revivedValue: unknown = currentValue;
      if (key === "omit") {
        revivedValue = undefined;
      } else if (key === "port") {
        revivedValue = Number(currentValue) + 1;
      }
      return revivedValue;
    });
    expect(revived).toEqual({ port: 8081 });
  });

  test("throws SyntaxError for empty input, unterminated block comments, and invalid JSON", () => {
    assertThrows(() => parse(""), SyntaxError);
    assertThrows(() => parse("// only a comment"), SyntaxError);
    assertThrows(() => parse('{ "a": 1 /* unterminated'), SyntaxError);
    assertThrows(() => parse('{ "a": [1,,2] }'), SyntaxError);
    assertThrows(() => parse("{ unquoted: 1 }"), SyntaxError);
  });
});

describe("JSONC stringify and round-trips", () => {
  test("round-trips nested structures with compact and indented formatting", () => {
    const payload = {
      host: "127.0.0.1",
      port: 8080,
      nested: { items: [true, false, null, "text"], empty: {} },
    };
    expect(parse(stringify(payload))).toEqual(payload);

    const pretty = stringify(payload, null, 2);
    expect(pretty).toContain('\n  "host": "127.0.0.1"');
    expect(parse(pretty)).toEqual(payload);
  });

  test("supports replacer array, replacer function, space string, and toJSON", () => {
    const record = {
      keep: 1,
      skip: 2,
      custom: {
        toJSON(): string {
          return "ok";
        },
      },
    };
    expect(stringify(record, ["keep", "custom"])).toBe('{"keep":1,"custom":"ok"}');
    expect(stringify({ a: 1 }, null, "  ")).toBe('{\n  "a": 1\n}');
    expect(
      stringify(record, (key, currentValue) => (key === "skip" ? undefined : currentValue)),
    ).toBe('{"keep":1,"custom":"ok"}');
  });

  test("throws TypeError for undefined root, circular structures, and BigInt", () => {
    assertThrows(() => stringify(undefined), TypeError);
    assertThrows(() => stringify(99n), TypeError);

    const circular: Record<string, unknown> = {};
    circular["self"] = circular;
    assertThrows(() => stringify(circular), TypeError);
  });
});
