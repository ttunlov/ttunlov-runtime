/* oxlint-disable max-lines */
/**
 * Installs the `console` global backed by the native console logging
 * bridge and optional monotonic microsecond clock.
 *
 * @module ttunlov:web/console
 * @internal
 */
import { coerceToString } from "ttunlov:shared/_values/guards";
import { formatTable, prettyPrint, TABLE_BORDER_STYLE } from "ttunlov:shared/values";

/** Native host bridge contract for `console` output and monotonic clock calls. */
export interface ConsoleNativeBridge {
  web_console_debug(text: string): void;
  web_console_error(text: string): void;
  web_console_info(text: string): void;
  web_console_log(text: string): void;
  web_console_warn(text: string): void;
  web_core_monotonic_us?: () => number;
}

interface ConsoleDirectoryOptionsLocal {
  readonly colors?: boolean;
  readonly depth?: number | null;
  readonly showHidden?: boolean;
}

interface ConsoleApi {
  assert(condition?: unknown, ...data: readonly unknown[]): void;
  clear(): void;
  count(label?: unknown): void;
  countReset(label?: unknown): void;
  debug(...consoleArguments: readonly unknown[]): void;
  dir(item?: unknown, options?: ConsoleDirectoryOptionsLocal): void;
  error(...consoleArguments: readonly unknown[]): void;
  group(...data: readonly unknown[]): void;
  groupCollapsed(...data: readonly unknown[]): void;
  groupEnd(): void;
  info(...consoleArguments: readonly unknown[]): void;
  log(...consoleArguments: readonly unknown[]): void;
  table(tabularData?: unknown, properties?: readonly string[]): void;
  time(label?: unknown): void;
  timeEnd(label?: unknown): void;
  timeLog(label?: unknown, ...data: readonly unknown[]): void;
  trace(...data: readonly unknown[]): void;
  warn(...consoleArguments: readonly unknown[]): void;
}

interface ConsoleGlobal {
  console: ConsoleApi;
}

const DEFAULT_INSPECT_DEPTH = 2;
const GROUP_INDENT_UNIT = "  ";
const DEFAULT_LABEL = "default";

function formatConsoleValue(target: unknown, depth: number | null): string {
  if (typeof target === "string") {
    return target;
  }
  return prettyPrint(target, {
    compact: true,
    depth: depth ?? Number.POSITIVE_INFINITY,
    useColor: false,
  });
}

function formatPrintfSpecifier(specifier: string, currentArgument: unknown): string | null {
  if (specifier === "s") {
    return String(currentArgument);
  }
  if (specifier === "d" || specifier === "i") {
    return typeof currentArgument === "symbol"
      ? "NaN"
      : String(Math.trunc(Number(String(currentArgument))));
  }
  if (specifier === "f") {
    return typeof currentArgument === "symbol" ? "NaN" : String(Number(String(currentArgument)));
  }
  if (specifier === "o" || specifier === "O") {
    return formatConsoleValue(currentArgument, DEFAULT_INSPECT_DEPTH);
  }
  if (specifier === "c") {
    return "";
  }
  return null;
}

function formatPrintfTemplate(
  formatTemplate: string,
  consoleArguments: readonly unknown[],
): string {
  let argumentIndex = 1;
  let formatted = "";
  for (let characterIndex = 0; characterIndex < formatTemplate.length; characterIndex += 1) {
    const character = formatTemplate.charAt(characterIndex);
    if (character === "%" && characterIndex + 1 < formatTemplate.length) {
      const specifier = formatTemplate.charAt(characterIndex + 1);
      if (specifier === "%") {
        formatted += "%";
        characterIndex += 1;
        continue;
      }
      if (argumentIndex < consoleArguments.length) {
        const replacement = formatPrintfSpecifier(specifier, consoleArguments[argumentIndex]);
        if (replacement !== null) {
          formatted += replacement;
          argumentIndex += 1;
          characterIndex += 1;
          continue;
        }
      }
    }
    formatted += character;
  }
  const trailingArguments: string[] = [];
  for (
    let trailingIndex = argumentIndex;
    trailingIndex < consoleArguments.length;
    trailingIndex += 1
  ) {
    trailingArguments.push(
      formatConsoleValue(consoleArguments[trailingIndex], DEFAULT_INSPECT_DEPTH),
    );
  }
  return trailingArguments.length > 0 ? formatted + " " + trailingArguments.join(" ") : formatted;
}

function formatConsoleArguments(consoleArguments: readonly unknown[]): string {
  if (consoleArguments.length === 0) {
    return "";
  }
  if (typeof consoleArguments[0] === "string" && consoleArguments.length > 1) {
    return formatPrintfTemplate(consoleArguments[0], consoleArguments);
  }
  return consoleArguments
    .map((entry: unknown): string => formatConsoleValue(entry, DEFAULT_INSPECT_DEPTH))
    .join(" ");
}

