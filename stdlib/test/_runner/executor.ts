/**
 * Concurrent and sequential execution engine for registered test suites.
 *
 * @module ttunlov:test/_runner/executor
 * @internal
 */
import type {
  LifecycleHookFunction,
  RegisteredTest,
  RunTestsOptions,
  SuiteDiagnostic,
  SuiteExecutionContext,
  TestContext,
  TestFailure,
  TestOutcome,
  TestRunSummary,
  TestSuite,
} from "ttunlov:test/_runner/types";
import { createTaskPool } from "ttunlov:async/pool";
import { takeRootSuite } from "ttunlov:test/_runner/registry";

const DEFAULT_FALLBACK_CONCURRENCY = 4;
const DEFAULT_MAX_CONCURRENCY = 8;

interface SuiteRunContext {
  readonly filter: string | undefined;
  readonly hasOnly: boolean;
  readonly onOutcome: (outcome: TestOutcome) => void;
}

function suiteHasOnly(suite: TestSuite): boolean {
  if (suite.mode === "skip") {
    return false;
  }
  if (suite.mode === "only") {
    return true;
  }
  for (const entry of suite.tests) {
    if (entry.mode === "only") {
      return true;
    }
  }
  for (const child of suite.children) {
    if (suiteHasOnly(child)) {
      return true;
    }
  }
  return false;
}

function joinFullName(prefix: string, name: string): string {
  if (prefix.length === 0) {
    return name;
  }
  if (name.length === 0) {
    return prefix;
  }
  return prefix + " > " + name;
}

function resolveConcurrency(requested: number | undefined): number {
  if (requested !== undefined) {
    if (!Number.isInteger(requested) || requested < 1) {
      throw new RangeError("Test concurrency must be a positive integer");
    }
    return requested;
  }
  const detectedCPUs =
    typeof navigator !== "undefined" &&
    typeof navigator.hardwareConcurrency === "number" &&
    Number.isFinite(navigator.hardwareConcurrency) &&
    navigator.hardwareConcurrency > 0
      ? Math.floor(navigator.hardwareConcurrency)
      : DEFAULT_FALLBACK_CONCURRENCY;
  return Math.max(1, Math.min(detectedCPUs, DEFAULT_MAX_CONCURRENCY));
}

function formatErrorText(error: unknown): string {
  if (error instanceof Error) {
    return error.stack !== undefined && error.stack.length > 0
      ? error.stack
      : `${error.name}: ${error.message}`;
  }
  return String(error);
}

async function executeHooks(hooks: readonly LifecycleHookFunction[], index = 0): Promise<void> {
  const hook = hooks[index];
  if (hook === undefined) {
    return;
  }
  await hook();
  await executeHooks(hooks, index + 1);
}

function createTestContext(fullName: string): TestContext {
  return {
    name: fullName,
    async step(stepName: string, stepCallback: () => void | Promise<void>): Promise<void> {
      try {
        await stepCallback();
      } catch (stepError: unknown) {
        if (stepError instanceof Error) {
          stepError.message = "[" + stepName + "] " + stepError.message;
        }
        throw stepError;
      }
    },
  };
}

function createFailedOutcome(
  name: string,
  fullName: string,
  error: unknown,
  durationMilliseconds: number,
): TestOutcome {
  return {
    durationMilliseconds,
    error,
    errorMessage: formatErrorText(error),
    fullName,
    name,
    status: "failed",
  };
}

async function executeSingleTest(
  runContext: SuiteRunContext,
  entry: RegisteredTest,
  context: SuiteExecutionContext,
): Promise<TestOutcome | undefined> {
  const fullName = joinFullName(context.prefix, entry.name);
  if (
    runContext.filter !== undefined &&
    runContext.filter.length > 0 &&
    !fullName.includes(runContext.filter)
  ) {
    return undefined;
  }
  if (entry.mode === "todo") {
    return {
      durationMilliseconds: 0,
      fullName,
      name: entry.name,
      status: "todo",
    };
  }
  const shouldSkip =
    context.isParentSkipped ||
    entry.mode === "skip" ||
    (runContext.hasOnly && !context.isParentOnly && entry.mode !== "only");
  if (shouldSkip || entry.callback === undefined) {
    return {
      durationMilliseconds: 0,
      fullName,
      name: entry.name,
      status: "skipped",
    };
  }
  const testContext = createTestContext(fullName);
  const startedAt = Date.now();
  try {
    await executeHooks(context.inheritedBeforeEach);
    try {
      await entry.callback(testContext);
    } finally {
      await executeHooks(context.inheritedAfterEach);
    }
    return {
      durationMilliseconds: Date.now() - startedAt,
      fullName,
      name: entry.name,
      status: "passed",
    };
  } catch (caught: unknown) {
    return createFailedOutcome(entry.name, fullName, caught, Date.now() - startedAt);
  }
}

