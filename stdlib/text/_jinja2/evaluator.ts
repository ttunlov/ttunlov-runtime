/**
 * `ttunlov:text/_jinja2/evaluator`: Template AST evaluator and runtime
 * execution engine for Jinja2 environments. Not part of the public API
 * surface.
 *
 * @module
 * @internal
 */

import type {
  BlockStatementNode,
  CallArgumentNode,
  CompareOperator,
  CompiledTemplate,
  EnvironmentInitOptions,
  EnvironmentState,
  ExpressionNode,
  FilterCallNode,
  InternalCallable,
  MacroParameterNode,
  RenderState,
  ScopeFrame,
  StatementNode,
  TaggedCallable,
  TemplateFilterHandler,
  TemplateFunctionHandler,
} from "ttunlov:text/_jinja2/types";
import {
  BLOCKED_PROPERTY_NAMES,
  CALLABLE_TAG,
  MAXIMUM_RENDER_DEPTH,
  MAXIMUM_REPEAT_LENGTH,
  compareValues,
  createTaggedCallable,
  defineOwnProperty,
  escapeHTML,
  isPlainRecord,
  isSafeString,
  isTaggedCallable,
  isTruthy,
  isValueIn,
  markSafe,
  resolveIndex,
  resolveMember,
  stringifyValue,
  toIterableArray,
  unwrapSafe,
  valuesEqual,
} from "ttunlov:text/_jinja2/types";
import { BUILTIN_FILTERS } from "ttunlov:text/_jinja2/filters";
import { BUILTIN_FUNCTIONS } from "ttunlov:text/_jinja2/functions";
import { compileTemplate } from "ttunlov:text/_jinja2/parser";
import { runBuiltinTest } from "ttunlov:text/_jinja2/tests";

/** Initializes mutable environment state with optional custom handlers and templates. */
export function createEnvironmentState(
  autoEscape: boolean,
  options?: EnvironmentInitOptions,
): EnvironmentState {
  const functions = new Map<string, TemplateFunctionHandler>();
  const filters = new Map<string, TemplateFilterHandler>();
  const templates = new Map<string, CompiledTemplate>();

  if (options?.functions !== undefined) {
    for (const [name, handler] of Object.entries(options.functions)) {
      if (typeof handler !== "function") {
        throw new TypeError(`Jinja2 function '${name}' must be a function`);
      }
      functions.set(name, handler);
    }
  }
  if (options?.filters !== undefined) {
    for (const [name, handler] of Object.entries(options.filters)) {
      if (typeof handler !== "function") {
        throw new TypeError(`Jinja2 filter '${name}' must be a function`);
      }
      filters.set(name, handler);
    }
  }
  if (options?.templates !== undefined) {
    for (const [name, sourceValue] of Object.entries(options.templates)) {
      if (typeof sourceValue !== "string") {
        throw new TypeError(`Template '${name}' source must be a string`);
      }
      templates.set(name, compileTemplate(sourceValue));
    }
  }

  return { autoEscape, filters, functions, templates };
}

/** Renders a precompiled Jinja2 template against `environment` and `context`. */
export function renderCompiledTemplate(
  compiled: CompiledTemplate,
  environment: EnvironmentState,
  context: Readonly<Record<string, unknown>>,
): string {
  const state: RenderState = {
    activeBlockDepths: new Map<string, number>(),
    autoEscape: environment.autoEscape,
    blockChains: new Map<string, readonly BlockStatementNode[]>(),
    context,
    environment,
    invokeFilter: invokeFilterByName,
    output: [],
    renderDepth: 0,
    runTest: runBuiltinTest,
  };
  const rootScope = createScopeFrame(undefined);
  executeTemplate(compiled, rootScope, state);
  return state.output.join("");
}

/** Renders a registered named template from `environment` with `context`. */
export function renderTemplateByName(
  name: string,
  environment: EnvironmentState,
  context?: Readonly<Record<string, unknown>>,
): string {
  const templateName = String(name);
  const compiled = environment.templates.get(templateName);
  if (compiled === undefined) {
    throw new Error(`Template '${templateName}' not found`);
  }
  return renderCompiledTemplate(compiled, environment, context ?? {});
}

/** Compiles and renders an inline template string against `environment` and `context`. */
export function renderTemplateString(
  source: string,
  environment: EnvironmentState,
  context?: Readonly<Record<string, unknown>>,
): string {
  const compiled = compileTemplate(String(source));
  return renderCompiledTemplate(compiled, environment, context ?? {});
}

function createScopeFrame(parent: ScopeFrame | undefined): ScopeFrame {
  return { parent, values: new Map<string, unknown>() };
}

