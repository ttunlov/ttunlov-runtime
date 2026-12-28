/**
 * Console formatting for suite outcomes, failure details, and run summaries.
 *
 * @module
 * @internal
 */
import type {
  RecordedTestOutcome,
  SuiteReport,
  TestRunState,
  TestRunSummary,
} from "ttunlov:test/_runner/types";
import type { Styler } from "ttunlov:text/ansi";

const RULE_WIDTH = 64;
const SLOW_TEST_THRESHOLD_MILLISECONDS = 500;
const SUITE_NAME_COLUMN_WIDTH = 44;

function formatError(error: unknown): string {
  if (error instanceof Error) {
    return error.stack !== undefined && error.stack.length > 0
      ? error.stack
      : error.name + ": " + error.message;
  }
  return String(error);
}

function formatDuration(milliseconds: number): string {
  if (milliseconds >= 1000) {
    return `${(milliseconds / 1000).toFixed(2)}s`;
  }
  return `${String(milliseconds)}ms`;
}

function styleDuration(styler: Styler, milliseconds: number): string {
  const formatted = formatDuration(milliseconds);
  return milliseconds >= SLOW_TEST_THRESHOLD_MILLISECONDS
    ? styler.yellow(formatted)
    : styler.dim(formatted);
}

function indentMultiline(text: string, prefix: string): string {
  return text
    .split("\n")
    .map((line) => `${prefix}${line}`)
    .join("\n");
}

function countReportTotal(report: SuiteReport): number {
  return report.passed + report.failed + report.skipped + report.todo;
}

function collectFailedOutcomes(report: SuiteReport, collected: RecordedTestOutcome[]): void {
  for (const outcome of report.tests) {
    if (outcome.status === "failed") {
      collected.push(outcome);
    }
  }
  for (const child of report.children) {
    collectFailedOutcomes(child, collected);
  }
}

function printVerboseChildren(report: SuiteReport, styler: Styler, depth: number): void {
  const indent = "  ".repeat(depth);
  for (const outcome of report.tests) {
    if (outcome.status === "passed") {
      console.log(
        `${indent}${styler.green("✓")} ${outcome.name} ${styler.dim(`(${formatDuration(outcome.durationMilliseconds)})`)}`,
      );
    } else if (outcome.status === "failed") {
      console.error(
        `${indent}${styler.red("✗")} ${styler.red(outcome.name)} ${styler.dim(`(${formatDuration(outcome.durationMilliseconds)})`)}`,
      );
      console.error(styler.dim(indentMultiline(formatError(outcome.error), `${indent}  `)));
    } else if (outcome.status === "skipped") {
      console.log(`${indent}${styler.yellow("○")} ${styler.dim(`${outcome.name} (skipped)`)}`);
    } else {
      console.log(`${indent}${styler.cyan("✎")} ${styler.dim(`${outcome.name} (todo)`)}`);
    }
  }
  for (const child of report.children) {
    if (countReportTotal(child) === 0) {
      continue;
    }
    if (child.name.length > 0) {
      console.log(`${indent}${child.name}`);
      printVerboseChildren(child, styler, depth + 1);
    } else {
      printVerboseChildren(child, styler, depth);
    }
  }
}