function quoteTableRow(rowValue: unknown): unknown {
  if (typeof rowValue === "string") {
    return "'" + rowValue + "'";
  }
  if (rowValue === null || typeof rowValue !== "object") {
    return rowValue;
  }
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- guarded by typeof === "object" && !== null
  const sourceRecord = rowValue as Record<string, unknown>;
  const quotedRecord: Record<string, unknown> = {};
  for (const propertyKey of Object.keys(sourceRecord)) {
    const propertyValue = sourceRecord[propertyKey];
    quotedRecord[propertyKey] =
      typeof propertyValue === "string" ? "'" + propertyValue + "'" : propertyValue;
  }
  return quotedRecord;
}

function quoteTableData(tabularData: unknown): unknown {
  if (tabularData === null || typeof tabularData !== "object") {
    return tabularData;
  }
  if (Array.isArray(tabularData)) {
    return tabularData.map((rowValue) => quoteTableRow(rowValue));
  }
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- guarded by typeof === "object" && !== null
  const sourceRecord = tabularData as Record<string, unknown>;
  const quotedRecord: Record<string, unknown> = {};
  for (const rowKey of Object.keys(sourceRecord)) {
    quotedRecord[rowKey] = quoteTableRow(sourceRecord[rowKey]);
  }
  return quotedRecord;
}

interface ConsoleRuntimeState {
  readonly activeTimers: Map<string, number>;
  groupDepth: number;
  readonly labelCounters: Map<string, number>;
  readonly nativeBridge: ConsoleNativeBridge;
}

type ConsoleLogLevel = "debug" | "error" | "info" | "log" | "warn";

function writeConsoleBridge(
  nativeBridge: Readonly<ConsoleNativeBridge>,
  level: ConsoleLogLevel,
  text: string,
): void {
  switch (level) {
    case "debug": {
      nativeBridge.web_console_debug(text);
      return;
    }
    case "error": {
      nativeBridge.web_console_error(text);
      return;
    }
    case "info": {
      nativeBridge.web_console_info(text);
      return;
    }
    case "log": {
      nativeBridge.web_console_log(text);
      return;
    }
    case "warn": {
      nativeBridge.web_console_warn(text);
    }
  }
}

// oxlint-disable-next-line typescript/prefer-readonly-parameter-types -- holds mutable console counters and timers
function emitConsoleLine(state: ConsoleRuntimeState, level: ConsoleLogLevel, text: string): void {
  if (state.groupDepth <= 0) {
    writeConsoleBridge(state.nativeBridge, level, text);
    return;
  }
  const indentation = GROUP_INDENT_UNIT.repeat(state.groupDepth);
  writeConsoleBridge(
    state.nativeBridge,
    level,
    text
      .split("\n")
      .map((line: string): string => indentation + line)
      .join("\n"),
  );
}

function normalizeConsoleLabel(label: unknown): string {
  return label === undefined ? DEFAULT_LABEL : coerceToString(label);
}

function emitConsoleTimerElapsed(
  // oxlint-disable-next-line typescript/prefer-readonly-parameter-types -- mutates state.activeTimers in place
  state: ConsoleRuntimeState,
  label: unknown,
  shouldDelete: boolean,
  trailingData: readonly unknown[],
): void {
  const timerKey = normalizeConsoleLabel(label);
  const startTimestampMilliseconds = state.activeTimers.get(timerKey);
  if (startTimestampMilliseconds === undefined) {
    emitConsoleLine(state, "warn", "Timer '" + timerKey + "' does not exist");
    return;
  }
  if (shouldDelete) {
    state.activeTimers.delete(timerKey);
  }
  const elapsedMilliseconds = Math.max(
    0,
    $ttunlov_monotonic_ms(state.nativeBridge) - startTimestampMilliseconds,
  ).toFixed(3);
  const suffix = trailingData.length > 0 ? " " + formatConsoleArguments(trailingData) : "";
  emitConsoleLine(state, "log", timerKey + ": " + elapsedMilliseconds + "ms" + suffix);
}

function createConsoleTimerMethods(
  // oxlint-disable-next-line typescript/prefer-readonly-parameter-types -- mutates state.activeTimers in place
  state: ConsoleRuntimeState,
): Pick<ConsoleApi, "time" | "timeLog" | "timeEnd" | "trace"> {
  return {
    time(label?: unknown): void {
      const timerKey = normalizeConsoleLabel(label);
      if (state.activeTimers.has(timerKey)) {
        emitConsoleLine(state, "warn", "Timer '" + timerKey + "' already exists");
        return;
      }
      state.activeTimers.set(timerKey, $ttunlov_monotonic_ms(state.nativeBridge));
    },
    timeLog(label?: unknown, ...data: readonly unknown[]): void {
      emitConsoleTimerElapsed(state, label, false, data);
    },
    timeEnd(label?: unknown): void {
      emitConsoleTimerElapsed(state, label, true, []);
    },
    trace(...data: readonly unknown[]): void {
      const stackHolder = new Error();
      const rawStack = typeof stackHolder.stack === "string" ? stackHolder.stack : "";
      const stackFrames = rawStack
        .split("\n")
        .slice(1)
        .filter((line: string): boolean => !line.includes("at trace ("));
      const headerLine = data.length > 0 ? "Trace: " + formatConsoleArguments(data) : "Trace";
      const output =
        stackFrames.length > 0 ? headerLine + "\n" + stackFrames.join("\n") : headerLine;
      emitConsoleLine(state, "error", output);
    },
  };
}

