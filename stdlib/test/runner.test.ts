import { assertRejects } from "ttunlov:test/asserts";
import { expect } from "ttunlov:test/expect";
import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  it,
  test,
} from "ttunlov:test/runner";

describe("lifecycle hooks and execution order", () => {
  const lifecycleEvents: string[] = [];

  beforeAll(async () => {
    await Promise.resolve();
    lifecycleEvents.push("beforeAll");
  });

  beforeEach(() => {
    lifecycleEvents.push("beforeEach");
  });

  afterEach(() => {
    lifecycleEvents.push("afterEach");
  });

  afterAll(() => {
    expect(lifecycleEvents).toEqual([
      "beforeAll",
      "beforeEach",
      "first",
      "afterEach",
      "beforeEach",
      "second",
      "afterEach",
      "beforeEach",
      "nested-beforeEach",
      "nested",
      "nested-afterEach",
      "afterEach",
    ]);
  });

  test("runs first test after beforeAll and beforeEach", () => {
    lifecycleEvents.push("first");
    expect(lifecycleEvents).toEqual(["beforeAll", "beforeEach", "first"]);
  });

  it("supports it alias and tracks subsequent test hooks", () => {
    lifecycleEvents.push("second");
    expect(lifecycleEvents).toEqual([
      "beforeAll",
      "beforeEach",
      "first",
      "afterEach",
      "beforeEach",
      "second",
    ]);
  });

  describe("nested suite", () => {
    beforeEach(() => {
      lifecycleEvents.push("nested-beforeEach");
    });

    afterEach(() => {
      lifecycleEvents.push("nested-afterEach");
    });

    test("inherits parent beforeEach and runs child afterEach before parent afterEach", (context) => {
      lifecycleEvents.push("nested");
      expect(context.name).toBe(
        "lifecycle hooks and execution order > nested suite > inherits parent beforeEach and runs child afterEach before parent afterEach",
      );
    });
  });
});

describe("TestContext", () => {
  test("provides full suite-qualified name and async steps", async (context) => {
    expect(context.name).toBe("TestContext > provides full suite-qualified name and async steps");

    const completedSteps: string[] = [];
    await context.step("sync step", () => {
      completedSteps.push("sync");
    });
    await context.step("async step", async () => {
      await Promise.resolve();
      completedSteps.push("async");
    });
    expect(completedSteps).toEqual(["sync", "async"]);
  });

  test("prefixes step name onto thrown Error messages", async (context) => {
    const caughtError = await assertRejects(async () => {
      await context.step("validate input", () => {
        throw new Error("missing field");
      });
    }, Error);
    if (caughtError instanceof Error) {
      expect(caughtError.message).toBe("[validate input] missing field");
    }
  });
});