async function runSuiteHooksWithFailureCapture(
  suitePrefix: string,
  hookLabel: "beforeAll" | "afterAll",
  hooks: readonly LifecycleHookFunction[],
): Promise<TestOutcome | undefined> {
  const startedAt = Date.now();
  try {
    await executeHooks(hooks);
    return undefined;
  } catch (caught: unknown) {
    return createFailedOutcome(
      hookLabel,
      joinFullName(suitePrefix, hookLabel),
      caught,
      Date.now() - startedAt,
    );
  }
}

async function runSequentialTests(
  runContext: SuiteRunContext,
  entries: readonly RegisteredTest[],
  context: SuiteExecutionContext,
  recordOutcome: (outcome: TestOutcome) => void,
  index = 0,
): Promise<void> {
  const entry = entries[index];
  if (entry === undefined) {
    return;
  }
  const outcome = await executeSingleTest(runContext, entry, context);
  if (outcome !== undefined) {
    recordOutcome(outcome);
  }
  await runSequentialTests(runContext, entries, context, recordOutcome, index + 1);
}

async function runSequentialSuites(
  runContext: SuiteRunContext,
  suites: readonly TestSuite[],
  context: SuiteExecutionContext,
): Promise<readonly SuiteDiagnostic[]> {
  const reports: SuiteDiagnostic[] = [];
  async function runAt(index: number): Promise<void> {
    const suite = suites[index];
    if (suite === undefined) {
      return;
    }
    const suiteReport = await executeSuite(runContext, suite, context);
    reports.push(suiteReport);
    await runAt(index + 1);
  }
  await runAt(0);
  return reports;
}

async function executeSuite(
  runContext: SuiteRunContext,
  suite: TestSuite,
  context: SuiteExecutionContext,
): Promise<SuiteDiagnostic> {
  const startedAt = Date.now();
  let passed = 0;
  let failed = 0;
  let skipped = 0;
  let todo = 0;
  const tests: TestOutcome[] = [];

  function recordOutcome(outcome: TestOutcome): void {
    runContext.onOutcome(outcome);
    tests.push(outcome);
    if (outcome.status === "passed") {
      passed += 1;
    } else if (outcome.status === "failed") {
      failed += 1;
    } else if (outcome.status === "skipped") {
      skipped += 1;
    } else {
      todo += 1;
    }
  }

  const suitePrefix = joinFullName(context.prefix, suite.name);
  const isSuiteSkipped = context.isParentSkipped || suite.mode === "skip";
  const isSuiteOnly = context.isParentOnly || suite.mode === "only";
  const combinedBeforeEach = context.inheritedBeforeEach.concat(suite.beforeEachHooks);
  const combinedAfterEach = suite.afterEachHooks.concat(context.inheritedAfterEach);

  if (!isSuiteSkipped && suite.beforeAllHooks.length > 0) {
    const beforeAllFailure = await runSuiteHooksWithFailureCapture(
      suitePrefix,
      "beforeAll",
      suite.beforeAllHooks,
    );
    if (beforeAllFailure !== undefined) {
      recordOutcome(beforeAllFailure);
      return {
        children: [],
        durationMilliseconds: Date.now() - startedAt,
        failed,
        name: suite.name,
        passed,
        skipped,
        tests,
        todo,
      };
    }
  }

  const childContext: SuiteExecutionContext = {
    prefix: suitePrefix,
    inheritedBeforeEach: combinedBeforeEach,
    inheritedAfterEach: combinedAfterEach,
    isParentSkipped: isSuiteSkipped,
    isParentOnly: isSuiteOnly,
  };

  await runSequentialTests(runContext, suite.tests, childContext, recordOutcome);
  const childReports = await runSequentialSuites(runContext, suite.children, childContext);
  for (const childReport of childReports) {
    passed += childReport.passed;
    failed += childReport.failed;
    skipped += childReport.skipped;
    todo += childReport.todo;
  }

  if (!isSuiteSkipped && suite.afterAllHooks.length > 0) {
    const afterAllFailure = await runSuiteHooksWithFailureCapture(
      suitePrefix,
      "afterAll",
      suite.afterAllHooks,
    );
    if (afterAllFailure !== undefined) {
      recordOutcome(afterAllFailure);
    }
  }

  return {
    children: childReports,
    durationMilliseconds: Date.now() - startedAt,
    failed,
    name: suite.name,
    passed,
    skipped,
    tests,
    todo,
  };
}

