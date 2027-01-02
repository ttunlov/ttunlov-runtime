/**
 * `ttunlov:text/_jinja2/expressions`: Jinja2 expression evaluation, variable
 * lookup, slicing, comparisons, callable invocation, and filter dispatch. Not
 * part of the public API surface.
 *
 * @module
 * @internal
 */

import type {
  CallArgumentNode,
  CompareOperator,
  ExpressionNode,
  FilterCallNode,
  InternalCallable,
  MacroParameterNode,
  ReadonlyScopeFrame,
  RenderState,
  ScopeFrame,
} from "ttunlov:text/_jinja2/types";
import {
  BLOCKED_PROPERTY_NAMES,
  CALLABLE_TAG,
  MAXIMUM_REPEAT_LENGTH,
  compareValues,
  createTaggedCallable,
  defineOwnProperty,
  escapeHTML,
  isSafeString,
  isTaggedCallable,
  isTruthy,
  isValueIn,
  resolveIndex,
  resolveMember,
  stringifyValue,
  toIterableArray,
  unwrapSafe,
  valuesEqual,
} from "ttunlov:text/_jinja2/types";
import { BUILTIN_FILTERS } from "ttunlov:text/_jinja2/filters";
import { BUILTIN_FUNCTIONS } from "ttunlov:text/_jinja2/functions";
import { runBuiltinTest } from "ttunlov:text/_jinja2/tests";

export function createScopeFrame(parent: ReadonlyScopeFrame | undefined): ScopeFrame {
  return { parent, values: new Map<string, unknown>() };
}

export function bindTargets(
  targets: readonly string[],
  value: unknown,
  // oxlint-disable-next-line typescript/prefer-readonly-parameter-types -- binds unpacked variables into scope frame in place
  scope: ScopeFrame,
): void {
  if (targets.length === 1) {
    const singleTarget = targets[0];
    if (singleTarget !== undefined) {
      scope.values.set(singleTarget, value);
    }
    return;
  }
  const unpacked = toIterableArray(value);
  for (let index = 0; index < targets.length; index += 1) {
    const targetName = targets[index];
    if (targetName !== undefined) {
      scope.values.set(targetName, unpacked[index]);
    }
  }
}

export function bindMacroParameters(
  parameters: readonly MacroParameterNode[],
  positionalArgs: readonly unknown[],
  keywordArgs: Readonly<Record<string, unknown>> | undefined,
  definitionScope: ReadonlyScopeFrame,
  // oxlint-disable-next-line typescript/prefer-readonly-parameter-types -- binds macro parameters into target scope frame in place
  targetScope: ScopeFrame,
  // oxlint-disable-next-line typescript/prefer-readonly-parameter-types -- passes mutable per-render execution state to default expressions
  state: RenderState,
  // oxlint-disable-next-line typescript/prefer-readonly-parameter-types -- records consumed keyword names in caller-provided set in place
  consumedKeywords?: Set<string>,
): void {
  for (let index = 0; index < parameters.length; index += 1) {
    const parameter = parameters[index];
    if (parameter === undefined) {
      continue;
    }
    if (index < positionalArgs.length) {
      targetScope.values.set(parameter.name, positionalArgs[index]);
    } else if (keywordArgs !== undefined && Object.hasOwn(keywordArgs, parameter.name)) {
      targetScope.values.set(parameter.name, keywordArgs[parameter.name]);
      consumedKeywords?.add(parameter.name);
    } else if (parameter.defaultValue === undefined) {
      targetScope.values.set(parameter.name, undefined);
    } else {
      targetScope.values.set(
        parameter.name,
        evaluateExpression(parameter.defaultValue, definitionScope, state),
      );
    }
  }
}

export function createChangedTracker(): unknown {
  let lastChangedArgs: readonly unknown[] | undefined;
  return createTaggedCallable((args) => {
    if (lastChangedArgs !== undefined && valuesEqual(lastChangedArgs, args)) {
      return false;
    }
    lastChangedArgs = args;
    return true;
  });
}

