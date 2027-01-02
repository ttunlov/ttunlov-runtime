/** Implements the fetch `Headers` container and header pair conversion helpers.
 *
 * @module ttunlov:web/_fetch/headers
 * @internal
 */

import type { HTTPHeaderPair } from "./types.ts";

/** Internal implementation of the global `Headers` class. */
export class HeadersImplementation {
  readonly headerEntries: [string, string][] = [];

  constructor(init?: HeadersInit) {
    if (init === undefined) {
      return;
    }
    if (init instanceof HeadersImplementation) {
      for (let index = 0; index < init.headerEntries.length; index += 1) {
        const pair = init.headerEntries[index];
        if (pair !== undefined) {
          this.append(pair[0], pair[1]);
        }
      }
      return;
    }
    if (Array.isArray(init)) {
      for (let index = 0; index < init.length; index += 1) {
        const tuple = init[index];
        if (tuple !== undefined) {
          this.append(tuple[0], tuple[1]);
        }
      }
      return;
    }
    // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- HeadersInit record branch after array and HeadersImplementation checks
    const recordEntries = Object.entries(init as Record<string, string>);
    for (let index = 0; index < recordEntries.length; index += 1) {
      const entry = recordEntries[index];
      if (entry !== undefined) {
        this.append(entry[0], entry[1]);
      }
    }
  }

  #uniqueEntries(): [string, string][] {
    const snapshot: [string, string][] = [];
    const keysSeen = new Set<string>();
    for (let index = 0; index < this.headerEntries.length; index += 1) {
      const entry = this.headerEntries[index];
      if (entry !== undefined && !keysSeen.has(entry[0])) {
        keysSeen.add(entry[0]);
        const combined = this.get(entry[0]);
        if (combined !== null) {
          snapshot.push([entry[0], combined]);
        }
      }
    }
    return snapshot;
  }

  append(name: string, value: string): void {
    this.headerEntries.push([name.toLowerCase(), value]);
  }

  delete(name: string): void {
    const lower = name.toLowerCase();
    for (let index = this.headerEntries.length - 1; index >= 0; index -= 1) {
      const entry = this.headerEntries[index];
      if (entry !== undefined && entry[0] === lower) {
        this.headerEntries.splice(index, 1);
      }
    }
  }

  entries(): IterableIterator<[string, string]> {
    return this.#uniqueEntries().values();
  }

  forEach(
    callbackfn: (value: string, key: string, parent: Headers) => void,
    thisArg?: unknown,
  ): void {
    const pairs = this.#uniqueEntries();
    for (let index = 0; index < pairs.length; index += 1) {
      const pair = pairs[index];
      if (pair !== undefined) {
        callbackfn.call(thisArg, pair[1], pair[0], this);
      }
    }
  }

  get(name: string): string | null {
    const lower = name.toLowerCase();
    const values: string[] = [];
    for (let index = 0; index < this.headerEntries.length; index += 1) {
      const entry = this.headerEntries[index];
      if (entry !== undefined && entry[0] === lower) {
        values.push(entry[1]);
      }
    }
    return values.length === 0 ? null : values.join(", ");
  }

  getSetCookie(): string[] {
    const cookies: string[] = [];
    for (let index = 0; index < this.headerEntries.length; index += 1) {
      const entry = this.headerEntries[index];
      if (entry !== undefined && entry[0] === "set-cookie") {
        cookies.push(entry[1]);
      }
    }
    return cookies;
  }

  has(name: string): boolean {
    const lower = name.toLowerCase();
    for (let index = 0; index < this.headerEntries.length; index += 1) {
      const entry = this.headerEntries[index];
      if (entry !== undefined && entry[0] === lower) {
        return true;
      }
    }
    return false;
  }

  keys(): IterableIterator<string> {
    return this.#uniqueEntries()
      .map((pair) => pair[0])
      .values();
  }

  set(name: string, value: string): void {
    this.delete(name);
    this.append(name, value);
  }

  values(): IterableIterator<string> {
    return this.#uniqueEntries()
      .map((pair) => pair[1])
      .values();
  }

  [Symbol.iterator](): IterableIterator<[string, string]> {
    return this.entries();
  }
}

/** Appends native header pairs onto a `HeadersImplementation` instance. */
export function appendHeaderPairs(
  // oxlint-disable-next-line typescript/prefer-readonly-parameter-types -- mutates headers in place by appending pairs
  headers: HeadersImplementation,
  pairs: readonly HTTPHeaderPair[],
): HeadersImplementation {
  for (let index = 0; index < pairs.length; index += 1) {
    const pair = pairs[index];
    if (pair !== undefined) {
      headers.append(pair.name, pair.value);
    }
  }
  return headers;
}

/** Converts a `HeadersImplementation` instance into native header pairs. */
export function headersToPairs(
  headers: Readonly<{ readonly headerEntries: readonly (readonly [string, string])[] }>,
): HTTPHeaderPair[] {
  const pairs: HTTPHeaderPair[] = [];
  for (let index = 0; index < headers.headerEntries.length; index += 1) {
    const entry = headers.headerEntries[index];
    if (entry !== undefined) {
      pairs.push({ name: entry[0], value: entry[1] });
    }
  }
  return pairs;
}

/** Returns the first matching header value case-insensitively or `null` when absent. */
export function findHeaderValue(
  headers: readonly HTTPHeaderPair[] | undefined,
  headerName: string,
): string | null {
  if (headers === undefined) {
    return null;
  }
  const lowerTarget = headerName.toLowerCase();
  for (let index = 0; index < headers.length; index += 1) {
    const pair = headers[index];
    if (pair !== undefined && pair.name.toLowerCase() === lowerTarget) {
      return pair.value;
    }
  }
  return null;
}
