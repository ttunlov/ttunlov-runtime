/**
 * Plain scalar, integer, and floating-point resolution helpers for the YAML core schema.
 *
 * @module ttunlov:serialize/_yaml/resolver
 * @internal
 */
const DECIMAL_INT_PATTERN = /^[-+]?[0-9]+$/u;
const OCTAL_INT_PATTERN = /^0o[0-7]+$/u;
const HEX_INT_PATTERN = /^0x[0-9a-fA-F]+$/u;
const POSITIVE_INFINITY_PATTERN = /^[+]?\.(?:inf|Inf|INF)$/u;
const NEGATIVE_INFINITY_PATTERN = /^-\.(?:inf|Inf|INF)$/u;
const NAN_PATTERN = /^\.(?:nan|NaN|NAN)$/u;
const FLOAT_PATTERN = /^[-+]?(?:\.[0-9]+|[0-9]+(?:\.[0-9]*)?)(?:[eE][-+]?[0-9]+)?$/u;

export function resolvePlainScalar(text: string): unknown {
  if (text === "" || text === "null" || text === "Null" || text === "NULL" || text === "~") {
    return null;
  }
  if (text === "true" || text === "True" || text === "TRUE") {
    return true;
  }
  if (text === "false" || text === "False" || text === "FALSE") {
    return false;
  }
  const integerValue = parseYamlInteger(text);
  if (integerValue !== undefined) {
    return integerValue;
  }
  const floatValue = parseYamlFloat(text);
  if (floatValue !== undefined) {
    return floatValue;
  }
  return text;
}

export function parseYamlInteger(text: string): number | undefined {
  if (DECIMAL_INT_PATTERN.test(text)) {
    return Math.trunc(Number(text));
  }
  if (OCTAL_INT_PATTERN.test(text)) {
    return Number.parseInt(text.slice(2), 8);
  }
  if (HEX_INT_PATTERN.test(text)) {
    return Number.parseInt(text.slice(2), 16);
  }
  return undefined;
}

export function parseYamlFloat(text: string): number | undefined {
  if (POSITIVE_INFINITY_PATTERN.test(text)) {
    return Number.POSITIVE_INFINITY;
  }
  if (NEGATIVE_INFINITY_PATTERN.test(text)) {
    return Number.NEGATIVE_INFINITY;
  }
  if (NAN_PATTERN.test(text)) {
    return Number.NaN;
  }
  if (FLOAT_PATTERN.test(text)) {
    return Number(text);
  }
  return undefined;
}