export function captureOutput(
  // oxlint-disable-next-line typescript/prefer-readonly-parameter-types -- swaps and restores render output buffer on state in place
  state: RenderState,
  action: () => void,
): string {
  const previousOutput = state.output;
  const captured: string[] = [];
  state.output = captured;
  try {
    action();
  } finally {
    state.output = previousOutput;
  }
  return captured.join("");
}

export function emitValue(
  value: unknown,
  // oxlint-disable-next-line typescript/prefer-readonly-parameter-types -- appends rendered string to state output buffer in place
  state: RenderState,
): void {
  if (value === undefined) {
    return;
  }
  if (isSafeString(value)) {
    state.output.push(value.value);
    return;
  }
  const text = stringifyValue(value);
  state.output.push(state.autoEscape ? escapeHTML(text) : text);
}

export function lookupVariable(
  name: string,
  scope: ReadonlyScopeFrame,
  state: Readonly<Pick<RenderState, "context" | "environment">>,
): unknown {
  let cursor: ReadonlyScopeFrame | undefined = scope;
  while (cursor !== undefined) {
    if (cursor.values.has(name)) {
      return cursor.values.get(name);
    }
    cursor = cursor.parent;
  }
  if (!BLOCKED_PROPERTY_NAMES.has(name) && Object.hasOwn(state.context, name)) {
    return state.context[name];
  }
  const customFunction = state.environment.functions.get(name);
  if (customFunction !== undefined) {
    return createTaggedCallable((positional, keywordArgs) => {
      const unwrapped = positional.map((argument) => unwrapSafe(argument));
      if (keywordArgs !== undefined) {
        return customFunction(...unwrapped, keywordArgs);
      }
      return customFunction(...unwrapped);
    });
  }
  const builtinFunction = BUILTIN_FUNCTIONS.get(name);
  if (builtinFunction !== undefined) {
    return createTaggedCallable((positional, keywordArgs, _caller, renderState) =>
      builtinFunction(positional, keywordArgs, renderState),
    );
  }
  return undefined;
}

export function evaluateCallArguments(
  argumentNodes: readonly CallArgumentNode[],
  scope: ReadonlyScopeFrame,
  // oxlint-disable-next-line typescript/prefer-readonly-parameter-types -- passes mutable per-render execution state
  state: RenderState,
): {
  readonly keywords: Record<string, unknown> | undefined;
  readonly positional: unknown[];
} {
  const positional: unknown[] = [];
  let keywords: Record<string, unknown> | undefined;

  for (const argumentNode of argumentNodes) {
    const evaluated = evaluateExpression(argumentNode.value, scope, state);
    if (argumentNode.name === undefined) {
      positional.push(evaluated);
    } else {
      keywords ??= {};
      defineOwnProperty(keywords, argumentNode.name, evaluated);
    }
  }

  return { positional, keywords };
}

export function invokeCallable(
  callee: unknown,
  positionalArgs: readonly unknown[],
  keywordArgs: Readonly<Record<string, unknown>> | undefined,
  caller: InternalCallable | undefined,
  // oxlint-disable-next-line typescript/prefer-readonly-parameter-types -- passes mutable per-render execution state
  state: RenderState,
): unknown {
  if (isTaggedCallable(callee)) {
    return callee[CALLABLE_TAG](positionalArgs, keywordArgs, caller, state);
  }
  if (typeof callee === "function") {
    const unwrapped = positionalArgs.map((argument) => unwrapSafe(argument));
    if (keywordArgs !== undefined) {
      return Reflect.apply(callee, undefined, [...unwrapped, keywordArgs]);
    }
    return Reflect.apply(callee, undefined, unwrapped);
  }
  throw new Error("Attempted to call a non-callable value");
}