function lookupVariable(name: string, scope: ScopeFrame, state: RenderState): unknown {
  let cursor: ScopeFrame | undefined = scope;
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

function executeTemplate(compiled: CompiledTemplate, scope: ScopeFrame, state: RenderState): void {
  if (state.renderDepth >= MAXIMUM_RENDER_DEPTH) {
    throw new Error("Maximum template recursion depth exceeded");
  }
  state.renderDepth += 1;
  try {
    if (compiled.extendsExpression === undefined) {
      executeStatements(compiled.body, scope, state);
      return;
    }

    const chain: CompiledTemplate[] = [compiled];
    const visitedNames = new Set<string>();
    let current = compiled;

    while (current.extendsExpression !== undefined) {
      const parentNameValue = unwrapSafe(
        evaluateExpression(current.extendsExpression, scope, state),
      );
      const parentName = String(parentNameValue);
      if (visitedNames.has(parentName)) {
        throw new Error(`Circular template inheritance detected for '${parentName}'`);
      }
      visitedNames.add(parentName);
      const parentTemplate = state.environment.templates.get(parentName);
      if (parentTemplate === undefined) {
        throw new Error(`Parent template '${parentName}' not found`);
      }
      chain.push(parentTemplate);
      current = parentTemplate;
    }

    const previousChains = new Map(state.blockChains);
    const mergedChains = new Map<string, BlockStatementNode[]>();
    for (const template of chain) {
      for (const [blockName, blockNode] of template.blocks) {
        let implementations = mergedChains.get(blockName);
        if (implementations === undefined) {
          implementations = [];
          mergedChains.set(blockName, implementations);
        }
        implementations.push(blockNode);
      }
    }
    state.blockChains.clear();
    for (const [blockName, implementations] of mergedChains) {
      state.blockChains.set(blockName, implementations);
    }

    try {
      for (let index = chain.length - 2; index >= 0; index -= 1) {
        const childTemplate = chain[index] as CompiledTemplate;
        executeChildTopLevelDeclarations(childTemplate.body, scope, state);
      }
      const rootTemplate = chain.at(-1) as CompiledTemplate;
      executeStatements(rootTemplate.body, scope, state);
    } finally {
      state.blockChains.clear();
      for (const [blockName, implementations] of previousChains) {
        state.blockChains.set(blockName, implementations);
      }
    }
  } finally {
    state.renderDepth -= 1;
  }
}

function executeChildTopLevelDeclarations(
  statements: readonly StatementNode[],
  scope: ScopeFrame,
  state: RenderState,
): void {
  for (const statement of statements) {
    if (
      statement.type === "set" ||
      statement.type === "setBlock" ||
      statement.type === "macro" ||
      statement.type === "do"
    ) {
      executeStatement(statement, scope, state);
    }
  }
}

function executeStatements(
  statements: readonly StatementNode[],
  scope: ScopeFrame,
  state: RenderState,
): void {
  for (const statement of statements) {
    executeStatement(statement, scope, state);
  }
}

function captureStatementsOutput(
  statements: readonly StatementNode[],
  scope: ScopeFrame,
  state: RenderState,
): string {
  const previousOutput = state.output;
  const captured: string[] = [];
  state.output = captured;
  try {
    executeStatements(statements, scope, state);
  } finally {
    state.output = previousOutput;
  }
  return captured.join("");
}

function executeStatement(statement: StatementNode, scope: ScopeFrame, state: RenderState): void {
  switch (statement.type) {
    case "text":
      state.output.push(statement.value);
      return;
    case "output": {
      const value = evaluateExpression(statement.expression, scope, state);
      emitValue(value, state);
      return;
    }
    case "if": {
      for (const branch of statement.branches) {
        if (isTruthy(evaluateExpression(branch.test, scope, state))) {
          executeStatements(branch.body, scope, state);
          return;
        }
      }
      executeStatements(statement.elseBody, scope, state);
      return;
    }
    case "for":
      executeForStatement(statement, scope, state);
      return;
    case "set":
      executeSetStatement(statement, scope, state);
      return;
    case "setBlock": {
      let rendered: unknown = captureStatementsOutput(statement.body, scope, state);
      if (state.autoEscape) {
        rendered = markSafe(rendered as string);
      }
      for (const filterCall of statement.filters) {
        rendered = applyFilterCall(rendered, filterCall, scope, state);
      }
      scope.values.set(statement.target, rendered);
      return;
    }
    case "with": {
      const childScope = createScopeFrame(scope);
      for (const assignment of statement.assignments) {
        const evaluated = evaluateExpression(assignment.value, scope, state);
        childScope.values.set(assignment.name, evaluated);
      }
      executeStatements(statement.body, childScope, state);
      return;
    }
    case "filterBlock": {
      let rendered: unknown = captureStatementsOutput(statement.body, scope, state);
      for (const filterCall of statement.filters) {
        rendered = applyFilterCall(rendered, filterCall, scope, state);
      }
      emitValue(rendered, state);
      return;
    }
    case "macro": {
      const macroCallable = createMacroCallable(statement, scope);
      scope.values.set(statement.name, macroCallable);
      return;
    }
    case "callBlock": {
      const callee = evaluateExpression(statement.callee, scope, state);
      const evaluatedArgs = evaluateCallArguments(statement.arguments, scope, state);
      const callerCallable = createCallerCallable(
        statement.callerParameters,
        statement.body,
        scope,
      );
      const result = invokeCallable(
        callee,
        evaluatedArgs.positional,
        evaluatedArgs.keywords,
        callerCallable,
        state,
      );
      emitValue(result, state);
      return;
    }
    case "extends":
      return;
    case "block":
      executeBlockStatement(statement, scope, state);
      return;
    case "include":
      executeIncludeStatement(statement, scope, state);
      return;
    case "do":
      evaluateExpression(statement.expression, scope, state);
      return;
    case "autoescape": {
      const previousAutoEscape = state.autoEscape;
      state.autoEscape = isTruthy(evaluateExpression(statement.enabled, scope, state));
      try {
        executeStatements(statement.body, scope, state);
      } finally {
        state.autoEscape = previousAutoEscape;
      }
    }
  }
}

function executeForStatement(
  statement: Extract<StatementNode, { readonly type: "for" }>,
  scope: ScopeFrame,
  state: RenderState,
): void {
  const iterableValue = evaluateExpression(statement.iterable, scope, state);
  const runLoop = (sequenceValue: unknown, depth: number): void => {
    const rawItems = toIterableArray(sequenceValue);
    let items = rawItems;

    if (statement.filter !== undefined) {
      const filtered: unknown[] = [];
      for (const candidate of rawItems) {
        const filterScope = createScopeFrame(scope);
        bindTargets(statement.targets, candidate, filterScope);
        if (isTruthy(evaluateExpression(statement.filter, filterScope, state))) {
          filtered.push(candidate);
        }
      }
      items = filtered;
    }

    if (items.length === 0) {
      if (depth === 1) {
        executeStatements(statement.elseBody, scope, state);
      }
      return;
    }

    const totalLength = items.length;
    const changedCallable = createChangedTracker();

    for (let index = 0; index < totalLength; index += 1) {
      const loopScope = createScopeFrame(scope);
      const currentItem = items[index];
      bindTargets(statement.targets, currentItem, loopScope);

      const loopObject: Record<string, unknown> = {
        index: index + 1,
        index0: index,
        revindex: totalLength - index,
        revindex0: totalLength - index - 1,
        first: index === 0,
        last: index === totalLength - 1,
        length: totalLength,
        previtem: index > 0 ? items[index - 1] : undefined,
        nextitem: index + 1 < totalLength ? items[index + 1] : undefined,
        depth,
        depth0: depth - 1,
        cycle: createTaggedCallable((args) => {
          if (args.length === 0) {
            return "";
          }
          return args[index % args.length];
        }),
        changed: changedCallable,
      };

      if (statement.recursive) {
        const recursiveLoop = createTaggedCallable((args, _kw, _caller, renderState) => {
          const previousOutput = renderState.output;
          const captured: string[] = [];
          renderState.output = captured;
          try {
            runLoop(args[0], depth + 1);
          } finally {
            renderState.output = previousOutput;
          }
          return markSafe(captured.join(""));
        });
        Object.assign(recursiveLoop, loopObject);
        loopScope.values.set("loop", recursiveLoop);
      } else {
        loopScope.values.set("loop", loopObject);
      }

      executeStatements(statement.body, loopScope, state);
    }
  };

  runLoop(iterableValue, 1);
}

function createChangedTracker(): unknown {
  let lastChangedArgs: readonly unknown[] | undefined;
  return createTaggedCallable((args) => {
    if (lastChangedArgs !== undefined && valuesEqual(lastChangedArgs, args)) {
      return false;
    }
    lastChangedArgs = args;
    return true;
  });
}

function bindTargets(targets: readonly string[], value: unknown, scope: ScopeFrame): void {
  if (targets.length === 1) {
    scope.values.set(targets[0] as string, value);
    return;
  }
  const unpacked = toIterableArray(value);
  for (let index = 0; index < targets.length; index += 1) {
    scope.values.set(targets[index] as string, unpacked[index]);
  }
}

function executeSetStatement(
  statement: Extract<StatementNode, { readonly type: "set" }>,
  scope: ScopeFrame,
  state: RenderState,
): void {
  const value = evaluateExpression(statement.value, scope, state);
  if (statement.attribute !== undefined) {
    const targetName = statement.targets[0] as string;
    const container = lookupVariable(targetName, scope, state);
    if (!isPlainRecord(container)) {
      throw new Error(
        `Cannot assign attribute '${statement.attribute}' on non-object '${targetName}'`,
      );
    }
    if (BLOCKED_PROPERTY_NAMES.has(statement.attribute)) {
      throw new Error(`Cannot assign blocked property '${statement.attribute}'`);
    }
    defineOwnProperty(container, statement.attribute, value);
    return;
  }
  bindTargets(statement.targets, value, scope);
}

function executeBlockStatement(
  statement: BlockStatementNode,
  scope: ScopeFrame,
  state: RenderState,
): void {
  const chain = state.blockChains.get(statement.name);
  if (chain === undefined || chain.length === 0) {
    executeStatements(statement.body, scope, state);
    return;
  }

  const renderBlockAtDepth = (depth: number, blockScope: ScopeFrame): void => {
    const implementation = chain[depth];
    if (implementation === undefined) {
      throw new Error(`Block '${statement.name}' has no parent block for super()`);
    }
    const previousDepth = state.activeBlockDepths.get(statement.name);
    state.activeBlockDepths.set(statement.name, depth);

    const innerScope = createScopeFrame(blockScope);
    innerScope.values.set(
      "super",
      createTaggedCallable((_args, _kw, _caller, renderState) => {
        if (depth + 1 >= chain.length) {
          throw new Error(`Block '${statement.name}' has no parent block for super()`);
        }
        const previousOutput = renderState.output;
        const captured: string[] = [];
        renderState.output = captured;
        try {
          renderBlockAtDepth(depth + 1, blockScope);
        } finally {
          renderState.output = previousOutput;
        }
        return markSafe(captured.join(""));
      }),
    );

    try {
      executeStatements(implementation.body, innerScope, state);
    } finally {
      if (previousDepth === undefined) {
        state.activeBlockDepths.delete(statement.name);
      } else {
        state.activeBlockDepths.set(statement.name, previousDepth);
      }
    }
  };

  renderBlockAtDepth(0, scope);
}

function executeIncludeStatement(
  statement: Extract<StatementNode, { readonly type: "include" }>,
  scope: ScopeFrame,
  state: RenderState,
): void {
  const targetValue = unwrapSafe(evaluateExpression(statement.template, scope, state));
  const candidateNames = Array.isArray(targetValue)
    ? targetValue.map((entry) => String(unwrapSafe(entry)))
    : [String(targetValue)];

  let resolvedTemplate: CompiledTemplate | undefined;
  for (const candidateName of candidateNames) {
    const found = state.environment.templates.get(candidateName);
    if (found !== undefined) {
      resolvedTemplate = found;
      break;
    }
  }

  if (resolvedTemplate === undefined) {
    if (statement.ignoreMissing) {
      return;
    }
    throw new Error(`Included template '${candidateNames.join(", ")}' not found`);
  }

  if (statement.withContext) {
    executeTemplate(resolvedTemplate, createScopeFrame(scope), state);
  } else {
    const isolatedState: RenderState = {
      ...state,
      context: {},
    };
    executeTemplate(resolvedTemplate, createScopeFrame(undefined), isolatedState);
  }
}

function createMacroCallable(
  statement: Extract<StatementNode, { readonly type: "macro" }>,
  definitionScope: ScopeFrame,
): TaggedCallable {
  return createTaggedCallable((positionalArgs, keywordArgs, caller, state) => {
    if (state.renderDepth >= MAXIMUM_RENDER_DEPTH) {
      throw new Error("Maximum template recursion depth exceeded");
    }
    state.renderDepth += 1;
    try {
      const macroScope = createScopeFrame(definitionScope);
      const extraKwargs: Record<string, unknown> = {};
      const consumedKeywords = new Set<string>();

      for (let index = 0; index < statement.parameters.length; index += 1) {
        const parameter = statement.parameters[index] as MacroParameterNode;
        if (index < positionalArgs.length) {
          macroScope.values.set(parameter.name, positionalArgs[index]);
        } else if (keywordArgs !== undefined && Object.hasOwn(keywordArgs, parameter.name)) {
          macroScope.values.set(parameter.name, keywordArgs[parameter.name]);
          consumedKeywords.add(parameter.name);
        } else if (parameter.defaultValue !== undefined) {
          macroScope.values.set(
            parameter.name,
            evaluateExpression(parameter.defaultValue, definitionScope, state),
          );
        } else {
          macroScope.values.set(parameter.name, undefined);
        }
      }

      const varargs = positionalArgs.slice(statement.parameters.length);
      if (keywordArgs !== undefined) {
        for (const key of Object.keys(keywordArgs)) {
          if (!consumedKeywords.has(key)) {
            defineOwnProperty(extraKwargs, key, keywordArgs[key]);
          }
        }
      }

      macroScope.values.set("varargs", varargs);
      macroScope.values.set("kwargs", extraKwargs);
      if (caller !== undefined) {
        macroScope.values.set("caller", createTaggedCallable(caller));
      }

      const rendered = captureStatementsOutput(statement.body, macroScope, state);
      return state.autoEscape ? markSafe(rendered) : rendered;
    } finally {
      state.renderDepth -= 1;
    }
  });
}

function createCallerCallable(
  parameters: readonly MacroParameterNode[],
  body: readonly StatementNode[],
  definitionScope: ScopeFrame,
): InternalCallable {
  return (positionalArgs, keywordArgs, _caller, state) => {
    const callerScope = createScopeFrame(definitionScope);
    for (let index = 0; index < parameters.length; index += 1) {
      const parameter = parameters[index] as MacroParameterNode;
      if (index < positionalArgs.length) {
        callerScope.values.set(parameter.name, positionalArgs[index]);
      } else if (keywordArgs !== undefined && Object.hasOwn(keywordArgs, parameter.name)) {
        callerScope.values.set(parameter.name, keywordArgs[parameter.name]);
      } else if (parameter.defaultValue !== undefined) {
        callerScope.values.set(
          parameter.name,
          evaluateExpression(parameter.defaultValue, definitionScope, state),
        );
      } else {
        callerScope.values.set(parameter.name, undefined);
      }
    }
    const rendered = captureStatementsOutput(body, callerScope, state);
    return state.autoEscape ? markSafe(rendered) : rendered;
  };
}

function evaluateCallArguments(
  argumentNodes: readonly CallArgumentNode[],
  scope: ScopeFrame,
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
      if (keywords === undefined) {
        keywords = {};
      }
      defineOwnProperty(keywords, argumentNode.name, evaluated);
    }
  }

  return { positional, keywords };
}