export function printSuiteReport(report: SuiteReport, styler: Styler, isVerbose: boolean): void {
  const total = countReportTotal(report);
  if (total === 0) {
    return;
  }
  const suiteLabel = report.name.length > 0 ? report.name : "(root)";
  const paddedLabel =
    suiteLabel.length >= SUITE_NAME_COLUMN_WIDTH
      ? `${suiteLabel}  `
      : suiteLabel.padEnd(SUITE_NAME_COLUMN_WIDTH, " ");
  const durationText = styleDuration(styler, report.durationMilliseconds);

  if (report.failed > 0) {
    const badge = styler.bold(styler.red("FAIL"));
    const ratio = styler.red(`${String(report.passed)}/${String(total)}`.padStart(9, " "));
    console.error(`  ${badge}  ${styler.bold(paddedLabel)}${ratio}  ${durationText}`);
    if (isVerbose) {
      printVerboseChildren(report, styler, 2);
      return;
    }
    const failedOutcomes: RecordedTestOutcome[] = [];
    collectFailedOutcomes(report, failedOutcomes);
    for (const failure of failedOutcomes) {
      const displayName =
        report.name.length > 0 && failure.fullName.startsWith(`${report.name} > `)
          ? failure.fullName.slice(report.name.length + 3)
          : failure.fullName;
      console.error(
        `    ${styler.red("✗")} ${styler.red(displayName)} ${styler.dim(`(${formatDuration(failure.durationMilliseconds)})`)}`,
      );
      console.error(styler.dim(indentMultiline(formatError(failure.error), "      ")));
    }
    return;
  }

  const badge =
    report.passed === 0 && report.skipped > 0
      ? styler.bold(styler.yellow("SKIP"))
      : styler.bold(styler.green("PASS"));
  const countLabel = `${String(total)} ${total === 1 ? "test" : "tests"}`.padStart(9, " ");
  const extras: string[] = [];
  if (report.skipped > 0) {
    extras.push(styler.yellow(`${String(report.skipped)} skipped`));
  }
  if (report.todo > 0) {
    extras.push(styler.cyan(`${String(report.todo)} todo`));
  }
  const extraSuffix =
    extras.length > 0 ? `  ${styler.dim("(")}${extras.join(", ")}${styler.dim(")")}` : "";
  console.log(`  ${badge}  ${paddedLabel}${styler.dim(countLabel)}  ${durationText}${extraSuffix}`);
  if (isVerbose) {
    printVerboseChildren(report, styler, 2);
  }
}

export function buildTestSummary(
  state: TestRunState,
  suiteReports: readonly SuiteReport[],
  durationMilliseconds: number,
): TestRunSummary {
  const styler = state.styler;
  const total = state.passed + state.failed + state.skipped + state.todo;
  const activeSuites = suiteReports.filter((report) => countReportTotal(report) > 0);
  const failedSuites = activeSuites.filter((report) => report.failed > 0).length;
  const passedSuites = activeSuites.length - failedSuites;

  if (state.failures.length > 0) {
    const header = "── Failures ";
    const tail = "─".repeat(Math.max(4, RULE_WIDTH - header.length));
    console.error("");
    console.error(styler.bold(styler.red(`${header}${tail}`)));
    for (let index = 0; index < state.failures.length; index += 1) {
      const failure = state.failures[index];
      if (failure === undefined) {
        continue;
      }
      console.error("");
      console.error(`  ${styler.bold(styler.red(`${String(index + 1)}) ${failure.name}`))}`);
      console.error(indentMultiline(formatError(failure.error), "     "));
    }
  }

  const rule = styler.dim("─".repeat(RULE_WIDTH));
  const suiteParts: string[] = [];
  if (passedSuites > 0 || failedSuites === 0) {
    suiteParts.push(styler.bold(styler.green(`${String(passedSuites)} passed`)));
  }
  if (failedSuites > 0) {
    suiteParts.push(styler.bold(styler.red(`${String(failedSuites)} failed`)));
  }

  const testParts: string[] = [];
  if (state.passed > 0 || total === 0) {
    testParts.push(styler.bold(styler.green(`${String(state.passed)} passed`)));
  }
  if (state.failed > 0) {
    testParts.push(styler.bold(styler.red(`${String(state.failed)} failed`)));
  }
  if (state.skipped > 0) {
    testParts.push(styler.yellow(`${String(state.skipped)} skipped`));
  }
  if (state.todo > 0) {
    testParts.push(styler.cyan(`${String(state.todo)} todo`));
  }

  const separator = styler.dim(" | ");
  console.log("");
  console.log(rule);
  if (activeSuites.length > 0) {
    console.log(
      `  ${styler.dim("Suites  ")} ${suiteParts.join(separator)} ${styler.dim(`(${String(activeSuites.length)})`)}`,
    );
  }
  console.log(
    `  ${styler.dim("Tests   ")} ${testParts.join(separator)} ${styler.dim(`(${String(total)})`)}`,
  );
  console.log(`  ${styler.dim("Duration")} ${styleDuration(styler, durationMilliseconds)}`);

  return {
    total: total,
    passed: state.passed,
    failed: state.failed,
    skipped: state.skipped,
    todo: state.todo,
    durationMilliseconds: durationMilliseconds,
    failures: state.failures,
  };
}
