/**
 * Compile-time type-level assertions and predicates for `ttunlov:test/asserts`.
 *
 * @module ttunlov:test/_asserts/types
 * @internal
 */

interface AnyTypeBrand {
  readonly __ttunlovAnyTypeBrand__: undefined;
}

type AnyToBrand<T> = IsAny<T> extends true ? AnyTypeBrand : T;

type FlatObjectType<T> =
  T extends Readonly<Record<PropertyKey, unknown>>
    ? { [Key in keyof T]: FlatObjectType<T[Key]> }
    : T;

type DeepPrepareIsExact<T, VisitedTypes = never> = {
  [Property in keyof T]-?: IsAny<T[Property]> extends true
    ? AnyTypeBrand
    : T[Property] extends VisitedTypes
      ? T[Property]
      : DeepPrepareIsExact<T[Property], VisitedTypes | T>;
};

type MatchesBidirectional<First, Second> = First extends Second
  ? Second extends First
    ? true
    : false
  : false;

type ParametersAndReturnMatch<First, Second> = MatchesBidirectional<
  <Witness>(witness: Witness, value: First) => Witness extends First ? 1 : 2,
  <Witness>(witness: Witness, value: Second) => Witness extends Second ? 1 : 2
>;

/**
 * Asserts at compile time that `Expected` resolves to the boolean literal
 * passed as `expected`. Returns `expected` unchanged at runtime.
 *
 * @param expected Expected boolean literal (`true` or `false`).
 * @returns The passed boolean literal.
 *
 * @example
 * ```ts
 * import type { IsExact } from "ttunlov:test/asserts";
 * import { assertType } from "ttunlov:test/asserts";
 *
 * const value: string | number = "ok";
 * assertType<IsExact<typeof value, string | number>>(true);
 * ```
 */
export function assertType<Expected extends boolean>(expected: Expected): Expected {
  return expected;
}

/**
 * Type-level assertion requiring `Actual` to match `Expected`.
 *
 * @example
 * ```ts
 * import type { AssertType, Has } from "ttunlov:test/asserts";
 *
 * const check: AssertType<Has<string | number, number>, true> = true;
 * console.log(check);
 * ```
 */
export type AssertType<Actual extends boolean, Expected extends Actual> = [
  Actual,
  Expected,
] extends [true, true]
  ? true
  : [Actual, Expected] extends [false, false]
    ? false
    : never;

/**
 * Type-level assertion requiring `Condition` to resolve to `true`.
 *
 * @example
 * ```ts
 * import type { AssertTrue, IsNullable } from "ttunlov:test/asserts";
 *
 * const check: AssertTrue<IsNullable<string | null>> = true;
 * console.log(check);
 * ```
 */
export type AssertTrue<Condition extends true> = Condition;

/**
 * Type-level assertion requiring `Condition` to resolve to `false`.
 *
 * @example
 * ```ts
 * import type { AssertFalse, IsNever } from "ttunlov:test/asserts";
 *
 * const check: AssertFalse<IsNever<string>> = false;
 * console.log(check);
 * ```
 */
export type AssertFalse<Condition extends false> = Condition;

/**
 * Evaluates to `true` when `T` is the `any` type.
 *
 * @example
 * ```ts
 * import type { IsAny } from "ttunlov:test/asserts";
 * import { assertType } from "ttunlov:test/asserts";
 *
 * assertType<IsAny<unknown>>(false);
 * ```
 */
export type IsAny<T> = 0 extends 1 & T ? true : false;

/**
 * Evaluates to `true` when `T` is the `never` type.
 *
 * @example
 * ```ts
 * import type { IsNever } from "ttunlov:test/asserts";
 * import { assertType } from "ttunlov:test/asserts";
 *
 * assertType<IsNever<never>>(true);
 * ```
 */
export type IsNever<T> = [T] extends [never] ? true : false;

/**
 * Evaluates to `true` when `T` is the `unknown` type.
 *
 * @example
 * ```ts
 * import type { IsUnknown } from "ttunlov:test/asserts";
 * import { assertType } from "ttunlov:test/asserts";
 *
 * assertType<IsUnknown<unknown>>(true);
 * ```
 */
export type IsUnknown<T> = unknown extends T ? ([T] extends [null] ? false : true) : false;

/**
 * Evaluates to `true` when `T` includes `null` or `undefined`.
 *
 * @example
 * ```ts
 * import type { IsNullable } from "ttunlov:test/asserts";
 * import { assertType } from "ttunlov:test/asserts";
 *
 * assertType<IsNullable<string | undefined>>(true);
 * assertType<IsNullable<string>>(false);
 * ```
 */
export type IsNullable<T> = Extract<T, null | undefined> extends never ? false : true;

/**
 * Evaluates to `true` when union `Union` contains `Member`.
 *
 * @example
 * ```ts
 * import type { Has } from "ttunlov:test/asserts";
 * import { assertType } from "ttunlov:test/asserts";
 *
 * assertType<Has<string | number, string>>(true);
 * assertType<Has<string, number>>(false);
 * ```
 */
export type Has<Union, Member> =
  IsAny<Union> extends true
    ? true
    : IsAny<Member> extends true
      ? false
      : Extract<Union, Member> extends never
        ? false
        : true;

/**
 * Evaluates to `true` when union `Union` does not contain `Member`.
 *
 * @example
 * ```ts
 * import type { NotHas } from "ttunlov:test/asserts";
 * import { assertType } from "ttunlov:test/asserts";
 *
 * assertType<NotHas<string | number, boolean>>(true);
 * ```
 */
export type NotHas<Union, Member> = Has<Union, Member> extends false ? true : false;

/**
 * Evaluates to `true` when `First` and `Second` are strictly identical types
 * (distinguishing `any`, `never`, `unknown`, `readonly`, and optional properties).
 *
 * @example
 * ```ts
 * import type { IsExact } from "ttunlov:test/asserts";
 * import { assertType } from "ttunlov:test/asserts";
 *
 * assertType<IsExact<string | number, string | number>>(true);
 * assertType<IsExact<string | undefined, string>>(false);
 * ```
 */
export type IsExact<First, Second> =
  ParametersAndReturnMatch<
    FlatObjectType<AnyToBrand<First>>,
    FlatObjectType<AnyToBrand<Second>>
  > extends true
    ? ParametersAndReturnMatch<
        FlatObjectType<DeepPrepareIsExact<First>>,
        FlatObjectType<DeepPrepareIsExact<Second>>
      > extends true
      ? true
      : false
    : false;