export function evaluateExpression(
  node: ExpressionNode,
  scope: ReadonlyScopeFrame,
  // oxlint-disable-next-line typescript/prefer-readonly-parameter-types -- passes mutable per-render execution state
  state: RenderState,
): unknown {
  switch (node.type) {
    case "literal":
      return node.value;
    case "identifier":
      return lookupVariable(node.name, scope, state);
    case "list":
      return node.elements.map((element) => evaluateExpression(element, scope, state));
    case "dict": {
      const record: Record<string, unknown> = {};
      for (const entry of node.entries) {
        const key = String(unwrapSafe(evaluateExpression(entry.key, scope, state)));
        const value = evaluateExpression(entry.value, scope, state);
        defineOwnProperty(record, key, value);
      }
      return record;
    }
    case "member": {
      const target = evaluateExpression(node.object, scope, state);
      return resolveMember(target, node.property);
    }
    case "index": {
      const target = evaluateExpression(node.object, scope, state);
      const index = evaluateExpression(node.index, scope, state);
      return resolveIndex(target, index);
    }
    case "slice": {
      const target = evaluateExpression(node.object, scope, state);
      const start =
        node.start === undefined ? undefined : evaluateExpression(node.start, scope, state);
      const stop =
        node.stop === undefined ? undefined : evaluateExpression(node.stop, scope, state);
      const step =
        node.step === undefined ? undefined : evaluateExpression(node.step, scope, state);
      return applySlice(target, start, stop, step);
    }
    case "unary": {
      const operand = evaluateExpression(node.operand, scope, state);
      if (node.operator === "not") {
        return !isTruthy(operand);
      }
      if (node.operator === "-") {
        return -toNumericValue(operand);
      }
      return toNumericValue(operand);
    }
    case "binary":
      return evaluateBinaryExpression(node, scope, state);
    case "logical": {
      const left = evaluateExpression(node.left, scope, state);
      if (node.operator === "and") {
        return isTruthy(left) ? evaluateExpression(node.right, scope, state) : left;
      }
      return isTruthy(left) ? left : evaluateExpression(node.right, scope, state);
    }
    case "compare":
      return evaluateCompareChain(node, scope, state);
    case "test": {
      const value = evaluateExpression(node.value, scope, state);
      const args = evaluateCallArguments(node.arguments, scope, state);
      const passed = runBuiltinTest(node.testName, value, args.positional, args.keywords);
      return node.negated ? !passed : passed;
    }
    case "conditional": {
      if (isTruthy(evaluateExpression(node.test, scope, state))) {
        return evaluateExpression(node.consequent, scope, state);
      }
      return node.alternate === undefined
        ? undefined
        : evaluateExpression(node.alternate, scope, state);
    }
    case "call": {
      const callee = evaluateExpression(node.callee, scope, state);
      const args = evaluateCallArguments(node.arguments, scope, state);
      return invokeCallable(callee, args.positional, args.keywords, undefined, state);
    }
    case "filter": {
      const target = evaluateExpression(node.target, scope, state);
      return applyFilterCall(
        target,
        { name: node.filterName, arguments: node.arguments },
        scope,
        state,
      );
    }
    default:
      throw new RangeError("Unsupported Jinja2 expression");
  }
}

export function applyFilterCall(
  target: unknown,
  filterCall: FilterCallNode,
  scope: ReadonlyScopeFrame,
  // oxlint-disable-next-line typescript/prefer-readonly-parameter-types -- passes mutable per-render execution state
  state: RenderState,
): unknown {
  const args = evaluateCallArguments(filterCall.arguments, scope, state);
  return invokeFilterByName(filterCall.name, target, args.positional, args.keywords, state);
}

