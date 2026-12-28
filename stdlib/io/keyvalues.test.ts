import type { KeyValueChange } from "ttunlov:io/keyvalues";
import { createMemoryKeyValueStore, openKeyValueStore } from "ttunlov:io/keyvalues";
import { expect } from "ttunlov:test/expect";
import { describe, test } from "ttunlov:test/runner";

describe("createMemoryKeyValueStore", () => {
  test("supports CRUD, index lookup, iteration, and deletion reporting", () => {
    const store = createMemoryKeyValueStore();

    expect(store.size).toBe(0);
    expect(store.get("missing")).toBeNull();
    expect(store.has("missing")).toBe(false);
    expect(store.delete("missing")).toBe(false);
    expect(store.key(0)).toBeNull();
    expect(store.key(-1)).toBeNull();

    store.set("theme", "dark");
    store.set("locale", "en-US");

    expect(store.size).toBe(2);
    expect(store.get("theme")).toBe("dark");
    expect(store.has("theme")).toBe(true);
    expect(store.key(0)).toBe("theme");
    expect(store.key(1)).toBe("locale");
    expect(store.key(2)).toBeNull();
    expect(store.keys()).toEqual(["theme", "locale"]);
    expect(store.entries()).toEqual([
      ["theme", "dark"],
      ["locale", "en-US"],
    ]);
    expect(Array.from(store)).toEqual([
      ["theme", "dark"],
      ["locale", "en-US"],
    ]);

    expect(store.delete("theme")).toBe(true);
    expect(store.delete("theme")).toBe(false);
    expect(store.size).toBe(1);

    store.clear();
    expect(store.size).toBe(0);
    expect(store.keys()).toEqual([]);
  });

  test("emits change notifications until subscription is disposed", () => {
    const store = createMemoryKeyValueStore();
    const changes: KeyValueChange[] = [];
    const subscription = store.onChange((change) => {
      changes.push(change);
    });

    store.set("mode", "compact");
    store.set("mode", "compact");
    store.set("mode", "comfortable");
    store.delete("absent");
    store.delete("mode");
    store.clear();

    store.set("other", "value");
    store.clear();

    expect(changes).toEqual([
      { key: "mode", oldValue: null, newValue: "compact" },
      { key: "mode", oldValue: "compact", newValue: "comfortable" },
      { key: "mode", oldValue: "comfortable", newValue: null },
      { key: "other", oldValue: null, newValue: "value" },
      { key: null, oldValue: null, newValue: null },
    ]);

    subscription[Symbol.dispose]();
    store.set("after", "ignored");
    expect(changes).toHaveLength(5);
  });
});

describe("openKeyValueStore", () => {
  test("persists entries, isolates namespaces, and notifies listeners", () => {
    const namespace = `ttunlov-kv-test-${String(Date.now())}`;
    const otherNamespace = `${namespace}-other`;
    const store = openKeyValueStore({ namespace });
    const otherStore = openKeyValueStore({ namespace: otherNamespace });
    const changes: KeyValueChange[] = [];
    const subscription = store.onChange((change) => {
      changes.push(change);
    });

    try {
      store.set("alpha", "one");
      store.set("beta", "two");
      otherStore.set("alpha", "other");

      expect(store.size).toBe(2);
      expect(store.get("alpha")).toBe("one");
      expect(otherStore.get("alpha")).toBe("other");
      expect(store.has("beta")).toBe(true);
      expect(store.keys()).toEqual(["alpha", "beta"]);
      expect(store.key(1)).toBe("beta");
      expect(store.entries()).toEqual([
        ["alpha", "one"],
        ["beta", "two"],
      ]);

      expect(store.delete("alpha")).toBe(true);
      expect(store.delete("alpha")).toBe(false);
      expect(otherStore.get("alpha")).toBe("other");

      store.clear();
      expect(store.size).toBe(0);
      expect(otherStore.get("alpha")).toBe("other");

      expect(changes).toEqual([
        { key: "alpha", oldValue: null, newValue: "one" },
        { key: "beta", oldValue: null, newValue: "two" },
        { key: "alpha", oldValue: "one", newValue: null },
        { key: null, oldValue: null, newValue: null },
      ]);
    } finally {
      subscription[Symbol.dispose]();
      store.clear();
      otherStore.clear();
    }
  });
});
