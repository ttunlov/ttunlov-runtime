/**
 * `ttunlov:test/asserts`: Provides `AssertionError`, standalone runtime
 * assertions, control-flow sentinels, and compile-time type assertions.
 *
 * @module
 */
export type { AssertAlmostEqualsOptions } from "ttunlov:test/_asserts/runtime";
export type {
  AssertFalse,
  AssertTrue,
  AssertType,
  Has,
  IsAny,
  IsExact,
  IsNever,
  IsNullable,
  IsUnknown,
  NotHas,
} from "ttunlov:test/_asserts/types";
export type { ErrorConstructorLike, ExpectedErrorMatcher } from "ttunlov:test/_internal/assertions";
export {
  assert,
  assertAlmostEquals,
  assertArray,
  assertArrayIncludes,
  assertEquals,
  assertExists,
  assertFalse,
  assertGreater,
  assertGreaterOrEqual,
  assertInstanceOf,
  assertIsError,
  assertLess,
  assertLessOrEqual,
  assertMatch,
  assertNotEquals,
  assertNotInstanceOf,
  assertNotMatch,
  assertNotStrictEquals,
  assertObjectMatch,
  assertPlainRecord,
  assertRejects,
  assertStrictEquals,
  assertStringIncludes,
  assertThrows,
  fail,
  unimplemented,
  unreachable,
} from "ttunlov:test/_asserts/runtime";
export { assertType } from "ttunlov:test/_asserts/types";
export { AssertionError } from "ttunlov:test/_internal/assertions";