function createConsoleGroupMethods(
  // oxlint-disable-next-line typescript/prefer-readonly-parameter-types -- mutates state.groupDepth in place
  state: ConsoleRuntimeState,
): Pick<ConsoleApi, "clear" | "group" | "groupCollapsed" | "groupEnd" | "table"> {
  const enterGroup = (...data: readonly unknown[]): void => {
    if (data.length > 0) {
      emitConsoleLine(state, "log", formatConsoleArguments(data));
    }
    state.groupDepth += 1;
  };
  return {
    clear(): void {
      state.groupDepth = 0;
    },
    group: enterGroup,
    groupCollapsed: enterGroup,
    groupEnd(): void {
      if (state.groupDepth > 0) {
        state.groupDepth -= 1;
      }
    },
    table(tabularData?: unknown, properties?: readonly string[]): void {
      const renderedTable = formatTable(quoteTableData(tabularData), {
        border: TABLE_BORDER_STYLE.ascii,
        showIndex: true,
        ...(properties === undefined ? {} : { columns: properties }),
      });
      emitConsoleLine(
        state,
        "log",
        renderedTable.length === 0 ? formatConsoleArguments([tabularData]) : renderedTable,
      );
    },
  };
}

function createConsoleCountMethods(
  // oxlint-disable-next-line typescript/prefer-readonly-parameter-types -- mutates state.labelCounters in place
  state: ConsoleRuntimeState,
): Pick<ConsoleApi, "assert" | "count" | "countReset" | "dir"> {
  return {
    assert(condition?: unknown, ...data: readonly unknown[]): void {
      const isTruthy = Boolean(condition);
      if (isTruthy) {
        return;
      }
      const message =
        data.length === 0
          ? "Assertion failed"
          : "Assertion failed: " + formatConsoleArguments(data);
      emitConsoleLine(state, "error", message);
    },
    count(label?: unknown): void {
      const counterKey = normalizeConsoleLabel(label);
      const nextCount = (state.labelCounters.get(counterKey) ?? 0) + 1;
      state.labelCounters.set(counterKey, nextCount);
      emitConsoleLine(state, "log", counterKey + ": " + String(nextCount));
    },
    countReset(label?: unknown): void {
      const counterKey = normalizeConsoleLabel(label);
      if (!state.labelCounters.has(counterKey)) {
        emitConsoleLine(state, "warn", "Count for '" + counterKey + "' does not exist");
        return;
      }
      state.labelCounters.set(counterKey, 0);
    },
    dir(item?: unknown, options?: ConsoleDirectoryOptionsLocal): void {
      const inspectDepth =
        options && Object.prototype.hasOwnProperty.call(options, "depth")
          ? (options.depth ?? null)
          : DEFAULT_INSPECT_DEPTH;
      emitConsoleLine(state, "log", formatConsoleValue(item, inspectDepth));
    },
  };
}

/**
 * Installs the `console` object onto `globalThis`.
 *
 * @param __native Native host bridge implementing `web_console_*` logging calls
 */
export function installConsole(__native: Readonly<ConsoleNativeBridge>): void {
  const state: ConsoleRuntimeState = {
    nativeBridge: __native,
    groupDepth: 0,
    labelCounters: new Map<string, number>(),
    activeTimers: new Map<string, number>(),
  };

  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- installs console global onto globalThis
  const globalObject = globalThis as unknown as ConsoleGlobal;
  globalObject.console = {
    log: (...consoleArguments: readonly unknown[]): void => {
      emitConsoleLine(state, "log", formatConsoleArguments(consoleArguments));
    },
    info: (...consoleArguments: readonly unknown[]): void => {
      emitConsoleLine(state, "info", formatConsoleArguments(consoleArguments));
    },
    warn: (...consoleArguments: readonly unknown[]): void => {
      emitConsoleLine(state, "warn", formatConsoleArguments(consoleArguments));
    },
    error: (...consoleArguments: readonly unknown[]): void => {
      emitConsoleLine(state, "error", formatConsoleArguments(consoleArguments));
    },
    debug: (...consoleArguments: readonly unknown[]): void => {
      emitConsoleLine(state, "debug", formatConsoleArguments(consoleArguments));
    },
    ...createConsoleCountMethods(state),
    ...createConsoleGroupMethods(state),
    ...createConsoleTimerMethods(state),
  };
}
