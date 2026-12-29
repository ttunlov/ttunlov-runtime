import type { SuiteDiagnostic, TestFailure, TestOutcome } from "ttunlov:test/runner";
import type { Styler } from "ttunlov:text/ansi";
import type { TestFileResult } from "ttunlov:toolchain/testing";

const RULE_WIDTH = 64;
const SLOW_TEST_THRESHOLD_MILLISECONDS = 500;
const SUITE_NAME_COLUMN_WIDTH = 44;

export interface TestRunReportOptions {
  readonly durationMilliseconds: number;
  readonly isVerbose: boolean;
  readonly shardResults: readonly TestFileResult[];
  readonly styler: Styler;
  readonly suites: readonly SuiteDiagnostic[];
}

function formatDuration(milliseconds: number): string {
  return milliseconds >= 1000
    ? `${(milliseconds / 1000).toFixed(2)}s`
    : `${String(milliseconds)}ms`;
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

function countSuiteTotal(report: SuiteDiagnostic): number {
  return report.passed + report.failed + report.skipped + report.todo;
}

function collectFailedOutcomes(report: SuiteDiagnostic, collected: TestOutcome[]): void {
  for (const outcome of report.tests) {
    if (outcome.status === "failed") {
      collected.push(outcome);
    }
  }
  for (const child of report.children) {
    collectFailedOutcomes(child, collected);
  }
}

function writeRawOutput(text: string, write: (message: string) => void): void {
  if (text.length > 0) {
    write(text.endsWith("\n") ? text.slice(0, -1) : text);
  }
}

export function compareNamesAlphabetically(left: string, right: string): number {
  const leftLower = left.toLowerCase();
  const rightLower = right.toLowerCase();
  if (leftLower < rightLower) {
    return -1;
  }
  if (leftLower > rightLower) {
    return 1;
  }
  if (left < right) {
    return -1;
  }
  return left > right ? 1 : 0;
}

function printVerboseChildren(report: SuiteDiagnostic, styler: Styler, depth: number): void {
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
    } else if (outcome.status === "skipped") {
      console.log(`${indent}${styler.yellow("○")} ${styler.dim(`${outcome.name} (skipped)`)}`);
    } else {
      console.log(`${indent}${styler.cyan("✎")} ${styler.dim(`${outcome.name} (todo)`)}`);
    }
  }
  for (const child of report.children) {
    if (countSuiteTotal(child) === 0) {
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

function printSuiteDiagnostic(report: SuiteDiagnostic, styler: Styler, isVerbose: boolean): void {
  const total = countSuiteTotal(report);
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
    const failedOutcomes: TestOutcome[] = [];
    collectFailedOutcomes(report, failedOutcomes);
    for (const failure of failedOutcomes) {
      const displayName =
        report.name.length > 0 && failure.fullName.startsWith(`${report.name} > `)
          ? failure.fullName.slice(report.name.length + 3)
          : failure.fullName;
      console.error(
        `    ${styler.red("✗")} ${styler.red(displayName)} ${styler.dim(`(${formatDuration(failure.durationMilliseconds)})`)}`,
      );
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

function printFailuresSection(failures: readonly TestFailure[], styler: Styler): void {
  if (failures.length === 0) {
    return;
  }
  const header = "── Failures ";
  const tail = "─".repeat(Math.max(4, RULE_WIDTH - header.length));
  console.error("");
  console.error(styler.bold(styler.red(`${header}${tail}`)));
  for (const [index, failure] of failures.entries()) {
    console.error("");
    console.error(`  ${styler.bold(styler.red(`${String(index + 1)}) ${failure.name}`))}`);
    console.error(indentMultiline(failure.errorMessage, "     "));
  }
}

function printShardConsoleOutput(
  shardResults: readonly TestFileResult[],
  isVerbose: boolean,
): void {
  for (const shard of shardResults) {
    const didCrashWithoutReport = !shard.success && shard.suites.length === 0;
    if (!isVerbose && !didCrashWithoutReport) {
      continue;
    }
    writeRawOutput(shard.stdout, console.log);
    writeRawOutput(shard.stderr, console.error);
  }
}

export function printTestRunReport(options: TestRunReportOptions): void {
  const { durationMilliseconds, isVerbose, shardResults, styler, suites } = options;
  const sortedSuites = suites.toSorted((left, right) =>
    compareNamesAlphabetically(left.name, right.name),
  );
  for (const suite of sortedSuites) {
    printSuiteDiagnostic(suite, styler, isVerbose);
  }

  printShardConsoleOutput(shardResults, isVerbose);

  const allFailures = shardResults
    .flatMap((shard) => shard.failures)
    .toSorted((left, right) => compareNamesAlphabetically(left.name, right.name));
  printFailuresSection(allFailures, styler);

  let passed = 0;
  let failed = 0;
  let skipped = 0;
  let todo = 0;
  for (const suite of sortedSuites) {
    passed += suite.passed;
    failed += suite.failed;
    skipped += suite.skipped;
    todo += suite.todo;
  }
  const total = passed + failed + skipped + todo;
  const activeSuites = sortedSuites.filter((suite) => countSuiteTotal(suite) > 0);
  const failedSuites = activeSuites.filter((suite) => suite.failed > 0).length;
  const passedSuites = activeSuites.length - failedSuites;

  const suiteParts: string[] = [];
  if (passedSuites > 0 || failedSuites === 0) {
    suiteParts.push(styler.bold(styler.green(`${String(passedSuites)} passed`)));
  }
  if (failedSuites > 0) {
    suiteParts.push(styler.bold(styler.red(`${String(failedSuites)} failed`)));
  }

  const testParts: string[] = [];
  if (passed > 0 || total === 0) {
    testParts.push(styler.bold(styler.green(`${String(passed)} passed`)));
  }
  if (failed > 0) {
    testParts.push(styler.bold(styler.red(`${String(failed)} failed`)));
  }
  if (skipped > 0) {
    testParts.push(styler.yellow(`${String(skipped)} skipped`));
  }
  if (todo > 0) {
    testParts.push(styler.cyan(`${String(todo)} todo`));
  }

  const separator = styler.dim(" | ");
  console.log("");
  console.log(styler.dim("─".repeat(RULE_WIDTH)));
  if (activeSuites.length > 0) {
    console.log(
      `  ${styler.dim("Suites  ")} ${suiteParts.join(separator)} ${styler.dim(`(${String(activeSuites.length)})`)}`,
    );
  }
  console.log(
    `  ${styler.dim("Tests   ")} ${testParts.join(separator)} ${styler.dim(`(${String(total)})`)}`,
  );
  console.log(`  ${styler.dim("Duration")} ${styleDuration(styler, durationMilliseconds)}`);
}
