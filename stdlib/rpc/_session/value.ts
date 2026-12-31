/**
 * `ttunlov:rpc/_session/value`: Bidirectional value devaluator and expression
 * evaluator supporting `"json"`, `"binary"`, and `"structured"` encodings,
 * rich JS types, error reconstruction without stack traces, and stub/promise
 * references.
 *
 * @module
 * @internal
 */
import type { RPCEncoding } from "ttunlov:rpc/codec";
import type { RPCPropertyPath } from "ttunlov:rpc/types";
import type { RPCHook } from "ttunlov:rpc/_session/target";
import { decodeBytes as decodeBase64, encodeBytes as encodeBase64 } from "ttunlov:encoding/base64";
import { RPC_ENCODING } from "ttunlov:rpc/codec";
import {
  RPCDisposedError,
  RPCError,
  RPCMethodNotFoundError,
  RPCRemoteError,
  RPCSerializationError,
  RPCTransportError,
} from "ttunlov:rpc/errors";
import { getProxyHook, isRPCTarget } from "ttunlov:rpc/_session/target";
import { defineOwnProperty, isPlainRecord } from "ttunlov:shared/values";

export const DEFAULT_MAXIMUM_DEPTH = 64;

export interface DevalueContext {
  readonly allowStubs: boolean;
  readonly encoding: RPCEncoding;
  readonly exportFunction: (fn: (...args: unknown[]) => unknown) => number;
  readonly exportTarget: (target: object) => number;
  readonly maximumDepth: number;
  readonly onSendError?: (error: unknown) => Error | void;
  readonly sessionID: number;
}

export interface EvaluateContext {
  readonly encoding: RPCEncoding;
  readonly executePipeline: (
    importID: number,
    path: RPCPropertyPath,
    argumentsList: readonly unknown[] | undefined,
  ) => unknown;
  readonly executeRemap: (
    importID: number,
    path: RPCPropertyPath,
    captures: readonly (readonly ["import" | "export", number])[],
    instructions: readonly unknown[],
  ) => unknown;
  readonly importStub: (exportID: number, isPromise: boolean) => unknown;
  readonly lookupExport: (importID: number) => unknown;
  readonly maximumDepth: number;
}

const BUILTIN_ERRORS: Readonly<Record<string, (message: string) => Error>> = {
  DOMException: (message) => new DOMException(message),
  Error: (message) => new Error(message),
  RangeError: (message) => new RangeError(message),
  ReferenceError: (message) => new ReferenceError(message),
  RPCDisposedError: (message) => new RPCDisposedError(message),
  RPCError: (message) => new RPCError(message),
  RPCMethodNotFoundError: (message) => new RPCMethodNotFoundError(message),
  RPCSerializationError: (message) => new RPCSerializationError(message),
  RPCTransportError: (message) => new RPCTransportError(message),
  SyntaxError: (message) => new SyntaxError(message),
  TypeError: (message) => new TypeError(message),
  URIError: (message) => new URIError(message),
};

/**
 * Reconstructs a remote error from its `{ name, message }` wire tuple without
 * ever accepting or exposing remote stack traces.
 */
export function reconstructRPCError(name: string, message: string): Error {
  const factory = Object.hasOwn(BUILTIN_ERRORS, name) ? BUILTIN_ERRORS[name] : undefined;
  if (factory !== undefined) {
    return factory(message);
  }
  return new RPCRemoteError(message, { remoteName: name });
}

/**
 * Encodes an error into a safe `["error", name, message]` expression with zero
 * stack trace leakage.
 */
export function devalueRPCError(
  error: unknown,
  onSendError?: (error: unknown) => Error | void,
): readonly ["error", string, string] {
  let effectiveError: unknown = error;
  if (onSendError !== undefined) {
    const transformed = onSendError(error);
    if (transformed instanceof Error) {
      effectiveError = transformed;
    }
  }
  if (effectiveError instanceof RPCRemoteError) {
    return ["error", effectiveError.remoteName, effectiveError.message];
  }
  if (effectiveError instanceof Error) {
    return ["error", effectiveError.name || "Error", effectiveError.message];
  }
  return [
    "error",
    "Error",
    typeof effectiveError === "string" ? effectiveError : String(effectiveError),
  ];
}

function assertDepth(depth: number, maximumDepth: number): void {
  if (depth > maximumDepth) {
    throw new RPCSerializationError(
      `RPC value exceeded maximum nesting depth of ${String(maximumDepth)}`,
    );
  }
}

function devalueHook(hook: RPCHook, context: DevalueContext): unknown {
  if (!context.allowStubs) {
    throw new RPCSerializationError("RPC stubs and promises are not permitted in error payloads");
  }
  if (hook.sessionID !== context.sessionID) {
    throw new RPCSerializationError("Cannot pass an RPC stub across different sessions");
  }
  return hook.path.length > 0
    ? ["pipeline", hook.importID, [...hook.path]]
    : ["import", hook.importID];
}

