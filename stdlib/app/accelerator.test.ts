/**
 * Tests for `ttunlov:app/accelerator` covering accelerator parsing, modifier aliases,
 * canonical sorting, key normalization, function keys, punctuation, and error reporting.
 */
import {
  AcceleratorError,
  canonicalizeAccelerator,
  parseAccelerator,
} from "ttunlov:app/accelerator";
import { assertThrows } from "ttunlov:test/asserts";
import { expect } from "ttunlov:test/expect";
import { describe, test } from "ttunlov:test/runner";

describe("ttunlov:app/accelerator", () => {
  test("AcceleratorError sets name, message, and cause", () => {
    const defaultError = new AcceleratorError();
    expect(defaultError).toBeInstanceOf(Error);
    expect(defaultError).toBeInstanceOf(AcceleratorError);
    expect(defaultError.name).toBe("AcceleratorError");
    expect(defaultError.message).toBe("");

    const rootCause = new TypeError("bad token");
    const wrappedError = new AcceleratorError("invalid shortcut", { cause: rootCause });
    expect(wrappedError.message).toBe("invalid shortcut");
    expect(wrappedError.cause).toBe(rootCause);
    expect(wrappedError.stack).toBeDefined();
  });

  test("normalizes modifier aliases case-insensitively", () => {
    expect(canonicalizeAccelerator("cmdorctrl+s")).toBe("CmdOrCtrl+S");
    expect(canonicalizeAccelerator("CommandOrControl+s")).toBe("CmdOrCtrl+S");
    expect(canonicalizeAccelerator("primary+s")).toBe("CmdOrCtrl+S");
    expect(canonicalizeAccelerator("ctrl+k")).toBe("Ctrl+K");
    expect(canonicalizeAccelerator("Control+K")).toBe("Ctrl+K");
    expect(canonicalizeAccelerator("alt+a")).toBe("Alt+A");
    expect(canonicalizeAccelerator("Option+a")).toBe("Alt+A");
    expect(canonicalizeAccelerator("shift+z")).toBe("Shift+Z");
    expect(canonicalizeAccelerator("super+q")).toBe("Super+Q");
    expect(canonicalizeAccelerator("meta+q")).toBe("Super+Q");
    expect(canonicalizeAccelerator("cmd+q")).toBe("Super+Q");
    expect(canonicalizeAccelerator("Command+q")).toBe("Super+Q");
  });

  test("sorts modifiers lexicographically and returns structured accelerator", () => {
    const parsed = parseAccelerator("shift+control+option+s");
    expect(parsed.modifiers).toEqual(["Alt", "Ctrl", "Shift"]);
    expect(parsed.key).toBe("S");
    expect(parsed.canonical).toBe("Alt+Ctrl+Shift+S");

    const primaryParsed = parseAccelerator("shift+primary+p");
    expect(primaryParsed.modifiers).toEqual(["CmdOrCtrl", "Shift"]);
    expect(primaryParsed.key).toBe("P");
    expect(primaryParsed.canonical).toBe("CmdOrCtrl+Shift+P");
  });

  test("parses single alphanumeric and punctuation keys without modifiers", () => {
    const letter = parseAccelerator("a");
    expect(letter.modifiers).toEqual([]);
    expect(letter.key).toBe("A");
    expect(letter.canonical).toBe("A");

    const digit = parseAccelerator("7");
    expect(digit.modifiers).toEqual([]);
    expect(digit.key).toBe("7");
    expect(digit.canonical).toBe("7");

    expect(canonicalizeAccelerator("Ctrl+-")).toBe("Ctrl+-");
    expect(canonicalizeAccelerator("Ctrl+/")).toBe("Ctrl+/");
    expect(canonicalizeAccelerator("Ctrl+,")).toBe("Ctrl+,");
    expect(canonicalizeAccelerator("Ctrl+.")).toBe("Ctrl+.");
    expect(canonicalizeAccelerator("Ctrl+=")).toBe("Ctrl+=");
    expect(canonicalizeAccelerator("Ctrl+;")).toBe("Ctrl+;");
    expect(canonicalizeAccelerator("Ctrl+[")).toBe("Ctrl+[");
    expect(canonicalizeAccelerator("Ctrl+]")).toBe("Ctrl+]");
  });

  test("normalizes named keys and aliases", () => {
    const namedCases: readonly (readonly [string, string])[] = [
      ["enter", "Enter"],
      ["return", "Enter"],
      ["escape", "Escape"],
      ["esc", "Escape"],
      ["tab", "Tab"],
      ["space", "Space"],
      ["backspace", "Backspace"],
      ["delete", "Delete"],
      ["insert", "Insert"],
      ["home", "Home"],
      ["end", "End"],
      ["pageup", "PageUp"],
      ["pagedown", "PageDown"],
      ["up", "Up"],
      ["arrowup", "Up"],
      ["down", "Down"],
      ["arrowdown", "Down"],
      ["left", "Left"],
      ["arrowleft", "Left"],
      ["right", "Right"],
      ["arrowright", "Right"],
      ["plus", "Plus"],
      ["minus", "Minus"],
      ["equal", "Equal"],
      ["comma", "Comma"],
      ["period", "Period"],
      ["slash", "Slash"],
      ["backslash", "Backslash"],
      ["semicolon", "Semicolon"],
      ["quote", "Quote"],
      ["bracketleft", "BracketLeft"],
      ["bracketright", "BracketRight"],
      ["backquote", "Backquote"],
    ];

    for (const [inputKey, expectedKey] of namedCases) {
      const parsed = parseAccelerator(`Alt+${inputKey}`);
      expect(parsed.key).toBe(expectedKey);
      expect(parsed.canonical).toBe(`Alt+${expectedKey}`);
    }
  });

  test("accepts function keys F1 through F24", () => {
    expect(canonicalizeAccelerator("f1")).toBe("F1");
    expect(canonicalizeAccelerator("Alt+f4")).toBe("Alt+F4");
    expect(canonicalizeAccelerator("Shift+F12")).toBe("Shift+F12");
    expect(canonicalizeAccelerator("F24")).toBe("F24");

    for (let functionNumber = 1; functionNumber <= 24; functionNumber += 1) {
      const parsed = parseAccelerator(`f${String(functionNumber)}`);
      expect(parsed.key).toBe(`F${String(functionNumber)}`);
    }
  });

  test("rejects empty, padded, and malformed segments", () => {
    assertThrows(() => parseAccelerator(""), AcceleratorError);
    assertThrows(() => parseAccelerator("   "), AcceleratorError);
    assertThrows(() => parseAccelerator(" Ctrl+S"), AcceleratorError);
    assertThrows(() => parseAccelerator("Ctrl+S "), AcceleratorError);
    assertThrows(() => parseAccelerator("Ctrl++S"), AcceleratorError);
    assertThrows(() => parseAccelerator("+S"), AcceleratorError);
    assertThrows(() => parseAccelerator("Ctrl+"), AcceleratorError);
    assertThrows(() => parseAccelerator("+"), AcceleratorError);
  });

  test("rejects unknown, duplicate, and conflicting modifiers", () => {
    assertThrows(() => parseAccelerator("Hyper+S"), AcceleratorError);
    assertThrows(() => parseAccelerator("Ctrl+Control+S"), AcceleratorError);
    assertThrows(() => parseAccelerator("Alt+Option+K"), AcceleratorError);
    assertThrows(() => parseAccelerator("Super+Meta+X"), AcceleratorError);
    assertThrows(() => parseAccelerator("Shift+Shift+A"), AcceleratorError);
    assertThrows(() => parseAccelerator("CmdOrCtrl+Ctrl+S"), AcceleratorError);
    assertThrows(() => parseAccelerator("Ctrl+CmdOrCtrl+S"), AcceleratorError);
    assertThrows(() => parseAccelerator("CmdOrCtrl+Super+S"), AcceleratorError);
    assertThrows(() => parseAccelerator("Super+CmdOrCtrl+S"), AcceleratorError);
  });

  test("rejects invalid key tokens", () => {
    assertThrows(() => parseAccelerator("F0"), AcceleratorError);
    assertThrows(() => parseAccelerator("F25"), AcceleratorError);
    assertThrows(() => parseAccelerator("Fabc"), AcceleratorError);
    assertThrows(() => parseAccelerator("UnknownKey"), AcceleratorError);
    assertThrows(() => parseAccelerator("Ctrl+é"), AcceleratorError);
    assertThrows(() => parseAccelerator("Ctrl+ "), AcceleratorError);
  });
});