/**
 * Runs all registered tests and returns structured `TestRunSummary` diagnostics
 * without sorting or writing to the console.
 *
 * @param options Optional run configuration such as `filter` and `concurrency`.
 * @returns Promise resolving to the `TestRunSummary` for the completed run.
 * @throws `RangeError` When `options.concurrency` is not a positive integer.
 * @example
 * ```ts
 * import { runTests } from "ttunlov:test/runner";
 *
 * const summary = await runTests({ filter: "adds" });
 * console.log(`Passed ${summary.passed}/${summary.total}`);
 * ```
 */
export async function runTests(options?: RunTestsOptions): Promise<TestRunSummary> {
  const concurrency = resolveConcurrency(options?.concurrency);
  const activeRoot = takeRootSuite();

  let passed = 0;
  let failed = 0;
  let skipped = 0;
  let todo = 0;
  const failures: TestFailure[] = [];

  const runContext: SuiteRunContext = {
    filter: options?.filter,
    hasOnly: suiteHasOnly(activeRoot),
    onOutcome(outcome: TestOutcome): void {
      if (outcome.status === "passed") {
        passed += 1;
      } else if (outcome.status === "failed") {
        failed += 1;
        failures.push({
          name: outcome.fullName,
          error: outcome.error,
          errorMessage: outcome.errorMessage ?? "",
        });
      } else if (outcome.status === "skipped") {
        skipped += 1;
      } else {
        todo += 1;
      }
    },
  };
  const startedAt = Date.now();
  const rootContext: SuiteExecutionContext = {
    prefix: "",
    inheritedBeforeEach: [],
    inheritedAfterEach: [],
    isParentSkipped: false,
    isParentOnly: false,
  };

  const topLevelReports: SuiteDiagnostic[] = [];
  const parallelSuites: TestSuite[] = [];
  const sequentialSuites: TestSuite[] = [];

  for (const childSuite of activeRoot.children) {
    if (childSuite.isSequential) {
      sequentialSuites.push(childSuite);
    } else {
      parallelSuites.push(childSuite);
    }
  }

  const childContext: SuiteExecutionContext = {
    prefix: "",
    inheritedBeforeEach: activeRoot.beforeEachHooks,
    inheritedAfterEach: activeRoot.afterEachHooks,
    isParentSkipped: activeRoot.mode === "skip",
    isParentOnly: activeRoot.mode === "only",
  };

  if (parallelSuites.length > 0) {
    using suitePool = createTaskPool({ concurrency });
    const parallelReports = await suitePool.mapAll(parallelSuites, (suite) =>
      executeSuite(runContext, suite, childContext),
    );
    topLevelReports.push(...parallelReports);
  }

  const sequentialReports = await runSequentialSuites(runContext, sequentialSuites, childContext);
  topLevelReports.push(...sequentialReports);

  if (
    activeRoot.tests.length > 0 ||
    activeRoot.beforeAllHooks.length > 0 ||
    activeRoot.afterAllHooks.length > 0
  ) {
    const looseSuite: TestSuite = {
      afterAllHooks: activeRoot.afterAllHooks,
      afterEachHooks: activeRoot.afterEachHooks,
      beforeAllHooks: activeRoot.beforeAllHooks,
      beforeEachHooks: activeRoot.beforeEachHooks,
      children: [],
      isSequential: true,
      mode: activeRoot.mode,
      name: "",
      tests: activeRoot.tests,
    };
    const looseReport = await executeSuite(runContext, looseSuite, rootContext);
    topLevelReports.push(looseReport);
  }

  const total = passed + failed + skipped + todo;
  return {
    durationMilliseconds: Date.now() - startedAt,
    failed,
    failures,
    passed,
    skipped,
    suites: topLevelReports,
    todo,
    total,
  };
}