function devalueSpecialObject(
  value: object,
  context: DevalueContext,
  depth: number,
): { readonly encoded: unknown; readonly handled: boolean } {
  const isStructured = context.encoding === RPC_ENCODING.structured;
  if (value instanceof Error) {
    return { encoded: devalueRPCError(value, context.onSendError), handled: true };
  }
  if (value instanceof URL) {
    return { encoded: ["url", value.href], handled: true };
  }
  if (value instanceof Date) {
    return { encoded: isStructured ? value : ["date", value.getTime()], handled: true };
  }
  if (value instanceof RegExp) {
    return { encoded: isStructured ? value : ["regexp", value.source, value.flags], handled: true };
  }
  if (value instanceof Uint8Array) {
    if (isStructured) {
      return { encoded: value, handled: true };
    }
    return {
      encoded:
        context.encoding === RPC_ENCODING.binary
          ? ["bytes", value]
          : ["bytes", encodeBase64(value)],
      handled: true,
    };
  }
  if (value instanceof Map) {
    const entries: unknown[] = [];
    for (const [entryKey, entryValue] of value.entries()) {
      entries.push([
        devalueNode(entryKey, context, depth + 1),
        devalueNode(entryValue, context, depth + 1),
      ]);
    }
    return { encoded: ["map", entries], handled: true };
  }
  if (value instanceof Set) {
    const items: unknown[] = [];
    for (const entryValue of value.values()) {
      items.push(devalueNode(entryValue, context, depth + 1));
    }
    return { encoded: ["set", items], handled: true };
  }
  return { encoded: undefined, handled: false };
}

function devalueNumber(value: number, encoding: RPCEncoding): unknown {
  if (encoding === RPC_ENCODING.structured || Number.isFinite(value)) {
    return value;
  }
  if (Number.isNaN(value)) {
    return ["nan"];
  }
  return value > 0 ? ["inf"] : ["-inf"];
}

function devalueNode(value: unknown, context: DevalueContext, depth: number): unknown {
  assertDepth(depth, context.maximumDepth);

  if (value === null || typeof value === "boolean" || typeof value === "string") {
    return value;
  }
  if (typeof value === "number") {
    return devalueNumber(value, context.encoding);
  }
  if (typeof value === "undefined") {
    return context.encoding === RPC_ENCODING.structured ? undefined : ["undefined"];
  }
  if (typeof value === "bigint") {
    return context.encoding === RPC_ENCODING.structured ? value : ["bigint", value.toString()];
  }

  const hook = getProxyHook(value);
  if (hook !== undefined) {
    return devalueHook(hook, context);
  }

  if (typeof value === "function") {
    if (!context.allowStubs) {
      throw new RPCSerializationError("Functions are not permitted in error payloads");
    }
    return ["export", context.exportFunction(value as (...args: unknown[]) => unknown)];
  }

  if (typeof value !== "object") {
    throw new RPCSerializationError(`Unsupported RPC value type '${typeof value}'`);
  }

  if (isRPCTarget(value)) {
    if (!context.allowStubs) {
      throw new RPCSerializationError("RPC targets are not permitted in error payloads");
    }
    return ["export", context.exportTarget(value)];
  }

  if (Array.isArray(value)) {
    return [value.map((element) => devalueNode(element, context, depth + 1))];
  }

  const special = devalueSpecialObject(value, context, depth);
  if (special.handled) {
    return special.encoded;
  }

  if (!isPlainRecord(value)) {
    throw new RPCSerializationError(
      "Cannot serialize non-plain object over RPC; wrap capability objects with byReference()",
    );
  }

  const result: Record<string, unknown> = {};
  for (const [key, entryValue] of Object.entries(value)) {
    defineOwnProperty(result, key, devalueNode(entryValue, context, depth + 1));
  }
  return result;
}

/**
 * Converts a live JavaScript value into an RPC protocol expression.
 */
export function devalueRPCValue(value: unknown, context: DevalueContext): unknown {
  return devalueNode(value, context, 0);
}

function assertPropertyPath(value: unknown): RPCPropertyPath {
  if (!Array.isArray(value)) {
    throw new RPCSerializationError("Expected property path array in RPC expression");
  }
  for (const segment of value) {
    if (typeof segment !== "string" && typeof segment !== "number") {
      throw new RPCSerializationError("Invalid property path segment in RPC expression");
    }
  }
  return value as RPCPropertyPath;
}

function expectString(value: unknown, label: string): string {
  if (typeof value !== "string") {
    throw new RPCSerializationError(`Invalid ${label} expression`);
  }
  return value;
}

function expectNumber(value: unknown, label: string): number {
  if (typeof value !== "number") {
    throw new RPCSerializationError(`Invalid ${label} expression`);
  }
  return value;
}

