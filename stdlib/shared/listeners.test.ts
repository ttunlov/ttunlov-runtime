import { createListenerRegistry } from "ttunlov:shared/listeners";
import { expect } from "ttunlov:test/expect";
import { describe, test } from "ttunlov:test/runner";

describe("createListenerRegistry", () => {
  test("adds listeners, notifies in insertion order, and reports size and snapshot", () => {
    const registry = createListenerRegistry<(label: string, count: number) => void>();
    const receivedEvents: string[] = [];

    expect(registry.size()).toBe(0);
    expect(registry.snapshot()).toEqual([]);

    const firstSubscription = registry.add((label, count) => {
      receivedEvents.push(`first:${label}:${String(count)}`);
    });
    const secondSubscription = registry.add((label, count) => {
      receivedEvents.push(`second:${label}:${String(count)}`);
    });

    expect(registry.size()).toBe(2);
    expect(registry.snapshot()).toHaveLength(2);
    expect(firstSubscription.disposed).toBe(false);

    registry.notify("tick", 1);
    expect(receivedEvents).toEqual(["first:tick:1", "second:tick:1"]);

    firstSubscription[Symbol.dispose]();
    firstSubscription[Symbol.dispose]();
    expect(firstSubscription.disposed).toBe(true);
    expect(registry.size()).toBe(1);

    registry.notify("tock", 2);
    expect(receivedEvents).toEqual(["first:tick:1", "second:tick:1", "second:tock:2"]);

    secondSubscription[Symbol.dispose]();
    expect(registry.size()).toBe(0);
  });

  test("snapshots listeners during notify so self-disposal does not skip siblings", () => {
    const registry = createListenerRegistry<(value: string) => void>();
    const invoked: string[] = [];

    const firstSubscription = registry.add((value) => {
      invoked.push(`first:${value}`);
      firstSubscription[Symbol.dispose]();
      registry.add((nextValue) => {
        invoked.push(`late:${nextValue}`);
      });
    });
    registry.add((value) => {
      invoked.push(`second:${value}`);
    });

    registry.notify("one");
    expect(invoked).toEqual(["first:one", "second:one"]);

    registry.notify("two");
    expect(invoked).toEqual(["first:one", "second:one", "second:two", "late:two"]);
  });

  test("clear removes all registered listeners", () => {
    const registry = createListenerRegistry<() => void>();
    let callCount = 0;
    registry.add(() => {
      callCount += 1;
    });
    registry.add(() => {
      callCount += 1;
    });

    registry.clear();
    expect(registry.size()).toBe(0);
    registry.notify();
    expect(callCount).toBe(0);
  });

  test("snapshot returns a shallow copy independent of later mutations", () => {
    const registry = createListenerRegistry<() => void>();
    const handler = (): void => {};
    registry.add(handler);
    const snapshot = registry.snapshot();
    registry.clear();
    expect(snapshot).toEqual([handler]);
    expect(registry.size()).toBe(0);
  });

  test("invokes setup on 0 -> 1 transition and teardown on 1 -> 0 and clear", () => {
    const lifecycleEvents: string[] = [];
    const registry = createListenerRegistry<() => void>(() => {
      lifecycleEvents.push("setup");
      return () => {
        lifecycleEvents.push("teardown");
      };
    });

    registry.clear();
    expect(lifecycleEvents).toEqual([]);

    const firstSubscription = registry.add(() => {});
    expect(lifecycleEvents).toEqual(["setup"]);

    const secondSubscription = registry.add(() => {});
    expect(lifecycleEvents).toEqual(["setup"]);

    firstSubscription[Symbol.dispose]();
    expect(lifecycleEvents).toEqual(["setup"]);

    secondSubscription[Symbol.dispose]();
    expect(lifecycleEvents).toEqual(["setup", "teardown"]);

    const thirdSubscription = registry.add(() => {});
    expect(lifecycleEvents).toEqual(["setup", "teardown", "setup"]);

    registry.clear();
    expect(lifecycleEvents).toEqual(["setup", "teardown", "setup", "teardown"]);

    thirdSubscription[Symbol.dispose]();
    expect(lifecycleEvents).toEqual(["setup", "teardown", "setup", "teardown"]);
  });
});
