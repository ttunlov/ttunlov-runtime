/**
 * `ttunlov:test/expect`: Provides `expect()` matchers, `AssertionError`, and type-narrowing assertion helpers.
 *
 * @module
 */
export type {
  AsyncMatchers,
  ErrorConstructorLike,
  ExpectedErrorMatcher,
  Matchers,
} from "ttunlov:test/_expect/types";
export {
  assert,
  assertEquals,
  assertNotEquals,
  assertRejects,
  assertThrows,
} from "ttunlov:test/_expect/asserts";
export { expect } from "ttunlov:test/_expect/matchers";
export { AssertionError } from "ttunlov:test/_expect/types";
