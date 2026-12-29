/**
 * Concurrent and sequential execution engine for registered test suites.
 *
 * @module
 * @internal
 */
import type {
  LifecycleHookFunction,
  MutableSuiteDiagnostic,
  RegisteredTest,
  RunTestsOptions,
  SuiteExecutionContext,
  TestContext,
  TestRunState,
  TestRunSummary,
  TestSuite,
} from "ttunlov:test/_runner/types";
import { takeRootSuite } from "ttunlov:test/_runner/registry";

const DEFAULT_FALLBACK_CONCURRENCY = 4;
const DEFAULT_MAX_CONCURRENCY = 8;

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

function createSuiteDiagnostic(name: string): MutableSuiteDiagnostic {
  return {
    children: [],
    durationMilliseconds: 0,
    failed: 0,
    name,
    passed: 0,
    skipped: 0,
    tests: [],
    todo: 0,
  };
}

async function executeHooks(hooks: readonly LifecycleHookFunction[]): Promise<void> {
  for (const hook of hooks) {
    await hook();
  }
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

function recordFailure(
  state: TestRunState,
  report: MutableSuiteDiagnostic,
  name: string,
  fullName: string,
  error: unknown,
  durationMilliseconds: number,
): void {
  const errorMessage = formatErrorText(error);
  state.failed += 1;
  report.failed += 1;
  state.failures.push({ name: fullName, error, errorMessage });
  report.tests.push({
    durationMilliseconds,
    error,
    errorMessage,
    fullName,
    name,
    status: "failed",
  });
}

async function executeSingleTest(
  state: TestRunState,
  report: MutableSuiteDiagnostic,
  entry: RegisteredTest,
  context: SuiteExecutionContext,
): Promise<void> {
  const fullName = joinFullName(context.prefix, entry.name);
  if (state.filter !== undefined && state.filter.length > 0 && !fullName.includes(state.filter)) {
    return;
  }
  if (entry.mode === "todo") {
    state.todo += 1;
    report.todo += 1;
    report.tests.push({
      durationMilliseconds: 0,
      fullName,
      name: entry.name,
      status: "todo",
    });
    return;
  }
  const shouldSkip =
    context.isParentSkipped ||
    entry.mode === "skip" ||
    (state.hasOnly && !context.isParentOnly && entry.mode !== "only");
  if (shouldSkip || entry.callback === undefined) {
    state.skipped += 1;
    report.skipped += 1;
    report.tests.push({
      durationMilliseconds: 0,
      fullName,
      name: entry.name,
      status: "skipped",
    });
    return;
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
    const elapsed = Date.now() - startedAt;
    state.passed += 1;
    report.passed += 1;
    report.tests.push({
      durationMilliseconds: elapsed,
      fullName,
      name: entry.name,
      status: "passed",
    });
  } catch (caught: unknown) {
    recordFailure(state, report, entry.name, fullName, caught, Date.now() - startedAt);
  }
}

async function runSuiteHooksWithFailureCapture(
  state: TestRunState,
  report: MutableSuiteDiagnostic,
  suitePrefix: string,
  hookLabel: "beforeAll" | "afterAll",
  hooks: readonly LifecycleHookFunction[],
): Promise<boolean> {
  const startedAt = Date.now();
  try {
    await executeHooks(hooks);
    return true;
  } catch (caught: unknown) {
    recordFailure(
      state,
      report,
      hookLabel,
      joinFullName(suitePrefix, hookLabel),
      caught,
      Date.now() - startedAt,
    );
    return false;
  }
}

async function executeSuite(
  state: TestRunState,
  suite: TestSuite,
  context: SuiteExecutionContext,
): Promise<MutableSuiteDiagnostic> {
  const startedAt = Date.now();
  const report = createSuiteDiagnostic(suite.name);
  const suitePrefix = joinFullName(context.prefix, suite.name);
  const isSuiteSkipped = context.isParentSkipped || suite.mode === "skip";
  const isSuiteOnly = context.isParentOnly || suite.mode === "only";
  const combinedBeforeEach = context.inheritedBeforeEach.concat(suite.beforeEachHooks);
  const combinedAfterEach = suite.afterEachHooks.concat(context.inheritedAfterEach);

  if (!isSuiteSkipped && suite.beforeAllHooks.length > 0) {
    const ranBeforeAll = await runSuiteHooksWithFailureCapture(
      state,
      report,
      suitePrefix,
      "beforeAll",
      suite.beforeAllHooks,
    );
    if (!ranBeforeAll) {
      report.durationMilliseconds = Date.now() - startedAt;
      return report;
    }
  }

  const childContext: SuiteExecutionContext = {
    prefix: suitePrefix,
    inheritedBeforeEach: combinedBeforeEach,
    inheritedAfterEach: combinedAfterEach,
    isParentSkipped: isSuiteSkipped,
    isParentOnly: isSuiteOnly,
  };

  for (const entry of suite.tests) {
    await executeSingleTest(state, report, entry, childContext);
  }
  for (const child of suite.children) {
    const childReport = await executeSuite(state, child, childContext);
    report.children.push(childReport);
    report.passed += childReport.passed;
    report.failed += childReport.failed;
    report.skipped += childReport.skipped;
    report.todo += childReport.todo;
  }

  if (!isSuiteSkipped && suite.afterAllHooks.length > 0) {
    await runSuiteHooksWithFailureCapture(
      state,
      report,
      suitePrefix,
      "afterAll",
      suite.afterAllHooks,
    );
  }

  report.durationMilliseconds = Date.now() - startedAt;
  return report;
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

  const state: TestRunState = {
    filter: options?.filter,
    hasOnly: suiteHasOnly(activeRoot),
    failures: [],
    passed: 0,
    failed: 0,
    skipped: 0,
    todo: 0,
  };
  const startedAt = Date.now();
  const rootContext: SuiteExecutionContext = {
    prefix: "",
    inheritedBeforeEach: [],
    inheritedAfterEach: [],
    isParentSkipped: false,
    isParentOnly: false,
  };

  const topLevelReports: MutableSuiteDiagnostic[] = [];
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

  const batchContext: SuiteBatchExecutionContext = {
    childContext,
    state,
    topLevelReports,
  };

  if (parallelSuites.length > 0) {
    const workerCount = Math.min(concurrency, parallelSuites.length);
    const queue: ParallelSuiteQueue = {
      nextIndex: 0,
      suites: parallelSuites,
    };
    const workers: Promise<void>[] = [];
    for (let index = 0; index < workerCount; index += 1) {
      workers.push(runParallelSuiteWorker(queue, batchContext));
    }
    await Promise.all(workers);
  }

  await runSequentialSuites(sequentialSuites, batchContext, 0);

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
    const looseReport = await executeSuite(state, looseSuite, rootContext);
    topLevelReports.push(looseReport);
  }

  const total = state.passed + state.failed + state.skipped + state.todo;
  return {
    durationMilliseconds: Date.now() - startedAt,
    failed: state.failed,
    failures: state.failures,
    passed: state.passed,
    skipped: state.skipped,
    suites: topLevelReports,
    todo: state.todo,
    total,
  };
}

