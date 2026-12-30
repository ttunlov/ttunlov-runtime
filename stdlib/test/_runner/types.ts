/**
 * Public and internal types for test registration, execution, and structured diagnostics.
 *
 * @module
 * @internal
 */

/**
 * Context passed to each test callback, providing the full test name and nested
 * step execution.
 *
 * @example
 * ```ts
 * import type { TestContext } from "ttunlov:test/runner";
 * import { test } from "ttunlov:test/runner";
 *
 * test("runs nested steps", async (context: TestContext) => {
 *   await context.step("verify name", () => {
 *     console.log(context.name);
 *   });
 * });
 * ```
 */
export interface TestContext {
  /**
   * Full name of the currently executing test, including enclosing suite
   * prefixes separated by `" > "`.
   */
  readonly name: string;
  /**
   * Executes a named nested step inside the current test. If the step throws,
   * its error message is prefixed with `[<name>] `.
   *
   * @param name Human-readable step label.
   * @param callback Sync or async step body.
   * @returns Promise that resolves when the step completes.
   */
  step(name: string, callback: () => void | Promise<void>): Promise<void>;
}

/**
 * Callback body for a registered test case.
 *
 * @param context Execution context for the running test.
 *
 * @example
 * ```ts
 * import type { TestFunction } from "ttunlov:test/runner";
 * import { expect } from "ttunlov:test/expect";
 * import { test } from "ttunlov:test/runner";
 *
 * const body: TestFunction = async (context) => {
 *   await context.step("check", () => {
 *     expect(1 + 1).toBe(2);
 *   });
 * };
 * test("adds", body);
 * ```
 */
export type TestFunction = (context: TestContext) => void | Promise<void>;

/**
 * Callback body for suite lifecycle hooks (`beforeAll`, `afterAll`,
 * `beforeEach`, `afterEach`).
 *
 * @example
 * ```ts
 * import type { LifecycleHookFunction } from "ttunlov:test/runner";
 * import { beforeEach, describe } from "ttunlov:test/runner";
 *
 * const resetState: LifecycleHookFunction = () => {
 *   console.log("resetting test state");
 * };
 * describe("suite", () => {
 *   beforeEach(resetState);
 * });
 * ```
 */
export type LifecycleHookFunction = () => void | Promise<void>;

/**
 * Callable interface for registering test cases (`test` and `it`), with
 * `.skip`, `.only`, and `.todo` modifiers.
 *
 * @example
 * ```ts
 * import type { TestRegistrar } from "ttunlov:test/runner";
 * import { test } from "ttunlov:test/runner";
 *
 * const register: TestRegistrar = test;
 * register("active case", () => {});
 * register.todo("pending case");
 * ```
 */
export interface TestRegistrar {
  /**
   * Registers a sync or async test case in the current suite.
   *
   * @param name Test case name.
   * @param callback Test body receiving a `TestContext`.
   */
  (name: string, callback: TestFunction): void;
  /**
   * Registers an exclusive test case. When any `.only` test or suite exists,
   * non-`.only` tests are skipped.
   *
   * @param name Test case name.
   * @param callback Test body receiving a `TestContext`.
   */
  only(name: string, callback: TestFunction): void;
  /**
   * Registers a skipped test case that is reported as `SKIP` without running.
   *
   * @param name Test case name.
   * @param callback Skipped test body.
   */
  skip(name: string, callback: TestFunction): void;
  /**
   * Registers a placeholder test case reported as `TODO`.
   *
   * @param name Planned test case name.
   */
  todo(name: string): void;
}

/**
 * Callable interface for grouping related tests into named suites
 * (`describe`), with `.skip` and `.only` modifiers.
 *
 * @example
 * ```ts
 * import type { DescribeRegistrar } from "ttunlov:test/runner";
 * import { describe, test } from "ttunlov:test/runner";
 *
 * const group: DescribeRegistrar = describe;
 * group("math", () => {
 *   test("adds", () => {});
 * });
 * ```
 */
