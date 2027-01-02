import { assertThrows } from "ttunlov:test/asserts";
import { expect } from "ttunlov:test/expect";
import { describe, test } from "ttunlov:test/runner";
import { createBundle, createBundleView, format } from "ttunlov:text/fluent";

describe("format (one-shot)", () => {
  test("formats messages with variables and useIsolating disabled", () => {
    const output = format(
      "en-US",
      "greeting = Hello, { $name }!\n",
      "greeting",
      { name: "Ada" },
      { useIsolating: false },
    );
    expect(output).toBe("Hello, Ada!");
  });

  test("formats message attributes", () => {
    const source = "login-button = Sign in\n  .aria-label = Sign in to your account\n";
    expect(
      format("en-US", source, "login-button.aria-label", undefined, { useIsolating: false }),
    ).toBe("Sign in to your account");
  });

  test("supports custom functions in one-shot format", () => {
    const output = format(
      "en-US",
      "banner = { SHOUT($word) }\n",
      "banner",
      { word: "ready" },
      {
        useIsolating: false,
        functions: {
          SHOUT: (positional) => String(positional[0] ?? "").toUpperCase(),
        },
      },
    );
    expect(output).toBe("READY");
  });
});

describe("createBundle basics & lifecycle", () => {
  test("supports locales array, useIsolating flag, hasMessage, and toStringTag", () => {
    using bundle = createBundle(["en-US", "en"], {
      useIsolating: false,
      resources: ["welcome = Welcome, { $name }!\n"],
    });
    expect(bundle.locales).toEqual(["en-US", "en"]);
    expect(bundle.useIsolating).toBe(false);
    expect(bundle.disposed).toBe(false);
    expect(Object.prototype.toString.call(bundle)).toBe("[object FluentBundle]");
    expect(bundle.hasMessage("welcome")).toBe(true);
    expect(bundle.hasMessage("missing")).toBe(false);
    expect(bundle.format("welcome", { name: "Grace" })).toBe("Welcome, Grace!");
  });

  test("inserts bidi isolation marks by default when pattern has multiple elements", () => {
    using bundle = createBundle("en-US", {
      resources: ["greeting = Hi { $name }\nonly = { $name }\n"],
    });
    expect(bundle.useIsolating).toBe(true);
    expect(bundle.format("greeting", { name: "Ada" })).toBe("Hi \u2068Ada\u2069");
    expect(bundle.format("only", { name: "Ada" })).toBe("Ada");
  });

  test("validates BCP 47 locales and function names", () => {
    assertThrows(() => {
      createBundle([]);
    }, TypeError);
    assertThrows(() => {
      createBundle("not_a_valid_locale!!!");
    }, RangeError);
    assertThrows(() => {
      createBundle("");
    }, RangeError);
    assertThrows(() => {
      createBundle("en-US", {
        // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- intentional invalid-type input for runtime validation test
        functions: { BAD: "not-a-function" as unknown as () => string },
      });
    }, TypeError);
    assertThrows(() => {
      createBundle("en-US", {
        functions: { lowercase: () => "no" },
      });
    }, RangeError);
  });

  test("throws RangeError for missing message/attribute/value and TypeError after disposal", () => {
    const bundle = createBundle("en-US", {
      useIsolating: false,
      resources: ["attr-only =\n  .title = Title\n"],
    });
    expect(bundle.hasMessage("attr-only")).toBe(true);
    expect(bundle.hasMessage("attr-only.title")).toBe(true);
    expect(bundle.hasMessage("attr-only.missing")).toBe(false);
    expect(bundle.format("attr-only.title")).toBe("Title");

    assertThrows(() => {
      bundle.format("does-not-exist");
    }, RangeError);
    assertThrows(() => {
      bundle.format("attr-only");
    }, RangeError);
    assertThrows(() => {
      bundle.format("attr-only.missing");
    }, RangeError);

    bundle[Symbol.dispose]();
    expect(bundle.disposed).toBe(true);
    bundle[Symbol.dispose]();
    assertThrows(() => {
      bundle.hasMessage("attr-only");
    }, TypeError);
    assertThrows(() => {
      bundle.format("attr-only.title");
    }, TypeError);
    assertThrows(() => {
      bundle.addResource("x = y\n");
    }, TypeError);
    assertThrows(() => {
      bundle.setFunction("FOO", () => "bar");
    }, TypeError);
  });
});

