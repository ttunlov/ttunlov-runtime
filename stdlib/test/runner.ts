/**
 * `ttunlov:test/runner`: Registers and executes test suites, lifecycle hooks, and nested test steps.
 *
 * @module
 */
export type {
  DescribeRegistrar,
  LifecycleHookFunction,
  RunTestsOptions,
  SuiteDiagnostic,
  TestContext,
  TestFailure,
  TestFunction,
  TestOutcome,
  TestOutcomeStatus,
  TestRegistrar,
  TestRunSummary,
} from "ttunlov:test/_runner/types";
export { runTests } from "ttunlov:test/_runner/executor";
export {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  it,
  test,
} from "ttunlov:test/_runner/registry";
