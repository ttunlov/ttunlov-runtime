import { parse, stringify } from "ttunlov:serialize/jsonl";
import { assertThrows } from "ttunlov:test/asserts";
import { expect } from "ttunlov:test/expect";
import { describe, test } from "ttunlov:test/runner";

describe("JSONL parse", () => {
  test("returns an empty array for empty or whitespace-only input", () => {
    expect(parse("")).toEqual([]);
    expect(parse("   \n\r\n\t  \n")).toEqual([]);
  });

  test("parses heterogeneous JSON values separated by LF or CRLF and skips blank lines", () => {
    const input = '{"id":1}\n\n[2,3]\r\n"text"\n42\ntrue\nnull\n';
    expect(parse(input)).toEqual([{ id: 1 }, [2, 3], "text", 42, true, null]);
  });

  test("preserves unicode characters and nested objects", () => {
    const input = '{"city":"東京","emoji":"🚀"}\n{"nested":{"items":[1,2]}}\n';
    expect(parse(input)).toEqual([{ city: "東京", emoji: "🚀" }, { nested: { items: [1, 2] } }]);
  });

  test("applies reviver bottom-up and omits properties returning undefined", () => {
    const revived = parse('{"id":1,"drop":"x"}\n{"id":2,"drop":"y"}\n', (key, currentValue) => {
      let revivedValue: unknown = currentValue;
      if (key === "drop") {
        revivedValue = undefined;
      } else if (key === "id") {
        revivedValue = Number(currentValue) * 10;
      }
      return revivedValue;
    });
    expect(revived).toEqual([{ id: 10 }, { id: 20 }]);
  });

  test("throws SyntaxError if any line contains invalid JSON", () => {
    assertThrows(() => parse('{"id":1}\n{bad}\n'), SyntaxError);
    assertThrows(() => parse('{"id":1}{"id":2}'), SyntaxError);
  });
});

describe("JSONL stringify and round-trips", () => {
  test("returns empty string for an empty array", () => {
    expect(stringify([])).toBe("");
  });

  test("serializes values one per line with trailing newline and round-trips", () => {
    const values = [{ id: 1 }, [2, 3], "hello", null, undefined, true];
    const serialized = stringify(values);
    expect(serialized).toBe('{"id":1}\n[2,3]\n"hello"\nnull\nnull\ntrue\n');
    expect(parse(serialized)).toEqual([{ id: 1 }, [2, 3], "hello", null, null, true]);
  });

  test("supports replacer allowlist, replacer function, and toJSON", () => {
    const entries = [
      {
        id: 1,
        secret: "omit",
        custom: {
          toJSON(): string {
            return "converted";
          },
        },
      },
    ];
    expect(stringify(entries, ["id", "custom"])).toBe('{"id":1,"custom":"converted"}\n');
    expect(
      stringify(entries, (key, currentValue) => (key === "secret" ? undefined : currentValue)),
    ).toBe('{"id":1,"custom":"converted"}\n');
  });

  test("throws TypeError for non-array roots, circular values, and BigInt", () => {
    // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- intentional invalid-type input for runtime validation test
    assertThrows(() => stringify({ notAnArray: true } as unknown as readonly unknown[]), TypeError);
    // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- intentional invalid-type input for runtime validation test
    assertThrows(() => stringify(undefined as unknown as readonly unknown[]), TypeError);
    assertThrows(() => stringify([10n]), TypeError);

    const circular: Record<string, unknown> = {};
    circular["self"] = circular;
    assertThrows(() => stringify([circular]), TypeError);
  });
});
