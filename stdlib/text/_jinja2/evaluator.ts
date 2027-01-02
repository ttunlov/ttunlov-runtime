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
  CompiledTemplate,
  EnvironmentInitOptions,
  EnvironmentState,
  InternalCallable,
  MacroParameterNode,
  ReadonlyEnvironmentState,
  ReadonlyScopeFrame,
  RenderState,
  ScopeFrame,
  StatementNode,
  TaggedCallable,
  TemplateFilterHandler,
  TemplateFunctionHandler,
} from "ttunlov:text/_jinja2/types";
import {
  BLOCKED_PROPERTY_NAMES,
  MAXIMUM_RENDER_DEPTH,
  createTaggedCallable,
  defineOwnProperty,
  isPlainRecord,
  isTruthy,
  markSafe,
  toIterableArray,
  unwrapSafe,
} from "ttunlov:text/_jinja2/types";
import {
  applyFilterCall,
  bindMacroParameters,
  bindTargets,
  captureOutput,
  createChangedTracker,
  createScopeFrame,
  emitValue,
  evaluateCallArguments,
  evaluateExpression,
  invokeCallable,
  invokeFilterByName,
  lookupVariable,
} from "ttunlov:text/_jinja2/expressions";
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
  environment: ReadonlyEnvironmentState,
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
  environment: ReadonlyEnvironmentState,
  context?: Readonly<Record<string, unknown>>,
): string {
  const templateName = name;
  const compiled = environment.templates.get(templateName);
  if (compiled === undefined) {
    throw new Error(`Template '${templateName}' not found`);
  }
  return renderCompiledTemplate(compiled, environment, context ?? {});
}

/** Compiles and renders an inline template string against `environment` and `context`. */
export function renderTemplateString(
  source: string,
  environment: ReadonlyEnvironmentState,
  context?: Readonly<Record<string, unknown>>,
): string {
  const compiled = compileTemplate(source);
  return renderCompiledTemplate(compiled, environment, context ?? {});
}

function executeTemplate(
  compiled: CompiledTemplate,
  // oxlint-disable-next-line typescript/prefer-readonly-parameter-types -- mutates lexical scope frame on set/macro in place
  scope: ScopeFrame,
  // oxlint-disable-next-line typescript/prefer-readonly-parameter-types -- updates per-render execution state in place
  state: RenderState,
): void {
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
        const childTemplate = chain[index];
        if (childTemplate !== undefined) {
          executeChildTopLevelDeclarations(childTemplate.body, scope, state);
        }
      }
      const rootTemplate = chain.at(-1);
      if (rootTemplate !== undefined) {
        executeStatements(rootTemplate.body, scope, state);
      }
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
  // oxlint-disable-next-line typescript/prefer-readonly-parameter-types -- mutates lexical scope frame on set/macro in place
  scope: ScopeFrame,
  // oxlint-disable-next-line typescript/prefer-readonly-parameter-types -- updates per-render execution state in place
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
  // oxlint-disable-next-line typescript/prefer-readonly-parameter-types -- mutates lexical scope frame on set/macro in place
  scope: ScopeFrame,
  // oxlint-disable-next-line typescript/prefer-readonly-parameter-types -- updates per-render execution state in place
  state: RenderState,
): void {
  for (const statement of statements) {
    executeStatement(statement, scope, state);
  }
}

function captureStatementsOutput(
  statements: readonly StatementNode[],
  // oxlint-disable-next-line typescript/prefer-readonly-parameter-types -- mutates lexical scope frame on set/macro in place
  scope: ScopeFrame,
  // oxlint-disable-next-line typescript/prefer-readonly-parameter-types -- captures per-render output buffer in place
  state: RenderState,
): string {
  return captureOutput(state, () => {
    executeStatements(statements, scope, state);
  });
}

