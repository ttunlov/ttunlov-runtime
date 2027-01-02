/**
 * Parses and canonicalizes cross-platform keyboard shortcut strings.
 *
 * @module ttunlov:app/accelerator
 */

/**
 * Thrown synchronously by `parseAccelerator()` and `canonicalizeAccelerator()` when an
 * accelerator string is empty, contains whitespace padding, empty segments, unknown or
 * conflicting modifiers, or an unrecognized key token.
 *
 * Inherited `Error` properties:
 * - `cause`: Underlying cause when `options?.cause` is provided.
 * - `message`: Diagnostic message.
 * - `name`: Always `"AcceleratorError"`.
 * - `stack`: Error stack trace.
 *
 * @example
 * ```ts
 * import { AcceleratorError, parseAccelerator } from "ttunlov:app/accelerator";
 *
 * try {
 *   parseAccelerator("CmdOrCtrl+Ctrl+S");
 * } catch (error: unknown) {
 *   if (error instanceof AcceleratorError) {
 *     console.error(`Invalid shortcut: ${error.message}`);
 *   } else {
 *     throw error;
 *   }
 * }
 * ```
 */
export class AcceleratorError extends Error {
  /**
   * Creates a new `AcceleratorError` with `name === "AcceleratorError"`.
   *
   * @param message Diagnostic message.
   * @param options Standard `ErrorOptions` (`{ readonly cause?: unknown }`).
   */
  constructor(message?: string, options?: Readonly<ErrorOptions>) {
    super(message, options);
    this.name = "AcceleratorError";
  }
}

/**
 * Canonical keyboard modifier token used in parsed accelerators.
 *
 * @example
 * ```ts
 * import type { AcceleratorModifier } from "ttunlov:app/accelerator";
 * import { parseAccelerator } from "ttunlov:app/accelerator";
 *
 * const parsed = parseAccelerator("CommandOrControl+Shift+K");
 * const modifiers: readonly AcceleratorModifier[] = parsed.modifiers;
 * console.log(`Modifiers: ${modifiers.join("+")}`);
 * ```
 */
export type AcceleratorModifier = "CmdOrCtrl" | "Ctrl" | "Alt" | "Shift" | "Super";

/**
 * Structured representation of a validated and canonicalized keyboard accelerator.
 *
 * @example
 * ```ts
 * import type { Accelerator } from "ttunlov:app/accelerator";
 * import { parseAccelerator } from "ttunlov:app/accelerator";
 *
 * const shortcut: Accelerator = parseAccelerator("shift+ctrl+s");
 * console.log(`Canonical: ${shortcut.canonical}, key: ${shortcut.key}`);
 * ```
 */
export interface Accelerator {
  /** Canonical string with sorted modifiers and normalized key token (e.g. `"CmdOrCtrl+Shift+S"`). */
  readonly canonical: string;
  /** Canonicalized non-modifier key token (e.g. `"S"`, `"F12"`, `"Enter"`). */
  readonly key: string;
  /** Deduplicated, lexicographically sorted canonical modifiers. */
  readonly modifiers: readonly AcceleratorModifier[];
}

const NAMED_ACCELERATOR_KEYS: ReadonlyMap<string, string> = new Map<string, string>([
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
]);

function canonicalizeModifier(rawModifier: string): AcceleratorModifier | undefined {
  const lower = rawModifier.toLowerCase();
  if (lower === "cmdorctrl" || lower === "commandorcontrol" || lower === "primary") {
    return "CmdOrCtrl";
  }
  if (lower === "ctrl" || lower === "control") {
    return "Ctrl";
  }
  if (lower === "alt" || lower === "option") {
    return "Alt";
  }
  if (lower === "shift") {
    return "Shift";
  }
  if (lower === "super" || lower === "meta" || lower === "cmd" || lower === "command") {
    return "Super";
  }
  return undefined;
}

function isAsciiAlphanumeric(characterCode: number): boolean {
  return (
    (characterCode >= 48 && characterCode <= 57) ||
    (characterCode >= 65 && characterCode <= 90) ||
    (characterCode >= 97 && characterCode <= 122)
  );
}

function isAsciiPunctuationExcludingPlus(characterCode: number): boolean {
  return (
    characterCode !== 43 &&
    ((characterCode >= 33 && characterCode <= 47) ||
      (characterCode >= 58 && characterCode <= 64) ||
      (characterCode >= 91 && characterCode <= 96) ||
      (characterCode >= 123 && characterCode <= 126))
  );
}