export function invokeFilterByName(
  filterName: string,
  target: unknown,
  positionalArgs: readonly unknown[],
  keywordArgs: Readonly<Record<string, unknown>> | undefined,
  // oxlint-disable-next-line typescript/prefer-readonly-parameter-types -- passes mutable per-render execution state
  state: RenderState,
): unknown {
  const customFilter = state.environment.filters.get(filterName);
  if (customFilter !== undefined) {
    const unwrappedTarget = unwrapSafe(target);
    const unwrappedArgs = positionalArgs.map((argument) => unwrapSafe(argument));
    if (keywordArgs !== undefined) {
      return customFilter(unwrappedTarget, ...unwrappedArgs, keywordArgs);
    }
    return customFilter(unwrappedTarget, ...unwrappedArgs);
  }
  const builtin = BUILTIN_FILTERS.get(filterName);
  if (builtin !== undefined) {
    return builtin(target, positionalArgs, keywordArgs, state);
  }
  throw new Error(`Unknown Jinja2 filter '${filterName}'`);
}

function evaluateCompareChain(
  node: Extract<ExpressionNode, { readonly type: "compare" }>,
  scope: ReadonlyScopeFrame,
  // oxlint-disable-next-line typescript/prefer-readonly-parameter-types -- passes mutable per-render execution state
  state: RenderState,
): boolean {
  let currentLeft = evaluateExpression(node.left, scope, state);
  for (const comparison of node.comparisons) {
    const right = evaluateExpression(comparison.right, scope, state);
    if (!evaluateComparison(comparison.operator, currentLeft, right)) {
      return false;
    }
    currentLeft = right;
  }
  return true;
}

function isUnknownArray(candidate: unknown): candidate is readonly unknown[] {
  return Array.isArray(candidate);
}

function evaluateBinaryExpression(
  node: Extract<ExpressionNode, { readonly type: "binary" }>,
  scope: ReadonlyScopeFrame,
  // oxlint-disable-next-line typescript/prefer-readonly-parameter-types -- passes mutable per-render execution state
  state: RenderState,
): unknown {
  const leftRaw = evaluateExpression(node.left, scope, state);
  const rightRaw = evaluateExpression(node.right, scope, state);

  if (node.operator === "~") {
    return stringifyValue(leftRaw) + stringifyValue(rightRaw);
  }

  const left = unwrapSafe(leftRaw);
  const right = unwrapSafe(rightRaw);

  if (node.operator === "+") {
    if (typeof left === "string" && typeof right === "string") {
      return left + right;
    }
    if (isUnknownArray(left) && isUnknownArray(right)) {
      return [...left, ...right];
    }
    return toNumericValue(left) + toNumericValue(right);
  }

  if (node.operator === "*") {
    if (typeof left === "string" && typeof right === "number") {
      return repeatStringSafe(left, right);
    }
    if (typeof left === "number" && typeof right === "string") {
      return repeatStringSafe(right, left);
    }
    if (Array.isArray(left) && typeof right === "number") {
      return repeatArraySafe(left, right);
    }
    if (typeof left === "number" && Array.isArray(right)) {
      return repeatArraySafe(right, left);
    }
    return toNumericValue(left) * toNumericValue(right);
  }

  const leftNum = toNumericValue(left);
  const rightNum = toNumericValue(right);

  switch (node.operator) {
    case "-":
      return leftNum - rightNum;
    case "/":
      if (rightNum === 0) {
        throw new Error("Division by zero");
      }
      return leftNum / rightNum;
    case "//":
      if (rightNum === 0) {
        throw new Error("Division by zero");
      }
      return Math.floor(leftNum / rightNum);
    case "%":
      if (rightNum === 0) {
        throw new Error("Modulo by zero");
      }
      return ((leftNum % rightNum) + rightNum) % rightNum;
    case "**":
      return leftNum ** rightNum;
    default:
      throw new RangeError("Unsupported Jinja2 binary operator");
  }
}

function toNumericValue(value: unknown): number {
  const unwrapped = unwrapSafe(value);
  if (typeof unwrapped === "number") {
    return unwrapped;
  }
  if (typeof unwrapped === "boolean") {
    return unwrapped ? 1 : 0;
  }
  throw new Error(`Expected number in arithmetic expression, got '${typeof unwrapped}'`);
}

