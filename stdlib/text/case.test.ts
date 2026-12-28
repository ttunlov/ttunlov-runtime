import { expect } from "ttunlov:test/expect";
import { describe, test } from "ttunlov:test/runner";
import { toCamelCase, toKebabCase, toPascalCase, toSnakeCase } from "ttunlov:text/case";

describe("toCamelCase", () => {
  test("converts kebab-case, snake_case, PascalCase, and spaces", () => {
    expect(toCamelCase("background-color")).toBe("backgroundColor");
    expect(toCamelCase("user_profile_id")).toBe("userProfileId");
    expect(toCamelCase("SignKey")).toBe("signKey");
    expect(toCamelCase("hello world example")).toBe("helloWorldExample");
    expect(toCamelCase("alreadyCamel")).toBe("alreadyCamel");
  });

  test("handles acronyms and digits", () => {
    expect(toCamelCase("HTTPServer")).toBe("httpServer");
    expect(toCamelCase("parseJSONResponse")).toBe("parseJsonResponse");
    expect(toCamelCase("node2Web")).toBe("node2Web");
  });

  test("handles empty and delimiter-only input", () => {
    expect(toCamelCase("")).toBe("");
    expect(toCamelCase("   ")).toBe("");
    expect(toCamelCase("---___")).toBe("");
    expect(toCamelCase("  leading-and_trailing  ")).toBe("leadingAndTrailing");
  });
});

describe("toKebabCase", () => {
  test("converts camelCase, PascalCase, snake_case, and spaces", () => {
    expect(toKebabCase("signKey")).toBe("sign-key");
    expect(toKebabCase("backgroundColor")).toBe("background-color");
    expect(toKebabCase("UserProfileID")).toBe("user-profile-id");
    expect(toKebabCase("hello_world example")).toBe("hello-world-example");
  });

  test("handles acronyms, empty strings, and repeated delimiters", () => {
    expect(toKebabCase("HTTPServer")).toBe("http-server");
    expect(toKebabCase("foo--bar__baz")).toBe("foo-bar-baz");
    expect(toKebabCase("")).toBe("");
    expect(toKebabCase("___")).toBe("");
  });
});

describe("toSnakeCase", () => {
  test("converts camelCase, PascalCase, kebab-case, and spaces", () => {
    expect(toSnakeCase("signKey")).toBe("sign_key");
    expect(toSnakeCase("HTTPServer")).toBe("http_server");
    expect(toSnakeCase("background-color")).toBe("background_color");
    expect(toSnakeCase("hello world")).toBe("hello_world");
  });

  test("handles empty and delimiter-only input", () => {
    expect(toSnakeCase("")).toBe("");
    expect(toSnakeCase("---")).toBe("");
    expect(toSnakeCase("parseJSON2")).toBe("parse_json2");
  });
});

describe("toPascalCase", () => {
  test("converts kebab-case, snake_case, camelCase, and spaces", () => {
    expect(toPascalCase("sign-key")).toBe("SignKey");
    expect(toPascalCase("background_color")).toBe("BackgroundColor");
    expect(toPascalCase("httpServer")).toBe("HttpServer");
    expect(toPascalCase("hello world")).toBe("HelloWorld");
  });

  test("handles acronyms and empty input", () => {
    expect(toPascalCase("HTTPServer")).toBe("HttpServer");
    expect(toPascalCase("")).toBe("");
    expect(toPascalCase("  --  ")).toBe("");
  });
});
