import { createDependencyContext } from "ttunlov:shared/dependency-injection";
import { expect } from "ttunlov:test/expect";
import { describe, test } from "ttunlov:test/runner";

function delay(milliseconds: number): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, milliseconds);
  });
}

describe("ttunlov:shared/dependency-injection", () => {
  test("provides static dependencies and throws outside scope", () => {
    const [withConfig, useConfig] = createDependencyContext(
      { environment: "test" },
      "configuration",
    );

    expect(() => useConfig()).toThrow(/configuration/u);

    const wrapped = withConfig(() => useConfig().environment);
    expect(wrapped()).toBe("test");
    expect(() => useConfig()).toThrow(/configuration/u);
  });

  test("resolves per-invocation dependencies from callback arguments", () => {
    const [withUser, useUser] = createDependencyContext<string, (id: string) => string>(
      (id) => `user:${id}`,
      "user",
    );

    const readUser = withUser((_id: string) => useUser());
    expect(readUser("alice")).toBe("user:alice");
    expect(readUser("bob")).toBe("user:bob");
  });

  test("isolates concurrent async continuations across timers and microtasks", async () => {
    const [withFirst, useFirst] = createDependencyContext("first-db", "firstDatabase");
    const [withSecond, useSecond] = createDependencyContext("second-db", "secondDatabase");

    const taskA = withFirst(async () => {
      await delay(15);
      const fromTimer = useFirst();
      const fromMicrotask = await new Promise<string>((resolve) => {
        queueMicrotask(() => {
          resolve(useFirst());
        });
      });
      return `${fromTimer}:${fromMicrotask}`;
    });

    const taskB = withSecond(async () => {
      await delay(5);
      return useSecond();
    });

    const [resultA, resultB] = await Promise.all([taskA(), taskB()]);
    expect(resultA).toBe("first-db:first-db");
    expect(resultB).toBe("second-db");
    expect(() => useFirst()).toThrow(/firstDatabase/u);
  });
});