describe("FTL 1.0 syntax & multiline patterns", () => {
  test("parses comments, CRLF, block patterns, common-indent dedent, and blank lines", () => {
    const source = [
      "### Resource comment",
      "## Group comment",
      "# Message comment",
      "block =",
      "    First line",
      "      Indented second line",
      "",
      "    Fourth line   ",
      "inline = Start",
      "    Next line",
      "      Deeper",
      "",
    ].join("\r\n");

    using bundle = createBundle("en-US", { useIsolating: false, resources: [source] });
    expect(bundle.format("block")).toBe("First line\n  Indented second line\n\nFourth line");
    expect(bundle.format("inline")).toBe("Start\nNext line\n  Deeper");
  });

  test("parses string escapes, Unicode escapes, numbers, and nested placeables", () => {
    const source = [
      'escaped = { "a \\"quote\\" and \\\\ slash \\u0041 \\U01F600" }',
      'surrogate = { "\\uD800" }',
      "num-int = { -42 }",
      "num-dec = { 12.30 }",
      'nested = { { "inner" } }',
      "",
    ].join("\n");

    using bundle = createBundle("en-US", { useIsolating: false, resources: [source] });
    expect(bundle.format("escaped")).toBe('a "quote" and \\ slash A 😀');
    expect(bundle.format("surrogate")).toBe("\uFFFD");
    expect(bundle.format("num-int")).toBe("-42");
    expect(bundle.format("num-dec")).toBe("12.30");
    expect(bundle.format("nested")).toBe("inner");
  });

  test("handles message references, term references, parameterized terms, and privacy", () => {
    const source = [
      "-brand-name = { $case ->",
      "   *[nominative] Firefox",
      "    [locative] Firefoksa",
      "  }",
      "  .gender = masculine",
      "base = Base",
      "  .label = Label for { -brand-name }",
      'about = About { -brand-name } ({ -brand-name(case: "locative") })',
      "ref-msg = { base } / { base.label }",
      "gendered = { -brand-name.gender ->",
      "    [masculine] He",
      "   *[other] They",
      "  }",
      "",
    ].join("\n");

    using bundle = createBundle("en-US", { useIsolating: false, resources: [source] });
    expect(bundle.hasMessage("-brand-name")).toBe(false);
    expect(bundle.format("about")).toBe("About Firefox (Firefoksa)");
    expect(bundle.format("ref-msg")).toBe("Base / Label for Firefox");
    expect(bundle.format("gendered")).toBe("He");
  });

  test("preserves outer term parameters across nested term calls", () => {
    const source = [
      "-inner = { $innerArg }",
      '-outer = { $outerArg }-{ -inner(innerArg: "in") }-{ $outerArg }',
      'msg = { -outer(outerArg: "out") }',
      "",
    ].join("\n");

    using bundle = createBundle("en-US", { useIsolating: false, resources: [source] });
    expect(bundle.format("msg")).toBe("out-in-out");
  });
});