export interface DescribeRegistrar {
  /**
   * Registers a named test suite and synchronously executes `callback` to
   * collect its hooks, tests, and nested suites.
   *
   * @param name Suite name.
   * @param callback Suite definition body.
   */
  (name: string, callback: () => void): void;
  /**
   * Registers an exclusive suite. When any `.only` test or suite exists,
   * non-`.only` tests outside it are skipped.
   *
   * @param name Suite name.
   * @param callback Suite definition body.
   */
  only(name: string, callback: () => void): void;
  /**
   * Registers a suite that executes sequentially in isolation from concurrent
   * top-level suites (useful for tests that mutate process-global state such as
   * the working directory or umask).
   *
   * @param name Suite name.
   * @param callback Suite definition body.
   */
  sequential(name: string, callback: () => void): void;
  /**
   * Registers a skipped suite. All tests and nested suites within it are
   * skipped.
   *
   * @param name Suite name.
   * @param callback Suite definition body.
   */
  skip(name: string, callback: () => void): void;
}

/**
 * Options passed to `runTests()`.
 *
 * @example
 * ```ts
 * import type { RunTestsOptions } from "ttunlov:test/runner";
 * import { runTests } from "ttunlov:test/runner";
 *
 * const options: RunTestsOptions = { filter: "math" };
 * await runTests(options);
 * ```
 */
export interface RunTestsOptions {
  /**
   * Maximum number of top-level suites to run concurrently.
   *
   * @default `Math.max(1, Math.min(navigator.hardwareConcurrency, 8))`
   */
  readonly concurrency?: number;
  /**
   * Optional substring filter matched against each test's full name.
   */
  readonly filter?: string;
}

/**
 * Execution outcome status for an individual test case.
 *
 * @example
 * ```ts
 * import type { TestOutcomeStatus } from "ttunlov:test/runner";
 *
 * const status: TestOutcomeStatus = "passed";
 * console.log(status);
 * ```
 */
export type TestOutcomeStatus = "passed" | "failed" | "skipped" | "todo";

/**
 * Structured diagnostic recorded for a single test case.
 *
 * @example
 * ```ts
 * import type { TestOutcome } from "ttunlov:test/runner";
 * import { runTests } from "ttunlov:test/runner";
 *
 * const summary = await runTests();
 * const outcomes: readonly TestOutcome[] = summary.suites[0]?.tests ?? [];
 * console.log(outcomes.length);
 * ```
 */
export interface TestOutcome {
  /** Elapsed duration of the test case in milliseconds. */
  readonly durationMilliseconds: number;
  /** Raw thrown value when `status === "failed"`. */
  readonly error?: unknown;
  /** Pre-formatted error message/stack trace when `status === "failed"` (JSON-serializable). */
  readonly errorMessage?: string;
  /** Full suite-qualified test name (`"suite > case"`). */
  readonly fullName: string;
  /** Leaf test case name. */
  readonly name: string;
  /** Outcome status (`"passed"`, `"failed"`, `"skipped"`, or `"todo"`). */
  readonly status: TestOutcomeStatus;
}

/**
 * Structured diagnostic tree recorded for a test suite and its nested children.
 *
 * @example
 * ```ts
 * import type { SuiteDiagnostic } from "ttunlov:test/runner";
 * import { runTests } from "ttunlov:test/runner";
 *
 * const summary = await runTests();
 * const suites: readonly SuiteDiagnostic[] = summary.suites;
 * console.log(suites.length);
 * ```
 */
