/**
 * Provides fluent `expect()` matchers and composable
 * asymmetric matchers.
 *
 * @module ttunlov:test/expect
 */
export type {
  AsymmetricMatcher,
  AsyncMatchers,
  ExpectFunction,
  Matchers,
  NegatedAsymmetricMatchers,
} from "ttunlov:test/_expect/types";
export type { ErrorConstructorLike, ExpectedErrorMatcher } from "ttunlov:test/_internal/assertions";
export { expect } from "ttunlov:test/_expect/matchers";