describe("select expressions & plurals", () => {
  test("matches exact numbers, CLDR plural categories, strings, and defaults", () => {
    const source = [
      "emails = { $count ->",
      "    [0] No unread emails.",
      "    [one] One unread email.",
      "   *[other] { $count } unread emails.",
      "  }",
      "pronoun = { $gender ->",
      "    [male] he",
      "    [female] she",
      "   *[other] they",
      "  }",
      "",
    ].join("\n");

    using bundle = createBundle("en-US", { useIsolating: false, resources: [source] });
    expect(bundle.format("emails", { count: 0 })).toBe("No unread emails.");
    expect(bundle.format("emails", { count: 1 })).toBe("One unread email.");
    expect(bundle.format("emails", { count: 5 })).toBe("5 unread emails.");
    expect(bundle.format("pronoun", { gender: "female" })).toBe("she");
    expect(bundle.format("pronoun", { gender: "unknown" })).toBe("they");

    const missingSelector = bundle.formatWithErrors("pronoun");
    expect(missingSelector.value).toBe("they");
    expect(missingSelector.errors.length).toBeGreaterThan(0);
  });

  test("forwards NUMBER() options into Intl.PluralRules selection", () => {
    const source = [
      "score = { NUMBER($n, minimumFractionDigits: 1) ->",
      "    [one] singular",
      "   *[other] plural",
      "  }",
      'rank = { NUMBER($n, type: "ordinal") ->',
      "    [one] { $n }st",
      "    [two] { $n }nd",
      "    [few] { $n }rd",
      "   *[other] { $n }th",
      "  }",
      "",
    ].join("\n");
    using bundle = createBundle("en-US", { useIsolating: false, resources: [source] });
    const expectedCategory = new Intl.PluralRules("en-US", {
      minimumFractionDigits: 1,
    }).select(1);
    expect(bundle.format("score", { n: 1 })).toBe(
      expectedCategory === "one" ? "singular" : "plural",
    );
    expect(bundle.format("rank", { n: 1 })).toBe("1st");
    expect(bundle.format("rank", { n: 2 })).toBe("2nd");
    expect(bundle.format("rank", { n: 3 })).toBe("3rd");
    expect(bundle.format("rank", { n: 4 })).toBe("4th");
  });
});

describe("built-in and custom functions", () => {
  test("supports NUMBER() and DATETIME() built-ins", () => {
    const source = [
      "pi = { NUMBER($value, minimumFractionDigits: 2, maximumFractionDigits: 2) }",
      'plain = { NUMBER($value, useGrouping: "false") }',
      'date = { DATETIME($ts, timeZone: "UTC", year: "numeric", month: "2-digit", day: "2-digit") }',
      "",
    ].join("\n");

    using bundle = createBundle("en-US", { useIsolating: false, resources: [source] });
    expect(bundle.format("pi", { value: Math.PI })).toBe("3.14");
    expect(bundle.format("plain", { value: 12345 })).toBe("12345");
    const timestamp = Date.UTC(2025, 0, 15);
    const expectedDate = new Intl.DateTimeFormat("en-US", {
      timeZone: "UTC",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    }).format(timestamp);
    expect(bundle.format("date", { ts: timestamp })).toBe(expectedDate);
  });

  test("registers custom functions via setFunction with positional and named arguments", () => {
    using bundle = createBundle("en-US", {
      useIsolating: false,
      resources: ['tag = { WRAP($label, prefix: "[") }\nboom = { FAIL() }\n'],
    });
    bundle.setFunction("WRAP", (positional, named) => {
      const prefix = String(named["prefix"] ?? "");
      return `${prefix}${String(positional[0] ?? "")}]`;
    });
    bundle.setFunction("FAIL", () => {
      throw new Error("boom");
    });
    expect(bundle.format("tag", { label: "ok" })).toBe("[ok]");

    const failed = bundle.formatWithErrors("boom");
    expect(failed.value).toBe("{FAIL()}");
    expect(failed.errors.length).toBeGreaterThan(0);
  });
});