export interface SuiteDiagnostic {
  /** Nested child suite diagnostics. */
  readonly children: readonly SuiteDiagnostic[];
  /** Elapsed wall-clock duration of the suite in milliseconds. */
  readonly durationMilliseconds: number;
  /** Number of failed tests and hooks in this suite (including children). */
  readonly failed: number;
  /** Suite name (empty string for top-level ungrouped tests). */
  readonly name: string;
  /** Number of passed tests in this suite (including children). */
  readonly passed: number;
  /** Number of skipped tests in this suite (including children). */
  readonly skipped: number;
  /** Direct test case outcomes recorded in this suite. */
  readonly tests: readonly TestOutcome[];
  /** Number of `todo` tests in this suite (including children). */
  readonly todo: number;
}

/**
 * Failure record captured for a failed test or suite hook.
 *
 * @example
 * ```ts
 * import type { TestFailure } from "ttunlov:test/runner";
 * import { runTests } from "ttunlov:test/runner";
 *
 * const summary = await runTests();
 * const failures: readonly TestFailure[] = summary.failures;
 * for (const failure of failures) {
 *   console.error(failure.name, failure.errorMessage);
 * }
 * ```
 */
export interface TestFailure {
  /**
   * Error or thrown value captured from the failure.
   */
  readonly error?: unknown;
  /**
   * Formatted stack trace or message string suitable for serialization.
   */
  readonly errorMessage: string;
  /**
   * Full name of the failed test or suite hook.
   */
  readonly name: string;
}

/**
 * Summary returned by `runTests()` after all registered suites finish.
 *
 * @example
 * ```ts
 * import type { TestRunSummary } from "ttunlov:test/runner";
 * import { runTests } from "ttunlov:test/runner";
 *
 * const summary: TestRunSummary = await runTests();
 * console.log(summary.passed, summary.failed, summary.durationMilliseconds);
 * ```
 */
export interface TestRunSummary {
  /**
   * Elapsed wall-clock duration of the run in milliseconds.
   */
  readonly durationMilliseconds: number;
  /**
   * Number of failed tests and failed suite hooks.
   */
  readonly failed: number;
  /**
   * Detailed failure records for every failed test or suite hook.
   */
  readonly failures: readonly TestFailure[];
  /**
   * Number of tests that passed.
   */
  readonly passed: number;
  /**
   * Number of skipped tests.
   */
  readonly skipped: number;
  /**
   * Structured per-suite diagnostics in raw completion order.
   */
  readonly suites: readonly SuiteDiagnostic[];
  /**
   * Number of `todo` tests.
   */
  readonly todo: number;
  /**
   * Total number of tests processed (`passed + failed + skipped + todo`).
   */
  readonly total: number;
}

export type TestMode = "normal" | "skip" | "only" | "todo";

export interface RegisteredTest {
  readonly callback: TestFunction | undefined;
  readonly mode: TestMode;
  readonly name: string;
}

export interface TestSuite {
  readonly afterAllHooks: LifecycleHookFunction[];
  readonly afterEachHooks: LifecycleHookFunction[];
  readonly beforeAllHooks: LifecycleHookFunction[];
  readonly beforeEachHooks: LifecycleHookFunction[];
  readonly children: TestSuite[];
  readonly isSequential: boolean;
  readonly mode: "normal" | "skip" | "only";
  readonly name: string;
  readonly tests: RegisteredTest[];
}

export interface MutableSuiteDiagnostic {
  readonly children: MutableSuiteDiagnostic[];
  durationMilliseconds: number;
  failed: number;
  readonly name: string;
  passed: number;
  skipped: number;
  readonly tests: TestOutcome[];
  todo: number;
}

export interface TestRunState {
  failed: number;
  readonly failures: TestFailure[];
  readonly filter: string | undefined;
  readonly hasOnly: boolean;
  passed: number;
  skipped: number;
  todo: number;
}

export interface SuiteExecutionContext {
  readonly inheritedAfterEach: readonly LifecycleHookFunction[];
  readonly inheritedBeforeEach: readonly LifecycleHookFunction[];
  readonly isParentOnly: boolean;
  readonly isParentSkipped: boolean;
  readonly prefix: string;
}
