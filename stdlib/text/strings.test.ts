import { expect } from "ttunlov:test/expect";
import { describe, test } from "ttunlov:test/runner";
import { trimCharacters, trimEndCharacters, trimStartCharacters } from "ttunlov:text/strings";

describe("ttunlov:text/strings", () => {
  test("trimCharacters trims custom ASCII, Unicode code points, or default whitespace", () => {
    expect(trimCharacters("  hello world  ")).toBe("hello world");
    expect(trimCharacters("///path/to/file///", "/")).toBe("path/to/file");
    expect(trimCharacters("_-hello-_", "_-")).toBe("hello");
    expect(trimCharacters("✨✨hello✨✨", "✨")).toBe("hello");
    expect(trimCharacters("😀😀hello😀", "😀")).toBe("hello");
    expect(trimCharacters("hello", "")).toBe("hello");
    expect(trimCharacters("///", "/")).toBe("");
    expect(trimCharacters("", "/")).toBe("");
  });

  test("trimStartCharacters trims only leading characters or whitespace", () => {
    expect(trimStartCharacters("  hello  ")).toBe("hello  ");
    expect(trimStartCharacters("0004200", "0")).toBe("4200");
    expect(trimStartCharacters("😀😀hi😀", "😀")).toBe("hi😀");
    expect(trimStartCharacters("hello", "")).toBe("hello");
  });

  test("trimEndCharacters trims only trailing characters or whitespace", () => {
    expect(trimEndCharacters("  hello  ")).toBe("  hello");
    expect(trimEndCharacters("!!hello!!!", "!")).toBe("!!hello");
    expect(trimEndCharacters("😀hi😀😀", "😀")).toBe("😀hi");
    expect(trimEndCharacters("hello", "")).toBe("hello");
  });
});