interface SuiteBatchExecutionContext {
  readonly childContext: SuiteExecutionContext;
  readonly state: TestRunState;
  readonly topLevelReports: MutableSuiteDiagnostic[];
}

interface ParallelSuiteQueue {
  nextIndex: number;
  readonly suites: readonly TestSuite[];
}

async function runParallelSuiteWorker(
  queue: ParallelSuiteQueue,
  batchContext: SuiteBatchExecutionContext,
): Promise<void> {
  if (queue.nextIndex >= queue.suites.length) {
    return;
  }
  const currentIndex = queue.nextIndex;
  queue.nextIndex += 1;
  const suite = queue.suites[currentIndex];
  if (suite !== undefined) {
    const suiteReport = await executeSuite(batchContext.state, suite, batchContext.childContext);
    batchContext.topLevelReports.push(suiteReport);
  }
  await runParallelSuiteWorker(queue, batchContext);
}

async function runSequentialSuites(
  suites: readonly TestSuite[],
  batchContext: SuiteBatchExecutionContext,
  index: number,
): Promise<void> {
  const suite = suites[index];
  if (suite === undefined) {
    return;
  }
  const suiteReport = await executeSuite(batchContext.state, suite, batchContext.childContext);
  batchContext.topLevelReports.push(suiteReport);
  await runSequentialSuites(suites, batchContext, index + 1);
}
