import { expect } from "ttunlov:test/expect";
import { describe, test } from "ttunlov:test/runner";
import {
  toCamelCase,
  toCapitalized,
  toKebabCase,
  toPascalCase,
  toSnakeCase,
  toTitleCase,
} from "ttunlov:text/case";

const IDENTIFIER_CASE_SUITES: readonly {
  readonly cases: readonly (readonly [string, string])[];
  readonly name: string;
  readonly transform: (input: string) => string;
}[] = [
  {
    name: "toCamelCase",
    transform: toCamelCase,
    cases: [
      ["background-color", "backgroundColor"],
      ["user_profile_id", "userProfileId"],
      ["SignKey", "signKey"],
      ["hello world example", "helloWorldExample"],
      ["alreadyCamel", "alreadyCamel"],
      ["HTTPServer", "httpServer"],
      ["parseJSONResponse", "parseJsonResponse"],
      ["node2Web", "node2Web"],
      ["", ""],
      ["   ", ""],
      ["---___", ""],
      ["  leading-and_trailing  ", "leadingAndTrailing"],
    ],
  },
  {
    name: "toKebabCase",
    transform: toKebabCase,
    cases: [
      ["signKey", "sign-key"],
      ["backgroundColor", "background-color"],
      ["UserProfileID", "user-profile-id"],
      ["hello_world example", "hello-world-example"],
      ["HTTPServer", "http-server"],
      ["foo--bar__baz", "foo-bar-baz"],
      ["", ""],
      ["___", ""],
    ],
  },
  {
    name: "toSnakeCase",
    transform: toSnakeCase,
    cases: [
      ["signKey", "sign_key"],
      ["HTTPServer", "http_server"],
      ["background-color", "background_color"],
      ["hello world", "hello_world"],
      ["", ""],
      ["---", ""],
      ["parseJSON2", "parse_json2"],
    ],
  },
  {
    name: "toPascalCase",
    transform: toPascalCase,
    cases: [
      ["sign-key", "SignKey"],
      ["background_color", "BackgroundColor"],
      ["httpServer", "HttpServer"],
      ["hello world", "HelloWorld"],
      ["HTTPServer", "HttpServer"],
      ["", ""],
      ["  --  ", ""],
    ],
  },
];

for (const suite of IDENTIFIER_CASE_SUITES) {
  describe(suite.name, () => {
    test("converts identifiers, acronyms, empty strings, and repeated delimiters", () => {
      for (const [input, expected] of suite.cases) {
        expect(suite.transform(input)).toBe(expected);
      }
    });
  });
}

describe("toTitleCase", () => {
  test("converts ASCII and Unicode words while preserving delimiters", () => {
    expect(toTitleCase("hello world")).toBe("Hello World");
    expect(toTitleCase("hELLO wORLD, café-bar")).toBe("Hello World, Café-Bar");
    expect(toTitleCase("")).toBe("");
  });
});

describe("toCapitalized", () => {
  test("uppercases first character and lowercases remainder", () => {
    expect(toCapitalized("hello WORLD")).toBe("Hello world");
    expect(toCapitalized("a")).toBe("A");
    expect(toCapitalized("")).toBe("");
  });
});