function expectArray(value: unknown, label: string): readonly unknown[] {
  if (!Array.isArray(value)) {
    throw new RPCSerializationError(`Invalid ${label} expression`);
  }
  return value;
}

function evaluateCollectionOrReferenceTag(
  tag: unknown,
  expression: readonly unknown[],
  context: EvaluateContext,
  depth: number,
): unknown {
  switch (tag) {
    case "map": {
      const map = new Map<unknown, unknown>();
      for (const pair of expectArray(expression[1], "Map")) {
        const entry = expectArray(pair, "Map entry");
        if (entry.length !== 2) {
          throw new RPCSerializationError("Invalid Map entry expression");
        }
        map.set(
          evaluateNode(entry[0], context, depth + 1),
          evaluateNode(entry[1], context, depth + 1),
        );
      }
      return map;
    }
    case "set": {
      const set = new Set<unknown>();
      for (const item of expectArray(expression[1], "Set")) {
        set.add(evaluateNode(item, context, depth + 1));
      }
      return set;
    }
    case "export":
      return context.importStub(expectNumber(expression[1], "export"), false);
    case "promise":
      return context.importStub(expectNumber(expression[1], "promise"), true);
    case "import":
      return context.lookupExport(expectNumber(expression[1], "import"));
    case "pipeline": {
      const importID = expectNumber(expression[1], "pipeline");
      const path = expression[2] === undefined ? [] : assertPropertyPath(expression[2]);
      const evaluatedArguments =
        expression[3] === undefined
          ? undefined
          : expectArray(evaluateNode(expression[3], context, depth + 1), "pipeline arguments");
      return context.executePipeline(importID, path, evaluatedArguments);
    }
    case "remap": {
      const importID = expectNumber(expression[1], "remap");
      const path = expression[2] === undefined ? [] : assertPropertyPath(expression[2]);
      const captures = expectArray(expression[3], "remap captures") as readonly (readonly [
        "import" | "export",
        number,
      ])[];
      const instructions = expectArray(expression[4], "remap instructions");
      return context.executeRemap(importID, path, captures, instructions);
    }
    default:
      throw new RPCSerializationError(`Unknown RPC expression tag '${String(tag)}'`);
  }
}

function evaluateTaggedArray(
  expression: readonly unknown[],
  context: EvaluateContext,
  depth: number,
): unknown {
  const tag = expression[0];
  switch (tag) {
    case "undefined":
      return undefined;
    case "nan":
      return Number.NaN;
    case "inf":
      return Number.POSITIVE_INFINITY;
    case "-inf":
      return Number.NEGATIVE_INFINITY;
    case "bigint":
      return BigInt(expectString(expression[1], "bigint"));
    case "date":
      return new Date(expectNumber(expression[1], "date"));
    case "url":
      return new URL(expectString(expression[1], "URL"));
    case "regexp":
      return new RegExp(
        expectString(expression[1], "RegExp"),
        expectString(expression[2], "RegExp"),
      );
    case "bytes":
      return expression[1] instanceof Uint8Array
        ? expression[1]
        : decodeBase64(expectString(expression[1], "bytes"));
    case "error":
      return reconstructRPCError(
        expectString(expression[1], "error"),
        expectString(expression[2], "error"),
      );
    default:
      return evaluateCollectionOrReferenceTag(tag, expression, context, depth);
  }
}

function evaluateNode(expression: unknown, context: EvaluateContext, depth: number): unknown {
  assertDepth(depth, context.maximumDepth);

  if (
    expression === null ||
    typeof expression === "boolean" ||
    typeof expression === "number" ||
    typeof expression === "string" ||
    typeof expression === "undefined" ||
    typeof expression === "bigint"
  ) {
    return expression;
  }

  if (Array.isArray(expression)) {
    if (expression.length === 1 && Array.isArray(expression[0])) {
      return (expression[0] as readonly unknown[]).map((element) =>
        evaluateNode(element, context, depth + 1),
      );
    }
    return evaluateTaggedArray(expression, context, depth);
  }

  if (
    expression instanceof Date ||
    expression instanceof RegExp ||
    expression instanceof Uint8Array
  ) {
    return expression;
  }

  if (typeof expression !== "object") {
    throw new RPCSerializationError(`Unexpected RPC expression type '${typeof expression}'`);
  }

  const result: Record<string, unknown> = {};
  for (const [key, entryValue] of Object.entries(expression)) {
    defineOwnProperty(result, key, evaluateNode(entryValue, context, depth + 1));
  }
  return result;
}

/**
 * Evaluates an incoming RPC protocol expression into a live JavaScript value.
 */
export function evaluateRPCExpression(expression: unknown, context: EvaluateContext): unknown {
  return evaluateNode(expression, context, 0);
}