function canonicalizeKeyToken(rawKey: string): string | undefined {
  if (rawKey.length === 1) {
    // oxlint-disable-next-line unicorn/prefer-code-point -- ASCII-only charCodeAt lookup
    const characterCode = rawKey.charCodeAt(0);
    if (isAsciiAlphanumeric(characterCode)) {
      return rawKey.toUpperCase();
    }
    if (isAsciiPunctuationExcludingPlus(characterCode)) {
      return rawKey;
    }
    return undefined;
  }

  const firstCharacter = rawKey.charAt(0);
  if ((firstCharacter === "F" || firstCharacter === "f") && rawKey.length >= 2) {
    const numberText = rawKey.slice(1);
    if (/^\d+$/u.test(numberText)) {
      const functionNumber = Math.trunc(Number(numberText));
      if (functionNumber >= 1 && functionNumber <= 24) {
        return `F${String(functionNumber)}`;
      }
    }
  }

  return NAMED_ACCELERATOR_KEYS.get(rawKey.toLowerCase());
}

/**
 * Validates and parses a keyboard shortcut string into canonical modifiers, key, and string form.
 *
 * Accepts modifier aliases (`CommandOrControl`/`primary` -> `CmdOrCtrl`, `Control` -> `Ctrl`,
 * `Option` -> `Alt`, `Meta`/`Cmd`/`Command` -> `Super`), ASCII letters/digits/punctuation
 * (except raw `+`, which must be spelled `Plus`), function keys `F1`–`F24`, and common named keys.
 *
 * @param rawAccelerator Shortcut string such as `"CmdOrCtrl+Shift+S"` or `"Alt+F4"`.
 * @returns Parsed `Accelerator` with sorted modifiers and canonical key.
 * @throws `AcceleratorError` When syntax is empty, padded, malformed, or uses unknown/conflicting tokens.
 *
 * @example
 * ```ts
 * import { parseAccelerator } from "ttunlov:app/accelerator";
 *
 * const save = parseAccelerator("primary+s");
 * console.log(`${save.canonical} -> modifiers=[${save.modifiers.join(", ")}] key=${save.key}`);
 * ```
 */
export function parseAccelerator(rawAccelerator: string): Accelerator {
  if (rawAccelerator.trim().length === 0) {
    throw new AcceleratorError("Accelerator string must not be empty");
  }
  if (rawAccelerator.trim() !== rawAccelerator) {
    throw new AcceleratorError(
      `Accelerator '${rawAccelerator}' must not have leading or trailing whitespace`,
    );
  }

  const segments = rawAccelerator.split("+");
  for (const segment of segments) {
    if (segment === "") {
      throw new AcceleratorError(
        `Accelerator '${rawAccelerator}' contains an empty modifier or key segment`,
      );
    }
  }

  const rawKey = segments.at(-1);
  if (rawKey === undefined) {
    throw new AcceleratorError(`Accelerator '${rawAccelerator}' is empty`);
  }

  const seenModifiers = new Set<AcceleratorModifier>();
  for (let index = 0; index < segments.length - 1; index += 1) {
    const rawModifier = segments[index];
    if (rawModifier === undefined) {
      continue;
    }
    const canonicalModifier = canonicalizeModifier(rawModifier);
    if (canonicalModifier === undefined) {
      throw new AcceleratorError(
        `Unknown modifier '${rawModifier}' in accelerator '${rawAccelerator}'`,
      );
    }
    const conflictsWithExisting =
      (canonicalModifier === "CmdOrCtrl" &&
        (seenModifiers.has("Ctrl") || seenModifiers.has("Super"))) ||
      ((canonicalModifier === "Ctrl" || canonicalModifier === "Super") &&
        seenModifiers.has("CmdOrCtrl"));
    if (conflictsWithExisting) {
      throw new AcceleratorError(
        `Duplicate modifier '${rawModifier}' conflicts with existing modifier in '${rawAccelerator}'`,
      );
    }
    if (seenModifiers.has(canonicalModifier)) {
      throw new AcceleratorError(
        `Duplicate modifier '${rawModifier}' in accelerator '${rawAccelerator}'`,
      );
    }
    seenModifiers.add(canonicalModifier);
  }

  const canonicalKey = canonicalizeKeyToken(rawKey);
  if (canonicalKey === undefined) {
    throw new AcceleratorError(`Invalid key token '${rawKey}' in accelerator '${rawAccelerator}'`);
  }

  const sortedModifiers = Array.from(seenModifiers).toSorted();
  const canonical =
    sortedModifiers.length === 0 ? canonicalKey : `${sortedModifiers.join("+")}+${canonicalKey}`;
  return {
    modifiers: sortedModifiers,
    key: canonicalKey,
    canonical,
  };
}

/**
 * Validates an accelerator string and returns its canonical string form.
 *
 * @param rawAccelerator Shortcut string such as `"shift+commandorcontrol+p"`.
 * @returns Canonical accelerator string (e.g. `"CmdOrCtrl+Shift+P"`).
 * @throws `AcceleratorError` When `rawAccelerator` is invalid.
 *
 * @example
 * ```ts
 * import { canonicalizeAccelerator } from "ttunlov:app/accelerator";
 *
 * console.log(canonicalizeAccelerator("option+arrowdown")); // "Alt+Down"
 * ```
 */
export function canonicalizeAccelerator(rawAccelerator: string): string {
  return parseAccelerator(rawAccelerator).canonical;
}
