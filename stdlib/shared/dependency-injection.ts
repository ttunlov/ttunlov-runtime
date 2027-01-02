/**
 * Generic `AsyncContext`-backed
 * dependency injection (`createDependencyContext`) usable across HTTP handlers,
 * CLI commands, background tasks, and arbitrary async call graphs.
 *
 * @module ttunlov:shared/dependency-injection
 */

/**
 * Generic callback constraint wrapped by `DependencyInjector`.
 *
 * @example
 * ```ts
 * import type { DependencyCallback } from "ttunlov:shared/dependency-injection";
 *
 * const handler: DependencyCallback = (value: unknown) => value;
 * ```
 */
// oxlint-disable-next-line typescript/prefer-readonly-parameter-types -- generic callback variance requires mutable never[] rest tuple
export type DependencyCallback = (...argumentsList: never[]) => unknown;

/**
 * Higher-order wrapper that binds a scoped dependency into `AsyncContext`
 * for the duration of `callback` and all async continuations it spawns.
 *
 * @example
 * ```ts
 * import type { DependencyInjector } from "ttunlov:shared/dependency-injection";
 *
 * const passthrough: DependencyInjector<() => void> = (callback) => callback;
 * ```
 */
export type DependencyInjector<Callback extends DependencyCallback = DependencyCallback> = (
  callback: Callback,
) => Callback;

/**
 * Accessor function reading a scoped dependency from the active
 * `AsyncContext.Variable`.
 *
 * @example
 * ```ts
 * import type { DependencyAccessor } from "ttunlov:shared/dependency-injection";
 *
 * type DatabaseAccessor = DependencyAccessor<{ readonly query: (sql: string) => unknown }>;
 * ```
 */
export type DependencyAccessor<Dependency> = () => Dependency;

/**
 * Tuple returned by `createDependencyContext()` pairing the `AsyncContext`
 * injector wrapper with its scoped dependency accessor.
 *
 * @example
 * ```ts
 * import type { DependencyContext } from "ttunlov:shared/dependency-injection";
 *
 * type LoggerContext = DependencyContext<{ readonly info: (message: string) => void }>;
 * ```
 */
export type DependencyContext<
  Dependency,
  Callback extends DependencyCallback = DependencyCallback,
> = readonly [DependencyInjector<Callback>, DependencyAccessor<Dependency>];

const UNBOUND_DEPENDENCY = Symbol("ttunlov.shared.unboundDependency");

/**
 * Creates an `AsyncContext.Variable`-backed dependency injection pair:
 * `[withDependency, useDependency]`. Accepts either a static `dependency` value
 * or a per-invocation resolver receiving the wrapped callback's arguments.
 *
 * @param dependency Static value or per-invocation resolver exposed to downstream code and async continuations.
 * @param name Optional diagnostic name for the underlying `AsyncContext.Variable`.
 * @returns Tuple containing the injector wrapper and dependency accessor.
 * @throws `Error` When `useDependency()` is called outside the scope of `withDependency`.
 *
 * @example
 * ```ts
 * import { createDependencyContext } from "ttunlov:shared/dependency-injection";
 *
 * const [withConfiguration, useConfiguration] = createDependencyContext(
 *   { environment: "production" },
 *   "configuration",
 * );
 * const run = withConfiguration(() => useConfiguration().environment);
 * console.log(run()); // "production"
 * ```
 */
export function createDependencyContext<
  Dependency,
  Callback extends DependencyCallback = DependencyCallback,
>(
  dependency: Dependency | ((...argumentsList: Parameters<Callback>) => Dependency),
  name?: string,
): DependencyContext<Dependency, Callback> {
  const variable = new AsyncContext.Variable<Dependency | typeof UNBOUND_DEPENDENCY>({
    defaultValue: UNBOUND_DEPENDENCY,
    ...(name === undefined ? {} : { name }),
  });

  const injector: DependencyInjector<Callback> = (callback) => {
    // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- Preserves exact caller Callback subtype across AsyncContext.Variable.run wrapper
    return ((...argumentsList: Parameters<Callback>) => {
      const resolved =
        typeof dependency === "function"
          ? // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- Narrowed resolver matches (...args: Parameters<Callback>) => Dependency
            (dependency as (...args: Parameters<Callback>) => Dependency)(...argumentsList)
          : dependency;
      return variable.run(resolved, callback, ...argumentsList);
    }) as Callback;
  };

  const accessor: DependencyAccessor<Dependency> = () => {
    const current = variable.get();
    if (current === UNBOUND_DEPENDENCY) {
      const label = name ?? "dependency";
      throw new Error(
        `Cannot access scoped ${label} outside of its createDependencyContext() scope`,
      );
    }
    // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- UNBOUND_DEPENDENCY sentinel is already ruled out above
    return current as Dependency;
  };

  return [injector, accessor] as const;
}
