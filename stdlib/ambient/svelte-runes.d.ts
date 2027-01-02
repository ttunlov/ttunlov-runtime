/**
 * Svelte 5 compiler rune intrinsics available without imports in `.svelte` and `.svelte.ts` files.
 *
 * @module globalThis/svelte-runes
 * @category Globals
 */

/**
 * Marks a destructured `$props()` property as two-way `bind:`-capable with an
 * optional fallback value.
 *
 * @param fallback Default value used when omitted by the parent component.
 * @returns The bound prop value `T`.
 * @example
 * ```svelte
 * <script lang="ts">
 *   interface Props {
 *     query?: string;
 *     readonly placeholder?: string;
 *   }
 *
 *   let { query = $bindable(""), placeholder = "Search..." }: Props = $props();
 * </script>
 *
 * <input
 *   type="text"
 *   {placeholder}
 *   value={query}
 *   oninput={(e) => { query = e.currentTarget.value; }}
 * />
 * ```
 */
declare function $bindable<T>(fallback?: T): T;

/**
 * Declares a memoized reactive value derived from reads performed during a
 * single synchronous or `await` expression.
 *
 * @param expression Synchronous or `await` expression to evaluate reactively.
 * @returns The memoized derived value `T`.
 * @example
 * ```svelte
 * <script lang="ts">
 *   const prices = $state<readonly number[]>([19.99, 5.5, 42.0]);
 *   let taxRate = $state(0.0825);
 *
 *   const subtotal = $derived(Math.sumPrecise(prices));
 *   const summary = $derived.by(() => {
 *     const tax = subtotal * taxRate;
 *     const total = subtotal + tax;
 *     return `${prices.length} items - Total: $${total.toFixed(2)}`;
 *   });
 * </script>
 *
 * <p>{summary}</p>
 * <button type="button" onclick={() => { taxRate = 0.09; }}>Update Tax</button>
 * ```
 */
declare function $derived<T>(expression: T): T;

/**
 * Additional helpers for creating reactive derived values.
 */
declare namespace $derived {
  /**
   * Declares a memoized reactive value computed from a multi-statement
   * synchronous or `async` function body.
   *
   * @param fn Function computing the derived value from reactive dependencies.
   * @returns The memoized derived value `T`.
   * @example
   * ```ts
   * const items = $state([2, 4, 6]);
   * const average = $derived.by(() => {
   *   const total = items.reduce((sum, item) => sum + item, 0);
   *   return total / items.length;
   * });
   * console.log(average); // 4
   * ```
   */
  export function by<T>(fn: () => T): T;
}

/**
 * Schedules a reactive side effect that runs after DOM updates and re-runs
 * whenever its tracked dependencies change.
 *
 * If `fn` returns a cleanup function, it runs before the effect re-executes
 * and when the enclosing component or effect scope is destroyed.
 *
 * @param fn Effect callback, optionally returning a teardown function.
 * @example
 * ```ts
 * // ticker.svelte.ts
 * export function startTicker(): () => void {
 *   let ticks = $state(0);
 *
 *   const stop = $effect.root(() => {
 *     $effect.pre(() => {
 *       if ($effect.tracking()) {
 *         console.debug(`Preparing tick #${ticks}`);
 *       }
 *     });
 *
 *     $effect(() => {
 *       const id = setInterval(() => {
 *         ticks += 1;
 *       }, 1000);
 *       return () => {
 *         clearInterval(id);
 *       };
 *     });
 *   });
 *
 *   return stop;
 * }
 * ```
 */
declare function $effect(fn: () => void | (() => void)): void;

/**
 * Additional helpers for scheduling reactive side effects and managing effect scopes.
 */
declare namespace $effect {
  /**
   * Schedules a reactive side effect that runs immediately before pending DOM
   * mutations flush.
   *
   * @param fn Pre-flush effect callback, optionally returning a teardown function.
   * @example
   * ```ts
   * let value = $state(0);
   * $effect.pre(() => {
   *   console.log(`About to update to ${value}`);
   * });
   * ```
   */
  export function pre(fn: () => void | (() => void)): void;
  /**
   * Creates a manually disposed, non-tracked root effect scope that can live
   * outside component trees.
   *
   * @param fn Setup callback registering nested effects, optionally returning a teardown function.
   * @returns Synchronous disposal function tearing down the root scope and all nested effects.
   * @example
   * ```ts
   * let count = $state(0);
   * const stop = $effect.root(() => {
   *   $effect(() => {
   *     console.log(count);
   *   });
   * });
   * count = 1;
   * stop();
   * ```
   */
  export function root(fn: () => void | (() => void)): () => void;
  /**
   * Reports whether code is currently executing inside a reactive tracking
   * context (`$derived`, `$effect`, or template expression).
   *
   * @returns `true` inside a reactive tracking context, otherwise `false`.
   * @example
   * ```ts
   * console.log($effect.tracking()); // false outside reactive context
   * ```
   */
  export function tracking(): boolean;
}

