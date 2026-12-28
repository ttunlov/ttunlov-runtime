/**
 * `ttunlov:text/_jinja2/functions`: Built-in Jinja2 global functions (`range`,
 * `dict`, `namespace`, `lipsum`, `cycler`, `joiner`). Not part of the public
 * API surface.
 *
 * @module
 * @internal
 */

import type {
  BuiltinFunctionHandler,
  SafeString,
  TaggedCallable,
} from "ttunlov:text/_jinja2/types";
import {
  MAXIMUM_RANGE_LENGTH,
  createTaggedCallable,
  defineOwnProperty,
  getOption,
  isPlainRecord,
  isTruthy,
  markSafe,
  toCapitalized,
  unwrapSafe,
} from "ttunlov:text/_jinja2/types";

const LOREM_WORDS: readonly string[] = [
  "lorem",
  "ipsum",
  "dolor",
  "sit",
  "amet",
  "consectetur",
  "adipiscing",
  "elit",
  "sed",
  "do",
  "eiusmod",
  "tempor",
  "incididunt",
  "ut",
  "labore",
  "et",
  "dolore",
  "magna",
  "aliqua",
  "enim",
  "ad",
  "minim",
  "veniam",
  "quis",
  "nostrud",
  "exercitation",
  "ullamco",
  "laboris",
  "nisi",
  "aliquip",
  "ex",
  "ea",
  "commodo",
  "consequat",
  "duis",
  "aute",
  "irure",
  "in",
  "reprehenderit",
  "voluptate",
  "velit",
  "esse",
  "cillum",
  "fugiat",
  "nulla",
  "pariatur",
];

function builtinRange(positional: readonly unknown[]): number[] {
  let start = 0;
  let stop = 0;
  let step = 1;

  if (positional.length === 1) {
    stop = Math.trunc(Number(unwrapSafe(positional[0])));
  } else if (positional.length === 2) {
    start = Math.trunc(Number(unwrapSafe(positional[0])));
    stop = Math.trunc(Number(unwrapSafe(positional[1])));
  } else if (positional.length >= 3) {
    start = Math.trunc(Number(unwrapSafe(positional[0])));
    stop = Math.trunc(Number(unwrapSafe(positional[1])));
    step = Math.trunc(Number(unwrapSafe(positional[2])));
  } else {
    throw new Error("range() expects 1 to 3 arguments");
  }

  if (step === 0 || Number.isNaN(step)) {
    throw new Error("range() step argument must not be zero");
  }

  const values: number[] = [];
  if (step > 0) {
    for (let current = start; current < stop; current += step) {
      if (values.length >= MAXIMUM_RANGE_LENGTH) {
        throw new Error("range() exceeds maximum allowed length");
      }
      values.push(current);
    }
  } else {
    for (let current = start; current > stop; current += step) {
      if (values.length >= MAXIMUM_RANGE_LENGTH) {
        throw new Error("range() exceeds maximum allowed length");
      }
      values.push(current);
    }
  }
  return values;
}

function builtinDict(
  positional: readonly unknown[],
  keywords: Readonly<Record<string, unknown>> | undefined,
): Record<string, unknown> {
  const result: Record<string, unknown> = {};
  if (positional.length > 0) {
    const first = unwrapSafe(positional[0]);
    if (isPlainRecord(first)) {
      for (const key of Object.keys(first)) {
        defineOwnProperty(result, key, first[key]);
      }
    } else if (Array.isArray(first)) {
      for (const entry of first) {
        if (Array.isArray(entry) && entry.length >= 2) {
          defineOwnProperty(result, String(unwrapSafe(entry[0])), entry[1]);
        }
      }
    }
  }
  if (keywords !== undefined) {
    for (const key of Object.keys(keywords)) {
      defineOwnProperty(result, key, keywords[key]);
    }
  }
  return result;
}

function builtinLipsum(
  positional: readonly unknown[],
  keywords: Readonly<Record<string, unknown>> | undefined,
): SafeString | string {
  const paragraphCount = Math.max(
    1,
    Math.trunc(Number(unwrapSafe(getOption(positional, keywords, 0, "n") ?? 5))),
  );
  const useHTML = isTruthy(getOption(positional, keywords, 1, "html") ?? true);
  const minimumWords = Math.max(
    1,
    Math.trunc(Number(unwrapSafe(getOption(positional, keywords, 2, "min") ?? 20))),
  );
  const maximumWords = Math.max(
    minimumWords,
    Math.trunc(Number(unwrapSafe(getOption(positional, keywords, 3, "max") ?? 100))),
  );

  const paragraphs: string[] = [];
  let wordCursor = 0;
  for (let paragraphIndex = 0; paragraphIndex < paragraphCount; paragraphIndex += 1) {
    const span = maximumWords - minimumWords + 1;
    const wordCount = minimumWords + ((paragraphIndex * 17) % span);
    const words: string[] = [];
    for (let wordIndex = 0; wordIndex < wordCount; wordIndex += 1) {
      const word = LOREM_WORDS[wordCursor % LOREM_WORDS.length] as string;
      words.push(wordIndex === 0 ? toCapitalized(word) : word);
      wordCursor += 1;
    }
    const text = `${words.join(" ")}.`;
    paragraphs.push(useHTML ? `<p>${text}</p>` : text);
  }
  const joined = paragraphs.join("\n");
  return useHTML ? markSafe(joined) : joined;
}

function builtinCycler(positional: readonly unknown[]): Record<string, unknown> {
  const items = [...positional];
  let currentIndex = 0;

  const cyclerObject: Record<string, unknown> = {
    get current(): unknown {
      return items.length > 0 ? items[currentIndex] : undefined;
    },
    next: createTaggedCallable(() => {
      if (items.length === 0) {
        return undefined;
      }
      const value = items[currentIndex];
      currentIndex = (currentIndex + 1) % items.length;
      return value;
    }),
    reset: createTaggedCallable(() => {
      currentIndex = 0;
      return undefined;
    }),
  };
  return cyclerObject;
}

function builtinJoiner(positional: readonly unknown[]): TaggedCallable {
  const separator = String(unwrapSafe(positional[0] ?? ", "));
  let hasCalled = false;
  return createTaggedCallable(() => {
    if (!hasCalled) {
      hasCalled = true;
      return "";
    }
    return separator;
  });
}

/** Registry of built-in Jinja2 global functions keyed by function name. */
export const BUILTIN_FUNCTIONS: ReadonlyMap<string, BuiltinFunctionHandler> = new Map<
  string,
  BuiltinFunctionHandler
>([
  ["range", (positional) => builtinRange(positional)],
  ["dict", (positional, keywords) => builtinDict(positional, keywords)],
  ["namespace", (positional, keywords) => builtinDict(positional, keywords)],
  ["lipsum", (positional, keywords) => builtinLipsum(positional, keywords)],
  ["cycler", (positional) => builtinCycler(positional)],
  ["joiner", (positional) => builtinJoiner(positional)],
]);