function repeatStringSafe(text: string, count: number): string {
  const integerCount = Math.trunc(count);
  if (integerCount <= 0 || text.length === 0) {
    return "";
  }
  if (text.length * integerCount > MAXIMUM_REPEAT_LENGTH) {
    throw new Error("Repeated string exceeds maximum allowed length");
  }
  return text.repeat(integerCount);
}

function repeatArraySafe(items: readonly unknown[], count: number): unknown[] {
  const integerCount = Math.trunc(count);
  if (integerCount <= 0 || items.length === 0) {
    return [];
  }
  if (items.length * integerCount > MAXIMUM_REPEAT_LENGTH) {
    throw new Error("Repeated list exceeds maximum allowed length");
  }
  const result: unknown[] = [];
  for (let repeatIndex = 0; repeatIndex < integerCount; repeatIndex += 1) {
    for (const item of items) {
      result.push(item);
    }
  }
  return result;
}

function evaluateComparison(operator: CompareOperator, left: unknown, right: unknown): boolean {
  switch (operator) {
    case "==":
      return valuesEqual(left, right);
    case "!=":
      return !valuesEqual(left, right);
    case "<":
      return compareValues(left, right) < 0;
    case "<=":
      return compareValues(left, right) <= 0;
    case ">":
      return compareValues(left, right) > 0;
    case ">=":
      return compareValues(left, right) >= 0;
    case "in":
      return isValueIn(left, right);
    case "not in":
      return !isValueIn(left, right);
    default:
      throw new RangeError("Unsupported Jinja2 comparison operator");
  }
}

function applySlice(
  targetRaw: unknown,
  startRaw: unknown,
  stopRaw: unknown,
  stepRaw: unknown,
): unknown {
  const target = unwrapSafe(targetRaw);
  const isString = typeof target === "string";
  if (!isString && !Array.isArray(target)) {
    return undefined;
  }

  const length = target.length;
  const stepValue = unwrapSafe(stepRaw);
  const step = stepValue === undefined || stepValue === null ? 1 : Math.trunc(Number(stepValue));
  if (step === 0 || Number.isNaN(step)) {
    throw new Error("Slice step cannot be zero");
  }

  const startValue = unwrapSafe(startRaw);
  const stopValue = unwrapSafe(stopRaw);

  let start: number;
  let stop: number;

  if (step > 0) {
    start =
      startValue === undefined || startValue === null
        ? 0
        : clampSliceIndex(Math.trunc(Number(startValue)), length, 0, length);
    stop =
      stopValue === undefined || stopValue === null
        ? length
        : clampSliceIndex(Math.trunc(Number(stopValue)), length, 0, length);
  } else {
    start =
      startValue === undefined || startValue === null
        ? length - 1
        : clampSliceIndex(Math.trunc(Number(startValue)), length, -1, length - 1);
    stop =
      stopValue === undefined || stopValue === null
        ? -1
        : clampSliceIndex(Math.trunc(Number(stopValue)), length, -1, length - 1);
  }

  if (isString) {
    const chars: string[] = [];
    if (step > 0) {
      for (let index = start; index < stop; index += step) {
        chars.push(target.charAt(index));
      }
    } else {
      for (let index = start; index > stop; index += step) {
        chars.push(target.charAt(index));
      }
    }
    return chars.join("");
  }

  const result: unknown[] = [];
  if (step > 0) {
    for (let index = start; index < stop; index += step) {
      result.push(target[index]);
    }
  } else {
    for (let index = start; index > stop; index += step) {
      result.push(target[index]);
    }
  }
  return result;
}

function clampSliceIndex(raw: number, length: number, min: number, max: number): number {
  const adjusted = raw < 0 ? length + raw : raw;
  if (adjusted < min) {
    return min;
  }
  if (adjusted > max) {
    return max;
  }
  return adjusted;
}