/**
 * Returns the host `HTMLElement` when compiling a component as a custom element.
 *
 * @returns The host element `El`.
 * @example
 * ```svelte
 * <svelte:options customElement="action-chip" />
 *
 * <script lang="ts">
 *   function notifyHost(): void {
 *     $host().dispatchEvent(new CustomEvent("activate", { bubbles: true }));
 *   }
 * </script>
 *
 * <button type="button" onclick={notifyHost}>Activate</button>
 * ```
 */
declare function $host<El extends HTMLElement = HTMLElement>(): El;

/**
 * Development-only reactive logger that observes values on initialization and
 * subsequent updates. Compiles to a no-op in release builds.
 *
 * @param values Reactive values to observe.
 * @returns An object exposing `.with(fn)` to supply a custom callback receiving `type` (`"init" | "update"`) and the observed values.
 * @example
 * ```svelte
 * <script lang="ts">
 *   let filter = $state("");
 *
 *   $inspect(filter).with((phase, value) => {
 *     console.debug(`[${phase}] filter="${value}"`);
 *   });
 * </script>
 *
 * <input
 *   type="text"
 *   value={filter}
 *   oninput={(e) => { filter = e.currentTarget.value; }}
 * />
 * ```
 */
declare function $inspect<T extends readonly unknown[]>(
  ...values: T
): { with: (fn: (type: "init" | "update", ...values: T) => void) => void };

/**
 * Declares and destructures typed component props in `<script lang="ts">`.
 *
 * @returns The component props object `T`.
 * @example
 * ```svelte
 * <script lang="ts">
 *   import type { Snippet } from "svelte";
 *
 *   interface Props {
 *     readonly title: string;
 *     readonly children?: Snippet;
 *   }
 *
 *   const { title, children }: Props = $props();
 * </script>
 *
 * <section>
 *   <h2>{title}</h2>
 *   {#if children}
 *     {@render children()}
 *   {/if}
 * </section>
 * ```
 */
declare function $props<T = any>(): T;

/**
 * Declares deeply reactive state (proxied objects and arrays, or reactive
 * primitives) initialized with `initial`.
 *
 * @param initial Initial state value.
 * @returns Reactive state value `T`.
 * @example
 * ```ts
 * // store.svelte.ts
 * export interface TaskItem {
 *   readonly id: number;
 *   title: string;
 *   done: boolean;
 * }
 *
 * export class TaskBoard {
 *   items: TaskItem[] = $state<TaskItem[]>([{ id: 1, title: "Build UI", done: true }]);
 *   lastSyncedRows: readonly TaskItem[] = $state.raw<readonly TaskItem[]>([]);
 *
 *   add(title: string): void {
 *     this.items.push({ id: this.items.length + 1, title, done: false });
 *   }
 *
 *   exportPlainSnapshot(): TaskItem[] {
 *     const plain = $state.snapshot(this.items);
 *     this.lastSyncedRows = plain;
 *     return plain;
 *   }
 * }
 *
 * const board = new TaskBoard();
 * board.add("Ship release");
 * const exported = board.exportPlainSnapshot();
 * console.log(`Exported ${exported.length} tasks (raw=${board.lastSyncedRows.length})`);
 * ```
 */
declare function $state<T>(initial: T): T;
/**
 * Declares deeply reactive state initialized to `undefined`.
 *
 * @returns Reactive state value `T | undefined`.
 * @example
 * ```ts
 * let selectedId = $state<string>();
 * selectedId = "item-1";
 * console.log(selectedId);
 * ```
 */
declare function $state<T>(): T | undefined;

/**
 * Additional helpers for non-proxied reactive state and plain snapshots.
 */
declare namespace $state {
  /**
   * Declares non-proxied reactive state tracked only on reassignment
   * (for example, `rows = nextRows`).
   *
   * @param initial Initial raw state value.
   * @returns Non-proxied reactive state value `T`.
   * @example
   * ```ts
   * let rows = $state.raw<readonly string[]>(["alpha"]);
   * rows = [...rows, "beta"];
   * console.log(rows.length); // 2
   * ```
   */
  export function raw<T>(initial: T): T;
  /**
   * Declares non-proxied reactive state initialized to `undefined` and tracked
   * only on reassignment.
   *
   * @returns Non-proxied reactive state value `T | undefined`.
   * @example
   * ```ts
   * let latestPayload = $state.raw<Record<string, unknown>>();
   * latestPayload = { status: "ok" };
   * ```
   */
  export function raw<T>(): T | undefined;
  /**
   * Recursively unwraps a `$state` proxy into a plain, non-proxied clone safe
   * for `structuredClone()` and worker `postMessage()`.
   *
   * @param state Reactive `$state` value to snapshot.
   * @returns Plain clone of `state`.
   * @example
   * ```ts
   * const draft = $state({ count: 1, tags: ["a", "b"] });
   * const plain = $state.snapshot(draft);
   * console.log(plain.count, plain.tags);
   * ```
   */
  export function snapshot<T>(state: T): T;
}
