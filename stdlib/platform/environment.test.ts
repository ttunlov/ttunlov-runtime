/**
 * Tests for `ttunlov:platform/environment` variable reads, mutations, snapshots, and validation.
 */
import {
  entries,
  EnvironmentError,
  get,
  has,
  keys,
  remove,
  set,
  toObject,
} from "ttunlov:platform/environment";
import { assertThrows } from "ttunlov:test/asserts";
import { expect } from "ttunlov:test/expect";
import { afterEach, describe, test } from "ttunlov:test/runner";

const TEST_PREFIX = "TTUNLOV_ENV_TEST_";
const trackedVariableNames = new Set<string>();
const originalValues = new Map<string, string | undefined>();

function trackAndSet(name: string, value: string): void {
  if (!trackedVariableNames.has(name)) {
    trackedVariableNames.add(name);
    originalValues.set(name, get(name));
  }
  set(name, value);
}

function trackForRemoval(name: string): void {
  if (!trackedVariableNames.has(name)) {
    trackedVariableNames.add(name);
    originalValues.set(name, get(name));
  }
}

describe("ttunlov:platform/environment", () => {
  afterEach(() => {
    for (const variableName of trackedVariableNames) {
      const previousValue = originalValues.get(variableName);
      if (previousValue === undefined) {
        remove(variableName);
      } else {
        set(variableName, previousValue);
      }
    }
    trackedVariableNames.clear();
    originalValues.clear();
  });

  test("get and has return undefined and false for unset variables", () => {
    const missingName = `${TEST_PREFIX}MISSING_KEY`;
    trackForRemoval(missingName);
    remove(missingName);

    expect(get(missingName)).toBeUndefined();
    expect(has(missingName)).toBe(false);
  });

  test("set, get, has, and remove round-trip values including empty strings and Unicode", () => {
    const primaryName = `${TEST_PREFIX}PRIMARY`;
    const emptyName = `${TEST_PREFIX}EMPTY`;
    const unicodeName = `${TEST_PREFIX}UNICODE`;

    trackAndSet(primaryName, "initial");
    expect(has(primaryName)).toBe(true);
    expect(get(primaryName)).toBe("initial");

    set(primaryName, "updated=value");
    expect(get(primaryName)).toBe("updated=value");

    trackAndSet(emptyName, "");
    expect(has(emptyName)).toBe(true);
    expect(get(emptyName)).toBe("");

    trackAndSet(unicodeName, "héllo-🌍");
    expect(get(unicodeName)).toBe("héllo-🌍");

    expect(remove(primaryName)).toBe(true);
    expect(has(primaryName)).toBe(false);
    expect(get(primaryName)).toBeUndefined();
    expect(remove(primaryName)).toBe(false);
  });

  test("keys, entries, and toObject expose sorted snapshots of active variables", () => {
    const firstName = `${TEST_PREFIX}SORT_A`;
    const secondName = `${TEST_PREFIX}SORT_B`;
    const thirdName = `${TEST_PREFIX}SORT_C`;

    trackAndSet(thirdName, "three");
    trackAndSet(firstName, "one");
    trackAndSet(secondName, "two");

    const snapshotObject = toObject();
    expect(snapshotObject[firstName]).toBe("one");
    expect(snapshotObject[secondName]).toBe("two");
    expect(snapshotObject[thirdName]).toBe("three");

    const allKeys = keys();
    const firstIndex = allKeys.indexOf(firstName);
    const secondIndex = allKeys.indexOf(secondName);
    const thirdIndex = allKeys.indexOf(thirdName);
    expect(firstIndex).toBeGreaterThanOrEqual(0);
    expect(secondIndex).toBeGreaterThan(firstIndex);
    expect(thirdIndex).toBeGreaterThan(secondIndex);

    const allEntries = entries();
    const matchingEntries = allEntries.filter(([name]) => name.startsWith(`${TEST_PREFIX}SORT_`));
    expect(matchingEntries).toEqual([
      [firstName, "one"],
      [secondName, "two"],
      [thirdName, "three"],
    ]);

    const sortedEntryKeys = allEntries.map(([name]) => name);
    expect(sortedEntryKeys).toEqual(allKeys);
  });

  test("rejects empty names, '=' in names, and NUL bytes with EnvironmentError", () => {
    assertThrows(() => get(""), EnvironmentError);
    assertThrows(() => has(""), EnvironmentError);
    assertThrows(() => {
      set("", "value");
    }, EnvironmentError);
    assertThrows(() => remove(""), EnvironmentError);

    assertThrows(() => get("BAD=NAME"), EnvironmentError);
    assertThrows(() => {
      set("BAD=NAME", "value");
    }, EnvironmentError);
    assertThrows(() => remove("BAD=NAME"), EnvironmentError);

    assertThrows(() => get("BAD\0NAME"), EnvironmentError);
    assertThrows(() => {
      set("BAD\0NAME", "value");
    }, EnvironmentError);
    assertThrows(() => remove("BAD\0NAME"), EnvironmentError);

    const validName = `${TEST_PREFIX}NUL_VALUE`;
    trackForRemoval(validName);
    assertThrows(() => {
      set(validName, "before\0after");
    }, EnvironmentError);
  });
});