function invokeCallable(
  callee: unknown,
  positionalArgs: readonly unknown[],
  keywordArgs: Readonly<Record<string, unknown>> | undefined,
  caller: InternalCallable | undefined,
  state: RenderState,
): unknown {
  if (isTaggedCallable(callee)) {
    return callee[CALLABLE_TAG](positionalArgs, keywordArgs, caller, state);
  }
  if (typeof callee === "function") {
    const unwrapped = positionalArgs.map((argument) => unwrapSafe(argument));
    if (keywordArgs !== undefined) {
      return (callee as TemplateFunctionHandler)(...unwrapped, keywordArgs);
    }
    return (callee as TemplateFunctionHandler)(...unwrapped);
  }
  throw new Error("Attempted to call a non-callable value");
}

function emitValue(value: unknown, state: RenderState): void {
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

function evaluateExpression(node: ExpressionNode, scope: ScopeFrame, state: RenderState): unknown {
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
        node.start !== undefined ? evaluateExpression(node.start, scope, state) : undefined;
      const stop =
        node.stop !== undefined ? evaluateExpression(node.stop, scope, state) : undefined;
      const step =
        node.step !== undefined ? evaluateExpression(node.step, scope, state) : undefined;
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
      return +toNumericValue(operand);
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
    case "compare": {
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
      return node.alternate !== undefined
        ? evaluateExpression(node.alternate, scope, state)
        : undefined;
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
  }
}

function evaluateBinaryExpression(
  node: Extract<ExpressionNode, { readonly type: "binary" }>,
  scope: ScopeFrame,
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
    if (Array.isArray(left) && Array.isArray(right)) {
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

function applyFilterCall(
  target: unknown,
  filterCall: FilterCallNode,
  scope: ScopeFrame,
  state: RenderState,
): unknown {
  const args = evaluateCallArguments(filterCall.arguments, scope, state);
  return invokeFilterByName(filterCall.name, target, args.positional, args.keywords, state);
}

function invokeFilterByName(
  filterName: string,
  target: unknown,
  positionalArgs: readonly unknown[],
  keywordArgs: Readonly<Record<string, unknown>> | undefined,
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
