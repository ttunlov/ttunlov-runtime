import { parse, stringify } from "ttunlov:serialize/csv";
import { isPlainRecord } from "ttunlov:shared/values";
import { assertThrows, expect } from "ttunlov:test/expect";
import { describe, test } from "ttunlov:test/runner";

describe("CSV parse", () => {
  test("returns an empty array for empty input", () => {
    expect(parse("")).toEqual([]);
    expect(parse("", undefined, { hasHeaders: false })).toEqual([]);
  });

  test("parses headered CSV rows into plain objects by default", () => {
    const input = "host,port,note\n127.0.0.1,8080,primary\n0.0.0.0,9000,\n";
    expect(parse(input)).toEqual([
      { host: "127.0.0.1", port: "8080", note: "primary" },
      { host: "0.0.0.0", port: "9000", note: "" },
    ]);
  });

  test("parses headerless CSV rows into string arrays when hasHeaders is false", () => {
    const input = "a,b,c\n1,2,3";
    expect(parse(input, undefined, { hasHeaders: false })).toEqual([
      ["a", "b", "c"],
      ["1", "2", "3"],
    ]);
  });

  test("handles quoted fields, escaped quotes, embedded newlines, CRLF, and unicode", () => {
    const input =
      'name,quote,city\r\n"Alice ""A""", "line1\nline2",東京\r\n"Bob","a,b","Zürich"\r\n'.replace(
        ', "line1',
        ',"line1',
      );
    expect(parse(input)).toEqual([
      { name: 'Alice "A"', quote: "line1\nline2", city: "東京" },
      { name: "Bob", quote: "a,b", city: "Zürich" },
    ]);
  });

  test("fills missing trailing columns with empty strings", () => {
    expect(parse("a,b,c\n1\n")).toEqual([{ a: "1", b: "", c: "" }]);
  });

  test("supports custom single ASCII delimiters", () => {
    expect(parse("host\tport\n127.0.0.1\t8080\n", undefined, { delimiter: "\t" })).toEqual([
      { host: "127.0.0.1", port: "8080" },
    ]);
    expect(parse("a;b\n1;2", undefined, { delimiter: ";" })).toEqual([{ a: "1", b: "2" }]);
  });

  test("applies reviver bottom-up and omits properties returning undefined", () => {
    const revived = parse("name,port,drop\napp,8080,x\n", (key, currentValue) => {
      let revivedValue: unknown = currentValue;
      if (key === "port") {
        revivedValue = Number(currentValue);
      } else if (key === "drop") {
        revivedValue = undefined;
      }
      return revivedValue;
    });
    expect(revived).toEqual([{ name: "app", port: 8080 }]);
  });

  test("safely preserves __proto__ header names without mutating prototypes", () => {
    const rows = parse("__proto__,safe\npolluted,yes\n");
    expect(Array.isArray(rows)).toBe(true);
    if (Array.isArray(rows)) {
      expect(rows).toHaveLength(1);
      const firstRow: unknown = rows[0];
      expect(isPlainRecord(firstRow)).toBe(true);
      if (isPlainRecord(firstRow)) {
        expect(Object.hasOwn(firstRow, "__proto__")).toBe(true);
        expect(Object.getOwnPropertyDescriptor(firstRow, "__proto__")?.value).toBe("polluted");
      }
    }
    expect(({} as Readonly<Record<string, unknown>>)["safe"]).toBeUndefined();
  });

  test("throws SyntaxError on malformed quoted fields", () => {
    assertThrows(() => parse('a,b\n"unterminated,2'), SyntaxError);
    assertThrows(() => parse('a,b\nunquoted"quote,2'), SyntaxError);
    assertThrows(() => parse('a,b\n"closed"extra,2'), SyntaxError);
  });

  test("throws TypeError for invalid delimiters", () => {
    assertThrows(() => parse("a,b", undefined, { delimiter: "" }), TypeError);
    assertThrows(() => parse("a,b", undefined, { delimiter: ",," }), TypeError);
    assertThrows(() => parse("a,b", undefined, { delimiter: "€" }), TypeError);
  });
});

describe("CSV stringify and round-trips", () => {
  test("handles empty arrays with and without explicit headers", () => {
    expect(stringify([])).toBe("");
    expect(stringify([], null, { headers: ["host", "port"] })).toBe("host,port\n");
    expect(stringify([], null, { headers: false })).toBe("");
  });

  test("stringifies object rows, quotes special cells, and round-trips cleanly", () => {
    const rows = [
      { name: 'Alice "A"', note: "hello, world", active: true, count: 3, missing: null },
      { name: "Bob", note: "line1\nline2", active: false, count: 0 },
    ];
    const csvText = stringify(rows);
    expect(csvText).toBe(
      'name,note,active,count,missing\n"Alice ""A""","hello, world",true,3,\nBob,"line1\nline2",false,0,\n',
    );
    expect(parse(csvText)).toEqual([
      { name: 'Alice "A"', note: "hello, world", active: "true", count: "3", missing: "" },
      { name: "Bob", note: "line1\nline2", active: "false", count: "0", missing: "" },
    ]);
  });

  test("supports explicit headers, headers: false, replacer allowlist, and replacer function", () => {
    const rows = [
      { host: "127.0.0.1", port: 8080, secret: "omit" },
      { host: "0.0.0.0", port: 9000, secret: "omit" },
    ];
    expect(stringify(rows, ["port", "host"])).toBe("port,host\n8080,127.0.0.1\n9000,0.0.0.0\n");
    expect(stringify(rows, null, { headers: false })).toBe(
      "127.0.0.1,8080,omit\n0.0.0.0,9000,omit\n",
    );
    expect(
      stringify(rows, (key, currentValue) => (key === "secret" ? undefined : currentValue)),
    ).toBe("host,port\n127.0.0.1,8080\n0.0.0.0,9000\n");
  });

  test("stringifies array rows with and without explicit headers and custom delimiters", () => {
    const rows = [
      ["a", 1, true],
      ["b", null, { nested: "ok" }],
    ];
    expect(stringify(rows, null, { delimiter: ";", headers: ["col1", "col2", "col3"] })).toBe(
      'col1;col2;col3\na;1;true\nb;;"{""nested"":""ok""}"\n',
    );
    expect(stringify(rows)).toBe('a,1,true\nb,,"{""nested"":""ok""}"\n');
  });

  test("throws TypeError for non-array roots, mixed row shapes, circular data, and BigInt", () => {
    assertThrows(() => stringify({ notAnArray: true }), TypeError);
    assertThrows(() => stringify(undefined), TypeError);
    assertThrows(() => stringify([{ a: 1 }, ["array"]]), TypeError);
    assertThrows(() => stringify([1, 2, 3]), TypeError);
    assertThrows(() => stringify([{ count: 10n }]), TypeError);

    const circular: Record<string, unknown> = {};
    circular["self"] = circular;
    assertThrows(() => stringify([circular]), TypeError);
  });
});