describe("error collection, overrides, cycles & prototype safety", () => {
  test("addResource handles overrides, duplicates, and syntax error recovery", () => {
    using bundle = createBundle("en-US", { useIsolating: false });
    expect(bundle.addResource("title = First\n")).toEqual([]);
    const duplicateErrors = bundle.addResource("title = Second\n");
    expect(duplicateErrors.length).toBeGreaterThan(0);
    expect(bundle.format("title")).toBe("First");

    expect(bundle.addResource("title = Second\n", { allowOverrides: true })).toEqual([]);
    expect(bundle.format("title")).toBe("Second");

    const mixedSource = ["before = OK before", "broken = { $unclosed", "after = OK after", ""].join(
      "\n",
    );
    const syntaxErrors = bundle.addResource(mixedSource);
    expect(syntaxErrors.length).toBeGreaterThan(0);
    expect(bundle.format("before")).toBe("OK before");
    expect(bundle.format("after")).toBe("OK after");
  });

  test("formats attributes and returns non-fatal errors from formatWithErrors", () => {
    using bundle = createBundle("en-US", {
      useIsolating: false,
      resources: ["button = Save\n  .title = Save { $file }\n  .aria-label = Save document\n"],
    });
    expect(bundle.formatAttributes("button", { file: "notes.md" })).toEqual({
      title: "Save notes.md",
      "aria-label": "Save document",
    });
    const cleanResult = bundle.formatWithErrors("button");
    expect(cleanResult.value).toBe("Save");
    expect(cleanResult.errors).toEqual([]);

    const missingVariableResult = bundle.formatWithErrors("button.title");
    expect(missingVariableResult.value).toBe("Save {$file}");
    expect(missingVariableResult.errors.length).toBeGreaterThan(0);
  });

  test("detects direct and mutual cyclic references without infinite recursion", () => {
    const source = ["self = { self }", "alpha = { beta }", "beta = { alpha }", ""].join("\n");
    using bundle = createBundle("en-US", { useIsolating: false, resources: [source] });
    const selfResult = bundle.formatWithErrors("self");
    expect(selfResult.value).toBe("{???}");
    expect(selfResult.errors.length).toBeGreaterThan(0);

    const mutualResult = bundle.formatWithErrors("alpha");
    expect(mutualResult.value).toBe("{???}");
    expect(mutualResult.errors.length).toBeGreaterThan(0);
  });

  test("uses prototype-safe lookups for variable and attribute names", () => {
    using bundle = createBundle("en-US", {
      useIsolating: false,
      resources: ["proto-test = { $toString } { $constructor }\n  .constructor = safe\n"],
    });
    const missing = bundle.formatWithErrors("proto-test", {});
    expect(missing.value).toBe("{$toString} {$constructor}");
    expect(missing.errors).toHaveLength(2);
    expect(bundle.formatAttributes("proto-test")).toEqual({ constructor: "safe" });
  });
});

describe("createBundleView", () => {
  test("resolves messages and merges attributes in priority order", () => {
    using primary = createBundle("fr", {
      useIsolating: false,
      resources: [
        "greeting = Bonjour, { $name }!\nbutton = Enregistrer\n  .aria-label = Enregistrer\n",
      ],
    });
    using fallback = createBundle(["en-US", "fr"], {
      useIsolating: false,
      resources: [
        "greeting = Hello, { $name }!\nfarewell = Goodbye!\nbutton = Save\n  .aria-label = Save\n  .title = Save file\n",
      ],
    });

    const view = createBundleView([primary, fallback]);
    expect(Object.prototype.toString.call(view)).toBe("[object FluentBundleView]");
    expect(view.bundles).toHaveLength(2);
    expect(view.locales).toEqual(["fr", "en-US"]);
    expect(view.hasMessage("greeting")).toBe(true);
    expect(view.hasMessage("farewell")).toBe(true);
    expect(view.hasMessage("unknown")).toBe(false);
    expect(view.format("greeting", { name: "Ada" })).toBe("Bonjour, Ada!");
    expect(view.format("farewell")).toBe("Goodbye!");
    expect(view.formatAttributes("button")).toEqual({
      "aria-label": "Enregistrer",
      title: "Save file",
    });

    assertThrows(() => {
      view.format("unknown");
    }, RangeError);
    assertThrows(() => {
      view.formatAttributes("unknown");
    }, RangeError);
  });

  test("throws TypeError when bundles array is empty", () => {
    assertThrows(() => {
      createBundleView([]);
    }, TypeError);
  });
});