function executeStatement(
  statement: StatementNode,
  // oxlint-disable-next-line typescript/prefer-readonly-parameter-types -- mutates lexical scope frame on set/macro in place
  scope: ScopeFrame,
  // oxlint-disable-next-line typescript/prefer-readonly-parameter-types -- updates per-render execution state in place
  state: RenderState,
): void {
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
      const capturedText = captureStatementsOutput(statement.body, scope, state);
      let rendered: unknown = state.autoEscape ? markSafe(capturedText) : capturedText;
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
    case "callBlock":
      executeCallBlockStatement(statement, scope, state);
      return;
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

function executeCallBlockStatement(
  statement: Extract<StatementNode, { readonly type: "callBlock" }>,
  scope: ReadonlyScopeFrame,
  // oxlint-disable-next-line typescript/prefer-readonly-parameter-types -- updates per-render execution state in place
  state: RenderState,
): void {
  const callee = evaluateExpression(statement.callee, scope, state);
  const evaluatedArgs = evaluateCallArguments(statement.arguments, scope, state);
  const callerCallable = createCallerCallable(statement.callerParameters, statement.body, scope);
  const result = invokeCallable(
    callee,
    evaluatedArgs.positional,
    evaluatedArgs.keywords,
    callerCallable,
    state,
  );
  emitValue(result, state);
}

function executeForStatement(
  statement: Extract<StatementNode, { readonly type: "for" }>,
  // oxlint-disable-next-line typescript/prefer-readonly-parameter-types -- mutates lexical scope frame in else branch in place
  scope: ScopeFrame,
  // oxlint-disable-next-line typescript/prefer-readonly-parameter-types -- updates per-render execution state in place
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
        previtem: items[index - 1],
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
        const recursiveLoop = createTaggedCallable((args, _kw, _caller, renderState) =>
          markSafe(
            captureOutput(renderState, () => {
              runLoop(args[0], depth + 1);
            }),
          ),
        );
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

function executeSetStatement(
  statement: Extract<StatementNode, { readonly type: "set" }>,
  // oxlint-disable-next-line typescript/prefer-readonly-parameter-types -- binds target variables in lexical scope frame in place
  scope: ScopeFrame,
  // oxlint-disable-next-line typescript/prefer-readonly-parameter-types -- updates per-render execution state in place
  state: RenderState,
): void {
  const value = evaluateExpression(statement.value, scope, state);
  if (statement.attribute !== undefined) {
    const targetName = statement.targets[0];
    if (targetName === undefined) {
      throw new Error("Missing assignment target for attribute set statement");
    }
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
  // oxlint-disable-next-line typescript/prefer-readonly-parameter-types -- mutates lexical scope frame in fallback block in place
  scope: ScopeFrame,
  // oxlint-disable-next-line typescript/prefer-readonly-parameter-types -- updates active block depths and output in state in place
  state: RenderState,
): void {
  const chain = state.blockChains.get(statement.name);
  if (chain === undefined || chain.length === 0) {
    executeStatements(statement.body, scope, state);
    return;
  }

  const renderBlockAtDepth = (depth: number, blockScope: ReadonlyScopeFrame): void => {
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
        return markSafe(
          captureOutput(renderState, () => {
            renderBlockAtDepth(depth + 1, blockScope);
          }),
        );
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
  scope: ReadonlyScopeFrame,
  // oxlint-disable-next-line typescript/prefer-readonly-parameter-types -- updates per-render execution state in place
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
  definitionScope: ReadonlyScopeFrame,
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
      bindMacroParameters(
        statement.parameters,
        positionalArgs,
        keywordArgs,
        definitionScope,
        macroScope,
        state,
        consumedKeywords,
      );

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
  definitionScope: ReadonlyScopeFrame,
): InternalCallable {
  return (positionalArgs, keywordArgs, _caller, state) => {
    const callerScope = createScopeFrame(definitionScope);
    bindMacroParameters(
      parameters,
      positionalArgs,
      keywordArgs,
      definitionScope,
      callerScope,
      state,
    );
    const rendered = captureStatementsOutput(body, callerScope, state);
    return state.autoEscape ? markSafe(rendered) : rendered;
  };
}
