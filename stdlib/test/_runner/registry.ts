/**
 * Mutable suite tree registration state and lifecycle hook registrars.
 *
 * @module ttunlov:test/_runner/registry
 * @internal
 */
import type {
  DescribeRegistrar,
  LifecycleHookFunction,
  RegisteredTest,
  TestFunction,
  TestMode,
  TestRegistrar,
  TestSuite,
} from "ttunlov:test/_runner/types";

interface MutableTestSuite {
  readonly afterAllHooks: LifecycleHookFunction[];
  readonly afterEachHooks: LifecycleHookFunction[];
  readonly beforeAllHooks: LifecycleHookFunction[];
  readonly beforeEachHooks: LifecycleHookFunction[];
  readonly children: MutableTestSuite[];
  readonly isSequential: boolean;
  readonly mode: "normal" | "skip" | "only";
  readonly name: string;
  readonly tests: RegisteredTest[];
}

function createSuite(
  name: string,
  mode: "normal" | "skip" | "only",
  isSequential: boolean = false,
): MutableTestSuite {
  return {
    name: name,
    mode: mode,
    isSequential: isSequential,
    beforeAllHooks: [],
    afterAllHooks: [],
    beforeEachHooks: [],
    afterEachHooks: [],
    tests: [],
    children: [],
  };
}

let rootSuite: MutableTestSuite = createSuite("", "normal");
let currentSuite: MutableTestSuite = rootSuite;

/**
 * Transfers ownership of the registered root suite tree and resets the
 * registry to a fresh empty root suite.
 */
export function takeRootSuite(): TestSuite {
  const activeRoot = rootSuite;
  rootSuite = createSuite("", "normal");
  currentSuite = rootSuite;
  return activeRoot;
}

function registerSuite(
  name: string,
  mode: "normal" | "skip" | "only",
  callback: () => void,
  isSequential: boolean = false,
): void {
  const childSuite = createSuite(name, mode, isSequential);
  currentSuite.children.push(childSuite);
  const previousSuite = currentSuite;
  currentSuite = childSuite;
  try {
    callback();
  } finally {
    currentSuite = previousSuite;
  }
}

function registerTest(name: string, mode: TestMode, callback?: TestFunction): void {
  currentSuite.tests.push({
    name: name,
    callback: callback,
    mode: mode,
  });
}

const describeImpl: DescribeRegistrar = Object.assign(
  function describe(name: string, callback: () => void): void {
    registerSuite(name, "normal", callback);
  },
  {
    skip(name: string, callback: () => void): void {
      registerSuite(name, "skip", callback);
    },
    only(name: string, callback: () => void): void {
      registerSuite(name, "only", callback);
    },
    sequential(name: string, callback: () => void): void {
      registerSuite(name, "normal", callback, true);
    },
  },
);

/**
 * Groups related tests into a named suite (`.skip`, `.only`).
 *
 * @example
 * ```ts
 * import { expect } from "ttunlov:test/expect";
 * import { describe, test } from "ttunlov:test/runner";
 *
 * describe("math", () => {
 *   test("adds numbers", () => {
 *     expect(1 + 2).toBe(3);
 *   });
 * });
 * ```
 */
export const describe: DescribeRegistrar = describeImpl;

const testImpl: TestRegistrar = Object.assign(
  function test(name: string, callback: TestFunction): void {
    registerTest(name, "normal", callback);
  },
  {
    skip(name: string, callback: TestFunction): void {
      registerTest(name, "skip", callback);
    },
    only(name: string, callback: TestFunction): void {
      registerTest(name, "only", callback);
    },
    todo(name: string): void {
      registerTest(name, "todo");
    },
  },
);

/**
 * Registers a sync or async test case (`.skip`, `.only`, `.todo`).
 *
 * @example
 * ```ts
 * import { expect } from "ttunlov:test/expect";
 * import { test } from "ttunlov:test/runner";
 *
 * test("increments across steps", async (t) => {
 *   let count = 0;
 *   await t.step("first increment", () => {
 *     count += 1;
 *     expect(count).toBe(1);
 *   });
 * });
 * ```
 */
export const test: TestRegistrar = testImpl;

/**
 * Alias for `test`. Registers a sync or async test case (`.skip`, `.only`,
 * `.todo`).
 *
 * @example
 * ```ts
 * import { expect } from "ttunlov:test/expect";
 * import { describe, it } from "ttunlov:test/runner";
 *
 * describe("Counter", () => {
 *   it("starts at zero", () => {
 *     expect(0).toBe(0);
 *   });
 * });
 * ```
 */
export const it: TestRegistrar = testImpl;

/**
 * Runs once before any test in the current suite.
 *
 * @param callback Sync or async setup hook.
 * @example
 * ```ts
 * import { beforeAll, describe, test } from "ttunlov:test/runner";
 *
 * describe("suite", () => {
 *   beforeAll(async () => {
 *     await Promise.resolve();
 *   });
 *   test("runs after setup", () => {});
 * });
 * ```
 */
export function beforeAll(callback: LifecycleHookFunction): void {
  currentSuite.beforeAllHooks.push(callback);
}

/**
 * Runs once after all tests in the current suite finish.
 *
 * @param callback Sync or async teardown hook.
 * @example
 * ```ts
 * import { afterAll, describe, test } from "ttunlov:test/runner";
 *
 * describe("suite", () => {
 *   afterAll(async () => {
 *     await Promise.resolve();
 *   });
 *   test("runs before teardown", () => {});
 * });
 * ```
 */
export function afterAll(callback: LifecycleHookFunction): void {
  currentSuite.afterAllHooks.push(callback);
}

/**
 * Runs before every test in the current suite and nested suites.
 *
 * @param callback Sync or async per-test setup hook.
 * @example
 * ```ts
 * import { expect } from "ttunlov:test/expect";
 * import { beforeEach, describe, test } from "ttunlov:test/runner";
 *
 * describe("Counter", () => {
 *   let count = 0;
 *   beforeEach(() => {
 *     count = 0;
 *   });
 *   test("starts reset", () => {
 *     expect(count).toBe(0);
 *   });
 * });
 * ```
 */
export function beforeEach(callback: LifecycleHookFunction): void {
  currentSuite.beforeEachHooks.push(callback);
}

/**
 * Runs after every test in the current suite and nested suites.
 *
 * @param callback Sync or async per-test teardown hook.
 * @example
 * ```ts
 * import { afterEach, describe, test } from "ttunlov:test/runner";
 *
 * describe("suite", () => {
 *   afterEach(() => {
 *     // Clean up per-test state.
 *   });
 *   test("example", () => {});
 * });
 * ```
 */
export function afterEach(callback: LifecycleHookFunction): void {
  currentSuite.afterEachHooks.push(callback);
}
